import { createHash } from "node:crypto";
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import {
  datevExportNummer,
  DATEV_KONTENRAHMEN_LABEL,
  type DatevEinstellungDto,
  type DatevEinstellungenDto,
  type DatevExportDto,
  type DatevKassenSummeDto,
  type DatevPruefpunktDto,
  type DatevVerlaufDto,
  type DatevVorpruefungDto,
  type DatevVorschauZeileDto,
} from "@zimmerakte/shared";
import { AuditService } from "../audit/audit.service";
import { requireTenantContext } from "../common/tenant-context";
import { DatabaseService } from "../database/database.service";
import { monatLesbar } from "../kassenbuch/kassenbuch-monatsabschluss-pdf";
import { RechteService } from "../rechte/rechte.service";
import { belegnummerText, buchungstext, datevStapel, monatsende, personImText, type DatevZeile } from "./datev-format";
import { belegPdf, kassenberichtPdf, protokollPdf } from "./datev-pdf";
import { erzeugeZip, type ZipDatei } from "./zip";

export const STANDARD_EINSTELLUNG: DatevEinstellungDto = {
  beraternummer: null,
  mandantennummer: null,
  wjBeginnMonat: 1,
  kontenrahmen: "skr04",
  sachkontenlaenge: 4,
  diktatkuerzel: null,
  namensregel: "aktenzeichen",
  kost2Aktenzeichen: false,
  festschreiben: true,
  bankkonto: null,
  datevAb: null,
  klientgeldKonto: null,
};

export interface EinstellungenPatch {
  einstellung: Omit<DatevEinstellungDto, "bankkonto" | "datevAb" | "klientgeldKonto"> & {
    bankkonto?: number | null;
    datevAb?: string | null;
    klientgeldKonto?: number | null;
  };
  kassen: { standortId: string; konto: number | null }[];
  typen: { typId: string; gegenkonto: number | null; buSchluessel: string | null }[];
}

/** Eine Kassenbuchung so, wie der Export sie braucht. */
interface Quellbuchung {
  id: string;
  belegnummer: number;
  datum: string;
  betrag_cent: number;
  verwendungszweck: string;
  iso_woche: number | null;
  ist_hzl: boolean;
  storniert: boolean;
  storno_grund: string | null;
  storniert_am: string | null;
  erstellt_am: string;
  typ_id: string;
  typ: string;
  klient_id: string | null;
  vorname: string | null;
  nachname: string | null;
  aktenzeichen: string | null;
  standort_id: string | null;
  zahlungsweg: "bar" | "ueberweisung" | "umbuchung";
  herkunft: "erfasst" | "import";
  sammel_pos: number | null;
  kopf_id: string;
}

interface Position {
  kassenbuchung_id: string;
  art: "buchung" | "storno";
  standort_id: string;
  konto: number;
  gegenkonto: number;
  betrag_cent: number;
}

/** Die berechnete Zeile vor dem Schreiben: Vorschau und Export teilen sie. */
interface Kandidat {
  quelle: Quellbuchung;
  art: "buchung" | "storno";
  standortId: string | null;
  konto: number | null;
  gegenkonto: number | null;
  buSchluessel: string | null;
  sollHaben: "S" | "H";
  zeile: DatevVorschauZeileDto;
}

interface Stand {
  monat: string;
  art: "monat" | "nachtrag";
  einstellung: DatevEinstellungDto;
  traegerName: string;
  standorte: Map<string, { name: string; kostenstelle: string | null; konto: number | null }>;
  kandidaten: Kandidat[];
  ausgelassen: Quellbuchung[];
  punkte: DatevPruefpunktDto[];
  kassen: DatevKassenSummeDto[];
  exportierbar: boolean;
}

/**
 * Standort einer Klientenbuchung = Standort der Belegung AM BUCHUNGSTAG.
 * Das Kassenbuch selbst ordnet ueber die AKTUELLE Belegung zu (Sichtbarkeit);
 * fuer die Buchhaltung zaehlt aber, aus welcher Kasse das Geld damals kam --
 * nach einem Umzug laege die alte Buchung sonst in der falschen Kasse.
 * Ohne Belegung am Tag: die letzte davor, sonst die naechste danach. Ohne
 * jede Belegung bleibt der Standort leer, und die Vorpruefung sperrt.
 */
const QUELLE_SELECT = `
  SELECT b.id, b.belegnummer, b.datum::text AS datum, b.betrag_cent, b.verwendungszweck, b.iso_woche, b.ist_hzl,
         b.storniert, b.storno_grund, b.storniert_am::date::text AS storniert_am, b.erstellt_am::date::text AS erstellt_am,
         b.typ_id, t.bezeichnung AS typ, b.klient_id, k.vorname, k.nachname, k.aktenzeichen,
         COALESCE(b.standort_id, b.hauskonto_standort_id, bel.standort_id) AS standort_id, b.hauskonto_art_id,
         b.zahlungsweg, b.herkunft, b.sammel_pos,
         COALESCE((SELECT kk.id FROM kassenbuchung kk WHERE b.sammel_id IS NOT NULL AND kk.sammel_id = b.sammel_id
                   AND kk.sammel_pos = 1 AND kk.topf = 'verfuegbar'), b.id) AS kopf_id
  FROM kassenbuchung b
  JOIN kassenbuchung_typ t ON t.id = b.typ_id
  LEFT JOIN datev_einstellung de ON true
  LEFT JOIN klient k ON k.id = b.klient_id
  LEFT JOIN LATERAL (
    SELECT z.standort_id
    FROM belegung bl JOIN zimmer z ON z.id = bl.zimmer_id
    WHERE bl.klient_id = b.klient_id
    ORDER BY (bl.einzug <= b.datum AND (bl.auszug IS NULL OR bl.auszug > b.datum)) DESC,
             (bl.einzug <= b.datum) DESC,
             abs(bl.einzug - b.datum)
    LIMIT 1
  ) bel ON b.klient_id IS NOT NULL`;

// Was an DATEV gehen kann (Migration 0094): keine Umbuchung zwischen den
// Toepfen (das Spargeld liegt vorher und nachher auf dem Traegerkonto), kein
// Startwert (Uebernahme eines Bestands; der Typ-JOIN schliesst ihn ohnehin
// aus) und kein Import vor "DATEV ab" -- den Altbestand hat die Kanzlei schon.
//
// Teil 5 (Migration 0095): einbehaltenes Geld (Umbuchung MIT Hauskonto am
// Konto einer Person) geht an DATEV -- es wechselt vom Verrechnungskonto der
// Klientengelder auf ein Erloeskonto. Buchungen direkt auf einem Hauskonto
// (Stromabschlag vom Traegerkonto) gehen NICHT an DATEV: die Kanzlei bucht den
// Kontoauszug ohnehin, sonst stuende es doppelt (Dennis, 05.12.2026).
const DATEV_RELEVANT = `(b.zahlungsweg <> 'umbuchung' OR (b.hauskonto_art_id IS NOT NULL AND b.klient_id IS NOT NULL))
  AND NOT (b.standort_id IS NOT NULL AND b.hauskonto_art_id IS NOT NULL) AND b.herkunft <> 'startwert'
  AND NOT (b.herkunft = 'import' AND de.datev_ab IS NOT NULL AND b.datum < de.datev_ab)`;

function stellen(n: number): number {
  return String(Math.abs(n)).length;
}

@Injectable()
export class DatevService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService,
    private readonly audit: AuditService
  ) {}

  private async pruefeRecht(aktion: "einstellen" | "datev-export") {
    if (!(await this.rechte.hatRecht("buchhaltung", aktion))) {
      throw new ForbiddenException(
        aktion === "einstellen" ? "Keine Berechtigung, die Buchhaltung einzustellen." : "Keine Berechtigung für den DATEV-Export."
      );
    }
  }

  // -------------------------------------------------------------------------
  // Einstellungen
  // -------------------------------------------------------------------------

  async einstellungen(): Promise<DatevEinstellungenDto> {
    // Wer exportiert, darf sehen, gegen welche Konten gebucht wird -- aendern
    // darf er sie nur mit "einstellen".
    if (!(await this.rechte.hatRecht("buchhaltung", "einstellen")) && !(await this.rechte.hatRecht("buchhaltung", "datev-export"))) {
      throw new ForbiddenException("Keine Berechtigung für die Buchhaltung.");
    }
    return this.db.withTenant((client) => this.ladeEinstellungen(client));
  }

  private async ladeEinstellung(client: PoolClient): Promise<DatevEinstellungDto> {
    const { rows } = await client.query("SELECT * FROM datev_einstellung");
    const r = rows[0];
    if (!r) return { ...STANDARD_EINSTELLUNG };
    return {
      beraternummer: r.beraternummer,
      mandantennummer: r.mandantennummer,
      wjBeginnMonat: r.wj_beginn_monat,
      kontenrahmen: r.kontenrahmen,
      sachkontenlaenge: r.sachkontenlaenge,
      diktatkuerzel: r.diktatkuerzel,
      namensregel: r.namensregel,
      kost2Aktenzeichen: r.kost2_aktenzeichen,
      festschreiben: r.festschreiben,
      bankkonto: r.bankkonto,
      datevAb: r.datev_ab,
      klientgeldKonto: r.klientgeld_konto,
    };
  }

  private async ladeEinstellungen(client: PoolClient): Promise<DatevEinstellungenDto> {
    const einstellung = await this.ladeEinstellung(client);
    const { rows: kassen } = await client.query(
      `SELECT s.id, s.name, s.kostenstelle, kk.konto
       FROM standort s LEFT JOIN datev_kassenkonto kk ON kk.standort_id = s.id
       ORDER BY s.name`
    );
    const { rows: typen } = await client.query(
      `SELECT t.id, t.bezeichnung, t.ist_hzl, t.aktiv, tk.gegenkonto, tk.bu_schluessel
       FROM kassenbuchung_typ t LEFT JOIN datev_typkonto tk ON tk.typ_id = t.id
       ORDER BY t.ist_hzl DESC, t.aktiv DESC, t.bezeichnung`
    );
    return {
      einstellung,
      kassen: kassen.map((k) => ({ standortId: k.id, standortName: k.name, konto: k.konto, kostenstelle: k.kostenstelle })),
      typen: typen.map((t) => ({
        typId: t.id,
        bezeichnung: t.bezeichnung,
        istHzl: t.ist_hzl,
        aktiv: t.aktiv,
        gegenkonto: t.gegenkonto,
        buSchluessel: t.bu_schluessel,
      })),
    };
  }

  async speichereEinstellungen(patch: EinstellungenPatch): Promise<DatevEinstellungenDto> {
    await this.pruefeRecht("einstellen");
    const { benutzerId, mandantId } = requireTenantContext();
    const e = patch.einstellung;
    return this.db.withTenant(async (client) => {
      const vorher = await this.ladeEinstellungen(client);
      await client.query(
        `INSERT INTO datev_einstellung (mandant_id, beraternummer, mandantennummer, wj_beginn_monat, kontenrahmen,
           sachkontenlaenge, diktatkuerzel, namensregel, kost2_aktenzeichen, festschreiben, geaendert_von, geaendert_am, bankkonto, datev_ab, klientgeld_konto)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now(), $12, $13, $14)
         ON CONFLICT (mandant_id) DO UPDATE SET
           beraternummer = EXCLUDED.beraternummer, mandantennummer = EXCLUDED.mandantennummer,
           wj_beginn_monat = EXCLUDED.wj_beginn_monat, kontenrahmen = EXCLUDED.kontenrahmen,
           sachkontenlaenge = EXCLUDED.sachkontenlaenge, diktatkuerzel = EXCLUDED.diktatkuerzel,
           namensregel = EXCLUDED.namensregel, kost2_aktenzeichen = EXCLUDED.kost2_aktenzeichen,
           festschreiben = EXCLUDED.festschreiben, geaendert_von = EXCLUDED.geaendert_von, geaendert_am = now(),
           bankkonto = EXCLUDED.bankkonto, datev_ab = EXCLUDED.datev_ab, klientgeld_konto = EXCLUDED.klientgeld_konto`,
        [mandantId, e.beraternummer, e.mandantennummer, e.wjBeginnMonat, e.kontenrahmen, e.sachkontenlaenge,
          e.diktatkuerzel || null, e.namensregel, e.kost2Aktenzeichen, e.festschreiben, benutzerId,
          e.bankkonto === undefined ? vorher.einstellung.bankkonto : e.bankkonto,
          e.datevAb === undefined ? vorher.einstellung.datevAb : e.datevAb,
          e.klientgeldKonto === undefined ? vorher.einstellung.klientgeldKonto : e.klientgeldKonto]
      );
      // Ein unbekannter oder fremder Standort/Typ ist per RLS unsichtbar und
      // scheitert am zusammengesetzten FK -- hier vorher als 400 abgefangen,
      // statt als roher Datenbankfehler.
      const bekannteStandorte = new Set(vorher.kassen.map((k) => k.standortId));
      const bekannteTypen = new Set(vorher.typen.map((t) => t.typId));
      for (const k of patch.kassen) {
        if (!bekannteStandorte.has(k.standortId)) throw new BadRequestException("Unbekannter Standort.");
        if (k.konto === null) {
          await client.query("DELETE FROM datev_kassenkonto WHERE standort_id = $1", [k.standortId]);
        } else {
          await client.query(
            `INSERT INTO datev_kassenkonto (standort_id, mandant_id, konto) VALUES ($1, $2, $3)
             ON CONFLICT (standort_id) DO UPDATE SET konto = EXCLUDED.konto`,
            [k.standortId, mandantId, k.konto]
          );
        }
      }
      for (const t of patch.typen) {
        if (!bekannteTypen.has(t.typId)) throw new BadRequestException("Unbekannter Buchungstyp.");
        if (t.gegenkonto === null) {
          await client.query("DELETE FROM datev_typkonto WHERE typ_id = $1", [t.typId]);
        } else {
          await client.query(
            `INSERT INTO datev_typkonto (typ_id, mandant_id, gegenkonto, bu_schluessel) VALUES ($1, $2, $3, $4)
             ON CONFLICT (typ_id) DO UPDATE SET gegenkonto = EXCLUDED.gegenkonto, bu_schluessel = EXCLUDED.bu_schluessel`,
            [t.typId, mandantId, t.gegenkonto, t.buSchluessel || null]
          );
        }
      }
      const nachher = await this.ladeEinstellungen(client);
      await this.audit.protokollieren(client, {
        modul: "buchhaltung",
        aktion: "einstellen",
        objektTyp: "datev_einstellung",
        objektId: null,
        vorher,
        nachher,
      });
      return nachher;
    });
  }

  // -------------------------------------------------------------------------
  // Vorpruefung
  // -------------------------------------------------------------------------

  async vorpruefung(monat: string): Promise<DatevVorpruefungDto> {
    await this.pruefeRecht("datev-export");
    return this.db.withTenant(async (client) => {
      const s = await this.stand(client, monat);
      return {
        monat,
        art: s.art,
        exportierbar: s.exportierbar,
        punkte: s.punkte,
        zeilen: s.kandidaten.map((k) => k.zeile),
        ausgelassen: s.ausgelassen.length,
        kassen: s.kassen,
        einnahmenCent: s.kassen.reduce((x, k) => x + k.einnahmenCent, 0),
        ausgabenCent: s.kassen.reduce((x, k) => x + k.ausgabenCent, 0),
      };
    });
  }

  /**
   * Was ein Export dieses Monats JETZT enthielte -- gemeinsam fuer Vorschau
   * und Export, damit beide nie auseinanderlaufen.
   */
  private async stand(client: PoolClient, monat: string): Promise<Stand> {
    const einstellung = await this.ladeEinstellung(client);
    const { rows: mandant } = await client.query("SELECT name FROM mandant LIMIT 1");
    const { rows: standortRows } = await client.query(
      "SELECT s.id, s.name, s.kostenstelle, kk.konto FROM standort s LEFT JOIN datev_kassenkonto kk ON kk.standort_id = s.id"
    );
    const standorte = new Map(standortRows.map((r) => [r.id as string, { name: r.name as string, kostenstelle: (r.kostenstelle as string | null)?.trim() || null, konto: r.konto as number | null }]));
    const { rows: typRows } = await client.query("SELECT typ_id, gegenkonto, bu_schluessel FROM datev_typkonto");
    const typkonten = new Map(typRows.map((r) => [r.typ_id as string, { gegenkonto: r.gegenkonto as number, bu: r.bu_schluessel as string | null }]));

    const beginn = `${monat}-01`;
    const ende = monatsende(monat);
    const { rows: quelle } = await client.query<Quellbuchung>(
      `${QUELLE_SELECT} WHERE ${DATEV_RELEVANT} AND b.datum BETWEEN $1::date AND $2::date ORDER BY b.datum, b.belegnummer, b.sammel_pos`,
      [beginn, ende]
    );
    const { rows: monatExport } = await client.query("SELECT 1 FROM datev_export WHERE monat = $1::date AND art = 'monat'", [beginn]);
    const art: "monat" | "nachtrag" = monatExport.length > 0 ? "nachtrag" : "monat";
    const { rows: posRows } = await client.query<Position>(
      `SELECT p.kassenbuchung_id, p.art, p.standort_id, p.konto, p.gegenkonto, p.betrag_cent
       FROM datev_export_position p JOIN kassenbuchung b ON b.id = p.kassenbuchung_id
       WHERE b.datum BETWEEN $1::date AND $2::date`,
      [beginn, ende]
    );
    const uebertragen = new Map<string, Position>();
    const storniertUebertragen = new Set<string>();
    for (const p of posRows) {
      if (p.art === "buchung") uebertragen.set(p.kassenbuchung_id, p);
      else storniertUebertragen.add(p.kassenbuchung_id);
    }

    const person = (q: Quellbuchung) =>
      q.klient_id ? personImText({ vorname: q.vorname ?? "", nachname: q.nachname ?? "", aktenzeichen: q.aktenzeichen ?? "" }, einstellung.namensregel) : null;

    const kandidaten: Kandidat[] = [];
    const ausgelassen: Quellbuchung[] = [];
    for (const q of quelle) {
      const position = uebertragen.get(q.id);
      let artZeile: "buchung" | "storno";
      if (!position) {
        // Nie uebertragen: storniert -> gar nicht erst an DATEV.
        if (q.storniert) {
          if (art === "monat") ausgelassen.push(q);
          continue;
        }
        artZeile = "buchung";
      } else if (q.storniert && !storniertUebertragen.has(q.id)) {
        artZeile = "storno";
      } else {
        continue;
      }

      // Eine Gegenbuchung nimmt exakt Standort und Konten der Originalzeile,
      // auch wenn sich die Einstellungen seitdem geaendert haben.
      const standortId = position ? position.standort_id : q.standort_id;
      const st = standortId ? standorte.get(standortId) : undefined;
      // Eine Ueberweisung ist keine Kassenbewegung: Bankkonto statt Kasse.
      const konto = position
        ? position.konto
        : q.zahlungsweg === "ueberweisung"
          ? einstellung.bankkonto
          : q.zahlungsweg === "umbuchung"
            ? einstellung.klientgeldKonto
            : (st?.konto ?? null);
      const tk = typkonten.get(q.typ_id);
      const gegenkonto = position ? position.gegenkonto : (tk?.gegenkonto ?? null);
      const einnahme = q.betrag_cent > 0;
      const sollHaben: "S" | "H" = (artZeile === "storno" ? !einnahme : einnahme) ? "S" : "H";
      const p = person(q);
      const zeile: DatevVorschauZeileDto = {
        kassenbuchungId: q.id,
        art: artZeile,
        umsatzCent: Math.abs(q.betrag_cent),
        sollHaben,
        konto,
        gegenkonto,
        datum: q.datum,
        belegfeld1: belegnummerText(q.belegnummer),
        belegfeld2: artZeile === "storno" ? belegnummerText(q.belegnummer) : "",
        buchungstext: buchungstext({
          typ: q.typ,
          zweck: q.verwendungszweck,
          isoWoche: q.ist_hzl ? q.iso_woche : null,
          person: p,
          storno: artZeile === "storno",
        }),
        kost1: st?.kostenstelle ?? "",
        kost2: einstellung.kost2Aktenzeichen && q.aktenzeichen ? q.aktenzeichen : "",
        standortName: st?.name ?? null,
      };
      kandidaten.push({ quelle: q, art: artZeile, standortId, konto, gegenkonto, buSchluessel: position ? null : (tk?.bu ?? null), sollHaben, zeile });
    }

    const kassen = await this.kassensummen(client, monat, standorte);
    const punkte = await this.pruefpunkte(client, { monat, art, einstellung, standorte, kandidaten, ausgelassen, kassen, typkonten });
    const exportierbar = kandidaten.length > 0 && !punkte.some((p) => p.stufe === "fehler");
    return { monat, art, einstellung, traegerName: mandant[0]?.name ?? "", standorte, kandidaten, ausgelassen, punkte, kassen, exportierbar };
  }

  /**
   * Bestand je Standortkasse: Anfang, Ein-/Ausgaben im Monat, Ende -- nach dem
   * Kassenbuch (nicht nach dem, was schon exportiert ist). Dazu die Pruefung
   * "an einem Tag im Minus", deshalb ueber die ganze Historie bis Monatsende.
   */
  private async kassensummen(
    client: PoolClient,
    monat: string,
    standorte: Stand["standorte"]
  ): Promise<DatevKassenSummeDto[] & { minus?: { standortName: string; datum: string; cent: number }[] }> {
    const beginn = `${monat}-01`;
    const { rows } = await client.query<{ standort_id: string | null; datum: string; summe: string }>(
      `SELECT q.standort_id, q.datum, sum(q.betrag_cent) AS summe
       FROM (${QUELLE_SELECT} WHERE ${DATEV_RELEVANT} AND b.zahlungsweg = 'bar' AND NOT b.storniert AND b.datum <= $1::date) q
       GROUP BY q.standort_id, q.datum ORDER BY q.datum`,
      [monatsende(monat)]
    );
    const je = new Map<string, DatevKassenSummeDto & { lauf: number }>();
    const minus: { standortName: string; datum: string; cent: number }[] = [];
    for (const r of rows) {
      if (!r.standort_id) continue;
      const st = standorte.get(r.standort_id);
      let k = je.get(r.standort_id);
      if (!k) {
        k = { standortId: r.standort_id, standortName: st?.name ?? "?", konto: st?.konto ?? null, anfangCent: 0, einnahmenCent: 0, ausgabenCent: 0, endeCent: 0, lauf: 0 };
        je.set(r.standort_id, k);
      }
      const summe = Number(r.summe);
      k.lauf += summe;
      if (r.datum < beginn) {
        k.anfangCent += summe;
      } else {
        if (summe > 0) k.einnahmenCent += summe;
        else k.ausgabenCent -= summe;
        if (k.lauf < 0) minus.push({ standortName: k.standortName, datum: r.datum, cent: k.lauf });
      }
      k.endeCent = k.lauf;
    }
    const liste = [...je.values()]
      .filter((k) => k.einnahmenCent > 0 || k.ausgabenCent > 0 || k.anfangCent !== 0)
      .map(({ lauf: _lauf, ...k }) => k)
      .sort((a, b) => a.standortName.localeCompare(b.standortName, "de"));
    return Object.assign(liste, { minus });
  }

  private async pruefpunkte(
    client: PoolClient,
    s: {
      monat: string;
      art: "monat" | "nachtrag";
      einstellung: DatevEinstellungDto;
      standorte: Stand["standorte"];
      kandidaten: Kandidat[];
      ausgelassen: Quellbuchung[];
      kassen: DatevKassenSummeDto[] & { minus?: { standortName: string; datum: string; cent: number }[] };
      typkonten: Map<string, { gegenkonto: number; bu: string | null }>;
    }
  ): Promise<DatevPruefpunktDto[]> {
    const punkte: DatevPruefpunktDto[] = [];
    const e = s.einstellung;
    const neu = s.kandidaten.filter((k) => k.art === "buchung");

    if (!e.beraternummer || !e.mandantennummer) {
      punkte.push({ stufe: "fehler", code: "nummern-fehlen", titel: "Berater- und Mandantennummer fehlen", text: "Beide stehen im Kopf jedes Buchungsstapels. Sie kommen von der Steuerkanzlei.", ziel: "einstellungen" });
    }

    const ohneStandort = neu.filter((k) => !k.standortId);
    if (ohneStandort.length > 0) {
      punkte.push({
        stufe: "fehler",
        code: "standort-unbekannt",
        titel: `${ohneStandort.length} ${ohneStandort.length === 1 ? "Buchung" : "Buchungen"} ohne Kasse`,
        text: `Die Klient:in hatte nie eine Belegung, deshalb ist unklar, aus welcher Standortkasse das Geld kam (${ohneStandort.slice(0, 3).map((k) => belegnummerText(k.quelle.belegnummer)).join(", ")}). Bitte eine Belegung eintragen.`,
        ziel: "buchungen",
      });
    }

    const ohneKasse = new Map<string, number>();
    const ohneBank = neu.filter((k) => k.quelle.zahlungsweg === "ueberweisung" && k.konto === null);
    if (ohneBank.length > 0) {
      punkte.push({
        stufe: "fehler",
        code: "bankkonto-fehlt",
        titel: "Bankkonto fehlt",
        text: `${ohneBank.length} ${ohneBank.length === 1 ? "Überweisung" : "Überweisungen"} im Monat. Eine Überweisung geht nicht über die Kasse, sondern über das Bankkonto. Bitte unter Buchhaltung (DATEV) eintragen.`,
        ziel: "einstellungen",
      });
    }
    const ohneKlientgeld = neu.filter((k) => k.quelle.zahlungsweg === "umbuchung" && k.konto === null);
    if (ohneKlientgeld.length > 0) {
      punkte.push({
        stufe: "fehler",
        code: "klientgeld-konto-fehlt",
        titel: "Konto für Klientengelder fehlt",
        text: `${ohneKlientgeld.length} ${ohneKlientgeld.length === 1 ? "Buchung" : "Buchungen"} mit einbehaltenem Geld (z. B. Stromgeld). Es geht nicht über die Kasse, sondern vom Verrechnungskonto der Klientengelder auf das Konto der Art. Bitte unter Buchhaltung (DATEV) eintragen.`,
        ziel: "einstellungen",
      });
    }
    const imp = neu.filter((k) => k.quelle.herkunft === "import");
    if (imp.length > 0 && !e.datevAb) {
      punkte.push({
        stufe: "warnung",
        code: "import-ohne-datev-ab",
        titel: `${imp.length} importierte ${imp.length === 1 ? "Buchung" : "Buchungen"} gehen mit`,
        text: "Hat die Kanzlei diese Buchungen schon aus dem Vorsystem? Dann unter Buchhaltung (DATEV) „DATEV ab“ setzen.",
        ziel: "einstellungen",
      });
    }
    for (const k of neu) if (k.standortId && k.konto === null && k.quelle.zahlungsweg === "bar") ohneKasse.set(s.standorte.get(k.standortId)?.name ?? "?", (ohneKasse.get(s.standorte.get(k.standortId)?.name ?? "?") ?? 0) + 1);
    for (const [name, n] of ohneKasse) {
      punkte.push({ stufe: "fehler", code: "kassenkonto-fehlt", titel: `Kasse ${name} hat kein Kassenkonto`, text: `${n} ${n === 1 ? "Buchung" : "Buchungen"} betroffen.`, ziel: "einstellungen" });
    }

    const ohneGegenkonto = new Map<string, number>();
    for (const k of neu) if (k.gegenkonto === null) ohneGegenkonto.set(k.quelle.typ, (ohneGegenkonto.get(k.quelle.typ) ?? 0) + 1);
    for (const [typ, n] of ohneGegenkonto) {
      punkte.push({ stufe: "fehler", code: "gegenkonto-fehlt", titel: `${n} ${n === 1 ? "Buchung" : "Buchungen"} vom Typ „${typ}“ ohne Gegenkonto`, text: "Export gesperrt, bis dem Typ ein Konto zugeordnet ist.", ziel: "einstellungen" });
    }

    // Kassen sind Sachkonten (hoechstens so viele Stellen wie eingestellt);
    // ein Gegenkonto darf eine Stelle mehr haben (Personenkonto).
    const zuLang = new Set<string>();
    for (const k of neu) {
      if (k.konto !== null && stellen(k.konto) > e.sachkontenlaenge) zuLang.add(`Kassenkonto ${k.konto}`);
      if (k.gegenkonto !== null && stellen(k.gegenkonto) > e.sachkontenlaenge + 1) zuLang.add(`Gegenkonto ${k.gegenkonto}`);
    }
    if (zuLang.size > 0) {
      punkte.push({ stufe: "fehler", code: "konto-zu-lang", titel: "Kontonummer zu lang", text: `${[...zuLang].join(", ")} passt nicht zur Sachkontenlänge ${e.sachkontenlaenge}.`, ziel: "einstellungen" });
    }

    const ids = s.kandidaten.map((k) => k.quelle.id);
    if (ids.length > 0) {
      const { rows } = await client.query<{ belegnummer: number }>(
        `SELECT b.belegnummer FROM kassenbuchung_stornoantrag a JOIN kassenbuchung b ON b.id = a.kassenbuchung_id
         WHERE a.status = 'beantragt' AND a.kassenbuchung_id = ANY($1) ORDER BY b.belegnummer`,
        [ids]
      );
      if (rows.length > 0) {
        punkte.push({
          stufe: "warnung",
          code: "storno-offen",
          titel: `${rows.length} offene${rows.length === 1 ? "r" : ""} Storno-Antr${rows.length === 1 ? "ag" : "äge"} (${rows.slice(0, 3).map((r) => belegnummerText(r.belegnummer)).join(", ")})`,
          text: "Wird als gültige Buchung übertragen. Wird der Antrag später genehmigt, folgt eine Gegenbuchung im Nachtrag. Besser vorher entscheiden.",
          ziel: "buchungen",
        });
      }
    }

    for (const m of (s.kassen.minus ?? []).slice(0, 3)) {
      punkte.push({ stufe: "warnung", code: "kasse-negativ", titel: `Kasse ${m.standortName} am ${m.datum.slice(8, 10)}.${m.datum.slice(5, 7)}. im Minus (${(m.cent / 100).toFixed(2).replace(".", ",")} €)`, text: "Eine Kasse kann nicht negativ sein, DATEV meldet das beim Einlesen. Meist fehlt eine Einzahlung." });
    }

    const ohneKostenstelle = new Set<string>();
    for (const k of neu) if (k.standortId && !s.standorte.get(k.standortId)?.kostenstelle) ohneKostenstelle.add(s.standorte.get(k.standortId)?.name ?? "?");
    for (const name of ohneKostenstelle) {
      punkte.push({ stufe: "warnung", code: "kostenstelle-fehlt", titel: `Standort ${name} ohne Kostenstelle`, text: "Wird ohne KOST1 übertragen. Die Kostenstelle steht im Steckbrief des Standorts." });
    }

    const { rows: heute } = await client.query<{ monat: string }>("SELECT to_char(CURRENT_DATE, 'YYYY-MM') AS monat");
    if (s.monat >= heute[0].monat) {
      punkte.push({ stufe: "warnung", code: "monat-laeuft", titel: "Der Monat ist noch nicht vorbei", text: "Alles, was danach noch mit Datum in diesem Monat gebucht wird, geht in einen Nachtrag." });
    }

    if (s.ausgelassen.length > 0) {
      punkte.push({ stufe: "info", code: "storniert-ausgelassen", titel: `${s.ausgelassen.length} ${s.ausgelassen.length === 1 ? "Buchung" : "Buchungen"} vor dem Export storniert`, text: "Werden nicht übertragen, stehen aber im Exportprotokoll." });
    }

    if (s.kandidaten.length === 0) {
      punkte.push({
        stufe: "info",
        code: "nichts-zu-tun",
        titel: s.art === "nachtrag" ? "Seit dem letzten Export hat sich nichts geändert" : "Keine Buchungen in diesem Monat",
        text: "Es gibt nichts zu exportieren.",
      });
    } else if (!punkte.some((p) => p.stufe === "fehler")) {
      const stornos = s.kandidaten.length - neu.length;
      const kassenAnzahl = new Set(s.kandidaten.map((k) => k.standortId)).size;
      punkte.unshift({
        stufe: "ok",
        code: "bereit",
        titel: `${neu.length} ${neu.length === 1 ? "Buchung" : "Buchungen"}${stornos ? ` und ${stornos} Storno${stornos === 1 ? "" : "s"}` : ""} in ${kassenAnzahl} ${kassenAnzahl === 1 ? "Kasse" : "Kassen"}`,
        text: "Alle mit Belegnummer, Kassenkonto und Gegenkonto.",
      });
    }
    return punkte;
  }

  // -------------------------------------------------------------------------
  // Export
  // -------------------------------------------------------------------------

  async exportieren(monat: string): Promise<DatevExportDto> {
    await this.pruefeRecht("datev-export");
    const { mandantId, benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      // Zwei gleichzeitige Exporte desselben Traegers wuerden dieselben Buchungen
      // berechnen; der zweite scheiterte zwar am eindeutigen Index, aber erst
      // nach dem Bau aller PDFs. Die Sperre laesst ihn warten und dann den
      // tatsaechlichen Stand sehen.
      await client.query("SELECT pg_advisory_xact_lock(hashtext('datev_export'), hashtext($1))", [mandantId]);
      const s = await this.stand(client, monat);
      if (!s.exportierbar) {
        throw new BadRequestException({ message: "Der Export ist so nicht möglich. Siehe Vorprüfung.", punkte: s.punkte });
      }
      const { rows: nr } = await client.query<{ naechste: number; nachtrag: number; heute: string; jetzt: Date; name: string | null }>(
        `SELECT COALESCE((SELECT max(nummer) FROM datev_export), 0) + 1 AS naechste,
                COALESCE((SELECT max(nachtrag_nr) FROM datev_export WHERE monat = $1::date), 0) + 1 AS nachtrag,
                to_char(now(), 'DD.MM.YYYY, HH24:MI') AS heute, now() AS jetzt,
                (SELECT name FROM benutzer WHERE id = $2) AS name`,
        [`${monat}-01`, benutzerId]
      );
      const nummer = nr[0].naechste;
      const nummerText = datevExportNummer(nummer);
      const nachtragNr = s.art === "nachtrag" ? nr[0].nachtrag : null;
      const jetzt = new Date(nr[0].jetzt);

      const zeilen: DatevZeile[] = s.kandidaten.map((k) => ({
        umsatzCent: k.zeile.umsatzCent,
        sollHaben: k.sollHaben,
        konto: k.konto!,
        gegenkonto: k.gegenkonto!,
        buSchluessel: k.buSchluessel,
        datum: k.zeile.datum,
        belegfeld1: k.zeile.belegfeld1,
        belegfeld2: k.zeile.belegfeld2,
        buchungstext: k.zeile.buchungstext,
        kost1: k.zeile.kost1,
        kost2: k.zeile.kost2,
      }));
      const stapel = datevStapel({
        einstellung: s.einstellung,
        monat,
        bezeichnung: `hecaso ${nummerText}${nachtragNr ? ` Nachtrag ${nachtragNr}` : ""}`,
        erzeugtAm: jetzt,
        zeilen,
      });
      const stapelName = `EXTF_Buchungsstapel_${monat}${nachtragNr ? `_Nachtrag-${nachtragNr}` : ""}.csv`;
      const dateien: ZipDatei[] = [{ name: stapelName, inhalt: stapel }];

      // Belege: einer je Buchung, auch fuer Gegenbuchungen (dann mit Storno-Vermerk).
      const ids = s.kandidaten.map((k) => k.quelle.kopf_id);
      const { rows: unterschriften } = await client.query<{ kassenbuchung_id: string; bild: Buffer }>(
        "SELECT kassenbuchung_id, bild FROM unterschrift WHERE kassenbuchung_id = ANY($1)",
        [ids]
      );
      const bilder = new Map(unterschriften.map((u) => [u.kassenbuchung_id, u.bild]));
      for (const k of s.kandidaten) {
        const q = k.quelle;
        const st = k.standortId ? s.standorte.get(k.standortId) : undefined;
        const pdf = await belegPdf({
          traegerName: s.traegerName,
          belegnummer: k.zeile.belegfeld1,
          datum: q.datum,
          erfasstAm: q.erstellt_am,
          betragCent: q.betrag_cent,
          typ: q.typ,
          text: q.verwendungszweck,
          person: q.klient_id ? personImText({ vorname: q.vorname ?? "", nachname: q.nachname ?? "", aktenzeichen: q.aktenzeichen ?? "" }, s.einstellung.namensregel) : null,
          standortName: st?.name ?? "",
          konto: k.konto!,
          gegenkonto: k.gegenkonto!,
          kost1: k.zeile.kost1,
          storniert: q.storniert && q.storniert_am ? { am: q.storniert_am, grund: q.storno_grund ?? "" } : null,
          unterschriftPng: bilder.get(q.kopf_id) ?? null,
          exportNummer: nummerText,
        });
        // Teile einer Sammelbuchung teilen die Belegnummer -- Dateiname je Teil.
        const teil = q.sammel_pos ? `-${q.sammel_pos}` : "";
        dateien.push({ name: `belege/${k.zeile.belegfeld1}${teil}${k.art === "storno" ? "_Storno" : ""}.pdf`, inhalt: pdf });
      }

      // Externe Belege (Bon, Rechnung; Migration 0095) liegen daneben, benannt
      // nach der Belegnummer -- einmal je Buchung, nicht je Teil, und nicht
      // noch einmal bei einer Gegenbuchung. Ersetzte Belege gehen nicht mit.
      const mitBeleg = [...new Set(s.kandidaten.filter((k) => k.art === "buchung").map((k) => k.quelle.kopf_id))];
      const { rows: externe } = await client.query<{ kassenbuchung_id: string; inhalt: Buffer; mime_type: string }>(
        `SELECT kassenbuchung_id, inhalt, mime_type FROM kassenbuchung_beleg
         WHERE kassenbuchung_id = ANY($1) AND ersetzt_am IS NULL ORDER BY hochgeladen_am`,
        [mitBeleg]
      );
      const zaehler = new Map<string, number>();
      for (const e of externe) {
        const k = s.kandidaten.find((x) => x.quelle.kopf_id === e.kassenbuchung_id)!;
        const n = (zaehler.get(e.kassenbuchung_id) ?? 0) + 1;
        zaehler.set(e.kassenbuchung_id, n);
        const endung = e.mime_type === "application/pdf" ? "pdf" : e.mime_type === "image/png" ? "png" : "jpg";
        dateien.push({ name: `belege/${k.zeile.belegfeld1}_Original-${n}.${endung}`, inhalt: e.inhalt });
      }

      // Kassenbericht je Standort -- nur beim Monatsexport; ein Nachtrag
      // aendert nur wenige Zeilen, der Bericht dafuer waere irrefuehrend.
      if (s.art === "monat") {
        const { rows: alle } = await client.query<Quellbuchung>(
          `${QUELLE_SELECT} WHERE ${DATEV_RELEVANT} AND b.zahlungsweg = 'bar' AND b.datum BETWEEN $1::date AND $2::date ORDER BY b.datum, b.belegnummer, b.sammel_pos`,
          [`${monat}-01`, monatsende(monat)]
        );
        for (const kasse of s.kassen) {
          const st = s.standorte.get(kasse.standortId);
          const pdf = await kassenberichtPdf({
            traegerName: s.traegerName,
            standortName: kasse.standortName,
            konto: kasse.konto ?? 0,
            kost1: st?.kostenstelle ?? "",
            monatLesbar: monatLesbar(monat),
            anfangCent: kasse.anfangCent,
            buchungen: alle
              .filter((q) => q.standort_id === kasse.standortId)
              .map((q) => ({ belegnummer: belegnummerText(q.belegnummer), datum: q.datum, text: q.typ + (q.verwendungszweck ? ` ${q.verwendungszweck}` : ""), betragCent: q.betrag_cent, storniert: q.storniert })),
            exportNummer: nummerText,
          });
          dateien.push({ name: `kassenbericht/${dateiteil(kasse.standortName)}_${monat}.pdf`, inhalt: pdf });
        }
      }

      const stapelHash = createHash("sha256").update(stapel).digest("hex");
      const protokollName = `exportprotokoll_${nummerText}.pdf`;
      const e = s.einstellung;
      const protokoll = await protokollPdf({
        traegerName: s.traegerName,
        exportNummer: nummerText,
        art: nachtragNr ? `Nachtrag ${nachtragNr} für` : "Monat",
        monatLesbar: monatLesbar(monat),
        erstelltAm: nr[0].heute,
        erstelltVon: nr[0].name ?? "",
        einstellungen: [
          ["Beraternummer / Mandant", `${e.beraternummer} / ${e.mandantennummer}`],
          ["Kontenrahmen", `${DATEV_KONTENRAHMEN_LABEL[e.kontenrahmen]}, ${e.sachkontenlaenge} Stellen`],
          ["Klient:innen im Text", e.namensregel === "aktenzeichen" ? "nur Aktenzeichen" : e.namensregel === "initialen" ? "Initialen und Aktenzeichen" : "voller Name"],
          ["Festschreibung", e.festschreiben ? "ja" : "nein"],
        ],
        uebertragen: s.kandidaten.map((k) => ({
          belegnummer: k.zeile.belegfeld1,
          datum: k.zeile.datum,
          art: k.art === "storno" ? "Storno" : "Buchung",
          konto: k.konto!,
          gegenkonto: k.gegenkonto!,
          sollHaben: k.sollHaben,
          betragCent: k.zeile.umsatzCent,
        })),
        ausgelassen: s.ausgelassen.map((q) => ({ belegnummer: belegnummerText(q.belegnummer), datum: q.datum, grund: q.storno_grund ?? "storniert" })),
        stapelHash,
        dateien: [...dateien.map((d) => d.name), protokollName],
      });
      dateien.push({ name: protokollName, inhalt: protokoll });

      const zip = erzeugeZip(dateien, jetzt);
      const dateiname = `hecaso_${nummerText}_${monat}${nachtragNr ? `_Nachtrag-${nachtragNr}` : ""}.zip`;
      const umsatz = s.kandidaten.reduce((x, k) => x + k.zeile.umsatzCent, 0);
      const { rows: neu } = await client.query<{ id: string }>(
        `INSERT INTO datev_export (mandant_id, nummer, monat, art, nachtrag_nr, anzahl_buchungen, umsatz_cent, datei, datei_hash, dateiname, einstellungen, erstellt_von, erstellt_am)
         VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
        [mandantId, nummer, `${monat}-01`, s.art, nachtragNr, s.kandidaten.length, umsatz, zip,
          createHash("sha256").update(zip).digest("hex"), dateiname, JSON.stringify(e), benutzerId, jetzt]
      );
      const exportId = neu[0].id;
      for (const k of s.kandidaten) {
        await client.query(
          `INSERT INTO datev_export_position (mandant_id, export_id, kassenbuchung_id, art, standort_id, konto, gegenkonto, betrag_cent)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [mandantId, exportId, k.quelle.id, k.art, k.standortId, k.konto, k.gegenkonto, k.quelle.betrag_cent]
        );
      }
      await this.audit.protokollieren(client, {
        modul: "buchhaltung",
        aktion: "datev-export",
        objektTyp: "datev_export",
        objektId: exportId,
        nachher: { nummer: nummerText, monat, art: s.art, buchungen: s.kandidaten.length },
      });
      return (await this.ladeExporte(client, exportId))[0];
    });
  }

  // -------------------------------------------------------------------------
  // Verlauf und Download
  // -------------------------------------------------------------------------

  private async ladeExporte(client: PoolClient, id?: string): Promise<DatevExportDto[]> {
    const { rows } = await client.query(
      `SELECT e.id, e.nummer, to_char(e.monat, 'YYYY-MM') AS monat, e.art, e.nachtrag_nr, e.anzahl_buchungen, e.umsatz_cent,
              e.dateiname, e.datei_hash, e.erstellt_am, b.name AS erstellt_von_name
       FROM datev_export e LEFT JOIN benutzer b ON b.id = e.erstellt_von
       ${id ? "WHERE e.id = $1" : ""}
       ORDER BY e.nummer DESC`,
      id ? [id] : []
    );
    return rows.map((r) => ({
      id: r.id,
      nummer: datevExportNummer(r.nummer),
      monat: r.monat,
      art: r.art,
      nachtragNr: r.nachtrag_nr,
      anzahlBuchungen: r.anzahl_buchungen,
      umsatzCent: Number(r.umsatz_cent),
      dateiname: r.dateiname,
      dateiHash: r.datei_hash,
      erstelltAm: new Date(r.erstellt_am).toISOString(),
      erstelltVonName: r.erstellt_von_name,
    }));
  }

  async verlauf(): Promise<DatevVerlaufDto> {
    await this.pruefeRecht("datev-export");
    return this.db.withTenant(async (client) => {
      const exporte = await this.ladeExporte(client);
      // Je exportiertem Monat: was kam seitdem dazu (nicht stornierte, nie
      // uebertragene Buchungen) und was wurde nach der Uebertragung storniert.
      const { rows: offen } = await client.query(
        `SELECT to_char(e.monat, 'YYYY-MM') AS monat,
           (SELECT count(*) FROM kassenbuchung b
             WHERE date_trunc('month', b.datum) = e.monat AND NOT b.storniert
               AND NOT EXISTS (SELECT 1 FROM datev_export_position p WHERE p.kassenbuchung_id = b.id AND p.art = 'buchung'))::int AS neu,
           (SELECT count(*) FROM kassenbuchung b
             JOIN datev_export_position p ON p.kassenbuchung_id = b.id AND p.art = 'buchung'
             WHERE date_trunc('month', b.datum) = e.monat AND b.storniert
               AND NOT EXISTS (SELECT 1 FROM datev_export_position s WHERE s.kassenbuchung_id = b.id AND s.art = 'storno'))::int AS stornos
         FROM datev_export e WHERE e.art = 'monat' ORDER BY e.monat`
      );
      const { rows: naechster } = await client.query<{ monat: string | null }>(
        `SELECT to_char(min(date_trunc('month', b.datum)), 'YYYY-MM') AS monat
         FROM kassenbuchung b
         WHERE NOT EXISTS (SELECT 1 FROM datev_export e WHERE e.art = 'monat' AND e.monat = date_trunc('month', b.datum))`
      );
      return {
        exporte,
        offeneNachtraege: offen.filter((o) => o.neu > 0 || o.stornos > 0).map((o) => ({ monat: o.monat, neueBuchungen: o.neu, stornos: o.stornos })),
        naechsterMonat: naechster[0]?.monat ?? null,
      };
    });
  }

  async datei(id: string): Promise<{ datei: Buffer; dateiname: string }> {
    await this.pruefeRecht("datev-export");
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<{ datei: Buffer; dateiname: string; datei_hash: string }>(
        "SELECT datei, dateiname, datei_hash FROM datev_export WHERE id = $1",
        [id]
      );
      if (rows.length === 0) throw new NotFoundException("Export nicht gefunden.");
      // Die gespeicherte Datei gegen ihren Hash pruefen, bevor sie rausgeht:
      // was hier ausgeliefert wird, muss das sein, was damals erzeugt wurde.
      if (createHash("sha256").update(rows[0].datei).digest("hex") !== rows[0].datei_hash) {
        throw new ConflictException("Die gespeicherte Exportdatei stimmt nicht mit ihrer Prüfsumme überein.");
      }
      await this.audit.protokollieren(client, { modul: "buchhaltung", aktion: "datev-export-herunterladen", objektTyp: "datev_export", objektId: id });
      return { datei: rows[0].datei, dateiname: rows[0].dateiname };
    });
  }
}

function dateiteil(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/ß/g, "ss")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "Standort";
}
