import { FormEvent, useEffect, useState } from "react";
import type { AufgabePrioritaet, AufgabeWiederholung, BenutzerListEintragDto, RaumplanDto, StandortDto } from "@zimmerakte/shared";
import { AUFGABE_WIEDERHOLUNG_LABEL } from "@zimmerakte/shared";
import { api } from "../api/client";
import { Modal } from "./Modal";
import { Datumsfeld } from "./Datumsfeld";
import { IFehler, ISpeichern } from "./icons";

/**
 * Ein Formular fuer jede neue Aufgabe -- "Meine Aufgaben" und der Reiter
 * "Aufgaben" einer Einrichtung teilen es, damit Uhrzeit, Wiederholung und
 * Ort an beiden Stellen gleich funktionieren.
 *
 * Der Ort ist zweistufig (Einrichtung, dann "Wo genau"), weil eine
 * Einrichtung leicht 30 Zimmer hat: eine einzige Liste aller Zimmer aller
 * Haeuser waere unbedienbar. Mit festerStandort entfaellt Stufe eins.
 */
export function AufgabeFormular({
  festerStandort,
  benutzerListe,
  aktuelleBenutzerId,
  onSchliessen,
  onGespeichert,
}: {
  festerStandort?: { id: string; name: string };
  benutzerListe: BenutzerListEintragDto[];
  aktuelleBenutzerId: string | null;
  onSchliessen: () => void;
  onGespeichert: () => void;
}) {
  const [standorte, setStandorte] = useState<StandortDto[]>([]);
  const [standortId, setStandortId] = useState(festerStandort?.id ?? "");
  const [raumplan, setRaumplan] = useState<RaumplanDto | null>(null);
  const [ort, setOrt] = useState("");
  const [faelligAm, setFaelligAm] = useState("");
  const [wiederholung, setWiederholung] = useState<AufgabeWiederholung | "">("");
  const [fehler, setFehler] = useState<string | null>(null);
  const [wirdGespeichert, setWirdGespeichert] = useState(false);

  useEffect(() => {
    if (festerStandort) return;
    api
      .standorteListe()
      .then((liste) => setStandorte(liste.filter((s) => s.aktiv !== false)))
      .catch(() => setStandorte([]));
  }, [festerStandort]);

  useEffect(() => {
    setOrt("");
    setRaumplan(null);
    if (!standortId) return;
    api.raumplan(standortId).then(setRaumplan).catch(() => setRaumplan(null));
  }, [standortId]);

  const raeume = raumplan?.etagen.flatMap((e) => e.raeume) ?? [];
  const zimmer = raumplan?.etagen.flatMap((e) => e.zimmer) ?? [];

  async function speichern(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setFehler(null);
    setWirdGespeichert(true);
    const [art, id] = ort.split(":");
    try {
      const zugewiesenAn = String(form.get("zugewiesenAn") ?? "");
      const faelligUm = String(form.get("faelligUm") ?? "");
      const intervall = Number(form.get("intervall") ?? 1);
      await api.aufgabeAnlegen({
        titel: String(form.get("titel") ?? "").trim(),
        beschreibung: String(form.get("beschreibung") ?? "").trim() || undefined,
        prioritaet: form.get("prioritaet") as AufgabePrioritaet,
        faelligAm: faelligAm || undefined,
        faelligUm: (faelligAm && faelligUm) || undefined,
        wiederholung: wiederholung || undefined,
        wiederholungIntervall: wiederholung && intervall > 1 ? intervall : undefined,
        standortId: standortId && !ort ? standortId : undefined,
        raumId: art === "raum" ? id : undefined,
        zimmerId: art === "zimmer" ? id : undefined,
        zugewiesenAn: zugewiesenAn || undefined,
      });
      onGespeichert();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Aufgabe konnte nicht angelegt werden.");
    } finally {
      setWirdGespeichert(false);
    }
  }

  const mitOrt = Boolean(standortId);

  return (
    <Modal titel={festerStandort ? `Neue Aufgabe in ${festerStandort.name}` : "Neue Aufgabe"} onClose={onSchliessen}>
      <form onSubmit={speichern}>
        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler">
            <IFehler />
            {fehler}
          </div>
        )}
        <div className="zv-field">
          <label htmlFor="aufgabe-titel">Titel</label>
          <input id="aufgabe-titel" name="titel" required autoFocus />
        </div>
        <div className="zv-field">
          <label htmlFor="aufgabe-beschreibung">Beschreibung (optional)</label>
          <textarea id="aufgabe-beschreibung" name="beschreibung" rows={3} />
        </div>

        <div className="zv-field-row">
          {!festerStandort && (
            <div className="zv-field">
              <label htmlFor="aufgabe-einrichtung">Gehört zu</label>
              <select id="aufgabe-einrichtung" value={standortId} onChange={(e) => setStandortId(e.target.value)}>
                <option value="">Persönlich (nur ich und wem ich sie zuweise)</option>
                {standorte.map((s) => (
                  <option key={s.id} value={s.id}>
                    Einrichtung {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          {mitOrt && (
            <div className="zv-field">
              <label htmlFor="aufgabe-ort">Wo genau</label>
              <select id="aufgabe-ort" value={ort} onChange={(e) => setOrt(e.target.value)} disabled={!raumplan}>
                <option value="">Ganze Einrichtung</option>
                {raeume.length > 0 && (
                  <optgroup label="Gemeinschaftsräume">
                    {raeume.map((r) => (
                      <option key={r.id} value={`raum:${r.id}`}>
                        {r.name}
                      </option>
                    ))}
                  </optgroup>
                )}
                {zimmer.length > 0 && (
                  <optgroup label="Zimmer und Wohnungen">
                    {zimmer.map((z) => (
                      <option key={z.id} value={`zimmer:${z.id}`}>
                        Zimmer {z.nummer}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </div>
          )}
        </div>

        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="aufgabe-faelligkeit">{wiederholung ? "Erstes Mal am" : "Fälligkeit (optional)"}</label>
            <Datumsfeld
              id="aufgabe-faelligkeit"
              name="faelligAm"
              schnellwahl="faelligkeit"
              value={faelligAm}
              onChange={setFaelligAm}
              required={Boolean(wiederholung)}
            />
          </div>
          <div className="zv-field">
            <label htmlFor="aufgabe-uhrzeit">Uhrzeit (optional)</label>
            <input
              id="aufgabe-uhrzeit"
              name="faelligUm"
              type="time"
              disabled={!faelligAm}
              aria-describedby={!faelligAm ? "aufgabe-uhrzeit-hinweis" : undefined}
            />
            {!faelligAm && (
              <span id="aufgabe-uhrzeit-hinweis" className="zv-sub-inline">
                erst ein Datum wählen
              </span>
            )}
          </div>
        </div>

        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="aufgabe-wiederholung">Wiederholen</label>
            <select
              id="aufgabe-wiederholung"
              value={wiederholung}
              onChange={(e) => setWiederholung(e.target.value as AufgabeWiederholung | "")}
            >
              <option value="">Nicht wiederholen</option>
              {(Object.keys(AUFGABE_WIEDERHOLUNG_LABEL) as AufgabeWiederholung[]).map((w) => (
                <option key={w} value={w}>
                  {AUFGABE_WIEDERHOLUNG_LABEL[w].label}
                </option>
              ))}
            </select>
          </div>
          {wiederholung && (
            <div className="zv-field">
              <label htmlFor="aufgabe-intervall">Alle wie viele {AUFGABE_WIEDERHOLUNG_LABEL[wiederholung].einheit}?</label>
              <input id="aufgabe-intervall" name="intervall" type="number" min={1} max={99} defaultValue={1} />
            </div>
          )}
        </div>
        {wiederholung && (
          <p className="zv-sub-inline" style={{ marginTop: 0 }}>
            Wenn die Aufgabe erledigt ist, steht die nächste sofort in der Liste, mit derselben Zuweisung.
          </p>
        )}

        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="aufgabe-prioritaet">Priorität</label>
            <select id="aufgabe-prioritaet" name="prioritaet" defaultValue="normal">
              <option value="niedrig">Niedrig</option>
              <option value="normal">Normal</option>
              <option value="hoch">Hoch</option>
            </select>
          </div>
          <div className="zv-field">
            <label htmlFor="aufgabe-zuweisen">Zuständig (optional)</label>
            <select id="aufgabe-zuweisen" name="zugewiesenAn" defaultValue="">
              <option value="">{mitOrt ? "Niemand -- offen für das Team" : "Niemand -- nur für mich"}</option>
              {benutzerListe.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                  {b.id === aktuelleBenutzerId ? " (ich)" : ""}
                </option>
              ))}
            </select>
          </div>
        </div>
        <button className="zv-btn zv-btn-block" type="submit" disabled={wirdGespeichert}>
          <ISpeichern />
          {wirdGespeichert ? "Speichert…" : "Anlegen"}
        </button>
      </form>
    </Modal>
  );
}
