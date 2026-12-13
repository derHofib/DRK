import { ForbiddenException, Injectable } from "@nestjs/common";
import { IM_TOPF_SQL } from "../aufgaben/aufgabe.service";
import { PoolClient } from "pg";
import { DatabaseService } from "../database/database.service";
import { requireTenantContext } from "../common/tenant-context";
import {
  ermittleErlaubteStandortIds,
  klientStandortBedingung,
  standortIdBedingung,
  standortIstErlaubt,
} from "../common/standort-restriction";
import { isoWoche } from "../common/iso-woche";
import { AufgabeBezug, AufgabePrioritaet, AufgabeWiederholung } from "../aufgaben/aufgabe.service";
import type { DashboardAufgabeDto } from "@zimmerakte/shared";
import { fuellePlatzhalter } from "@zimmerakte/shared";
import { RechteService } from "../rechte/rechte.service";
import { KlientNamen } from "../common/klient-namen";

/**
 * Schwellen fuer die beiden Hinweislisten -- Vorschlagswerte aus dem
 * Dashboard-Konzeptpapier, hier festgelegt statt (noch) einstellbar: fuer
 * den Anfang reicht ein sinnvoller fester Wert, eine Mandanteneinstellung
 * laesst sich jederzeit nachruesten, sobald sich in der Praxis zeigt, dass
 * er variieren muss.
 *
 * 90 Tage: ein Amt braucht fuer eine Verlaengerung oft Wochen; 30 Tage
 * Vorlauf waren zu knapp. Gleiche Stufen (90/60/30) wie die Aufgaben aus
 * migrations/0071 -- das Dashboard zeigt die Stufe, damit die Dringlichkeit
 * ohne Rechnen erkennbar ist.
 */
const KOSTENUEBERNAHME_BALD_ENDEND_TAGE = 90;
/**
 * 7 Tage: aus dem woechentlichen HZL-Rhythmus abgeleitet -- ein Klient
 * ohne Tagesbericht seit einer vollen Woche ist ein Fuersorge-Hinweis,
 * kein Alltagsrauschen.
 */
const TAGESBERICHT_SCHWELLE_TAGE = 7;
const LISTEN_LIMIT = 10;
/**
 * Die Kostenuebernahme-Kachel ist eine Uebersicht, keine Hinweisliste --
 * zehn Zeilen wie oben waeren zu wenig, um "alle" zu sehen. 300 deckt
 * jeden realistischen Traeger ab und begrenzt trotzdem die Antwort.
 */
const KOSTENUEBERSICHT_LIMIT = 300;

function stufeFuer(tage: number): 30 | 60 | 90 {
  return tage <= 30 ? 30 : tage <= 60 ? 60 : 90;
}

export interface DashboardDto {
  zimmer: { frei: number; gesamt: number; standorte: number };
  hzlWoche: { bezahlt: number; gesamt: number; isoJahr: number; isoWoche: number };
  offeneRechnungen: { anzahl: number; summeCent: number };
  offeneStornoantraege: { anzahl: number };
  mitarbeitende: { aktiv: number; gesamt: number; ausstehendeResets: number };
  kostenuebernahmenBaldEndend: {
    klientId: string;
    klientName: string;
    amt: string;
    bis: string;
    tageVerbleibend: number;
    stufeTage: 30 | 60 | 90;
  }[];
  /** null = kein Recht "Kostenübernahmen ansehen" -- die Kachel sagt das dann. */
  kostenuebersicht: KostenuebersichtEintrag[] | null;
  klientenOhneTagesbericht: {
    klientId: string;
    klientName: string;
    standortName: string;
    zimmerNummer: string;
    tageSeitLetztem: number | null;
  }[];
  /** Offene Aufgaben mit Ortsbezug (Einrichtung, Raum, Zimmer) ohne Zuweisung. */
  unzugewieseneZimmeraufgaben: DashboardAufgabeDto[];
  freieZimmer: {
    zimmerId: string;
    nummer: string;
    etage: string | null;
    standortName: string;
    freiePlaetze: number;
  }[];
  meineOffenenAufgaben: DashboardAufgabeDto[];
}

/**
 * Eine Zeile je Klient:in der Kachel "Kostenübernahmen" (Rückmeldung
 * 072e7194). amt === null heisst: wohnt aktuell hier, hat aber weder eine
 * laufende noch eine kommende Kostenuebernahme -- genau die Faelle, die eine
 * reine "laeuft bald aus"-Liste nie zeigen wuerde.
 */
export interface KostenuebersichtEintrag {
  klientId: string;
  klientName: string;
  standortName: string | null;
  zimmerNummer: string | null;
  amt: string | null;
  von: string | null;
  bis: string | null;
  /** Nur bei gesetztem "bis": Tage bis zum Ende (0 = endet heute). */
  tageVerbleibend: number | null;
}

@Injectable()
export class DashboardService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService,
  ) {}

  async ermitteln(standortId?: string): Promise<DashboardDto> {
    const { benutzerId } = requireTenantContext();
    // Vor withTenant: hatRecht() oeffnet eine eigene Verbindung. Die
    // Kachel ist der ganze Bestand mit Amt und Laufzeit -- das ist genau,
    // was das Recht "Kostenübernahmen ansehen" schuetzt (wie im Verlauf,
    // verlauf.service.ts: kein Seiteneingang an Rechten vorbei).
    const kuAnsehen = await this.rechte.hatRecht("kostenuebernahmen", "ansehen");
    return this.db.withTenant(async (client) => {
      let erlaubteStandorte = await ermittleErlaubteStandortIds(client, benutzerId);
      // Standort-Auswahl darf die bereits ermittelte Menge nur EINENGEN,
      // nie erweitern -- standortIstErlaubt() deckt in einer Pruefung sowohl
      // "existiert nicht" als auch "gehoert (per RLS) einem fremden
      // Mandanten" als auch "liegt ausserhalb der eigenen Zuordnung" ab.
      // Kein stiller Rueckfall auf "alle": eine ungueltige Auswahl ist ein
      // Fehler des Aufrufers, kein Anlass, mehr zu zeigen als angefragt.
      if (standortId) {
        if (!(await standortIstErlaubt(client, benutzerId, standortId))) {
          throw new ForbiddenException("Standort nicht gefunden oder nicht erlaubt.");
        }
        erlaubteStandorte = [standortId];
      }
      // Nacheinander statt Promise.all: alle Abfragen teilen sich denselben
      // PoolClient (eine Transaktion, siehe DatabaseService.withTenant), und
      // ein einzelner Client kann immer nur eine Abfrage gleichzeitig
      // ausfuehren -- gleichzeitig gestartet wuerden sie von pg nur intern
      // nacheinander abgearbeitet, aber mit einer Deprecation-Warnung (und ab
      // pg 9 einem Fehler) quittiert.
      const zimmer = await this.zimmerFrei(client, erlaubteStandorte);
      const hzlWoche = await this.hzlWoche(client, erlaubteStandorte);
      const offeneRechnungen = await this.offeneRechnungen(client, erlaubteStandorte);
      const offeneStornoantraege = await this.offeneStornoantraege(client, erlaubteStandorte);
      const mitarbeitende = await this.mitarbeitende(client, erlaubteStandorte);
      const kostenuebernahmenBaldEndend = await this.kostenuebernahmenBaldEndend(client, erlaubteStandorte);
      const kostenuebersicht = kuAnsehen ? await this.kostenuebersicht(client, erlaubteStandorte) : null;
      const klientenOhneTagesbericht = await this.klientenOhneTagesbericht(client, erlaubteStandorte);
      const unzugewieseneZimmeraufgaben = await this.unzugewieseneZimmeraufgaben(client, erlaubteStandorte);
      const freieZimmer = await this.freieZimmer(client, erlaubteStandorte);
      const meineOffenenAufgaben = await this.meineOffenenAufgaben(client, benutzerId);
      return {
        zimmer,
        hzlWoche,
        offeneRechnungen,
        offeneStornoantraege,
        mitarbeitende,
        kostenuebernahmenBaldEndend,
        kostenuebersicht,
        klientenOhneTagesbericht,
        unzugewieseneZimmeraufgaben,
        freieZimmer,
        meineOffenenAufgaben,
      };
    });
  }

  /**
   * "frei" zaehlt seit Migration 0032 freie PLAETZE, nicht freie Zimmer --
   * ein Zimmer mit Kapazitaet 3 und 2 Bewohnern traegt einen freien Platz
   * bei, nicht null. Ein einfacher LEFT JOIN auf belegung wuerde bei
   * mehreren Bewohnern pro Zimmer mehrere Zeilen je Zimmer liefern (falsch
   * gezaehlte Kapazitaet) -- die LATERAL-Subquery zaehlt deshalb je Zimmer
   * separat, bevor summiert wird.
   */
  async zimmerFrei(client: PoolClient, erlaubteStandorte: string[] | null) {
    const bedingungen = ["z.aktiv"];
    const params: unknown[] = [];
    if (erlaubteStandorte) {
      params.push(erlaubteStandorte);
      bedingungen.push(`z.standort_id = ANY($${params.length})`);
    }
    const { rows } = await client.query(
      `
      SELECT
        COALESCE(SUM(z.kapazitaet - belegte.anzahl), 0) AS frei,
        COALESCE(SUM(z.kapazitaet), 0) AS gesamt,
        count(DISTINCT z.standort_id) AS standorte
      FROM zimmer z
      LEFT JOIN LATERAL (
        SELECT count(*) AS anzahl FROM belegung b
        WHERE b.zimmer_id = z.id AND b.auszug IS NULL AND b.einzug <= CURRENT_DATE
      ) belegte ON true
      WHERE ${bedingungen.join(" AND ")}
      `,
      params
    );
    const r = rows[0];
    return { frei: Number(r.frei), gesamt: Number(r.gesamt), standorte: Number(r.standorte) };
  }

  /**
   * Konkrete Zimmer mit freien Plaetzen fuer die rechte Spalte der
   * Startseite -- die Zahl in der Lage-Leiste sagt nur "wie viele", wer
   * jemanden aufnehmen soll, braucht "welches". Zaehlung wie in zimmerFrei()
   * (nur bereits eingezogene Belegungen), Sortierung nach Standort und
   * Nummer, damit die Liste von Aufruf zu Aufruf stabil bleibt.
   */
  async freieZimmer(client: PoolClient, erlaubteStandorte: string[] | null) {
    const bedingungen = ["z.aktiv"];
    const params: unknown[] = [];
    if (erlaubteStandorte) {
      params.push(erlaubteStandorte);
      bedingungen.push(`z.standort_id = ANY($${params.length})`);
    }
    const { rows } = await client.query(
      `
      SELECT z.id, z.nummer, z.etage, s.name AS standort_name, (z.kapazitaet - belegte.anzahl) AS frei
      FROM zimmer z
      JOIN standort s ON s.id = z.standort_id
      JOIN LATERAL (
        SELECT count(*) AS anzahl FROM belegung b
        WHERE b.zimmer_id = z.id AND b.auszug IS NULL AND b.einzug <= CURRENT_DATE
      ) belegte ON true
      WHERE ${bedingungen.join(" AND ")} AND z.kapazitaet > belegte.anzahl
      ORDER BY s.name, z.nummer
      LIMIT ${LISTEN_LIMIT}
      `,
      params
    );
    return rows.map((r) => ({
      zimmerId: r.id,
      nummer: r.nummer,
      etage: r.etage ?? null,
      standortName: r.standort_name,
      freiePlaetze: Number(r.frei),
    }));
  }

  async hzlWoche(client: PoolClient, erlaubteStandorte: string[] | null) {
    const { jahr, woche } = isoWoche(new Date());
    const params: unknown[] = [jahr, woche];
    const standortBedingung = klientStandortBedingung(erlaubteStandorte, "k", params);
    const { rows } = await client.query(
      `
      SELECT
        count(*) FILTER (WHERE b.id IS NOT NULL) AS bezahlt,
        count(*) AS gesamt
      FROM klient k
      LEFT JOIN kassenbuchung b
        ON b.klient_id = k.id AND b.ist_hzl AND b.iso_jahr = $1 AND b.iso_woche = $2 AND NOT b.storniert
      WHERE k.hzl_rhythmus = 'woechentlich' AND k.anonymisiert_am IS NULL AND ${standortBedingung}
      `,
      params
    );
    const r = rows[0];
    return { bezahlt: Number(r.bezahlt), gesamt: Number(r.gesamt), isoJahr: jahr, isoWoche: woche };
  }

  async offeneRechnungen(client: PoolClient, erlaubteStandorte: string[] | null) {
    const params: unknown[] = [];
    const standortBedingung = klientStandortBedingung(erlaubteStandorte, "k", params);
    const { rows } = await client.query(
      `
      SELECT count(*) AS anzahl, COALESCE(sum(r.betrag_cent), 0) AS summe_cent
      FROM rechnung r
      JOIN klient k ON k.id = r.klient_id
      JOIN LATERAL (
        SELECT status FROM rechnung_statuswechsel WHERE rechnung_id = r.id ORDER BY lfd_nr DESC LIMIT 1
      ) sw ON true
      WHERE sw.status = 'beantragt' AND ${standortBedingung}
      `,
      params
    );
    const r = rows[0];
    return { anzahl: Number(r.anzahl), summeCent: Number(r.summe_cent) };
  }

  /**
   * Zaehlt Antraege auf Standort-Buchungen ODER Klienten-Buchungen -- eine
   * kassenbuchung hat immer genau eins von beiden (siehe Migration 0030),
   * dieselbe Bedingung wie in kassenbuchung.service.ts::findeAlle().
   */
  async offeneStornoantraege(client: PoolClient, erlaubteStandorte: string[] | null) {
    const params: unknown[] = [];
    const klientBed = klientStandortBedingung(erlaubteStandorte, "k", params);
    const standortBed = standortIdBedingung(erlaubteStandorte, "b.standort_id", params);
    const { rows } = await client.query(
      `
      SELECT count(*) AS anzahl
      FROM kassenbuchung_stornoantrag sa
      JOIN kassenbuchung b ON b.id = sa.kassenbuchung_id
      LEFT JOIN klient k ON k.id = b.klient_id
      WHERE sa.status = 'beantragt'
        AND ((b.klient_id IS NOT NULL AND ${klientBed}) OR (b.standort_id IS NOT NULL AND ${standortBed}))
      `,
      params
    );
    return { anzahl: Number(rows[0].anzahl) };
  }

  /**
   * Mitarbeitende sind traegerweit angelegt, nicht ueber eine offene
   * Belegung an einen Standort gebunden wie Klient:innen -- die
   * Einschraenkung laeuft deshalb direkt ueber benutzer_standort, analog zu
   * standortDesZimmersErlaubt() in zimmer.service.ts.
   */
  async mitarbeitende(client: PoolClient, erlaubteStandorte: string[] | null) {
    const bedingungen = ["true"];
    const params: unknown[] = [];
    if (erlaubteStandorte) {
      params.push(erlaubteStandorte);
      bedingungen.push(
        `EXISTS (SELECT 1 FROM benutzer_standort bs WHERE bs.benutzer_id = b.id AND bs.standort_id = ANY($${params.length}))`
      );
    }
    const { rows } = await client.query(
      `SELECT count(*) FILTER (WHERE b.aktiv) AS aktiv, count(*) AS gesamt FROM benutzer b WHERE ${bedingungen.join(" AND ")}`,
      params
    );
    const { rows: resetRows } = await client.query(
      "SELECT count(*) AS anzahl FROM benutzer_reset_token WHERE eingeloest_am IS NULL AND laeuft_ab_am > now()"
    );
    return {
      aktiv: Number(rows[0].aktiv),
      gesamt: Number(rows[0].gesamt),
      ausstehendeResets: Number(resetRows[0].anzahl),
    };
  }

  async kostenuebernahmenBaldEndend(
    client: PoolClient,
    erlaubteStandorte: string[] | null,
    tage: number = KOSTENUEBERNAHME_BALD_ENDEND_TAGE,
  ) {
    const params: unknown[] = [tage];
    const standortBedingung = klientStandortBedingung(erlaubteStandorte, "k", params);
    const { rows } = await client.query(
      `
      SELECT k.id AS klient_id, k.vorname, k.nachname, (SELECT bezeichnung FROM amt WHERE id = ko.amt_id) AS amt, ko.bis,
             (ko.bis - CURRENT_DATE) AS tage_verbleibend
      FROM kostenuebernahme ko
      JOIN klient k ON k.id = ko.klient_id
      WHERE ko.bis IS NOT NULL
        AND ko.bis BETWEEN CURRENT_DATE AND CURRENT_DATE + $1 * INTERVAL '1 day'
        AND k.anonymisiert_am IS NULL
        AND ${standortBedingung}
      ORDER BY ko.bis ASC
      LIMIT ${LISTEN_LIMIT}
      `,
      params
    );
    return rows.map((r) => ({
      klientId: r.klient_id,
      klientName: `${r.vorname} ${r.nachname}`,
      amt: r.amt,
      bis: r.bis,
      tageVerbleibend: Number(r.tage_verbleibend),
      stufeTage: stufeFuer(Number(r.tage_verbleibend)),
    }));
  }

  /**
   * Je Klient:in die MASSGEBLICHE Kostenuebernahme: die laufende, sonst die
   * naechste kommende (Verlaengerung schon bewilligt, beginnt aber erst).
   * Ueberlappungen schliesst die Datenbank aus (0013), "laufend" ist also
   * eindeutig; DISTINCT ON nimmt bei mehreren kommenden die frueheste.
   *
   * Aufgenommen wird, wer eine solche Kostenuebernahme hat ODER aktuell
   * wohnt -- letztere auch ohne, damit fehlende Bewilligungen auffallen.
   * Archivierte und anonymisierte Akten fehlen: dort gibt es nichts mehr
   * zu verlaengern. Die Standort-Sicht kommt wie ueberall aus
   * klientStandortBedingung (fail closed fuer Klient:innen ohne Belegung).
   */
  async kostenuebersicht(
    client: PoolClient,
    erlaubteStandorte: string[] | null,
  ): Promise<KostenuebersichtEintrag[]> {
    const params: unknown[] = [];
    const standortBedingung = klientStandortBedingung(erlaubteStandorte, "k", params);
    const { rows } = await client.query(
      `
      SELECT k.id AS klient_id, k.vorname, k.nachname,
             s.name AS standort_name, z.nummer AS zimmer_nummer,
             ko.amt, ko.von, ko.bis,
             (ko.bis - CURRENT_DATE) AS tage_verbleibend
      FROM klient k
      LEFT JOIN belegung bel ON bel.klient_id = k.id AND bel.auszug IS NULL AND bel.einzug <= CURRENT_DATE
      LEFT JOIN zimmer z ON z.id = bel.zimmer_id
      LEFT JOIN standort s ON s.id = z.standort_id
      LEFT JOIN LATERAL (
        SELECT (SELECT bezeichnung FROM amt WHERE id = kostenuebernahme.amt_id) AS amt, von, bis FROM kostenuebernahme
        WHERE klient_id = k.id AND (bis IS NULL OR bis >= CURRENT_DATE)
        ORDER BY von ASC
        LIMIT 1
      ) ko ON true
      WHERE k.anonymisiert_am IS NULL
        AND k.archiviert_am IS NULL
        AND (ko.amt IS NOT NULL OR bel.id IS NOT NULL)
        AND ${standortBedingung}
      ORDER BY (ko.amt IS NULL) DESC, ko.bis ASC NULLS LAST, k.nachname, k.vorname
      LIMIT ${KOSTENUEBERSICHT_LIMIT}
      `,
      params
    );
    return rows.map((r) => ({
      klientId: r.klient_id,
      klientName: `${r.vorname} ${r.nachname}`,
      standortName: r.standort_name ?? null,
      zimmerNummer: r.zimmer_nummer ?? null,
      amt: r.amt ?? null,
      von: r.von ?? null,
      bis: r.bis ?? null,
      tageVerbleibend: r.tage_verbleibend === null ? null : Number(r.tage_verbleibend),
    }));
  }

  /**
   * Nur aktuell wohnhafte Klient:innen (offene Belegung) -- wer schon
   * ausgezogen ist, braucht keinen weiteren Tagesbericht mehr.
   */
  async klientenOhneTagesbericht(
    client: PoolClient,
    erlaubteStandorte: string[] | null,
    schwelleTage: number = TAGESBERICHT_SCHWELLE_TAGE,
  ) {
    const params: unknown[] = [schwelleTage];
    const bedingungen = ["k.anonymisiert_am IS NULL"];
    if (erlaubteStandorte) {
      params.push(erlaubteStandorte);
      bedingungen.push(`z.standort_id = ANY($${params.length})`);
    }
    const { rows } = await client.query(
      `
      SELECT k.id AS klient_id, k.vorname, k.nachname, s.name AS standort_name, z.nummer,
             MAX(t.datum) AS letzter_bericht
      FROM klient k
      JOIN belegung bel ON bel.klient_id = k.id AND bel.auszug IS NULL AND bel.einzug <= CURRENT_DATE
      JOIN zimmer z ON z.id = bel.zimmer_id
      JOIN standort s ON s.id = z.standort_id
      LEFT JOIN tagesbericht t ON t.klient_id = k.id
      WHERE ${bedingungen.join(" AND ")}
      GROUP BY k.id, k.vorname, k.nachname, s.name, z.nummer
      HAVING MAX(t.datum) IS NULL OR MAX(t.datum) <= CURRENT_DATE - $1 * INTERVAL '1 day'
      ORDER BY letzter_bericht ASC NULLS FIRST
      LIMIT ${LISTEN_LIMIT}
      `,
      params
    );
    return rows.map((r) => ({
      klientId: r.klient_id,
      klientName: `${r.vorname} ${r.nachname}`,
      standortName: r.standort_name,
      zimmerNummer: r.nummer,
      tageSeitLetztem: r.letzter_bericht
        ? Math.floor((Date.now() - new Date(r.letzter_bericht).getTime()) / 86_400_000)
        : null,
    }));
  }

  /**
   * Offene Zimmer-Aufgaben ohne Zuweisung -- der Standort-Filter greift
   * hier genau wie in aufgabe.service.ts (ladeListe()): RLS laesst
   * Zimmer-Aufgaben immer durch, die eigentliche Standort-Schranke sitzt
   * im Anwendungscode, weil sie einen Join ueber zimmer/standort braucht.
   */
  async unzugewieseneZimmeraufgaben(client: PoolClient, erlaubteStandorte: string[] | null) {
    // Seit 0089 auch Aufgaben an Einrichtung und Gemeinschaftsraum: "offen
    // und niemand kuemmert sich" gilt fuer den kaputten Herd genauso.
    const bedingungen = [
      "a.erledigt_am IS NULL",
      // Kachel "Im Topf" (0101): dieselbe Bedingung wie der Reiter.
      IM_TOPF_SQL,
      "s.id IS NOT NULL",
    ];
    const params: unknown[] = [];
    if (erlaubteStandorte) {
      params.push(erlaubteStandorte);
      bedingungen.push(`s.id = ANY($${params.length})`);
    }
    const { rows } = await client.query(
      `
      SELECT ${AUFGABE_ORT_SPALTEN}
      FROM aufgabe a
      ${AUFGABE_ORT_JOINS}
      WHERE ${bedingungen.join(" AND ")}
      ORDER BY a.faellig_am ASC NULLS LAST
      LIMIT ${LISTEN_LIMIT}
      `,
      params
    );
    return zuDashboardAufgaben(client, rows);
  }

  /**
   * Aufgaben, fuer die die eigene Person (mit) zustaendig ist -- kein
   * Standort-Filter, richtet sich rein nach der Zustaendigkeit, gleiches
   * Prinzip wie die Zahl am Menuepunkt (aufgabe.service.ts::zaehleOffene()).
   */
  async meineOffenenAufgaben(client: PoolClient, benutzerId: string) {
    const { rows } = await client.query(
      `
      SELECT ${AUFGABE_ORT_SPALTEN}
      FROM aufgabe a
      ${AUFGABE_ORT_JOINS}
      WHERE a.erledigt_am IS NULL
        AND EXISTS (SELECT 1 FROM aufgabe_zustaendig az WHERE az.aufgabe_id = a.id AND az.benutzer_id = $1)
      ORDER BY a.faellig_am ASC NULLS LAST, a.faellig_um ASC NULLS LAST
      LIMIT ${LISTEN_LIMIT}
      `,
      [benutzerId]
    );
    return zuDashboardAufgaben(client, rows);
  }
}

// Ort einer Aufgabe auf jeder Ebene (0089, 0096); Standort bei Raum, Zimmer
// und Klient:in abgeleitet -- dieselbe Ableitung wie in aufgabe.service.ts.
const AUFGABE_ORT_SPALTEN = `a.id, a.titel, a.prioritaet, a.faellig_am, to_char(a.faellig_um, 'HH24:MI') AS faellig_um,
       a.wiederholung, z.nummer AS zimmer_nummer, r.name AS raum_name, s.name AS standort_name,
       a.klient_id, k.vorname AS klient_vorname, k.nachname AS klient_nachname,
       (SELECT rf.stichtag FROM aufgabe_regel_fall rf WHERE rf.id = a.regel_fall_id) AS regel_stichtag,
       (SELECT pf.name FROM aufgabe_regel_fall rf JOIN benutzer pf ON pf.id = rf.person_id WHERE rf.id = a.regel_fall_id) AS regel_person_name,
       ARRAY(SELECT zb.name FROM aufgabe_zustaendig az2 JOIN benutzer zb ON zb.id = az2.benutzer_id
             WHERE az2.aufgabe_id = a.id ORDER BY zb.name) AS zustaendige_namen,
       CASE WHEN a.zimmer_id IS NOT NULL THEN 'zimmer' WHEN a.raum_id IS NOT NULL THEN 'raum'
            WHEN a.standort_id IS NOT NULL THEN 'einrichtung' WHEN a.klient_id IS NOT NULL THEN 'klient'
            ELSE 'persoenlich' END AS bezug`;
const AUFGABE_ORT_JOINS = `LEFT JOIN zimmer z ON z.id = a.zimmer_id
      LEFT JOIN standort_raum r ON r.id = a.raum_id
      LEFT JOIN LATERAL (
        SELECT kbz.standort_id FROM belegung kbb JOIN zimmer kbz ON kbz.id = kbb.zimmer_id
        WHERE kbb.klient_id = a.klient_id
        ORDER BY (kbb.auszug IS NULL AND kbb.einzug <= CURRENT_DATE) DESC, kbb.einzug DESC
        LIMIT 1
      ) kb ON a.klient_id IS NOT NULL
      LEFT JOIN standort s ON s.id = COALESCE(a.standort_id, r.standort_id, z.standort_id, kb.standort_id)
      LEFT JOIN klient k ON k.id = a.klient_id`;

async function zuDashboardAufgaben(client: PoolClient, rows: any[]): Promise<DashboardAufgabeDto[]> {
  const namen = new KlientNamen(client, { art: "benutzer", id: requireTenantContext().benutzerId });
  const out: DashboardAufgabeDto[] = [];
  for (const r of rows) {
    const klientName = r.klient_id ? await namen.name(r.klient_id, r.klient_vorname, r.klient_nachname) : null;
    out.push({
      id: r.id,
      // Platzhalter wie in aufgabe.service.ts (0097) beim Lesen fuellen.
      titel: fuellePlatzhalter(r.titel, {
        klient: klientName,
        datum: r.regel_stichtag,
        einrichtung: r.standort_name,
        person: r.regel_person_name,
      }),
      bezug: r.bezug as AufgabeBezug,
      standortName: r.standort_name,
      zimmerNummer: r.zimmer_nummer,
      raumName: r.raum_name,
      klientName,
      prioritaet: r.prioritaet as AufgabePrioritaet,
      faelligAm: r.faellig_am,
      faelligUm: r.faellig_um,
      wiederholung: r.wiederholung as AufgabeWiederholung | null,
      zustaendigeNamen: r.zustaendige_namen,
    });
  }
  return out;
}
