import { useCallback, useEffect, useState } from "react";
import type { AufgabenZaehlerDto } from "@zimmerakte/shared";
import { api } from "./api/client";

/**
 * Zahl am Menuepunkt "Aufgaben" (Konzept 05.12.2026): eigene offene
 * Aufgaben plus Freigaben. Sie kommt vom Server, nicht aus einer
 * clientseitigen Zaehlung, weil Freigaben aus vielen Quellen mit je eigenem
 * Recht stammen -- die Liste und die Zahl sollen dieselbe Antwort sein.
 *
 * Aktualisiert wird beim Start, jede Minute, wenn das Fenster wieder in den
 * Vordergrund kommt, und sofort, wenn irgendwo eine Aufgabe erledigt,
 * uebernommen oder angelegt wurde (meldeAufgabenGeaendert()).
 */
const EREIGNIS = "zv-aufgaben-geaendert";
const TAKT_MS = 60_000;

export function meldeAufgabenGeaendert(): void {
  window.dispatchEvent(new Event(EREIGNIS));
}

export const LEERER_ZAEHLER: AufgabenZaehlerDto = { aufgaben: 0, ueberfaellig: 0, heute: 0, dieseWoche: 0, freigaben: 0, topf: 0, koordinieren: false };

export function useAufgabenZaehler(): AufgabenZaehlerDto {
  const [zaehler, setZaehler] = useState<AufgabenZaehlerDto>(LEERER_ZAEHLER);
  const laden = useCallback(() => {
    // Ein Fehler (offline, abgemeldet) laesst die letzte Zahl stehen, statt
    // sie auf 0 zu setzen -- eine verschwundene Zahl wirkte wie "nichts zu tun".
    api.aufgabenZaehler().then(setZaehler).catch(() => {});
  }, []);
  useEffect(() => {
    laden();
    const takt = window.setInterval(laden, TAKT_MS);
    const sichtbar = () => {
      if (document.visibilityState === "visible") laden();
    };
    window.addEventListener(EREIGNIS, laden);
    document.addEventListener("visibilitychange", sichtbar);
    return () => {
      window.clearInterval(takt);
      window.removeEventListener(EREIGNIS, laden);
      document.removeEventListener("visibilitychange", sichtbar);
    };
  }, [laden]);
  return zaehler;
}
