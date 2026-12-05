import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { PoolClient } from "pg";
import type {
  AuszahlungsplanTeilDto,
  KassenbuchEinstellungDto,
  KassenbuchImportDto,
  KassenbuchImportEingabe,
  KassenbuchImportPruefungDto,
  KassenbuchImportPruefZeileDto,
  KassenbuchNachArtDto,
  KassenbuchStartwertEingabe,
  KassenbuchUebernahmeDto,
  KassenbuchVorgabeDto,
  SpartopfAntragDto,
} from "@zimmerakte/shared";
import { formatBelegnummer } from "@zimmerakte/shared";
import { DatabaseService } from "../database/database.service";
import { requireTenantContext } from "../common/tenant-context";
import {
  ermittleErlaubteStandortIds,
  klientIstArchiviert,
  klientIstErlaubt,
  klientStandortBedingung,
  standortIdBedingung,
  standortIstErlaubt,
} from "../common/standort-restriction";
import { isPgError } from "../common/pg-error";
import { isoWoche } from "../common/iso-woche";
import { RechteService } from "../rechte/rechte.service";
import { AuditService } from "../audit/audit.service";
import { auszahlungsplaeneLesen, spartopfAntraegeLesen } from "./kassenbuch-lesen";
import { datumDeutsch, ibanKurz } from "./kassenbuchung.service";
import { nachArtPdf, quittungPdf, sammelquittungPdf, type QuittungTeil } from "./kassenbuch-quittung-pdf";

const UNIQUE_VIOLATION = "23505";
const MAX_IMPORT_ZEILEN = 5000;

/**
 * Erweiterungen des Kassenbuchs aus dem Konzept vom 05.12.2026: Quittungen,
 * Auszahlungsplan, Spartopf mit Freigabe, Startwert, Import und die
 * Auswertung nach Art. Das Buchen selbst (auch Sammelbuchung und Auszahlung
 * aus dem Spartopf) bleibt in KassenbuchungService.anlegen() -- es gibt
 * genau einen Weg, eine Buchung mit Unterschrift anzulegen.
 */
@Injectable()
export class KassenbuchErweiterungService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService,
    private readonly audit: AuditService
  ) {}

  // -------------------------------------------------------------------------
  // Quittungen
  // -------------------------------------------------------------------------

  /**
   * Quittung (bar), Auszahlungsbeleg (Ueberweisung) oder "Auszahlung aus
   * Erspartem" fuer eine Buchung -- bei einer Sammelbuchung fuer die ganze
   * Klammer, egal welcher Teil angefragt wird. Jeder Druck geht ins
   * Audit-Log; ab dem zweiten steht "Kopie" im Fuss.
   */
  async quittung(id: string): Promise<{ pdf: Buffer; dateiname: string }> {
    const { benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const { rows: start } = await client.query("SELECT sammel_id FROM kassenbuchung WHERE id = $1", [id]);
      if (!start[0]) throw new NotFoundException("Buchung nicht gefunden.");
      const { rows } = await client.query(
        `SELECT b.*, COALESCE(t.bezeichnung, 'Startwert') AS typ, t.spartopf, ha.bezeichnung AS hauskonto,
                k.vorname, k.nachname, k.aktenzeichen, s.name AS hauskasse, mb.name AS fachkraft
         FROM kassenbuchung b
         LEFT JOIN kassenbuchung_typ t ON t.id = b.typ_id
         LEFT JOIN hauskonto_art ha ON ha.id = b.hauskonto_art_id
         LEFT JOIN klient k ON k.id = b.klient_id
         LEFT JOIN standort s ON s.id = b.standort_id
         LEFT JOIN benutzer mb ON mb.id = b.gebucht_von
         WHERE ${start[0].sammel_id ? "b.sammel_id = $1" : "b.id = $1"}
         ORDER BY b.sammel_pos, b.topf DESC`,
        [start[0].sammel_id ?? id]
      );
      const kopf = rows[0];
      const erlaubt = kopf.klient_id
        ? await klientIstErlaubt(client, benutzerId, kopf.klient_id)
        : await standortIstErlaubt(client, benutzerId, kopf.standort_id);
      if (!erlaubt) throw new NotFoundException("Buchung nicht gefunden.");
      if (kopf.herkunft !== "erfasst") throw new BadRequestException("Für Startwerte und importierte Buchungen gibt es keine Quittung.");

      // Standort fuer die Anschrift: Hauskasse direkt, sonst die Belegung am Buchungstag.
      const { rows: ort } = await client.query(
        kopf.standort_id
          ? "SELECT name, adresse FROM standort WHERE id = $1"
          : `SELECT s.name, s.adresse FROM belegung bl JOIN zimmer z ON z.id = bl.zimmer_id JOIN standort s ON s.id = z.standort_id
             WHERE bl.klient_id = $1 AND bl.einzug <= $2::date AND (bl.auszug IS NULL OR bl.auszug >= $2::date)
             ORDER BY bl.einzug DESC LIMIT 1`,
        kopf.standort_id ? [kopf.standort_id] : [kopf.klient_id, kopf.datum]
      );
      const { rows: traeger } = await client.query("SELECT name, hauptsitz FROM traeger_angaben");
      const { rows: mandant } = await client.query("SELECT name FROM mandant");
      const { rows: sd } = kopf.klient_id
        ? await client.query("SELECT bankkonto, iban FROM klient_stammdaten WHERE klient_id = $1", [kopf.klient_id])
        : { rows: [] as any[] };
      const { rows: u } = await client.query("SELECT bild, bild_hash FROM unterschrift WHERE kassenbuchung_id = $1", [kopf.id]);

      const teile: QuittungTeil[] = [];
      for (const r of rows) {
        if (r.zahlungsweg === "umbuchung" && r.topf === "angespart") continue;
        teile.push({
          pos: r.sammel_pos ?? 1,
          typ: r.typ,
          zweck: r.verwendungszweck,
          betragCent: r.betrag_cent,
          // Einbehalten ist auch eine Umbuchung, landet aber im Haus, nicht im Spartopf.
          angespart: r.zahlungsweg === "umbuchung" && !r.hauskonto_art_id,
          einbehalten: r.klient_id && r.hauskonto_art_id ? r.hauskonto : null,
        });
      }
      const spartopfStand = async (bis: string) => {
        const { rows: st } = await client.query(
          `SELECT COALESCE(SUM(betrag_cent), 0) AS stand FROM kassenbuchung
           WHERE klient_id = $1 AND topf = 'angespart' AND NOT storniert AND erstellt_am <= $2`,
          [kopf.klient_id, bis]
        );
        return Number(st[0].stand);
      };
      const auszahlen = rows.find((r) => r.spartopf === "auszahlen");
      let spartopf = null;
      if (auszahlen) {
        const nachher = await spartopfStand(auszahlen.erstellt_am);
        spartopf = { anschaffung: auszahlen.verwendungszweck, vorherCent: nachher - auszahlen.betrag_cent, nachherCent: nachher };
      }
      const angespartDanach = rows.some((r) => r.topf === "angespart") ? await spartopfStand(kopf.erstellt_am) : null;

      const { rows: drucke } = await client.query(
        "SELECT count(*)::int AS n FROM audit_log WHERE modul = 'kassenbuch' AND aktion = 'quittung.gedruckt' AND objekt_id = $1",
        [kopf.id]
      );
      const druckNummer = drucke[0].n + 1;
      await this.audit.protokollieren(client, {
        modul: "kassenbuch",
        aktion: "quittung.gedruckt",
        objektTyp: "kassenbuchung",
        objektId: kopf.id,
        nachher: { druck: druckNummer },
      });
      const { rows: ich } = await client.query("SELECT name FROM benutzer WHERE id = $1", [benutzerId]);
      const weg = rows.find((r) => r.zahlungsweg !== "umbuchung")?.zahlungsweg ?? "bar";
      const summe = rows.filter((r) => r.topf === "verfuegbar" || r.spartopf === "auszahlen").reduce((s, r) => s + r.betrag_cent, 0);
      const nummer = formatBelegnummer(kopf.belegnummer);
      const pdf = await quittungPdf({
        traegerName: traeger[0]?.name ?? mandant[0]?.name ?? "Träger",
        traegerAnschrift: traeger[0]?.hauptsitz ?? null,
        standortName: ort[0]?.name ?? null,
        standortAdresse: ort[0]?.adresse ?? null,
        belegnummer: nummer,
        datum: kopf.datum,
        erfasstAm: new Date(kopf.erstellt_am).toISOString(),
        zahlungsweg: weg,
        zahlungsvermerk: rows.find((r) => r.zahlungsvermerk)?.zahlungsvermerk ?? null,
        person: kopf.klient_id ? `${kopf.vorname} ${kopf.nachname}` : `Hauskasse ${kopf.hauskasse}`,
        aktenzeichen: kopf.aktenzeichen ?? null,
        kontoinhaber: sd[0]?.bankkonto ?? null,
        ibanKurz: ibanKurz(sd[0]?.iban ?? null),
        fachkraft: kopf.fachkraft,
        richtung: summe < 0 ? "ausgabe" : "einnahme",
        teile,
        spartopf,
        angespartDanachCent: angespartDanach,
        storniert: kopf.storniert ? { am: new Date(kopf.storniert_am).toISOString(), grund: kopf.storno_grund } : null,
        unterschriftPng: u[0]?.bild ?? null,
        unterschriftHash: u[0]?.bild_hash ?? null,
        druckNummer,
        gedrucktVon: ich[0]?.name ?? null,
      });
      return { pdf, dateiname: `quittung-${nummer}.pdf` };
    });
  }

  /** Sammelquittung HZL einer Woche fuer ein Haus: eine Zeile je Person, Spalten je Art. */
  async sammelquittung(isoJahr: number, isoWocheNr: number, standortId: string): Promise<{ pdf: Buffer; dateiname: string }> {
    const { benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      if (!(await standortIstErlaubt(client, benutzerId, standortId))) throw new NotFoundException("Standort nicht gefunden.");
      // Alle HZL-Buchungen der Woche von Personen, die jetzt im Haus wohnen,
      // samt der uebrigen Teile ihrer Sammelbuchung.
      const { rows } = await client.query(
        `WITH hzl AS (
           SELECT b.id, b.sammel_id FROM kassenbuchung b
           JOIN klient k ON k.id = b.klient_id
           WHERE b.ist_hzl AND b.iso_jahr = $1 AND b.iso_woche = $2
             AND EXISTS (SELECT 1 FROM belegung bl JOIN zimmer z ON z.id = bl.zimmer_id
                         WHERE bl.klient_id = k.id AND bl.auszug IS NULL AND z.standort_id = $3)
         )
         SELECT b.id, b.sammel_id, b.belegnummer, b.betrag_cent, b.zahlungsweg, b.topf, b.storniert, b.klient_id,
                COALESCE(t.bezeichnung, '–') AS typ, k.vorname, k.nachname
         FROM kassenbuchung b
         JOIN klient k ON k.id = b.klient_id
         LEFT JOIN kassenbuchung_typ t ON t.id = b.typ_id
         WHERE b.id IN (SELECT id FROM hzl) OR b.sammel_id IN (SELECT sammel_id FROM hzl WHERE sammel_id IS NOT NULL)
         ORDER BY k.nachname, k.vorname, b.sammel_pos`,
        [isoJahr, isoWocheNr, standortId]
      );
      const gruppen = new Map<string, typeof rows>();
      for (const r of rows) {
        if (r.topf !== "verfuegbar") continue;
        const g = r.sammel_id ?? r.id;
        gruppen.set(g, [...(gruppen.get(g) ?? []), r]);
      }
      const arten: string[] = [];
      const zeilen = [];
      for (const teile of gruppen.values()) {
        const jeArt: Record<string, number> = {};
        for (const t of teile) {
          if (!arten.includes(t.typ)) arten.push(t.typ);
          jeArt[t.typ] = (jeArt[t.typ] ?? 0) + Math.abs(t.betrag_cent);
        }
        const kopf = teile[0];
        const { rows: u } = await client.query("SELECT bild FROM unterschrift WHERE kassenbuchung_id = $1", [kopf.id]);
        zeilen.push({
          belegnummer: formatBelegnummer(kopf.belegnummer),
          person: `${kopf.vorname} ${kopf.nachname}`,
          zahlungsweg: (teile.find((t) => t.zahlungsweg !== "umbuchung")?.zahlungsweg ?? "bar") as "bar" | "ueberweisung",
          jeArt,
          summeCent: teile.reduce((s, t) => s + Math.abs(t.betrag_cent), 0),
          unterschriftPng: u[0]?.bild ?? null,
          storniert: kopf.storniert,
        });
      }
      // HZL zuerst, damit das Amt die Spalte an derselben Stelle findet.
      arten.sort((a, b) => (a === "HZL" ? -1 : b === "HZL" ? 1 : a.localeCompare(b, "de")));
      const { rows: st } = await client.query("SELECT name, adresse FROM standort WHERE id = $1", [standortId]);
      const { rows: traeger } = await client.query("SELECT name FROM traeger_angaben");
      const { rows: mandant } = await client.query("SELECT name FROM mandant");
      const { rows: ich } = await client.query("SELECT name, CURRENT_DATE::text AS heute FROM benutzer WHERE id = $1", [benutzerId]);
      await this.audit.protokollieren(client, {
        modul: "kassenbuch",
        aktion: "sammelquittung.gedruckt",
        objektTyp: "standort",
        objektId: standortId,
        nachher: { isoJahr, isoWoche: isoWocheNr, zeilen: zeilen.length },
      });
      const pdf = await sammelquittungPdf({
        traegerName: traeger[0]?.name ?? mandant[0]?.name ?? "Träger",
        standortName: st[0].name,
        standortAdresse: st[0].adresse,
        isoJahr,
        isoWoche: isoWocheNr,
        arten: arten.slice(0, 4),
        zeilen,
        gedrucktVon: ich[0]?.name ?? null,
        heute: ich[0]?.heute,
      });
      return { pdf, dateiname: `sammelquittung-hzl-kw${isoWocheNr}-${isoJahr}.pdf` };
    });
  }

  // -------------------------------------------------------------------------
  // Auszahlungsplan
  // -------------------------------------------------------------------------

  /** Alles, was das Buchungsformular zu einer Person aus der Akte braucht. */
  async vorgabe(klientId: string): Promise<KassenbuchVorgabeDto> {
    const { benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      if (!(await klientIstErlaubt(client, benutzerId, klientId))) throw new NotFoundException("Klient:in nicht gefunden.");
      const { rows: sd } = await client.query("SELECT hzl_auszahlungsart, bankkonto, iban FROM klient_stammdaten WHERE klient_id = $1", [klientId]);
      const { rows: st } = await client.query(
        `SELECT COALESCE(SUM(betrag_cent) FILTER (WHERE topf = 'angespart'), 0) AS angespart,
                max(datum) FILTER (WHERE herkunft = 'startwert')::text AS stichtag
         FROM kassenbuchung WHERE klient_id = $1 AND NOT storniert`,
        [klientId]
      );
      return {
        hzlAuszahlungsart: sd[0]?.hzl_auszahlungsart ?? "bar",
        ibanKurz: ibanKurz(sd[0]?.iban ?? null),
        kontoinhaber: sd[0]?.bankkonto ?? null,
        plan: (await auszahlungsplaeneLesen(client, [klientId])).get(klientId) ?? [],
        angespartCent: Number(st[0].angespart),
        startwertStichtag: st[0].stichtag,
        spartopfFreigabe: (await this.einstellungIntern(client)).spartopfFreigabe,
      };
    });
  }

  async auszahlungsplan(klientId: string): Promise<AuszahlungsplanTeilDto[]> {
    const { benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      if (!(await klientIstErlaubt(client, benutzerId, klientId))) throw new NotFoundException("Klient:in nicht gefunden.");
      return (await auszahlungsplaeneLesen(client, [klientId])).get(klientId) ?? [];
    });
  }

  /** Ersetzt den Plan als Ganzes -- er ist eine Vorlage, keine Buchung. */
  async auszahlungsplanSetzen(klientId: string, teile: { typId: string; zweck?: string | null; betragCent: number }[]): Promise<AuszahlungsplanTeilDto[]> {
    const { mandantId, benutzerId } = requireTenantContext();
    if (!(await this.rechte.hatRecht("kassenbuch", "buchen"))) throw new ForbiddenException("Für den Auszahlungsplan fehlt die Berechtigung.");
    if (teile.length > 10) throw new BadRequestException("Höchstens 10 Teile.");
    return this.db.withTenant(async (client) => {
      if (!(await klientIstErlaubt(client, benutzerId, klientId))) throw new NotFoundException("Klient:in nicht gefunden.");
      if (await klientIstArchiviert(client, klientId)) throw new BadRequestException("Diese:r Klient:in ist archiviert.");
      const { rows: typen } = await client.query("SELECT id, ist_hzl, spartopf FROM kassenbuchung_typ WHERE id = ANY($1) AND aktiv", [
        teile.map((t) => t.typId),
      ]);
      if (new Set(teile.map((t) => t.typId)).size !== typen.length) throw new BadRequestException("Unbekannter oder deaktivierter Buchungstyp.");
      if (typen.some((t) => t.spartopf === "auszahlen")) {
        throw new BadRequestException("Die Anschaffung aus Erspartem gehört nicht in den Plan.");
      }
      const vorher = (await auszahlungsplaeneLesen(client, [klientId])).get(klientId) ?? [];
      await client.query("DELETE FROM klient_auszahlungsplan WHERE klient_id = $1", [klientId]);
      for (const [i, t] of teile.entries()) {
        await client.query(
          "INSERT INTO klient_auszahlungsplan (mandant_id, klient_id, typ_id, zweck, betrag_cent, position) VALUES ($1, $2, $3, $4, $5, $6)",
          [mandantId, klientId, t.typId, t.zweck?.trim() || null, t.betragCent, i + 1]
        );
      }
      const nachher = (await auszahlungsplaeneLesen(client, [klientId])).get(klientId) ?? [];
      await this.audit.protokollieren(client, {
        modul: "kassenbuch",
        aktion: "auszahlungsplan.gesetzt",
        objektTyp: "klient",
        objektId: klientId,
        vorher,
        nachher,
      });
      return nachher;
    });
  }

  // -------------------------------------------------------------------------
  // Einstellungen
  // -------------------------------------------------------------------------

  async einstellung(): Promise<KassenbuchEinstellungDto> {
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query("SELECT spartopf_freigabe, uebernahme_stichtag, fuenfte_woche FROM kassenbuch_einstellung");
      return {
        spartopfFreigabe: rows[0]?.spartopf_freigabe ?? true,
        uebernahmeStichtag: rows[0]?.uebernahme_stichtag ?? null,
        fuenfteWoche: rows[0]?.fuenfte_woche ?? "verschieben",
      };
    });
  }

  async einstellungSetzen(e: Partial<KassenbuchEinstellungDto>): Promise<KassenbuchEinstellungDto> {
    const { mandantId, benutzerId } = requireTenantContext();
    if (!(await this.rechte.hatRecht("kassenbuch", "typen-verwalten"))) {
      throw new ForbiddenException("Für die Kassenbuch-Einstellungen fehlt die Berechtigung.");
    }
    return this.db.withTenant(async (client) => {
      const vorher = await this.einstellungIntern(client);
      const neu = { ...vorher, ...e };
      await client.query(
        `INSERT INTO kassenbuch_einstellung (mandant_id, spartopf_freigabe, uebernahme_stichtag, geaendert_von, fuenfte_woche)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (mandant_id) DO UPDATE SET spartopf_freigabe = EXCLUDED.spartopf_freigabe,
           uebernahme_stichtag = EXCLUDED.uebernahme_stichtag, geaendert_von = EXCLUDED.geaendert_von, geaendert_am = now(),
           fuenfte_woche = EXCLUDED.fuenfte_woche`,
        [mandantId, neu.spartopfFreigabe, neu.uebernahmeStichtag, benutzerId, neu.fuenfteWoche]
      );
      await this.audit.protokollieren(client, { modul: "kassenbuch", aktion: "einstellung.geaendert", objektTyp: "mandant", objektId: mandantId, vorher, nachher: neu });
      return neu;
    });
  }

  private async einstellungIntern(client: PoolClient): Promise<KassenbuchEinstellungDto> {
    const { rows } = await client.query("SELECT spartopf_freigabe, uebernahme_stichtag, fuenfte_woche FROM kassenbuch_einstellung");
    return {
      spartopfFreigabe: rows[0]?.spartopf_freigabe ?? true,
      uebernahmeStichtag: rows[0]?.uebernahme_stichtag ?? null,
      fuenfteWoche: rows[0]?.fuenfte_woche ?? "verschieben",
    };
  }

  // -------------------------------------------------------------------------
  // Spartopf
  // -------------------------------------------------------------------------

  async spartopfAntraege(klientId: string): Promise<SpartopfAntragDto[]> {
    const { benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      if (!(await klientIstErlaubt(client, benutzerId, klientId))) throw new NotFoundException("Klient:in nicht gefunden.");
      return spartopfAntraegeLesen(client, benutzerId, this.rechte, { klientId });
    });
  }

  async spartopfBeantragen(e: { klientId: string; betragCent: number; anschaffung: string; zahlungsweg: "bar" | "ueberweisung" }): Promise<SpartopfAntragDto> {
    const { mandantId, benutzerId } = requireTenantContext();
    if (!(await this.rechte.hatRecht("kassenbuch", "buchen"))) throw new ForbiddenException("Für Kassenbuchungen fehlt die Berechtigung.");
    return this.db.withTenant(async (client) => {
      if (!(await klientIstErlaubt(client, benutzerId, e.klientId))) throw new NotFoundException("Klient:in nicht gefunden.");
      if (await klientIstArchiviert(client, e.klientId)) throw new BadRequestException("Diese:r Klient:in ist archiviert.");
      const { rows: st } = await client.query(
        "SELECT COALESCE(SUM(betrag_cent), 0) AS stand FROM kassenbuchung WHERE klient_id = $1 AND topf = 'angespart' AND NOT storniert",
        [e.klientId]
      );
      if (Number(st[0].stand) < e.betragCent) throw new BadRequestException("So viel ist im Spartopf nicht angespart.");
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO spartopf_antrag (mandant_id, klient_id, betrag_cent, anschaffung, zahlungsweg, beantragt_von)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [mandantId, e.klientId, e.betragCent, e.anschaffung.trim(), e.zahlungsweg, benutzerId]
      );
      await this.audit.protokollieren(client, { modul: "kassenbuch", aktion: "spartopf.beantragt", objektTyp: "spartopf_antrag", objektId: rows[0].id, nachher: e });
      return (await spartopfAntraegeLesen(client, benutzerId, this.rechte, { id: rows[0].id }))[0];
    });
  }

  /** Vier-Augen: die CHECK-Bedingung in 0094 laesst die beantragende Person nicht entscheiden. */
  async spartopfEntscheiden(id: string, entscheidung: "freigegeben" | "abgelehnt", grund?: string): Promise<SpartopfAntragDto> {
    const { benutzerId } = requireTenantContext();
    if (!(await this.rechte.hatRecht("kassenbuch", "spartopf-freigeben"))) {
      throw new ForbiddenException("Über Auszahlungen aus dem Spartopf entscheidet eine Leitung.");
    }
    if (entscheidung === "abgelehnt" && !grund?.trim()) throw new BadRequestException("Für eine Ablehnung ist ein Grund erforderlich.");
    return this.db.withTenant(async (client) => {
      const vorhanden = await spartopfAntraegeLesen(client, benutzerId, this.rechte, { id });
      if (!vorhanden[0] || vorhanden[0].status !== "beantragt") throw new NotFoundException("Antrag nicht gefunden oder schon entschieden.");
      try {
        await client.query(
          `UPDATE spartopf_antrag SET status = $1, entschieden_von = $2, entschieden_am = now(), ablehnung_grund = $3
           WHERE id = $4 AND status = 'beantragt'`,
          [entscheidung, benutzerId, entscheidung === "abgelehnt" ? grund!.trim() : null, id]
        );
      } catch (err) {
        if (isPgError(err) && err.code === "23514") {
          throw new ForbiddenException("Wer beantragt hat, darf nicht selbst freigeben.");
        }
        throw err;
      }
      await this.audit.protokollieren(client, { modul: "kassenbuch", aktion: `spartopf.${entscheidung}`, objektTyp: "spartopf_antrag", objektId: id, nachher: { grund } });
      return (await spartopfAntraegeLesen(client, benutzerId, this.rechte, { id }))[0];
    });
  }

  // -------------------------------------------------------------------------
  // Auswertung nach Art
  // -------------------------------------------------------------------------

  async nachArt(klientId: string, von?: string, bis?: string): Promise<KassenbuchNachArtDto> {
    const { benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      if (!(await klientIstErlaubt(client, benutzerId, klientId))) throw new NotFoundException("Klient:in nicht gefunden.");
      return this.nachArtIntern(client, klientId, von, bis);
    });
  }

  private async nachArtIntern(client: PoolClient, klientId: string, von?: string, bis?: string): Promise<KassenbuchNachArtDto> {
    // Teile einer Sammelbuchung zaehlen einzeln bei ihrer Art (jede ist eine
    // eigene Zeile), Umbuchungen und Startwerte sind keine Ausgaben.
    const { rows } = await client.query(
      `SELECT b.typ_id, t.bezeichnung,
              -- Einbehaltenes Geld (Stromgeld, Teil 5) ist fuer die Person eine Ausgabe nach Art.
              COALESCE(-SUM(b.betrag_cent) FILTER (WHERE b.betrag_cent < 0 AND (b.zahlungsweg <> 'umbuchung' OR b.hauskonto_art_id IS NOT NULL)), 0) AS ausgaben,
              COALESCE(SUM(b.betrag_cent) FILTER (WHERE b.betrag_cent > 0 AND b.zahlungsweg <> 'umbuchung'), 0) AS einnahmen,
              COALESCE(SUM(b.betrag_cent) FILTER (WHERE b.zahlungsweg = 'umbuchung' AND b.topf = 'angespart'), 0) AS angespart
       FROM kassenbuchung b JOIN kassenbuchung_typ t ON t.id = b.typ_id
       WHERE b.klient_id = $1 AND NOT b.storniert AND b.herkunft <> 'startwert'
         AND ($2::date IS NULL OR b.datum >= $2::date) AND ($3::date IS NULL OR b.datum <= $3::date)
       GROUP BY b.typ_id, t.bezeichnung`,
      [klientId, von ?? null, bis ?? null]
    );
    const { rows: sw } = await client.query(
      `SELECT b.id, b.datum FROM kassenbuchung b
       WHERE b.klient_id = $1 AND b.herkunft = 'startwert' AND b.topf = 'verfuegbar' AND NOT b.storniert`,
      [klientId]
    );
    // Vortrag nur bei "seit Aufnahme" (kein Beginn): er beschreibt die Zeit vor dem Stichtag.
    const vortrag = new Map<string, { bezeichnung: string; betrag: number }>();
    let hinweis: string | null = null;
    if (!von && sw[0]) {
      const { rows: v } = await client.query(
        `SELECT v.typ_id, t.bezeichnung, v.betrag_cent FROM kassenbuch_statistik_vortrag v
         JOIN kassenbuchung_typ t ON t.id = v.typ_id WHERE v.startwert_id = $1`,
        [sw[0].id]
      );
      for (const r of v) vortrag.set(r.typ_id, { bezeichnung: r.bezeichnung, betrag: r.betrag_cent });
      if (v.length === 0) hinweis = `Gezählt ab Stichtag ${datumDeutsch(sw[0].datum)} (kein Vortrag eingetragen).`;
    }
    const arten = new Map<string, { typId: string; bezeichnung: string; ausgabenCent: number; vortragCent: number }>();
    for (const r of rows) {
      if (Number(r.ausgaben) === 0) continue;
      arten.set(r.typ_id, { typId: r.typ_id, bezeichnung: r.bezeichnung, ausgabenCent: Number(r.ausgaben), vortragCent: 0 });
    }
    for (const [typId, v] of vortrag) {
      const a = arten.get(typId) ?? { typId, bezeichnung: v.bezeichnung, ausgabenCent: 0, vortragCent: 0 };
      a.vortragCent = v.betrag;
      arten.set(typId, a);
    }
    const liste = [...arten.values()].sort((a, b) => b.ausgabenCent + b.vortragCent - (a.ausgabenCent + a.vortragCent));
    return {
      von: von ?? null,
      bis: bis ?? null,
      arten: liste,
      ausgabenCent: liste.reduce((s, a) => s + a.ausgabenCent + a.vortragCent, 0),
      einnahmenCent: rows.reduce((s, r) => s + Number(r.einnahmen), 0),
      angespartCent: rows.reduce((s, r) => s + Number(r.angespart), 0),
      hinweis,
    };
  }

  async nachArtPdf(klientId: string, von?: string, bis?: string): Promise<{ pdf: Buffer; dateiname: string }> {
    const { benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      if (!(await klientIstErlaubt(client, benutzerId, klientId))) throw new NotFoundException("Klient:in nicht gefunden.");
      const d = await this.nachArtIntern(client, klientId, von, bis);
      const { rows: k } = await client.query("SELECT vorname, nachname, aktenzeichen FROM klient WHERE id = $1", [klientId]);
      const { rows: traeger } = await client.query("SELECT name FROM traeger_angaben");
      const { rows: mandant } = await client.query("SELECT name FROM mandant");
      const { rows: ich } = await client.query("SELECT name, CURRENT_DATE::text AS heute FROM benutzer WHERE id = $1", [benutzerId]);
      const zeitraum = von || bis ? `${von ? datumDeutsch(von) : "Beginn"} bis ${bis ? datumDeutsch(bis) : "heute"}` : "seit Aufnahme";
      const pdf = await nachArtPdf({
        traegerName: traeger[0]?.name ?? mandant[0]?.name ?? "Träger",
        person: `${k[0].vorname} ${k[0].nachname}`,
        aktenzeichen: k[0].aktenzeichen,
        zeitraum,
        arten: d.arten,
        ausgabenCent: d.ausgabenCent,
        einnahmenCent: d.einnahmenCent,
        angespartCent: d.angespartCent,
        hinweis: d.hinweis,
        heute: ich[0].heute,
        gedrucktVon: ich[0].name,
      });
      const az = String(k[0].aktenzeichen).replace(/[^A-Za-z0-9_-]+/g, "_");
      return { pdf, dateiname: `ausgezahlt-nach-art-${az}.pdf` };
    });
  }

  // -------------------------------------------------------------------------
  // Startwert und Uebernahme
  // -------------------------------------------------------------------------

  private async startwertRecht() {
    if (!(await this.rechte.hatRecht("kassenbuch", "startwert"))) {
      throw new ForbiddenException("Startwerte und Importe setzt eine Leitung (Recht „Kassenbuch: Startwert“).");
    }
  }

  /**
   * Startwert = Buchung mit Herkunft 'startwert' (zaehlt so von selbst zum
   * Stand, Storno wie gehabt, kein Typ, nie an DATEV). Hoechstens einer je
   * Person und Topf -- das sichert der eindeutige Index, nicht dieser Code.
   */
  async startwertSetzen(e: KassenbuchStartwertEingabe): Promise<{ id: string }> {
    const { mandantId, benutzerId } = requireTenantContext();
    await this.startwertRecht();
    if (Boolean(e.klientId) === Boolean(e.standortId)) throw new BadRequestException("Entweder Klient:in oder Hauskasse angeben.");
    if (e.standortId && (e.angespartCent || e.vortrag?.length)) {
      throw new BadRequestException("Spartopf und Vortrag gibt es nur für Klient:innen.");
    }
    if ((e.angespartCent ?? 0) < 0) throw new BadRequestException("Angespart kann nicht unter null sein.");
    try {
      return await this.db.withTenant(async (client) => {
        const erlaubt = e.klientId
          ? await klientIstErlaubt(client, benutzerId, e.klientId)
          : await standortIstErlaubt(client, benutzerId, e.standortId!);
        if (!erlaubt) throw new NotFoundException("Nicht gefunden.");
        const { rows: frueher } = await client.query(
          `SELECT count(*)::int AS n FROM kassenbuchung
           WHERE herkunft = 'erfasst' AND NOT storniert AND datum < $3::date AND (klient_id = $1 OR standort_id = $2)`,
          [e.klientId ?? null, e.standortId ?? null, e.stichtag]
        );
        if (frueher[0].n > 0) {
          throw new BadRequestException(
            `Vor diesem Stichtag gibt es schon ${frueher[0].n} erfasste Buchung(en). Wählen Sie einen früheren Stichtag oder stornieren Sie diese zuerst.`
          );
        }
        const zweck = `Startwert: ${e.herkunftText.trim()}`;
        const einfuegen = async (topf: "verfuegbar" | "angespart", betrag: number) => {
          const { rows } = await client.query<{ id: string }>(
            `INSERT INTO kassenbuchung (mandant_id, klient_id, standort_id, datum, betrag_cent, verwendungszweck, typ_id, gebucht_von, herkunft, topf)
             VALUES ($1, $2, $3, $4, $5, $6, NULL, $7, 'startwert', $8) RETURNING id`,
            [mandantId, e.klientId ?? null, e.standortId ?? null, e.stichtag, betrag, zweck, benutzerId, topf]
          );
          return rows[0].id;
        };
        const id = await einfuegen("verfuegbar", e.standCent);
        if (e.angespartCent) await einfuegen("angespart", e.angespartCent);
        for (const v of e.vortrag ?? []) {
          await client.query(
            "INSERT INTO kassenbuch_statistik_vortrag (mandant_id, startwert_id, typ_id, seit, betrag_cent) VALUES ($1, $2, $3, $4, $5)",
            [mandantId, id, v.typId, v.seit, v.betragCent]
          );
        }
        await this.audit.protokollieren(client, { modul: "kassenbuch", aktion: "startwert.gesetzt", objektTyp: "kassenbuchung", objektId: id, nachher: e });
        return { id };
      });
    } catch (err) {
      if (isPgError(err) && err.code === UNIQUE_VIOLATION) {
        throw new ConflictException("Es gibt schon einen Startwert. Stornieren Sie ihn zuerst, dann können Sie ihn neu setzen.");
      }
      if (isPgError(err) && err.code === "23503") throw new BadRequestException("Unbekannter Buchungstyp im Vortrag.");
      throw err;
    }
  }

  async uebernahme(): Promise<KassenbuchUebernahmeDto> {
    const { benutzerId } = requireTenantContext();
    await this.startwertRecht();
    return this.db.withTenant(async (client) => {
      const erlaubte = await ermittleErlaubteStandortIds(client, benutzerId);
      const kp: unknown[] = [];
      const { rows: klienten } = await client.query(
        `SELECT k.id, k.vorname, k.nachname, st.name AS standort_name,
                (SELECT min(einzug)::text FROM belegung WHERE klient_id = k.id) AS aufnahme,
                sw.id AS sw_id, sw.datum::text AS sw_datum, sw.betrag_cent AS sw_stand,
                (SELECT betrag_cent FROM kassenbuchung a WHERE a.klient_id = k.id AND a.herkunft = 'startwert' AND a.topf = 'angespart' AND NOT a.storniert) AS sw_angespart,
                (SELECT count(*)::int FROM kassenbuchung i WHERE i.klient_id = k.id AND i.herkunft = 'import' AND NOT i.storniert) AS importiert,
                (SELECT min(datum)::text FROM kassenbuchung e WHERE e.klient_id = k.id AND e.herkunft = 'erfasst' AND NOT e.storniert) AS erste
         FROM klient k
         LEFT JOIN LATERAL (
           SELECT s.name FROM belegung bl JOIN zimmer z ON z.id = bl.zimmer_id JOIN standort s ON s.id = z.standort_id
           WHERE bl.klient_id = k.id AND bl.auszug IS NULL ORDER BY bl.einzug DESC LIMIT 1
         ) st ON true
         LEFT JOIN kassenbuchung sw ON sw.klient_id = k.id AND sw.herkunft = 'startwert' AND sw.topf = 'verfuegbar' AND NOT sw.storniert
         WHERE k.archiviert_am IS NULL AND ${klientStandortBedingung(erlaubte, "k", kp)}
         ORDER BY k.nachname, k.vorname`,
        kp
      );
      const sp: unknown[] = [];
      const { rows: haeuser } = await client.query(
        `SELECT s.id, s.name, sw.id AS sw_id, sw.datum::text AS sw_datum, sw.betrag_cent AS sw_stand,
                (SELECT count(*)::int FROM kassenbuchung i WHERE i.standort_id = s.id AND i.herkunft = 'import' AND NOT i.storniert) AS importiert,
                (SELECT min(datum)::text FROM kassenbuchung e WHERE e.standort_id = s.id AND e.herkunft = 'erfasst' AND NOT e.storniert) AS erste
         FROM standort s
         LEFT JOIN kassenbuchung sw ON sw.standort_id = s.id AND sw.herkunft = 'startwert' AND NOT sw.storniert
         WHERE s.aktiv AND ${standortIdBedingung(erlaubte, "s.id", sp)}
         ORDER BY s.name`,
        sp
      );
      const einst = await this.einstellungIntern(client);
      return {
        stichtag: einst.uebernahmeStichtag,
        zeilen: [
          ...haeuser.map((r) => ({
            art: "hauskasse" as const,
            id: r.id,
            name: `Hauskasse ${r.name}`,
            standortName: r.name,
            aufnahme: null,
            startwert: r.sw_id ? { id: r.sw_id, datum: r.sw_datum, standCent: r.sw_stand, angespartCent: 0 } : null,
            importierteBuchungen: r.importiert,
            ersteErfassteBuchung: r.erste,
          })),
          ...klienten.map((r) => ({
            art: "klient" as const,
            id: r.id,
            name: `${r.vorname} ${r.nachname}`,
            standortName: r.standort_name,
            aufnahme: r.aufnahme,
            startwert: r.sw_id ? { id: r.sw_id, datum: r.sw_datum, standCent: r.sw_stand, angespartCent: r.sw_angespart ?? 0 } : null,
            importierteBuchungen: r.importiert,
            ersteErfassteBuchung: r.erste,
          })),
        ],
        importe: await this.importeLesen(client),
      };
    });
  }

  private async importeLesen(client: PoolClient): Promise<KassenbuchImportDto[]> {
    const { rows } = await client.query(
      `SELECT i.*, b.name AS von_name,
              EXISTS (SELECT 1 FROM kassenbuchung kb JOIN datev_export_position p ON p.kassenbuchung_id = kb.id WHERE kb.import_id = i.id) AS an_datev
       FROM kassenbuch_import i LEFT JOIN benutzer b ON b.id = i.von
       ORDER BY i.am DESC`
    );
    return rows.map((r) => ({
      id: r.id,
      dateiname: r.dateiname,
      zeilen: r.zeilen,
      importiert: r.importiert,
      vonName: r.von_name,
      am: r.am,
      storniertAm: r.storniert_am,
      anDatev: r.an_datev,
    }));
  }

  /** Zuletzt benutzte Spaltenzuordnung -- fuer den naechsten Import vorgeschlagen. */
  async letzteZuordnung(): Promise<{ spalten: Record<string, string>; artZuordnung: Record<string, string> } | null> {
    await this.startwertRecht();
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query("SELECT zuordnung FROM kassenbuch_import ORDER BY am DESC LIMIT 1");
      return rows[0]?.zuordnung ?? null;
    });
  }

  // -------------------------------------------------------------------------
  // Import
  // -------------------------------------------------------------------------

  async importPruefen(e: KassenbuchImportEingabe): Promise<KassenbuchImportPruefungDto> {
    await this.startwertRecht();
    return this.db.withTenant((client) => this.pruefenIntern(client, e));
  }

  /**
   * Jede Zeile wird wie eine echte Buchung geprueft. Rot = wird nicht
   * importiert, gelb = mit Hinweis, gruen = passt.
   */
  private async pruefenIntern(client: PoolClient, e: KassenbuchImportEingabe): Promise<KassenbuchImportPruefungDto> {
    const { benutzerId } = requireTenantContext();
    if (e.zeilen.length > MAX_IMPORT_ZEILEN) throw new BadRequestException(`Höchstens ${MAX_IMPORT_ZEILEN} Zeilen je Import.`);
    const erlaubte = await ermittleErlaubteStandortIds(client, benutzerId);
    const kp: unknown[] = [];
    const { rows: klienten } = await client.query(
      `SELECT k.id, k.vorname, k.nachname, k.aktenzeichen, (k.archiviert_am IS NOT NULL) AS archiviert
       FROM klient k WHERE ${klientStandortBedingung(erlaubte, "k", kp)}`,
      kp
    );
    const sp: unknown[] = [];
    const { rows: haeuser } = await client.query(`SELECT s.id, s.name FROM standort s WHERE ${standortIdBedingung(erlaubte, "s.id", sp)}`, sp);
    const { rows: typen } = await client.query("SELECT id, bezeichnung, ist_hzl, spartopf, aktiv FROM kassenbuchung_typ");
    const norm = (t: string) => t.trim().toLowerCase().replace(/\s+/g, " ");
    const personIndex = new Map<string, { id: string; name: string; archiviert: boolean }[]>();
    const merke = (schluessel: string, p: { id: string; name: string; archiviert: boolean }) => {
      const k = norm(schluessel);
      const liste = personIndex.get(k) ?? [];
      if (!liste.some((x) => x.id === p.id)) liste.push(p);
      personIndex.set(k, liste);
    };
    for (const k of klienten) {
      const p = { id: k.id, name: `${k.vorname} ${k.nachname}`, archiviert: k.archiviert };
      merke(k.aktenzeichen, p);
      merke(`${k.vorname} ${k.nachname}`, p);
      merke(`${k.nachname}, ${k.vorname}`, p);
      merke(`${k.nachname} ${k.vorname}`, p);
    }
    const hausIndex = new Map(haeuser.flatMap((h) => [[norm(h.name), h], [norm(`Hauskasse ${h.name}`), h]]));
    const typIndex = new Map(typen.filter((t) => t.aktiv).map((t) => [norm(t.bezeichnung), t]));
    const sonstiges = typIndex.get("sonstiges");
    const { rows: sw } = await client.query(
      "SELECT klient_id, standort_id, datum::text AS datum FROM kassenbuchung WHERE herkunft = 'startwert' AND NOT storniert AND topf = 'verfuegbar'"
    );
    const stichtag = new Map(sw.map((r) => [r.klient_id ?? r.standort_id, r.datum]));
    const { rows: hzlBelegt } = await client.query(
      "SELECT klient_id, iso_jahr, iso_woche FROM kassenbuchung WHERE ist_hzl AND NOT storniert"
    );
    const hzlWochen = new Set(hzlBelegt.map((r) => `${r.klient_id}:${r.iso_jahr}:${r.iso_woche}`));

    const unbekannt = new Set<string>();
    const ergebnis: KassenbuchImportPruefZeileDto[] = e.zeilen.map((z) => {
      const hinweise: string[] = [];
      const rot = (meldung: string, teil: Partial<KassenbuchImportPruefZeileDto> = {}): KassenbuchImportPruefZeileDto => ({
        zeile: z.zeile,
        status: "rot",
        meldung,
        datum: null,
        klientId: null,
        klientName: null,
        typId: null,
        typBezeichnung: null,
        betragCent: null,
        zahlungsweg: "bar",
        zweck: z.zweck?.trim() ?? "",
        ...teil,
      });
      const datum = datumLesen(z.datum);
      if (!datum) return rot(`Datum „${z.datum}“ nicht lesbar.`);
      const betragRoh = betragLesen(z.betrag);
      if (betragRoh === null || betragRoh === 0) return rot(`Betrag „${z.betrag}“ nicht lesbar.`, { datum });
      if (Math.abs(betragRoh) > 2147483647) return rot("Betrag zu groß.", { datum });
      const betragCent = e.positivIstAusgabe ? -betragRoh : betragRoh;

      const kandidaten = personIndex.get(norm(z.person)) ?? [];
      const haus = kandidaten.length === 0 ? hausIndex.get(norm(z.person)) : undefined;
      if (kandidaten.length > 1) return rot(`Person „${z.person}“ ist nicht eindeutig.`, { datum, betragCent });
      if (kandidaten.length === 0 && !haus) return rot(`Person „${z.person}“ nicht gefunden.`, { datum, betragCent });
      const person = kandidaten[0];
      if (person?.archiviert) return rot(`${person.name} ist archiviert.`, { datum, betragCent });

      let typ = typIndex.get(norm(z.art));
      if (!typ && e.artZuordnung[z.art]) typ = typen.find((t) => t.id === e.artZuordnung[z.art] && t.aktiv);
      if (!typ) {
        unbekannt.add(z.art);
        if (!sonstiges) return rot(`Art „${z.art}“ unbekannt.`, { datum, betragCent });
        typ = sonstiges;
        hinweise.push(`Art „${z.art}“ unbekannt, wird als ${sonstiges.bezeichnung} importiert.`);
      }
      if (typ.spartopf) {
        return rot(`${typ.bezeichnung} bitte über den Startwert („davon angespart“) übernehmen.`, { datum, betragCent });
      }
      if (typ.ist_hzl && !person) return rot("HZL nur für Klient:innen.", { datum, betragCent });

      const wegRoh = norm(z.zahlungsweg ?? "");
      const zahlungsweg: "bar" | "ueberweisung" = !wegRoh
        ? e.zahlungswegFest
        : /^(ü|ue|u)berw|^überw|^transfer|^bank/.test(wegRoh)
          ? "ueberweisung"
          : "bar";

      const eigentuemer = person?.id ?? haus!.id;
      const sti = stichtag.get(eigentuemer);
      if (sti && datum >= sti) hinweise.push(`Nach dem Stichtag des Startwerts (${datumDeutsch(sti)}) – Stand zählt sonst doppelt.`);
      if (typ.ist_hzl) {
        const w = isoWoche(new Date(`${datum}T12:00:00`));
        const k = `${eigentuemer}:${w.jahr}:${w.woche}`;
        if (hzlWochen.has(k)) return rot(`HZL für KW ${w.woche}/${w.jahr} ist schon gebucht.`, { datum, betragCent });
        hzlWochen.add(k);
      }
      return {
        zeile: z.zeile,
        status: hinweise.length ? "gelb" : "gruen",
        meldung: hinweise.join(" ") || null,
        datum,
        klientId: person?.id ?? null,
        klientName: person?.name ?? `Hauskasse ${haus!.name}`,
        typId: typ.id,
        typBezeichnung: typ.bezeichnung,
        betragCent,
        zahlungsweg,
        zweck: z.zweck?.trim() ?? "",
        // Hauskasse: Standort wird ueber den Namen wiedergefunden.
        ...(haus ? { standortId: haus.id } : {}),
      } as KassenbuchImportPruefZeileDto;
    });
    return {
      zeilen: ergebnis,
      gruen: ergebnis.filter((z) => z.status === "gruen").length,
      gelb: ergebnis.filter((z) => z.status === "gelb").length,
      rot: ergebnis.filter((z) => z.status === "rot").length,
      unbekannteArten: [...unbekannt],
    };
  }

  /**
   * Alles in einer Transaktion: entweder kommen alle gruenen und gelben
   * Zeilen an oder keine. Keine Unterschrift (das Original liegt auf Papier
   * oder in Excel), Herkunft 'import' mit Dateiname und Zeile.
   */
  async importieren(e: KassenbuchImportEingabe): Promise<KassenbuchImportDto> {
    const { mandantId, benutzerId } = requireTenantContext();
    await this.startwertRecht();
    return this.db.withTenant(async (client) => {
      const pruefung = await this.pruefenIntern(client, e);
      const gut = pruefung.zeilen.filter((z) => z.status !== "rot");
      if (gut.length === 0) throw new BadRequestException("Keine Zeile kann importiert werden.");
      const { rows: imp } = await client.query<{ id: string }>(
        `INSERT INTO kassenbuch_import (mandant_id, dateiname, zeilen, importiert, zuordnung, von)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [mandantId, e.dateiname.slice(0, 200), e.zeilen.length, gut.length, JSON.stringify({ spalten: e.spalten, artZuordnung: e.artZuordnung }), benutzerId]
      );
      const importId = imp[0].id;
      const { rows: hzlTypen } = await client.query("SELECT id FROM kassenbuchung_typ WHERE ist_hzl");
      const hzlId = hzlTypen[0]?.id;
      for (const z of gut) {
        const standortId = (z as any).standortId ?? null;
        const hzl = z.typId === hzlId;
        const w = hzl ? isoWoche(new Date(`${z.datum}T12:00:00`)) : null;
        await client.query(
          `INSERT INTO kassenbuchung (mandant_id, klient_id, standort_id, datum, betrag_cent, verwendungszweck, typ_id, ist_hzl, iso_jahr, iso_woche,
                                      gebucht_von, zahlungsweg, herkunft, import_id, import_zeile)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'import', $13, $14)`,
          [mandantId, standortId ? null : z.klientId, standortId, z.datum, z.betragCent, z.zweck || "Import", z.typId, hzl, w?.jahr ?? null, w?.woche ?? null,
            benutzerId, z.zahlungsweg, importId, z.zeile]
        );
      }
      await this.audit.protokollieren(client, {
        modul: "kassenbuch",
        aktion: "import.ausgefuehrt",
        objektTyp: "kassenbuch_import",
        objektId: importId,
        nachher: { dateiname: e.dateiname, zeilen: e.zeilen.length, importiert: gut.length, rot: pruefung.rot },
      });
      return (await this.importeLesen(client)).find((i) => i.id === importId)!;
    });
  }

  /** Ganzen Import zuruecknehmen -- nur, solange nichts davon an DATEV ging. */
  async importStornieren(id: string, grund: string): Promise<KassenbuchImportDto> {
    const { benutzerId } = requireTenantContext();
    await this.startwertRecht();
    return this.db.withTenant(async (client) => {
      const vorhanden = (await this.importeLesen(client)).find((i) => i.id === id);
      if (!vorhanden) throw new NotFoundException("Import nicht gefunden.");
      if (vorhanden.storniertAm) throw new ConflictException("Dieser Import ist schon storniert.");
      if (vorhanden.anDatev) {
        throw new ConflictException("Teile dieses Imports gingen schon an DATEV. Stornieren Sie die Buchungen einzeln.");
      }
      // Nur Buchungen, die die Person sehen darf -- sonst bliebe ein halber Import stehen.
      const { rows: fremd } = await client.query(
        "SELECT DISTINCT klient_id, standort_id FROM kassenbuchung WHERE import_id = $1",
        [id]
      );
      for (const f of fremd) {
        const ok = f.klient_id ? await klientIstErlaubt(client, benutzerId, f.klient_id) : await standortIstErlaubt(client, benutzerId, f.standort_id);
        if (!ok) throw new ForbiddenException("Der Import enthält Buchungen, die Sie nicht sehen dürfen.");
      }
      await client.query(
        `UPDATE kassenbuchung SET storniert = true, storno_grund = $1, storniert_von = $2, storniert_am = now()
         WHERE import_id = $3 AND NOT storniert`,
        [`Import zurückgenommen: ${grund}`, benutzerId, id]
      );
      await client.query("UPDATE kassenbuch_import SET storniert_am = now(), storniert_von = $1 WHERE id = $2", [benutzerId, id]);
      await this.audit.protokollieren(client, { modul: "kassenbuch", aktion: "import.storniert", objektTyp: "kassenbuch_import", objektId: id, nachher: { grund } });
      return (await this.importeLesen(client)).find((i) => i.id === id)!;
    });
  }
}

/** "31.12.2025", "31.12.25", "2025-12-31" (auch mit Uhrzeit dahinter) → ISO; sonst null. */
export function datumLesen(roh: string): string | null {
  const t = roh.trim();
  let j: number, m: number, d: number;
  let treffer = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  if (treffer) [j, m, d] = [Number(treffer[1]), Number(treffer[2]), Number(treffer[3])];
  else {
    treffer = /^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})\b/.exec(t);
    if (!treffer) return null;
    [d, m, j] = [Number(treffer[1]), Number(treffer[2]), Number(treffer[3])];
    if (j < 100) j += 2000;
  }
  const iso = `${j}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const probe = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(probe.getTime()) && probe.toISOString().slice(0, 10) === iso ? iso : null;
}

/** "1.234,56 €", "-12,50", "12.50", "−3" → Cent; sonst null. */
export function betragLesen(roh: string): number | null {
  let t = roh.trim().replace(/[€\s]/g, "").replace(/^−/, "-");
  if (!t) return null;
  const negativ = t.startsWith("-") || (t.startsWith("(") && t.endsWith(")"));
  t = t.replace(/^[-+(]|\)$/g, "");
  if (/^\d{1,3}(\.\d{3})*(,\d{1,2})?$/.test(t) || /^\d+(,\d{1,2})?$/.test(t)) {
    t = t.replace(/\./g, "").replace(",", ".");
  } else if (/^\d{1,3}(,\d{3})*(\.\d{1,2})?$/.test(t) || /^\d+(\.\d{1,2})?$/.test(t)) {
    t = t.replace(/,/g, "");
  } else {
    return null;
  }
  const cent = Math.round(Number(t) * 100);
  if (!Number.isFinite(cent)) return null;
  return negativ ? -cent : cent;
}
