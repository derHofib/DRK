import type { KassenbuchungDto, WochenuebersichtEintragDto } from "@zimmerakte/shared";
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

/**
 * Stand NACH jeder Buchung, chronologisch (Datum, dann Belegnummer). Nur fuer
 * EIN Konto sinnvoll (eine Person oder ein Haus): ueber gemischte Buchungen
 * gerechnet stand frueher neben „Jonas“ der Stand der ganzen Kasse und las
 * sich wie sein Kontostand. Stornierte tragen keinen Stand.
 */
export function laufendeStaende(buchungen: KassenbuchungDto[], anfangCent: number): Map<string, number> {
  // Startwert zuerst: er ist der Bestand am Stichtag, vor allem anderen.
  const chronologisch = [...buchungen].sort(
    (a, b) => a.datum.localeCompare(b.datum) || Number(b.herkunft === "startwert") - Number(a.herkunft === "startwert") || a.belegnummer - b.belegnummer
  );
  const staende = new Map<string, number>();
  let stand = anfangCent;
  for (const b of chronologisch) {
    // Der Spartopf (angespart) hat einen eigenen Stand, er zaehlt nicht zum verfuegbaren Geld.
    if (b.storniert || b.topf === "angespart") continue;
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
      summeCent: liste.filter((b) => !b.storniert && b.topf !== "angespart").reduce((s, b) => s + b.betragCent, 0),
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

/**
 * Eine Zeile der Liste: eine Einzelbuchung oder eine Sammelbuchung mit ihren
 * Teilen (Konzept Teil 2). Die Sammelbuchung traegt die Felder ihres Kopfs
 * (Teil 1: Unterschrift, Storno-Antrag, Belegnummer) und als Betrag die
 * Wirkung auf das verfuegbare Geld der Person -- Spargeld eingeschlossen,
 * denn es verlaesst den verfuegbaren Topf.
 */
export type KassenbuchEintrag = KassenbuchungDto & { teile: KassenbuchungDto[] };

export function zusammenfassen(buchungen: KassenbuchungDto[]): KassenbuchEintrag[] {
  const gruppen = new Map<string, KassenbuchungDto[]>();
  const ergebnis: KassenbuchEintrag[] = [];
  for (const b of buchungen) {
    if (!b.sammelId) {
      ergebnis.push({ ...b, teile: [] });
      continue;
    }
    const g = gruppen.get(b.sammelId);
    if (g) g.push(b);
    else {
      const neu = [b];
      gruppen.set(b.sammelId, neu);
      // Platzhalter an der Stelle des ersten Teils, wird unten gefuellt.
      ergebnis.push({ ...b, id: `sammel:${b.sammelId}`, teile: neu });
    }
  }
  return ergebnis.map((e) => {
    if (e.teile.length === 0) return e;
    const teile = [...e.teile].sort((a, b) => (a.sammelPos ?? 0) - (b.sammelPos ?? 0) || (a.topf === "verfuegbar" ? -1 : 1));
    const kopf = teile.find((t) => t.istSammelKopf) ?? teile[0];
    return {
      ...kopf,
      betragCent: teile.filter((t) => t.topf === "verfuegbar").reduce((s, t) => s + t.betragCent, 0),
      zahlungsweg: teile.find((t) => t.zahlungsweg !== "umbuchung")?.zahlungsweg ?? kopf.zahlungsweg,
      verwendungszweck: teile.map((t) => t.typBezeichnung).filter((v, i, a) => a.indexOf(v) === i).join(" · "),
      teile,
    };
  });
}

/** Teile fuer die Anzeige: das Umbuchungspaar (verfuegbar/angespart) ist EIN Teil. */
export function sichtbareTeile(e: KassenbuchEintrag): KassenbuchungDto[] {
  return e.teile.filter((t) => !(t.zahlungsweg === "umbuchung" && t.topf === "angespart"));
}

/** "KB-00090-2" fuer Teil 2 einer Sammelbuchung. */
export function teilNummer(beleg: string, pos: number | null): string {
  return pos ? `${beleg}-${pos}` : beleg;
}

/** Quittung in einem neuen Tab: das Fenster sofort im Klick oeffnen, sonst blockt der Browser es nach dem Laden. */
export async function quittungOeffnen(buchungId: string, ladeUrl: (id: string) => Promise<string>): Promise<void> {
  const fenster = window.open("", "_blank");
  try {
    const url = await ladeUrl(buchungId);
    if (fenster) fenster.location.href = url;
    else window.location.href = url;
  } catch (err) {
    fenster?.close();
    throw err;
  }
}

/** Cent aus einer Eingabe wie "20,50" -- NaN, wenn nicht lesbar. */
export function centAusEingabe(text: string): number {
  const roh = text.trim();
  // "1.234,50" (deutsch) oder "20.50": Punkte nur entfernen, wenn ein Komma da ist.
  const t = roh.includes(",") ? roh.replace(/\./g, "").replace(",", ".") : roh;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return Number.NaN;
  return Math.round(Number(t) * 100);
}

/**
 * Vorschlag fuer die HZL-Woche: zuerst die Auszahlungsregel (Teil 5) -- ihr
 * Anteil ist reine HZL, die Abzuege laufen monatlich als Umbuchung --, dann
 * die Summe des Auszahlungsplans, sonst die letzte HZL.
 */
export function hzlVorschlagCent(e: WochenuebersichtEintragDto): number | null {
  if (e.regel) return e.regel.art === "auszahlung" ? e.regel.betragCent : null;
  if (e.plan.length > 0) return e.plan.reduce((s, t) => s + t.betragCent, 0);
  return e.letzterHzlBetragCent;
}
