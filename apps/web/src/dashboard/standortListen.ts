import type { StandortUebersichtDto } from "@zimmerakte/shared";

/**
 * Die Listen-Kacheln der frueheren Standort-Uebersicht (Menuepunkt
 * "Standorte"), jetzt Teil von Heute.
 *
 * Warum zusammengelegt: Rueckmeldung aus dem Betrieb -- "Heute und
 * Dashboard sollen gleich sein, nicht zwei unterschiedliche Menues". Beide
 * Seiten waren Kachelseiten mit Standortfilter und ueberlappenden Zahlen
 * (Plaetze, HZL, Storno); man musste raten, welche die richtige ist. Jetzt
 * gibt es eine Seite; was die Uebersicht zusaetzlich hatte (Zimmer-,
 * Klient:innen- und Buchungsliste, Haus-Kasse), sind Kacheln dort, ein-
 * und ausblendbar ueber "Anpassen" wie alles andere. Die Darstellung
 * steht seit der Startseite am Konto (Dezember 2026) in dashboard/widgets.tsx.
 *
 * Zusammengefuehrt wird im Client aus den Einzelabfragen je Standort --
 * jede laeuft weiter unter RLS und Standortfreigabe des Kontos.
 */

export type StandortZusammen = {
  mehrere: boolean;
  zimmer: (StandortUebersichtDto["zimmer"]["liste"][number] & { standort: string })[];
  klienten: (StandortUebersichtDto["klienten"][number] & { standort: string })[];
  hausSaldoCent: number;
  klientenSaldoCent: number;
  buchungen: (StandortUebersichtDto["kassenbuch"]["letzteBuchungen"][number] & { standort: string })[];
};

export function zusammenfuehren(teile: StandortUebersichtDto[]): StandortZusammen {
  const z: StandortZusammen = { mehrere: teile.length > 1, zimmer: [], klienten: [], hausSaldoCent: 0, klientenSaldoCent: 0, buchungen: [] };
  for (const d of teile) {
    const n = d.standort.name;
    z.zimmer.push(...d.zimmer.liste.map((r) => ({ ...r, standort: n })));
    z.klienten.push(...d.klienten.map((r) => ({ ...r, standort: n })));
    z.hausSaldoCent += d.kassenbuch.hausSaldoCent;
    z.klientenSaldoCent += d.kassenbuch.klientenSaldoCent;
    z.buchungen.push(...d.kassenbuch.letzteBuchungen.map((r) => ({ ...r, standort: n })));
  }
  z.buchungen.sort((a, b) => (a.datum < b.datum ? 1 : a.datum > b.datum ? -1 : 0));
  z.buchungen = z.buchungen.slice(0, 10);
  return z;
}

/** Freitextsuche ueber die Listenzeilen; Kennzahlen bleiben davon unberuehrt. */
export function filtere(z: StandortZusammen, q: string): StandortZusammen {
  const t = q.trim().toLocaleLowerCase("de");
  if (!t) return z;
  const passt = (...teile: (string | null | undefined)[]) => teile.some((x) => x?.toLocaleLowerCase("de").includes(t));
  return {
    ...z,
    zimmer: z.zimmer.filter((r) => passt(r.nummer, r.etage, r.standort, ...r.bewohner.map((b) => b.name))),
    klienten: z.klienten.filter((r) => passt(r.name, r.aktenzeichen, r.zimmerNummer, r.standort, r.amt)),
    buchungen: z.buchungen.filter((r) => passt(r.klientName, r.typBezeichnung, r.verwendungszweck, r.standort)),
  };
}
