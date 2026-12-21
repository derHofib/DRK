import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import sharp from "sharp";
import {
  verwendungVonTyp,
  type AuszahlungsregelDto,
  type AuszahlungsregelEingabe,
  type HausDetailDto,
  type HauskontoAbschlagDto,
  type HauskontoArtDto,
  type HausKontoStandDto,
  type HausUebersichtDto,
  type KassenbuchBelegDto,
  type MonatsumbuchungDto,
} from "@zimmerakte/shared";
import { DatabaseService } from "../database/database.service";
import { requireTenantContext } from "../common/tenant-context";
import { isPgError } from "../common/pg-error";
import { erkenneBildTyp } from "../common/datei";
import { ermittleErlaubteStandortIds, klientIstErlaubt, klientStandortBedingung, standortIdBedingung, standortIstErlaubt } from "../common/standort-restriction";
import { RechteService } from "../rechte/rechte.service";
import { AuditService } from "../audit/audit.service";
import { KassenbuchungService } from "./kassenbuchung.service";
import { faelligeMonatsumbuchungen, heuteIso, monatName, regelnLesen, umbuchungSchluessel } from "./kassenbuch-regeln-lesen";
import { regelnAnstossen } from "../aufgaben/regel-anstoss";
import { festeKostenStammLesen, monatsAbzuegeLesen } from "./feste-kosten-lesen";

const UNIQUE_VIOLATION = "23505";
// Custom-SQLSTATE aus auszahlungsregel_ueberschneidung_pruefen() (Migration 0095).
const REGEL_UEBERSCHNEIDUNG = "ZA004";

/** Laengste Kante eines Belegfotos: ein Kassenbon bleibt lesbar, die Datei klein. */
const BELEG_KANTE = 2400;

export interface BelegDatei {
  inhalt: Buffer;
  mimeType: string;
  dateiname: string;
}

function monatsListe(von: string, bis: string): string[] {
  const out: string[] = [];
  let [j, m] = von.slice(0, 7).split("-").map(Number);
  const ende = bis.slice(0, 7);
  for (let i = 0; i < 240; i++) {
    const s = `${j}-${String(m).padStart(2, "0")}`;
    if (s > ende) break;
    out.push(s);
    m++;
    if (m > 12) {
      m = 1;
      j++;
    }
  }
  return out;
}

/**
 * Kassenbuch Teil 5 (Migration 0095): Hauskonten und Finanzuebersicht je
 * Haus, Auszahlungsregel je Person mit Monatsumbuchungen, Belege an Buchungen.
 * Gebucht wird ausschliesslich ueber KassenbuchungService.anlegenIdempotent --
 * hier entsteht keine Kassenbuchung an den Pruefungen vorbei.
 */
@Injectable()
export class KassenbuchRegelnService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService,
    private readonly audit: AuditService,
    private readonly buchungen: KassenbuchungService
  ) {}

  private async verwalten() {
    if (!(await this.rechte.hatRecht("kassenbuch", "typen-verwalten"))) {
      throw new ForbiddenException("Für Hauskonten fehlt die Berechtigung.");
    }
  }

  // -------------------------------------------------------------------------
  // Hauskonten
  // -------------------------------------------------------------------------

  async hauskonten(): Promise<HauskontoArtDto[]> {
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query(
        `SELECT h.id, h.bezeichnung, h.beschreibung, h.mit_abschlag, h.aktiv,
                COALESCE((SELECT array_agg(t.bezeichnung ORDER BY t.bezeichnung) FROM kassenbuchung_typ t WHERE t.hauskonto_art_id = h.id), '{}') AS arten,
                (SELECT count(*) FROM kassenbuchung b WHERE b.hauskonto_art_id = h.id)::int AS anzahl
         FROM hauskonto_art h ORDER BY h.aktiv DESC, h.bezeichnung`
      );
      return rows.map((r) => ({
        id: r.id,
        bezeichnung: r.bezeichnung,
        beschreibung: r.beschreibung,
        mitAbschlag: r.mit_abschlag,
        aktiv: r.aktiv,
        arten: r.arten,
        anzahlBuchungen: r.anzahl,
      }));
    });
  }

  async hauskontoAnlegen(e: { bezeichnung: string; beschreibung?: string | null; mitAbschlag?: boolean }): Promise<HauskontoArtDto[]> {
    const { mandantId } = requireTenantContext();
    await this.verwalten();
    try {
      await this.db.withTenant(async (client) => {
        const { rows } = await client.query(
          "INSERT INTO hauskonto_art (mandant_id, bezeichnung, beschreibung, mit_abschlag) VALUES ($1, $2, $3, $4) RETURNING id",
          [mandantId, e.bezeichnung.trim(), e.beschreibung?.trim() || null, e.mitAbschlag ?? false]
        );
        await this.audit.protokollieren(client, { modul: "kassenbuch", aktion: "hauskonto.angelegt", objektTyp: "hauskonto_art", objektId: rows[0].id, nachher: e });
      });
    } catch (err) {
      if (isPgError(err) && err.code === UNIQUE_VIOLATION) throw new ConflictException("Ein Hauskonto mit diesem Namen gibt es schon.");
      throw err;
    }
    return this.hauskonten();
  }

  async hauskontoAendern(id: string, e: { bezeichnung?: string; beschreibung?: string | null; mitAbschlag?: boolean; aktiv?: boolean }): Promise<HauskontoArtDto[]> {
    await this.verwalten();
    try {
      await this.db.withTenant(async (client) => {
        const { rows } = await client.query(
          `UPDATE hauskonto_art SET bezeichnung = COALESCE($2, bezeichnung),
             beschreibung = CASE WHEN $3::boolean THEN $4 ELSE beschreibung END,
             mit_abschlag = COALESCE($5, mit_abschlag), aktiv = COALESCE($6, aktiv)
           WHERE id = $1 RETURNING id`,
          [id, e.bezeichnung?.trim() ?? null, e.beschreibung !== undefined, e.beschreibung?.trim() || null, e.mitAbschlag ?? null, e.aktiv ?? null]
        );
        if (!rows[0]) throw new NotFoundException("Hauskonto nicht gefunden.");
        await this.audit.protokollieren(client, { modul: "kassenbuch", aktion: "hauskonto.geaendert", objektTyp: "hauskonto_art", objektId: id, nachher: e });
      });
    } catch (err) {
      if (isPgError(err) && err.code === UNIQUE_VIOLATION) throw new ConflictException("Ein Hauskonto mit diesem Namen gibt es schon.");
      throw err;
    }
    return this.hauskonten();
  }

  async abschlaege(): Promise<HauskontoAbschlagDto[]> {
    const { benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => this.abschlaegeIntern(client, benutzerId));
  }

  private async abschlaegeIntern(client: PoolClient, benutzerId: string, standortId?: string): Promise<HauskontoAbschlagDto[]> {
    const erlaubt = await ermittleErlaubteStandortIds(client, benutzerId);
    const params: unknown[] = [];
    const bed = [standortIdBedingung(erlaubt, "a.standort_id", params)];
    if (standortId) {
      params.push(standortId);
      bed.push(`a.standort_id = $${params.length}`);
    }
    const { rows } = await client.query(
      `SELECT a.id, a.standort_id, s.name, a.hauskonto_art_id, a.betrag_cent, a.gilt_ab::text AS gilt_ab
       FROM hauskonto_abschlag a JOIN standort s ON s.id = a.standort_id
       WHERE ${bed.join(" AND ")} ORDER BY s.name, a.gilt_ab`,
      params
    );
    return rows.map((r) => ({
      id: r.id,
      standortId: r.standort_id,
      standortName: r.name,
      hauskontoArtId: r.hauskonto_art_id,
      betragCent: r.betrag_cent,
      giltAb: r.gilt_ab,
    }));
  }

  /** Abschlag ab einem Monat setzen; einen Eintrag fuer denselben Monat ersetzt er. */
  async abschlagSetzen(e: { standortId: string; hauskontoArtId: string; betragCent: number; giltAb: string }): Promise<HauskontoAbschlagDto[]> {
    const { mandantId, benutzerId } = requireTenantContext();
    await this.verwalten();
    if (!e.giltAb.endsWith("-01")) throw new BadRequestException("Ein Abschlag gilt immer ab dem Ersten eines Monats.");
    return this.db.withTenant(async (client) => {
      if (!(await standortIstErlaubt(client, benutzerId, e.standortId))) throw new NotFoundException("Standort nicht gefunden.");
      const { rows: hk } = await client.query("SELECT mit_abschlag FROM hauskonto_art WHERE id = $1", [e.hauskontoArtId]);
      if (!hk[0]) throw new NotFoundException("Hauskonto nicht gefunden.");
      if (!hk[0].mit_abschlag) throw new BadRequestException("Für dieses Hauskonto ist kein Abschlag vorgesehen.");
      await client.query("DELETE FROM hauskonto_abschlag WHERE standort_id = $1 AND hauskonto_art_id = $2 AND gilt_ab = $3", [e.standortId, e.hauskontoArtId, e.giltAb]);
      await client.query(
        `INSERT INTO hauskonto_abschlag (mandant_id, standort_id, hauskonto_art_id, betrag_cent, gilt_ab, angelegt_von)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [mandantId, e.standortId, e.hauskontoArtId, e.betragCent, e.giltAb, benutzerId]
      );
      await this.audit.protokollieren(client, { modul: "kassenbuch", aktion: "hauskonto.abschlag", objektTyp: "standort", objektId: e.standortId, nachher: e });
      return this.abschlaegeIntern(client, benutzerId);
    });
  }

  async abschlagLoeschen(id: string): Promise<HauskontoAbschlagDto[]> {
    const { benutzerId } = requireTenantContext();
    await this.verwalten();
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query("SELECT standort_id FROM hauskonto_abschlag WHERE id = $1", [id]);
      if (!rows[0] || !(await standortIstErlaubt(client, benutzerId, rows[0].standort_id))) throw new NotFoundException("Abschlag nicht gefunden.");
      await client.query("DELETE FROM hauskonto_abschlag WHERE id = $1", [id]);
      await this.audit.protokollieren(client, { modul: "kassenbuch", aktion: "hauskonto.abschlag-geloescht", objektTyp: "standort", objektId: rows[0].standort_id });
      return this.abschlaegeIntern(client, benutzerId);
    });
  }

  // -------------------------------------------------------------------------
  // Haeuser: Finanzuebersicht je Haus
  // -------------------------------------------------------------------------

  async haeuser(von: string, bis: string): Promise<HausUebersichtDto[]> {
    const { benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const erlaubt = await ermittleErlaubteStandortIds(client, benutzerId);
      const params: unknown[] = [];
      const { rows } = await client.query(
        `SELECT s.id FROM standort s WHERE s.aktiv AND ${standortIdBedingung(erlaubt, "s.id", params)} ORDER BY s.name`,
        params
      );
      const out: HausUebersichtDto[] = [];
      for (const r of rows) out.push(await this.hausIntern(client, benutzerId, r.id, von, bis));
      return out;
    });
  }

  async haus(standortId: string, von: string, bis: string): Promise<HausDetailDto> {
    const { benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      if (!(await standortSichtbar(client, benutzerId, standortId))) throw new NotFoundException("Standort nicht gefunden.");
      const kopf = await this.hausIntern(client, benutzerId, standortId, von, bis);
      const abschlaege = await this.abschlaegeIntern(client, benutzerId, standortId);
      const { rows: jeMonat } = await client.query(
        `SELECT to_char(x.datum, 'YYYY-MM') AS monat, x.art,
                COALESCE(SUM(x.betrag) FILTER (WHERE x.betrag > 0), 0) AS ein,
                COALESCE(-SUM(x.betrag) FILTER (WHERE x.betrag < 0), 0) AS aus
         FROM (${HAUS_ZEILEN}) x
         WHERE x.datum BETWEEN $2::date AND $3::date
         GROUP BY 1, 2`,
        [standortId, von, bis]
      );
      const monate = monatsListe(von, bis).map((monat) => ({
        monat,
        konten: kopf.konten.map((k) => {
          const z = jeMonat.find((r) => r.monat === monat && r.art === k.hauskontoArtId);
          return {
            hauskontoArtId: k.hauskontoArtId,
            einnahmenCent: Number(z?.ein ?? 0),
            ausgabenCent: Number(z?.aus ?? 0),
            abschlagCent: k.abschlagCent === null ? null : abschlagImMonat(abschlaege, k.hauskontoArtId!, monat),
          };
        }),
      }));
      const { rows: posten } = await client.query(
        `SELECT x.typ, x.art,
                COALESCE(SUM(x.betrag) FILTER (WHERE x.betrag > 0), 0) AS ein,
                COALESCE(-SUM(x.betrag) FILTER (WHERE x.betrag < 0), 0) AS aus
         FROM (${HAUS_ZEILEN}) x
         WHERE x.datum BETWEEN $2::date AND $3::date
         GROUP BY 1, 2 ORDER BY 2 NULLS FIRST, 1`,
        [standortId, von, bis]
      );
      return {
        ...kopf,
        von,
        bis,
        monate,
        posten: posten.map((p) => ({ bezeichnung: p.typ, hauskontoArtId: p.art, einnahmenCent: Number(p.ein), ausgabenCent: Number(p.aus) })),
      };
    });
  }

  private async hausIntern(client: PoolClient, benutzerId: string, standortId: string, von: string, bis: string): Promise<HausUebersichtDto> {
    const { rows: st } = await client.query("SELECT id, name, kostenstelle FROM standort WHERE id = $1", [standortId]);
    const { rows: arten } = await client.query(
      `SELECT h.id, h.bezeichnung, h.mit_abschlag FROM hauskonto_art h
       WHERE h.aktiv OR EXISTS (SELECT 1 FROM kassenbuchung b WHERE b.hauskonto_art_id = h.id
                                AND (b.standort_id = $1 OR b.hauskonto_standort_id = $1))
       ORDER BY h.bezeichnung`,
      [standortId]
    );
    const { rows: summen } = await client.query(
      `SELECT x.art,
              COALESCE(SUM(x.betrag), 0) AS stand,
              COALESCE(SUM(x.betrag) FILTER (WHERE x.betrag > 0 AND x.datum BETWEEN $2::date AND $3::date), 0) AS ein,
              COALESCE(-SUM(x.betrag) FILTER (WHERE x.betrag < 0 AND x.datum BETWEEN $2::date AND $3::date), 0) AS aus
       FROM (${HAUS_ZEILEN}) x GROUP BY x.art`,
      [standortId, von, bis]
    );
    const abschlaege = await this.abschlaegeIntern(client, benutzerId, standortId);
    const summe = (art: string | null) => summen.find((s) => s.art === art);
    const konten: HausKontoStandDto[] = [
      { hauskontoArtId: null, bezeichnung: "Hauskasse", ...zahlen(summe(null)), abschlagCent: null },
      ...arten.map((a) => ({
        hauskontoArtId: a.id as string,
        bezeichnung: a.bezeichnung as string,
        ...zahlen(summe(a.id)),
        abschlagCent: a.mit_abschlag ? monatsListe(von, bis).reduce((s, m) => s + abschlagImMonat(abschlaege, a.id, m), 0) : null,
      })),
    ];
    // Konten der Klient:innen, die jetzt im Haus wohnen (wie „Nach Person“).
    const { rows: kl } = await client.query(
      `SELECT count(DISTINCT bl.klient_id)::int AS n,
              COALESCE(SUM(b.betrag_cent) FILTER (WHERE b.topf = 'verfuegbar'), 0) AS verf,
              COALESCE(SUM(b.betrag_cent) FILTER (WHERE b.topf = 'angespart'), 0) AS spar
       FROM belegung bl JOIN zimmer z ON z.id = bl.zimmer_id JOIN klient k ON k.id = bl.klient_id
       LEFT JOIN kassenbuchung b ON b.klient_id = bl.klient_id AND NOT b.storniert
       WHERE z.standort_id = $1 AND bl.auszug IS NULL AND bl.einzug <= CURRENT_DATE AND k.archiviert_am IS NULL`,
      [standortId]
    );
    return {
      standortId,
      standortName: st[0]?.name ?? "?",
      kostenstelle: st[0]?.kostenstelle ?? null,
      klientAnzahl: kl[0]?.n ?? 0,
      klientKontenCent: Number(kl[0]?.verf ?? 0),
      klientAngespartCent: Number(kl[0]?.spar ?? 0),
      konten,
    };
  }

  // -------------------------------------------------------------------------
  // Auszahlungsregel
  // -------------------------------------------------------------------------

  async regeln(klientId: string): Promise<AuszahlungsregelDto[]> {
    const { benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      if (!(await klientSichtbar(client, benutzerId, klientId))) throw new NotFoundException("Klient nicht gefunden.");
      return regelnLesen(client, { klientIds: [klientId], mitAufgehobenen: true });
    });
  }

  /**
   * Neue Regel ab einem Monat. Laeuft eine fruehere Regel noch, endet sie am
   * Vortag -- "aendern" ist immer: alte Regel beenden, neue anlegen. So bleibt
   * nachvollziehbar, nach welcher Regel ein Monat gerechnet wurde.
   */
  async regelAnlegen(klientId: string, e: AuszahlungsregelEingabe): Promise<AuszahlungsregelDto[]> {
    const { mandantId, benutzerId } = requireTenantContext();
    if (!(await this.rechte.hatRecht("kassenbuch", "buchen"))) throw new ForbiddenException("Für die Auszahlungsregel fehlt die Berechtigung.");
    if (!e.giltAb.endsWith("-01")) throw new BadRequestException("Eine Regel beginnt immer am Ersten eines Monats.");
    if (e.giltBis) {
      const [j, m] = e.giltBis.split("-").map(Number);
      const letzter = new Date(Date.UTC(j, m, 0)).toISOString().slice(0, 10);
      if (e.giltBis !== letzter) throw new BadRequestException("Eine Regel endet immer am Letzten eines Monats.");
      if (e.giltBis < e.giltAb) throw new BadRequestException("Das Ende liegt vor dem Beginn.");
    }
    const typIds = e.abzuege.map((a) => a.typId);
    if (new Set(typIds).size !== typIds.length) throw new BadRequestException("Jede Art nur einmal als Abzug.");
    const summe = e.abzuege.reduce((s, a) => s + a.betragCent, 0);
    if (summe >= e.monatsbetragCent) throw new BadRequestException("Die Abzüge sind so hoch wie der Monatsbetrag oder höher. Es bliebe nichts zum Auszahlen.");
    try {
      const ergebnis = await this.db.withTenant(async (client) => {
        if (!(await klientSichtbar(client, benutzerId, klientId))) throw new NotFoundException("Klient nicht gefunden.");
        if (typIds.length) {
          const { rows: typen } = await client.query(
            "SELECT id, bezeichnung, aktiv, als_abzug, spartopf, hauskonto_art_id FROM kassenbuchung_typ WHERE id = ANY($1)",
            [typIds]
          );
          if (typen.length !== typIds.length) throw new NotFoundException("Buchungsart nicht gefunden.");
          for (const t of typen) {
            const v = verwendungVonTyp({ spartopf: t.spartopf, hauskontoArtId: t.hauskonto_art_id });
            // Abzuege sind Umbuchungen (kein Bargeld, keine Unterschrift) --
            // nur so koennen sie einmal im Monat gesammelt gebucht werden.
            if (!t.aktiv || !t.als_abzug || (v !== "einbehalten" && v !== "ansparen")) {
              throw new BadRequestException(`„${t.bezeichnung}“ ist nicht als Abzug wählbar (nur Arten zum Einbehalten oder Ansparen).`);
            }
          }
        }
        // Feste Kosten (0116) stehen nicht noch einmal als eigener Abzug in
        // der Regel: sonst gaebe es zwei Betraege fuer dieselbe Art, und eine
        // Aenderung beim Traeger kaeme bei dieser Person nie an.
        const stamm = await festeKostenStammLesen(client);
        const doppelt = stamm.positionen.find((p) => typIds.includes(p.typId));
        if (doppelt) {
          throw new BadRequestException(`„${doppelt.typBezeichnung}“ ist eine feste Kostenposition des Trägers. Ein anderer Betrag für diese Person wird unter „Feste Kosten“ in der Akte eingetragen.`);
        }
        // Eine laufende fruehere Regel endet am Vortag.
        const vortag = new Date(Date.parse(`${e.giltAb}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
        await client.query(
          `UPDATE auszahlungsregel SET gilt_bis = $2
           WHERE klient_id = $1 AND aufgehoben_am IS NULL AND gilt_ab < $3 AND (gilt_bis IS NULL OR gilt_bis >= $3)`,
          [klientId, vortag, e.giltAb]
        );
        const { rows } = await client.query(
          `INSERT INTO auszahlungsregel (mandant_id, klient_id, gilt_ab, gilt_bis, monatsbetrag_cent, rhythmus, auszahlungstag, abzug_zeitpunkt, angelegt_von)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
          [mandantId, klientId, e.giltAb, e.giltBis, e.monatsbetragCent, e.rhythmus, e.auszahlungstag, e.abzugZeitpunkt, benutzerId]
        );
        for (const [i, a] of e.abzuege.entries()) {
          await client.query(
            "INSERT INTO auszahlungsregel_abzug (mandant_id, regel_id, typ_id, betrag_cent, position) VALUES ($1, $2, $3, $4, $5)",
            [mandantId, rows[0].id, a.typId, a.betragCent, i + 1]
          );
        }
        // Mit den festen Kosten des ersten Monats muss etwas zum Auszahlen bleiben.
        const regelnNeu = await regelnLesen(client, { klientIds: [klientId] });
        const ersterMonat = (await monatsAbzuegeLesen(client, [klientId], e.giltAb.slice(0, 7), regelnNeu, stamm)).get(klientId);
        if (ersterMonat && ersterMonat.restCent !== null && ersterMonat.restCent <= 0) {
          throw new BadRequestException("Mit den festen Kosten des Trägers bliebe nichts zum Auszahlen. Bitte den Monatsbetrag prüfen.");
        }
        await this.audit.protokollieren(client, { modul: "kassenbuch", aktion: "auszahlungsregel.angelegt", objektTyp: "klient", objektId: klientId, nachher: e });
        return regelnLesen(client, { klientIds: [klientId], mitAufgehobenen: true });
      });
      // Aufgabenregeln sofort, nicht erst im stuendlichen Lauf (regel-anstoss.ts).
      await regelnAnstossen(this.db);
      return ergebnis;
    } catch (err) {
      if (isPgError(err) && err.code === REGEL_UEBERSCHNEIDUNG) {
        throw new ConflictException("Ab diesem Monat gibt es schon eine Regel. Bitte die spätere Regel zuerst aufheben.");
      }
      throw err;
    }
  }

  /** Aufheben = die Regel gilt nie. Bereits gebuchte Monate bleiben, wie sie gebucht wurden. */
  async regelAufheben(id: string): Promise<AuszahlungsregelDto[]> {
    const { benutzerId } = requireTenantContext();
    if (!(await this.rechte.hatRecht("kassenbuch", "buchen"))) throw new ForbiddenException("Für die Auszahlungsregel fehlt die Berechtigung.");
    const ergebnis = await this.db.withTenant(async (client) => {
      const { rows } = await client.query("SELECT klient_id FROM auszahlungsregel WHERE id = $1 AND aufgehoben_am IS NULL", [id]);
      if (!rows[0] || !(await klientIstErlaubt(client, benutzerId, rows[0].klient_id))) throw new NotFoundException("Regel nicht gefunden.");
      await client.query("UPDATE auszahlungsregel SET aufgehoben_am = now(), aufgehoben_von = $2 WHERE id = $1", [id, benutzerId]);
      await this.audit.protokollieren(client, { modul: "kassenbuch", aktion: "auszahlungsregel.aufgehoben", objektTyp: "klient", objektId: rows[0].klient_id });
      return regelnLesen(client, { klientIds: [rows[0].klient_id], mitAufgehobenen: true });
    });
    // Aufgabenregeln sofort, nicht erst im stuendlichen Lauf (regel-anstoss.ts).
    await regelnAnstossen(this.db);
    return ergebnis;
  }

  // -------------------------------------------------------------------------
  // Monatsumbuchungen
  // -------------------------------------------------------------------------

  async monatsumbuchungen(): Promise<MonatsumbuchungDto[]> {
    const { benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => faelligeMonatsumbuchungen(client, await this.sichtbareKlienten(client, benutzerId), heuteIso()));
  }

  private async sichtbareKlienten(client: PoolClient, benutzerId: string): Promise<string[]> {
    const erlaubt = await ermittleErlaubteStandortIds(client, benutzerId);
    const params: unknown[] = [];
    const { rows } = await client.query(
      `SELECT k.id FROM klient k WHERE k.archiviert_am IS NULL AND ${klientStandortBedingung(erlaubt, "k", params)}`,
      params
    );
    return rows.map((r) => r.id);
  }

  /**
   * Bucht die faelligen Abzuege der gewaehlten Personen: je Person und Monat
   * eine Buchung (mehrere Abzuege = Sammelbuchung). Jede Person fuer sich --
   * scheitert eine (z. B. archiviert), bleiben die anderen gebucht.
   */
  async monatsumbuchungenBuchen(auswahl: { klientId: string; monat: string }[]): Promise<{ klientId: string; monat: string; ok: boolean; fehler: string | null; buchungId: string | null }[]> {
    const { benutzerId } = requireTenantContext();
    if (!(await this.rechte.hatRecht("kassenbuch", "buchen"))) throw new ForbiddenException("Für Kassenbuchungen fehlt die Berechtigung.");
    const offen = await this.db.withTenant(async (client) => faelligeMonatsumbuchungen(client, await this.sichtbareKlienten(client, benutzerId), heuteIso()));
    const ergebnis = [];
    for (const a of auswahl) {
      const m = offen.find((o) => o.klientId === a.klientId && o.monat === a.monat);
      if (!m) {
        ergebnis.push({ ...a, ok: false, fehler: "Nicht (mehr) fällig, schon gebucht oder nicht sichtbar.", buchungId: null });
        continue;
      }
      if (!m.faellig) {
        ergebnis.push({ ...a, ok: false, fehler: m.grund, buchungId: null });
        continue;
      }
      const zweck = `Monatsumbuchung ${monatName(m.monat)}`;
      const teile = m.abzuege.map((t) => ({ typId: t.typId, betragCent: -t.betragCent, verwendungszweck: `${t.typBezeichnung} ${monatName(m.monat)}` }));
      try {
        const { buchung } = await this.buchungen.anlegenIdempotent(
          teile.length === 1
            ? { klientId: m.klientId, datum: m.datum, betragCent: -m.summeCent, typId: teile[0].typId, verwendungszweck: teile[0].verwendungszweck }
            : { klientId: m.klientId, datum: m.datum, betragCent: -m.summeCent, verwendungszweck: zweck, teile },
          umbuchungSchluessel(m.klientId, m.monat)
        );
        ergebnis.push({ ...a, ok: true, fehler: null, buchungId: buchung.id });
      } catch (err) {
        ergebnis.push({ ...a, ok: false, fehler: err instanceof Error ? err.message : "Fehler beim Buchen.", buchungId: null });
      }
    }
    return ergebnis;
  }

  // -------------------------------------------------------------------------
  // Belege
  // -------------------------------------------------------------------------

  /** Kopf der Buchung (Belege haengen am Kopf) -- und ob die Person sie sehen darf. */
  private async kopfMitRecht(client: PoolClient, benutzerId: string, kassenbuchungId: string): Promise<{ kopfId: string; storniert: boolean }> {
    const { rows } = await client.query(
      `SELECT COALESCE(kopf.id, b.id) AS kopf_id, b.klient_id, b.standort_id, b.storniert
       FROM kassenbuchung b
       LEFT JOIN kassenbuchung kopf ON b.sammel_id IS NOT NULL AND kopf.sammel_id = b.sammel_id AND kopf.sammel_pos = 1 AND kopf.topf = 'verfuegbar'
       WHERE b.id = $1`,
      [kassenbuchungId]
    );
    const r = rows[0];
    if (!r) throw new NotFoundException("Buchung nicht gefunden.");
    const erlaubt = r.klient_id ? await klientIstErlaubt(client, benutzerId, r.klient_id) : await standortIstErlaubt(client, benutzerId, r.standort_id);
    if (!erlaubt) throw new NotFoundException("Buchung nicht gefunden.");
    return { kopfId: r.kopf_id, storniert: r.storniert };
  }

  async belege(kassenbuchungId: string): Promise<KassenbuchBelegDto[]> {
    const { benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const { kopfId } = await this.kopfMitRecht(client, benutzerId, kassenbuchungId);
      return belegeLesen(client, kopfId);
    });
  }

  async beleg(id: string): Promise<{ inhalt: Buffer; mimeType: string; dateiname: string }> {
    const { benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query("SELECT kassenbuchung_id, inhalt, mime_type, dateiname FROM kassenbuchung_beleg WHERE id = $1", [id]);
      if (!rows[0]) throw new NotFoundException("Beleg nicht gefunden.");
      await this.kopfMitRecht(client, benutzerId, rows[0].kassenbuchung_id);
      return { inhalt: rows[0].inhalt, mimeType: rows[0].mime_type, dateiname: rows[0].dateiname };
    });
  }

  async belegHochladen(kassenbuchungId: string, datei: BelegDatei): Promise<KassenbuchBelegDto[]> {
    const { mandantId, benutzerId } = requireTenantContext();
    if (!(await this.rechte.hatRecht("kassenbuch", "buchen"))) throw new ForbiddenException("Für Belege fehlt die Berechtigung.");
    const aufbereitet = await belegAufbereiten(datei);
    return this.db.withTenant(async (client) => {
      const { kopfId } = await this.kopfMitRecht(client, benutzerId, kassenbuchungId);
      const { rows: n } = await client.query("SELECT count(*)::int AS n FROM kassenbuchung_beleg WHERE kassenbuchung_id = $1 AND ersetzt_am IS NULL", [kopfId]);
      if (n[0].n >= 10) throw new BadRequestException("Höchstens 10 Belege je Buchung.");
      await client.query(
        `INSERT INTO kassenbuchung_beleg (mandant_id, kassenbuchung_id, dateiname, mime_type, groesse, inhalt, sha256, hochgeladen_von)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          mandantId,
          kopfId,
          aufbereitet.dateiname,
          aufbereitet.mimeType,
          aufbereitet.inhalt.length,
          aufbereitet.inhalt,
          createHash("sha256").update(aufbereitet.inhalt).digest("hex"),
          benutzerId,
        ]
      );
      await this.audit.protokollieren(client, { modul: "kassenbuch", aktion: "beleg.angehaengt", objektTyp: "kassenbuchung", objektId: kopfId, nachher: { dateiname: aufbereitet.dateiname } });
      return belegeLesen(client, kopfId);
    });
  }

  /** Ein falscher Beleg wird nie geloescht, nur mit Grund als ersetzt markiert (wie ein Storno). */
  async belegErsetzt(id: string, grund: string): Promise<KassenbuchBelegDto[]> {
    const { benutzerId } = requireTenantContext();
    if (!(await this.rechte.hatRecht("kassenbuch", "buchen"))) throw new ForbiddenException("Für Belege fehlt die Berechtigung.");
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query("SELECT kassenbuchung_id FROM kassenbuchung_beleg WHERE id = $1 AND ersetzt_am IS NULL", [id]);
      if (!rows[0]) throw new NotFoundException("Beleg nicht gefunden.");
      const { kopfId } = await this.kopfMitRecht(client, benutzerId, rows[0].kassenbuchung_id);
      await client.query("UPDATE kassenbuchung_beleg SET ersetzt_am = now(), ersetzt_von = $2, ersetzt_grund = $3 WHERE id = $1", [id, benutzerId, grund]);
      await this.audit.protokollieren(client, { modul: "kassenbuch", aktion: "beleg.ersetzt", objektTyp: "kassenbuchung", objektId: kopfId, nachher: { grund } });
      return belegeLesen(client, kopfId);
    });
  }
}

/**
 * Alle Bewegungen eines Hauses je Konto (art NULL = Hauskasse):
 *  - Buchungen am Haus selbst (Hauskasse oder direkt auf einem Hauskonto),
 *  - einbehaltenes Geld von Personen (am Konto der Person minus, fuer das
 *    Haus eine Einnahme -- deshalb mit umgekehrtem Vorzeichen).
 * $1 = standort_id.
 */
const HAUS_ZEILEN = `
  SELECT b.datum, b.hauskonto_art_id AS art, b.betrag_cent AS betrag, COALESCE(t.bezeichnung, 'Startwert') AS typ
  FROM kassenbuchung b LEFT JOIN kassenbuchung_typ t ON t.id = b.typ_id
  WHERE b.standort_id = $1 AND NOT b.storniert
  UNION ALL
  SELECT b.datum, b.hauskonto_art_id, -b.betrag_cent, t.bezeichnung || ' (einbehalten)'
  FROM kassenbuchung b JOIN kassenbuchung_typ t ON t.id = b.typ_id
  WHERE b.hauskonto_standort_id = $1 AND b.hauskonto_art_id IS NOT NULL AND NOT b.storniert`;

function zahlen(r: { stand?: string; ein?: string; aus?: string } | undefined) {
  return { standCent: Number(r?.stand ?? 0), einnahmenCent: Number(r?.ein ?? 0), ausgabenCent: Number(r?.aus ?? 0) };
}

function abschlagImMonat(abschlaege: HauskontoAbschlagDto[], hauskontoArtId: string, monat: string): number {
  const gueltig = abschlaege.filter((a) => a.hauskontoArtId === hauskontoArtId && a.giltAb <= `${monat}-01`).sort((a, b) => b.giltAb.localeCompare(a.giltAb));
  return gueltig[0]?.betragCent ?? 0;
}

/**
 * klientIstErlaubt() sagt bei Vollzugriff pauschal ja -- auch fuer eine ID
 * eines fremden Traegers. RLS liefert dann nur eine leere Liste; fuer die
 * Antwort soll es aber dasselbe 404 sein wie fuer eine erfundene ID.
 */
async function klientSichtbar(client: PoolClient, benutzerId: string, klientId: string): Promise<boolean> {
  const { rowCount } = await client.query("SELECT 1 FROM klient WHERE id = $1", [klientId]);
  return !!rowCount && (await klientIstErlaubt(client, benutzerId, klientId));
}

async function standortSichtbar(client: PoolClient, benutzerId: string, standortId: string): Promise<boolean> {
  const { rowCount } = await client.query("SELECT 1 FROM standort WHERE id = $1", [standortId]);
  return !!rowCount && (await standortIstErlaubt(client, benutzerId, standortId));
}

export async function belegeLesen(client: PoolClient, kopfId: string): Promise<KassenbuchBelegDto[]> {
  const { rows } = await client.query(
    `SELECT bb.id, bb.kassenbuchung_id, bb.dateiname, bb.mime_type, bb.groesse, hv.name AS von, bb.hochgeladen_am,
            bb.ersetzt_am, ev.name AS ersetzt_von, bb.ersetzt_grund
     FROM kassenbuchung_beleg bb
     LEFT JOIN benutzer hv ON hv.id = bb.hochgeladen_von
     LEFT JOIN benutzer ev ON ev.id = bb.ersetzt_von
     WHERE bb.kassenbuchung_id = $1 ORDER BY bb.hochgeladen_am`,
    [kopfId]
  );
  return rows.map((r) => ({
    id: r.id,
    kassenbuchungId: r.kassenbuchung_id,
    dateiname: r.dateiname,
    mimeType: r.mime_type,
    groesse: r.groesse,
    hochgeladenVonName: r.von,
    hochgeladenAm: r.hochgeladen_am,
    ersetztAm: r.ersetzt_am,
    ersetztVonName: r.ersetzt_von,
    ersetztGrund: r.ersetzt_grund,
  }));
}

/**
 * Fotos werden neu kodiert: gedreht wie aufgenommen, hoechstens BELEG_KANTE
 * Pixel, OHNE Metadaten -- ein Handyfoto traegt sonst den Aufnahmeort (GPS).
 * PDFs bleiben bytegenau (Original-Rechnung), werden aber am Inhalt erkannt,
 * nicht am erklaerten Typ.
 */
async function belegAufbereiten(d: BelegDatei): Promise<{ inhalt: Buffer; mimeType: "image/jpeg" | "image/png" | "application/pdf"; dateiname: string }> {
  const name = (d.dateiname || "Beleg").replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 150);
  const istPdf = d.inhalt.length > 5 && d.inhalt.subarray(0, 5).toString("ascii") === "%PDF-";
  if (istPdf) {
    if (d.mimeType !== "application/pdf") throw new BadRequestException("Bitte ein Foto (JPG, PNG) oder ein PDF hochladen.");
    return { inhalt: d.inhalt, mimeType: "application/pdf", dateiname: name.toLowerCase().endsWith(".pdf") ? name : `${name}.pdf` };
  }
  const bild = erkenneBildTyp(d.inhalt);
  if (!bild || bild !== d.mimeType) throw new BadRequestException("Bitte ein Foto (JPG, PNG) oder ein PDF hochladen.");
  try {
    const ausgabe = await sharp(d.inhalt, { limitInputPixels: 120_000_000 })
      .rotate()
      .resize({ width: BELEG_KANTE, height: BELEG_KANTE, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 82, mozjpeg: true })
      .toBuffer();
    return { inhalt: ausgabe, mimeType: "image/jpeg", dateiname: name.replace(/\.(png|webp|jpe?g|heic)$/i, "") + ".jpg" };
  } catch {
    throw new BadRequestException("Das Foto ließ sich nicht lesen.");
  }
}
