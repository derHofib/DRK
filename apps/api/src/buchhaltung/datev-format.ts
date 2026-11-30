import type { DatevEinstellungDto, DatevNamensregel } from "@zimmerakte/shared";
import { nachWindows1252 } from "./windows-1252";

/**
 * Buchungsstapel im DATEV-Format ("EXTF", Kategorie 21, Formatversion 13).
 * Reine Funktionen ohne Datenbank, damit der Formattest jede Spalte pruefen
 * kann, ohne einen Export anzulegen.
 *
 * Aufbau: Zeile 1 = Kopf (31 Felder), Zeile 2 = Spaltennamen, danach eine
 * Zeile je Buchung. Semikolon, Dezimalkomma, CRLF, Windows-1252. Text steht
 * in Anfuehrungszeichen, Zahlen und Datum nicht.
 *
 * Feldreihenfolge nach der DATEV-Formatbeschreibung (Dok.-Nr. 1036228),
 * gegengelesen an einer verbreiteten freien Umsetzung (ledermann/datev).
 * Geschrieben werden nur die ersten 38 Spalten bis KOST2; die uebrigen 87
 * sind fuer eine Kasse leer, und DATEV liest kuerzere Zeilen (DATEVs eigene
 * Beispieldatei hat ebenfalls weniger Spalten). VOR dem ersten echten Einsatz
 * gehoert ein Probeimport bei einer Kanzlei dazu (Konzept, Frage 2).
 */

export const DATEV_KOPF = { kennzeichen: "EXTF", version: 700, kategorie: 21, formatname: "Buchungsstapel", formatversion: 13 } as const;

export const DATEV_SPALTEN: readonly string[] = [
  "Umsatz (ohne Soll/Haben-Kz)",
  "Soll/Haben-Kennzeichen",
  "WKZ Umsatz",
  "Kurs",
  "Basis-Umsatz",
  "WKZ Basis-Umsatz",
  "Konto",
  "Gegenkonto (ohne BU-Schlüssel)",
  "BU-Schlüssel",
  "Belegdatum",
  "Belegfeld 1",
  "Belegfeld 2",
  "Skonto",
  "Buchungstext",
  "Postensperre",
  "Diverse Adressnummer",
  "Geschäftspartnerbank",
  "Sachverhalt",
  "Zinssperre",
  "Beleglink",
  ...Array.from({ length: 8 }, (_, i) => [`Beleginfo - Art ${i + 1}`, `Beleginfo - Inhalt ${i + 1}`]).flat(),
  "KOST1 - Kostenstelle",
  "KOST2 - Kostenstelle",
];

export const SPALTE = {
  umsatz: 0,
  sollHaben: 1,
  wkz: 2,
  konto: 6,
  gegenkonto: 7,
  bu: 8,
  belegdatum: 9,
  belegfeld1: 10,
  belegfeld2: 11,
  buchungstext: 13,
  kost1: 36,
  kost2: 37,
} as const;

export interface DatevZeile {
  umsatzCent: number; // immer > 0
  sollHaben: "S" | "H";
  konto: number;
  gegenkonto: number;
  buSchluessel: string | null;
  datum: string; // JJJJ-MM-TT
  belegfeld1: string;
  belegfeld2: string;
  buchungstext: string;
  kost1: string;
  kost2: string;
}

export interface DatevStapelInput {
  einstellung: DatevEinstellungDto;
  /** JJJJ-MM */
  monat: string;
  bezeichnung: string;
  erzeugtAm: Date;
  zeilen: DatevZeile[];
}

const MAX = { buchungstext: 60, belegfeld1: 36, belegfeld2: 12, kost: 36, bezeichnung: 30 } as const;

/** Text fuer ein Textfeld: ohne Zeilenumbrueche und Anfuehrungszeichen, gekuerzt. */
export function datevText(wert: string, max: number): string {
  return wert.replace(/[\r\n\t]+/g, " ").replace(/"/g, "'").replace(/;/g, ",").trim().slice(0, max);
}

/** Belegfelder erlauben nur A-Z, 0-9 und $&%*+-/ (DATEV prueft das beim Einlesen). */
export function datevBelegfeld(wert: string, max: number): string {
  return wert.replace(/[^A-Za-z0-9$&%*+\-/]/g, "").slice(0, max);
}

function q(text: string): string {
  return `"${text}"`;
}

export function datevBetrag(cent: number): string {
  const a = Math.abs(cent);
  return `${Math.floor(a / 100)},${String(a % 100).padStart(2, "0")}`;
}

function jjjjmmtt(d: string): string {
  return d.replace(/-/g, "");
}

function zeitstempel(d: Date): string {
  const p = (n: number, l = 2) => String(n).padStart(l, "0");
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}${p(d.getUTCMilliseconds(), 3)}`;
}

/** Monatsletzter, ohne Zeitzonen-Fallen. */
export function monatsende(monat: string): string {
  const [j, m] = monat.split("-").map(Number);
  const tage = new Date(Date.UTC(j, m, 0)).getUTCDate();
  return `${monat}-${String(tage).padStart(2, "0")}`;
}

/** Beginn des Wirtschaftsjahres, in dem der Monat liegt. */
export function wjBeginn(monat: string, wjBeginnMonat: number): string {
  const [j, m] = monat.split("-").map(Number);
  const jahr = m >= wjBeginnMonat ? j : j - 1;
  return `${jahr}-${String(wjBeginnMonat).padStart(2, "0")}-01`;
}

const SKR: Record<DatevEinstellungDto["kontenrahmen"], string> = { skr03: "03", skr04: "04", skr49: "49", eigener: "" };

export function datevKopfzeile(input: Omit<DatevStapelInput, "zeilen">): string[] {
  const e = input.einstellung;
  return [
    q(DATEV_KOPF.kennzeichen),
    String(DATEV_KOPF.version),
    String(DATEV_KOPF.kategorie),
    q(DATEV_KOPF.formatname),
    String(DATEV_KOPF.formatversion),
    zeitstempel(input.erzeugtAm),
    "", // importiert: setzt DATEV
    q(""), // Herkunft: setzt DATEV beim Einlesen
    q("hecaso"),
    q(""),
    String(e.beraternummer ?? ""),
    String(e.mandantennummer ?? ""),
    jjjjmmtt(wjBeginn(input.monat, e.wjBeginnMonat)),
    String(e.sachkontenlaenge),
    jjjjmmtt(`${input.monat}-01`),
    jjjjmmtt(monatsende(input.monat)),
    q(datevText(input.bezeichnung, MAX.bezeichnung)),
    q(e.diktatkuerzel ?? ""),
    "1", // Buchungstyp: Finanzbuchfuehrung
    "0", // Rechnungslegungszweck: unabhaengig
    e.festschreiben ? "1" : "0",
    q("EUR"),
    "",
    q(""),
    "",
    "",
    q(SKR[e.kontenrahmen]),
    "",
    "",
    q(""),
    q(""),
  ];
}

export function datevBuchungszeile(z: DatevZeile): string[] {
  const felder: string[] = DATEV_SPALTEN.map(() => "");
  felder[SPALTE.umsatz] = datevBetrag(z.umsatzCent);
  felder[SPALTE.sollHaben] = q(z.sollHaben);
  felder[SPALTE.wkz] = q("EUR");
  felder[SPALTE.konto] = String(z.konto);
  felder[SPALTE.gegenkonto] = String(z.gegenkonto);
  felder[SPALTE.bu] = q(z.buSchluessel ?? "");
  // TTMM -- das Jahr steht im Kopf (Datum vom/bis).
  felder[SPALTE.belegdatum] = z.datum.slice(8, 10) + z.datum.slice(5, 7);
  felder[SPALTE.belegfeld1] = q(datevBelegfeld(z.belegfeld1, MAX.belegfeld1));
  felder[SPALTE.belegfeld2] = q(datevBelegfeld(z.belegfeld2, MAX.belegfeld2));
  felder[SPALTE.buchungstext] = q(datevText(z.buchungstext, MAX.buchungstext));
  felder[SPALTE.kost1] = q(datevText(z.kost1, MAX.kost));
  felder[SPALTE.kost2] = q(datevText(z.kost2, MAX.kost));
  return felder;
}

/** Der ganze Stapel als Text (fuer Tests) ... */
export function datevStapelText(input: DatevStapelInput): string {
  const zeilen = [datevKopfzeile(input), [...DATEV_SPALTEN], ...input.zeilen.map(datevBuchungszeile)];
  return zeilen.map((z) => z.join(";")).join("\r\n") + "\r\n";
}

/** ... und als Bytes, so wie DATEV sie einliest. */
export function datevStapel(input: DatevStapelInput): Buffer {
  return nachWindows1252(datevStapelText(input));
}

// ---------------------------------------------------------------------------
// Buchungstext
// ---------------------------------------------------------------------------

export interface PersonFuerText {
  vorname: string;
  nachname: string;
  aktenzeichen: string;
}

export function initialen(vorname: string, nachname: string): string {
  const erster = (s: string) => (s.trim()[0] ? `${s.trim()[0].toUpperCase()}.` : "");
  return [erster(vorname), erster(nachname)].filter(Boolean).join(" ");
}

export function personImText(p: PersonFuerText, regel: DatevNamensregel): string {
  if (regel === "name") return `${p.vorname} ${p.nachname}`.trim();
  if (regel === "initialen") return `${initialen(p.vorname, p.nachname)} · ${p.aktenzeichen}`;
  return p.aktenzeichen;
}

/**
 * "HZL KW 48 · BW-2026-014" bzw. "Kino Gruppenausflug". Gekuerzt wird der
 * vordere Teil, nie die Personenangabe: ohne sie findet die Leitung die
 * Buchung bei einer Nachfrage der Kanzlei nicht wieder.
 */
export function buchungstext(teile: {
  typ: string;
  zweck: string | null;
  isoWoche: number | null;
  person: string | null;
  storno: boolean;
}): string {
  const vorne = [teile.storno ? "Storno" : "", teile.typ, teile.isoWoche ? `KW ${teile.isoWoche}` : "", teile.zweck ?? ""]
    .map((s) => s.replace(/[\r\n\t]+/g, " ").trim())
    .filter(Boolean)
    .join(" ");
  if (!teile.person) return datevText(vorne, MAX.buchungstext);
  const hinten = ` · ${teile.person}`;
  const platz = Math.max(0, MAX.buchungstext - hinten.length);
  const gekuerzt = vorne.length > platz ? `${vorne.slice(0, Math.max(0, platz - 1))}…` : vorne;
  return datevText(`${gekuerzt}${hinten}`, MAX.buchungstext);
}

/** "KB-01151" -- dieselbe Schreibweise wie in der App. */
export function belegnummerText(nr: number): string {
  return `KB-${String(nr).padStart(5, "0")}`;
}
