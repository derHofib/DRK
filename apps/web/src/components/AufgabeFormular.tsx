import { FormEvent, useEffect, useState } from "react";
import type { AufgabePrioritaet, AufgabeWiederholung, BenutzerListEintragDto, KlientListEintragDto, RaumplanDto, StandortDto } from "@zimmerakte/shared";
import { AUFGABE_WIEDERHOLUNG_LABEL } from "@zimmerakte/shared";
import { api } from "../api/client";
import { Modal } from "./Modal";
import { Datumsfeld } from "./Datumsfeld";
import { IFehler, IPerson, ISpeichern, ITopf } from "./icons";
import { ZustaendigeAuswahl } from "./ZustaendigeAuswahl";
import { SchritteEditor } from "./SchritteEditor";
import { meldeAufgabenGeaendert } from "../aufgabenZaehler";

/** Wert im Feld "Gehört zu" fuer eine Aufgabe zur Klient:in (statt einer Einrichtungs-ID). */
const ZU_KLIENT = "klient";

/**
 * Ein Formular fuer jede neue Aufgabe -- "Meine Aufgaben" und der Reiter
 * "Aufgaben" einer Einrichtung teilen es, damit Uhrzeit, Wiederholung und
 * Ort an beiden Stellen gleich funktionieren.
 *
 * Der Ort ist zweistufig (Einrichtung, dann "Wo genau"), weil eine
 * Einrichtung leicht 30 Zimmer hat: eine einzige Liste aller Zimmer aller
 * Haeuser waere unbedienbar. Mit festerStandort entfaellt Stufe eins.
 *
 * Eine Aufgabe kann auch zu einer Klient:in gehoeren (Migration 0096): dann
 * steht sie in der Akte und ist fuer alle sichtbar, die die Akte sehen.
 * Mit festerKlient (aus der Akte heraus) ist das schon gewaehlt.
 */
export function AufgabeFormular({
  festerStandort,
  festerKlient,
  benutzerListe,
  aktuelleBenutzerId,
  onSchliessen,
  onGespeichert,
}: {
  festerStandort?: { id: string; name: string };
  festerKlient?: { id: string; name: string };
  benutzerListe: BenutzerListEintragDto[];
  aktuelleBenutzerId: string | null;
  onSchliessen: () => void;
  onGespeichert: () => void;
}) {
  const [standorte, setStandorte] = useState<StandortDto[]>([]);
  const [standortId, setStandortId] = useState(festerStandort?.id ?? (festerKlient ? ZU_KLIENT : ""));
  const [klienten, setKlienten] = useState<KlientListEintragDto[]>([]);
  const [klientId, setKlientId] = useState(festerKlient?.id ?? "");
  const [zustaendig, setZustaendig] = useState<string[]>([]);
  // "In den Topf" (0101) ist die Vorgabe fuer Aufgaben mit Ort: genau das
  // war vorher "Niemand, offen fuers Team".
  const [inDenTopf, setInDenTopf] = useState(true);
  const [raumplan, setRaumplan] = useState<RaumplanDto | null>(null);
  const [ort, setOrt] = useState("");
  const [faelligAm, setFaelligAm] = useState("");
  const [wiederholung, setWiederholung] = useState<AufgabeWiederholung | "">("");
  const [schritte, setSchritte] = useState<string[]>([]);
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
    if (!standortId || standortId === ZU_KLIENT) return;
    api.raumplan(standortId).then(setRaumplan).catch(() => setRaumplan(null));
  }, [standortId]);

  // Erst laden, wenn jemand "Klient:in" waehlt: die Liste kann lang sein.
  useEffect(() => {
    if (standortId !== ZU_KLIENT || festerKlient || klienten.length > 0) return;
    api
      .klientenListe()
      .then((liste) => setKlienten([...liste].sort((a, b) => a.nachname.localeCompare(b.nachname, "de"))))
      .catch(() => setKlienten([]));
  }, [standortId, festerKlient, klienten.length]);

  const raeume = raumplan?.etagen.flatMap((e) => e.raeume) ?? [];
  const zimmer = raumplan?.etagen.flatMap((e) => e.zimmer) ?? [];

  async function speichern(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setFehler(null);
    setWirdGespeichert(true);
    const [art, id] = ort.split(":");
    const zuKlient = standortId === ZU_KLIENT;
    const topfMoeglich = Boolean(standortId);
    if (topfMoeglich && !inDenTopf && zustaendig.length === 0) {
      setFehler("Bitte mindestens eine Person wählen oder die Aufgabe in den Topf legen.");
      setWirdGespeichert(false);
      return;
    }
    try {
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
        standortId: standortId && !zuKlient && !ort ? standortId : undefined,
        raumId: art === "raum" ? id : undefined,
        zimmerId: art === "zimmer" ? id : undefined,
        klientId: zuKlient ? klientId || undefined : undefined,
        zustaendigIds: topfMoeglich && inDenTopf ? undefined : zustaendig.length > 0 ? zustaendig : undefined,
        schritte: schritte.map((t) => t.trim()).filter(Boolean),
      });
      meldeAufgabenGeaendert();
      onGespeichert();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Aufgabe konnte nicht angelegt werden.");
    } finally {
      setWirdGespeichert(false);
    }
  }

  const zuKlient = standortId === ZU_KLIENT;
  const mitOrt = Boolean(standortId) && !zuKlient;
  // Persoenliche Aufgaben sieht nur, wer zustaendig ist -- im Topf saehe sie niemand.
  const topf = Boolean(standortId) && inDenTopf;
  const titel = festerStandort
    ? `Neue Aufgabe in ${festerStandort.name}`
    : festerKlient
      ? `Neue Aufgabe zu ${festerKlient.name}`
      : "Neue Aufgabe";

  return (
    <Modal titel={titel} onClose={onSchliessen}>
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
        <div className="zv-field">
          <label htmlFor="aufgabe-schritte">Schritte zum Abhaken (optional)</label>
          <SchritteEditor id="aufgabe-schritte" schritte={schritte} onAendern={setSchritte} />
        </div>

        <div className="zv-field-row">
          {!festerStandort && !festerKlient && (
            <div className="zv-field">
              <label htmlFor="aufgabe-einrichtung">Gehört zu</label>
              <select id="aufgabe-einrichtung" value={standortId} onChange={(e) => setStandortId(e.target.value)}>
                <option value="">Persönlich (nur ich und wer zuständig ist)</option>
                <option value={ZU_KLIENT}>Klient:in (steht in der Akte)</option>
                {standorte.map((s) => (
                  <option key={s.id} value={s.id}>
                    Einrichtung {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          {zuKlient && !festerKlient && (
            <div className="zv-field">
              <label htmlFor="aufgabe-klient">Klient:in</label>
              <select id="aufgabe-klient" value={klientId} onChange={(e) => setKlientId(e.target.value)} required>
                <option value="">Bitte wählen</option>
                {klienten.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.nachname}, {k.vorname}
                    {k.aktuellesZimmer ? ` · ${k.aktuellesZimmer.standortName}` : ""}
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

        {standortId && (
          <div className="zv-field">
            <span className="zv-feldtitel" id="aufgabe-wer-titel">
              Wer macht es?
            </span>
            <div className="zv-regel-wahl" role="radiogroup" aria-labelledby="aufgabe-wer-titel">
              <button type="button" role="radio" aria-checked={inDenTopf} className="zv-regel-wahlkarte" onClick={() => setInDenTopf(true)}>
                <ITopf aria-hidden="true" />
                <strong>In den Topf</strong>
                <span>{zuKlient ? "Alle, die die Akte sehen, sehen sie." : "Alle in der Einrichtung sehen sie."} Eine Person übernimmt.</span>
              </button>
              <button type="button" role="radio" aria-checked={!inDenTopf} className="zv-regel-wahlkarte" onClick={() => setInDenTopf(false)}>
                <IPerson aria-hidden="true" />
                <strong>Bestimmte Personen</strong>
                <span>Sie legen fest, wer zuständig ist.</span>
              </button>
            </div>
          </div>
        )}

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
            {topf
              ? "Wenn die Aufgabe erledigt ist, liegt die nächste Runde wieder frei im Topf, nicht bei der Person von letztem Mal."
              : "Wenn die Aufgabe erledigt ist, steht die nächste sofort in der Liste, mit denselben Zuständigen."}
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
          {!topf && (
            <div className="zv-field">
              <span className="zv-feldtitel" id="aufgabe-zustaendig-titel">
                {standortId ? "Zuständig" : "Zuständig (optional)"}
              </span>
              <div aria-labelledby="aufgabe-zustaendig-titel">
                <ZustaendigeAuswahl
                  benutzerListe={benutzerListe}
                  aktuelleBenutzerId={aktuelleBenutzerId}
                  gewaehlt={zustaendig}
                  onAendern={setZustaendig}
                  label={zustaendig.length === 0 ? (standortId ? "Bitte wählen" : "Nur ich") : "Zuständig"}
                />
              </div>
              {zustaendig.length > 1 && (
                <span className="zv-sub-inline">Gemeinsame Aufgabe: Wer abhakt, erledigt sie für alle.</span>
              )}
            </div>
          )}
        </div>
        <button className="zv-btn zv-btn-block" type="submit" disabled={wirdGespeichert}>
          <ISpeichern />
          {wirdGespeichert ? "Speichert…" : "Anlegen"}
        </button>
      </form>
    </Modal>
  );
}
