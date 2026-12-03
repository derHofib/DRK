import type { KassenbuchungDto } from "@zimmerakte/shared";
import { formatBetrag } from "../../format";

/**
 * Reine Rechen- und Formathilfen des Kassenbuchs, ohne React -- damit Seite,
 * Konto in der Akte und Pruefskript dieselben Regeln teilen. Alle Summen
 * lassen stornierte Buchungen weg, wie der Server (kassenbuchung.service.ts
 * rechnet nur NOT storniert).
 */

/** "+30,00 €" / "−50,00 €": das Vorzeichen traegt die Bedeutung, nicht die Farbe allein. */
export function formatMitVorzeichen(cent: number): string {
  const betrag = formatBetrag(Math.abs(cent));
  if (cent > 0) return `+${betrag}`;
  // Echtes Minuszeichen (U+2212) statt Bindestrich: gleich breit wie das Plus,
  // damit Betraege in der Spalte rechtsbuendig sauber untereinander stehen.
  if (cent < 0) return `−${betrag}`;
  return betrag;
}

export interface Monatsrechnung {
  anfangCent: number;
  einnahmenCent: number;
  ausgabenCent: number;
  endeCent: number;
  anzahlEinnahmen: number;
  anzahlAusgaben: number;
}

/**
 * Kassenbuch-Rechnung eines Zeitraums: Anfangsbestand + Einnahmen − Ausgaben
 * = Endbestand. Der Anfangsbestand kommt vom Server (Summe vor dem Zeitraum),
 * Einnahmen und Ausgaben aus genau den Buchungen, die die Liste zeigt -- so
 * kann die Rechnung nie etwas enthalten, das in der Liste fehlt.
 */
export function monatsrechnung(buchungen: KassenbuchungDto[], anfangCent: number): Monatsrechnung {
  let einnahmenCent = 0;
  let ausgabenCent = 0;
  let anzahlEinnahmen = 0;
  let anzahlAusgaben = 0;
  for (const b of buchungen) {
    if (b.storniert) continue;
    if (b.betragCent > 0) {
      einnahmenCent += b.betragCent;
      anzahlEinnahmen++;
    } else {
      ausgabenCent += -b.betragCent;
      anzahlAusgaben++;
    }
  }
  return { anfangCent, einnahmenCent, ausgabenCent, endeCent: anfangCent + einnahmenCent - ausgabenCent, anzahlEinnahmen, anzahlAusgaben };
}

/**
 * Stand NACH jeder Buchung, chronologisch (Datum, dann Belegnummer). Nur fuer
 * EIN Konto sinnvoll (eine Person oder ein Haus): ueber gemischte Buchungen
 * gerechnet stand frueher neben „Jonas“ der Stand der ganzen Kasse und las
 * sich wie sein Kontostand. Stornierte tragen keinen Stand.
 */
export function laufendeStaende(buchungen: KassenbuchungDto[], anfangCent: number): Map<string, number> {
  const chronologisch = [...buchungen].sort((a, b) => a.datum.localeCompare(b.datum) || a.belegnummer - b.belegnummer);
  const staende = new Map<string, number>();
  let stand = anfangCent;
  for (const b of chronologisch) {
    if (b.storniert) continue;
    stand += b.betragCent;
    staende.set(b.id, stand);
  }
  return staende;
}

export interface Buchungstag {
  datum: string;
  buchungen: KassenbuchungDto[];
  /** Summe des Tages ohne stornierte. */
  summeCent: number;
}

/**
 * Nach Tagen gruppiert, neuester Tag zuerst, innerhalb des Tages die zuletzt
 * erfasste Belegnummer oben. Der Tageskopf erklaert nebenbei, warum
 * Belegnummern nicht dem Datum folgen: sie zaehlen die Erfassung, nicht den
 * Buchungstag.
 */
export function nachTagen(buchungen: KassenbuchungDto[]): Buchungstag[] {
  const tage = new Map<string, KassenbuchungDto[]>();
  for (const b of buchungen) {
    const liste = tage.get(b.datum) ?? [];
    liste.push(b);
    tage.set(b.datum, liste);
  }
  return [...tage.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([datum, liste]) => ({
      datum,
      buchungen: liste.sort((a, b) => b.belegnummer - a.belegnummer),
      summeCent: liste.filter((b) => !b.storniert).reduce((s, b) => s + b.betragCent, 0),
    }));
}

const WOCHENTAG = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
const WOCHENTAG_KURZ = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

/** "Montag, 30.11.2026" bzw. kurz "Mo 30.11." -- reines Stringrechnen ohne Zeitzone. */
export function tagTitel(datum: string, kurz = false): string {
  const [j, m, t] = datum.split("-").map(Number);
  const wt = new Date(Date.UTC(j, m - 1, t)).getUTCDay();
  const tt = String(t).padStart(2, "0");
  const mm = String(m).padStart(2, "0");
  return kurz ? `${WOCHENTAG_KURZ[wt]} ${tt}.${mm}.` : `${WOCHENTAG[wt]}, ${tt}.${mm}.${j}`;
}

/** Erster und letzter Tag eines Monats "JJJJ-MM". */
export function monatsGrenzen(monat: string): { von: string; bis: string } {
  const [j, m] = monat.split("-").map(Number);
  const letzter = new Date(Date.UTC(j, m, 0)).getUTCDate();
  return { von: `${monat}-01`, bis: `${monat}-${String(letzter).padStart(2, "0")}` };
}

/** ISO-Woche (Donnerstagsregel) samt ISO-Jahr eines Tages "JJJJ-MM-TT". */
export function isoWocheVonTag(datum: string): { jahr: number; woche: number; montag: string; sonntag: string } {
  const [j, m, t] = datum.split("-").map(Number);
  const d = new Date(Date.UTC(j, m - 1, t));
  const tagNr = (d.getUTCDay() + 6) % 7;
  const montag = new Date(d);
  montag.setUTCDate(d.getUTCDate() - tagNr);
  const donnerstag = new Date(montag);
  donnerstag.setUTCDate(montag.getUTCDate() + 3);
  const jahr = donnerstag.getUTCFullYear();
  const woche = 1 + Math.floor((donnerstag.getTime() - Date.UTC(jahr, 0, 1)) / (7 * 86400000));
  const sonntag = new Date(montag);
  sonntag.setUTCDate(montag.getUTCDate() + 6);
  return { jahr, woche, montag: montag.toISOString().slice(0, 10), sonntag: sonntag.toISOString().slice(0, 10) };
}

/** Montag der ISO-Woche als "JJJJ-MM-TT" -- Gegenstueck zu isoWocheVonTag. */
export function montagDerWoche(jahr: number, woche: number): string {
  const jan4 = new Date(Date.UTC(jahr, 0, 4));
  const montag = new Date(jan4);
  montag.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7) + (woche - 1) * 7);
  return montag.toISOString().slice(0, 10);
}

/** "30.11.–06.12." */
export function wochenSpanne(montag: string, sonntag: string): string {
  const kurz = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.`;
  return `${kurz(montag)}–${kurz(sonntag)}`;
}
