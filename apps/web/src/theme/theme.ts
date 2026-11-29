import { AKZENTFARBE_STANDARD, DUNKEL_GRUNDFARBE_STANDARD } from "@zimmerakte/shared";
import { akzentAbleiten, akzentAnwenden, grundfarbeAbleiten, grundfarbeAnwenden, type AkzentHC } from "./farbe";

export type ThemeModus = "hell" | "dunkel" | "system";

const THEME_KEY = "zimmerakte_theme";
/**
 * Bewusst der BEREITS ABGELEITETE Wert ("H C") und nicht der Hex: so braucht
 * das Inline-Skript im <head> keine OKLCH-Mathematik, nur zwei
 * setProperty-Aufrufe. Siehe index.html.
 */
const AKZENT_KEY = "zimmerakte_akzent_hc";
/** Dasselbe Cache-Muster wie AKZENT_KEY, fuer die dunkle Grundfarbe. */
const DUNKEL_KEY = "zimmerakte_dunkel_hc";

/**
 * Der STIL der Oberfläche, unabhängig von Hell/Dunkel: "classic" ist die
 * sachliche Fassung mit Rahmenlinien, "modern" die weiche mit schwebenden,
 * stark gerundeten Flächen. Persönliche Vorliebe je Gerät -- derselbe Ort
 * (localStorage) wie Hell/Dunkel, damit das Inline-Skript in index.html
 * sie vor dem ersten Anstrich setzen kann.
 */
export type Design = "classic" | "modern";

const DESIGN_KEY = "zimmerakte_design";

export const DESIGNS: { wert: Design; label: string; beschreibung: string }[] = [
  { wert: "classic", label: "Classic", beschreibung: "Sachlich, mit klaren Linien." },
  { wert: "modern", label: "Modern", beschreibung: "Weich, mit runden, schwebenden Flächen." },
];

export function gelesenesDesign(): Design {
  try {
    if (localStorage.getItem(DESIGN_KEY) === "modern") return "modern";
  } catch {
    // Privatmodus ohne localStorage -- dann eben Classic.
  }
  return "classic";
}

export function designAnwenden(design: Design): void {
  const wurzel = document.documentElement;
  // Attribut entfernen statt auf "classic" setzen: Classic ist das
  // Stylesheet OHNE Zusatz. So kann keine Regel versehentlich nur für
  // data-design="classic" gelten und beim Fehlen des Attributs ausfallen.
  if (design === "modern") wurzel.dataset.design = "modern";
  else delete wurzel.dataset.design;
  try {
    localStorage.setItem(DESIGN_KEY, design);
  } catch {
    // Nicht speichern zu können darf das Umschalten nicht verhindern.
  }
  metaThemeColorAktualisieren();
}

export const THEME_MODI: { wert: ThemeModus; label: string }[] = [
  { wert: "system", label: "System" },
  { wert: "hell", label: "Hell" },
  { wert: "dunkel", label: "Dunkel" },
];

export function gelesenerModus(): ThemeModus {
  try {
    const wert = localStorage.getItem(THEME_KEY);
    if (wert === "hell" || wert === "dunkel" || wert === "system") return wert;
  } catch {
    // Privatmodus ohne localStorage -- dann eben Systemvorgabe.
  }
  return "system";
}

export function themeAnwenden(modus: ThemeModus): void {
  const wurzel = document.documentElement;
  if (modus === "system") {
    // Attribut entfernen statt auf "system" setzen: dann greift wieder
    // color-scheme: light dark aus tokens.css, also die Systemvorgabe.
    delete wurzel.dataset.theme;
  } else {
    wurzel.dataset.theme = modus;
  }
  try {
    localStorage.setItem(THEME_KEY, modus);
  } catch {
    // Nicht speichern zu koennen darf das Umschalten nicht verhindern.
  }
  metaThemeColorAktualisieren();
}

export function gecachterAkzentAngewendet(): void {
  try {
    const roh = localStorage.getItem(AKZENT_KEY);
    if (!roh) return;
    const [h, c] = roh.split(" ");
    if (!h || !c) return;
    document.documentElement.style.setProperty("--zv-accent-h", h);
    document.documentElement.style.setProperty("--zv-accent-c", c);
  } catch {
    /* siehe oben */
  }
}

/**
 * Setzt die Akzentfarbe und merkt sie sich fuer den naechsten Kaltstart.
 * `merken: false` fuer die Live-Vorschau im Einstellungsformular -- dort
 * soll ein Herumprobieren, das nicht gespeichert wird, auch den Cache nicht
 * verstellen.
 */
export function akzentSetzen(hex: string, merken = true): AkzentHC | null {
  const hc = akzentAnwenden(hex);
  if (hc && merken) {
    try {
      localStorage.setItem(AKZENT_KEY, `${hc.h} ${hc.c.toFixed(4)}`);
    } catch {
      /* siehe oben */
    }
  }
  metaThemeColorAktualisieren();
  return hc;
}

export function akzentZuruecksetzen(): void {
  akzentSetzen(AKZENTFARBE_STANDARD);
}

/**
 * Gegenstueck zu akzentSetzen() fuer die dunkle Grundfarbe -- siehe dort
 * fuer die Begruendung von "merken".
 */
export function dunkelGrundfarbeSetzen(hex: string, merken = true): AkzentHC | null {
  const hc = grundfarbeAnwenden(hex);
  if (hc && merken) {
    try {
      localStorage.setItem(DUNKEL_KEY, `${hc.h} ${hc.c.toFixed(4)}`);
    } catch {
      /* siehe oben */
    }
  }
  metaThemeColorAktualisieren();
  return hc;
}

export function dunkelGrundfarbeZuruecksetzen(): void {
  dunkelGrundfarbeSetzen(DUNKEL_GRUNDFARBE_STANDARD);
}

/**
 * Faerbt die Browser-Oberflaeche (Adressleiste auf Android, Statusleiste in
 * der installierten PWA) passend zum aktuellen Theme ein.
 *
 * Bewusst der aufgeloeste backgroundColor des <body> und nicht der
 * Custom-Property-Wert: letzterer ist ein oklch()-String, den nicht jeder
 * Browser in <meta name="theme-color"> akzeptiert. getComputedStyle liefert
 * hier immer ein rgb().
 */
export function metaThemeColorAktualisieren(): void {
  const marke = document.querySelector('meta[name="theme-color"]');
  if (!marke) return;
  const farbe = getComputedStyle(document.body).backgroundColor;
  if (farbe) marke.setAttribute("content", farbe);
}

export { akzentAbleiten, grundfarbeAbleiten };
