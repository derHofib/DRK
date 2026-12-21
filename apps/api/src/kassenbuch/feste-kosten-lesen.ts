import type { PoolClient } from "pg";
import {
  festeKostenCent,
  prozentText,
  verwendungVonTyp,
  type AuszahlungsregelDto,
  type FesteKostenArt,
  type FesteKostenGiltFuer,
  type FesteKostenImMonatDto,
  type FesteKostenPersonDto,
  type KassenbuchVerwendung,
} from "@zimmerakte/shared";
import { euro } from "../buchhaltung/datev-pdf";

/**
 * Feste Kosten (Migration 0116): welche Abzuege in einem Monat bei einer
 * Person wirken. Alles wird beim Lesen abgeleitet (Regel 4) -- aus Position,
 * Betrag des Traegers oder Hauses und dem Eintrag der Person. Aendert der
 * Traeger einen Betrag ab einem Monat, wirkt er dadurch ohne weiteres Zutun
 * bei allen, die den Standard nutzen (Entscheidung Dennis 19.12.2026).
 */

export interface FesteKostenPosition {
  id: string;
  typId: string;
  typBezeichnung: string;
  verwendung: KassenbuchVerwendung;
  hauskontoBezeichnung: string | null;
  giltFuer: FesteKostenGiltFuer;
  standortIds: Set<string>;
  ohneRegel: boolean;
  aktiv: boolean;
}

export interface FesteKostenBetragRoh {
  festeKostenId: string;
  standortId: string | null;
  giltAb: string;
  art: FesteKostenArt;
  betragCent: number | null;
  prozentBp: number | null;
}

export interface FesteKostenStamm {
  positionen: FesteKostenPosition[];
  betraege: FesteKostenBetragRoh[];
}

export interface HausImMonat {
  standortId: string | null;
  standortName: string | null;
  /** Hat die Person in diesem Monat ein Zimmer (Belegung ueberschneidet den Monat)? */
  belegt: boolean;
  /** Einzug, wenn er in diesem Monat liegt -- ab dann wird ohne Regel abgezogen. */
  einzugImMonat: string | null;
}

export interface AbzugImMonat {
  typId: string;
  typBezeichnung: string;
  betragCent: number;
  verwendung: KassenbuchVerwendung;
  hauskontoBezeichnung: string | null;
}

export interface MonatsAbzuege {
  regel: AuszahlungsregelDto | undefined;
  haus: HausImMonat;
  positionen: FesteKostenImMonatDto[];
  /** Eigene Abzuege der Regel plus wirkende feste Kosten. */
  abzuege: AbzugImMonat[];
  /** Monatsbetrag minus alle Abzuege; null ohne Regel. */
  restCent: number | null;
}

export function monatsLetzter(monat: string): string {
  const [j, m] = monat.split("-").map(Number);
  return new Date(Date.UTC(j, m, 0)).toISOString().slice(0, 10);
}

export async function festeKostenStammLesen(client: PoolClient, mitInaktiven = false): Promise<FesteKostenStamm> {
  const { rows } = await client.query(
    `SELECT f.id, f.typ_id, f.gilt_fuer, f.ohne_regel, f.aktiv, t.bezeichnung, t.spartopf, t.hauskonto_art_id, h.bezeichnung AS hauskonto,
            COALESCE((SELECT array_agg(fh.standort_id) FROM feste_kosten_haus fh WHERE fh.feste_kosten_id = f.id), '{}') AS standort_ids
     FROM feste_kosten f
     JOIN kassenbuchung_typ t ON t.id = f.typ_id
     LEFT JOIN hauskonto_art h ON h.id = t.hauskonto_art_id
     ${mitInaktiven ? "" : "WHERE f.aktiv"}
     ORDER BY t.bezeichnung`
  );
  if (rows.length === 0) return { positionen: [], betraege: [] };
  const { rows: betraege } = await client.query(
    `SELECT feste_kosten_id, standort_id, gilt_ab::text AS gilt_ab, art, betrag_cent, prozent_bp
     FROM feste_kosten_betrag WHERE feste_kosten_id = ANY($1) ORDER BY gilt_ab DESC`,
    [rows.map((r) => r.id)]
  );
  return {
    positionen: rows.map((r) => ({
      id: r.id,
      typId: r.typ_id,
      typBezeichnung: r.bezeichnung,
      verwendung: verwendungVonTyp({ spartopf: r.spartopf, hauskontoArtId: r.hauskonto_art_id }),
      hauskontoBezeichnung: r.hauskonto,
      giltFuer: r.gilt_fuer,
      standortIds: new Set<string>(r.standort_ids),
      ohneRegel: r.ohne_regel,
      aktiv: r.aktiv,
    })),
    betraege: betraege.map((b) => ({
      festeKostenId: b.feste_kosten_id,
      standortId: b.standort_id,
      giltAb: b.gilt_ab,
      art: b.art,
      betragCent: b.betrag_cent,
      prozentBp: b.prozent_bp,
    })),
  };
}

export async function personEintraegeLesen(client: PoolClient, klientIds: string[]): Promise<Map<string, FesteKostenPersonDto[]>> {
  const map = new Map<string, FesteKostenPersonDto[]>();
  if (klientIds.length === 0) return map;
  const { rows } = await client.query(
    `SELECT p.*, p.gilt_ab::text AS ab, b.name AS von
     FROM feste_kosten_person p LEFT JOIN benutzer b ON b.id = p.angelegt_von
     WHERE p.klient_id = ANY($1) ORDER BY p.gilt_ab DESC, p.angelegt_am DESC`,
    [klientIds]
  );
  for (const r of rows) {
    const liste = map.get(r.klient_id) ?? [];
    liste.push({
      id: r.id,
      festeKostenId: r.feste_kosten_id,
      giltAb: r.ab,
      wirkung: r.wirkung,
      art: r.art,
      betragCent: r.betrag_cent,
      prozentBp: r.prozent_bp,
      grund: r.grund,
      angelegtVonName: r.von,
      angelegtAm: r.angelegt_am,
    });
    map.set(r.klient_id, liste);
  }
  return map;
}

/**
 * Haus einer Person fuer einen Monat: die Belegung am Monatsersten, sonst die
 * erste im Monat, sonst (fuer Personen mit Regel) wie hausAmTagLesen die
 * letzte davor oder naechste danach. Wer umzieht, zahlt den Monat nach dem
 * Haus vom Ersten -- so steht im Konzept.
 */
export async function hausImMonatLesen(client: PoolClient, klientIds: string[], monat: string): Promise<Map<string, HausImMonat>> {
  const map = new Map<string, HausImMonat>();
  if (klientIds.length === 0) return map;
  const erster = `${monat}-01`;
  const { rows } = await client.query(
    `SELECT k.id, h.standort_id, s.name AS standort_name, COALESCE(h.belegt, false) AS belegt, h.einzug::text AS einzug
     FROM unnest($1::uuid[]) AS k(id)
     LEFT JOIN LATERAL (
       SELECT z.standort_id, bl.einzug,
              (bl.einzug <= $3::date AND (bl.auszug IS NULL OR bl.auszug > $2::date)) AS belegt
       FROM belegung bl JOIN zimmer z ON z.id = bl.zimmer_id
       WHERE bl.klient_id = k.id
       ORDER BY (bl.einzug <= $2::date AND (bl.auszug IS NULL OR bl.auszug > $2::date)) DESC,
                (bl.einzug <= $3::date AND (bl.auszug IS NULL OR bl.auszug > $2::date)) DESC,
                (bl.einzug <= $2::date) DESC,
                abs(bl.einzug - $2::date)
       LIMIT 1
     ) h ON true
     LEFT JOIN standort s ON s.id = h.standort_id`,
    [klientIds, erster, monatsLetzter(monat)]
  );
  for (const r of rows) {
    map.set(r.id, {
      standortId: r.standort_id,
      standortName: r.standort_name,
      belegt: r.belegt,
      einzugImMonat: r.belegt && r.einzug > erster ? r.einzug : null,
    });
  }
  return map;
}

/** Der Betrag einer Position, der in einem Monat gilt: erst das Haus, dann der Traeger. */
export function standardBetrag(stamm: FesteKostenStamm, festeKostenId: string, standortId: string | null, monat: string): { quelle: "haus" | "traeger"; b: FesteKostenBetragRoh } | null {
  const erster = `${monat}-01`;
  const passend = stamm.betraege.filter((b) => b.festeKostenId === festeKostenId && b.giltAb <= erster);
  // Sortiert nach gilt_ab absteigend (festeKostenStammLesen).
  const haus = standortId ? passend.find((b) => b.standortId === standortId) : undefined;
  const traeger = passend.find((b) => b.standortId === null);
  // Ein Haus-Betrag bleibt auch dann, wenn der Traeger spaeter einen neuen
  // allgemeinen Betrag setzt: das Haus weicht bewusst ab (z. B. eigener
  // Stromvertrag), und eine allgemeine Erhoehung soll diese Absprache nicht
  // still ueberschreiben. Er endet erst mit einem neuen Haus-Betrag.
  if (haus) return { quelle: "haus", b: haus };
  if (traeger) return { quelle: "traeger", b: traeger };
  return null;
}

/** Wie jede aktive Position in einem Monat bei einer Person wirkt. */
export function festeKostenImMonat(
  stamm: FesteKostenStamm,
  eintraege: FesteKostenPersonDto[],
  monat: string,
  haus: HausImMonat,
  regel: AuszahlungsregelDto | undefined
): FesteKostenImMonatDto[] {
  const erster = `${monat}-01`;
  const out: FesteKostenImMonatDto[] = [];
  for (const p of stamm.positionen) {
    if (!p.aktiv) continue;
    const person = eintraege.find((e) => e.festeKostenId === p.id && e.giltAb <= erster) ?? null;
    const basis = {
      festeKostenId: p.id,
      typId: p.typId,
      typBezeichnung: p.typBezeichnung,
      verwendung: p.verwendung,
      hauskontoBezeichnung: p.hauskontoBezeichnung,
      person,
    };
    const ausRegel = regel?.abzuege.find((a) => a.typId === p.typId);
    if (ausRegel) {
      // Aeltere Regeln tragen den Abzug selbst. Der gilt weiter, bis eine
      // neue Regel angelegt wird -- sonst wuerde doppelt abgezogen.
      out.push({ ...basis, quelle: "regel", art: "euro", betragCent: ausRegel.betragCent, prozentBp: null, wirkt: true, abzugCent: ausRegel.betragCent, hinweis: "Betrag steht in der Auszahlungsregel. Der Standard gilt ab der nächsten neuen Regel." });
      continue;
    }
    const std = standardBetrag(stamm, p.id, haus.standortId, monat);
    const zeige = (quelle: FesteKostenImMonatDto["quelle"], art: FesteKostenArt, betragCent: number | null, prozentBp: number | null, hinweis: string | null): FesteKostenImMonatDto => ({
      ...basis,
      quelle,
      art,
      betragCent,
      prozentBp,
      wirkt: false,
      abzugCent: null,
      hinweis,
    });
    const stdArt = std?.b.art ?? "euro";
    const stdQuelle = std?.quelle ?? "traeger";
    if (person?.wirkung === "entfaellt") {
      out.push(zeige(stdQuelle, stdArt, std?.b.betragCent ?? null, std?.b.prozentBp ?? null, `Entfällt${person.grund ? `: ${person.grund}` : ""}`));
      continue;
    }
    const zugeordnet =
      person !== null || p.giltFuer === "alle" || (p.giltFuer === "haeuser" && haus.standortId !== null && p.standortIds.has(haus.standortId));
    if (!zugeordnet) {
      out.push(zeige(stdQuelle, stdArt, std?.b.betragCent ?? null, std?.b.prozentBp ?? null, p.giltFuer === "auswahl" ? "Nicht zugeordnet" : `Gilt nicht für ${haus.standortName ?? "Personen ohne Zimmer"}`));
      continue;
    }
    const eigen = person?.wirkung === "betrag";
    const art: FesteKostenArt = eigen ? person!.art! : stdArt;
    const betragCent = eigen ? person!.betragCent : (std?.b.betragCent ?? null);
    const prozentBp = eigen ? person!.prozentBp : (std?.b.prozentBp ?? null);
    const quelle = eigen ? "person" : stdQuelle;
    if (!eigen && !std) {
      out.push(zeige(quelle, art, null, null, "Für diesen Monat ist noch kein Betrag festgelegt"));
      continue;
    }
    if (!regel && !p.ohneRegel) {
      out.push(zeige(quelle, art, betragCent, prozentBp, "Nur bei Personen mit Auszahlungsregel"));
      continue;
    }
    if (!regel && !haus.belegt) {
      out.push(zeige(quelle, art, betragCent, prozentBp, "Kein Zimmer in diesem Monat"));
      continue;
    }
    const cent = festeKostenCent(art, betragCent, prozentBp, regel?.monatsbetragCent ?? null);
    if (cent === null) {
      out.push(zeige(quelle, art, betragCent, prozentBp, `${prozentText(prozentBp ?? 0)} braucht eine Auszahlungsregel (Prozent vom Monatsbetrag)`));
      continue;
    }
    out.push({
      ...basis,
      quelle,
      art,
      betragCent,
      prozentBp,
      wirkt: cent > 0,
      abzugCent: cent > 0 ? cent : null,
      hinweis: cent > 0 ? (art === "prozent" ? `${prozentText(prozentBp!)} von ${euro(regel!.monatsbetragCent)}` : null) : "Ergibt 0,00 €",
    });
  }
  return out;
}

/** Alle Abzuege eines Monats je Person: eigene der Regel plus wirkende feste Kosten. */
export async function monatsAbzuegeLesen(
  client: PoolClient,
  klientIds: string[],
  monat: string,
  regeln: AuszahlungsregelDto[],
  stamm?: FesteKostenStamm
): Promise<Map<string, MonatsAbzuege>> {
  const map = new Map<string, MonatsAbzuege>();
  if (klientIds.length === 0) return map;
  const s = stamm ?? (await festeKostenStammLesen(client));
  const haeuser = await hausImMonatLesen(client, klientIds, monat);
  const eintraege = s.positionen.length ? await personEintraegeLesen(client, klientIds) : new Map<string, FesteKostenPersonDto[]>();
  const erster = `${monat}-01`;
  for (const klientId of klientIds) {
    const regel = regeln.find((r) => r.klientId === klientId && !r.aufgehobenAm && r.giltAb <= erster && (r.giltBis === null || r.giltBis >= erster));
    const haus = haeuser.get(klientId) ?? { standortId: null, standortName: null, belegt: false, einzugImMonat: null };
    const positionen = festeKostenImMonat(s, eintraege.get(klientId) ?? [], monat, haus, regel);
    const abzuege: AbzugImMonat[] = (regel?.abzuege ?? []).map((a) => ({ ...a }));
    for (const p of positionen) {
      if (!p.wirkt || p.quelle === "regel" || p.abzugCent === null) continue;
      abzuege.push({ typId: p.typId, typBezeichnung: p.typBezeichnung, betragCent: p.abzugCent, verwendung: p.verwendung, hauskontoBezeichnung: p.hauskontoBezeichnung });
    }
    map.set(klientId, {
      regel,
      haus,
      positionen,
      abzuege,
      restCent: regel ? regel.monatsbetragCent - abzuege.reduce((sum, a) => sum + a.betragCent, 0) : null,
    });
  }
  return map;
}
