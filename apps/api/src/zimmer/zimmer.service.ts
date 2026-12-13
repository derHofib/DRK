import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { PoolClient } from "pg";
import { DatabaseService } from "../database/database.service";
import { requireTenantContext } from "../common/tenant-context";
import { ermittleErlaubteStandortIds, klientIstArchiviert } from "../common/standort-restriction";
import { initialen } from "../common/anonymisierung";
import { isPgError } from "../common/pg-error";
import { RechteService } from "../rechte/rechte.service";
import { AuditService } from "../audit/audit.service";
import type {
  StandortBarrierefreiheit,
  ZimmerAktualisierenEingabe,
  ZimmerAngabenEingabe,
  ZimmerInventarEingabe,
  ZimmerAnlegenEingabe,
  ZimmerArt,
  ZimmerNummerTrefferDto,
  ZimmerSerieEingabe,
  ZimmerSerieErgebnisDto,
} from "@zimmerakte/shared";
import { zimmerSerieNummern } from "@zimmerakte/shared";
import { legeInventarAn, legeMieteAn, legeZaehlerAn, schreibeAngaben, setzeMerkmale } from "./zimmer-angaben";

// SQLSTATE fuer eine verletzte UNIQUE-Constraint (zimmer_standort_id_nummer_key,
// siehe migrations/0009_zimmer.sql), kein geratener String -- siehe
// https://www.postgresql.org/docs/current/errcodes-appendix.html
const UNIQUE_VIOLATION = "23505";

/**
 * "zugeordnet" = kein Bewohner, "teilweise" = mindestens ein Platz frei,
 * aber nicht leer, "vergeben" = voll belegt. Bei Kapazitaet 1 (der
 * Standardfall) faellt "teilweise" nie an -- der dritte Wert existiert nur
 * fuer Mehrbettzimmer.
 */
export type Zimmerstatus = "vergeben" | "teilweise" | "zugeordnet";

export interface ZimmerBewohnerEintrag {
  id: string;
  name: string;
  einzug: string;
  auszug: string | null;
  belegungId: string;
  bildVersion: string | null;
}

export interface OffenerKapazitaetsantragEintrag {
  id: string;
  alteKapazitaet: number;
  neueKapazitaet: number;
  beantragtVonName: string;
  // Clientseitig nur fuer "ist das meine eigene Anfrage" -- die eigentliche
  // Selbstbestaetigungssperre prueft kapazitaetEntscheiden() serverseitig.
  beantragtVonId: string;
  beantragtAm: string;
}

export interface ZimmerWartelisteEintrag {
  id: string;
  klientId: string;
  klientName: string;
  eingetragenAm: string;
  eingetragenVonName: string | null;
}

export interface ZimmerListEintrag {
  id: string;
  nummer: string;
  etage: string;
  standortId: string;
  standortName: string;
  /** Eigene Wohnanschrift (Einzelwohnen); null = Anschrift des Standorts. */
  anschrift: string | null;
  kapazitaet: number;
  status: Zimmerstatus;
  bewohner: ZimmerBewohnerEintrag[];
  warteliste: ZimmerWartelisteEintrag[];
  offenerKapazitaetsantrag: OffenerKapazitaetsantragEintrag | null;
  art: ZimmerArt;
  bezeichnung: string | null;
  flaecheQm: number | null;
  barrierefreiheit: StandortBarrierefreiheit | null;
  merkmalIds: string[];
}

export interface BelegungsverlaufEintrag {
  id: string;
  klientId: string | null; // null fuer anonymisierte Vergangenheit -- kein Nachschlagen ohne Berechtigung moeglich
  name: string;
  einzug: string;
  auszug: string | null;
  istAktuell: boolean;
  geplant: boolean;
}

/** Gleiche Regel wie zimmer_nummer_schluessel() in migrations/0110 -- nur fuer "hat sich die Nummer geaendert?". */
function zimmerNummerGleich(a: string, b: string): boolean {
  const schluessel = (n: string) => n.trim().replace(/^(zimmer|zi\.|zi|raum|nr\.|nr)\s*/i, "").replace(/\s+/g, "").toLowerCase();
  return schluessel(a) === schluessel(b);
}

@Injectable()
export class ZimmerService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService,
    private readonly audit: AuditService
  ) {}

  async findeAlle(): Promise<ZimmerListEintrag[]> {
    const ctx = requireTenantContext();
    return this.db.withTenant((client) => this.ladeZimmerListe(client, ctx.benutzerId));
  }

  /**
   * Gemeinsamer Kern von findeAlle() und den Antwortwerten der
   * Kapazitaets-Methoden (die nach einer Aenderung den aktuellen Stand
   * genau dieses einen Zimmers zurueckgeben, statt nur ein Teilergebnis).
   * "status" wird hier abgeleitet (nie gespeichert): "zugeordnet" ohne
   * Bewohner, "vergeben" bei erreichter Kapazitaet, sonst "teilweise".
   */
  private async ladeZimmerListe(
    client: PoolClient,
    benutzerId: string,
    nurZimmerId?: string
  ): Promise<ZimmerListEintrag[]> {
    const erlaubteStandorte = await ermittleErlaubteStandortIds(client, benutzerId);

    // Deaktivierte Zimmer verschwinden aus der Liste -- "deaktivieren" waere
    // sonst folgenlos. Ihre Belegungshistorie bleibt in der Datenbank
    // unangetastet, nur dieser eine Blick darauf zeigt sie nicht mehr.
    const bedingungen = ["z.aktiv"];
    const params: unknown[] = [];
    if (erlaubteStandorte) {
      params.push(erlaubteStandorte);
      bedingungen.push(`z.standort_id = ANY($${params.length})`);
    }
    if (nurZimmerId) {
      params.push(nurZimmerId);
      bedingungen.push(`z.id = $${params.length}`);
    }

    const { rows: zimmerRows } = await client.query(
      `
      SELECT
        z.id, z.nummer, z.etage, z.standort_id, s.name AS standort_name, z.anschrift, z.kapazitaet,
        z.art, z.bezeichnung, z.flaeche_qm, z.barrierefreiheit,
        ARRAY(SELECT mz.merkmal_id FROM zimmer_merkmal_zuordnung mz WHERE mz.zimmer_id = z.id) AS merkmal_ids,
        ka.id AS antrag_id, ka.alte_kapazitaet, ka.neue_kapazitaet, ka.beantragt_am, ka.beantragt_von,
        kab.name AS antrag_beantragt_von_name
      FROM zimmer z
      JOIN standort s ON s.id = z.standort_id
      LEFT JOIN zimmer_kapazitaetsantrag ka ON ka.zimmer_id = z.id AND ka.status = 'beantragt'
      LEFT JOIN benutzer kab ON kab.id = ka.beantragt_von
      WHERE ${bedingungen.join(" AND ")}
      ORDER BY s.name, z.etage, z.nummer
      `,
      params
    );

    const bewohnerNachZimmer = await this.ladeBewohner(
      client,
      zimmerRows.map((r) => r.id)
    );
    const wartelisteNachZimmer = await this.ladeWarteliste(
      client,
      zimmerRows.map((r) => r.id)
    );

    return zimmerRows.map((r) => {
      const bewohner = bewohnerNachZimmer.get(r.id) ?? [];
      const status: Zimmerstatus =
        bewohner.length === 0 ? "zugeordnet" : bewohner.length >= r.kapazitaet ? "vergeben" : "teilweise";
      return {
        id: r.id,
        nummer: r.nummer,
        etage: r.etage,
        standortId: r.standort_id,
        standortName: r.standort_name,
        anschrift: r.anschrift,
        kapazitaet: r.kapazitaet,
        status,
        bewohner,
        warteliste: wartelisteNachZimmer.get(r.id) ?? [],
        offenerKapazitaetsantrag: r.antrag_id
          ? {
              id: r.antrag_id,
              alteKapazitaet: r.alte_kapazitaet,
              neueKapazitaet: r.neue_kapazitaet,
              beantragtVonName: r.antrag_beantragt_von_name,
              beantragtVonId: r.beantragt_von,
              beantragtAm: r.beantragt_am,
            }
          : null,
        art: r.art,
        bezeichnung: r.bezeichnung,
        flaecheQm: r.flaeche_qm === null ? null : Number(r.flaeche_qm),
        barrierefreiheit: r.barrierefreiheit,
        merkmalIds: r.merkmal_ids ?? [],
      };
    });
  }

  private async ladeBewohner(client: PoolClient, zimmerIds: string[]): Promise<Map<string, ZimmerBewohnerEintrag[]>> {
    const map = new Map<string, ZimmerBewohnerEintrag[]>();
    if (zimmerIds.length === 0) return map;
    const { rows } = await client.query(
      `
      SELECT b.zimmer_id, b.id AS belegung_id, b.klient_id, b.einzug, b.auszug, k.vorname, k.nachname,
        left(pb.inhalt_hash, 12) AS bild_version
      FROM belegung b
      JOIN klient k ON k.id = b.klient_id
      LEFT JOIN klient_profilbild pb ON pb.klient_id = k.id
      WHERE b.zimmer_id = ANY($1)
        AND b.einzug <= CURRENT_DATE AND (b.auszug IS NULL OR b.auszug > CURRENT_DATE)
      ORDER BY b.einzug ASC
      `,
      [zimmerIds]
    );
    for (const r of rows) {
      const liste = map.get(r.zimmer_id) ?? [];
      liste.push({
        id: r.klient_id,
        name: `${r.vorname} ${r.nachname}`,
        einzug: r.einzug,
        auszug: r.auszug,
        belegungId: r.belegung_id,
        bildVersion: r.bild_version ?? null,
      });
      map.set(r.zimmer_id, liste);
    }
    return map;
  }

  private async ladeWarteliste(client: PoolClient, zimmerIds: string[]): Promise<Map<string, ZimmerWartelisteEintrag[]>> {
    const map = new Map<string, ZimmerWartelisteEintrag[]>();
    if (zimmerIds.length === 0) return map;
    const { rows } = await client.query(
      `
      SELECT w.id, w.zimmer_id, w.klient_id, w.eingetragen_am, k.vorname, k.nachname, eb.name AS eingetragen_von_name
      FROM zimmer_warteliste w
      JOIN klient k ON k.id = w.klient_id
      LEFT JOIN benutzer eb ON eb.id = w.eingetragen_von
      WHERE w.zimmer_id = ANY($1)
      ORDER BY w.eingetragen_am ASC
      `,
      [zimmerIds]
    );
    for (const r of rows) {
      const liste = map.get(r.zimmer_id) ?? [];
      liste.push({
        id: r.id,
        klientId: r.klient_id,
        klientName: `${r.vorname} ${r.nachname}`,
        eingetragenAm: r.eingetragen_am,
        eingetragenVonName: r.eingetragen_von_name,
      });
      map.set(r.zimmer_id, liste);
    }
    return map;
  }

  private async findeEinzelnes(client: PoolClient, benutzerId: string, zimmerId: string): Promise<ZimmerListEintrag> {
    const liste = await this.ladeZimmerListe(client, benutzerId, zimmerId);
    if (liste.length === 0) throw new NotFoundException("Zimmer nicht gefunden.");
    return liste[0];
  }

  /**
   * Legt ein Zimmer mit allen Angaben in EINER Transaktion an (Konzept
   * "Neues Zimmer", 13.12.2026): Merkmale, Inventar, Zaehler und Miete
   * gehoeren dazu -- schlaegt ein Teil fehl, entsteht kein halbes Zimmer.
   */
  async anlegen(input: ZimmerAnlegenEingabe): Promise<ZimmerListEintrag> {
    const ctx = requireTenantContext();
    if (!(await this.rechte.hatRecht("zimmer", "bearbeiten"))) {
      throw new ForbiddenException("Nur Bereichs- oder Einrichtungsleitung dürfen Zimmer anlegen.");
    }
    const art = input.art ?? "zimmer";
    if (art === "wohnung" && !input.anschrift) {
      throw new BadRequestException("Bei einer Wohnung bitte die Wohnanschrift angeben.");
    }
    if (art !== "wohnung" && ((input.zaehler?.length ?? 0) > 0 || input.miete)) {
      throw new BadRequestException("Zähler und Miete gibt es nur bei Wohnungen.");
    }
    if (input.miete && !(await this.rechte.hatRecht("zimmer", "kosten-sehen"))) {
      throw new ForbiddenException("Die Miete erfassen darf nur, wer Kosten von Zimmern sehen darf.");
    }
    try {
      return await this.db.withTenant(async (client) => {
        await this.verlangeStandort(client, ctx.benutzerId, input.standortId);
        await verlangeVorlage(client, input.vorlageId);
        await this.verlangeFreieNummer(client, input.standortId, input.nummer);
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO zimmer (mandant_id, standort_id, nummer, etage, kapazitaet, anschrift, art)
           VALUES ($1, $2, $3, COALESCE($4, 'EG'), COALESCE($5, 1), $6, $7)
           RETURNING id`,
          [ctx.mandantId, input.standortId, input.nummer.trim(), input.etage ?? null, input.kapazitaet ?? null, input.anschrift ?? null, art]
        );
        const id = rows[0].id;
        await this.angabenAnlegen(client, ctx.mandantId, ctx.benutzerId, id, input);
        if (input.zaehler?.length) await legeZaehlerAn(client, ctx.mandantId, ctx.benutzerId, id, input.zaehler);
        if (input.miete) await legeMieteAn(client, ctx.mandantId, ctx.benutzerId, id, input.miete);
        await this.audit.protokollieren(client, {
          modul: "zimmer",
          aktion: "anlegen",
          objektTyp: "zimmer",
          objektId: id,
          nachher: { nummer: input.nummer.trim(), art, vorlageId: input.vorlageId ?? null },
        });
        return this.findeEinzelnes(client, ctx.benutzerId, id);
      });
    } catch (err) {
      if (isPgError(err) && err.code === UNIQUE_VIOLATION) {
        throw new ConflictException("Diese Zimmernummer gibt es in diesem Standort bereits.");
      }
      throw err;
    }
  }

  /**
   * Mehrere Zimmer mit fortlaufenden Nummern ("101 bis 108", "0.001 bis 0.012"). Nummern, die
   * es schon gibt -- aktiv ODER deaktiviert --, werden uebersprungen, nicht
   * ueberschrieben. Ein deaktiviertes Zimmer holt die Oberflaeche ueber
   * reaktivieren() zurueck, damit der Belegungsverlauf an einem Zimmer bleibt.
   */
  async serie(input: ZimmerSerieEingabe): Promise<ZimmerSerieErgebnisDto> {
    const ctx = requireTenantContext();
    if (!(await this.rechte.hatRecht("zimmer", "bearbeiten"))) {
      throw new ForbiddenException("Nur Bereichs- oder Einrichtungsleitung dürfen Zimmer anlegen.");
    }
    if (input.art === "wohnung") throw new BadRequestException("Wohnungen bitte einzeln anlegen, jede hat ihre eigene Anschrift.");
    return this.db.withTenant(async (client) => {
      await this.verlangeStandort(client, ctx.benutzerId, input.standortId);
      await verlangeVorlage(client, input.vorlageId);
      const angelegt: string[] = [];
      const uebersprungen: string[] = [];
      const serie = zimmerSerieNummern(input.von, input.bis);
      if ("fehler" in serie) throw new BadRequestException(serie.fehler);
      for (const nummer of serie.nummern) {
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO zimmer (mandant_id, standort_id, nummer, etage, kapazitaet, art)
           VALUES ($1, $2, $3, COALESCE($4, 'EG'), COALESCE($5, 1), $6)
           ON CONFLICT (standort_id, nummer_schluessel) WHERE NOT nummer_doppelt_bestand DO NOTHING
           RETURNING id`,
          [ctx.mandantId, input.standortId, nummer, input.etage ?? null, input.kapazitaet ?? null, input.art ?? "zimmer"]
        );
        if (rows.length === 0) {
          uebersprungen.push(nummer);
          continue;
        }
        await this.angabenAnlegen(client, ctx.mandantId, ctx.benutzerId, rows[0].id, input);
        angelegt.push(nummer);
      }
      if (angelegt.length > 0) {
        await this.audit.protokollieren(client, {
          modul: "zimmer",
          aktion: "anlegen",
          objektTyp: "standort",
          objektId: input.standortId,
          nachher: { serie: angelegt, uebersprungen, vorlageId: input.vorlageId ?? null },
        });
      }
      return { angelegt, uebersprungen };
    });
  }

  /**
   * Welche dieser Nummern gibt es im Standort schon? Liefert auch
   * DEAKTIVIERTE Zimmer -- genau die sind der Fall, der frueher mit "gibt es
   * bereits" scheiterte, ohne dass man das Zimmer irgendwo sah.
   */
  async nummernPruefen(standortId: string, nummern: string[]): Promise<ZimmerNummerTrefferDto[]> {
    const ctx = requireTenantContext();
    return this.db.withTenant(async (client) => {
      await this.verlangeStandort(client, ctx.benutzerId, standortId);
      const { rows } = await client.query<{ eingabe: string; id: string; nummer: string; aktiv: boolean }>(
        `SELECT e.eingabe, z.id, z.nummer, z.aktiv
         FROM unnest($2::text[]) AS e(eingabe)
         JOIN zimmer z ON z.standort_id = $1 AND z.nummer_schluessel = zimmer_nummer_schluessel(e.eingabe)
         ORDER BY z.aktiv, z.erstellt_am`,
        [standortId, nummern]
      );
      const gesehen = new Set<string>();
      return rows
        .filter((r) => (gesehen.has(r.eingabe) ? false : (gesehen.add(r.eingabe), true)))
        .map((r) => ({ nummer: r.eingabe, zimmerId: r.id, vorhandeneNummer: r.nummer, aktiv: r.aktiv }));
    });
  }

  async reaktivieren(id: string): Promise<ZimmerListEintrag> {
    const ctx = requireTenantContext();
    if (!(await this.rechte.hatRecht("zimmer", "bearbeiten"))) {
      throw new ForbiddenException("Nur Bereichs- oder Einrichtungsleitung dürfen Zimmer wieder aktivieren.");
    }
    return this.db.withTenant(async (client) => {
      if (!(await this.standortDesZimmersErlaubt(client, ctx.benutzerId, id))) throw new NotFoundException("Zimmer nicht gefunden.");
      const { rowCount } = await client.query("UPDATE zimmer SET aktiv = true WHERE id = $1 AND NOT aktiv", [id]);
      if (rowCount) {
        await this.audit.protokollieren(client, { modul: "zimmer", aktion: "bearbeiten", objektTyp: "zimmer", objektId: id, vorher: { aktiv: false }, nachher: { aktiv: true } });
      }
      return this.findeEinzelnes(client, ctx.benutzerId, id);
    });
  }

  /** Was Anlegen und Serie gemeinsam schreiben (ohne Zaehler/Miete -- die gibt es nur einzeln bei Wohnungen). */
  private async angabenAnlegen(
    client: PoolClient,
    mandantId: string,
    benutzerId: string,
    zimmerId: string,
    input: ZimmerAngabenEingabe & { inventar?: ZimmerInventarEingabe[] }
  ): Promise<void> {
    await schreibeAngaben(client, zimmerId, { ...input, art: undefined });
    if (input.merkmalIds?.length) await setzeMerkmale(client, mandantId, zimmerId, input.merkmalIds);
    if (input.inventar?.length) await legeInventarAn(client, mandantId, benutzerId, zimmerId, input.inventar);
  }

  private async verlangeStandort(client: PoolClient, benutzerId: string, standortId: string): Promise<void> {
    const erlaubteStandorte = await ermittleErlaubteStandortIds(client, benutzerId);
    if (erlaubteStandorte && !erlaubteStandorte.includes(standortId)) {
      throw new NotFoundException("Standort nicht gefunden.");
    }
  }

  /**
   * Vorab statt nur am Index: der Index kennt den Grund nicht. Ein
   * deaktiviertes Zimmer mit dieser Nummer bekommt eine eigene Meldung, die
   * sagt, wo es ist und was zu tun ist. Der Index bleibt die verbindliche
   * Pruefung (zwei gleichzeitige Anlagen).
   */
  private async verlangeFreieNummer(client: PoolClient, standortId: string, nummer: string, ausser?: string): Promise<void> {
    const { rows } = await client.query<{ nummer: string; aktiv: boolean }>(
      `SELECT nummer, aktiv FROM zimmer
       WHERE standort_id = $1 AND nummer_schluessel = zimmer_nummer_schluessel($2)
         AND NOT nummer_doppelt_bestand AND ($3::uuid IS NULL OR id <> $3)`,
      [standortId, nummer, ausser ?? null]
    );
    if (rows.length === 0) return;
    if (!rows[0].aktiv) {
      throw new ConflictException(`„${rows[0].nummer}“ gibt es hier schon, es ist deaktiviert. Aktivieren Sie es wieder, statt es neu anzulegen.`);
    }
    throw new ConflictException(`„${rows[0].nummer}“ gibt es in diesem Standort bereits.`);
  }

  /**
   * Standort-Einschraenkung hier von Hand statt ueber
   * klientStandortBedingung(): ein Zimmer haengt direkt an standort_id, es
   * braucht keinen Umweg ueber eine aktuelle Belegung wie bei klient.
   */
  private async standortDesZimmersErlaubt(
    client: import("pg").PoolClient,
    benutzerId: string,
    zimmerId: string
  ): Promise<string | null> {
    const erlaubteStandorte = await ermittleErlaubteStandortIds(client, benutzerId);
    const { rows } = await client.query<{ standort_id: string }>(
      "SELECT standort_id FROM zimmer WHERE id = $1",
      [zimmerId]
    );
    if (rows.length === 0) return null;
    if (erlaubteStandorte && !erlaubteStandorte.includes(rows[0].standort_id)) return null;
    return rows[0].standort_id;
  }

  /**
   * Jede Aenderung steht mit vorher/nachher im audit_log (wie beim Standort):
   * im Zimmer-Panel ist nachvollziehbar, wer Ausstattung oder Schluessel
   * geaendert hat.
   */
  async aktualisieren(id: string, input: ZimmerAktualisierenEingabe): Promise<ZimmerListEintrag> {
    const ctx = requireTenantContext();
    if (!(await this.rechte.hatRecht("zimmer", "bearbeiten"))) {
      throw new ForbiddenException("Nur Bereichs- oder Einrichtungsleitung dürfen Zimmer bearbeiten.");
    }
    try {
      return await this.db.withTenant(async (client) => {
        const standortId = await this.standortDesZimmersErlaubt(client, ctx.benutzerId, id);
        if (!standortId) throw new NotFoundException("Zimmer nicht gefunden.");
        const { rows: altRows } = await client.query("SELECT nummer, etage, anschrift, art FROM zimmer WHERE id = $1 FOR UPDATE", [id]);
        const alt = altRows[0];
        const art = input.art ?? alt.art;
        const anschrift = input.anschrift !== undefined ? input.anschrift : alt.anschrift;
        if (art === "wohnung" && !anschrift) throw new BadRequestException("Bei einer Wohnung bitte die Wohnanschrift angeben.");
        if (!zimmerNummerGleich(alt.nummer, input.nummer)) await this.verlangeFreieNummer(client, standortId, input.nummer, id);

        await client.query(
          `UPDATE zimmer SET nummer = $1, etage = COALESCE($2, etage),
             anschrift = CASE WHEN $4 THEN $5 ELSE anschrift END
           WHERE id = $3`,
          [input.nummer.trim(), input.etage ?? null, id, input.anschrift !== undefined, input.anschrift ?? null]
        );
        const vorher: Record<string, unknown> = {};
        const nachher: Record<string, unknown> = {};
        const grund: [string, unknown, unknown][] = [
          ["nummer", alt.nummer, input.nummer.trim()],
          ["etage", alt.etage, input.etage ?? alt.etage],
          ["anschrift", alt.anschrift, anschrift],
        ];
        for (const [k, a, n] of grund) if (a !== n) ((vorher[k] = a), (nachher[k] = n));
        const angaben = await schreibeAngaben(client, id, input);
        Object.assign(vorher, angaben.vorher);
        Object.assign(nachher, angaben.nachher);
        if (input.merkmalIds !== undefined) {
          const m = await setzeMerkmale(client, ctx.mandantId, id, input.merkmalIds);
          if (m.vorher.join() !== m.nachher.join()) ((vorher.merkmalIds = m.vorher), (nachher.merkmalIds = m.nachher));
        }
        if (Object.keys(nachher).length > 0) {
          await this.audit.protokollieren(client, { modul: "zimmer", aktion: "bearbeiten", objektTyp: "zimmer", objektId: id, vorher, nachher });
        }
        return this.findeEinzelnes(client, ctx.benutzerId, id);
      });
    } catch (err) {
      if (isPgError(err) && err.code === UNIQUE_VIOLATION) {
        throw new ConflictException("Diese Zimmernummer gibt es in diesem Standort bereits.");
      }
      throw err;
    }
  }

  /**
   * Stellt einen Antrag auf eine neue Kapazitaet -- wirkt NIE sofort,
   * anders als nummer/etage in aktualisieren(). Erst kapazitaetEntscheiden()
   * durch die jeweils andere Leitungsrolle setzt zimmer.kapazitaet.
   */
  async kapazitaetAendern(id: string, neueKapazitaet: number): Promise<ZimmerListEintrag> {
    const ctx = requireTenantContext();
    if (!(await this.rechte.hatRecht("zimmer", "bearbeiten"))) {
      throw new ForbiddenException("Nur Bereichs- oder Einrichtungsleitung dürfen die Kapazität ändern.");
    }
    return this.db.withTenant(async (client) => {
      if (!(await this.standortDesZimmersErlaubt(client, ctx.benutzerId, id))) {
        throw new NotFoundException("Zimmer nicht gefunden.");
      }
      const { rows: zRows } = await client.query<{ kapazitaet: number }>(
        "SELECT kapazitaet FROM zimmer WHERE id = $1",
        [id]
      );
      const alteKapazitaet = zRows[0].kapazitaet;
      if (neueKapazitaet === alteKapazitaet) {
        throw new BadRequestException("Die neue Kapazität entspricht der aktuellen -- keine Änderung nötig.");
      }

      if (neueKapazitaet < alteKapazitaet) {
        const anzahlBewohner = await this.zaehleAktuelleBewohner(client, id);
        if (anzahlBewohner > neueKapazitaet) {
          throw new ConflictException(
            `Dieses Zimmer hat aktuell ${anzahlBewohner} Bewohner:innen -- eine Reduzierung auf ${neueKapazitaet} ist erst nach ausreichend Auszügen möglich.`
          );
        }
      }

      try {
        await client.query(
          `INSERT INTO zimmer_kapazitaetsantrag (mandant_id, zimmer_id, alte_kapazitaet, neue_kapazitaet, beantragt_von)
           VALUES ($1, $2, $3, $4, $5)`,
          [ctx.mandantId, id, alteKapazitaet, neueKapazitaet, ctx.benutzerId]
        );
      } catch (err) {
        if (isPgError(err) && err.code === UNIQUE_VIOLATION) {
          throw new ConflictException("Für dieses Zimmer liegt bereits eine offene Kapazitätsänderung vor.");
        }
        throw err;
      }

      return this.findeEinzelnes(client, ctx.benutzerId, id);
    });
  }

  /**
   * Vier-Augen-Kern: die entscheidende Person braucht das eigene, frei
   * vergebbare Recht zimmer.kapazitaet-entscheiden (nicht nur
   * zimmer.bearbeiten) und darf nie die eigene Anfrage bestaetigen --
   * anders als beim Kassenbuch-Storno-Antrag (kassenbuchung.service.ts)
   * gibt es hier bewusst keine Selbstbewilligung. Welche konkrete(n)
   * Person(en)/Accounttypen das Recht bekommen, legt der Mandant ueber die
   * Account-Typ-Rechte selbst fest (frueher: feste "Gegenrolle").
   */
  async kapazitaetEntscheiden(
    antragId: string,
    entscheidung: "bestaetigt" | "abgelehnt",
    ablehnungGrund?: string
  ): Promise<ZimmerListEintrag> {
    const ctx = requireTenantContext();
    if (!(await this.rechte.hatRecht("zimmer", "kapazitaet-entscheiden"))) {
      throw new ForbiddenException("Keine Berechtigung, über eine Kapazitätsänderung zu entscheiden.");
    }
    if (entscheidung === "abgelehnt" && !ablehnungGrund) {
      throw new BadRequestException("Für eine Ablehnung ist ein Grund erforderlich.");
    }
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<{
        zimmer_id: string;
        neue_kapazitaet: number;
        beantragt_von: string;
      }>(
        `SELECT ka.zimmer_id, ka.neue_kapazitaet, ka.beantragt_von
         FROM zimmer_kapazitaetsantrag ka
         WHERE ka.id = $1 AND ka.status = 'beantragt'`,
        [antragId]
      );
      if (rows.length === 0) {
        throw new NotFoundException("Antrag nicht gefunden oder bereits entschieden.");
      }
      const { zimmer_id: zimmerId, neue_kapazitaet: neueKapazitaet, beantragt_von: antragstellerBenutzerId } = rows[0];

      if (ctx.benutzerId === antragstellerBenutzerId) {
        throw new ForbiddenException("Niemand darf die eigene Kapazitätsänderung bestätigen.");
      }

      // Unconditional statt nur fuer eine frueher feste "Einrichtungsleitung"
      // -- standortDesZimmersErlaubt() liefert fuer eine standortmaessig
      // unbeschraenkte Person ueber ermittleErlaubteStandortIds() ohnehin
      // "erlaubt".
      if (!(await this.standortDesZimmersErlaubt(client, ctx.benutzerId, zimmerId))) {
        throw new NotFoundException("Zimmer nicht gefunden.");
      }

      if (entscheidung === "bestaetigt") {
        // Erneute Pruefung: die Bewohnerzahl kann sich zwischen Antrag und
        // Bestaetigung veraendert haben (neuer Einzug in der Zwischenzeit).
        const anzahlBewohner = await this.zaehleAktuelleBewohner(client, zimmerId);
        if (anzahlBewohner > neueKapazitaet) {
          throw new ConflictException(
            "Die Bewohnerzahl ist inzwischen höher als die beantragte Kapazität -- diese Änderung kann so nicht bestätigt werden."
          );
        }
        await client.query("UPDATE zimmer SET kapazitaet = $1 WHERE id = $2", [neueKapazitaet, zimmerId]);
        const { rowCount } = await client.query(
          `UPDATE zimmer_kapazitaetsantrag SET status = 'bestaetigt', entschieden_von = $1, entschieden_am = now()
           WHERE id = $2 AND status = 'beantragt'`,
          [ctx.benutzerId, antragId]
        );
        if (rowCount === 0) throw new NotFoundException("Antrag nicht gefunden oder bereits entschieden.");
      } else {
        const { rowCount } = await client.query(
          `UPDATE zimmer_kapazitaetsantrag SET status = 'abgelehnt', ablehnung_grund = $1, entschieden_von = $2, entschieden_am = now()
           WHERE id = $3 AND status = 'beantragt'`,
          [ablehnungGrund, ctx.benutzerId, antragId]
        );
        if (rowCount === 0) throw new NotFoundException("Antrag nicht gefunden oder bereits entschieden.");
      }

      return this.findeEinzelnes(client, ctx.benutzerId, zimmerId);
    });
  }

  private async zaehleAktuelleBewohner(client: PoolClient, zimmerId: string): Promise<number> {
    const { rows } = await client.query<{ anzahl: string }>(
      "SELECT count(*) AS anzahl FROM belegung WHERE zimmer_id = $1 AND auszug IS NULL AND einzug <= CURRENT_DATE",
      [zimmerId]
    );
    return Number(rows[0].anzahl);
  }

  /**
   * Bewusst kein DELETE: belegung.zimmer_id verweist ohne ON DELETE CASCADE
   * auf zimmer (siehe migrations/0010), ein geloeschtes Zimmer risse damit
   * entweder die Belegungshistorie mit oder scheiterte an der
   * Fremdschluessel-Constraint -- beides falsch fuer Daten, die fuer
   * Amtsnachfragen erhalten bleiben muessen. "Entfernen" heisst hier
   * deshalb wie bei mandant/standort: aktiv = false, die Historie bleibt.
   */
  async deaktivieren(id: string) {
    const ctx = requireTenantContext();
    if (!(await this.rechte.hatRecht("zimmer", "bearbeiten"))) {
      throw new ForbiddenException("Nur Bereichs- oder Einrichtungsleitung dürfen Zimmer deaktivieren.");
    }
    return this.db.withTenant(async (client) => {
      const standortId = await this.standortDesZimmersErlaubt(client, ctx.benutzerId, id);
      if (!standortId) throw new NotFoundException("Zimmer nicht gefunden.");

      const { rows: offene } = await client.query(
        "SELECT 1 FROM belegung WHERE zimmer_id = $1 AND auszug IS NULL",
        [id]
      );
      if (offene.length > 0) {
        throw new ConflictException(
          "Dieses Zimmer ist aktuell belegt und kann nicht deaktiviert werden. Erst den Auszug eintragen."
        );
      }

      const { rows } = await client.query(
        "UPDATE zimmer SET aktiv = false WHERE id = $1 RETURNING id, nummer, standort_id",
        [id]
      );
      return rows[0];
    });
  }

  async belegungsverlauf(zimmerId: string): Promise<BelegungsverlaufEintrag[]> {
    const ctx = requireTenantContext();
    const vollerName = await this.rechte.hatRecht("zimmer", "voller-verlauf");

    return this.db.withTenant(async (client) => {
      const erlaubteStandorte = await ermittleErlaubteStandortIds(client, ctx.benutzerId);
      const bedingungen = ["b.zimmer_id = $1"];
      const params: unknown[] = [zimmerId];
      if (erlaubteStandorte) {
        params.push(erlaubteStandorte);
        bedingungen.push(`z.standort_id = ANY($${params.length})`);
      }

      const { rows } = await client.query(
        `
        SELECT b.id, b.klient_id, b.einzug, b.auszug, k.vorname, k.nachname
        FROM belegung b
        JOIN klient k ON k.id = b.klient_id
        JOIN zimmer z ON z.id = b.zimmer_id
        WHERE ${bedingungen.join(" AND ")}
        ORDER BY b.einzug DESC
        `,
        params
      );

      const heute = new Date().toISOString().slice(0, 10);
      return rows.map((r) => {
        // "istAktuell" bedeutet "wohnt gerade hier" -- nicht nur "kein
        // Auszug gesetzt". Ein schon eingetragener, aber erst kuenftig
        // faelliger Auszug darf die Person nicht sofort aus der aktuellen
        // Belegung werfen (siehe auch zimmer.service.ts: ladeBewohner()
        // und klient.service.ts: holeDetail(), gleiche Korrektur).
        const istAktuell = r.einzug <= heute && (r.auszug === null || r.auszug > heute);
        // Noch gar nicht begonnen -- fuer die "Geplant"-Kennzeichnung in der
        // Oberflaeche (vorausschauende Planung).
        const geplant = r.einzug > heute;
        // Namensanzeige bewusst UNVERAENDERT an istAktuell gekoppelt (nicht
        // zusaetzlich an geplant): "operativ vor der Tuer stehen" trifft auf
        // einen erst kuenftig geplanten Einzug nicht zu -- der aktuelle
        // Bewohner wird deshalb immer mit vollem Namen angezeigt,
        // unabhaengig vom zimmer.voller-verlauf-Recht.
        const zeigeVollenNamen = istAktuell || vollerName;
        return {
          id: r.id,
          klientId: zeigeVollenNamen ? r.klient_id : null,
          name: zeigeVollenNamen ? `${r.vorname} ${r.nachname}` : initialen(r.vorname, r.nachname),
          einzug: r.einzug,
          auszug: r.auszug,
          istAktuell,
          geplant,
        };
      });
    });
  }

  /**
   * Warteliste je Zimmer (siehe migrations/0038_zimmer_warteliste.sql):
   * fuer vorausschauendes Planen, wenn ein Zimmer voll ist, aber ein
   * konkreter Klient dort einziehen soll, sobald ein Platz frei wird --
   * oder ein bestehender Bewohner in ein anderes Zimmer wechseln moechte.
   * Offen fuer alle Rollen -- operatives Tagesgeschaeft wie einziehen()/
   * ausziehen() in belegung.service.ts, kein Zimmer-Stammdaten-Fall.
   */
  async wartelisteHinzufuegen(zimmerId: string, klientId: string): Promise<ZimmerListEintrag> {
    const { mandantId, benutzerId } = requireTenantContext();
    try {
      return await this.db.withTenant(async (client) => {
        if (!(await this.standortDesZimmersErlaubt(client, benutzerId, zimmerId))) {
          throw new NotFoundException("Zimmer nicht gefunden.");
        }
        if (await klientIstArchiviert(client, klientId)) {
          throw new BadRequestException("Dieser Klient ist archiviert und kann nicht mehr bearbeitet werden.");
        }

        await client.query(
          `INSERT INTO zimmer_warteliste (mandant_id, zimmer_id, klient_id, eingetragen_von)
           VALUES ($1, $2, $3, $4)`,
          [mandantId, zimmerId, klientId, benutzerId]
        );
        return this.findeEinzelnes(client, benutzerId, zimmerId);
      });
    } catch (err) {
      if (isPgError(err) && err.code === UNIQUE_VIOLATION) {
        throw new ConflictException("Dieser Klient steht bereits auf der Warteliste dieses Zimmers.");
      }
      throw err;
    }
  }

  async wartelisteEntfernen(zimmerId: string, eintragId: string): Promise<ZimmerListEintrag> {
    const { benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      if (!(await this.standortDesZimmersErlaubt(client, benutzerId, zimmerId))) {
        throw new NotFoundException("Zimmer nicht gefunden.");
      }
      await client.query("DELETE FROM zimmer_warteliste WHERE id = $1 AND zimmer_id = $2", [eintragId, zimmerId]);
      return this.findeEinzelnes(client, benutzerId, zimmerId);
    });
  }
}

/**
 * Die Vorlage steht nur im Audit-Log (kein FK, siehe migrations/0112) --
 * deshalb hier pruefen, dass sie im eigenen Traeger existiert, sonst stuende
 * eine beliebige oder fremde id im Protokoll.
 */
async function verlangeVorlage(client: PoolClient, vorlageId: string | null | undefined): Promise<void> {
  if (!vorlageId) return;
  const { rowCount } = await client.query("SELECT 1 FROM zimmer_vorlage WHERE id = $1", [vorlageId]);
  if (!rowCount) throw new BadRequestException("Diese Vorlage gibt es nicht (mehr).");
}
