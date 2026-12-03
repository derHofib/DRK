import type { AbwesenheitArt, AbwesenheitDto, AbwesenheitGrundDto, TerminDto, TerminTypKurzDto } from "@zimmerakte/shared";
import { grundAnzeige } from "../listen/abwesenheitGruende";

/** Abwesenheitsart oder "abwesend" -- so sieht eine Abwesenheit fuer alle aus, die den Grund nicht sehen duerfen. */
export type AbwesenheitsArt = AbwesenheitArt | "abwesend";

/**
 * Was eine Tageszelle des Kalenders "ist": eine Abwesenheitsart oder ein
 * Termintyp. Termintypen sind seit migrations/0085 je Traeger frei
 * angelegt; der Praefix "typ:" haelt sie von den Abwesenheitsgruenden
 * getrennt, auch wenn jemand einen Typ "Urlaub" nennt.
 */
export type KalenderArt = AbwesenheitsArt | `typ:${string}`;

/**
 * Rangfolge fuer die Statusecke: treffen an einem Tag mehrere Arten
 * zusammen, zeigt die Ecke die wichtigste. "Wer fehlt" schlaegt "wer hat
 * einen Termin", und krank schlaegt alles -- das ist die Frage, mit der die
 * Leitung in den Jahreskalender schaut. Danach Urlaub und "abwesend" (Grund
 * nicht sichtbar), dann die uebrigen Gruende in der Reihenfolge des Traegers
 * (migrations/0092), dann die Termintypen. Gleichzeitig die Reihenfolge in
 * Filter und Legende. krank und urlaub sind gesperrt, es gibt sie also immer.
 */
const ABWESENHEIT_VORNE: AbwesenheitsArt[] = ["krank", "urlaub", "abwesend"];

/**
 * Kein Typwaechter mehr: seit migrations/0092 ist eine Abwesenheitsart ein
 * beliebiger Schluessel (string), der Typ unterscheidet also nichts. Ein
 * Schluessel kann nie mit "typ:" beginnen -- die Datenbank laesst nur
 * a-z, 0-9 und "-" zu.
 */
export function istAbwesenheitsArt(a: KalenderArt): boolean {
  return !a.startsWith("typ:");
}

export function terminArt(t: TerminDto): KalenderArt {
  return `typ:${t.typ.id}`;
}

export function abwesenheitArt(a: AbwesenheitDto): AbwesenheitsArt {
  return a.art ?? "abwesend";
}

/** Farbklasse: Abwesenheiten .zv-abw-<farbe> (bzw. .zv-art-abwesend), Termintypen .zv-typ-<farbe> (beide setzen nur Farbton/Buntheit, app.css). */
export interface KalenderArten {
  /** Rangfolge: Abwesenheiten, dann Termintypen in Traeger-Reihenfolge. */
  liste: KalenderArt[];
  label: (a: KalenderArt) => string;
  klasse: (a: KalenderArt) => string;
  wichtigste: (arten: Iterable<KalenderArt>) => KalenderArt | null;
}

/**
 * typen: die Typliste des Traegers (Reihenfolge) plus die Typen, die an
 * geladenen Terminen haengen -- Klient:innen laden keine Typliste, und ein
 * Termin kann einen Typ tragen, den die Liste (noch) nicht kennt.
 * gruende: die Abwesenheitsgruende des Traegers, auch ausgeblendete (alte
 * Eintraege tragen sie noch).
 */
export function kalenderArten(typen: TerminTypKurzDto[], gruende: AbwesenheitGrundDto[]): KalenderArten {
  const nachId = new Map<string, TerminTypKurzDto>();
  for (const t of typen) if (!nachId.has(t.id)) nachId.set(t.id, t);
  const grund = grundAnzeige(gruende);
  const abwesenheiten = [...ABWESENHEIT_VORNE, ...gruende.map((g) => g.schluessel).filter((s) => !ABWESENHEIT_VORNE.includes(s))];
  const liste: KalenderArt[] = [...abwesenheiten, ...[...nachId.keys()].map((id) => `typ:${id}` as const)];
  const typVon = (a: KalenderArt) => (istAbwesenheitsArt(a) ? undefined : nachId.get(a.slice(4)));
  return {
    liste,
    label: (a) => (istAbwesenheitsArt(a) ? grund.label(a) : (typVon(a)?.bezeichnung ?? "Termin")),
    klasse: (a) => (istAbwesenheitsArt(a) ? grund.klasse(a) : `zv-typ-${typVon(a)?.farbe ?? "grau"}`),
    wichtigste: (arten) => {
      const menge = new Set(arten);
      return liste.find((a) => menge.has(a)) ?? null;
    },
  };
}

export function abwesenheitTage(a: AbwesenheitDto, addTage: (key: string, n: number) => string, max = 400): string[] {
  const tage: string[] = [];
  for (let k = a.von, i = 0; k <= a.bis && i < max; k = addTage(k, 1), i++) tage.push(k);
  return tage;
}

export interface KalenderFilter {
  /** Benutzer-IDs; leer = alle. */
  personen: string[];
  /** Leer = alle. */
  arten: KalenderArt[];
}

export const KEIN_FILTER: KalenderFilter = { personen: [], arten: [] };

export function filterAktiv(f: KalenderFilter): boolean {
  return f.personen.length > 0 || f.arten.length > 0;
}

/**
 * Personenfilter greift bei Terminen auf die Person, die ihn angelegt hat --
 * dieselbe Zuordnung wie die Personenfarbe. Von Klient:innen angelegte
 * Termine gehoeren keiner Mitarbeiter:in und fallen bei aktivem
 * Personenfilter deshalb heraus.
 */
export function terminPasst(t: TerminDto, f: KalenderFilter): boolean {
  if (f.arten.length > 0 && !f.arten.includes(terminArt(t))) return false;
  if (f.personen.length > 0 && !(t.erstelltVon.art === "benutzer" && f.personen.includes(t.erstelltVon.id))) return false;
  return true;
}

export function abwesenheitPasst(a: AbwesenheitDto, f: KalenderFilter): boolean {
  if (f.arten.length > 0 && !f.arten.includes(abwesenheitArt(a))) return false;
  if (f.personen.length > 0 && !f.personen.includes(a.benutzer.id)) return false;
  return true;
}
