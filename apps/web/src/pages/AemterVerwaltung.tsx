import { CSSProperties, FormEvent, useEffect, useState } from "react";
import type { AmtArt, AmtDoppelungDto, AmtDto } from "@zimmerakte/shared";
import { AMT_ART_LABEL } from "@zimmerakte/shared";
import { api } from "../api/client";
import { Modal } from "../components/Modal";
import { aemterNeuLaden } from "../components/AmtAuswahl";
import { IAktivieren, IAmt, IBearbeiten, IDeaktivieren, IFehler, INeu, ISpeichern, IZusammenfuehren } from "../components/icons";

const KONTAKT_FELDER = [
  { feld: "adresse", label: "Adresse" },
  { feld: "telefon", label: "Telefon (Zentrale)" },
  { feld: "email", label: "E-Mail" },
] as const;
type KontaktFeld = (typeof KONTAKT_FELDER)[number]["feld"];

function anzahlText(a: AmtDto) {
  return `${a.anzahlKlienten} ${a.anzahlKlienten === 1 ? "Klient:in" : "Klient:innen"}`;
}

function Fehler({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <div className="zv-hinweis zv-hinweis-fehler" role="alert">
      <IFehler />
      {text}
    </div>
  );
}

/**
 * Ämterliste des Trägers (migrations/0102). Lesen dürfen alle, die hierher
 * kommen -- wer Klient:innen anlegt, soll sehen, welche Ämter es gibt.
 * Umbenennen, Kontakt, Ausblenden und Zusammenführen nur mit
 * klienten.aemter-verwalten; verbindlich prüft der Service.
 *
 * Löschen gibt es bewusst nicht: an einem Amt hängen Kostenübernahmen, die
 * gegenüber dem Amt nachvollziehbar bleiben müssen. Der Weg für Doppelte ist
 * Zusammenführen, für nicht mehr gebrauchte Ausblenden.
 */
export function AemterVerwaltung({ darf }: { darf: boolean }) {
  const [liste, setListe] = useState<AmtDto[] | null>(null);
  const [doppelungen, setDoppelungen] = useState<AmtDoppelungDto[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [dialog, setDialog] = useState<AmtDto | "neu" | null>(null);
  const [zusammen, setZusammen] = useState<AmtDoppelungDto | null>(null);

  async function laden() {
    try {
      const [l, d] = await Promise.all([api.aemter(), darf ? api.aemterDoppelungen() : Promise.resolve([])]);
      setListe(l);
      setDoppelungen(d);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Ämter konnten nicht geladen werden.");
    }
  }
  useEffect(() => {
    void laden();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [darf]);

  async function fertig() {
    aemterNeuLaden();
    setDialog(null);
    setZusammen(null);
    await laden();
  }

  async function verschieden(p: AmtDoppelungDto) {
    setFehler(null);
    try {
      await api.aemterVerschieden(p.a.id, p.b.id);
      await laden();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Konnte nicht gespeichert werden.");
    }
  }

  const sortiert = [...(liste ?? [])].sort((x, y) => Number(x.ausgeblendet) - Number(y.ausgeblendet) || x.bezeichnung.localeCompare(y.bezeichnung, "de"));

  return (
    <div>
      <div className="zv-typen-kopf">
        <div>
          <h3 className="zv-typen-titel">Ämter</h3>
          <p className="zv-sub zv-typen-text">
            Welche Ämter beim Anlegen einer Klient:in und bei Kostenübernahmen zur Wahl stehen. Die Suche findet ein Amt auch über frühere Schreibweisen. Ansprechperson und Durchwahl stehen
            bei jeder Klient:in, hier nur die Zentrale.
          </p>
        </div>
        {darf && (
          <button type="button" className="zv-btn" onClick={() => setDialog("neu")}>
            <INeu />
            Neues Amt
          </button>
        )}
      </div>
      <Fehler text={fehler} />

      {darf && doppelungen.length > 0 && (
        <section className="zv-aemter-doppelungen" aria-label="Vermutlich doppelt">
          <h3>
            <IZusammenfuehren />
            {doppelungen.length === 1 ? "1 Paar ist vermutlich dasselbe Amt" : `${doppelungen.length} Paare sind vermutlich dasselbe Amt`}
          </h3>
          {doppelungen.map((p) => (
            <div key={`${p.a.id}-${p.b.id}`} className="zv-aemter-paar" data-testid="amt-doppelung">
              <span className="zv-aemter-paar-namen">
                <strong>{p.a.bezeichnung}</strong> und <strong>{p.b.bezeichnung}</strong>
                <small>
                  {anzahlText(p.a)} · {anzahlText(p.b)}
                </small>
              </span>
              <span className="zv-aemter-paar-knoepfe">
                <button type="button" className="zv-btn zv-btn-klein" onClick={() => setZusammen(p)}>
                  <IZusammenfuehren /> Zusammenführen
                </button>
                <button type="button" className="zv-btn zv-btn-sekundaer zv-btn-klein" onClick={() => void verschieden(p)}>
                  Sind verschieden
                </button>
              </span>
            </div>
          ))}
        </section>
      )}

      {liste === null && !fehler && <p className="zv-sub">Lädt …</p>}
      {liste !== null && liste.length === 0 && <p className="zv-sub">Noch keine Ämter. Sie entstehen beim Anlegen einer Klient:in oder hier über „Neues Amt“.</p>}
      {sortiert.length > 0 && (
        <div className="zv-karten-liste zv-typen-liste" style={{ "--zv-liste-spalten": darf ? "2.4fr 1.2fr 1fr 1fr 8rem" : "2.4fr 1.2fr 1fr 1fr" } as CSSProperties}>
          <div className="zv-liste-kopf">
            <span>Bezeichnung</span>
            <span>Art</span>
            <span>Klient:innen</span>
            <span>Status</span>
            {darf && <span></span>}
          </div>
          {sortiert.map((a) => (
            <div key={a.id} className={`zv-info-karte${a.ausgeblendet ? " zv-typen-aus" : ""}`} data-testid="amt">
              <span className="zv-liste-zelle-titel zv-amt-titel">
                <IAmt />
                <span>
                  {a.bezeichnung}
                  {a.schreibweisen.length > 0 && <small className="zv-amt-schreibweisen">auch: {a.schreibweisen.join(", ")}</small>}
                </span>
              </span>
              <span className="zv-liste-zelle" data-label="Art">
                {AMT_ART_LABEL[a.art]}
              </span>
              <span className="zv-liste-zelle" data-label="Klient:innen">
                {a.anzahlKlienten}
              </span>
              <span className="zv-liste-zelle" data-label="Status">
                <span className={`zv-pill ${a.ausgeblendet ? "zv-pill-neutral" : "zv-pill-zugeordnet"}`}>{a.ausgeblendet ? "Ausgeblendet" : "Aktiv"}</span>
              </span>
              {darf && (
                <span className="zv-liste-zelle-aktionen">
                  <button type="button" className="zv-link-btn" onClick={() => setDialog(a)}>
                    <IBearbeiten />
                    Bearbeiten
                  </button>
                </span>
              )}
            </div>
          ))}
        </div>
      )}
      {!darf && <p className="zv-feld-hilfe">Ämter umbenennen, ausblenden und zusammenführen darf die Leitung.</p>}
      {dialog && <AmtDialog amt={dialog === "neu" ? null : dialog} onClose={() => setDialog(null)} onFertig={() => void fertig()} />}
      {zusammen && <ZusammenfuehrenDialog paar={zusammen} onClose={() => setZusammen(null)} onFertig={() => void fertig()} />}
    </div>
  );
}

function AmtDialog({ amt, onClose, onFertig }: { amt: AmtDto | null; onClose: () => void; onFertig: () => void }) {
  const [bezeichnung, setBezeichnung] = useState(amt?.bezeichnung ?? "");
  const [art, setArt] = useState<AmtArt>(amt?.art ?? "jugendamt");
  const [kontakt, setKontakt] = useState<Record<KontaktFeld, string>>({ adresse: amt?.adresse ?? "", telefon: amt?.telefon ?? "", email: amt?.email ?? "" });
  const [fehler, setFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);

  async function ausfuehren(f: () => Promise<unknown>) {
    setFehler(null);
    setSpeichert(true);
    try {
      await f();
      onFertig();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Amt konnte nicht gespeichert werden.");
    } finally {
      setSpeichert(false);
    }
  }

  function speichern(e: FormEvent) {
    e.preventDefault();
    const eingabe = {
      bezeichnung: bezeichnung.trim(),
      art,
      adresse: kontakt.adresse.trim() || null,
      telefon: kontakt.telefon.trim() || null,
      email: kontakt.email.trim() || null,
    };
    void ausfuehren(() => (amt ? api.amtAendern(amt.id, eingabe) : api.amtAnlegen(eingabe)));
  }

  return (
    <Modal titel={amt ? `Amt „${amt.bezeichnung}“` : "Neues Amt"} onClose={onClose}>
      <form onSubmit={speichern}>
        <Fehler text={fehler} />
        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="amt-bezeichnung">Bezeichnung</label>
            <input id="amt-bezeichnung" value={bezeichnung} onChange={(e) => setBezeichnung(e.target.value)} maxLength={200} required autoFocus />
          </div>
          <div className="zv-field">
            <label htmlFor="amt-art">Art</label>
            <select id="amt-art" value={art} onChange={(e) => setArt(e.target.value as AmtArt)}>
              {(Object.keys(AMT_ART_LABEL) as AmtArt[]).map((a) => (
                <option key={a} value={a}>
                  {AMT_ART_LABEL[a]}
                </option>
              ))}
            </select>
          </div>
        </div>
        {amt && amt.bezeichnung !== bezeichnung.trim() && bezeichnung.trim() && (
          <p className="zv-feld-hilfe">Die alte Bezeichnung „{amt.bezeichnung}“ bleibt als frühere Schreibweise, die Suche findet das Amt auch darüber.</p>
        )}
        {KONTAKT_FELDER.map((k) => (
          <div className="zv-field" key={k.feld}>
            <label htmlFor={`amt-${k.feld}`}>{k.label}</label>
            {k.feld === "adresse" ? (
              <textarea id="amt-adresse" rows={2} value={kontakt.adresse} onChange={(e) => setKontakt({ ...kontakt, adresse: e.target.value })} />
            ) : (
              <input
                id={`amt-${k.feld}`}
                type={k.feld === "email" ? "email" : "tel"}
                value={kontakt[k.feld]}
                onChange={(e) => setKontakt({ ...kontakt, [k.feld]: e.target.value })}
              />
            )}
          </div>
        ))}
        <button className="zv-btn zv-btn-block" type="submit" disabled={speichert || !bezeichnung.trim()}>
          <ISpeichern />
          {speichert ? "Speichert…" : amt ? "Speichern" : "Amt anlegen"}
        </button>
        {amt && (
          <>
            <div className="zv-typen-dialog-fuss">
              <button type="button" className="zv-link-btn" disabled={speichert} onClick={() => void ausfuehren(() => api.amtAendern(amt.id, { ausgeblendet: !amt.ausgeblendet }))}>
                {amt.ausgeblendet ? <IAktivieren /> : <IDeaktivieren />}
                {amt.ausgeblendet ? "Wieder einblenden" : "Ausblenden"}
              </button>
            </div>
            <p className="zv-feld-hilfe">Ausgeblendet steht das Amt bei neuen Klient:innen nicht mehr zur Wahl. Wer ihm schon zugeordnet ist, bleibt es.</p>
          </>
        )}
      </form>
    </Modal>
  );
}

function ZusammenfuehrenDialog({ paar, onClose, onFertig }: { paar: AmtDoppelungDto; onClose: () => void; onFertig: () => void }) {
  // Vorschlag: das Amt mit mehr Klient:innen bleibt -- dessen Schreibweise ist
  // offenbar die gebräuchlichere.
  const [zielId, setZielId] = useState(paar.a.anzahlKlienten >= paar.b.anzahlKlienten ? paar.a.id : paar.b.id);
  const ziel = zielId === paar.a.id ? paar.a : paar.b;
  const quelle = zielId === paar.a.id ? paar.b : paar.a;
  const [kontaktWahl, setKontaktWahl] = useState<Partial<Record<KontaktFeld, "quelle" | "ziel">>>({});
  const [fehler, setFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);

  // Nur wo beide etwas Verschiedenes haben, muss jemand wählen.
  const streit = KONTAKT_FELDER.filter((k) => quelle[k.feld] && ziel[k.feld] && quelle[k.feld] !== ziel[k.feld]);

  async function ausfuehren() {
    setFehler(null);
    setSpeichert(true);
    try {
      await api.aemterZusammenfuehren({ quelleId: quelle.id, zielId: ziel.id, kontakt: kontaktWahl });
      onFertig();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Ämter konnten nicht zusammengeführt werden.");
    } finally {
      setSpeichert(false);
    }
  }

  return (
    <Modal titel="Ämter zusammenführen" onClose={onClose}>
      <Fehler text={fehler} />
      <p className="zv-sub">Welche Bezeichnung bleibt?</p>
      <div className="zv-amt-bleibt" role="radiogroup">
        {[paar.a, paar.b].map((a) => (
          <label key={a.id}>
            <input type="radio" name="amt-ziel" checked={zielId === a.id} onChange={() => setZielId(a.id)} />
            <span>
              <strong>{a.bezeichnung}</strong>
              <small>
                {AMT_ART_LABEL[a.art]} · {anzahlText(a)}
              </small>
            </span>
          </label>
        ))}
      </div>
      {streit.map((k) => (
        <fieldset className="zv-field" key={k.feld}>
          <legend>{k.label}</legend>
          {(["ziel", "quelle"] as const).map((w) => (
            <label key={w} className="zv-checkbox-zeile">
              <input type="radio" name={`kontakt-${k.feld}`} checked={(kontaktWahl[k.feld] ?? "ziel") === w} onChange={() => setKontaktWahl({ ...kontaktWahl, [k.feld]: w })} />
              {(w === "ziel" ? ziel : quelle)[k.feld]}
            </label>
          ))}
        </fieldset>
      ))}
      <p className="zv-feld-hilfe">
        Alle {quelle.anzahlKlienten} Klient:innen und {quelle.anzahlKostenuebernahmen} Kostenübernahmen von „{quelle.bezeichnung}“ gehören danach zu „{ziel.bezeichnung}“. „
        {quelle.bezeichnung}“ bleibt als frühere Schreibweise, damit die Suche es weiter findet. Zurücknehmen lässt sich das nicht.
      </p>
      <button type="button" className="zv-btn zv-btn-block" disabled={speichert} onClick={() => void ausfuehren()}>
        <IZusammenfuehren />
        {speichert ? "Führt zusammen…" : `In „${ziel.bezeichnung}“ zusammenführen`}
      </button>
    </Modal>
  );
}
