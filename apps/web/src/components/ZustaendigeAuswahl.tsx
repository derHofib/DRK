import type { AufgabePersonDto, BenutzerListEintragDto } from "@zimmerakte/shared";
import { FilterMehrfachAuswahl, FilterPille } from "./Filterleiste";
import { IAbgeben, IUebernehmen, IZustaendige } from "./icons";

/** "Anna Berger", "Anna Berger, Tom Krüger", "Anna Berger +2". */
export function zustaendigeText(personen: { id?: string; name: string }[], ichId?: string | null, leer = "niemand"): string {
  if (personen.length === 0) return leer;
  const namen = personen.map((p) => (p.id !== undefined && p.id === ichId ? "ich" : p.name));
  return namen.length <= 2 ? namen.join(", ") : `${namen[0]} +${namen.length - 1}`;
}

/**
 * Mehrere Zustaendige je Aufgabe (Migration 0096): dieselbe Pille wie in
 * der Filterleiste, damit die Auswahl ueberall gleich aussieht -- durchsuchbar,
 * mehrfach ankreuzbar, mit "ich" am Namen.
 */
export function ZustaendigeAuswahl({
  benutzerListe,
  aktuelleBenutzerId,
  gewaehlt,
  onAendern,
  label = "Zuständig",
}: {
  benutzerListe: BenutzerListEintragDto[];
  aktuelleBenutzerId: string | null;
  gewaehlt: string[];
  onAendern: (ids: string[]) => void;
  label?: string;
}) {
  const optionen = benutzerListe.map((b) => ({ wert: b.id, label: b.id === aktuelleBenutzerId ? `${b.name} (ich)` : b.name }));
  const personen = gewaehlt.map((id) => ({ id, name: benutzerListe.find((b) => b.id === id)?.name ?? "?" }));
  return (
    // Gesetzt: die Namen SIND die Beschriftung ("ich, Elif Lang"); die
    // Filter-Schreibweise "Zuständig: …" doppelte das Zellen-Label daneben.
    // wert "" haelt die Pille trotzdem im aktiven Zustand (Farbe, X).
    <FilterPille
      icon={<IZustaendige />}
      label={gewaehlt.length > 0 ? zustaendigeText(personen, aktuelleBenutzerId) : label}
      wert={gewaehlt.length > 0 ? "" : null}
      onEntfernen={() => onAendern([])}
    >
      {() => <FilterMehrfachAuswahl optionen={optionen} gewaehlt={gewaehlt} onAendern={onAendern} durchsuchbar />}
    </FilterPille>
  );
}

/**
 * Fuer alle, die eine Aufgabe nicht voll bearbeiten duerfen: sich selbst
 * dazunehmen oder herausnehmen ist die eine erlaubte Aenderung (siehe
 * aufgabe.service.ts, aktualisieren()).
 */
export function UebernehmenKnopf({
  zustaendige,
  aktuelleBenutzerId,
  onAendern,
}: {
  zustaendige: AufgabePersonDto[];
  aktuelleBenutzerId: string | null;
  onAendern: (ids: string[]) => void;
}) {
  if (!aktuelleBenutzerId) return null;
  const ids = zustaendige.map((p) => p.id);
  const binDabei = ids.includes(aktuelleBenutzerId);
  return binDabei ? (
    <button type="button" className="zv-link-btn" onClick={() => onAendern(ids.filter((i) => i !== aktuelleBenutzerId))}>
      <IAbgeben />
      Abgeben
    </button>
  ) : (
    <button type="button" className="zv-link-btn" onClick={() => onAendern([...ids, aktuelleBenutzerId])}>
      <IUebernehmen />
      {ids.length === 0 ? "Übernehmen" : "Mitmachen"}
    </button>
  );
}
