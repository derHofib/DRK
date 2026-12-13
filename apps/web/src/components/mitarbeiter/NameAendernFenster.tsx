import { FormEvent, useEffect, useState } from "react";
import type { BenutzerNamensaenderungDto } from "@zimmerakte/shared";
import { api } from "../../api/client";
import { formatDatum } from "../../format";
import { Modal } from "../Modal";
import { IFehler, ISpeichern } from "../icons";

/**
 * Name aendern (Migration 0106). Frueher ging das gar nicht; seit Stufe 2
 * darf die Leitung es, der alte Name bleibt im Protokoll und steht hier
 * darunter -- bei Amtsnachfragen zu alten Tagesberichten zaehlt, wer die
 * Person damals hiess.
 */
export function NameAendernFenster({
  person,
  onClose,
  onGespeichert,
}: {
  person: { id: string; name: string };
  onClose: () => void;
  onGespeichert: () => void;
}) {
  const [verlauf, setVerlauf] = useState<BenutzerNamensaenderungDto[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);

  useEffect(() => {
    api.benutzerNamensverlauf(person.id).then(setVerlauf).catch(() => setVerlauf([]));
  }, [person.id]);

  async function speichern(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get("name") ?? "");
    setFehler(null);
    setSpeichert(true);
    try {
      await api.benutzerNameAendern(person.id, name);
      onGespeichert();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Der Name konnte nicht geändert werden.");
    } finally {
      setSpeichert(false);
    }
  }

  return (
    <Modal titel={`Name ändern — ${person.name}`} onClose={onClose}>
      <form onSubmit={speichern}>
        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler">
            <IFehler />
            {fehler}
          </div>
        )}
        <p className="zv-sub" style={{ marginTop: 0 }}>
          Zum Beispiel nach einer Heirat oder bei einem Tippfehler. Tagesberichte und Listen zeigen danach den neuen
          Namen; der alte bleibt im Protokoll.
        </p>
        <div className="zv-field">
          <label htmlFor="name-neu">Name</label>
          <input id="name-neu" name="name" defaultValue={person.name} required maxLength={200} autoFocus autoComplete="off" />
        </div>
        <button className="zv-btn zv-btn-block" type="submit" disabled={speichert}>
          <ISpeichern />
          {speichert ? "Speichert…" : "Speichern"}
        </button>
        {verlauf.length > 0 && (
          <div className="zv-ma-namensverlauf">
            <h4 className="zv-ma-abschnitt">Frühere Namen</h4>
            <ul>
              {verlauf.map((v, i) => (
                <li key={i}>
                  <strong>{v.vorher}</strong> → {v.nachher}
                  <span className="zv-sub-inline">
                    {formatDatum(v.am.slice(0, 10))}
                    {v.geaendertVon ? `, ${v.geaendertVon}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </form>
    </Modal>
  );
}
