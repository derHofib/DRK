import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  akzentSetzen,
  designAnwenden,
  dunkelGrundfarbeSetzen,
  gelesenesDesign,
  gelesenerModus,
  metaThemeColorAktualisieren,
  themeAnwenden,
  type Design,
  type ThemeModus,
} from "./theme";

interface ThemeKontextWert {
  modus: ThemeModus;
  setModus: (modus: ThemeModus) => void;
  /** Classic oder Modern -- persönlich, je Gerät (siehe theme.ts). */
  design: Design;
  setDesign: (design: Design) => void;
  /** Live-Vorschau: faerbt sofort, ohne den Kaltstart-Cache zu verstellen. */
  akzentVorschau: (hex: string) => void;
  /** Uebernimmt eine Farbe dauerhaft (nach erfolgreichem Speichern). */
  akzentUebernehmen: (hex: string) => void;
  /** Gegenstueck zu akzentVorschau/-Uebernehmen, fuer die dunkle Grundfarbe. */
  dunkelVorschau: (hex: string) => void;
  dunkelUebernehmen: (hex: string) => void;
}

const ThemeKontext = createContext<ThemeKontextWert | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [modus, setModusState] = useState<ThemeModus>(gelesenerModus);

  const [design, setDesignState] = useState<Design>(gelesenesDesign);

  useEffect(() => {
    themeAnwenden(modus);
  }, [modus]);

  useEffect(() => {
    designAnwenden(design);
  }, [design]);

  /**
   * Im Modus "system" erledigt color-scheme den Themewechsel von allein,
   * wenn das Betriebssystem waehrend der Sitzung umschaltet -- die
   * <meta name="theme-color"> zieht dabei aber nicht mit. Deshalb hier
   * nachfuehren.
   */
  useEffect(() => {
    const abfrage = window.matchMedia("(prefers-color-scheme: dark)");
    const bei = () => metaThemeColorAktualisieren();
    abfrage.addEventListener("change", bei);
    return () => abfrage.removeEventListener("change", bei);
  }, []);

  const setModus = useCallback((neu: ThemeModus) => setModusState(neu), []);
  const setDesign = useCallback((neu: Design) => setDesignState(neu), []);
  const akzentVorschau = useCallback((hex: string) => {
    akzentSetzen(hex, false);
  }, []);
  const akzentUebernehmen = useCallback((hex: string) => {
    akzentSetzen(hex, true);
  }, []);
  const dunkelVorschau = useCallback((hex: string) => {
    dunkelGrundfarbeSetzen(hex, false);
  }, []);
  const dunkelUebernehmen = useCallback((hex: string) => {
    dunkelGrundfarbeSetzen(hex, true);
  }, []);

  const wert = useMemo(
    () => ({ modus, setModus, design, setDesign, akzentVorschau, akzentUebernehmen, dunkelVorschau, dunkelUebernehmen }),
    [modus, setModus, design, setDesign, akzentVorschau, akzentUebernehmen, dunkelVorschau, dunkelUebernehmen]
  );

  return <ThemeKontext.Provider value={wert}>{children}</ThemeKontext.Provider>;
}

export function useTheme(): ThemeKontextWert {
  const wert = useContext(ThemeKontext);
  if (!wert) throw new Error("useTheme braucht einen <ThemeProvider> weiter oben im Baum.");
  return wert;
}
