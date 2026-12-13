import { PoolClient } from "pg";

/**
 * null  = keine Einschraenkung (z.B. Leitung, Vollzugriff) -- der Benutzer
 *         sieht alle Standorte seines Mandanten.
 * uuid[] = genau diese Standorte, nicht mehr. Leer = gar keinen.
 *
 * Die Regel selbst steht in der Datenbank (sichtbare_standorte(), Migration
 * 0084): feste Sicht aus benutzer_standort, sonst -- wenn der Traeger es
 * eingeschaltet hat -- die Einrichtungen aus dem Rang, dazu Standorte aus
 * einer laufenden Vertretung. Hier wird sie nur abgefragt, damit jeder
 * Service, der standortbezogene Daten filtert (zimmer.service.ts,
 * klient.service.ts, ...), und die Chat-Funktionen dieselbe Antwort bekommen.
 * Eine zweite Nachbildung in TypeScript wuerde frueher oder spaeter
 * auseinanderlaufen.
 */
export async function ermittleErlaubteStandortIds(
  client: PoolClient,
  benutzerId: string
): Promise<string[] | null> {
  const { rows } = await client.query<{ ids: string[] | null }>("SELECT sichtbare_standorte($1) AS ids", [
    benutzerId,
  ]);
  return rows[0]?.ids ?? null;
}

/**
 * SQL-Bedingung, die einen Klienten (Tabellenalias klientAlias in der
 * jeweiligen Abfrage, z.B. "k") auf die erlaubten Standorte einschraenkt --
 * ueber dessen AKTUELL offene Belegung. Haengt den Array-Parameter selbst
 * an "params" an, damit sie sich in die bestehenden "bedingungen"-Arrays
 * der Services einreihen laesst (siehe z.B. zimmer.service.ts:findeAlle).
 *
 * Klienten OHNE aktuelle Belegung sind fuer standortbeschraenkte Benutzer
 * NICHT sichtbar -- fail closed: lieber nichts zeigen als zu viel. Ohne
 * Einschraenkung (erlaubteStandorte === null) immer "1=1" durchreichen.
 *
 * War bis zur Sicherheitspruefung dieser Session ausser in
 * zimmer.service.ts nirgends angewendet -- siehe CLAUDE.md-Historie.
 */
export function klientStandortBedingung(
  erlaubteStandorte: string[] | null,
  klientAlias: string,
  params: unknown[]
): string {
  if (!erlaubteStandorte) return "1=1";
  params.push(erlaubteStandorte);
  // Reichweite "nur eigene Klient:innen" (Migration 0113): solche Personen
  // haben keine einzige Einrichtung, ihre Klient:innen kommen allein ueber die
  // Bezugsbetreuung. Fuer alle anderen bleibt es beim Kommentar oben (Listen
  // zeigen nur aktuell untergebrachte) -- deshalb an benutzer_nur_eigene()
  // gebunden und nicht allgemein ergaenzt.
  return `(EXISTS (
    SELECT 1 FROM belegung sb
    JOIN zimmer sz ON sz.id = sb.zimmer_id
    WHERE sb.klient_id = ${klientAlias}.id
      AND sb.auszug IS NULL AND sb.einzug <= CURRENT_DATE
      AND sz.standort_id = ANY($${params.length})
  ) OR (
    benutzer_nur_eigene(NULLIF(current_setting('app.benutzer_id', true), '')::uuid)
    AND EXISTS (
      SELECT 1 FROM klient_stammdaten se
      WHERE se.klient_id = ${klientAlias}.id
        AND se.bezugsbetreuer_id = NULLIF(current_setting('app.benutzer_id', true), '')::uuid
    )
  ))`;
}

/**
 * Einzelfall-Variante von klientStandortBedingung fuer Schreib-/Detailpfade
 * mit einer einzelnen klientId (z.B. vor dem Anlegen einer Buchung, oder um
 * eine schon geladene klient_id gegenzupruefen) -- dort gibt es keine
 * Ergebnisliste, die sich per WHERE filtern liesse, nur ein Ja/Nein.
 *
 * Zugriff besteht, wenn eine der drei Bedingungen zutrifft:
 * 1. Der Klient ist AKTUELL an einem erlaubten Standort untergebracht.
 * 2. Der Mitarbeitende steht in klient_stammdaten als Bezugsbetreuer:in --
 *    das gilt unabhaengig vom aktuellen Aufenthaltsort, weil eine
 *    Bezugsbetreuung bewusst ueber einen Umzug hinaus bestehen bleiben kann.
 * 3. Die LETZTE (auch laengst abgeschlossene) Belegung lag an einem
 *    erlaubten Standort -- ohne das wuerde ein Klient im Moment des Auszugs
 *    (z.B. Verselbststaendigung in eine eigene Wohnung) fuer das bis dahin
 *    zustaendige Standort-Team schlagartig unsichtbar, und jede
 *    Nachbetreuungsdokumentation (Stammdaten, Tagesberichte, ...) waere
 *    unmoeglich -- siehe Nachbetreuungs-Bugreport.
 *
 * Bewusst NICHT in klientStandortBedingung() uebernommen: die dort
 * gefilterten Listenabfragen (z.B. GET /klienten) sollen weiterhin nur
 * aktuell untergebrachte Klient:innen zeigen -- die Nachbetreuung geschieht
 * gezielt ueber die schon bekannte Akte, nicht ueber das Auftauchen in einer
 * allgemeinen Liste.
 */
export async function klientIstErlaubt(
  client: PoolClient,
  benutzerId: string,
  klientId: string
): Promise<boolean> {
  const erlaubteStandorte = await ermittleErlaubteStandortIds(client, benutzerId);
  if (!erlaubteStandorte) return true;
  const { rows } = await client.query(`SELECT 1 WHERE ${klientZugriffSql("$1::uuid", "$2", "$3")}`, [
    klientId,
    erlaubteStandorte,
    benutzerId,
  ]);
  return rows.length > 0;
}

/**
 * Die drei Bedingungen von klientIstErlaubt() als SQL, fuer Listen, in denen
 * jede Zeile eine andere Klient:in betrifft (z.B. Aufgaben mit Bezug zur
 * Akte). An EINER Stelle, damit Einzelpruefung und Liste nicht
 * auseinanderlaufen. Nur fuer eingeschraenkte Personen sinnvoll -- ohne
 * Einschraenkung (null) gar nicht erst einbauen.
 */
export function klientZugriffSql(klientIdAusdruck: string, erlaubteParam: string, benutzerParam: string): string {
  return `(
    EXISTS (
      SELECT 1 FROM belegung kzb
      JOIN zimmer kzz ON kzz.id = kzb.zimmer_id
      WHERE kzb.klient_id = ${klientIdAusdruck} AND kzb.auszug IS NULL AND kzb.einzug <= CURRENT_DATE
        AND kzz.standort_id = ANY(${erlaubteParam})
    )
    OR EXISTS (
      SELECT 1 FROM klient_stammdaten kzs
      WHERE kzs.klient_id = ${klientIdAusdruck} AND kzs.bezugsbetreuer_id = ${benutzerParam}
    )
    OR EXISTS (
      SELECT 1 FROM (
        SELECT kzz2.standort_id
        FROM belegung kzb2
        JOIN zimmer kzz2 ON kzz2.id = kzb2.zimmer_id
        WHERE kzb2.klient_id = ${klientIdAusdruck}
        ORDER BY kzb2.einzug DESC
        LIMIT 1
      ) kzl
      WHERE kzl.standort_id = ANY(${erlaubteParam})
    )
  )`;
}

/**
 * Ein anderer Zugriffsaspekt als klientIstErlaubt() oben -- dort geht es um
 * SICHTBARKEIT (welcher Standort), hier um SCHREIBBARKEIT (ist der Klient
 * archiviert). Bewusst getrennt: ein archivierter Klient bleibt fuer
 * Leseanfragen (Akte ansehen, Archiv-PDF herunterladen) weiterhin
 * erreichbar, nur neue Schreiboperationen werden abgelehnt (siehe
 * migrations/0036_klient_archivierung.sql und KlientArchivService).
 */
export async function klientIstArchiviert(client: PoolClient, klientId: string): Promise<boolean> {
  const { rows } = await client.query("SELECT 1 FROM klient WHERE id = $1 AND archiviert_am IS NOT NULL", [
    klientId,
  ]);
  return rows.length > 0;
}

/**
 * SQL-Bedingung fuer eine Zeile, die DIREKT eine standort_id traegt (z.B.
 * kassenbuchung.standort_id bei einer Standort-Buchung) -- anders als
 * klientStandortBedingung() gibt es hier keinen Umweg ueber eine offene
 * Belegung, die Spalte IST schon die Standort-Referenz.
 */
export function standortIdBedingung(
  erlaubteStandorte: string[] | null,
  standortIdAusdruck: string,
  params: unknown[]
): string {
  if (!erlaubteStandorte) return "1=1";
  params.push(erlaubteStandorte);
  return `${standortIdAusdruck} = ANY($${params.length})`;
}

/**
 * Einzelfall-Variante von standortIdBedingung fuer Schreibpfade (z.B. vor
 * dem Anlegen einer Standort-Buchung). Prueft zusaetzlich, dass der
 * Standort ueberhaupt existiert (und damit -- ueber RLS auf der
 * standort-Tabelle -- zum aktuellen Mandanten gehoert): anders als bei
 * klientIstErlaubt() oben wird das hier nicht als Sonderfall
 * "unrestricted = ungeprueft durchlassen" behandelt, weil eine falsche
 * standort_id sonst unbemerkt aus einem fremden Mandanten stammen koennte.
 */
export async function standortIstErlaubt(
  client: PoolClient,
  benutzerId: string,
  standortId: string
): Promise<boolean> {
  const { rows } = await client.query("SELECT 1 FROM standort WHERE id = $1", [standortId]);
  if (rows.length === 0) return false;
  const erlaubteStandorte = await ermittleErlaubteStandortIds(client, benutzerId);
  if (!erlaubteStandorte) return true;
  return erlaubteStandorte.includes(standortId);
}
