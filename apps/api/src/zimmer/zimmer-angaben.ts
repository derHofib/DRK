import { BadRequestException } from "@nestjs/common";
import type { PoolClient } from "pg";
import type {
  ZimmerAngabenEingabe,
  ZimmerInventarEingabe,
  ZimmerMieteEingabe,
  ZimmerZaehlerEingabe,
} from "@zimmerakte/shared";
import { heuteBerlin } from "../common/heute";

/**
 * Schreibbausteine fuer die Zimmer-Angaben (migrations/0110, 0111). Alle
 * laufen in der Transaktion des Aufrufers: Anlegen mit Inventar, Zaehlern
 * und Miete ist ein Schritt -- schlaegt ein Teil fehl, wird nichts angelegt.
 * Rechte prueft der Aufrufer (ZimmerService), nicht diese Funktionen.
 */

/** Feld der Eingabe -> Spalte. Nur was hier steht, laesst sich setzen. */
const ANGABEN_SPALTEN = {
  art: "art",
  bezeichnung: "bezeichnung",
  flaecheQm: "flaeche_qm",
  barrierefreiheit: "barrierefreiheit",
  barrierefreiheitHinweis: "barrierefreiheit_hinweis",
  schluesselAnzahl: "schluessel_anzahl",
  schluesselKennung: "schluessel_kennung",
  hinweise: "hinweise",
} as const satisfies Partial<Record<keyof ZimmerAngabenEingabe, string>>;

type AngabenFeld = keyof typeof ANGABEN_SPALTEN;

/**
 * Setzt die uebergebenen Angaben (undefined = unveraendert) und liefert
 * vorher/nachher der tatsaechlich geaenderten Felder fuers audit_log.
 */
export async function schreibeAngaben(
  client: PoolClient,
  zimmerId: string,
  eingabe: ZimmerAngabenEingabe
): Promise<{ vorher: Record<string, unknown>; nachher: Record<string, unknown> }> {
  const felder = (Object.keys(ANGABEN_SPALTEN) as AngabenFeld[]).filter((k) => eingabe[k] !== undefined);
  const vorher: Record<string, unknown> = {};
  const nachher: Record<string, unknown> = {};
  if (felder.length === 0) return { vorher, nachher };

  const { rows } = await client.query(`SELECT ${felder.map((k) => ANGABEN_SPALTEN[k]).join(", ")} FROM zimmer WHERE id = $1`, [zimmerId]);
  const alt = rows[0] ?? {};
  const werte: unknown[] = [];
  const setzen = felder.map((k) => {
    werte.push(eingabe[k]);
    return `${ANGABEN_SPALTEN[k]} = $${werte.length}`;
  });
  werte.push(zimmerId);
  await client.query(`UPDATE zimmer SET ${setzen.join(", ")} WHERE id = $${werte.length}`, werte);

  for (const k of felder) {
    const altWert = alt[ANGABEN_SPALTEN[k]];
    const altVergleich = k === "flaecheQm" && altWert !== null ? Number(altWert) : altWert;
    if (altVergleich === eingabe[k]) continue;
    vorher[k] = altVergleich;
    nachher[k] = eingabe[k];
  }
  return { vorher, nachher };
}

/**
 * Ersetzt die Merkmale des Zimmers. Ein fremdes Merkmal scheitert am
 * zusammengesetzten Fremdschluessel (0110), nicht erst an dieser Funktion.
 * Ausgeblendete Merkmale bleiben erlaubt, wenn das Zimmer sie schon hatte --
 * sonst verloere ein Zimmer beim naechsten Speichern still ein Merkmal.
 */
export async function setzeMerkmale(client: PoolClient, mandantId: string, zimmerId: string, ids: string[]): Promise<{ vorher: string[]; nachher: string[] }> {
  const eindeutig = [...new Set(ids)];
  const { rows: alt } = await client.query<{ merkmal_id: string }>(
    "SELECT merkmal_id FROM zimmer_merkmal_zuordnung WHERE zimmer_id = $1 ORDER BY merkmal_id",
    [zimmerId]
  );
  const vorher = alt.map((r) => r.merkmal_id);
  const neu = eindeutig.filter((id) => !vorher.includes(id));
  if (neu.length > 0) {
    const { rows: aktiv } = await client.query<{ id: string }>("SELECT id FROM zimmer_merkmal WHERE id = ANY($1) AND aktiv", [neu]);
    if (aktiv.length !== neu.length) throw new BadRequestException("Ein gewähltes Merkmal gibt es nicht oder es ist ausgeblendet.");
  }
  await client.query("DELETE FROM zimmer_merkmal_zuordnung WHERE zimmer_id = $1 AND NOT (merkmal_id = ANY($2))", [zimmerId, eindeutig]);
  for (const id of neu) {
    await client.query("INSERT INTO zimmer_merkmal_zuordnung (mandant_id, zimmer_id, merkmal_id) VALUES ($1, $2, $3)", [mandantId, zimmerId, id]);
  }
  return { vorher, nachher: [...eindeutig].sort() };
}

export async function legeInventarAn(
  client: PoolClient,
  mandantId: string,
  benutzerId: string,
  zimmerId: string,
  eintraege: ZimmerInventarEingabe[]
): Promise<void> {
  const { rows } = await client.query<{ n: number }>(
    "SELECT COALESCE(max(reihenfolge), -1)::int + 1 AS n FROM zimmer_inventar WHERE zimmer_id = $1",
    [zimmerId]
  );
  let reihenfolge = rows[0].n;
  for (const e of eintraege) {
    await client.query(
      `INSERT INTO zimmer_inventar (mandant_id, zimmer_id, bezeichnung, anzahl, zustand, reihenfolge, erstellt_von)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [mandantId, zimmerId, e.bezeichnung.trim(), e.anzahl, e.zustand, reihenfolge++, benutzerId]
    );
  }
}

/** Zaehler nur bei Wohnungen (Konzept, offene Frage 2): in einem Haus gibt es meist einen Zaehler fuer alle. */
export async function legeZaehlerAn(
  client: PoolClient,
  mandantId: string,
  benutzerId: string,
  zimmerId: string,
  zaehler: ZimmerZaehlerEingabe[]
): Promise<void> {
  const arten = new Set<string>();
  for (const z of zaehler) {
    if (arten.has(z.art)) throw new BadRequestException("Jede Zählerart nur einmal je Wohnung.");
    arten.add(z.art);
    const { rows } = await client.query<{ id: string }>(
      "INSERT INTO zimmer_zaehler (mandant_id, zimmer_id, art, nummer) VALUES ($1, $2, $3, $4) RETURNING id",
      [mandantId, zimmerId, z.art, z.nummer ?? null]
    );
    if (z.stand !== undefined && z.stand !== null) {
      await client.query(
        `INSERT INTO zimmer_zaehlerstand (mandant_id, zaehler_id, stand, abgelesen_am, anlass, erfasst_von)
         VALUES ($1, $2, $3, $4, 'anfang', $5)`,
        [mandantId, rows[0].id, z.stand, z.abgelesenAm ?? heuteBerlin(), benutzerId]
      );
    }
  }
}

export async function legeMieteAn(
  client: PoolClient,
  mandantId: string,
  benutzerId: string,
  zimmerId: string,
  miete: ZimmerMieteEingabe
): Promise<void> {
  await client.query(
    `INSERT INTO zimmer_miete (mandant_id, zimmer_id, kaltmiete_cent, nebenkosten_cent, gilt_ab, vermieter, vermieter_kontakt, erfasst_von)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [mandantId, zimmerId, miete.kaltmieteCent, miete.nebenkostenCent, miete.giltAb, miete.vermieter ?? null, miete.vermieterKontakt ?? null, benutzerId]
  );
}
