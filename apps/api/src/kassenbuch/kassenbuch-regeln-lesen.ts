import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import {
  auszahlungstermine,
  monateZurWoche,
  teilbetrag,
  verwendungVonTyp,
  type AuszahlungsregelDto,
  type KassenbuchFuenfteWoche,
  type MonatsumbuchungDto,
  type WochenRegelVorschlagDto,
} from "@zimmerakte/shared";
import { euro } from "../buchhaltung/datev-pdf";
import { sichtbarkeitsBedingungen } from "./kassenbuch-sichtbarkeit";
import { festeKostenStammLesen, monatsAbzuegeLesen, type MonatsAbzuege } from "./feste-kosten-lesen";

/**
 * Lesende Bausteine fuer Kassenbuch Teil 5 (Migration 0095), gemeinsam fuer
 * kassenbuchung.service (Ueberblick, HZL-Woche) und kassenbuch-regeln.service.
 * Alles hier wird beim Lesen gerechnet, nichts gespeichert (Regel 4): ob eine
 * Monatsumbuchung erledigt ist, steht an der Buchung selbst (Schluessel).
 */

/** Heute in Deutschland -- nicht UTC, sonst springt der Monat am 1. um 0-1 Uhr falsch. */
export function heuteIso(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });
}

export function montagDerWoche(jahr: number, woche: number): string {
  const vierterJan = new Date(Date.UTC(jahr, 0, 4));
  const montag = new Date(vierterJan.getTime() - ((vierterJan.getUTCDay() || 7) - 1) * 86400000 + (woche - 1) * 7 * 86400000);
  return montag.toISOString().slice(0, 10);
}

function monatPlus(monat: string, n: number): string {
  const [j, m] = monat.split("-").map(Number);
  const d = new Date(Date.UTC(j, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Haus einer Person am Buchungstag -- dieselbe Regel wie der DATEV-Export
 * (datev.service.ts, QUELLE_SELECT): Belegung am Tag, sonst die letzte davor,
 * sonst die naechste danach.
 */
export async function hausAmTagLesen(client: PoolClient, klientId: string, datum: string): Promise<string | null> {
  const { rows } = await client.query<{ standort_id: string }>(
    `SELECT z.standort_id
     FROM belegung bl JOIN zimmer z ON z.id = bl.zimmer_id
     WHERE bl.klient_id = $1
     ORDER BY (bl.einzug <= $2::date AND (bl.auszug IS NULL OR bl.auszug > $2::date)) DESC,
              (bl.einzug <= $2::date) DESC,
              abs(bl.einzug - $2::date)
     LIMIT 1`,
    [klientId, datum]
  );
  return rows[0]?.standort_id ?? null;
}

export async function fuenfteWocheLesen(client: PoolClient): Promise<KassenbuchFuenfteWoche> {
  const { rows } = await client.query("SELECT fuenfte_woche FROM kassenbuch_einstellung");
  return rows[0]?.fuenfte_woche ?? "verschieben";
}

export async function regelnLesen(
  client: PoolClient,
  filter: { klientIds?: string[]; id?: string; mitAufgehobenen?: boolean }
): Promise<AuszahlungsregelDto[]> {
  const params: unknown[] = [];
  const bed: string[] = [];
  if (filter.klientIds) {
    params.push(filter.klientIds);
    bed.push(`r.klient_id = ANY($${params.length})`);
  }
  if (filter.id) {
    params.push(filter.id);
    bed.push(`r.id = $${params.length}`);
  }
  if (!filter.mitAufgehobenen) bed.push("r.aufgehoben_am IS NULL");
  const { rows } = await client.query(
    `SELECT r.*, r.gilt_ab::text AS ab, r.gilt_bis::text AS bis, b.name AS angelegt_von_name
     FROM auszahlungsregel r LEFT JOIN benutzer b ON b.id = r.angelegt_von
     ${bed.length ? `WHERE ${bed.join(" AND ")}` : ""}
     ORDER BY r.klient_id, r.gilt_ab DESC`,
    params
  );
  if (rows.length === 0) return [];
  const { rows: abzuege } = await client.query(
    `SELECT a.regel_id, a.typ_id, a.betrag_cent, t.bezeichnung, t.spartopf, t.hauskonto_art_id, h.bezeichnung AS hauskonto
     FROM auszahlungsregel_abzug a
     JOIN kassenbuchung_typ t ON t.id = a.typ_id
     LEFT JOIN hauskonto_art h ON h.id = t.hauskonto_art_id
     WHERE a.regel_id = ANY($1) ORDER BY a.position`,
    [rows.map((r) => r.id)]
  );
  return rows.map((r) => {
    const eigene = abzuege
      .filter((a) => a.regel_id === r.id)
      .map((a) => ({
        typId: a.typ_id,
        typBezeichnung: a.bezeichnung,
        betragCent: a.betrag_cent,
        verwendung: verwendungVonTyp({ spartopf: a.spartopf, hauskontoArtId: a.hauskonto_art_id }),
        hauskontoBezeichnung: a.hauskonto,
      }));
    return {
      id: r.id,
      klientId: r.klient_id,
      giltAb: r.ab,
      giltBis: r.bis,
      monatsbetragCent: r.monatsbetrag_cent,
      rhythmus: r.rhythmus,
      auszahlungstag: r.auszahlungstag,
      abzugZeitpunkt: r.abzug_zeitpunkt,
      abzuege: eigene,
      restCent: r.monatsbetrag_cent - eigene.reduce((s, a) => s + a.betragCent, 0),
      angelegtVonName: r.angelegt_von_name,
      angelegtAm: r.angelegt_am,
      aufgehobenAm: r.aufgehoben_am,
    };
  });
}

/** Die Regel, die fuer einen Monat (JJJJ-MM) gilt. */
export function regelFuerMonat(regeln: AuszahlungsregelDto[], monat: string): AuszahlungsregelDto | undefined {
  const erster = `${monat}-01`;
  return regeln.find((r) => !r.aufgehobenAm && r.giltAb <= erster && (r.giltBis === null || r.giltBis >= erster));
}

export function anteilText(anzahl: number): string {
  return anzahl === 4 ? "¼" : anzahl === 2 ? "½" : "Monatsbetrag";
}

/**
 * Vorschlag je Person fuer eine Kalenderwoche. Gesucht wird der Termin, der
 * diese Woche ABDECKT (beim Verschieben liegt der Zahltag schon in der
 * naechsten Woche, gezaehlt wird er fuer die Woche des 5. Auszahlungstags).
 */
export async function wochenVorschlaege(
  client: PoolClient,
  klientIds: string[],
  jahr: number,
  woche: number
): Promise<Map<string, WochenRegelVorschlagDto>> {
  const map = new Map<string, WochenRegelVorschlagDto>();
  if (klientIds.length === 0) return map;
  const regeln = await regelnLesen(client, { klientIds });
  if (regeln.length === 0) return map;
  const fuenfte = await fuenfteWocheLesen(client);
  const montag = montagDerWoche(jahr, woche);
  const monate = monateZurWoche(montag);
  // Feste Kosten (0116) aendern den Rest je Monat -- deshalb wird er je Monat
  // gerechnet und nicht aus der Regel gelesen.
  const mitRegel = [...new Set(regeln.map((r) => r.klientId))];
  const stamm = await festeKostenStammLesen(client);
  const jeMonat = new Map<string, Map<string, MonatsAbzuege>>();
  for (const m of new Set([...monate, montag.slice(0, 7), monatPlus(montag.slice(0, 7), 1)])) {
    jeMonat.set(m, await monatsAbzuegeLesen(client, mitRegel, m, regeln, stamm));
  }
  for (const klientId of klientIds) {
    const eigene = regeln.filter((r) => r.klientId === klientId);
    if (eigene.length === 0) continue;
    let gefunden: WochenRegelVorschlagDto | null = null;
    for (const monat of monate) {
      const regel = regelFuerMonat(eigene, monat);
      if (!regel) continue;
      const termine = auszahlungstermine(monat, regel, fuenfte);
      const t = termine.find((x) => x.deckt.jahr === jahr && x.deckt.woche === woche);
      if (!t) continue;
      const m = jeMonat.get(monat)?.get(klientId);
      const abzuege = m?.abzuege ?? regel.abzuege;
      const restCent = Math.max(0, m?.restCent ?? regel.restCent);
      const betrag = teilbetrag(restCent, t.nr, termine.length);
      const abzugText = abzuege.map((a) => `${euro(a.betragCent)} ${a.typBezeichnung}`).join(" − ");
      gefunden = {
        regelId: regel.id,
        art: "auszahlung",
        betragCent: betrag,
        monat,
        nr: t.nr,
        anzahl: termine.length,
        zahltag: t.zahltag,
        restCent,
        text:
          `${anteilText(termine.length)} von ${euro(restCent)}` +
          (abzugText ? ` (${euro(regel.monatsbetragCent)} − ${abzugText})` : "") +
          (t.zahltag < montag ? ` · Vorgriff auf ${monatName(monat)}` : t.zahltag.slice(0, 7) !== montag.slice(0, 7) && t.nr === 1 ? ` · ausgezahlt am ${tagDeutsch(t.zahltag)}` : ""),
      };
      break;
    }
    if (!gefunden) {
      // Die Woche liegt in einem Regel-Monat, bekommt aber keinen Anteil
      // (4 von 4 schon vergeben) -- sichtbar machen statt still nichts zeigen.
      const monat = montag.slice(0, 7);
      const naechster = monatPlus(monat, 1);
      const regel = regelFuerMonat(eigene, monat) ?? regelFuerMonat(eigene, naechster);
      if (regel) {
        const m = jeMonat.get(regelFuerMonat(eigene, monat) ? monat : naechster)?.get(klientId);
        gefunden = {
          regelId: regel.id,
          art: "kein-anteil",
          betragCent: 0,
          monat,
          nr: 0,
          anzahl: 0,
          zahltag: montag,
          restCent: Math.max(0, m?.restCent ?? regel.restCent),
          text: "Diese Woche ohne Anteil: der Monat hat seine Auszahlungen schon",
        };
      }
    }
    if (gefunden) map.set(klientId, gefunden);
  }
  return map;
}

const MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
export function monatName(monat: string): string {
  const [j, m] = monat.split("-").map(Number);
  return `${MONATE[m - 1]} ${j}`;
}
function tagDeutsch(iso: string): string {
  const [j, m, t] = iso.split("-");
  return `${t}.${m}.${j}`;
}

/**
 * Schluessel einer Monatsumbuchung je Person und Monat. Er steht als
 * Idempotenzschluessel an der Buchung: ein zweiter Klick (oder eine zweite
 * Person) bucht nicht doppelt, und "erledigt" ist eine Abfrage statt einer
 * zweiten Tabelle, die mit dem Kassenbuch auseinanderlaufen koennte.
 */
export function umbuchungSchluessel(klientId: string, monat: string): string {
  const h = createHash("sha256").update(`monatsumbuchung:${klientId}:${monat}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export async function faelligeMonatsumbuchungen(client: PoolClient, klientIds: string[], heute: string): Promise<MonatsumbuchungDto[]> {
  if (klientIds.length === 0) return [];
  const regeln = await regelnLesen(client, { klientIds });
  const stamm = await festeKostenStammLesen(client);
  // Ohne feste Kosten wie bisher nur Personen, deren Regel Abzuege hat --
  // dann bleibt die Abfrage fuer Traeger ohne feste Kosten so klein wie vorher.
  const kreis = stamm.positionen.length ? klientIds : [...new Set(regeln.filter((r) => r.abzuege.length > 0).map((r) => r.klientId))];
  if (kreis.length === 0) return [];
  const diesMonat = heute.slice(0, 7);
  const monate = [monatPlus(diesMonat, -1), diesMonat];
  const kandidaten: { klientId: string; m: MonatsAbzuege; monat: string; schluessel: string }[] = [];
  for (const monat of monate) {
    const jePerson = await monatsAbzuegeLesen(client, kreis, monat, regeln, stamm);
    for (const [klientId, m] of jePerson) {
      if (m.abzuege.length > 0) kandidaten.push({ klientId, m, monat, schluessel: umbuchungSchluessel(klientId, monat) });
    }
  }
  if (kandidaten.length === 0) return [];
  const { rows: erledigt } = await client.query<{ s: string }>(
    "SELECT idempotenz_schluessel::text AS s FROM kassenbuchung WHERE idempotenz_schluessel = ANY($1::uuid[])",
    [kandidaten.map((k) => k.schluessel)]
  );
  const fertig = new Set(erledigt.map((r) => r.s));
  const offen = kandidaten.filter((k) => !fertig.has(k.schluessel));
  if (offen.length === 0) return [];
  const { rows: namen } = await client.query(
    `SELECT k.id, k.vorname, k.nachname, st.name AS standort_name,
            (SELECT max(datum)::text FROM kassenbuchung WHERE klient_id = k.id AND herkunft = 'startwert' AND NOT storniert) AS startwert
     FROM klient k
     LEFT JOIN LATERAL (
       SELECT s.name FROM belegung bl JOIN zimmer z ON z.id = bl.zimmer_id JOIN standort s ON s.id = z.standort_id
       WHERE bl.klient_id = k.id AND bl.auszug IS NULL AND bl.einzug <= CURRENT_DATE ORDER BY bl.einzug DESC LIMIT 1
     ) st ON true
     WHERE k.id = ANY($1) AND k.archiviert_am IS NULL`,
    [[...new Set(offen.map((k) => k.klientId))]]
  );
  const person = new Map(namen.map((n) => [n.id as string, n]));
  // "Mit dem Eingang": die erste Gutschrift des Monats (kein Umbuchen, kein Startwert).
  const { rows: eingaenge } = await client.query<{ klient_id: string; monat: string; datum: string }>(
    `SELECT klient_id, to_char(datum, 'YYYY-MM') AS monat, min(datum)::text AS datum
     FROM kassenbuchung
     WHERE klient_id = ANY($1) AND betrag_cent > 0 AND topf = 'verfuegbar' AND zahlungsweg <> 'umbuchung'
       AND herkunft = 'erfasst' AND NOT storniert AND datum >= $2::date
     GROUP BY klient_id, to_char(datum, 'YYYY-MM')`,
    [[...new Set(offen.map((k) => k.klientId))], `${monate[0]}-01`]
  );
  const ergebnis: MonatsumbuchungDto[] = [];
  for (const k of offen) {
    const p = person.get(k.klientId);
    if (!p) continue;
    const erster = `${k.monat}-01`;
    // Ohne Regel: ab dem Einzug, wenn er im Monat liegt -- vorher wohnte die
    // Person nicht hier.
    let datum = k.m.regel ? erster : (k.m.haus.einzugImMonat ?? erster);
    let faellig = heute >= datum;
    let grund: string | null = faellig ? null : "Wird erst ab dem Einzug abgezogen";
    if (k.m.regel?.abzugZeitpunkt === "eingang") {
      const e = eingaenge.find((x) => x.klient_id === k.klientId && x.monat === k.monat);
      if (e) datum = e.datum;
      else {
        faellig = false;
        grund = "Wartet auf den Eingang des Monats";
      }
    }
    // Vor einem Startwert kann nicht gebucht werden -- der Monat ist dann
    // im Startwert schon enthalten.
    if (p.startwert && datum < p.startwert) continue;
    ergebnis.push({
      klientId: k.klientId,
      klientName: `${p.vorname} ${p.nachname}`,
      standortName: p.standort_name,
      monat: k.monat,
      datum,
      regelId: k.m.regel?.id ?? null,
      abzuege: k.m.abzuege.map((a) => ({ typId: a.typId, typBezeichnung: a.typBezeichnung, betragCent: a.betragCent, verwendung: a.verwendung })),
      summeCent: k.m.abzuege.reduce((s, a) => s + a.betragCent, 0),
      faellig,
      grund,
    });
  }
  return ergebnis.sort((a, b) => a.monat.localeCompare(b.monat) || a.klientName.localeCompare(b.klientName));
}

/** Regeln, die in den naechsten 4 Wochen enden und keinen Nachfolger haben. */
export async function regelnLaufenAus(
  client: PoolClient,
  klientIds: string[],
  heute: string
): Promise<{ klientId: string; klientName: string; giltBis: string }[]> {
  if (klientIds.length === 0) return [];
  const { rows } = await client.query(
    `SELECT r.klient_id, k.vorname, k.nachname, r.gilt_bis::text AS bis
     FROM auszahlungsregel r JOIN klient k ON k.id = r.klient_id
     WHERE r.klient_id = ANY($1) AND r.aufgehoben_am IS NULL AND r.gilt_bis IS NOT NULL
       AND r.gilt_bis BETWEEN $2::date AND $2::date + 28 AND k.archiviert_am IS NULL
       AND NOT EXISTS (SELECT 1 FROM auszahlungsregel n WHERE n.klient_id = r.klient_id AND n.aufgehoben_am IS NULL
                         AND n.gilt_ab = r.gilt_bis + 1)
     ORDER BY r.gilt_bis, k.nachname`,
    [klientIds, heute]
  );
  return rows.map((r) => ({ klientId: r.klient_id, klientName: `${r.vorname} ${r.nachname}`, giltBis: r.bis }));
}

/**
 * Buchungen der letzten 365 Tage, deren Art (irgendein Teil) einen Beleg
 * braucht und die keinen gueltigen haben. Sichtbarkeit wie die Liste.
 */
export async function ohneBelegZaehlen(client: PoolClient, benutzerId: string, standortId?: string): Promise<number> {
  const params: unknown[] = [];
  const bed = await sichtbarkeitsBedingungen(client, benutzerId, { standortId }, params);
  const { rows } = await client.query<{ n: number }>(
    `SELECT count(*)::int AS n
     FROM kassenbuchung b LEFT JOIN klient k ON k.id = b.klient_id
     WHERE ${bed.join(" AND ")} AND NOT b.storniert AND b.datum >= CURRENT_DATE - 365
       AND (b.sammel_id IS NULL OR (b.sammel_pos = 1 AND b.topf = 'verfuegbar'))
       AND EXISTS (SELECT 1 FROM kassenbuchung p JOIN kassenbuchung_typ t ON t.id = p.typ_id
                   WHERE (p.id = b.id OR (b.sammel_id IS NOT NULL AND p.sammel_id = b.sammel_id)) AND t.beleg_noetig)
       AND NOT EXISTS (SELECT 1 FROM kassenbuchung_beleg bb WHERE bb.kassenbuchung_id = b.id AND bb.ersetzt_am IS NULL)`,
    params
  );
  return rows[0]?.n ?? 0;
}
