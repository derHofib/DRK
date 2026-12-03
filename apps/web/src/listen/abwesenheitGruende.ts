import { useMemo } from "react";
import type { AbwesenheitGrundDto } from "@zimmerakte/shared";
import { api } from "../api/client";
import { geteilteListe } from "./geteilteListe";

const speicher = geteilteListe(() => api.abwesenheitGruende());
export const abwesenheitGruendeNeuLaden = speicher.neuLaden;
export const abwesenheitGruendeVergessen = speicher.vergessen;

/** Wie eine Abwesenheit aussieht: Bezeichnung und Farbklasse zum Schluessel (oder "abwesend"). */
export interface GrundAnzeige {
  liste: AbwesenheitGrundDto[];
  label: (art: string) => string;
  /** .zv-abw-<farbe> bzw. .zv-art-abwesend -- beide setzen nur Farbton/Buntheit (08-kalender.css). */
  klasse: (art: string) => string;
}

/**
 * "abwesend" ist kein Grund, sondern die Anzeige fuer alle, die den Grund
 * nicht sehen duerfen (Gesundheitsschutz, migrations/0074). Ein unbekannter
 * Schluessel (Liste noch nicht geladen) sieht genauso neutral aus --
 * lieber kurz grau als ein falscher Grund.
 */
export function grundAnzeige(liste: AbwesenheitGrundDto[]): GrundAnzeige {
  const nachSchluessel = new Map(liste.map((g) => [g.schluessel, g]));
  return {
    liste,
    label: (art) => nachSchluessel.get(art)?.bezeichnung ?? "abwesend",
    klasse: (art) => {
      const g = nachSchluessel.get(art);
      return g ? `zv-abw-${g.farbe}` : "zv-art-abwesend";
    },
  };
}

export function useAbwesenheitGruende(): GrundAnzeige {
  const liste = speicher.useListe();
  return useMemo(() => grundAnzeige(liste), [liste]);
}
