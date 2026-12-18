import { anzeigenAls, anzeigenAlsBeenden } from "../api/anzeigenAls";
import { IAbbrechen, IAnzeigenAls } from "./icons";

/**
 * Rahmen um die ganze App, solange "Anzeigen als" laeuft (Wunsch Dennis
 * 18.12.2026: "ein Rahmen, oben zentriert, als was für ein Account-Typ man
 * drin ist, und ein X zum Beenden"). Der Hinweis "nur ansehen" steht mit
 * drin, damit eine abgelehnte Speicherung nicht wie ein Fehler wirkt.
 */
export function AnzeigenAlsRahmen() {
  const aktiv = anzeigenAls();
  if (!aktiv) return null;
  return (
    <>
      <div className="zv-anzeigen-als-rahmen" aria-hidden="true" />
      <div className="zv-anzeigen-als-leiste" role="status">
        <IAnzeigenAls />
        <span className="zv-anzeigen-als-text">
          Ansicht als <strong>{aktiv.name}</strong>
          <span className="zv-anzeigen-als-zusatz"> · nur ansehen</span>
        </span>
        <button type="button" className="zv-icon-btn" onClick={anzeigenAlsBeenden} aria-label="Anzeigen als beenden" title="Anzeigen als beenden">
          <IAbbrechen />
        </button>
      </div>
    </>
  );
}
