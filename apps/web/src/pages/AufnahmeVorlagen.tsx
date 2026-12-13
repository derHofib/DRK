import { CSSProperties, FormEvent, useEffect, useState } from "react";
import type { HzlRhythmus, KlientVorlageDto, KlientVorlageFormularWahlDto, KlientVorlageZusatzfeld, ZimmerListEintragDto } from "@zimmerakte/shared";
import { KLIENT_VORLAGE_ZUSATZFELDER } from "@zimmerakte/shared";
import { api } from "../api/client";
import { AmtAuswahl } from "../components/AmtAuswahl";
import { Modal } from "../components/Modal";
import { IBearbeiten, IFehler, ILoeschen, INeu, ISpeichern } from "../components/icons";

const ZUSATZ = Object.entries(KLIENT_VORLAGE_ZUSATZFELDER) as [KlientVorlageZusatzfeld, string][];

function kurzfassung(v: KlientVorlageDto): string {
  return [
    v.standortName,
    v.amtBezeichnung,
    v.betreuungsstunden ? `${v.betreuungsstunden} Std./Woche` : null,
    v.hzlRhythmus === "woechentlich" ? "HZL wöchentlich" : v.hzlRhythmus === "monatlich" ? "HZL monatlich" : null,
    v.formulare.length ? `${v.formulare.length} ${v.formulare.length === 1 ? "Formular" : "Formulare"}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * Aufnahme-Vorlagen (migrations/0103) unter Typen & Listen. Eine Vorlage
 * füllt im Dialog „Neuer Klient“ nur vor; spätere Änderungen hier berühren
 * keine bestehende Akte. Aufgaben macht sie bewusst nicht -- das sind die
 * Aufgabenregeln.
 */
export function AufnahmeVorlagen({ darf }: { darf: boolean }) {
  const [liste, setListe] = useState<KlientVorlageDto[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [dialog, setDialog] = useState<KlientVorlageDto | "neu" | null>(null);

  const laden = () =>
    api
      .klientVorlagen()
      .then(setListe)
      .catch((e) => setFehler(e instanceof Error ? e.message : "Vorlagen konnten nicht geladen werden."));
  useEffect(() => {
    void laden();
  }, []);

  return (
    <div>
      <div className="zv-typen-kopf">
        <div>
          <h3 className="zv-typen-titel">Aufnahme-Vorlagen</h3>
          <p className="zv-sub zv-typen-text">
            Füllen beim Anlegen einer Klient:in Einrichtung, Amt und Betreuung vor, fragen zusätzliche Angaben ab und heften Formulare als Entwurf an. Alles bleibt im Dialog änderbar.
            Aufgaben zur Aufnahme legen die Aufgabenregeln an.
          </p>
        </div>
        {darf && (
          <button type="button" className="zv-btn" onClick={() => setDialog("neu")}>
            <INeu />
            Neue Vorlage
          </button>
        )}
      </div>
      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler" role="alert">
          <IFehler />
          {fehler}
        </div>
      )}
      {liste?.length === 0 && <p className="zv-sub">Noch keine Vorlagen. Ohne Vorlage fehlt die Zeile „Vorlage“ im Dialog einfach.</p>}
      {liste && liste.length > 0 && (
        <div className="zv-karten-liste zv-typen-liste" style={{ "--zv-liste-spalten": darf ? "1.4fr 3fr 8rem" : "1.4fr 3fr" } as CSSProperties}>
          <div className="zv-liste-kopf">
            <span>Bezeichnung</span>
            <span>Füllt vor</span>
            {darf && <span></span>}
          </div>
          {liste.map((v) => (
            <div key={v.id} className="zv-info-karte" data-testid="aufnahme-vorlage">
              <span className="zv-liste-zelle-titel">{v.bezeichnung}</span>
              <span className="zv-liste-zelle" data-label="Füllt vor">
                {kurzfassung(v) || "–"}
              </span>
              {darf && (
                <span className="zv-liste-zelle-aktionen">
                  <button type="button" className="zv-link-btn" onClick={() => setDialog(v)}>
                    <IBearbeiten />
                    Bearbeiten
                  </button>
                </span>
              )}
            </div>
          ))}
        </div>
      )}
      {!darf && <p className="zv-feld-hilfe">Vorlagen anlegen und ändern darf die Leitung.</p>}
      {dialog && (
        <VorlageDialog
          vorlage={dialog === "neu" ? null : dialog}
          onClose={() => setDialog(null)}
          onFertig={() => {
            setDialog(null);
            void laden();
          }}
        />
      )}
    </div>
  );
}

function VorlageDialog({ vorlage, onClose, onFertig }: { vorlage: KlientVorlageDto | null; onClose: () => void; onFertig: () => void }) {
  const [bezeichnung, setBezeichnung] = useState(vorlage?.bezeichnung ?? "");
  const [standortId, setStandortId] = useState(vorlage?.standortId ?? "");
  const [amtId, setAmtId] = useState<string | null>(vorlage?.amtId ?? null);
  const [stunden, setStunden] = useState(vorlage?.betreuungsstunden ?? "");
  const [hzl, setHzl] = useState<HzlRhythmus | "">(vorlage?.hzlRhythmus ?? "");
  const [auszahlung, setAuszahlung] = useState<"bar" | "ueberweisung" | "">(vorlage?.hzlAuszahlungsart ?? "");
  const [kuAbEinzug, setKuAbEinzug] = useState(vorlage?.kuAbEinzug ?? true);
  const [zusatz, setZusatz] = useState<KlientVorlageZusatzfeld[]>(vorlage?.zusatzfelder ?? []);
  const [formularIds, setFormularIds] = useState<string[]>(vorlage?.formulare.map((f) => f.id) ?? []);
  const [standorte, setStandorte] = useState<{ id: string; name: string }[]>([]);
  const [formulare, setFormulare] = useState<KlientVorlageFormularWahlDto[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);

  useEffect(() => {
    // Einrichtungen aus der Zimmerliste: dieselbe Quelle wie der Dialog „Neuer Klient“.
    api
      .zimmerListe()
      .then((z: ZimmerListEintragDto[]) => {
        const m = new Map(z.map((x) => [x.standortId, x.standortName]));
        setStandorte([...m].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "de")));
      })
      .catch(() => {});
    api.klientVorlageFormulare().then(setFormulare).catch(() => {});
  }, []);

  const umschalten = <T,>(liste: T[], wert: T) => (liste.includes(wert) ? liste.filter((x) => x !== wert) : [...liste, wert]);

  async function ausfuehren(f: () => Promise<unknown>) {
    setFehler(null);
    setSpeichert(true);
    try {
      await f();
      onFertig();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Vorlage konnte nicht gespeichert werden.");
    } finally {
      setSpeichert(false);
    }
  }

  function speichern(e: FormEvent) {
    e.preventDefault();
    const eingabe = {
      bezeichnung: bezeichnung.trim(),
      standortId: standortId || null,
      amtId,
      betreuungsstunden: stunden.trim() || null,
      hzlRhythmus: hzl || null,
      hzlAuszahlungsart: auszahlung || null,
      kuAbEinzug,
      zusatzfelder: zusatz,
      formularIds,
    };
    void ausfuehren(() => (vorlage ? api.klientVorlageAendern(vorlage.id, eingabe) : api.klientVorlageAnlegen(eingabe)));
  }

  return (
    <Modal titel={vorlage ? `Vorlage „${vorlage.bezeichnung}“` : "Neue Aufnahme-Vorlage"} onClose={onClose}>
      <form className="zv-klient-neu" onSubmit={speichern}>
        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler" role="alert">
            <IFehler />
            {fehler}
          </div>
        )}
        <div className="zv-field">
          <label htmlFor="kv-bezeichnung">Bezeichnung</label>
          <input id="kv-bezeichnung" value={bezeichnung} onChange={(e) => setBezeichnung(e.target.value)} maxLength={80} required autoFocus placeholder="z. B. Jugendwohngruppe" />
        </div>

        <h3 className="zv-klient-neu-abschnitt">Füllt vor</h3>
        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="kv-standort">Einrichtung</label>
            <select id="kv-standort" value={standortId} onChange={(e) => setStandortId(e.target.value)}>
              <option value="">Keine Vorgabe</option>
              {standorte.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="zv-field">
            <label htmlFor="kv-stunden">Stunden je Woche</label>
            <input id="kv-stunden" value={stunden} onChange={(e) => setStunden(e.target.value)} maxLength={100} />
          </div>
        </div>
        <div className="zv-field">
          <label htmlFor="kv-amt">Amt</label>
          <AmtAuswahl id="kv-amt" name="vorlageAmtId" wert={amtId} onWaehlen={(a) => setAmtId(a.id)} />
          {amtId && (
            <button type="button" className="zv-link-btn" onClick={() => setAmtId(null)}>
              Kein Amt vorgeben
            </button>
          )}
        </div>
        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="kv-hzl">HZL-Rhythmus</label>
            <select id="kv-hzl" value={hzl} onChange={(e) => setHzl(e.target.value as HzlRhythmus | "")}>
              <option value="">Keine Vorgabe</option>
              <option value="monatlich">Monatlich</option>
              <option value="woechentlich">Wöchentlich</option>
            </select>
          </div>
          <div className="zv-field">
            <label htmlFor="kv-auszahlung">Auszahlung</label>
            <select id="kv-auszahlung" value={auszahlung} onChange={(e) => setAuszahlung(e.target.value as "bar" | "ueberweisung" | "")}>
              <option value="">Keine Vorgabe</option>
              <option value="bar">Bar</option>
              <option value="ueberweisung">Überweisung</option>
            </select>
          </div>
        </div>
        <label className="zv-checkbox-zeile zv-klient-neu-ku">
          <input type="checkbox" checked={kuAbEinzug} onChange={(e) => setKuAbEinzug(e.target.checked)} />
          Kostenübernahme ab Einzug vorschlagen
        </label>

        <h3 className="zv-klient-neu-abschnitt">Zusätzlich abfragen</h3>
        <div className="zv-vorlage-wahl">
          {ZUSATZ.map(([k, label]) => (
            <label key={k} className="zv-checkbox-zeile">
              <input type="checkbox" checked={zusatz.includes(k)} onChange={() => setZusatz(umschalten(zusatz, k))} />
              {label}
            </label>
          ))}
        </div>

        <h3 className="zv-klient-neu-abschnitt">Nach dem Anlegen als Entwurf anheften</h3>
        {formulare.length === 0 ? (
          <p className="zv-feld-hilfe">Es gibt noch kein veröffentlichtes Formular für Klient:innen.</p>
        ) : (
          <div className="zv-vorlage-wahl">
            {formulare.map((f) => (
              <label key={f.id} className="zv-checkbox-zeile">
                <input type="checkbox" checked={formularIds.includes(f.id)} onChange={() => setFormularIds(umschalten(formularIds, f.id))} />
                {f.name}
              </label>
            ))}
          </div>
        )}

        <button className="zv-btn zv-btn-block" type="submit" disabled={speichert || !bezeichnung.trim()}>
          <ISpeichern />
          {speichert ? "Speichert…" : vorlage ? "Speichern" : "Vorlage anlegen"}
        </button>
        {vorlage && (
          <div className="zv-typen-dialog-fuss">
            <button type="button" className="zv-link-btn zv-link-btn-gefahr" disabled={speichert} onClick={() => void ausfuehren(() => api.klientVorlageLoeschen(vorlage.id))}>
              <ILoeschen />
              Vorlage löschen
            </button>
          </div>
        )}
      </form>
    </Modal>
  );
}
