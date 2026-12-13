import { Injectable } from "@nestjs/common";
import { PoolClient } from "pg";
import {
  DIAGRAMM_REIHEN_HOECHSTENS,
  DIAGRAMM_SCHRITT,
  KENNZAHLEN,
  type DiagrammDatenDto,
  type DiagrammEinstellung,
  type DiagrammReihe,
  type DiagrammSchritt,
  type DiagrammZeitraum,
} from "@zimmerakte/shared";
import { heuteBerlin } from "../common/heute";
import { ORT_JOINS_SQL, ORT_STANDORT_SQL } from "../aufgaben/aufgabe.service";

/** Standorte eines Widgets; null = alle, die das Konto sehen darf (dann ohnehin alle des Traegers). */
type Bereich = string[] | null;

interface Schritte {
  schritt: DiagrammSchritt;
  von: string[];
  bis: string[];
}

const tag = (d: Date) => d.toISOString().slice(0, 10);
const utc = (iso: string) => {
  const [j, m, t] = iso.split("-").map(Number);
  return new Date(Date.UTC(j, m - 1, t));
};
const plusTage = (iso: string, n: number) => {
  const d = utc(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return tag(d);
};
const minusJahr = (iso: string) => {
  const d = utc(iso);
  d.setUTCFullYear(d.getUTCFullYear() - 1);
  return tag(d);
};

/**
 * Die Schritte eines Zeitraums, jeweils Beginn und Ende (beide einschliesslich).
 * Der letzte Schritt endet heute, auch wenn Woche oder Monat noch laufen --
 * ein Stand "am Monatsende" in der Zukunft gibt es noch nicht.
 */
export function schritteFuer(zeitraum: DiagrammZeitraum, heute = heuteBerlin()): Schritte {
  const schritt = DIAGRAMM_SCHRITT[zeitraum];
  const von: string[] = [];
  if (schritt === "tag") {
    for (let i = 29; i >= 0; i--) von.push(plusTage(heute, -i));
  } else if (schritt === "woche") {
    const d = utc(heute);
    const montag = plusTage(heute, -((d.getUTCDay() + 6) % 7));
    for (let i = 12; i >= 0; i--) von.push(plusTage(montag, -7 * i));
  } else {
    const d = utc(heute);
    const anzahl = zeitraum === "jahr" ? d.getUTCMonth() + 1 : 12;
    for (let i = anzahl - 1; i >= 0; i--) von.push(tag(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1))));
  }
  const bis = von.map((v, i) => (i < von.length - 1 ? plusTage(von[i + 1], -1) : heute));
  return { schritt, von, bis };
}

/** Zeile je Schritt (i) und Haus mit einem oder zwei Werten (z. B. belegt/plaetze). */
interface Zeile {
  i: number;
  standort_id: string | null;
  a: string | number;
  b?: string | number;
}

/**
 * Kennzahlen fuer das Widget "Diagramm" (Konzept Dashboard, Stufe 2).
 *
 * Grundsaetze, die hier durchgesetzt werden:
 *  - Nur Summen. Keine Abfrage gruppiert nach Klient:in, und die Teile eines
 *    Stands sind Haeuser, Personen aus dem Team, Aemter oder feste Stufen.
 *  - Verlaeufe werden aus vorhandenen Zeilen abgeleitet (Einzug/Auszug,
 *    Buchungsdatum, Erledigt-Datum, Berichtsdatum) -- es gibt keine Tabelle
 *    mit Tageswerten, die neben der Wahrheit herlaufen koennte.
 *  - Der Bereich (Standorte) kommt fertig geschnitten aus StartseiteService
 *    und ist nie groesser als die Standort-Sicht. Das Recht der Kennzahl
 *    prueft der Aufrufer, bevor er hier etwas anfragt.
 *  - Kein WHERE mandant_id: RLS (CLAUDE.md, Regel 2).
 */
@Injectable()
export class DiagrammService {
  async berechnen(client: PoolClient, e: DiagrammEinstellung, bereich: Bereich, jePersonErlaubt: boolean): Promise<DiagrammDatenDto> {
    const k = KENNZAHLEN[e.kennzahl];
    const form = k.form(e.art);
    const aufteilung = e.aufteilung ?? k.aufteilungen[0];
    const basis = {
      kennzahl: e.kennzahl,
      einheit: k.einheit,
      form,
      vorjahr: null,
      gesamt: null,
    } as const;
    if (bereich !== null && bereich.length === 0) {
      return { ...basis, schritt: null, kategorien: [], reihen: [] };
    }

    if (form === "stand") {
      switch (e.kennzahl) {
        case "auslastung":
          return {
            ...basis,
            schritt: null,
            ...(await this.auslastungStand(client, bereich, aufteilung === "haus")),
          };
        case "aufgabenOffen":
          return {
            ...basis,
            schritt: null,
            ...(await this.aufgabenOffen(client, bereich, aufteilung === "person" && jePersonErlaubt ? "person" : aufteilung)),
          };
        case "kostenuebernahmenAmt":
          return {
            ...basis,
            schritt: null,
            ...(await this.kuNachAmt(client, bereich)),
          };
        case "kostenuebernahmenRest":
          return {
            ...basis,
            schritt: null,
            ...(await this.kuNachRest(client, bereich)),
          };
        default:
          return { ...basis, schritt: null, kategorien: [], reihen: [] };
      }
    }

    const s = schritteFuer(e.zeitraum ?? "12m");
    const jeHaus = aufteilung === "haus";
    const reihen = await this.verlauf(client, e.kennzahl, s, bereich, jeHaus);
    // Vorjahr nur ohne Aufteilung: eine gestrichelte Linie je Haus waeren
    // acht Linien -- das liest niemand mehr.
    let vorjahr: number[] | null = null;
    if (e.vorjahr && !jeHaus && reihen.length === 1) {
      const alt = {
        schritt: s.schritt,
        von: s.von.map(minusJahr),
        bis: s.bis.map(minusJahr),
      };
      vorjahr = (await this.verlauf(client, e.kennzahl, alt, bereich, false))[0]?.werte ?? null;
    }
    return { ...basis, schritt: s.schritt, kategorien: s.von, reihen, vorjahr };
  }

  // -------------------------------------------------------------------------
  // Verlaeufe
  // -------------------------------------------------------------------------

  private async verlauf(
    client: PoolClient,
    kennzahl: DiagrammEinstellung["kennzahl"],
    s: Schritte,
    bereich: Bereich,
    jeHaus: boolean,
  ): Promise<DiagrammReihe[]> {
    const params: unknown[] = [s.von.map((_, i) => i), s.von, s.bis];
    const schritteSql = "WITH s AS (SELECT * FROM unnest($1::int[], $2::date[], $3::date[]) AS t(i, von, bis))";
    const filter = (spalte: string) => {
      if (bereich === null) return `${spalte} IS NOT NULL`;
      params.push(bereich);
      return `${spalte} = ANY($${params.length}::uuid[])`;
    };
    const n = s.von.length;

    switch (kennzahl) {
      case "auslastung": {
        // Die Kapazitaet eines Zimmers ist nicht historisiert; es gilt der
        // heutige Bestand aktiver Zimmer. Belegt ist, wer am Ende des
        // Schritts eingezogen und noch nicht ausgezogen war.
        const { rows } = await client.query<Zeile>(
          `${schritteSql}
           SELECT s.i, z.standort_id,
                  count(b.id)::int AS a,
                  (SELECT COALESCE(sum(z2.kapazitaet), 0) FROM zimmer z2 WHERE z2.aktiv AND z2.standort_id = z.standort_id)::int AS b
           FROM s CROSS JOIN zimmer z
           LEFT JOIN belegung b ON b.zimmer_id = z.id AND b.einzug <= s.bis AND (b.auszug IS NULL OR b.auszug > s.bis)
           WHERE z.aktiv AND ${filter("z.standort_id")}
           GROUP BY s.i, z.standort_id`,
          params,
        );
        return this.reihen(client, rows, n, jeHaus, "Auslastung", (a, b) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0));
      }
      case "einAuszuege": {
        const { rows } = await client.query<Zeile>(
          `${schritteSql}
           SELECT s.i, NULL::uuid AS standort_id,
                  count(*) FILTER (WHERE b.einzug BETWEEN s.von AND s.bis)::int AS a,
                  count(*) FILTER (WHERE b.auszug BETWEEN s.von AND s.bis)::int AS b
           FROM s JOIN belegung b ON b.einzug <= s.bis AND (b.auszug IS NULL OR b.auszug >= s.von)
           JOIN zimmer z ON z.id = b.zimmer_id
           WHERE ${filter("z.standort_id")}
           GROUP BY s.i`,
          params,
        );
        const ein = new Array(n).fill(0);
        const aus = new Array(n).fill(0);
        for (const r of rows) {
          ein[r.i] = Number(r.a);
          aus[r.i] = Number(r.b);
        }
        return [
          { name: "Einzüge", werte: ein },
          { name: "Auszüge", werte: aus },
        ];
      }
      case "kassenstand": {
        // Haus-Kasse: Buchungen mit Standort und ohne Hauskonto (0095:
        // hauskonto_art_id NULL = Bargeld des Hauses). Klientengelder gehoeren
        // den Menschen, nicht dem Haus, und zaehlen deshalb nicht mit.
        const { rows } = await client.query<Zeile>(
          `${schritteSql}
           SELECT s.i, kb.standort_id, COALESCE(sum(kb.betrag_cent), 0)::bigint AS a
           FROM s JOIN kassenbuchung kb ON kb.datum <= s.bis AND NOT kb.storniert AND kb.hauskonto_art_id IS NULL
           WHERE ${filter("kb.standort_id")}
           GROUP BY s.i, kb.standort_id`,
          params,
        );
        return this.reihen(client, rows, n, jeHaus, "Kassenstand", (a) => a);
      }
      case "kasseBewegung": {
        const { rows } = await client.query<Zeile>(
          `${schritteSql}
           SELECT s.i, NULL::uuid AS standort_id,
                  COALESCE(sum(kb.betrag_cent) FILTER (WHERE kb.betrag_cent > 0), 0)::bigint AS a,
                  COALESCE(-sum(kb.betrag_cent) FILTER (WHERE kb.betrag_cent < 0), 0)::bigint AS b
           FROM s JOIN kassenbuchung kb ON kb.datum BETWEEN s.von AND s.bis AND NOT kb.storniert AND kb.hauskonto_art_id IS NULL
           WHERE ${filter("kb.standort_id")}
           GROUP BY s.i`,
          params,
        );
        const ein = new Array(n).fill(0);
        const aus = new Array(n).fill(0);
        for (const r of rows) {
          ein[r.i] = Number(r.a);
          aus[r.i] = Number(r.b);
        }
        return [
          { name: "Einnahmen", werte: ein },
          { name: "Ausgaben", werte: aus },
        ];
      }
      case "aufgabenErledigt": {
        // Nur Aufgaben mit Ort: persoenliche Aufgaben anderer gehen niemanden
        // etwas an, auch nicht als Zahl (wie "Aufgaben im Haus").
        const { rows } = await client.query<Zeile>(
          `${schritteSql}
           SELECT s.i, ${ORT_STANDORT_SQL} AS standort_id, count(*)::int AS a
           FROM s JOIN aufgabe a ON (a.erledigt_am AT TIME ZONE 'Europe/Berlin')::date BETWEEN s.von AND s.bis
           ${ORT_JOINS_SQL}
           WHERE ${filter(ORT_STANDORT_SQL)}
           GROUP BY s.i, ${ORT_STANDORT_SQL}`,
          params,
        );
        return this.reihen(client, rows, n, jeHaus, "Erledigt", (a) => a);
      }
      case "tagesberichte": {
        // Haus = wo die Person am Tag des Berichts wohnte.
        const { rows } = await client.query<Zeile>(
          `${schritteSql}
           SELECT s.i, z.standort_id, count(DISTINCT t.id)::int AS a
           FROM s JOIN tagesbericht t ON t.datum BETWEEN s.von AND s.bis
           JOIN belegung b ON b.klient_id = t.klient_id AND b.einzug <= t.datum AND (b.auszug IS NULL OR b.auszug >= t.datum)
           JOIN zimmer z ON z.id = b.zimmer_id
           WHERE ${filter("z.standort_id")}
           GROUP BY s.i, z.standort_id`,
          params,
        );
        return this.reihen(client, rows, n, jeHaus, "Tagesberichte", (a) => a);
      }
      default:
        return [];
    }
  }

  /**
   * Fasst Zeilen je Schritt und Haus zu Reihen. Ohne Aufteilung eine Reihe;
   * je Haus hoechstens vier, der Rest wird zu "Übrige" -- bei Prozenten aus
   * den Summen gerechnet, nicht als Mittel der Prozente.
   */
  private async reihen(
    client: PoolClient,
    rows: Zeile[],
    n: number,
    jeHaus: boolean,
    name: string,
    wert: (a: number, b: number) => number,
  ): Promise<DiagrammReihe[]> {
    const summe = (auswahl: (r: Zeile) => boolean) => {
      const a = new Array(n).fill(0);
      const b = new Array(n).fill(0);
      for (const r of rows) {
        if (!auswahl(r)) continue;
        a[r.i] += Number(r.a);
        b[r.i] += Number(r.b ?? 0);
      }
      return a.map((x, i) => wert(x, b[i]));
    };
    if (!jeHaus) return [{ name, werte: summe(() => true) }];

    const ids = [...new Set(rows.map((r) => r.standort_id).filter((x): x is string => !!x))];
    if (ids.length === 0) return [{ name, werte: new Array(n).fill(0) }];
    const { rows: namen } = await client.query<{ id: string; name: string }>("SELECT id, name FROM standort WHERE id = ANY($1)", [ids]);
    const groesse = (id: string) => rows.filter((r) => r.standort_id === id).reduce((s, r) => s + Number(r.b ?? r.a), 0);
    // Groesste Haeuser zuerst, gleich grosse nach Namen.
    const sortiert = ids.sort(
      (x, y) => groesse(y) - groesse(x) || (namen.find((h) => h.id === x)?.name ?? "").localeCompare(namen.find((h) => h.id === y)?.name ?? "", "de"),
    );
    // Welche Haeuser einzeln stehen, entscheidet die Groesse; ihre Reihenfolge
    // (und damit ihre Farbe) der Name. So hat Haus Linde in jedem Diagramm
    // derselben Seite dieselbe Farbe -- Farbe folgt dem Haus, nicht dem Rang.
    const hausName = (id: string) => namen.find((h) => h.id === id)?.name ?? "";
    const zeigen = (sortiert.length > DIAGRAMM_REIHEN_HOECHSTENS ? sortiert.slice(0, DIAGRAMM_REIHEN_HOECHSTENS - 1) : [...sortiert]).sort((x, y) =>
      hausName(x).localeCompare(hausName(y), "de"),
    );
    const ergebnis: DiagrammReihe[] = zeigen.map((id) => ({
      name: namen.find((h) => h.id === id)?.name ?? "Haus",
      werte: summe((r) => r.standort_id === id),
    }));
    if (zeigen.length < sortiert.length) {
      const rest = new Set(sortiert.slice(zeigen.length));
      ergebnis.push({
        name: "Übrige",
        werte: summe((r) => !!r.standort_id && rest.has(r.standort_id)),
        uebrige: true,
      });
    }
    return ergebnis;
  }

  // -------------------------------------------------------------------------
  // Stand von heute
  // -------------------------------------------------------------------------

  private async auslastungStand(client: PoolClient, bereich: Bereich, jeHaus: boolean) {
    const params: unknown[] = [];
    let filter = "TRUE";
    if (bereich !== null) {
      params.push(bereich);
      filter = "z.standort_id = ANY($1::uuid[])";
    }
    const { rows } = await client.query<{
      name: string;
      plaetze: number;
      belegt: number;
    }>(
      `SELECT s.name, sum(z.kapazitaet)::int AS plaetze,
              sum((SELECT count(*) FROM belegung b WHERE b.zimmer_id = z.id AND b.einzug <= CURRENT_DATE AND (b.auszug IS NULL OR b.auszug > CURRENT_DATE)))::int AS belegt
       FROM zimmer z JOIN standort s ON s.id = z.standort_id
       WHERE z.aktiv AND ${filter}
       GROUP BY s.id, s.name ORDER BY s.name`,
      params,
    );
    const teile = jeHaus
      ? rows
      : [
          {
            name: "Alle Häuser",
            plaetze: rows.reduce((x, r) => x + r.plaetze, 0),
            belegt: rows.reduce((x, r) => x + r.belegt, 0),
          },
        ];
    return {
      // Ein Zimmer kann ueberbelegt sein (Vier-Augen-Freigabe Kapazitaet):
      // "frei" dann 0, nicht negativ.
      kategorien: teile.map((t) => t.name),
      reihen: [
        { name: "Belegt", werte: teile.map((t) => t.belegt) },
        {
          name: "Frei",
          werte: teile.map((t) => Math.max(0, t.plaetze - t.belegt)),
          leer: true,
        },
      ],
      gesamt: teile.map((t) => t.plaetze),
    };
  }

  private async aufgabenOffen(client: PoolClient, bereich: Bereich, aufteilung: string) {
    const params: unknown[] = [heuteBerlin()];
    let filter = `${ORT_STANDORT_SQL} IS NOT NULL`;
    if (bereich !== null) {
      params.push(bereich);
      filter = `${ORT_STANDORT_SQL} = ANY($2::uuid[])`;
    }
    const offen = `SELECT a.id, a.faellig_am, ${ORT_STANDORT_SQL} AS standort_id FROM aufgabe a ${ORT_JOINS_SQL}
                   WHERE a.erledigt_am IS NULL AND a.entfallen_am IS NULL AND ${filter}`;
    let rows: { name: string; ueber: number; rest: number }[];
    if (aufteilung === "person") {
      // Eine gemeinsame Aufgabe zaehlt bei jeder zustaendigen Person (wie "Aufgaben im Haus").
      rows = (
        await client.query(
          `WITH o AS (${offen})
           SELECT COALESCE(b.name, 'Ohne Zuständige') AS name,
                  count(*) FILTER (WHERE o.faellig_am < $1::date)::int AS ueber,
                  count(*) FILTER (WHERE o.faellig_am IS NULL OR o.faellig_am >= $1::date)::int AS rest
           FROM o LEFT JOIN aufgabe_zustaendig az ON az.aufgabe_id = o.id LEFT JOIN benutzer b ON b.id = az.benutzer_id
           GROUP BY b.name ORDER BY count(*) DESC, b.name`,
          params,
        )
      ).rows;
    } else {
      rows = (
        await client.query(
          `WITH o AS (${offen})
           SELECT ${aufteilung === "haus" ? "s.name" : "'Alle Häuser'"} AS name,
                  count(*) FILTER (WHERE o.faellig_am < $1::date)::int AS ueber,
                  count(*) FILTER (WHERE o.faellig_am IS NULL OR o.faellig_am >= $1::date)::int AS rest
           FROM o JOIN standort s ON s.id = o.standort_id
           GROUP BY 1 ORDER BY count(*) DESC, 1`,
          params,
        )
      ).rows;
    }
    const gekappt = kappen(rows, 8, (a, b) => ({
      name: "Übrige",
      ueber: a.ueber + b.ueber,
      rest: a.rest + b.rest,
    }));
    return {
      kategorien: gekappt.map((r) => r.name),
      reihen: [
        { name: "Überfällig", werte: gekappt.map((r) => r.ueber) },
        { name: "Noch nicht fällig", werte: gekappt.map((r) => r.rest) },
      ],
    };
  }

  /** Bewohner:innen von heute mit laufender Kostenuebernahme. */
  private kuSql(bereich: Bereich, params: unknown[]): string {
    let filter = "TRUE";
    if (bereich !== null) {
      params.push(bereich);
      filter = `z.standort_id = ANY($${params.length}::uuid[])`;
    }
    return `SELECT (SELECT bezeichnung FROM amt WHERE id = ku.amt_id) AS amt, ku.bis FROM kostenuebernahme ku
            WHERE ku.von <= CURRENT_DATE AND (ku.bis IS NULL OR ku.bis >= CURRENT_DATE)
              AND EXISTS (SELECT 1 FROM belegung b JOIN zimmer z ON z.id = b.zimmer_id
                          WHERE b.klient_id = ku.klient_id AND b.einzug <= CURRENT_DATE
                            AND (b.auszug IS NULL OR b.auszug > CURRENT_DATE) AND ${filter})`;
  }

  private async kuNachAmt(client: PoolClient, bereich: Bereich) {
    const params: unknown[] = [];
    const { rows } = await client.query<{ name: string; anzahl: number }>(
      `SELECT amt AS name, count(*)::int AS anzahl FROM (${this.kuSql(bereich, params)}) x GROUP BY amt ORDER BY count(*) DESC, amt`,
      params,
    );
    // Ring hoechstens fuenf Teile: vier Aemter in Reihenfarben, ab dem
    // fuenften alles zusammen als graues "Übrige" -- eine fuenfte Farbe gibt es nicht.
    const gekappt =
      rows.length <= DIAGRAMM_REIHEN_HOECHSTENS
        ? rows
        : [...rows.slice(0, DIAGRAMM_REIHEN_HOECHSTENS), { name: "Übrige", anzahl: rows.slice(DIAGRAMM_REIHEN_HOECHSTENS).reduce((x, r) => x + r.anzahl, 0) }];
    return {
      kategorien: gekappt.map((r) => r.name),
      reihen: [{ name: "Kostenübernahmen", werte: gekappt.map((r) => r.anzahl) }],
    };
  }

  private async kuNachRest(client: PoolClient, bereich: Bereich) {
    const params: unknown[] = [];
    const { rows } = await client.query<{
      s30: number;
      s90: number;
      s180: number;
      mehr: number;
      offen: number;
    }>(
      `SELECT count(*) FILTER (WHERE bis - CURRENT_DATE <= 30)::int AS s30,
              count(*) FILTER (WHERE bis - CURRENT_DATE BETWEEN 31 AND 90)::int AS s90,
              count(*) FILTER (WHERE bis - CURRENT_DATE BETWEEN 91 AND 180)::int AS s180,
              count(*) FILTER (WHERE bis - CURRENT_DATE > 180)::int AS mehr,
              count(*) FILTER (WHERE bis IS NULL)::int AS offen
       FROM (${this.kuSql(bereich, params)}) x`,
      params,
    );
    const r = rows[0];
    return {
      kategorien: ["bis 30 Tage", "31 bis 90 Tage", "91 bis 180 Tage", "über 180 Tage", "unbefristet"],
      reihen: [
        {
          name: "Kostenübernahmen",
          werte: [r.s30, r.s90, r.s180, r.mehr, r.offen],
        },
      ],
    };
  }
}

/** Hoechstens `max` Eintraege; der Rest wird zu einem Sammeleintrag. */
function kappen<T>(liste: T[], max: number, zusammen: (a: T, b: T) => T): T[] {
  if (liste.length <= max) return liste;
  const kopf = liste.slice(0, max - 1);
  return [...kopf, liste.slice(max - 1).reduce(zusammen)];
}
