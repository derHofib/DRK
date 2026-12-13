import type { PoolClient } from "pg";
import {
  GESPRAECH_ART_LABEL,
  KLIENT_EINTRAG_ART_LABEL,
  protokollKurzfassung,
  type FeldWerte,
  type FormularDefinition,
  type GespraechArt,
  type KlientEintragArt,
} from "@zimmerakte/shared";
import { zuKontaktDto, zuStammdatenDto, type KlientKontakt, type KlientStammdaten } from "../klienten/klient.service";

/**
 * Was eine Akte in einem Zeitraum enthaelt -- ohne Dateiinhalte. Dieselbe
 * Sammlung baut den Auswahlbaum UND prueft beim Export die Auswahl: was
 * nicht hier drin steht (fremde Akte, ausserhalb des Zeitraums, Entwurf),
 * kann auch nicht exportiert werden. Ein zweiter, eigener Pruefweg fuer den
 * Export koennte von diesem hier abweichen.
 *
 * Kein WHERE mandant_id (Regel 2): RLS trennt die Traeger.
 */
export interface Bestand {
  klient: { vorname: string; nachname: string; aktenzeichen: string; amt: string; geburtsdatum: string | null };
  stammdaten: KlientStammdaten | null;
  kontakte: KlientKontakt[];
  belegungen: { standortName: string; zimmerNummer: string; einzug: string; auszug: string | null }[];
  verlauf: { zeitpunkt: string; artLabel: string; zusatz: string | null; text: string; autorName: string | null }[];
  tagesberichte: {
    id: string;
    datum: string;
    text: string;
    autorName: string | null;
    formulare: string[];
    anhaenge: AnhangMeta[];
  }[];
  protokolle: { id: string; datum: string; formularId: string; formularName: string; autorName: string | null }[];
  formularExporte: Map<string, { id: string; name: string; istStandard: boolean }[]>;
  hilfeplaene: {
    von: string;
    bis: string | null;
    naechstesGespraech: string | null;
    bemerkung: string | null;
    ziele: {
      titel: string;
      beschreibung: string | null;
      faelligAm: string | null;
      verworfen: boolean;
      fortschritt: number | null;
      eintraege: { am: string; fortschritt: number; notiz: string | null }[];
    }[];
  }[];
  kassenbuchungen: {
    datum: string;
    typBezeichnung: string;
    richtung: "einzahlung" | "auszahlung";
    betragCent: number;
    verwendungszweck: string;
    storniert: boolean;
  }[];
  kostenuebernahmen: { amt: string; von: string; bis: string | null }[];
  rechnungen: { id: string; datum: string; betragCent: number; beschreibung: string; status: string; beleg: AnhangMeta | null }[];
  termine: { datum: string; uhrzeit: string | null; titel: string; ort: string | null; abgesagt: boolean }[];
}

export interface AnhangMeta {
  id: string;
  dateiname: string;
  mimeType: string;
  bytes: number;
}

const BERLIN_DATUM = "(%s AT TIME ZONE 'Europe/Berlin')::date";
const berlinDatum = (spalte: string) => BERLIN_DATUM.replace("%s", spalte);

/** Grenzen inklusiv; ohne Zeitraum die ganze Akte. */
export async function bestandLesen(client: PoolClient, klientId: string, von: string | null, bis: string | null): Promise<Bestand | null> {
  const v = von ?? "0001-01-01";
  const b = bis ?? "9999-12-31";

  const { rows: klientRows } = await client.query(
    "SELECT vorname, nachname, aktenzeichen, (SELECT bezeichnung FROM amt WHERE id = klient.amt_id) AS amt, geburtsdatum FROM klient WHERE id = $1",
    [klientId]
  );
  if (klientRows.length === 0) return null;

  const { rows: stammdatenRows } = await client.query(
    `SELECT ks.*, ben.name AS bezugsbetreuer_name
     FROM klient_stammdaten ks LEFT JOIN benutzer ben ON ben.id = ks.bezugsbetreuer_id
     WHERE ks.klient_id = $1`,
    [klientId]
  );
  const { rows: kontaktRows } = await client.query(
    "SELECT id, beziehung, name, adresse, email, telefon FROM klient_kontakt WHERE klient_id = $1 ORDER BY erstellt_am",
    [klientId]
  );
  const { rows: belegungRows } = await client.query(
    `SELECT s.name AS standort_name, z.nummer AS zimmer_nummer, bel.einzug, bel.auszug
     FROM belegung bel JOIN zimmer z ON z.id = bel.zimmer_id JOIN standort s ON s.id = z.standort_id
     WHERE bel.klient_id = $1 ORDER BY bel.einzug`,
    [klientId]
  );

  // Verlauf wie im Aktenauszug: nur die erfassten Eintraege, in der
  // korrigierten Fassung. Abgeleitete Ereignisse (Einzug, Kostenuebernahme)
  // stehen schon in ihren eigenen Bereichen.
  const { rows: eintragRows } = await client.query<{
    zeitpunkt: Date;
    art: KlientEintragArt;
    text: string;
    gegenueber: string | null;
    richtung: string | null;
    gespraech_art: GespraechArt | null;
    autor_name: string | null;
  }>(
    `SELECT e.zeitpunkt, e.art, e.text, e.gegenueber, e.richtung, e.gespraech_art, ben.name AS autor_name
     FROM klient_eintrag e LEFT JOIN benutzer ben ON ben.id = e.autor_id
     WHERE e.klient_id = $1 AND ${berlinDatum("e.zeitpunkt")} BETWEEN $2 AND $3
     ORDER BY e.zeitpunkt, e.erstellt_am`,
    [klientId, v, b]
  );

  const { rows: berichtRows } = await client.query<{
    id: string;
    datum: string;
    text: string;
    autor_name: string | null;
    formulare: { name: string; definition: FormularDefinition; werte: FeldWerte }[];
    anhaenge: AnhangMeta[];
  }>(
    `SELECT t.id, t.datum, t.text, ben.name AS autor_name,
            COALESCE((SELECT json_agg(json_build_object(
                'name', f.name, 'definition', fv.definition,
                'werte', (SELECT COALESCE(jsonb_object_agg(w.feld_schluessel, COALESCE(
                            to_jsonb(w.wert_text), to_jsonb(w.wert_zahl), to_jsonb(w.wert_datum::text),
                            to_jsonb(left(w.wert_zeit::text, 5)), to_jsonb(w.wert_bool), to_jsonb(w.wert_liste))), '{}')
                          FROM protokoll_wert w WHERE w.protokoll_id = p.id)) ORDER BY f.name)
              FROM protokoll p JOIN formular_version fv ON fv.id = p.formular_version_id JOIN formular f ON f.id = fv.formular_id
              WHERE p.tagesbericht_id = t.id AND p.abgeschlossen_am IS NOT NULL), '[]') AS formulare,
            COALESCE((SELECT json_agg(json_build_object('id', d.id, 'dateiname', d.dateiname, 'mimeType', d.mime_type,
                'bytes', octet_length(d.inhalt)) ORDER BY d.erstellt_am)
              FROM tagesbericht_dokument d WHERE d.tagesbericht_id = t.id), '[]') AS anhaenge
     FROM tagesbericht t LEFT JOIN benutzer ben ON ben.id = t.autor_id
     WHERE t.klient_id = $1 AND t.datum BETWEEN $2 AND $3
     ORDER BY t.datum, t.erstellt_am`,
    [klientId, v, b]
  );

  // Eigenstaendige, abgeschlossene Protokolle. Entwuerfe gehoeren noch nicht
  // zur Akte; Protokolle an einem Tagesbericht stehen in dessen Kurzfassung.
  const { rows: protokollRows } = await client.query<{
    id: string;
    bezugsdatum: string;
    formular_id: string;
    formular_name: string;
    autor_name: string | null;
  }>(
    `SELECT p.id, p.bezugsdatum, f.id AS formular_id, f.name AS formular_name, ben.name AS autor_name
     FROM protokoll p
     JOIN formular_version fv ON fv.id = p.formular_version_id
     JOIN formular f ON f.id = fv.formular_id
     LEFT JOIN benutzer ben ON ben.id = p.autor_id
     WHERE p.klient_id = $1 AND p.tagesbericht_id IS NULL AND p.abgeschlossen_am IS NOT NULL
       AND p.bezugsdatum BETWEEN $2 AND $3
     ORDER BY f.name, p.bezugsdatum, p.erstellt_am`,
    [klientId, v, b]
  );
  const formularIds = [...new Set(protokollRows.map((p) => p.formular_id))];
  const { rows: exportRows } = await client.query<{ id: string; formular_id: string; name: string; ist_standard: boolean }>(
    `SELECT e.id, e.formular_id, v.name, e.ist_standard
     FROM pdf_export e
     JOIN LATERAL (SELECT name, zielgruppe FROM pdf_export_version x WHERE x.pdf_export_id = e.id ORDER BY x.nummer DESC LIMIT 1) v ON true
     WHERE e.formular_id = ANY($1) AND e.stillgelegt_am IS NULL AND v.zielgruppe = 'intern'
     ORDER BY e.ist_standard DESC, e.angelegt_am`,
    [formularIds]
  );
  const formularExporte = new Map<string, { id: string; name: string; istStandard: boolean }[]>();
  for (const e of exportRows) {
    const liste = formularExporte.get(e.formular_id) ?? [];
    liste.push({ id: e.id, name: e.name, istStandard: e.ist_standard });
    formularExporte.set(e.formular_id, liste);
  }

  // Hilfeplaene, deren Zeitraum den gewaehlten beruehrt; dazu die
  // Fortschritts-Eintraege aus dem gewaehlten Zeitraum.
  const { rows: hpRows } = await client.query<{
    id: string;
    von: string;
    bis: string | null;
    naechstes_gespraech: string | null;
    bemerkung: string | null;
  }>(
    `SELECT id, von, bis, naechstes_gespraech, bemerkung FROM hilfeplan
     WHERE klient_id = $1 AND von <= $3 AND (bis IS NULL OR bis >= $2)
     ORDER BY von`,
    [klientId, v, b]
  );
  const { rows: zielRows } = await client.query<{
    id: string;
    hilfeplan_id: string;
    titel: string;
    beschreibung: string | null;
    faellig_am: string | null;
    verworfen: boolean;
    fortschritt: number | null;
    eintraege: { am: string; fortschritt: number; notiz: string | null }[];
  }>(
    `SELECT z.id, z.hilfeplan_id, z.titel, z.beschreibung, z.faellig_am, z.verworfen_am IS NOT NULL AS verworfen,
            (SELECT zv.fortschritt FROM hilfeplan_ziel_verlauf zv WHERE zv.ziel_id = z.id
             ORDER BY zv.erstellt_am DESC LIMIT 1) AS fortschritt,
            COALESCE((SELECT json_agg(json_build_object('am', ${berlinDatum("zv.erstellt_am")}, 'fortschritt', zv.fortschritt, 'notiz', zv.notiz)
                ORDER BY zv.erstellt_am)
              FROM hilfeplan_ziel_verlauf zv
              WHERE zv.ziel_id = z.id AND ${berlinDatum("zv.erstellt_am")} BETWEEN $2 AND $3), '[]') AS eintraege
     FROM hilfeplan_ziel z
     WHERE z.hilfeplan_id = ANY($1)
     ORDER BY z.erstellt_am`,
    [hpRows.map((h) => h.id), v, b]
  );

  const { rows: kassenRows } = await client.query(
    `SELECT bu.datum, t.bezeichnung AS typ_bezeichnung,
            CASE WHEN bu.betrag_cent < 0 THEN 'auszahlung' ELSE 'einzahlung' END AS richtung,
            ABS(bu.betrag_cent) AS betrag_cent, bu.verwendungszweck, bu.storniert
     FROM kassenbuchung bu JOIN kassenbuchung_typ t ON t.id = bu.typ_id
     WHERE bu.klient_id = $1 AND bu.datum BETWEEN $2 AND $3
     ORDER BY bu.datum, bu.erstellt_am`,
    [klientId, v, b]
  );

  const { rows: kuRows } = await client.query(
    `SELECT (SELECT bezeichnung FROM amt WHERE id = kostenuebernahme.amt_id) AS amt, von, bis FROM kostenuebernahme
     WHERE klient_id = $1 AND von <= $3 AND (bis IS NULL OR bis >= $2) ORDER BY von`,
    [klientId, v, b]
  );

  const { rows: rechnungRows } = await client.query<{
    id: string;
    datum: string;
    betrag_cent: number;
    beschreibung: string;
    status: string;
    beleg: AnhangMeta | null;
  }>(
    `SELECT r.id, ${berlinDatum("r.erstellt_am")}::text AS datum, r.betrag_cent, r.beschreibung, sw.status,
            (SELECT json_build_object('id', d.id, 'dateiname', d.dateiname, 'mimeType', d.mime_type, 'bytes', octet_length(d.inhalt))
             FROM rechnung_dokument d WHERE d.rechnung_id = r.id LIMIT 1) AS beleg
     FROM rechnung r
     JOIN LATERAL (SELECT status FROM rechnung_statuswechsel WHERE rechnung_id = r.id ORDER BY lfd_nr DESC LIMIT 1) sw ON true
     WHERE r.klient_id = $1 AND ${berlinDatum("r.erstellt_am")} BETWEEN $2 AND $3
     ORDER BY r.erstellt_am`,
    [klientId, v, b]
  );

  // Termine: RLS (termin_sichtbar, 0053) laesst nur die durch, die diese
  // Person ohnehin im Kalender sieht.
  const { rows: terminRows } = await client.query<{
    datum: string;
    uhrzeit: string | null;
    titel: string;
    ort: string | null;
    abgesagt: boolean;
  }>(
    `SELECT ${berlinDatum("t.beginn")}::text AS datum,
            CASE WHEN t.ganztaegig THEN NULL
                 ELSE to_char(t.beginn AT TIME ZONE 'Europe/Berlin', 'HH24:MI') || '–' || to_char(t.ende AT TIME ZONE 'Europe/Berlin', 'HH24:MI') END AS uhrzeit,
            t.titel, t.ort, t.abgesagt_am IS NOT NULL AS abgesagt
     FROM termin t
     WHERE EXISTS (SELECT 1 FROM termin_teilnehmer tt WHERE tt.termin_id = t.id AND tt.klient_id = $1)
       AND ${berlinDatum("t.beginn")} BETWEEN $2 AND $3
     ORDER BY t.beginn`,
    [klientId, v, b]
  );

  const k = klientRows[0];
  return {
    klient: { vorname: k.vorname, nachname: k.nachname, aktenzeichen: k.aktenzeichen, amt: k.amt, geburtsdatum: k.geburtsdatum },
    stammdaten: stammdatenRows.length > 0 ? zuStammdatenDto(stammdatenRows[0]) : null,
    kontakte: kontaktRows.map(zuKontaktDto),
    belegungen: belegungRows.map((r) => ({ standortName: r.standort_name, zimmerNummer: r.zimmer_nummer, einzug: r.einzug, auszug: r.auszug })),
    verlauf: eintragRows.map((e) => ({
      zeitpunkt: new Date(e.zeitpunkt).toLocaleString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "medium", timeStyle: "short" }),
      artLabel: e.gespraech_art ? GESPRAECH_ART_LABEL[e.gespraech_art] : KLIENT_EINTRAG_ART_LABEL[e.art],
      zusatz: e.art === "telefonat" ? `${e.richtung === "eingehend" ? "von" : "an"} ${e.gegenueber ?? "?"}` : e.gegenueber,
      text: e.text,
      autorName: e.autor_name,
    })),
    tagesberichte: berichtRows.map((t) => ({
      id: t.id,
      datum: t.datum,
      text: t.text,
      autorName: t.autor_name,
      formulare: t.formulare
        .map((f) => {
          const kurz = protokollKurzfassung(f.definition, f.werte);
          return kurz ? `${f.name}: ${kurz}` : f.name;
        }),
      anhaenge: t.anhaenge,
    })),
    protokolle: protokollRows.map((p) => ({
      id: p.id,
      datum: p.bezugsdatum,
      formularId: p.formular_id,
      formularName: p.formular_name,
      autorName: p.autor_name,
    })),
    formularExporte,
    hilfeplaene: hpRows.map((h) => ({
      von: h.von,
      bis: h.bis,
      naechstesGespraech: h.naechstes_gespraech,
      bemerkung: h.bemerkung,
      ziele: zielRows
        .filter((z) => z.hilfeplan_id === h.id)
        .map((z) => ({
          titel: z.titel,
          beschreibung: z.beschreibung,
          faelligAm: z.faellig_am,
          verworfen: z.verworfen,
          fortschritt: z.fortschritt,
          eintraege: z.eintraege,
        })),
    })),
    kassenbuchungen: kassenRows.map((r) => ({
      datum: r.datum,
      typBezeichnung: r.typ_bezeichnung,
      richtung: r.richtung,
      betragCent: r.betrag_cent,
      verwendungszweck: r.verwendungszweck,
      storniert: r.storniert,
    })),
    kostenuebernahmen: kuRows.map((r) => ({ amt: r.amt, von: r.von, bis: r.bis })),
    rechnungen: rechnungRows.map((r) => ({
      id: r.id,
      datum: r.datum,
      betragCent: r.betrag_cent,
      beschreibung: r.beschreibung,
      status: r.status,
      beleg: r.beleg,
    })),
    termine: terminRows,
  };
}

/** Die Dateiinhalte zu Anhaengen, erst beim Export und nur fuer die gewaehlten. */
export async function anhaengeLesen(
  client: PoolClient,
  tagesberichtDokumentIds: string[],
  rechnungDokumentIds: string[]
): Promise<Map<string, Buffer>> {
  const inhalte = new Map<string, Buffer>();
  if (tagesberichtDokumentIds.length > 0) {
    const { rows } = await client.query<{ id: string; inhalt: Buffer }>(
      "SELECT id, inhalt FROM tagesbericht_dokument WHERE id = ANY($1)",
      [tagesberichtDokumentIds]
    );
    for (const r of rows) inhalte.set(r.id, r.inhalt);
  }
  if (rechnungDokumentIds.length > 0) {
    const { rows } = await client.query<{ id: string; inhalt: Buffer }>(
      "SELECT id, inhalt FROM rechnung_dokument WHERE id = ANY($1)",
      [rechnungDokumentIds]
    );
    for (const r of rows) inhalte.set(r.id, r.inhalt);
  }
  return inhalte;
}
