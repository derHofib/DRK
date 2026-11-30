import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { PoolClient } from "pg";
import { DatabaseService } from "../database/database.service";
import { TenantContext, requireTenantContext } from "../common/tenant-context";
import { ermittleErlaubteStandortIds, standortIstErlaubt } from "../common/standort-restriction";
import { RechteService } from "../rechte/rechte.service";
import { heuteBerlin } from "../common/heute";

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
 * brauchen -- erwartet die Aliase a (aufgabe), r (standort_raum), z (zimmer).
 */
const ORT_STANDORT_SQL = "COALESCE(a.standort_id, r.standort_id, z.standort_id)";
const ORT_JOINS_SQL = `LEFT JOIN zimmer z ON z.id = a.zimmer_id
      LEFT JOIN standort_raum r ON r.id = a.raum_id`;

/**
 * Standort-Schranke (Ebene 2) mit einer Ausnahme: was mir zugewiesen ist
 * oder was ich selbst angelegt habe, sehe ich immer. Sonst verschwaende
 * eine Aufgabe, die die Leitung mir fuer eine andere Einrichtung zuweist,
 * aus "Meine Aufgaben", waehrend die Badge sie mitzaehlt (zaehleOffene()
 * richtet "eigene" schon immer nur nach der Zuweisung). Wer zugewiesen
 * ist, muss Titel und Ort sehen, um die Aufgabe erledigen zu koennen.
 */
function sichtbarkeitSql(erlaubteParam: string, benutzerParam: string): string {
  return `(${ORT_STANDORT_SQL} IS NULL OR ${ORT_STANDORT_SQL} = ANY(${erlaubteParam})
           OR a.zugewiesen_an = ${benutzerParam} OR a.erstellt_von = ${benutzerParam})`;
}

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
  /** Standort der Aufgabe, bei Raum/Zimmer abgeleitet. */
  standortId: string | null;
  standortName: string | null;
  zugewiesenAn: string | null;
  zugewiesenAnName: string | null;
  erstelltVon: string;
  erstelltVonName: string;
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
  eigene: number;
}

interface AufgabeFilter {
  id?: string;
  zimmerId?: string;
  /** Alle Aufgaben einer Einrichtung, auf jeder Ebene (Einrichtung, Raum, Zimmer). */
  standortId?: string;
  zugewiesenAn?: string;
  nurEigene?: boolean;
  offen?: boolean;
  faelligBis?: string;
  erledigtSeit?: string;
  prioritaet?: AufgabePrioritaet;
  sortierung?: "faelligkeit" | "prioritaet";
}

interface AufgabeRoh {
  erstelltVon: string;
  zugewiesenAn: string | null;
  zimmerId: string | null;
  erledigtAm: string | null;
  wiederholung: AufgabeWiederholung | null;
}

@Injectable()
export class AufgabeService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService
  ) {}

  async findeAlle(filter: AufgabeFilter): Promise<AufgabeEintrag[]> {
    const ctx = requireTenantContext();
    return this.db.withTenant((client) => this.ladeListe(client, ctx, filter));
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

      // "Eigene" richtet sich nach Zuweisung, nicht nach Standort -- eine
      // zugewiesene Aufgabe soll auch dann in der persoenlichen Badge
      // auftauchen, wenn sich die Standort-Zuordnung der Person spaeter
      // aendert. Umfasst Zimmer- UND persoenliche Aufgaben gleichermassen.
      const { rows: eigeneRows } = await client.query<{ anzahl: number }>(
        "SELECT count(*)::int AS anzahl FROM aufgabe WHERE erledigt_am IS NULL AND zugewiesen_an = $1",
        [ctx.benutzerId]
      );
      return { jeZimmer, ueberfaelligJeZimmer, eigene: eigeneRows[0].anzahl };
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
    zugewiesenAn?: string;
  }): Promise<AufgabeEintrag> {
    const ctx = requireTenantContext();
    pruefeTerminAngaben(input.faelligAm ?? null, input.faelligUm ?? null, input.wiederholung ?? null);
    if ([input.zimmerId, input.standortId, input.raumId].filter(Boolean).length > 1) {
      throw new BadRequestException("Eine Aufgabe hängt an genau einer Stelle: Einrichtung, Raum oder Zimmer.");
    }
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
      if (input.zugewiesenAn) {
        await this.pruefeBenutzerErlaubt(client, input.zugewiesenAn);
      }
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO aufgabe (mandant_id, titel, beschreibung, prioritaet, faellig_am, zimmer_id, zugewiesen_an, erstellt_von,
                              standort_id, raum_id, faellig_um, wiederholung, wiederholung_intervall, wiederholung_anker)
         VALUES ($1, $2, $3, COALESCE($4::aufgabe_prioritaet, 'normal'), $5, $6, $7, $8,
                 $9, $10, $11, $12::aufgabe_wiederholung, $13, CASE WHEN $12::text IS NULL THEN NULL ELSE $5::date END)
         RETURNING id`,
        [
          ctx.mandantId,
          input.titel,
          input.beschreibung ?? null,
          input.prioritaet ?? null,
          input.faelligAm ?? null,
          input.zimmerId ?? null,
          input.zugewiesenAn ?? null,
          ctx.benutzerId,
          input.standortId ?? null,
          input.raumId ?? null,
          input.faelligUm ?? null,
          input.wiederholung ?? null,
          input.wiederholungIntervall ?? 1,
        ]
      );
      return this.findeEinzelne(client, ctx, rows[0].id);
    });
  }

  /**
   * Zuweisung ist die eine Ausnahme von "nur Ersteller/Zugewiesene:r/
   * Leitung darf schreiben": jede Person, die die Aufgabe ueberhaupt sehen
   * darf, kann sich SELBST zuweisen oder die eigene Zuweisung wieder
   * entfernen ("ich uebernehme das" / "ich schaffe es doch nicht") -- eine
   * offene Zimmer-Aufgabe ohne Zuweisung soll sich jede zustaendige Person
   * greifen koennen, ohne dass Ersteller oder Leitung erst eingreifen
   * muessen. Jede andere Aenderung (fremd zuweisen, Titel, Beschreibung,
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
      zugewiesenAn?: string | null;
    }
  ): Promise<AufgabeEintrag> {
    const ctx = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const roh = await this.ladeRohMitStandortpruefung(client, ctx, id);

      const nurEigeneZuweisungGeaendert =
        Object.keys(input).length === 1 &&
        "zugewiesenAn" in input &&
        (input.zugewiesenAn === ctx.benutzerId || (input.zugewiesenAn === null && roh.zugewiesenAn === ctx.benutzerId));

      if (!(await this.darfSchreiben(ctx, roh)) && !nurEigeneZuweisungGeaendert) {
        throw new ForbiddenException(
          "Nur Ersteller:in, zugewiesene Person oder Leitung dürfen diese Aufgabe bearbeiten."
        );
      }

      if (input.zugewiesenAn) {
        await this.pruefeBenutzerErlaubt(client, input.zugewiesenAn);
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
      if ("zugewiesenAn" in input) setze("zugewiesen_an", input.zugewiesenAn);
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
      return this.findeEinzelne(client, ctx, id);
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
   * aber ein einzelnes atomares UPDATE ohne expliziten Zeilenlock).
   */
  async erledigen(id: string): Promise<AufgabeEintrag> {
    const ctx = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const roh = await this.ladeRohMitStandortpruefung(client, ctx, id);
      if (!(await this.darfSchreiben(ctx, roh))) {
        throw new ForbiddenException("Nur Ersteller:in, zugewiesene Person oder Leitung dürfen diese Aufgabe erledigen.");
      }
      const { rowCount } = await client.query(
        "UPDATE aufgabe SET erledigt_am = now(), erledigt_von = $1 WHERE id = $2 AND erledigt_am IS NULL",
        [ctx.benutzerId, id]
      );
      if (rowCount === 0) {
        throw new ConflictException("Diese Aufgabe wurde bereits erledigt.");
      }
      if (roh.wiederholung) {
        await this.naechsteAnlegen(client, id);
      }
      return this.findeEinzelne(client, ctx, id);
    });
  }

  async loeschen(id: string): Promise<void> {
    const ctx = requireTenantContext();
    await this.db.withTenant(async (client) => {
      const roh = await this.ladeRohMitStandortpruefung(client, ctx, id);
      if (!(await this.darfSchreiben(ctx, roh))) {
        throw new ForbiddenException("Nur Ersteller:in, zugewiesene Person oder Leitung dürfen diese Aufgabe löschen.");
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
   * bleibt (RLS in 0033/0089 haengt an erstellt_von).
   *
   * Ein Verlaufsbezug (klient_eintrag_id) wird nicht mitgenommen: der
   * naechste Schritt aus einem Eintrag ist einmalig.
   */
  private async naechsteAnlegen(client: PoolClient, vorgaengerId: string): Promise<void> {
    const { rows } = await client.query<{ wiederholung: AufgabeWiederholung; wiederholung_intervall: number; wiederholung_anker: string; faellig_am: string }>(
      "SELECT wiederholung, wiederholung_intervall, wiederholung_anker, faellig_am FROM aufgabe WHERE id = $1",
      [vorgaengerId]
    );
    const v = rows[0];
    const schritt = WIEDERHOLUNG_INTERVALL[v.wiederholung];
    // Mindestens ein Schritt nach dem bisherigen Termin, auch wenn er in
    // der Zukunft lag (vorzeitig erledigt).
    await client.query(
      `INSERT INTO aufgabe (mandant_id, titel, beschreibung, prioritaet, faellig_am, faellig_um, zimmer_id, standort_id, raum_id,
                            zugewiesen_an, erstellt_von, wiederholung, wiederholung_intervall, wiederholung_anker, vorgaenger_id)
       SELECT a.mandant_id, a.titel, a.beschreibung, a.prioritaet, n.tag, a.faellig_um, a.zimmer_id, a.standort_id, a.raum_id,
              a.zugewiesen_an, a.erstellt_von, a.wiederholung, a.wiederholung_intervall, a.wiederholung_anker, a.id
       FROM aufgabe a,
       LATERAL (
         SELECT (a.wiederholung_anker + k * a.wiederholung_intervall * $2::interval)::date AS tag
         FROM generate_series(1, 40000) k
         WHERE (a.wiederholung_anker + k * a.wiederholung_intervall * $2::interval)::date > GREATEST(a.faellig_am, $3::date)
         ORDER BY k LIMIT 1
       ) n
       WHERE a.id = $1
       ON CONFLICT (vorgaenger_id) DO NOTHING`,
      [vorgaengerId, schritt, heuteBerlin()]
    );
  }

  private async pruefeRaumErlaubt(client: PoolClient, ctx: TenantContext, raumId: string): Promise<void> {
    const erlaubteStandorte = await ermittleErlaubteStandortIds(client, ctx.benutzerId);
    const { rows } = await client.query<{ standort_id: string }>("SELECT standort_id FROM standort_raum WHERE id = $1", [raumId]);
    if (rows.length === 0 || (erlaubteStandorte && !erlaubteStandorte.includes(rows[0].standort_id))) {
      throw new NotFoundException("Raum nicht gefunden.");
    }
  }

  // Wer eine fremde Zimmer-Aufgabe voll bearbeiten/loeschen/erledigen darf,
  // ohne Ersteller oder zugewiesene Person zu sein -- Koordinationsfunktion.
  // Anlegen selbst bleibt bewusst fuer JEDE Rolle offen (Aufgaben sind
  // Tagesgeschaeft wie Tagesberichte, keine Stammdatenpflege). Die
  // ODER-Bedingung mit "eigene Aufgabe" ist Anwendungslogik, nicht Teil der
  // Rechte-Engine (Organigramm-Plan, Lieferreihenfolge Schritt 4).
  private async darfSchreiben(ctx: TenantContext, roh: AufgabeRoh): Promise<boolean> {
    return (
      (await this.rechte.hatRecht("aufgaben", "koordinieren")) ||
      roh.erstelltVon === ctx.benutzerId ||
      roh.zugewiesenAn === ctx.benutzerId
    );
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
   * "SELECT 1 FROM benutzer" statt einer ungeprueften Weitergabe der ID an
   * das INSERT/UPDATE: RLS auf benutzer filtert automatisch auf den
   * eigenen Mandanten (0004_benutzer.sql), ein Treffer bedeutet also nicht
   * nur "existiert", sondern "gehoert zu diesem Mandanten" -- exakt das
   * Muster von standortIstErlaubt() in common/standort-restriction.ts.
   */
  private async pruefeBenutzerErlaubt(client: PoolClient, benutzerId: string): Promise<void> {
    const { rows } = await client.query("SELECT 1 FROM benutzer WHERE id = $1", [benutzerId]);
    if (rows.length === 0) throw new NotFoundException("Benutzer nicht gefunden.");
  }

  private async ladeRohMitStandortpruefung(client: PoolClient, ctx: TenantContext, id: string): Promise<AufgabeRoh> {
    const { rows } = await client.query<{
      erstellt_von: string;
      zugewiesen_an: string | null;
      zimmer_id: string | null;
      erledigt_am: string | null;
      standort_id: string | null;
      wiederholung: AufgabeWiederholung | null;
    }>(
      `SELECT a.erstellt_von, a.zugewiesen_an, a.zimmer_id, a.erledigt_am, a.wiederholung,
              ${ORT_STANDORT_SQL} AS standort_id
       FROM aufgabe a ${ORT_JOINS_SQL}
       WHERE a.id = $1`,
      [id]
    );
    // RLS hat mandant-/personenfremde Zeilen schon herausgefiltert -- kein
    // Treffer heisst hier "existiert nicht oder nicht sichtbar", beides
    // faellt zu Recht auf denselben 404.
    if (rows.length === 0) throw new NotFoundException("Aufgabe nicht gefunden.");
    const r = rows[0];
    const eigene = r.erstellt_von === ctx.benutzerId || r.zugewiesen_an === ctx.benutzerId;
    if (r.standort_id && !eigene) {
      const erlaubteStandorte = await ermittleErlaubteStandortIds(client, ctx.benutzerId);
      if (erlaubteStandorte && !erlaubteStandorte.includes(r.standort_id)) {
        throw new NotFoundException("Aufgabe nicht gefunden.");
      }
    }
    return {
      erstelltVon: r.erstellt_von,
      zugewiesenAn: r.zugewiesen_an,
      zimmerId: r.zimmer_id,
      erledigtAm: r.erledigt_am,
      wiederholung: r.wiederholung,
    };
  }

  private async findeEinzelne(client: PoolClient, ctx: TenantContext, id: string): Promise<AufgabeEintrag> {
    const liste = await this.ladeListe(client, ctx, { id });
    if (liste.length === 0) throw new NotFoundException("Aufgabe nicht gefunden.");
    return liste[0];
  }

  /**
   * Gemeinsamer Kern von findeAlle() und den Rueckgabewerten der
   * schreibenden Methoden -- gleiches Muster wie ladeZimmerListe() in
   * zimmer.service.ts. RLS (0033_aufgabe.sql) erledigt Mandant (Ebene 1)
   * und Person (Ebene 3, nur fuer persoenliche Aufgaben) bereits auf
   * Datenbankebene; die Standort-Einschraenkung (Ebene 2) fuer
   * Zimmer-Aufgaben kommt hier dazu, weil sie einen Join ueber
   * benutzer_standort/zimmer braucht (siehe Kommentar in 0033_aufgabe.sql).
   */
  private async ladeListe(client: PoolClient, ctx: TenantContext, filter: AufgabeFilter): Promise<AufgabeEintrag[]> {
    const erlaubteStandorte = await ermittleErlaubteStandortIds(client, ctx.benutzerId);

    const bedingungen: string[] = [];
    const params: unknown[] = [];
    const param = (wert: unknown) => {
      params.push(wert);
      return `$${params.length}`;
    };

    if (erlaubteStandorte) {
      bedingungen.push(sichtbarkeitSql(param(erlaubteStandorte), param(ctx.benutzerId)));
    }
    if (filter.id) bedingungen.push(`a.id = ${param(filter.id)}`);
    if (filter.zimmerId) bedingungen.push(`a.zimmer_id = ${param(filter.zimmerId)}`);
    if (filter.standortId) bedingungen.push(`${ORT_STANDORT_SQL} = ${param(filter.standortId)}`);
    if (filter.zugewiesenAn) bedingungen.push(`a.zugewiesen_an = ${param(filter.zugewiesenAn)}`);
    if (filter.nurEigene) {
      const p = param(ctx.benutzerId);
      bedingungen.push(`(a.erstellt_von = ${p} OR a.zugewiesen_an = ${p})`);
    }
    if (filter.offen === true) bedingungen.push("a.erledigt_am IS NULL");
    if (filter.offen === false) bedingungen.push("a.erledigt_am IS NOT NULL");
    if (filter.faelligBis) bedingungen.push(`a.faellig_am <= ${param(filter.faelligBis)}`);
    // Fuer "Erledigt" im Zimmer-Panel: nur die juengere Vergangenheit, damit
    // die Liste eines Zimmers ueber die Jahre nicht unbegrenzt waechst.
    if (filter.erledigtSeit) bedingungen.push(`a.erledigt_am >= ${param(filter.erledigtSeit)}::date`);
    if (filter.prioritaet) bedingungen.push(`a.prioritaet = ${param(filter.prioritaet)}`);

    const where = bedingungen.length > 0 ? `WHERE ${bedingungen.join(" AND ")}` : "";
    // Faelligkeitslose Aufgaben landen bei beiden Sortierungen am Ende,
    // nicht am Anfang -- NULLS LAST ist bei ASC nicht der SQL-Standard.
    const orderBy =
      filter.sortierung === "prioritaet"
        ? "ORDER BY CASE a.prioritaet WHEN 'hoch' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, a.faellig_am ASC NULLS LAST, a.faellig_um ASC NULLS LAST"
        : "ORDER BY a.faellig_am ASC NULLS LAST, a.faellig_um ASC NULLS LAST, CASE a.prioritaet WHEN 'hoch' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END";

    const { rows } = await client.query(
      `
      SELECT
        a.id, a.titel, a.beschreibung, a.prioritaet, a.faellig_am,
        to_char(a.faellig_um, 'HH24:MI') AS faellig_um, a.wiederholung, a.wiederholung_intervall,
        a.standort_id AS eigener_standort_id, a.raum_id, r.name AS raum_name,
        a.zimmer_id, z.nummer AS zimmer_nummer, s.id AS standort_id, s.name AS standort_name,
        a.zugewiesen_an, zb.name AS zugewiesen_an_name,
        a.erstellt_von, eb.name AS erstellt_von_name,
        a.erledigt_am, ab.name AS erledigt_von_name,
        a.erstellt_am
      FROM aufgabe a
      ${ORT_JOINS_SQL}
      LEFT JOIN standort s ON s.id = ${ORT_STANDORT_SQL}
      LEFT JOIN benutzer zb ON zb.id = a.zugewiesen_an
      JOIN benutzer eb ON eb.id = a.erstellt_von
      LEFT JOIN benutzer ab ON ab.id = a.erledigt_von
      ${where}
      ${orderBy}
      `,
      params
    );
    // Einmal je Liste statt je Zeile: das Recht haengt nur an der Person.
    const darfKoordinieren = await this.rechte.hatRecht("aufgaben", "koordinieren");
    return rows.map((r) =>
      zuEintrag(r, darfKoordinieren || r.erstellt_von === ctx.benutzerId || r.zugewiesen_an === ctx.benutzerId)
    );
  }
}

function zuEintrag(r: any, darfBearbeiten: boolean): AufgabeEintrag {
  return {
    id: r.id,
    titel: r.titel,
    beschreibung: r.beschreibung,
    prioritaet: r.prioritaet,
    faelligAm: r.faellig_am,
    faelligUm: r.faellig_um,
    wiederholung: r.wiederholung,
    wiederholungIntervall: r.wiederholung_intervall,
    bezug: r.zimmer_id ? "zimmer" : r.raum_id ? "raum" : r.eigener_standort_id ? "einrichtung" : "persoenlich",
    zimmerId: r.zimmer_id,
    zimmerNummer: r.zimmer_nummer,
    raumId: r.raum_id,
    raumName: r.raum_name,
    standortId: r.standort_id,
    standortName: r.standort_name,
    zugewiesenAn: r.zugewiesen_an,
    zugewiesenAnName: r.zugewiesen_an_name,
    erstelltVon: r.erstellt_von,
    erstelltVonName: r.erstellt_von_name,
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
