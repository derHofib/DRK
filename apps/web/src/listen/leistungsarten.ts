import { useMemo } from "react";
import type { LeistungsartDto } from "@zimmerakte/shared";
import { api } from "../api/client";
import { geteilteListe } from "./geteilteListe";

const speicher = geteilteListe(() => api.leistungsarten());
export const leistungsartenNeuLaden = speicher.neuLaden;
export const leistungsartenVergessen = speicher.vergessen;

export interface LeistungsartAnzeige {
  liste: LeistungsartDto[];
  /** Nur eingeblendete -- fuer jede NEUE Auswahl. */
  waehlbar: LeistungsartDto[];
  label: (schluessel: string) => string;
  /**
   * Optionen einer Auswahl: die eingeblendeten plus die schon gesetzte, auch
   * wenn sie inzwischen ausgeblendet ist -- sonst zeigte das Formular beim
   * Bearbeiten stillschweigend eine andere Leistung an.
   */
  optionen: (gesetzt?: string | null) => LeistungsartDto[];
}

export function useLeistungsarten(): LeistungsartAnzeige {
  const liste = speicher.useListe();
  return useMemo(() => {
    const nachSchluessel = new Map(liste.map((l) => [l.schluessel, l.bezeichnung]));
    return {
      liste,
      waehlbar: liste.filter((l) => l.aktiv),
      label: (s) => nachSchluessel.get(s) ?? "Leistung",
      optionen: (gesetzt) => liste.filter((l) => l.aktiv || l.schluessel === gesetzt),
    };
  }, [liste]);
}
