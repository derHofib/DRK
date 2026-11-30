import type { Bundesland } from "@zimmerakte/shared";

/**
 * Ortszeit Europe/Berlin ohne Bibliothek. Arbeitszeit haengt an der Uhrzeit vor
 * Ort (Nachtzeit 23-6 Uhr, Sonntag 0-24 Uhr), gespeichert ist UTC. Nachtdienste
 * laufen durch die Zeitumstellung -- die Nacht auf den letzten Oktobersonntag hat
 * 25 Stunden, und genau die muss richtig gezaehlt werden.
 *
 * Der Versatz wird je UTC-Stunde einmal ueber Intl ermittelt und gemerkt: die
 * Minutenschleife der Berechnung fragt ihn hunderttausendfach ab, Intl je Minute
 * waere zu langsam.
 */
const fmt = new Intl.DateTimeFormat("en-US", {
  timeZone: "Europe/Berlin",
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});
const versatzCache = new Map<number, number>();

export function berlinVersatzMs(ms: number): number {
  const stunde = Math.floor(ms / 3_600_000);
  const gemerkt = versatzCache.get(stunde);
  if (gemerkt !== undefined) return gemerkt;
  const t: Record<string, number> = {};
  for (const p of fmt.formatToParts(new Date(stunde * 3_600_000))) if (p.type !== "literal") t[p.type] = Number(p.value);
  const lokal = Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute);
  const versatz = lokal - stunde * 3_600_000;
  if (versatzCache.size > 200_000) versatzCache.clear();
  versatzCache.set(stunde, versatz);
  return versatz;
}

export interface Ortszeit {
  datum: string;
  /** Minute des Tages, 0..1439 */
  minute: number;
  /** 0 = Sonntag ... 6 = Samstag */
  wochentag: number;
}

export function ortszeit(ms: number): Ortszeit {
  const d = new Date(ms + berlinVersatzMs(ms));
  return {
    datum: d.toISOString().slice(0, 10),
    minute: d.getUTCHours() * 60 + d.getUTCMinutes(),
    wochentag: d.getUTCDay(),
  };
}

export function berlinDatum(ms: number): string {
  return ortszeit(ms).datum;
}

/** UTC-Millisekunden fuer eine Ortszeit (Datum + "HH:MM"). In der doppelten Stunde im Oktober: die erste. */
export function berlinZuUtc(datum: string, uhrzeit = "00:00"): number {
  const [j, m, t] = datum.split("-").map(Number);
  const [h, min] = uhrzeit.split(":").map(Number);
  const lokal = Date.UTC(j, m - 1, t, h, min);
  let ms = lokal - berlinVersatzMs(lokal - 3_600_000);
  ms = lokal - berlinVersatzMs(ms);
  return ms;
}

export function tagePlus(datum: string, n: number): string {
  const d = new Date(`${datum}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function wochentagVon(datum: string): number {
  return new Date(`${datum}T00:00:00Z`).getUTCDay();
}

export function monatsTage(monat: string): string[] {
  const [j, m] = monat.split("-").map(Number);
  const anzahl = new Date(Date.UTC(j, m, 0)).getUTCDate();
  return Array.from({ length: anzahl }, (_, i) => `${monat}-${String(i + 1).padStart(2, "0")}`);
}

export function uhrzeitMinuten(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

// ---------------------------------------------------------------------------
// Feiertage
// ---------------------------------------------------------------------------

/** Ostersonntag nach Gauss/Meeus (gregorianisch). */
function ostersonntag(jahr: number): string {
  const a = jahr % 19;
  const b = Math.floor(jahr / 100);
  const c = jahr % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const monat = Math.floor((h + l - 7 * m + 114) / 31);
  const tag = ((h + l - 7 * m + 114) % 31) + 1;
  return `${jahr}-${String(monat).padStart(2, "0")}-${String(tag).padStart(2, "0")}`;
}

const feiertagCache = new Map<string, Map<string, string>>();

/**
 * Gesetzliche Feiertage je Bundesland (landesweit). Feiertage, die nur in
 * einzelnen Gemeinden gelten (Augsburger Friedensfest, Mariä Himmelfahrt in
 * katholischen Gemeinden Bayerns, Fronleichnam in Teilen Sachsens und
 * Thüringens), sind bewusst nicht dabei: sie haengen an der Gemeinde der
 * Einrichtung, die hecaso nicht kennt.
 */
export function feiertage(jahr: number, land: Bundesland): Map<string, string> {
  const schluessel = `${jahr}-${land}`;
  const gemerkt = feiertagCache.get(schluessel);
  if (gemerkt) return gemerkt;
  const ostern = ostersonntag(jahr);
  const f = new Map<string, string>();
  const fest = (mmtt: string, name: string) => f.set(`${jahr}-${mmtt}`, name);
  const beweglich = (abstand: number, name: string) => f.set(tagePlus(ostern, abstand), name);
  const in_ = (...laender: Bundesland[]) => laender.includes(land);

  fest("01-01", "Neujahr");
  if (in_("BW", "BY", "ST")) fest("01-06", "Heilige Drei Könige");
  if (in_("BE", "MV")) fest("03-08", "Internationaler Frauentag");
  beweglich(-2, "Karfreitag");
  if (in_("BB")) beweglich(0, "Ostersonntag");
  beweglich(1, "Ostermontag");
  fest("05-01", "Tag der Arbeit");
  beweglich(39, "Christi Himmelfahrt");
  if (in_("BB")) beweglich(49, "Pfingstsonntag");
  beweglich(50, "Pfingstmontag");
  if (in_("BW", "BY", "HE", "NW", "RP", "SL")) beweglich(60, "Fronleichnam");
  if (in_("SL")) fest("08-15", "Mariä Himmelfahrt");
  if (in_("TH")) fest("09-20", "Weltkindertag");
  fest("10-03", "Tag der Deutschen Einheit");
  if (in_("BB", "HB", "HH", "MV", "NI", "SN", "ST", "SH", "TH")) fest("10-31", "Reformationstag");
  if (in_("BW", "BY", "NW", "RP", "SL")) fest("11-01", "Allerheiligen");
  if (in_("SN")) {
    // Mittwoch vor dem 23. November.
    let d = `${jahr}-11-22`;
    while (wochentagVon(d) !== 3) d = tagePlus(d, -1);
    f.set(d, "Buß- und Bettag");
  }
  fest("12-25", "1. Weihnachtstag");
  fest("12-26", "2. Weihnachtstag");
  feiertagCache.set(schluessel, f);
  return f;
}

export function feiertagName(datum: string, land: Bundesland): string | null {
  return feiertage(Number(datum.slice(0, 4)), land).get(datum) ?? null;
}
