import { AUFGABE_MAX_SCHRITTE } from "@zimmerakte/shared";
import { IAbbrechen, INeu } from "./icons";

/**
 * Schritte zum Abhaken (0097) eingeben -- im Aufgabenformular und im
 * Regel-Editor gleich. Leere Zeilen schickt der Server ohnehin nicht mit;
 * hier bleiben sie stehen, damit "Schritt hinzufügen" sofort ein Feld zeigt.
 */
export function SchritteEditor({
  id,
  schritte,
  onAendern,
}: {
  id: string;
  schritte: string[];
  onAendern: (schritte: string[]) => void;
}) {
  const setze = (i: number, text: string) => onAendern(schritte.map((s, j) => (j === i ? text : s)));
  return (
    <div className="zv-schritte-editor">
      {schritte.length > 0 && (
        <ol>
          {schritte.map((s, i) => (
            <li key={i}>
              <input
                id={i === 0 ? id : undefined}
                value={s}
                maxLength={200}
                aria-label={`Schritt ${i + 1}`}
                onChange={(e) => setze(i, e.target.value)}
              />
              <button
                type="button"
                className="zv-icon-btn"
                aria-label={`Schritt ${i + 1} entfernen`}
                onClick={() => onAendern(schritte.filter((_, j) => j !== i))}
              >
                <IAbbrechen />
              </button>
            </li>
          ))}
        </ol>
      )}
      {schritte.length < AUFGABE_MAX_SCHRITTE && (
        <button type="button" className="zv-link-btn" onClick={() => onAendern([...schritte, ""])}>
          <INeu />
          Schritt hinzufügen
        </button>
      )}
    </div>
  );
}
