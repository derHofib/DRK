import {
  STANDARD_STARTSEITE,
  STARTSEITE_HOECHSTENS,
  WIDGETS,
  ZU_ERLEDIGEN_QUELLEN,
  groesseZuBreite,
  standardGroesse,
  widgetMindestmass,
  type StartseiteWidget,
  type StartseiteWidgetTyp,
  type WidgetGroesse,
  type ZuErledigenQuelle,
} from "@zimmerakte/shared";
import { rasterOrdnen, type KachelPlatz } from "../components/KachelRaster";

/**
 * Hilfen fuer die Startseite "Heute" (Konzept Dashboard, 06.12.2026, Stufe 1).
 * Alles hier rechnet nur am Entwurf im Browser; gespeichert wird erst mit
 * "Fertig" (PUT /startseite), geprueft wird dort erneut.
 */

export function neueWidgetId(): string {
  // crypto.randomUUID gibt es nur im sicheren Kontext; fuer eine
  // Darstellungs-ID reicht Zeit + Zufall. Muss zum Muster der API passen.
  return `w-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** Ueberschriften sind in der Hoehe fest, alles andere darf hoeher gezogen werden. */
export function grenzen(typ: StartseiteWidgetTyp): { minW: number; minH: number; maxH?: number } {
  const m = widgetMindestmass(typ);
  return typ === "ueberschrift" ? { minW: m.w, minH: 1.5, maxH: 1.5 } : { minW: m.w, minH: m.h };
}

/** Ordnet alle Widgets ueberlappungsfrei, genau wie das Raster sie anzeigt. */
export function geordnet(widgets: StartseiteWidget[]): StartseiteWidget[] {
  const plaetze = rasterOrdnen(Object.fromEntries(widgets.map((w) => [w.id, { x: w.x, y: w.y, w: w.w, h: w.h, ...grenzen(w.typ) }])));
  return widgets.map((w) => ({ ...w, ...plaetze[w.id] }));
}

export function platzUebernehmen(widgets: StartseiteWidget[], plaetze: Record<string, KachelPlatz>, geaendert: { id: string; art: "ziehen" | "groesse" }): StartseiteWidget[] {
  return widgets.map((w) => {
    const p = plaetze[w.id];
    if (!p) return w;
    // An der Ecke gezogen: Die Stufe folgt der Breite, damit der Inhalt passt
    // (Konzept: "rastet auf der naechsten sinnvollen Stufe ein").
    const groesse = w.id === geaendert.id && geaendert.art === "groesse" ? groesseZuBreite(w.typ, p.w) : w.groesse;
    return { ...w, ...p, groesse };
  });
}

/** S/M/L angetippt: Masse der Stufe uebernehmen, der Rest rueckt nach. */
export function groesseSetzen(widgets: StartseiteWidget[], id: string, groesse: WidgetGroesse): StartseiteWidget[] {
  return geordnet(
    widgets.map((w) => {
      if (w.id !== id) return w;
      const m = WIDGETS[w.typ].groessen[groesse];
      if (!m) return w;
      return { ...w, groesse, w: m.w, h: m.h, x: Math.min(w.x, 12 - m.w) };
    }),
  );
}

/** Neues Widget unten anhaengen, auf dem Handy ans Ende. */
export function widgetAnhaengen(widgets: StartseiteWidget[], typ: StartseiteWidgetTyp, einstellungen?: StartseiteWidget["einstellungen"]): StartseiteWidget[] {
  if (widgets.length >= STARTSEITE_HOECHSTENS) return widgets;
  const groesse = standardGroesse(typ);
  const m = groesse ? WIDGETS[typ].groessen[groesse]! : { w: 12, h: 1.5 };
  const unten = Math.max(0, ...widgets.map((w) => w.y + w.h));
  const handy = Math.max(-1, ...widgets.map((w) => w.handy)) + 1;
  const neu: StartseiteWidget = {
    id: neueWidgetId(),
    typ,
    groesse,
    x: 0,
    y: unten,
    w: m.w,
    h: m.h,
    handy,
    einstellungen: einstellungen ?? (typ === "ueberschrift" ? { titel: "Neue Überschrift" } : {}),
  };
  return [...widgets, neu];
}

/** Handy-Reihenfolge lueckenlos 0..n-1, damit Hoch/Runter immer genau einen Platz springt. */
export function handyNormalisieren(widgets: StartseiteWidget[]): StartseiteWidget[] {
  const rang = new Map([...widgets].sort((a, b) => a.handy - b.handy || a.y - b.y || a.x - b.x).map((w, i) => [w.id, i]));
  return widgets.map((w) => ({ ...w, handy: rang.get(w.id)! }));
}

export function handyVerschieben(widgets: StartseiteWidget[], id: string, richtung: -1 | 1): StartseiteWidget[] {
  const n = handyNormalisieren(widgets);
  const w = n.find((x) => x.id === id);
  if (!w) return n;
  const ziel = w.handy + richtung;
  const nachbar = n.find((x) => x.handy === ziel);
  if (!nachbar) return n;
  return n.map((x) => (x.id === id ? { ...x, handy: ziel } : x.id === nachbar.id ? { ...x, handy: w.handy } : x));
}

export function vorlageFuer(verfuegbar: StartseiteWidgetTyp[]): StartseiteWidget[] {
  return geordnet(STANDARD_STARTSEITE.filter((w) => verfuegbar.includes(w.typ)));
}

// ---------------------------------------------------------------------------
// Einmalige Uebernahme der frueheren Anpassung aus dem localStorage
// ---------------------------------------------------------------------------

/**
 * Bis Dezember 2026 lag "Heute" je Geraet im Browser: welche Kacheln
 * sichtbar sind, wo sie stehen und welche Abschnitte es gibt. Wer sich das
 * eingerichtet hat, soll es nach dem Update nicht neu bauen muessen. Beim
 * ersten Oeffnen, solange am Konto noch nichts gespeichert ist, wird es
 * einmal uebersetzt und gespeichert.
 *
 * Die alten Eintraege bleiben stehen: Wer auf einen aelteren Stand der App
 * zurueckgeht, findet seine Anordnung dort noch.
 */
const SICHTBARKEIT_KEY = "zimmerakte_dashboard_sichtbarkeit";
const layoutKey = (nutzerId: string) => `zimmerakte_heute_layout_${nutzerId}`;
const abschnitteKey = (nutzerId: string) => `zimmerakte_heute_abschnitte_${nutzerId}`;
export const uebernommenKey = (nutzerId: string) => `zimmerakte_startseite_uebernommen_${nutzerId}`;

/** Alte Kachel-ID -> neuer Typ und Groesse. Kennzahlen waren klein, Listen gross. */
const ALT_NACH_NEU: Record<string, { typ: StartseiteWidgetTyp; sicht: string }> = {
  "lage-zimmer": { typ: "auslastung", sicht: "zimmer" },
  auslastung: { typ: "auslastung", sicht: "auslastung" },
  "lage-hzl": { typ: "hzl", sicht: "hzl" },
  "lage-rechnungen": { typ: "rechnungen", sicht: "rechnungen" },
  "lage-storno": { typ: "stornoantraege", sicht: "stornoantraege" },
  "zu-erledigen": { typ: "zuErledigen", sicht: "" },
  "meine-aufgaben": { typ: "meineAufgaben", sicht: "aufgabenKachel" },
  "aufgaben-im-haus": { typ: "aufgabenImHaus", sicht: "aufgabenImHaus" },
  termine: { typ: "termine", sicht: "termine" },
  kostenuebersicht: { typ: "kostenuebernahmen", sicht: "kostenuebersicht" },
  "freie-zimmer": { typ: "freieZimmer", sicht: "freieZimmer" },
  mitarbeitende: { typ: "mitarbeitende", sicht: "mitarbeitende" },
  hauskasse: { typ: "hauskasse", sicht: "hauskasse" },
  zimmerliste: { typ: "zimmerliste", sicht: "zimmerliste" },
  klientenliste: { typ: "klientenliste", sicht: "klientenliste" },
  "letzte-buchungen": { typ: "letzteBuchungen", sicht: "buchungen" },
};

/** Alte Standardplaetze (dashboard/anordnung.ts bis Dezember 2026), fuer Kacheln ohne gespeicherten Platz. */
const ALT_STANDARD: Record<string, KachelPlatz> = {
  "abschnitt-ueberblick": { x: 0, y: 0, w: 12, h: 1.5 },
  auslastung: { x: 0, y: 1.5, w: 4, h: 4 },
  "lage-zimmer": { x: 4, y: 1.5, w: 2, h: 4 },
  "lage-hzl": { x: 6, y: 1.5, w: 2, h: 4 },
  "lage-rechnungen": { x: 8, y: 1.5, w: 2, h: 4 },
  "lage-storno": { x: 10, y: 1.5, w: 2, h: 4 },
  "abschnitt-heute": { x: 0, y: 5.5, w: 12, h: 1.5 },
  "zu-erledigen": { x: 0, y: 7, w: 8, h: 15 },
  "meine-aufgaben": { x: 8, y: 7, w: 4, h: 7 },
  termine: { x: 8, y: 14, w: 4, h: 5 },
  mitarbeitende: { x: 8, y: 19, w: 4, h: 3 },
  "aufgaben-im-haus": { x: 0, y: 22, w: 12, h: 6 },
  "abschnitt-belegung": { x: 0, y: 28, w: 12, h: 1.5 },
  "freie-zimmer": { x: 0, y: 29.5, w: 4, h: 8 },
  zimmerliste: { x: 4, y: 29.5, w: 8, h: 8 },
  klientenliste: { x: 0, y: 37.5, w: 12, h: 8 },
  "abschnitt-kasse": { x: 0, y: 45.5, w: 12, h: 1.5 },
  hauskasse: { x: 0, y: 47, w: 4, h: 6 },
  "letzte-buchungen": { x: 4, y: 47, w: 8, h: 6 },
};

const ALT_ABSCHNITTE = [
  { id: "abschnitt-ueberblick", titel: "Überblick" },
  { id: "abschnitt-heute", titel: "Heute" },
  { id: "abschnitt-belegung", titel: "Belegung" },
  { id: "abschnitt-kasse", titel: "Kasse" },
];

function lies<T>(key: string): T | null {
  try {
    const roh = localStorage.getItem(key);
    return roh === null ? null : (JSON.parse(roh) as T);
  } catch {
    return null;
  }
}

const zahl = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/**
 * Uebersetzt die alte Anpassung. null = es gibt nichts zu uebernehmen (nie
 * angepasst) -- dann gilt einfach die neue Vorgabe.
 */
export function alteAnpassung(nutzerId: string, verfuegbar: StartseiteWidgetTyp[]): StartseiteWidget[] | null {
  const sichtRoh = lies<Record<string, boolean>>(SICHTBARKEIT_KEY);
  const v2 = lies<Record<string, KachelPlatz>>(layoutKey(nutzerId) + "_v2");
  const v1 = v2 ? null : lies<Record<string, KachelPlatz>>(layoutKey(nutzerId));
  const abschnitteRoh = lies<{ id: string; titel: string }[]>(abschnitteKey(nutzerId));
  if (!sichtRoh && !v2 && !v1 && !abschnitteRoh) return null;

  // v2 rechnete in Halbzeilen, v1 in ganzen Zeilen.
  const layout: Record<string, KachelPlatz> = {};
  for (const [id, p] of Object.entries(v2 ?? v1 ?? {})) {
    if (p && [p.x, p.y, p.w, p.h].every(zahl)) layout[id] = v2 ? { x: p.x, w: p.w, y: p.y / 2, h: p.h / 2 } : p;
  }
  const sicht = (id: string) => sichtRoh?.[id] ?? id !== "kostenuebersicht";
  // Wer vor den Abschnitten angeordnet hatte (nur v1), bekam keine.
  const abschnitte = Array.isArray(abschnitteRoh)
    ? abschnitteRoh.filter((a) => a && typeof a.id === "string" && typeof a.titel === "string")
    : v1
      ? []
      : ALT_ABSCHNITTE;

  const widgets: StartseiteWidget[] = [];
  const unten = () => Math.max(0, ...widgets.map((w) => w.y + w.h));
  const platz = (altId: string) => layout[altId] ?? ALT_STANDARD[altId] ?? { x: 0, y: unten(), w: 4, h: 4 };

  for (const a of abschnitte) {
    const p = platz(a.id);
    widgets.push({ id: `alt-${a.id}`.slice(0, 64), typ: "ueberschrift", groesse: null, ...p, h: 1.5, handy: 0, einstellungen: { titel: a.titel.slice(0, 60) } });
  }

  for (const [altId, { typ, sicht: s }] of Object.entries(ALT_NACH_NEU)) {
    if (s && !sicht(s)) continue;
    if (!verfuegbar.includes(typ)) continue;
    const p = platz(altId);
    const m = widgetMindestmass(typ);
    const w = Math.min(12, Math.max(m.w, Math.round(p.w)));
    const einstellungen: StartseiteWidget["einstellungen"] = {};
    if (typ === "zuErledigen") {
      const quelleSicht: Record<ZuErledigenQuelle, string> = {
        meineAufgaben: "meineAufgaben",
        ohneZustaendige: "unzugewieseneAufgaben",
        freigaben: "freigaben",
        hzl: "hzl",
        tagesberichte: "tagesberichte",
        kostenuebernahmen: "kostenuebernahmen",
      };
      const quellen = ZU_ERLEDIGEN_QUELLEN.filter((q) => sicht(quelleSicht[q]));
      if (quellen.length < ZU_ERLEDIGEN_QUELLEN.length) einstellungen.quellen = quellen;
    }
    widgets.push({
      id: `alt-${altId}`,
      typ,
      // Die alte "Plaetze belegt"-Kennzahl war klein, der Tacho mittel.
      groesse: altId === "lage-zimmer" ? "S" : groesseZuBreite(typ, w),
      x: Math.min(12 - w, Math.max(0, Math.round(p.x))),
      y: Math.max(0, Math.round(p.y * 2) / 2),
      w,
      h: Math.max(m.h, Math.round(p.h * 2) / 2),
      handy: 0,
      einstellungen,
    });
  }
  if (widgets.length === 0) return null;
  const fertig = geordnet(widgets.slice(0, STARTSEITE_HOECHSTENS));
  // Handy wie frueher: Lesereihenfolge oben-links nach unten-rechts.
  return handyNormalisieren(fertig.map((w) => ({ ...w, handy: w.y * 100 + w.x })));
}
