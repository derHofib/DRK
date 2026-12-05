import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import type { KlientExportAnfrageDto, KlientExportInhaltDto } from "@zimmerakte/shared";
import { DatabaseService } from "../database/database.service";
import { requireTenantContext } from "../common/tenant-context";
import { klientIstErlaubt } from "../common/standort-restriction";
import { RechteService } from "../rechte/rechte.service";
import { PdfExportService } from "../pdf-export/pdf-export.service";
import { BEREICHE, baumBauen, bereichVon, blaetter, deDatum, type Bereich } from "./klient-export.baum";
import { anhaengeLesen, bestandLesen, type Bestand } from "./klient-export.daten";
import { dateiname, gesamtPdfErzeugen, zipErzeugen, type Auszug } from "./klient-export.datei";

/**
 * Welches Recht ein Bereich zusaetzlich zur Akte braucht. null = was die
 * Akte ohnehin zeigt (Stammdaten, Hilfeplan) bzw. was RLS schon auf das
 * Sichtbare begrenzt (Termine, termin_sichtbar in 0053).
 */
const BEREICH_RECHT: Record<Bereich, [string, string] | null> = {
  stammdaten: null,
  kontakte: null,
  unterbringung: null,
  verlauf: ["verlauf", "ansehen"],
  tagesberichte: ["tagesberichte", "ansehen"],
  protokolle: ["protokolle", "ansehen"],
  hilfeplan: null,
  kassenbuch: ["kassenbuch", "ansehen"],
  kostenuebernahmen: ["kostenuebernahmen", "ansehen"],
  rechnungen: ["rechnungen", "ansehen"],
  termine: null,
};

const ISO_TAG = /^\d{4}-\d{2}-\d{2}$/;

@Injectable()
export class KlientExportService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService,
    private readonly pdfExporte: PdfExportService
  ) {}

  async darfExportieren(): Promise<boolean> {
    return this.rechte.hatRecht("klienten", "exportieren");
  }

  private async braucheRecht() {
    if (!(await this.darfExportieren())) throw new ForbiddenException("Keine Berechtigung, Akten zu exportieren.");
  }

  private async bereichsRechte(): Promise<Record<Bereich, boolean>> {
    const werte = await Promise.all(BEREICHE.map((b) => (BEREICH_RECHT[b] ? this.rechte.hatRecht(...BEREICH_RECHT[b]!) : true)));
    return Object.fromEntries(BEREICHE.map((b, i) => [b, werte[i]])) as Record<Bereich, boolean>;
  }

  /** Bestand lesen, aber nur fuer eine Akte, die diese Person oeffnen darf -- sonst 404 (verraet nichts). */
  private async bestand(client: PoolClient, klientId: string, von: string | null, bis: string | null): Promise<Bestand> {
    const { benutzerId } = requireTenantContext();
    const bestand = await bestandLesen(client, klientId, von, bis);
    if (!bestand || !(await klientIstErlaubt(client, benutzerId, klientId))) throw new NotFoundException("Klient nicht gefunden.");
    return bestand;
  }

  async inhalt(klientId: string, von: string | null, bis: string | null): Promise<KlientExportInhaltDto> {
    await this.braucheRecht();
    zeitraumPruefen(von, bis);
    const darf = await this.bereichsRechte();
    return this.db.withTenant(async (client) => {
      const b = await this.bestand(client, klientId, von, bis);
      const anhaenge = [
        ...(darf.tagesberichte ? b.tagesberichte.flatMap((t) => t.anhaenge) : []),
        ...(darf.rechnungen ? b.rechnungen.flatMap((r) => (r.beleg ? [r.beleg] : [])) : []),
      ];
      return {
        von,
        bis,
        baum: baumBauen(b, von, bis, darf),
        anhaenge: { anzahl: anhaenge.length, bytes: anhaenge.reduce((s, a) => s + a.bytes, 0) },
      };
    });
  }

  async exportieren(klientId: string, anfrage: KlientExportAnfrageDto): Promise<{ datei: Buffer; dateiname: string; mime: string }> {
    await this.braucheRecht();
    const { mandantId, benutzerId } = requireTenantContext();
    const { von, bis } = anfrage;
    zeitraumPruefen(von, bis);
    const anlass = anfrage.anlass.trim();
    if (anlass.length < 3) throw new BadRequestException("Bitte einen Anlass angeben – er steht im Verlauf der Akte.");
    const darf = await this.bereichsRechte();

    // 1. Auswahl gegen den Baum pruefen: nur Blaetter, die es fuer diese
    //    Person, diese Akte und diesen Zeitraum gibt, und die nicht leer sind.
    const { bestand, gewaehlt, anzahl } = await this.db.withTenant(async (client) => {
      const b = await this.bestand(client, klientId, von, bis);
      const erlaubt = blaetter(baumBauen(b, von, bis, darf));
      const gewaehlt = new Set<string>();
      let anzahl = 0;
      for (const s of anfrage.auswahl) {
        const knoten = erlaubt.get(s);
        if (!knoten || knoten.anzahl === 0) {
          throw new BadRequestException("Die Auswahl passt nicht mehr zur Akte. Bitte das Fenster neu öffnen.");
        }
        if (!gewaehlt.has(s)) anzahl += knoten.anzahl;
        gewaehlt.add(s);
      }
      if (gewaehlt.size === 0) throw new BadRequestException("Bitte mindestens einen Bereich auswählen.");
      return { bestand: b, gewaehlt, anzahl };
    });

    // 2. Protokolle ueber die PDF-Exporte der Formulare (eigene Transaktion,
    //    eigene Rechtepruefung je Protokoll in ProtokollService.detail()).
    const protokollIds = bestand.protokolle.filter((p) => gewaehlt.has(`protokoll:${p.id}`)).map((p) => p.id);
    const protokollPdfs = protokollIds.length > 0 ? await this.pdfExporte.fuerAkteErzeugen(protokollIds, anfrage.protokollExporte) : [];

    // 3. Datei bauen und den Export festhalten. Der Protokolleintrag steht in
    //    derselben Transaktion wie das Lesen der Anhaenge; scheitert das
    //    Bauen, gibt es weder Datei noch Eintrag.
    return this.db.withTenant(async (client) => {
      const tagesberichte = bestand.tagesberichte.filter((t) => gewaehlt.has(`tagesbericht:${t.id}`));
      const rechnungen = bestand.rechnungen.filter((r) => gewaehlt.has(`rechnung:${r.id}`));
      const inhalte = anfrage.mitAnhaengen
        ? await anhaengeLesen(
            client,
            tagesberichte.flatMap((t) => t.anhaenge.map((a) => a.id)),
            rechnungen.flatMap((r) => (r.beleg ? [r.beleg.id] : []))
          )
        : new Map<string, Buffer>();
      const { rows: ich } = await client.query<{ name: string }>("SELECT name FROM benutzer WHERE id = $1", [benutzerId]);
      const jetzt = new Date();
      const hat = (b: Bereich) => gewaehlt.has(`bereich:${b}`);
      const k = bestand.klient;
      const auszug: Auszug = {
        kopf: {
          name: `${k.vorname} ${k.nachname}`,
          aktenzeichen: k.aktenzeichen,
          amt: k.amt,
          geburtsdatum: k.geburtsdatum,
          zeitraum: von && bis ? `${deDatum(von)} – ${deDatum(bis)}` : "Ganze Akte",
          erstelltAm: jetzt.toLocaleString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "medium", timeStyle: "short" }),
          erstelltVon: ich[0]?.name ?? "–",
          anlass,
        },
        stammdaten: hat("stammdaten") ? bestand.stammdaten : undefined,
        kontakte: hat("kontakte") ? bestand.kontakte : undefined,
        unterbringung: hat("unterbringung") ? bestand.belegungen : undefined,
        verlauf: hat("verlauf") ? bestand.verlauf : undefined,
        tagesberichte: tagesberichte.length
          ? tagesberichte.map((t) => ({
              ...t,
              dokumente: t.anhaenge.map((a) => ({ id: a.id, dateiname: a.dateiname, mimeType: a.mimeType, inhalt: inhalte.get(a.id) ?? Buffer.alloc(0) })),
            }))
          : undefined,
        protokolle: protokollPdfs.length
          ? protokollPdfs.map((p) => ({ formularName: p.formularName, datum: p.bezugsdatum, pdf: p.pdf }))
          : undefined,
        hilfeplan: hat("hilfeplan") ? bestand.hilfeplaene : undefined,
        kassenbuch: hat("kassenbuch") ? bestand.kassenbuchungen : undefined,
        kostenuebernahmen: hat("kostenuebernahmen") ? bestand.kostenuebernahmen : undefined,
        rechnungen: rechnungen.length
          ? rechnungen.map((r) => ({
              ...r,
              dokument: r.beleg
                ? { dateiname: r.beleg.dateiname, mimeType: r.beleg.mimeType, inhalt: inhalte.get(r.beleg.id) ?? Buffer.alloc(0) }
                : null,
            }))
          : undefined,
        termine: hat("termine") ? bestand.termine : undefined,
        mitAnhaengen: anfrage.mitAnhaengen,
      };

      const zeitTeil = von && bis ? (von.slice(0, 7) === bis.slice(0, 7) && von.endsWith("-01") ? von.slice(0, 7) : `${von}_${bis}`) : "gesamt";
      const stamm = dateiname(`Akte ${k.nachname} ${k.vorname} ${zeitTeil}`).replace(/\s+/g, "_");
      const ergebnis =
        anfrage.format === "zip"
          ? { datei: await zipErzeugen(auszug, stamm, jetzt), dateiname: `${stamm}.zip`, mime: "application/zip" }
          : { datei: await gesamtPdfErzeugen(auszug), dateiname: `${stamm}.pdf`, mime: "application/pdf" };

      const bereiche = [...new Set([...gewaehlt].map(bereichVon))];
      await client.query(
        `INSERT INTO klient_export (mandant_id, klient_id, von, bis, bereiche, anzahl, format, mit_anhaengen, anlass, sha256, erstellt_von, erstellt_am)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          mandantId,
          klientId,
          von,
          bis,
          bereiche,
          anzahl,
          anfrage.format,
          anfrage.mitAnhaengen,
          anlass,
          createHash("sha256").update(ergebnis.datei).digest("hex"),
          benutzerId,
          jetzt,
        ]
      );
      return ergebnis;
    });
  }
}

function zeitraumPruefen(von: string | null, bis: string | null) {
  if ((von === null) !== (bis === null)) throw new BadRequestException("Zeitraum unvollständig.");
  if (von === null || bis === null) return;
  if (!ISO_TAG.test(von) || !ISO_TAG.test(bis) || Number.isNaN(Date.parse(von)) || Number.isNaN(Date.parse(bis))) {
    throw new BadRequestException("Ungültiges Datum.");
  }
  if (von > bis) throw new BadRequestException("Der Zeitraum endet vor seinem Beginn.");
}
