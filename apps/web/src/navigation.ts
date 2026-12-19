/**
 * Die Hauptmenüpunkte und ihre Reihenfolge -- zentral hier statt in
 * Shell.tsx, weil sowohl Shell.tsx (rendert die Navigation) als auch
 * Einstellungen.tsx (rendert den Reihenfolge-Editor) dieselbe Quelle
 * brauchen.
 */
import {
  IArbeitszeit,
  IAuszahlen,
  IUebertragen,
  IAufgaben,
  IDashboard,
  IDokument,
  IEinstellungen,
  IKassenbuch,
  IKalender,
  IKlienten,
  IMitarbeitende,
  INachrichten,
  IOrganigramm,
  IRegel,
  IStandort,
  IStunden,
  ITagesberichte,
  IVertretung,
  type IconKomponente,
} from "./components/icons";

export type HauptReiter =
  | "dashboard"
  | "aufgaben"
  | "mitarbeitende"
  | "standorte"
  | "klienten"
  | "nachrichten"
  | "kalender"
  | "kassenbuch"
  // Seit 19.12.2026 eigene Hauptpunkte in der Gruppe "Finanzen" statt
  // Unterpunkte des Kassenbuchs (siehe MENUE_GRUPPEN). Die Tab-Werte bleiben,
  // damit Spruenge (Dashboard, Befehlspalette, Uebergabe) weiter passen.
  | "hzl"
  // Nur mit buchhaltung.datev-export sichtbar (verborgeneReiter).
  | "datev-export"
  | "tagesberichte"
  | "stunden"
  | "arbeitszeit"
  | "einstellungen";

/**
 * Seiten, die nicht als eigener Hauptpunkt in der Sidebar stehen, sondern
 * als Unterpunkt unter einem Hauptpunkt (siehe UNTERPUNKTE) -- so wie
 * Anwaerter/Archiv unter "Klienten". Eigene Tab-Werte, aber nicht Teil der
 * frei sortierbaren Hauptreihenfolge.
 */
export type UnterReiter =
  | "vertretung"
  | "organigramm"
  // Eingang der Rueckmeldungen (Idee/Fehler). Seit 19.12.2026 kein eigener
  // Seitenwert mehr, sondern nur ein Sprungziel: Shell.geheZu() leitet ihn in
  // die Admin-Konsole um (Bereich "rueckmeldungen-eingang"). Er bleibt, damit
  // Spruenge wie "Freigabe oeffnen" (FreigabeOeffnen.tsx) weiter passen.
  | "rueckmeldungen"
  // Gruppe "Organisatorisch" (siehe ORGANISATORISCH): nicht frei sortierbar,
  // immer ganz unten und eingeklappt.
  | "formulare"
  | "aufgabenregeln"
  // Eigene Seite statt Unterpunkt (pages/admin/AdminKonsole.tsx): ersetzt beim
  // Oeffnen die ganze Oberflaeche. Einrichtungen und Typen & Listen wohnen
  // seit 18.12.2026 dort (vorher "standorte-verwalten"/"buchungstypen" hier).
  | "admin-konsole";

export type Tab = HauptReiter | UnterReiter;

export interface UnterpunktEintrag {
  wert: UnterReiter;
  label: string;
  icon: IconKomponente;
}

export const UNTERPUNKTE: Partial<Record<HauptReiter, UnterpunktEintrag[]>> = {
  mitarbeitende: [
    { wert: "vertretung", label: "Vertretung", icon: IVertretung },
    { wert: "organigramm", label: "Organigramm", icon: IOrganigramm },
  ],
};

/** Zu welchem Hauptpunkt eine Seite in der Navigation gehoert (Unterpunkt -> Elternpunkt). */
export function hauptreiterVon(tab: Tab): HauptReiter {
  for (const [haupt, unter] of Object.entries(UNTERPUNKTE)) {
    if (unter?.some((u) => u.wert === tab)) return haupt as HauptReiter;
  }
  return tab as HauptReiter;
}

export type KlientenAnsicht = "aktiv" | "archiv" | "anwaerter";

export interface ReiterEintrag {
  wert: HauptReiter;
  label: string;
  icon: IconKomponente;
}

/**
 * Die Menuegruppen der Seitenleiste, sortiert nach der Aufgabe, mit der man
 * ans Menue herangeht: was heute ansteht (MEIN TAG), die Arbeit an und mit
 * den Klient:innen (BETREUUNG), die Kolleg:innen (TEAM) und das Geld
 * (FINANZEN). Mit Gruppenlabel sucht das Auge zuerst die Gruppe statt alle
 * Punkte zu lesen.
 *
 * Bis 19.12.2026 hiess es Arbeit / Menschen / Haus, sortiert nach "Wo?".
 * "Haus" wurde dabei zum Sammelbecken: Dokumentation und Stunden (Arbeit an
 * Klient:innen) standen neben dem Kassenbuch, und HZL und DATEV-Export
 * steckten als Unterpunkte darunter (Rueckmeldung Dennis: "datev export und
 * kassenbuch unter haus ist schwierig"). Finanzen hat deshalb eine eigene
 * Gruppe mit drei gleichrangigen Punkten -- wer HZL auszahlt oder den Export
 * zieht, soll nicht erst das Kassenbuch aufklappen muessen.
 *
 * Einstellungen gehoert zu keiner Gruppe und steht unten beim Benutzerblock.
 */
export type MenueGruppeId = "tag" | "betreuung" | "team" | "finanzen";

export const MENUE_GRUPPEN: { id: MenueGruppeId; label: string; reiter: HauptReiter[] }[] = [
  { id: "tag", label: "Mein Tag", reiter: ["dashboard", "nachrichten", "kalender", "aufgaben"] },
  { id: "betreuung", label: "Betreuung", reiter: ["klienten", "standorte", "tagesberichte", "stunden"] },
  { id: "team", label: "Team", reiter: ["mitarbeitende", "arbeitszeit"] },
  { id: "finanzen", label: "Finanzen", reiter: ["kassenbuch", "hzl", "datev-export"] },
];

/**
 * Hauptpunkte, die ohne Recht gar nicht erscheinen (nur Ausblenden --
 * verbindlich prueft der Service). Heute nur der DATEV-Export.
 */
export function verborgeneReiter(rechte: { datevExport?: boolean } | null | undefined): ReadonlySet<HauptReiter> {
  return new Set<HauptReiter>(rechte?.datevExport ? [] : ["datev-export"]);
}

/**
 * Gruppe "Organisatorisch" (Rueckmeldungen "Formulare", 18.11.2026, und
 * "Organisatorisch Reiter links im Menue", 20.11.2026): Strukturen des
 * Traegers, die man anlegt und pflegt -- im Unterschied zu den
 * Einstellungen, die nur regeln, WIE sich die Zimmerakte verhaelt.
 * Einrichtungen und Typen & Listen standen bis 18.12.2026 ebenfalls hier und
 * sind in die Admin-Konsole gewandert; Formulare und Aufgabenregeln bleiben
 * (Entscheidung Dennis: "Formulare und Aufgabenregel können bleiben").
 *
 * Die Gruppe steht IMMER ganz unten im Hauptmenue und ist standardmaessig
 * eingeklappt -- als kleine, blasse Karteilasche. Bewusst nicht Teil von
 * MENUE_GRUPPEN und der frei sortierbaren Reihenfolge: ein
 * Verwaltungsbereich, den man nach oben schieben kann, verliert genau die
 * Unauffaelligkeit, um die es geht. Jeder Eintrag nennt das Recht, ohne das
 * er nicht erscheint (nur Ausblenden -- verbindlich prueft der Service).
 */
export type OrganisatorischRecht = "formulare" | "aufgabenRegeln";

export const ORGANISATORISCH: (UnterpunktEintrag & { recht: OrganisatorischRecht; beschreibung: string })[] = [
  { wert: "formulare", label: "Formulare", icon: IDokument, recht: "formulare", beschreibung: "Formulare für Protokolle und Tagesberichte bauen." },
  { wert: "aufgabenregeln", label: "Aufgabenregeln", icon: IRegel, recht: "aufgabenRegeln", beschreibung: "Aufgaben, die hecaso von selbst anlegt: zum Beispiel einen Monat vor dem Auszug für Bezugsbetreuung und Leitung." },
];

/** In welcher Gruppe ein Hauptpunkt steht; Einstellungen: keine. */
export function gruppeVon(wert: HauptReiter): MenueGruppeId | null {
  return MENUE_GRUPPEN.find((g) => g.reiter.includes(wert))?.id ?? null;
}

/**
 * Standard-/Ausgangsreihenfolge, falls (noch) keine eigene Reihenfolge
 * gespeichert ist, und Grundlage fuer "Standardreihenfolge
 * wiederherstellen" in den Einstellungen. Heute zuerst: der erste Blick nach
 * dem Einloggen ("Was muss ich jetzt tun?"). Die Reihenfolge gilt seit dem
 * Redesign INNERHALB der Gruppen (siehe reiterDerGruppe); die Liste bleibt
 * flach, damit das gespeicherte Format unveraendert bleibt.
 */
export const STANDARD_REITER: ReiterEintrag[] = [
  { wert: "dashboard", label: "Heute", icon: IDashboard },
  { wert: "nachrichten", label: "Nachrichten", icon: INachrichten },
  { wert: "kalender", label: "Kalender", icon: IKalender },
  { wert: "aufgaben", label: "Aufgaben", icon: IAufgaben },
  { wert: "klienten", label: "Klienten", icon: IKlienten },
  { wert: "standorte", label: "Standorte", icon: IStandort },
  // Interner Wert bleibt "tagesberichte" (gemerkte Menue-Reihenfolgen und
  // Spruenge zeigen darauf); sichtbar heisst der Punkt seit dem Verlauf
  // "Dokumentation" und umfasst Tagesberichte und Protokolle.
  { wert: "tagesberichte", label: "Dokumentation", icon: ITagesberichte },
  { wert: "stunden", label: "Stunden", icon: IStunden },
  { wert: "mitarbeitende", label: "Mitarbeitende", icon: IMitarbeitende },
  // Eigene Arbeitszeit der Mitarbeitenden (migrations/0090) -- nicht zu
  // verwechseln mit "Stunden", der Betreuungszeit an Klient:innen.
  { wert: "arbeitszeit", label: "Arbeitszeit", icon: IArbeitszeit },
  { wert: "kassenbuch", label: "Kassenbuch", icon: IKassenbuch },
  { wert: "hzl", label: "HZL", icon: IAuszahlen },
  { wert: "datev-export", label: "DATEV-Export", icon: IUebertragen },
  { wert: "einstellungen", label: "Einstellungen", icon: IEinstellungen },
];

const REIHENFOLGE_SPEICHER = "zimmerakte_menu_reihenfolge";

/**
 * Reine Anzeigepraeferenz dieses Geraets -- wie Theme und
 * Menueband-Einklappen (siehe Shell.tsx) gehoert das bewusst nicht in die
 * Datenbank und ist nach TTDSG §25 Abs. 2 einwilligungsfrei.
 */
export function ladeMenuReihenfolge(): HauptReiter[] {
  const alle = STANDARD_REITER.map((r) => r.wert);
  try {
    const roh = localStorage.getItem(REIHENFOLGE_SPEICHER);
    if (!roh) return alle;
    const gespeichert = JSON.parse(roh) as unknown;
    if (!Array.isArray(gespeichert)) return alle;
    const bekannt = new Set(alle);
    const bereinigt = gespeichert.filter(
      (w): w is HauptReiter => typeof w === "string" && bekannt.has(w as HauptReiter)
    );
    // Neu hinzugekommene Hauptpunkte (z.B. "Aufgaben" als eigener Punkt seit
    // dem Redesign), die in der gespeicherten Reihenfolge noch fehlen, haengen
    // ans Ende -- sonst waeren sie fuer alle mit bereits gespeicherter
    // Reihenfolge unsichtbar. Das ist zugleich die ganze Migration der alten
    // flachen Reihenfolge: jede Gruppe nimmt daraus nur ihre eigenen Punkte
    // in deren gespeicherter relativer Reihenfolge (reiterDerGruppe); wer
    // vorher "Kassenbuch vor Klienten" eingestellt hatte, behaelt das
    // innerhalb seiner jeweiligen Gruppe, was nicht mehr zusammenpasst,
    // faellt nicht auf, sondern ergibt schlicht die Gruppenreihenfolge.
    const fehlend = alle.filter((w) => !bereinigt.includes(w));
    return [...bereinigt, ...fehlend];
  } catch {
    return alle;
  }
}

export function speichereMenuReihenfolge(reihenfolge: HauptReiter[]) {
  try {
    localStorage.setItem(REIHENFOLGE_SPEICHER, JSON.stringify(reihenfolge));
  } catch {
    // Privatmodus ohne localStorage: Praeferenz gilt dann nur fuer diese Sitzung.
  }
}

export function reiterNachReihenfolge(reihenfolge: HauptReiter[]): ReiterEintrag[] {
  const nachWert = new Map(STANDARD_REITER.map((r) => [r.wert, r]));
  return reihenfolge.map((w) => nachWert.get(w)).filter((r): r is ReiterEintrag => r !== undefined);
}

/** Die (sichtbaren) Punkte EINER Gruppe in der gespeicherten Reihenfolge des Geraets. */
export function reiterDerGruppe(
  reihenfolge: HauptReiter[],
  gruppe: MenueGruppeId,
  verborgen: ReadonlySet<HauptReiter> = new Set()
): ReiterEintrag[] {
  const mitglieder = MENUE_GRUPPEN.find((g) => g.id === gruppe)?.reiter ?? [];
  return reiterNachReihenfolge(reihenfolge.filter((w) => mitglieder.includes(w) && !verborgen.has(w)));
}

/**
 * Ordnet innerhalb EINER Gruppe um, ohne die anderen Gruppen zu beruehren.
 * Die flache Liste behaelt dabei jeden Punkt an der Stelle seiner Gruppe.
 */
export function gruppeNeuOrdnen(
  reihenfolge: HauptReiter[],
  gruppe: MenueGruppeId,
  neueReihenfolgeDerGruppe: HauptReiter[]
): HauptReiter[] {
  const mitglieder = new Set(MENUE_GRUPPEN.find((g) => g.id === gruppe)?.reiter ?? []);
  // Verborgene Punkte (ohne Recht, siehe verborgeneReiter) fehlen in der neuen
  // Gruppenreihenfolge. Sie haengen hinten an, sonst fuellte "?? w" ihre Stelle
  // mit einem schon vergebenen Punkt und der verborgene ginge verloren.
  const rest = [
    ...neueReihenfolgeDerGruppe,
    ...reihenfolge.filter((w) => mitglieder.has(w) && !neueReihenfolgeDerGruppe.includes(w)),
  ];
  return reihenfolge.map((w) => (mitglieder.has(w) ? (rest.shift() ?? w) : w));
}
