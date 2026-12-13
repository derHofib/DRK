import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { PoolClient } from "pg";
import { DatabaseService } from "../database/database.service";
import { TenantContext, requireTenantContext } from "../common/tenant-context";
import {
  ermittleErlaubteStandortIds,
  klientIstArchiviert,
  klientIstErlaubt,
  klientZugriffSql,
  standortIstErlaubt,
} from "../common/standort-restriction";
import { KlientNamen } from "../common/klient-namen";
import { RechteService } from "../rechte/rechte.service";
import { heuteBerlin } from "../common/heute";
import {
  type AufgabeAusloeserArt,
  type AufgabenImHausDto,
  type AufgabeVerlaufArt,
  type AufgabeVerlaufDto,
  aufgabeAusloeserArt,
  fuellePlatzhalter,
} from "@zimmerakte/shared";

export type AufgabePrioritaet = "niedrig" | "normal" | "hoch";
import type { AufgabeBezug, AufgabeWiederholung } from "@zimmerakte/shared";
export type { AufgabeBezug, AufgabeWiederholung };

const WIEDERHOLUNG_INTERVALL: Record<AufgabeWiederholung, string> = {
  taeglich: "1 day",
  woechentlich: "1 week",
  monatlich: "1 month",
  jaehrlich: "1 year",
};

/**
 * Der Standort einer Aufgabe, egal an welcher Ebene sie haengt. Steht an
 * EINER Stelle, weil Liste, Rechtepruefung und Zaehler dieselbe Ableitung
 * brauchen -- erwartet die Aliase a (aufgabe), r (standort_raum), z (zimmer),
 * kb (Wohnort der Klient:in, siehe ORT_JOINS_SQL).
 */
export const ORT_STANDORT_SQL = "COALESCE(a.standort_id, r.standort_id, z.standort_id, kb.standort_id)";
/**
 * Bei einer Aufgabe zur Klient:in ist der Ort das Haus, in dem sie wohnt --
 * sonst das, in dem sie zuletzt gewohnt hat (Nachbetreuung, Auszug). Nur
 * fuer Anzeige, Filter und Zaehlung je Haus; wer die Aufgabe SEHEN darf,
 * entscheidet die Akte (sichtbarkeitSql).
 */
export const ORT_JOINS_SQL = `LEFT JOIN zimmer z ON z.id = a.zimmer_id
      LEFT JOIN standort_raum r ON r.id = a.raum_id
      LEFT JOIN LATERAL (
        SELECT kbz.standort_id FROM belegung kbb JOIN zimmer kbz ON kbz.id = kbb.zimmer_id
        WHERE kbb.klient_id = a.klient_id
        ORDER BY (kbb.auszug IS NULL AND kbb.einzug <= CURRENT_DATE) DESC, kbb.einzug DESC
        LIMIT 1
      ) kb ON a.klient_id IS NOT NULL`;

/**
 * Liegt im Topf (0101): offen, mit Ort oder Klient:in, und niemand hat sie.
 * Gilt auch fuer eine gewoehnliche Aufgabe, deren letzte Person sich
 * herausgenommen hat -- die waere sonst bei niemandem. Was das Nachfassen
 * einer Regel an die Leitung gibt (0098), nimmt eine Topf-Aufgabe nicht aus
 * dem Topf: die Leitung soll sie sehen, uebernehmen soll trotzdem das Team.
 */
export const IM_TOPF_SQL = `(a.erledigt_am IS NULL
  AND (a.zimmer_id IS NOT NULL OR a.raum_id IS NOT NULL OR a.standort_id IS NOT NULL OR a.klient_id IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM aufgabe_zustaendig azp WHERE azp.aufgabe_id = a.id AND NOT (a.topf AND azp.herkunft IS NOT DISTINCT FROM 'nachfassen')))`;

/** Wer eine Topf-Aufgabe uebernommen hat: nur Zuweisungen von Menschen zaehlen (0101). */
const TOPF_PERSON_SQL = "SELECT az.benutzer_id, b.name FROM aufgabe_zustaendig az JOIN benutzer b ON b.id = az.benutzer_id WHERE az.aufgabe_id = $1 AND az.herkunft IS NULL";

/** Ob eine Person (Parameter) fuer die Aufgabe a zustaendig ist. */
function zustaendigSql(benutzerParam: string): string {
  return `EXISTS (SELECT 1 FROM aufgabe_zustaendig azi WHERE azi.aufgabe_id = a.id AND azi.benutzer_id = ${benutzerParam})`;
}

/**
 * Standort-Schranke (Ebene 2) mit einer Ausnahme: wofuer ich zustaendig
 * bin oder was ich selbst angelegt habe, sehe ich immer. Sonst verschwaende
 * eine Aufgabe, die die Leitung mir fuer eine andere Einrichtung zuweist,
 * aus "Meine Aufgaben", waehrend die Zahl am Menuepunkt sie mitzaehlt.
 * Wer zustaendig ist, muss Titel und Ort sehen, um die Aufgabe erledigen
 * zu koennen.
 *
 * Aufgaben zu einer Klient:in folgen der Akte, nicht dem Haus: wer die
 * Akte sehen darf (auch als Bezugsbetreuung oder in der Nachbetreuung),
 * sieht ihre Aufgaben -- dieselbe Regel wie klientIstErlaubt().
 */
function sichtbarkeitSql(erlaubteParam: string, benutzerParam: string): string {
  return `((a.klient_id IS NULL AND (${ORT_STANDORT_SQL} IS NULL OR ${ORT_STANDORT_SQL} = ANY(${erlaubteParam})))
           OR (a.klient_id IS NOT NULL AND ${klientZugriffSql("a.klient_id", erlaubteParam, benutzerParam)})
           OR a.erstellt_von = ${benutzerParam} OR ${zustaendigSql(benutzerParam)})`;
}

export interface AufgabePerson {
  id: string;
  name: string;
}

export interface AufgabeSchritt {
  id: string;
  text: string;
  erledigtAm: string | null;
  erledigtVonName: string | null;
}

/** Mehr Schritte braucht keine Aufgabe; dieselbe Grenze steht als CHECK in 0097. */
export const MAX_SCHRITTE = 20;

export interface AufgabeEintrag {
  id: string;
  titel: string;
  beschreibung: string | null;
  prioritaet: AufgabePrioritaet;
  faelligAm: string | null;
  /** "HH:MM" oder null; nur zusammen mit faelligAm. */
  faelligUm: string | null;
  wiederholung: AufgabeWiederholung | null;
  wiederholungIntervall: number;
  bezug: AufgabeBezug;
  zimmerId: string | null;
  zimmerNummer: string | null;
  raumId: string | null;
  raumName: string | null;
  /** Standort der Aufgabe, bei Raum/Zimmer/Klient:in abgeleitet. */
  standortId: string | null;
  standortName: string | null;
  klientId: string | null;
  /** Beim Lesen gebildet: voller Name oder Initialen (Regel 6). */
  klientName: string | null;
  /** Alle Zuständigen; leer = niemand, das Team kann übernehmen. */
  zustaendige: AufgabePerson[];
  /** null bei Aufgaben aus einer Regel (0097): die hat niemand angelegt. */
  erstelltVon: string | null;
  erstelltVonName: string | null;
  regelId: string | null;
  regelName: string | null;
  regelArt: AufgabeAusloeserArt | null;
  /** Gesetzt, wenn die Aufgabe von selbst entfallen ist (Fall gibt es nicht mehr). */
  entfallenAm: string | null;
  /** Nachfassen (0098): wann die Leitung dazugeholt wurde. */
  nachgefasstAm: string | null;
  /** Aufgabe aus dem Topf (0101): genau eine Person, jede Runde wieder frei. */
  topf: boolean;
  /** Bei einer Topf-Aufgabe: seit wann die Person sie hat. */
  uebernommenAm: string | null;
  schritte: AufgabeSchritt[];
  erledigtAm: string | null;
  erledigtVonName: string | null;
  erstelltAm: string;
  /**
   * Ob die anfragende Person erledigen/loeschen darf -- serverseitig
   * berechnet, damit die Oberflaeche dieselbe Regel wie darfSchreiben()
   * anwendet. Vorher hat der Client nur "selbst angelegt oder zugewiesen"
   * nachgebaut; Leitungen mit Koordinationsrecht sahen deshalb bei fremden
   * Zimmer-Aufgaben keinen Erledigen-Knopf (Rueckmeldung 4aa5dcb2), obwohl
   * der Server es erlaubt haette.
   */
  darfBearbeiten: boolean;
}

export interface AufgabenAnzahl {
  jeZimmer: Record<string, number>;
  ueberfaelligJeZimmer: Record<string, number>;
  /** Offene Aufgaben, fuer die ich zustaendig bin (allein oder gemeinsam). */
  eigene: number;
  /** Davon nach Faelligkeit (Berliner Tag); "dieseWoche" ohne heute, bis Sonntag. */
  eigeneUeberfaellig: number;
  eigeneHeute: number;
  eigeneDieseWoche: number;
  /** Was gerade im Topf liegt und ich sehen darf (Reiter "Topf", Kachel). */
  imTopf: number;
}

/** Reiter der Seite "Aufgaben" (Konzept 05.12.2026). */
export type AufgabenAnsicht = "meine" | "topf" | "team" | "erledigt";

interface AufgabeFilter {
  id?: string;
  zimmerId?: string;
  /** Alle Aufgaben einer Einrichtung, auf jeder Ebene (Einrichtung, Raum, Zimmer, Klient:in). */
  standortId?: string;
  klientId?: string;
  /** Aufgaben, fuer die diese Person (mit) zustaendig ist. */
  zustaendig?: string;
  ansicht?: AufgabenAnsicht;
  offen?: boolean;
  faelligBis?: string;
  erledigtSeit?: string;
  prioritaet?: AufgabePrioritaet;
  sortierung?: "faelligkeit" | "prioritaet";
}

interface AufgabeRoh {
  topf: boolean;
  erstelltVon: string | null;
  zustaendige: string[];
  zimmerId: string | null;
  erledigtAm: string | null;
  wiederholung: AufgabeWiederholung | null;
}

/** Mehr braucht keine gemeinsame Aufgabe; schuetzt vor versehentlich "alle". */
export const MAX_ZUSTAENDIGE = 20;

@Injectable()
export class AufgabeService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService
  ) {}

  darfKoordinieren(): Promise<boolean> {
    return this.rechte.hatRecht("aufgaben", "koordinieren");
  }

  /**
   * Anlegen, Aendern, Uebernehmen, Abhaken: alles, was eine Aufgabe veraendert,
   * braucht aufgaben.bearbeiten. Koordinieren schliesst es ein -- wer fremde
   * Aufgaben verteilen darf, darf erst recht die eigenen abhaken. Was wessen
   * Aufgabe ist, pruefen die Methoden danach wie bisher.
   */
  private async darfBearbeiten(): Promise<void> {
    if (await this.rechte.hatRecht("aufgaben", "bearbeiten")) return;
    if (await this.rechte.hatRecht("aufgaben", "koordinieren")) return;
    throw new ForbiddenException("Aufgaben ändern darf nur, wer Aufgaben bearbeiten darf.");
  }

  async findeAlle(filter: AufgabeFilter): Promise<AufgabeEintrag[]> {
    const ctx = requireTenantContext();
    // Vor withTenant: hatRecht() oeffnet eine eigene Verbindung.
    const darfKoordinieren = await this.rechte.hatRecht("aufgaben", "koordinieren");
    return this.db.withTenant((client) => this.ladeListe(client, ctx, filter, darfKoordinieren));
  }

  /**
   * Kachel "Aufgaben im Haus" (Konzept, Stufe 3): je Einrichtung, wie viele
   * Aufgaben mit Bezug offen und ueberfaellig sind, nach Person und "ohne
   * Zuweisung". So sieht die Leitung, wo etwas liegen bleibt. Nur mit dem
   * Koordinationsrecht -- dieselbe Grenze wie der Reiter "Im Team" mit den
   * Aufgaben der anderen. Persoenliche Aufgaben zaehlen nie (Bezug Pflicht),
   * und die Standort-Sicht gilt wie in der Liste.
   */
  async imHaus(): Promise<AufgabenImHausDto> {
    const ctx = requireTenantContext();
    if (!(await this.rechte.hatRecht("aufgaben", "koordinieren"))) {
      throw new ForbiddenException("Die Übersicht der Aufgaben im Haus ist für Leitungen mit dem Recht „Aufgaben koordinieren“.");
    }
    return this.db.withTenant(async (client) => {
      const erlaubteStandorte = await ermittleErlaubteStandortIds(client, ctx.benutzerId);
      const params: unknown[] = [heuteBerlin()];
      const bedingungen = [
        "a.erledigt_am IS NULL",
        "(a.zimmer_id IS NOT NULL OR a.raum_id IS NOT NULL OR a.standort_id IS NOT NULL OR a.klient_id IS NOT NULL)",
        `${ORT_STANDORT_SQL} IS NOT NULL`,
      ];
      if (erlaubteStandorte) {
        params.push(erlaubteStandorte, ctx.benutzerId);
        bedingungen.push(sichtbarkeitSql(`$${params.length - 1}`, `$${params.length}::uuid`));
      }
      // Eine gemeinsame Aufgabe zaehlt bei jeder zustaendigen Person, je
      // Einrichtung aber nur einmal (je_haus).
      const { rows } = await client.query<{
        standort_id: string;
        standort_name: string;
        benutzer_id: string | null;
        name: string | null;
        offen: number;
        ueberfaellig: number;
        haus_offen: number;
        haus_ueberfaellig: number;
      }>(
        `WITH offen AS (
           SELECT a.id, a.faellig_am, ${ORT_STANDORT_SQL} AS standort_id
           FROM aufgabe a
           ${ORT_JOINS_SQL}
           WHERE ${bedingungen.join(" AND ")}
         ), je_person AS (
           SELECT o.standort_id, az.benutzer_id, count(*)::int AS offen,
                  count(*) FILTER (WHERE o.faellig_am < $1::date)::int AS ueberfaellig
           FROM offen o LEFT JOIN aufgabe_zustaendig az ON az.aufgabe_id = o.id
           GROUP BY o.standort_id, az.benutzer_id
         ), je_haus AS (
           SELECT o.standort_id, count(*)::int AS offen, count(*) FILTER (WHERE o.faellig_am < $1::date)::int AS ueberfaellig
           FROM offen o GROUP BY o.standort_id
         )
         SELECT h.standort_id, s.name AS standort_name, p.benutzer_id, b.name, p.offen, p.ueberfaellig,
                h.offen AS haus_offen, h.ueberfaellig AS haus_ueberfaellig
         FROM je_haus h
         JOIN standort s ON s.id = h.standort_id
         JOIN je_person p ON p.standort_id = h.standort_id
         LEFT JOIN benutzer b ON b.id = p.benutzer_id
         ORDER BY s.name, p.ueberfaellig DESC, p.offen DESC, b.name NULLS LAST`,
        params
      );
      const standorte: AufgabenImHausDto["standorte"] = [];
      for (const r of rows) {
        let haus = standorte.find((x) => x.standortId === r.standort_id);
        if (!haus) {
          haus = { standortId: r.standort_id, standortName: r.standort_name, offen: r.haus_offen, ueberfaellig: r.haus_ueberfaellig, personen: [] };
          standorte.push(haus);
        }
        haus.personen.push({ benutzerId: r.benutzer_id, name: r.name ?? "Im Topf", offen: r.offen, ueberfaellig: r.ueberfaellig });
      }
      return { standorte };
    });
  }

  async zaehleOffene(): Promise<AufgabenAnzahl> {
    const ctx = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const erlaubteStandorte = await ermittleErlaubteStandortIds(client, ctx.benutzerId);
      const bedingungen = ["a.erledigt_am IS NULL", "a.zimmer_id IS NOT NULL"];
      const params: unknown[] = [];
      if (erlaubteStandorte) {
        params.push(erlaubteStandorte);
        bedingungen.push(`z.standort_id = ANY($${params.length})`);
      }
      // "Heute" in Berliner Zeit, nicht CURRENT_DATE der Datenbank: sonst
      // kippt eine heute faellige Aufgabe zwischen 0 und 1/2 Uhr falsch
      // (siehe common/heute.ts).
      params.push(heuteBerlin());
      const heuteParam = `$${params.length}`;
      const { rows: jeZimmerRows } = await client.query<{ zimmer_id: string; anzahl: number; ueberfaellig: number }>(
        `SELECT a.zimmer_id, count(*)::int AS anzahl,
                count(*) FILTER (WHERE a.faellig_am < ${heuteParam}::date)::int AS ueberfaellig
         FROM aufgabe a JOIN zimmer z ON z.id = a.zimmer_id
         WHERE ${bedingungen.join(" AND ")}
         GROUP BY a.zimmer_id`,
        params
      );
      const jeZimmer: Record<string, number> = {};
      const ueberfaelligJeZimmer: Record<string, number> = {};
      for (const r of jeZimmerRows) {
        jeZimmer[r.zimmer_id] = r.anzahl;
        if (r.ueberfaellig > 0) ueberfaelligJeZimmer[r.zimmer_id] = r.ueberfaellig;
      }

      // "Eigene" richtet sich nach Zustaendigkeit, nicht nach Standort --
      // eine Aufgabe soll auch dann in der Zahl am Menuepunkt auftauchen,
      // wenn sich die Standort-Zuordnung der Person spaeter aendert. Die
      // Liste "Meine" zeigt sie aus demselben Grund (sichtbarkeitSql).
      // Ohne Zustaendige zaehlt sie bei niemandem: die steht unter "Im Team".
      const { rows: eigeneRows } = await client.query<{ anzahl: number; ueberfaellig: number; heute: number; woche: number }>(
        `SELECT count(*)::int AS anzahl,
                count(*) FILTER (WHERE a.faellig_am < $2::date)::int AS ueberfaellig,
                count(*) FILTER (WHERE a.faellig_am = $2::date)::int AS heute,
                count(*) FILTER (WHERE a.faellig_am > $2::date
                                   AND a.faellig_am <= date_trunc('week', $2::date)::date + 6)::int AS woche
         FROM aufgabe a
         JOIN aufgabe_zustaendig az ON az.aufgabe_id = a.id AND az.benutzer_id = $1
         WHERE a.erledigt_am IS NULL`,
        [ctx.benutzerId, heuteBerlin()]
      );
      // Topf: dieselbe Sicht wie die Liste (Standort-Sicht, Akte), damit
      // Zahl und Reiter nie auseinanderlaufen.
      const topfParams: unknown[] = [];
      const topfBedingungen = [IM_TOPF_SQL];
      if (erlaubteStandorte) {
        topfParams.push(erlaubteStandorte, ctx.benutzerId);
        topfBedingungen.push(sichtbarkeitSql("$1", "$2::uuid"));
      }
      const { rows: topfRows } = await client.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM aufgabe a ${ORT_JOINS_SQL} WHERE ${topfBedingungen.join(" AND ")}`,
        topfParams
      );
      const e = eigeneRows[0];
      return {
        imTopf: topfRows[0].n,
        jeZimmer,
        ueberfaelligJeZimmer,
        eigene: e.anzahl,
        eigeneUeberfaellig: e.ueberfaellig,
        eigeneHeute: e.heute,
        eigeneDieseWoche: e.woche,
      };
    });
  }

  async anlegen(input: {
    titel: string;
    beschreibung?: string;
    prioritaet?: AufgabePrioritaet;
    faelligAm?: string;
    faelligUm?: string;
    wiederholung?: AufgabeWiederholung;
    wiederholungIntervall?: number;
    zimmerId?: string;
    standortId?: string;
    raumId?: string;
    klientId?: string;
    zustaendigIds?: string[];
    schritte?: string[];
  }): Promise<AufgabeEintrag> {
    await this.darfBearbeiten();
    const ctx = requireTenantContext();
    pruefeTerminAngaben(input.faelligAm ?? null, input.faelligUm ?? null, input.wiederholung ?? null);
    if ([input.zimmerId, input.standortId, input.raumId, input.klientId].filter(Boolean).length > 1) {
      throw new BadRequestException("Eine Aufgabe hängt an genau einer Stelle: Einrichtung, Raum, Zimmer oder Klient:in.");
    }
    const zustaendige = [...new Set(input.zustaendigIds ?? [])];
    // Eine persoenliche Aufgabe ohne Zustaendige gehoerte sonst niemandem:
    // sie stuende in keiner Zahl am Menuepunkt und in keinem "Im Team"
    // (dort nur Aufgaben mit Ort). Wer sie anlegt, ist also zustaendig.
    const ohneBezug = !input.zimmerId && !input.standortId && !input.raumId && !input.klientId;
    if (ohneBezug && zustaendige.length === 0) zustaendige.push(ctx.benutzerId);
    // Mit Ort und ohne Person heisst "In den Topf" (0101): das war schon
    // vorher die Bedeutung von "Niemand, offen fuers Team".
    const topf = !ohneBezug && zustaendige.length === 0;
    const darfKoordinieren = await this.rechte.hatRecht("aufgaben", "koordinieren");
    return this.db.withTenant(async (client) => {
      if (input.zimmerId) {
        await this.pruefeZimmerErlaubt(client, ctx, input.zimmerId);
      }
      if (input.standortId && !(await standortIstErlaubt(client, ctx.benutzerId, input.standortId))) {
        throw new NotFoundException("Einrichtung nicht gefunden.");
      }
      if (input.raumId) {
        await this.pruefeRaumErlaubt(client, ctx, input.raumId);
      }
      if (input.klientId) {
        await this.pruefeKlientErlaubt(client, ctx, input.klientId);
      }
      await this.pruefeBenutzerErlaubt(client, zustaendige);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO aufgabe (mandant_id, titel, beschreibung, prioritaet, faellig_am, zimmer_id, erstellt_von,
                              standort_id, raum_id, klient_id, faellig_um, wiederholung, wiederholung_intervall, wiederholung_anker, topf)
         VALUES ($1, $2, $3, COALESCE($4::aufgabe_prioritaet, 'normal'), $5, $6, $7,
                 $8, $9, $10, $11, $12::aufgabe_wiederholung, $13, CASE WHEN $12::text IS NULL THEN NULL ELSE $5::date END, $14)
         RETURNING id`,
        [
          ctx.mandantId,
          input.titel,
          input.beschreibung ?? null,
          input.prioritaet ?? null,
          input.faelligAm ?? null,
          input.zimmerId ?? null,
          ctx.benutzerId,
          input.standortId ?? null,
          input.raumId ?? null,
          input.klientId ?? null,
          input.faelligUm ?? null,
          input.wiederholung ?? null,
          input.wiederholungIntervall ?? 1,
          topf,
        ]
      );
      await this.zustaendigeSetzen(client, ctx, rows[0].id, zustaendige);
      const schritte = (input.schritte ?? []).map((t) => t.trim()).filter(Boolean);
      if (schritte.length > 0) {
        await client.query(
          `INSERT INTO aufgabe_schritt (mandant_id, aufgabe_id, position, text)
           SELECT $1, $2, nr, text FROM unnest($3::text[]) WITH ORDINALITY AS s(text, nr)`,
          [ctx.mandantId, rows[0].id, schritte]
        );
      }
      return this.findeEinzelne(client, ctx, rows[0].id, darfKoordinieren);
    });
  }

  /**
   * Zustaendigkeit ist die eine Ausnahme von "nur Ersteller:in/Zustaendige/
   * Leitung darf schreiben": jede Person, die die Aufgabe ueberhaupt sehen
   * darf, kann SICH SELBST hinzufuegen oder wieder herausnehmen ("ich
   * uebernehme das" / "ich schaffe es doch nicht") -- eine offene Aufgabe
   * ohne Zustaendige soll sich jede Person aus dem Team greifen koennen,
   * ohne dass Ersteller:in oder Leitung erst eingreifen muessen. Jede andere
   * Aenderung (andere hinzufuegen oder entfernen, Titel, Beschreibung,
   * Faelligkeit, Prioritaet) bleibt auf die drei Rollen unten beschraenkt.
   */
  async aktualisieren(
    id: string,
    input: {
      titel?: string;
      beschreibung?: string | null;
      faelligAm?: string | null;
      faelligUm?: string | null;
      wiederholung?: AufgabeWiederholung | null;
      wiederholungIntervall?: number;
      prioritaet?: AufgabePrioritaet;
      zustaendigIds?: string[];
      /** false: aus dem Topf nehmen (dann "Bestimmte Personen"); true: in den Topf legen. */
      topf?: boolean;
    }
  ): Promise<AufgabeEintrag | null> {
    await this.darfBearbeiten();
    const ctx = requireTenantContext();
    const darfKoordinieren = await this.rechte.hatRecht("aufgaben", "koordinieren");
    return this.db.withTenant(async (client) => {
      const roh = await this.ladeRohMitStandortpruefung(client, ctx, id);
      const neueZustaendige = input.zustaendigIds ? [...new Set(input.zustaendigIds)] : null;

      const nurEigeneZustaendigkeitGeaendert =
        Object.keys(input).length === 1 &&
        neueZustaendige !== null &&
        // Topf: Uebernehmen und Zurueckgeben laufen ueber eigene Wege mit
        // Verlauf; hier nur, damit alte Oberflaechen weiter funktionieren.
        symmetrischeDifferenz(roh.zustaendige, neueZustaendige).every((b) => b === ctx.benutzerId);

      if (!darfSchreiben(ctx, roh, darfKoordinieren) && !nurEigeneZustaendigkeitGeaendert) {
        throw new ForbiddenException(
          "Nur Ersteller:in, zuständige Personen oder Leitung dürfen diese Aufgabe bearbeiten."
        );
      }

      if (neueZustaendige) {
        await this.pruefeBenutzerErlaubt(client, neueZustaendige);
      }

      const felder: string[] = [];
      const werte: unknown[] = [];
      const setze = (spalte: string, wert: unknown) => {
        werte.push(wert);
        felder.push(`${spalte} = $${werte.length}`);
      };
      if (input.titel !== undefined) setze("titel", input.titel);
      if ("beschreibung" in input) setze("beschreibung", input.beschreibung);
      if ("faelligAm" in input) setze("faellig_am", input.faelligAm);
      if ("faelligUm" in input) setze("faellig_um", input.faelligUm);
      if ("wiederholung" in input) setze("wiederholung", input.wiederholung);
      if (input.wiederholungIntervall !== undefined) setze("wiederholung_intervall", input.wiederholungIntervall);
      if (input.prioritaet !== undefined) setze("prioritaet", input.prioritaet);
      if (input.topf === true && !(await hatBezug(client, id))) {
        throw new BadRequestException("In den Topf kommen nur Aufgaben mit Einrichtung, Raum, Zimmer oder Klient:in.");
      }
      // Neuer Tag oder neue Regel: ab jetzt wird von diesem Tag aus
      // gerechnet. Ohne Wiederholung kein Anker (CHECK in 0089).
      if ("faelligAm" in input || "wiederholung" in input) {
        const platz = (wert: unknown) => {
          werte.push(wert);
          return `$${werte.length}`;
        };
        const regel = "wiederholung" in input ? `${platz(input.wiederholung)}::text` : "wiederholung::text";
        const tag = "faelligAm" in input ? `${platz(input.faelligAm)}::date` : "faellig_am";
        felder.push(`wiederholung_anker = CASE WHEN ${regel} IS NULL THEN NULL ELSE ${tag} END`);
      }
      // Uhrzeit faellt weg, wenn der Tag entfernt wird -- sonst scheitert
      // das Entfernen des Tages am CHECK, obwohl die Person nur "ohne
      // Termin" wollte.
      if ("faelligAm" in input && input.faelligAm === null && !("faelligUm" in input)) {
        felder.push("faellig_um = NULL");
      }

      if (felder.length > 0) {
        werte.push(id);
        try {
          await client.query(`UPDATE aufgabe SET ${felder.join(", ")} WHERE id = $${werte.length}`, werte);
        } catch (err) {
          // Die CHECKs aus 0089 (Uhrzeit/Wiederholung brauchen einen Tag)
          // sind die Wahrheit; hier nur die Meldung lesbar machen statt 500.
          if ((err as { code?: string }).code === "23514") {
            throw new BadRequestException("Uhrzeit und Wiederholung brauchen ein Fälligkeitsdatum.");
          }
          throw err;
        }
      }
      // Erst heraus aus dem Topf, dann Personen setzen: sonst verbietet der
      // Trigger aus 0101 die zweite Person, bevor die Umstellung da ist.
      if (input.topf === false) {
        await client.query("UPDATE aufgabe SET topf = false WHERE id = $1", [id]);
      }
      if (neueZustaendige) {
        const vorher = roh.topf ? (await client.query<{ benutzer_id: string }>(TOPF_PERSON_SQL, [id])).rows.map((r) => r.benutzer_id) : [];
        await mitTopfMeldung(client, id, () => this.zustaendigeSetzen(client, ctx, id, neueZustaendige));
        if (roh.topf && input.topf !== false) {
          for (const weg of vorher.filter((b) => !neueZustaendige.includes(b))) {
            await this.verlaufSchreiben(client, ctx, id, "zurueckgegeben", weg);
          }
          for (const neu of neueZustaendige.filter((b) => !vorher.includes(b))) {
            await this.verlaufSchreiben(client, ctx, id, neu === ctx.benutzerId ? "uebernommen" : "zugeteilt", neu);
          }
        }
      }
      if (input.topf === true) {
        await mitTopfMeldung(client, id, () => client.query("UPDATE aufgabe SET topf = true WHERE id = $1", [id]).then(() => undefined));
      }
      // Eine Aufgabe mit Ort, bei der niemand mehr zustaendig ist, liegt im
      // Topf -- auch wenn sie nicht so angelegt wurde. Sonst gehoerte sie
      // niemandem und kaeme bei der naechsten Wiederholung wieder ohne
      // Person heraus, aber ohne die Topf-Regeln.
      await client.query(
        `UPDATE aufgabe SET topf = true
         WHERE id = $1 AND NOT topf
           AND (zimmer_id IS NOT NULL OR raum_id IS NOT NULL OR standort_id IS NOT NULL OR klient_id IS NOT NULL)
           AND NOT EXISTS (SELECT 1 FROM aufgabe_zustaendig WHERE aufgabe_id = $1)`,
        [id]
      );
      if (input.topf === false) {
        const { rows } = await client.query<{ n: number }>("SELECT count(*)::int AS n FROM aufgabe_zustaendig WHERE aufgabe_id = $1", [id]);
        if (rows[0].n === 0) throw new BadRequestException("Wer nicht in den Topf legt, wählt mindestens eine Person.");
      }
      // Wer sich aus einer persoenlichen Aufgabe eines anderen herausnimmt,
      // sieht sie danach nicht mehr (RLS). Das ist das gewuenschte Ergebnis,
      // kein Fehler: null statt 404.
      const liste = await this.ladeListe(client, ctx, { id }, darfKoordinieren);
      return liste[0] ?? null;
    });
  }

  /**
   * erledigt_am/erledigt_von werden ausschliesslich hier gesetzt, nie aus
   * einem Request-Body (der Controller liest fuer diesen Endpunkt bewusst
   * gar keinen Body). Das UPDATE traegt "WHERE erledigt_am IS NULL" selbst
   * und wertet die betroffene Zeilenzahl aus, statt sich auf eine vorherige
   * SELECT-Pruefung zu verlassen -- zwei gleichzeitige Aufrufe koennten
   * sonst beide den Nullwert lesen, bevor einer von ihnen schreibt (gleiches
   * Race-Condition-Prinzip wie beim Kapazitaets-Trigger in 0032, hier reicht
   * aber ein einzelnes atomares UPDATE ohne expliziten Zeilenlock). Bei
   * einer gemeinsamen Aufgabe gilt das genauso: wer zuerst abhakt, hat sie
   * fuer alle erledigt, der zweite Haken bekommt den 409.
   */
  async erledigen(id: string): Promise<AufgabeEintrag> {
    await this.darfBearbeiten();
    const ctx = requireTenantContext();
    const darfKoordinieren = await this.rechte.hatRecht("aufgaben", "koordinieren");
    return this.db.withTenant(async (client) => {
      const roh = await this.ladeRohMitStandortpruefung(client, ctx, id);
      if (!darfSchreiben(ctx, roh, darfKoordinieren)) {
        throw new ForbiddenException("Nur Ersteller:in, zuständige Personen oder Leitung dürfen diese Aufgabe erledigen.");
      }
      const { rowCount } = await client.query(
        "UPDATE aufgabe SET erledigt_am = now(), erledigt_von = $1 WHERE id = $2 AND erledigt_am IS NULL",
        [ctx.benutzerId, id]
      );
      if (rowCount === 0) {
        throw new ConflictException("Diese Aufgabe wurde bereits erledigt.");
      }
      if (roh.wiederholung) {
        await this.naechsteAnlegen(client, id, ctx.benutzerId);
      }
      return this.findeEinzelne(client, ctx, id, darfKoordinieren);
    });
  }

  /**
   * Schritt abhaken oder wieder oeffnen. Dieselben Personen wie beim
   * Erledigen; bei einer erledigten Aufgabe nicht mehr -- sonst stuende
   * spaeter ein Haken mit einer Zeit nach dem Erledigen da.
   */
  async schrittSetzen(aufgabeId: string, schrittId: string, erledigt: boolean): Promise<AufgabeEintrag> {
    await this.darfBearbeiten();
    const ctx = requireTenantContext();
    const darfKoordinieren = await this.rechte.hatRecht("aufgaben", "koordinieren");
    return this.db.withTenant(async (client) => {
      const roh = await this.ladeRohMitStandortpruefung(client, ctx, aufgabeId);
      if (!darfSchreiben(ctx, roh, darfKoordinieren)) {
        throw new ForbiddenException("Nur Ersteller:in, zuständige Personen oder Leitung dürfen Schritte abhaken.");
      }
      if (roh.erledigtAm) throw new ConflictException("Die Aufgabe ist schon erledigt.");
      const { rowCount } = await client.query(
        erledigt
          ? "UPDATE aufgabe_schritt SET erledigt_am = now(), erledigt_von = $3 WHERE id = $1 AND aufgabe_id = $2 AND erledigt_am IS NULL"
          : "UPDATE aufgabe_schritt SET erledigt_am = NULL, erledigt_von = NULL WHERE id = $1 AND aufgabe_id = $2",
        erledigt ? [schrittId, aufgabeId, ctx.benutzerId] : [schrittId, aufgabeId]
      );
      if (rowCount === 0) {
        const { rows } = await client.query("SELECT 1 FROM aufgabe_schritt WHERE id = $1 AND aufgabe_id = $2", [schrittId, aufgabeId]);
        if (rows.length === 0) throw new NotFoundException("Schritt nicht gefunden.");
      }
      return this.findeEinzelne(client, ctx, aufgabeId, darfKoordinieren);
    });
  }

  /**
   * Aus dem Topf nehmen (0101). Jede Person, die die Aufgabe sehen darf,
   * darf sie sich nehmen -- das ist der Sinn des Topfs. Die Sperre auf der
   * Aufgabe reiht gleichzeitige Versuche hintereinander; wer als zweite:r
   * kommt, bekommt 409 mit dem Namen. Der Trigger aus 0101 haelt dasselbe
   * noch einmal fest, falls ein anderer Weg hier vorbeifuehrt.
   */
  async uebernehmen(id: string): Promise<AufgabeEintrag> {
    await this.darfBearbeiten();
    const ctx = requireTenantContext();
    const darfKoordinieren = await this.rechte.hatRecht("aufgaben", "koordinieren");
    return this.db.withTenant(async (client) => {
      await this.ladeRohMitStandortpruefung(client, ctx, id);
      const { rows } = await client.query<{ topf: boolean; erledigt_am: string | null }>(
        "SELECT topf, erledigt_am FROM aufgabe WHERE id = $1 FOR UPDATE",
        [id]
      );
      if (!rows[0].topf) throw new BadRequestException("Diese Aufgabe liegt nicht im Topf.");
      if (rows[0].erledigt_am) throw new ConflictException("Diese Aufgabe ist schon erledigt.");
      const { rows: hat } = await client.query<{ benutzer_id: string; name: string }>(TOPF_PERSON_SQL, [id]);
      if (hat.some((p) => p.benutzer_id === ctx.benutzerId)) return this.findeEinzelne(client, ctx, id, darfKoordinieren);
      if (hat.length > 0) throw new ConflictException(`${hat[0].name} war schneller und hat die Aufgabe schon übernommen.`);
      await mitTopfMeldung(client, id, () =>
        client
          .query("INSERT INTO aufgabe_zustaendig (mandant_id, aufgabe_id, benutzer_id) VALUES ($1, $2, $3)", [ctx.mandantId, id, ctx.benutzerId])
          .then(() => undefined)
      );
      await this.verlaufSchreiben(client, ctx, id, "uebernommen", ctx.benutzerId);
      return this.findeEinzelne(client, ctx, id, darfKoordinieren);
    });
  }

  /**
   * Zurueck in den Topf. Die Person selbst, oder die Leitung (Koordination),
   * wenn jemand krank ist oder die Aufgabe liegen laesst.
   */
  async zurueckgeben(id: string): Promise<AufgabeEintrag | null> {
    await this.darfBearbeiten();
    const ctx = requireTenantContext();
    const darfKoordinieren = await this.rechte.hatRecht("aufgaben", "koordinieren");
    return this.db.withTenant(async (client) => {
      await this.ladeRohMitStandortpruefung(client, ctx, id);
      const { rows } = await client.query<{ topf: boolean; erledigt_am: string | null }>(
        "SELECT topf, erledigt_am FROM aufgabe WHERE id = $1 FOR UPDATE",
        [id]
      );
      if (!rows[0].topf) throw new BadRequestException("Diese Aufgabe liegt nicht im Topf.");
      if (rows[0].erledigt_am) throw new ConflictException("Diese Aufgabe ist schon erledigt.");
      const { rows: hat } = await client.query<{ benutzer_id: string; name: string }>(TOPF_PERSON_SQL, [id]);
      if (hat.length === 0) throw new ConflictException("Diese Aufgabe liegt schon im Topf.");
      const person = hat[0].benutzer_id;
      if (person !== ctx.benutzerId && !darfKoordinieren) {
        throw new ForbiddenException("Zurückgeben kann nur, wer die Aufgabe übernommen hat, oder die Leitung.");
      }
      await client.query("DELETE FROM aufgabe_zustaendig WHERE aufgabe_id = $1 AND benutzer_id = $2 AND herkunft IS NULL", [id, person]);
      await this.verlaufSchreiben(client, ctx, id, "zurueckgegeben", person);
      const liste = await this.ladeListe(client, ctx, { id }, darfKoordinieren);
      return liste[0] ?? null;
    });
  }

  /**
   * Verlauf einer Topf-Aufgabe fuer das Detail: wer hat uebernommen und
   * zurueckgegeben, und wer die letzten Runden erledigt hat. Die Runden
   * kommen aus der Kette der Wiederholungen (vorgaenger_id, 0089) --
   * dafuer wird nichts zusaetzlich gespeichert.
   */
  async verlauf(id: string): Promise<AufgabeVerlaufDto> {
    const ctx = requireTenantContext();
    return this.db.withTenant(async (client) => {
      await this.ladeRohMitStandortpruefung(client, ctx, id);
      const { rows: ereignisse } = await client.query<{ art: AufgabeVerlaufArt; name: string; von_name: string; am: string }>(
        `SELECT v.art, b.name, vb.name AS von_name, v.am
         FROM aufgabe_verlauf v JOIN benutzer b ON b.id = v.benutzer_id JOIN benutzer vb ON vb.id = v.von_benutzer_id
         WHERE v.aufgabe_id = $1 ORDER BY v.am, v.id`,
        [id]
      );
      // Vorgaenger werden ueber RLS gelesen: dieselbe Aufgabe mit demselben
      // Ort, also dieselbe Sichtbarkeit.
      const { rows: runden } = await client.query<{ faellig_am: string | null; erledigt_am: string; name: string | null }>(
        `WITH RECURSIVE kette AS (
           SELECT a.vorgaenger_id, 0 AS tiefe FROM aufgabe a WHERE a.id = $1
           UNION ALL
           SELECT v.vorgaenger_id, k.tiefe + 1 FROM kette k JOIN aufgabe v ON v.id = k.vorgaenger_id WHERE k.tiefe < 5
         )
         SELECT v.faellig_am, v.erledigt_am, b.name
         FROM kette k JOIN aufgabe v ON v.id = k.vorgaenger_id LEFT JOIN benutzer b ON b.id = v.erledigt_von
         WHERE v.erledigt_am IS NOT NULL AND v.entfallen_am IS NULL
         ORDER BY k.tiefe LIMIT 5`,
        [id]
      );
      return {
        ereignisse: ereignisse.map((e) => ({ art: e.art, name: e.name, vonName: e.von_name, am: e.am })),
        letzteRunden: runden.map((r) => ({ faelligAm: r.faellig_am, erledigtAm: r.erledigt_am, erledigtVonName: r.name })),
      };
    });
  }

  private async verlaufSchreiben(client: PoolClient, ctx: TenantContext, aufgabeId: string, art: AufgabeVerlaufArt, benutzerId: string) {
    await client.query(
      "INSERT INTO aufgabe_verlauf (mandant_id, aufgabe_id, art, benutzer_id, von_benutzer_id) VALUES ($1, $2, $3, $4, $5)",
      [ctx.mandantId, aufgabeId, art, benutzerId, ctx.benutzerId]
    );
  }

  async loeschen(id: string): Promise<void> {
    await this.darfBearbeiten();
    const ctx = requireTenantContext();
    const darfKoordinieren = await this.rechte.hatRecht("aufgaben", "koordinieren");
    await this.db.withTenant(async (client) => {
      const roh = await this.ladeRohMitStandortpruefung(client, ctx, id);
      if (!darfSchreiben(ctx, roh, darfKoordinieren)) {
        throw new ForbiddenException("Nur Ersteller:in, zuständige Personen oder Leitung dürfen diese Aufgabe löschen.");
      }
      await client.query("DELETE FROM aufgabe WHERE id = $1", [id]);
    });
  }

  /**
   * Naechste Instanz einer wiederkehrenden Aufgabe. Gerechnet wird vom
   * Anker aus in ganzen Schritten (Begruendung in 0089), und zwar bis zum
   * ersten Termin NACH heute: wer eine woechentliche Aufgabe drei Wochen
   * zu spaet erledigt, bekommt die naechste kommende, nicht drei
   * ueberfaellige auf einmal. Erstellt_von bleibt die urspruengliche
   * Person, damit eine persoenliche Aufgabe fuer dieselben Leute sichtbar
   * bleibt (RLS in 0096 haengt an erstellt_von und den Zustaendigen); die
   * Zustaendigen wandern mit.
   *
   * Ein Verlaufsbezug (klient_eintrag_id) wird nicht mitgenommen: der
   * naechste Schritt aus einem Eintrag ist einmalig.
   */
  private async naechsteAnlegen(client: PoolClient, vorgaengerId: string, erledigtVon: string): Promise<void> {
    const { rows } = await client.query<{ wiederholung: AufgabeWiederholung }>(
      "SELECT wiederholung FROM aufgabe WHERE id = $1",
      [vorgaengerId]
    );
    const schritt = WIEDERHOLUNG_INTERVALL[rows[0].wiederholung];
    // Mindestens ein Schritt nach dem bisherigen Termin, auch wenn er in
    // der Zukunft lag (vorzeitig erledigt).
    const { rows: neu } = await client.query<{ id: string }>(
      `INSERT INTO aufgabe (mandant_id, titel, beschreibung, prioritaet, faellig_am, faellig_um, zimmer_id, standort_id, raum_id,
                            klient_id, erstellt_von, wiederholung, wiederholung_intervall, wiederholung_anker, vorgaenger_id, topf)
       SELECT a.mandant_id, a.titel, a.beschreibung, a.prioritaet, n.tag, a.faellig_um, a.zimmer_id, a.standort_id, a.raum_id,
              -- Eine Aufgabe aus einer Regel hat niemand angelegt (0097); bekommt
              -- sie nachtraeglich eine Wiederholung, ist die naechste eine
              -- gewoehnliche Aufgabe der Person, die erledigt hat.
              a.klient_id, COALESCE(a.erstellt_von, $4::uuid), a.wiederholung, a.wiederholung_intervall, a.wiederholung_anker, a.id, a.topf
       FROM aufgabe a,
       LATERAL (
         SELECT (a.wiederholung_anker + k * a.wiederholung_intervall * $2::interval)::date AS tag
         FROM generate_series(1, 40000) k
         WHERE (a.wiederholung_anker + k * a.wiederholung_intervall * $2::interval)::date > GREATEST(a.faellig_am, $3::date)
         ORDER BY k LIMIT 1
       ) n
       WHERE a.id = $1
       ON CONFLICT (vorgaenger_id) DO NOTHING
       RETURNING id`,
      [vorgaengerId, schritt, heuteBerlin(), erledigtVon]
    );
    if (neu.length > 0) {
      // Topf (0101): die naechste Runde liegt wieder frei im Topf, statt an
      // der Person von letzter Woche zu haengen.
      await client.query(
        `INSERT INTO aufgabe_zustaendig (mandant_id, aufgabe_id, benutzer_id)
         SELECT az.mandant_id, $2, az.benutzer_id FROM aufgabe_zustaendig az JOIN aufgabe a ON a.id = az.aufgabe_id
         WHERE az.aufgabe_id = $1 AND NOT a.topf`,
        [vorgaengerId, neu[0].id]
      );
      // Schritte wandern ohne Haken mit: die Checkliste gilt fuer jeden Termin.
      await client.query(
        `INSERT INTO aufgabe_schritt (mandant_id, aufgabe_id, position, text)
         SELECT mandant_id, $2, position, text FROM aufgabe_schritt WHERE aufgabe_id = $1`,
        [vorgaengerId, neu[0].id]
      );
    }
  }

  /**
   * Setzt die Zustaendigen auf genau diese Liste. Loeschen statt
   * Umschreiben, weil eine Zuweisung keinen Zustand hat, der sich aendern
   * koennte (UPDATE ist in 0096 entzogen). Wer bleibt, behaelt seinen
   * Zeitpunkt.
   */
  private async zustaendigeSetzen(client: PoolClient, ctx: TenantContext, aufgabeId: string, ids: string[]): Promise<void> {
    await client.query("DELETE FROM aufgabe_zustaendig WHERE aufgabe_id = $1 AND NOT (benutzer_id = ANY($2::uuid[]))", [
      aufgabeId,
      ids,
    ]);
    if (ids.length > 0) {
      await client.query(
        `INSERT INTO aufgabe_zustaendig (mandant_id, aufgabe_id, benutzer_id)
         SELECT $1, $2, unnest($3::uuid[])
         ON CONFLICT (aufgabe_id, benutzer_id) DO NOTHING`,
        [ctx.mandantId, aufgabeId, ids]
      );
    }
  }

  private async pruefeRaumErlaubt(client: PoolClient, ctx: TenantContext, raumId: string): Promise<void> {
    const erlaubteStandorte = await ermittleErlaubteStandortIds(client, ctx.benutzerId);
    const { rows } = await client.query<{ standort_id: string }>("SELECT standort_id FROM standort_raum WHERE id = $1", [raumId]);
    if (rows.length === 0 || (erlaubteStandorte && !erlaubteStandorte.includes(rows[0].standort_id))) {
      throw new NotFoundException("Raum nicht gefunden.");
    }
  }

  /**
   * Wie bei jedem anderen Schreibpfad zur Akte (Buchung, Bericht): sehen
   * duerfen und nicht archiviert. Die Existenz prueft RLS mit -- eine
   * fremde ID ist hier "nicht gefunden".
   */
  private async pruefeKlientErlaubt(client: PoolClient, ctx: TenantContext, klientId: string): Promise<void> {
    const { rows } = await client.query("SELECT 1 FROM klient WHERE id = $1 AND anonymisiert_am IS NULL", [klientId]);
    if (rows.length === 0 || !(await klientIstErlaubt(client, ctx.benutzerId, klientId))) {
      throw new NotFoundException("Klient:in nicht gefunden.");
    }
    if (await klientIstArchiviert(client, klientId)) {
      throw new BadRequestException("Diese:r Klient:in ist archiviert.");
    }
  }

  private async pruefeZimmerErlaubt(client: PoolClient, ctx: TenantContext, zimmerId: string): Promise<void> {
    const erlaubteStandorte = await ermittleErlaubteStandortIds(client, ctx.benutzerId);
    const { rows } = await client.query<{ standort_id: string }>("SELECT standort_id FROM zimmer WHERE id = $1", [
      zimmerId,
    ]);
    if (rows.length === 0 || (erlaubteStandorte && !erlaubteStandorte.includes(rows[0].standort_id))) {
      throw new NotFoundException("Zimmer nicht gefunden.");
    }
  }

  /**
   * "SELECT ... FROM benutzer" statt einer ungeprueften Weitergabe der IDs an
   * das INSERT: RLS auf benutzer filtert automatisch auf den eigenen
   * Mandanten (0004_benutzer.sql), ein Treffer bedeutet also nicht nur
   * "existiert", sondern "gehoert zu diesem Mandanten" -- exakt das Muster
   * von standortIstErlaubt() in common/standort-restriction.ts. Der
   * zusammengesetzte Fremdschluessel in 0096 haelt dasselbe noch einmal fest.
   */
  private async pruefeBenutzerErlaubt(client: PoolClient, benutzerIds: string[]): Promise<void> {
    if (benutzerIds.length === 0) return;
    if (benutzerIds.length > MAX_ZUSTAENDIGE) {
      throw new BadRequestException(`Höchstens ${MAX_ZUSTAENDIGE} Personen können für eine Aufgabe zuständig sein.`);
    }
    const { rows } = await client.query<{ n: number }>("SELECT count(*)::int AS n FROM benutzer WHERE id = ANY($1::uuid[])", [
      benutzerIds,
    ]);
    if (rows[0].n !== benutzerIds.length) throw new NotFoundException("Benutzer nicht gefunden.");
  }

  private async ladeRohMitStandortpruefung(client: PoolClient, ctx: TenantContext, id: string): Promise<AufgabeRoh> {
    const { rows } = await client.query<{
      topf: boolean;
      erstellt_von: string | null;
      zustaendige: string[];
      zimmer_id: string | null;
      klient_id: string | null;
      erledigt_am: string | null;
      standort_id: string | null;
      wiederholung: AufgabeWiederholung | null;
    }>(
      `SELECT a.topf, a.erstellt_von, a.zimmer_id, a.klient_id, a.erledigt_am, a.wiederholung,
              ${ORT_STANDORT_SQL} AS standort_id,
              ARRAY(SELECT benutzer_id FROM aufgabe_zustaendig WHERE aufgabe_id = a.id) AS zustaendige
       FROM aufgabe a ${ORT_JOINS_SQL}
       WHERE a.id = $1`,
      [id]
    );
    // RLS hat mandant-/personenfremde Zeilen schon herausgefiltert -- kein
    // Treffer heisst hier "existiert nicht oder nicht sichtbar", beides
    // faellt zu Recht auf denselben 404.
    if (rows.length === 0) throw new NotFoundException("Aufgabe nicht gefunden.");
    const r = rows[0];
    const eigene = r.erstellt_von === ctx.benutzerId || r.zustaendige.includes(ctx.benutzerId);
    if (!eigene) {
      if (r.klient_id) {
        if (!(await klientIstErlaubt(client, ctx.benutzerId, r.klient_id))) {
          throw new NotFoundException("Aufgabe nicht gefunden.");
        }
      } else if (r.standort_id) {
        const erlaubteStandorte = await ermittleErlaubteStandortIds(client, ctx.benutzerId);
        if (erlaubteStandorte && !erlaubteStandorte.includes(r.standort_id)) {
          throw new NotFoundException("Aufgabe nicht gefunden.");
        }
      }
    }
    return {
      topf: r.topf,
      erstelltVon: r.erstellt_von,
      zustaendige: r.zustaendige,
      zimmerId: r.zimmer_id,
      erledigtAm: r.erledigt_am,
      wiederholung: r.wiederholung,
    };
  }

  private async findeEinzelne(client: PoolClient, ctx: TenantContext, id: string, darfKoordinieren: boolean): Promise<AufgabeEintrag> {
    const liste = await this.ladeListe(client, ctx, { id }, darfKoordinieren);
    if (liste.length === 0) throw new NotFoundException("Aufgabe nicht gefunden.");
    return liste[0];
  }

  /**
   * Gemeinsamer Kern von findeAlle() und den Rueckgabewerten der
   * schreibenden Methoden -- gleiches Muster wie ladeZimmerListe() in
   * zimmer.service.ts. RLS (0096) erledigt Mandant (Ebene 1) und Person
   * (Ebene 3, nur fuer persoenliche Aufgaben) bereits auf Datenbankebene;
   * die Standort-Einschraenkung (Ebene 2) kommt hier dazu, weil sie einen
   * Join ueber benutzer_standort/zimmer braucht (siehe Kommentar in
   * 0033_aufgabe.sql).
   */
  private async ladeListe(
    client: PoolClient,
    ctx: TenantContext,
    filter: AufgabeFilter,
    darfKoordinieren: boolean
  ): Promise<AufgabeEintrag[]> {
    const erlaubteStandorte = await ermittleErlaubteStandortIds(client, ctx.benutzerId);

    const bedingungen: string[] = [];
    const params: unknown[] = [];
    const param = (wert: unknown) => {
      params.push(wert);
      return `$${params.length}`;
    };
    // Erst beim ersten Gebrauch vergeben: ein Parameter, der im SQL nicht
    // vorkommt, laesst PostgreSQL am Typ scheitern.
    let ichParam: string | null = null;
    const ich = () => (ichParam ??= `${param(ctx.benutzerId)}::uuid`);

    if (erlaubteStandorte) {
      bedingungen.push(sichtbarkeitSql(param(erlaubteStandorte), ich()));
    }
    if (filter.id) bedingungen.push(`a.id = ${param(filter.id)}`);
    if (filter.zimmerId) bedingungen.push(`a.zimmer_id = ${param(filter.zimmerId)}`);
    if (filter.standortId) bedingungen.push(`${ORT_STANDORT_SQL} = ${param(filter.standortId)}`);
    if (filter.klientId) bedingungen.push(`a.klient_id = ${param(filter.klientId)}`);
    if (filter.zustaendig) bedingungen.push(zustaendigSql(param(filter.zustaendig)));
    switch (filter.ansicht) {
      // Wie bisher "nurEigene": was ich angelegt habe oder wofuer ich
      // zustaendig bin -- bewusst auch die selbst angestossene Arbeit, die
      // jemand anderes erledigen soll.
      case "meine":
        bedingungen.push(`(a.erstellt_von = ${ich()} OR ${zustaendigSql(ich())})`);
        break;
      // Zum Uebernehmen: Aufgaben mit Bezug, die nicht bei mir liegen. Ohne
      // Koordinationsrecht nur die, um die sich noch niemand kuemmert; mit
      // ihm auch die der anderen im Haus (Konzept, Reiter "Im Team").
      // Persoenliche Aufgaben anderer sieht hier niemand (RLS).
      case "team":
        bedingungen.push(
          "(a.zimmer_id IS NOT NULL OR a.raum_id IS NOT NULL OR a.standort_id IS NOT NULL OR a.klient_id IS NOT NULL)",
          `NOT ${zustaendigSql(ich())}`
        );
        if (!darfKoordinieren) {
          bedingungen.push("NOT EXISTS (SELECT 1 FROM aufgabe_zustaendig azt WHERE azt.aufgabe_id = a.id)");
        }
        break;
      // Topf (0101): was frei ist, und was heute daraus uebernommen wurde --
      // damit niemand sucht, wo "Muell rausbringen" eben noch stand.
      case "topf":
        bedingungen.push(
          `(${IM_TOPF_SQL} OR (a.topf AND a.erledigt_am IS NULL AND EXISTS (
             SELECT 1 FROM aufgabe_zustaendig azh WHERE azh.aufgabe_id = a.id AND azh.herkunft IS NULL
               AND (azh.zugewiesen_am AT TIME ZONE 'Europe/Berlin')::date = ${param(heuteBerlin())}::date)))`
        );
        break;
      // Was ich erledigt habe oder was bei mir lag -- auch wenn es jemand
      // anderes abgehakt hat (gemeinsame Aufgabe).
      case "erledigt":
        bedingungen.push(`(a.erstellt_von = ${ich()} OR a.erledigt_von = ${ich()} OR ${zustaendigSql(ich())})`);
        break;
    }
    if (filter.offen === true) bedingungen.push("a.erledigt_am IS NULL");
    if (filter.offen === false) bedingungen.push("a.erledigt_am IS NOT NULL");
    if (filter.faelligBis) bedingungen.push(`a.faellig_am <= ${param(filter.faelligBis)}`);
    // Fuer "Erledigt": nur die juengere Vergangenheit, damit die Liste
    // ueber die Jahre nicht unbegrenzt waechst.
    if (filter.erledigtSeit) bedingungen.push(`a.erledigt_am >= ${param(filter.erledigtSeit)}::date`);
    if (filter.prioritaet) bedingungen.push(`a.prioritaet = ${param(filter.prioritaet)}`);

    const where = bedingungen.length > 0 ? `WHERE ${bedingungen.join(" AND ")}` : "";
    // Faelligkeitslose Aufgaben landen bei beiden Sortierungen am Ende,
    // nicht am Anfang -- NULLS LAST ist bei ASC nicht der SQL-Standard.
    // "Erledigt" zeigt das zuletzt Erledigte oben.
    const orderBy =
      filter.ansicht === "erledigt"
        ? "ORDER BY a.erledigt_am DESC"
        : filter.sortierung === "prioritaet"
          ? "ORDER BY CASE a.prioritaet WHEN 'hoch' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, a.faellig_am ASC NULLS LAST, a.faellig_um ASC NULLS LAST"
          : "ORDER BY a.faellig_am ASC NULLS LAST, a.faellig_um ASC NULLS LAST, CASE a.prioritaet WHEN 'hoch' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END";

    const { rows } = await client.query(
      `
      SELECT
        a.id, a.titel, a.beschreibung, a.prioritaet, a.faellig_am,
        to_char(a.faellig_um, 'HH24:MI') AS faellig_um, a.wiederholung, a.wiederholung_intervall,
        a.standort_id AS eigener_standort_id, a.raum_id, r.name AS raum_name,
        a.zimmer_id, z.nummer AS zimmer_nummer, s.id AS standort_id, s.name AS standort_name,
        a.klient_id, k.vorname AS klient_vorname, k.nachname AS klient_nachname,
        COALESCE((
          SELECT json_agg(json_build_object('id', zb.id, 'name', zb.name) ORDER BY zb.name)
          FROM aufgabe_zustaendig az JOIN benutzer zb ON zb.id = az.benutzer_id
          WHERE az.aufgabe_id = a.id
        ), '[]'::json) AS zustaendige,
        COALESCE((
          SELECT json_agg(json_build_object('id', sc.id, 'text', sc.text, 'erledigtAm', sc.erledigt_am, 'erledigtVonName', sb.name)
                          ORDER BY sc.position)
          FROM aufgabe_schritt sc LEFT JOIN benutzer sb ON sb.id = sc.erledigt_von
          WHERE sc.aufgabe_id = a.id
        ), '[]'::json) AS schritte,
        a.erstellt_von, eb.name AS erstellt_von_name,
        a.erledigt_am, ab.name AS erledigt_von_name, a.entfallen_am,
        a.regel_id, rg.name AS regel_name, rg.ausloeser AS regel_ausloeser, rf.stichtag AS regel_stichtag,
        pf.name AS regel_person_name, a.nachgefasst_am, a.topf,
        (SELECT max(azu.zugewiesen_am) FROM aufgabe_zustaendig azu
         WHERE azu.aufgabe_id = a.id AND azu.herkunft IS NULL AND a.topf) AS uebernommen_am,
        a.erstellt_am
      FROM aufgabe a
      ${ORT_JOINS_SQL}
      LEFT JOIN standort s ON s.id = ${ORT_STANDORT_SQL}
      LEFT JOIN klient k ON k.id = a.klient_id
      LEFT JOIN benutzer eb ON eb.id = a.erstellt_von
      LEFT JOIN aufgabe_regel rg ON rg.id = a.regel_id
      LEFT JOIN aufgabe_regel_fall rf ON rf.id = a.regel_fall_id
      LEFT JOIN benutzer pf ON pf.id = rf.person_id
      LEFT JOIN benutzer ab ON ab.id = a.erledigt_von
      ${where}
      ${orderBy}
      `,
      params
    );
    const namen = new KlientNamen(client, { art: "benutzer", id: ctx.benutzerId });
    const out: AufgabeEintrag[] = [];
    for (const r of rows) {
      const zustaendige = r.zustaendige as AufgabePerson[];
      const klientName = r.klient_id ? await namen.name(r.klient_id, r.klient_vorname, r.klient_nachname) : null;
      out.push(
        zuEintrag(
          r,
          zustaendige,
          klientName,
          darfKoordinieren || r.erstellt_von === ctx.benutzerId || zustaendige.some((p) => p.id === ctx.benutzerId)
        )
      );
    }
    return out;
  }
}

// Wer eine fremde Aufgabe mit Bezug voll bearbeiten/loeschen/erledigen
// darf, ohne Ersteller:in oder zustaendig zu sein -- Koordinationsfunktion.
// Anlegen selbst bleibt bewusst fuer JEDE Rolle offen (Aufgaben sind
// Tagesgeschaeft wie Tagesberichte, keine Stammdatenpflege). Die
// ODER-Bedingung mit "eigene Aufgabe" ist Anwendungslogik, nicht Teil der
// Rechte-Engine (Organigramm-Plan, Lieferreihenfolge Schritt 4).
function darfSchreiben(ctx: TenantContext, roh: AufgabeRoh, darfKoordinieren: boolean): boolean {
  return darfKoordinieren || roh.erstelltVon === ctx.benutzerId || roh.zustaendige.includes(ctx.benutzerId);
}

/**
 * Der Trigger aus 0101 meldet "schon jemand da" mit eigenem Code. Hier wird
 * daraus ein 409 mit dem Namen statt eines 500 -- das ist der Fall "zwei
 * tippen gleichzeitig", kein Fehler im System.
 */
async function mitTopfMeldung(client: PoolClient, aufgabeId: string, schritt: () => Promise<void>): Promise<void> {
  await client.query("SAVEPOINT topf");
  try {
    await schritt();
    await client.query("RELEASE SAVEPOINT topf");
  } catch (err) {
    if ((err as { code?: string }).code !== "ZT001") throw err;
    await client.query("ROLLBACK TO SAVEPOINT topf");
    const { rows } = await client.query<{ name: string }>(TOPF_PERSON_SQL, [aufgabeId]);
    throw new ConflictException(
      rows.length > 0
        ? `Eine Aufgabe aus dem Topf hat genau eine Person, und ${rows[0].name} hat sie schon.`
        : "Eine Aufgabe aus dem Topf hat genau eine Person."
    );
  }
}

async function hatBezug(client: PoolClient, id: string): Promise<boolean> {
  const { rows } = await client.query(
    "SELECT 1 FROM aufgabe WHERE id = $1 AND (zimmer_id IS NOT NULL OR raum_id IS NOT NULL OR standort_id IS NOT NULL OR klient_id IS NOT NULL)",
    [id]
  );
  return rows.length > 0;
}

function symmetrischeDifferenz(a: string[], b: string[]): string[] {
  return [...a.filter((x) => !b.includes(x)), ...b.filter((x) => !a.includes(x))];
}

function zuEintrag(r: any, zustaendige: AufgabePerson[], klientName: string | null, darfBearbeiten: boolean): AufgabeEintrag {
  // Platzhalter beim Lesen (0097): der Name folgt der Anonymisierung und den
  // Initialen, das Datum einem verschobenen Stichtag.
  const werte = {
    klient: klientName,
    datum: r.regel_stichtag ?? null,
    einrichtung: r.standort_name ?? null,
    person: r.regel_person_name ?? null,
  };
  return {
    id: r.id,
    titel: fuellePlatzhalter(r.titel, werte),
    beschreibung: r.beschreibung === null ? null : fuellePlatzhalter(r.beschreibung, werte),
    prioritaet: r.prioritaet,
    faelligAm: r.faellig_am,
    faelligUm: r.faellig_um,
    wiederholung: r.wiederholung,
    wiederholungIntervall: r.wiederholung_intervall,
    bezug: r.zimmer_id
      ? "zimmer"
      : r.raum_id
        ? "raum"
        : r.eigener_standort_id
          ? "einrichtung"
          : r.klient_id
            ? "klient"
            : "persoenlich",
    zimmerId: r.zimmer_id,
    zimmerNummer: r.zimmer_nummer,
    raumId: r.raum_id,
    raumName: r.raum_name,
    standortId: r.standort_id,
    standortName: r.standort_name,
    klientId: r.klient_id,
    klientName,
    zustaendige,
    erstelltVon: r.erstellt_von,
    erstelltVonName: r.erstellt_von_name,
    regelId: r.regel_id,
    regelName: r.regel_name,
    regelArt: r.regel_ausloeser ? aufgabeAusloeserArt(r.regel_ausloeser) : null,
    entfallenAm: r.entfallen_am,
    nachgefasstAm: r.nachgefasst_am,
    topf: r.topf,
    uebernommenAm: r.uebernommen_am ?? null,
    schritte: r.schritte as AufgabeSchritt[],
    erledigtAm: r.erledigt_am,
    erledigtVonName: r.erledigt_von_name,
    erstelltAm: r.erstellt_am,
    darfBearbeiten,
  };
}

function pruefeTerminAngaben(faelligAm: string | null, faelligUm: string | null, wiederholung: AufgabeWiederholung | null) {
  if ((faelligUm || wiederholung) && !faelligAm) {
    throw new BadRequestException("Uhrzeit und Wiederholung brauchen ein Fälligkeitsdatum.");
  }
}
