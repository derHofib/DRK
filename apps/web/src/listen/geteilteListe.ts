import { useEffect, useState } from "react";

/**
 * Eine Auswahlliste des Traegers, einmal je Sitzung geladen und von allen
 * Ansichten geteilt -- dasselbe Muster wie die Termintypen
 * (kalender/terminTypen.ts). Wer die Liste aendert, ruft neuLaden(); dann
 * sehen alle offenen Ansichten die neue Bezeichnung sofort.
 *
 * Fehler (z. B. Klient:innen: die Routen sind nur fuer Mitarbeitende)
 * ergeben eine leere Liste; die Anzeige faellt dann auf neutrale Texte
 * zurueck, statt zu brechen.
 */
export function geteilteListe<T>(laden: () => Promise<T[]>) {
  let stand: T[] | null = null;
  let laufend: Promise<void> | null = null;
  const abonnenten = new Set<(t: T[]) => void>();

  function holen(): Promise<void> {
    laufend ??= laden()
      .catch(() => [] as T[])
      .then((t) => {
        stand = t;
        for (const a of abonnenten) a(t);
      })
      .finally(() => {
        laufend = null;
      });
    return laufend;
  }

  function useListe(): T[] {
    const [liste, setListe] = useState<T[]>(stand ?? []);
    useEffect(() => {
      abonnenten.add(setListe);
      if (stand === null) void holen();
      else setListe(stand);
      return () => {
        abonnenten.delete(setListe);
      };
    }, []);
    return liste;
  }

  return {
    useListe,
    neuLaden: holen,
    /** Nach einer Abmeldung darf die Liste des alten Traegers nicht stehen bleiben. */
    vergessen: () => {
      stand = null;
    },
  };
}
