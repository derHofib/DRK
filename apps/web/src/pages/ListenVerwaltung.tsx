import { CSSProperties, FormEvent, useEffect, useState, type ReactNode } from "react";
import type { AbwesenheitGrundDto, AbwesenheitGrundFarbe, LeistungsartDto, ZimmerMerkmalDto } from "@zimmerakte/shared";
import { ABWESENHEIT_GRUND_FARBEN, ABWESENHEIT_GRUND_FARBE_LABEL } from "@zimmerakte/shared";
import { api } from "../api/client";
import { Modal } from "../components/Modal";
import { IAktivieren, IBearbeiten, IDeaktivieren, IFehler, ILoeschen, INeu, ISperre, ISpeichern, IVerschiebenHoch, IVerschiebenRunter } from "../components/icons";
import { ArtDreieck } from "../kalender/Abwesenheiten";
import { abwesenheitGruendeNeuLaden, useAbwesenheitGruende } from "../listen/abwesenheitGruende";
import { leistungsartenNeuLaden, useLeistungsarten } from "../listen/leistungsarten";

/**
 * Warum ein Eintrag gesperrt ist -- dieselben Gruende wie im Kopf von
 * migrations/0092, hier in Worten fuer die Leitung. Welche Eintraege gesperrt
 * sind, sagt die Datenbank (gesperrt); dieser Text erklaert nur.
 */
const GRUND_SPERRE: Record<string, string> = {
  urlaub: "Steht für die Urlaubsplanung und wird später für das Urlaubskonto gebraucht.",
  krank: "Gesundheitsdatum, steht im Kalender immer vorn. Den Grund sehen nur die Person selbst und die Leitung.",
  frei: "Freizeitausgleich: der einzige Grund ohne Gutschrift im Arbeitszeitkonto, damit Überstunden abgebaut werden.",
};

const LEISTUNG_SPERRE: Record<string, string> = {
  einzelbetreuung: "Termine mit einer Klient:in werden automatisch so gebucht.",
  gruppenangebot: "Termine mit mehreren Klient:innen werden automatisch so gebucht.",
};

/**
 * Feste Breite fuer die Aktionsspalte statt "auto": jede Zeile ist ein eigenes
 * Raster, und gesperrte Zeilen haben kein "Bearbeiten" -- mit "auto" waeren
 * ihre Spalten schmaler versetzt als die der freien Zeilen (gemessen im
 * Bildschirmfoto, nicht vermutet).
 */
const AKTIONEN_SPALTEN = "2fr 1.4fr 1fr 11.5rem";

function Gesperrt({ warum }: { warum?: string }) {
  return (
    <span className="zv-typen-fest zv-typen-gesperrt" title={warum ?? "Gesperrt"}>
      <ISperre />
      gesperrt
    </span>
  );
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

/** Reihenfolge per Pfeil -- wie die Termintypen, nur ohne Ziehen: die Listen sind kurz. */
function Pfeile({ name, i, anzahl, onSchieben }: { name: string; i: number; anzahl: number; onSchieben: (richtung: -1 | 1) => void }) {
  return (
    <>
      <button type="button" className="zv-icon-btn" aria-label={`${name} nach oben`} disabled={i === 0} onClick={() => onSchieben(-1)}>
        <IVerschiebenHoch />
      </button>
      <button type="button" className="zv-icon-btn" aria-label={`${name} nach unten`} disabled={i === anzahl - 1} onClick={() => onSchieben(1)}>
        <IVerschiebenRunter />
      </button>
    </>
  );
}

function getauscht(ids: string[], id: string, richtung: -1 | 1): string[] | null {
  const neu = [...ids];
  const i = neu.indexOf(id);
  const j = i + richtung;
  if (i < 0 || j < 0 || j >= neu.length) return null;
  [neu[i], neu[j]] = [neu[j], neu[i]];
  return neu;
}

function Kopf({ titel, text, darf, neuText, onNeu }: { titel: string; text: ReactNode; darf: boolean; neuText: string; onNeu: () => void }) {
  return (
    <div className="zv-typen-kopf">
      <div>
        <h3 className="zv-typen-titel">{titel}</h3>
        <p className="zv-sub zv-typen-text">{text}</p>
      </div>
      {darf && (
        <button type="button" className="zv-btn" onClick={onNeu}>
          <INeu />
          {neuText}
        </button>
      )}
    </div>
  );
}

function DialogFuss({ aktiv, onAktivSchalten, onLoeschen, hilfe }: { aktiv: boolean; onAktivSchalten: () => void; onLoeschen: () => void; hilfe: string }) {
  return (
    <>
      <div className="zv-typen-dialog-fuss">
        <button type="button" className="zv-link-btn" onClick={onAktivSchalten}>
          {aktiv ? <IDeaktivieren /> : <IAktivieren />}
          {aktiv ? "Ausblenden" : "Wieder einblenden"}
        </button>
        <button type="button" className="zv-link-btn zv-link-btn-gefahr" onClick={onLoeschen}>
          <ILoeschen />
          Löschen
        </button>
      </div>
      <p className="zv-feld-hilfe">{hilfe}</p>
    </>
  );
}

// ---------------------------------------------------------------------------
// Abwesenheitsgruende
// ---------------------------------------------------------------------------

/**
 * Abwesenheitsgruende des Traegers (migrations/0092). Gesperrt sind nur die
 * Eintraege, an denen Logik haengt; alle anderen lassen sich umbenennen,
 * umfaerben, ausblenden und -- solange unbenutzt -- loeschen.
 */
export function AbwesenheitGruendeVerwaltung({ darf }: { darf: boolean }) {
  const { liste, klasse } = useAbwesenheitGruende();
  const [fehler, setFehler] = useState<string | null>(null);
  const [dialog, setDialog] = useState<AbwesenheitGrundDto | "neu" | null>(null);

  async function schieben(id: string, richtung: -1 | 1) {
    const ids = getauscht(
      liste.map((g) => g.id),
      id,
      richtung
    );
    if (!ids) return;
    setFehler(null);
    try {
      await api.abwesenheitGruendeReihenfolge(ids);
      await abwesenheitGruendeNeuLaden();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Reihenfolge konnte nicht gespeichert werden.");
    }
  }

  return (
    <div>
      <Kopf
        titel="Abwesenheitsgründe"
        text="Was beim Eintragen einer Abwesenheit zur Wahl steht. Den Grund sehen bei jedem Eintrag nur die Person selbst und wer das Recht dazu hat, auch bei eigenen Gründen."
        darf={darf}
        neuText="Neuer Grund"
        onNeu={() => setDialog("neu")}
      />
      <Fehler text={fehler} />
      <div className="zv-karten-liste zv-typen-liste" style={{ "--zv-liste-spalten": darf ? AKTIONEN_SPALTEN : "2fr 1.4fr 1fr" } as CSSProperties}>
        <div className="zv-liste-kopf">
          <span>Bezeichnung</span>
          <span>Arbeitszeitkonto</span>
          <span>Status</span>
          <span></span>
        </div>
        {liste.map((g, i) => (
          <div key={g.id} className={`zv-info-karte${g.aktiv ? "" : " zv-typen-aus"}`} data-testid="abwesenheitsgrund">
            <span className="zv-liste-zelle-titel">
              <ArtDreieck klasse={klasse(g.schluessel)} />
              {g.bezeichnung}
              {g.gesperrt && <Gesperrt warum={GRUND_SPERRE[g.schluessel]} />}
            </span>
            <span className="zv-liste-zelle" data-label="Arbeitszeitkonto">
              {g.gutschrift ? "Soll gutgeschrieben" : "keine Gutschrift"}
            </span>
            <span className="zv-liste-zelle" data-label="Status">
              <span className={`zv-pill ${g.aktiv ? "zv-pill-zugeordnet" : "zv-pill-neutral"}`}>{g.aktiv ? "Aktiv" : "Ausgeblendet"}</span>
            </span>
            <span className="zv-liste-zelle-aktionen">
              {darf && !g.gesperrt && (
                <button type="button" className="zv-link-btn" onClick={() => setDialog(g)}>
                  <IBearbeiten />
                  Bearbeiten
                </button>
              )}
              {darf && <Pfeile name={g.bezeichnung} i={i} anzahl={liste.length} onSchieben={(r) => void schieben(g.id, r)} />}
            </span>
          </div>
        ))}
      </div>
      <GesperrtErklaerung eintraege={liste.filter((g) => g.gesperrt).map((g) => ({ name: g.bezeichnung, warum: GRUND_SPERRE[g.schluessel] }))} />
      {!darf && <p className="zv-feld-hilfe">Ändern darf, wer Termintypen verwalten darf.</p>}
      {dialog && <GrundDialog grund={dialog === "neu" ? null : dialog} onClose={() => setDialog(null)} />}
    </div>
  );
}

function GrundDialog({ grund, onClose }: { grund: AbwesenheitGrundDto | null; onClose: () => void }) {
  const [bezeichnung, setBezeichnung] = useState(grund?.bezeichnung ?? "");
  const [farbe, setFarbe] = useState<AbwesenheitGrundFarbe>(grund?.farbe ?? "lila");
  const [gutschrift, setGutschrift] = useState(grund?.gutschrift ?? true);
  const [fehler, setFehler] = useState<string | null>(null);
  const [wirdGespeichert, setWirdGespeichert] = useState(false);
  const gutschriftFest = !!grund?.benutzt;

  async function ausfuehren(f: () => Promise<unknown>, fallback: string) {
    setFehler(null);
    try {
      await f();
      await abwesenheitGruendeNeuLaden();
      onClose();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : fallback);
    }
  }

  async function speichern(e: FormEvent) {
    e.preventDefault();
    setWirdGespeichert(true);
    const eingabe = { bezeichnung: bezeichnung.trim(), farbe, ...(gutschriftFest ? {} : { gutschrift }) };
    await ausfuehren(
      () => (grund ? api.abwesenheitGrundAendern(grund.id, eingabe) : api.abwesenheitGrundAnlegen({ ...eingabe, gutschrift })),
      "Abwesenheitsgrund konnte nicht gespeichert werden."
    );
    setWirdGespeichert(false);
  }

  return (
    <Modal titel={grund ? `Abwesenheitsgrund „${grund.bezeichnung}“` : "Neuer Abwesenheitsgrund"} onClose={onClose}>
      <form onSubmit={speichern}>
        <Fehler text={fehler} />
        <div className="zv-field">
          <label htmlFor="grund-bezeichnung">Bezeichnung</label>
          <input
            id="grund-bezeichnung"
            value={bezeichnung}
            onChange={(e) => setBezeichnung(e.target.value)}
            placeholder="z. B. Kur, Elternzeit, Dienstreise"
            maxLength={60}
            required
            autoFocus
          />
        </div>

        <fieldset className="zv-field zv-art-wahl">
          <legend>Farbe im Kalender</legend>
          <div className="zv-art-wahl-optionen">
            {ABWESENHEIT_GRUND_FARBEN.map((f) => (
              <label key={f} className={`zv-art-wahl-option${farbe === f ? " aktiv" : ""}`}>
                <input type="radio" name="grund-farbe" value={f} checked={farbe === f} onChange={() => setFarbe(f)} />
                <ArtDreieck klasse={`zv-abw-${f}`} />
                {ABWESENHEIT_GRUND_FARBE_LABEL[f]}
              </label>
            ))}
          </div>
          <p className="zv-feld-hilfe">Nur die vier Töne der Abwesenheiten, damit man eine Abwesenheit nie mit einem Termin verwechselt.</p>
        </fieldset>

        <fieldset className="zv-field zv-typen-wahl" disabled={gutschriftFest}>
          <legend>Im Arbeitszeitkonto</legend>
          {[
            { wert: true, titel: "Soll gutschreiben", text: "Wie Urlaub und krank: der Tag zählt, als wäre gearbeitet worden." },
            { wert: false, titel: "Keine Gutschrift", text: "Wie „frei“: der Tag geht vom Stundenkonto ab." },
          ].map((o) => (
            <label key={String(o.wert)} className={`zv-typen-wahl-option${gutschrift === o.wert ? " aktiv" : ""}`}>
              <input type="radio" name="grund-gutschrift" checked={gutschrift === o.wert} onChange={() => setGutschrift(o.wert)} />
              <span>
                <strong>{o.titel}</strong>
                <span>{o.text}</span>
              </span>
            </label>
          ))}
          {gutschriftFest && (
            <p className="zv-feld-hilfe">Der Grund ist schon eingetragen. Die Einstellung bleibt, sonst änderten sich vergangene Monate im Arbeitszeitkonto.</p>
          )}
        </fieldset>

        <button className="zv-btn zv-btn-block" type="submit" disabled={wirdGespeichert || !bezeichnung.trim()}>
          <ISpeichern />
          {wirdGespeichert ? "Speichert…" : grund ? "Speichern" : "Grund anlegen"}
        </button>

        {grund && (
          <DialogFuss
            aktiv={grund.aktiv}
            onAktivSchalten={() => void ausfuehren(() => api.abwesenheitGrundAendern(grund.id, { aktiv: !grund.aktiv }), "Grund konnte nicht geändert werden.")}
            onLoeschen={() => void ausfuehren(() => api.abwesenheitGrundLoeschen(grund.id), "Grund konnte nicht gelöscht werden.")}
            hilfe="Ausgeblendet steht der Grund nicht mehr zur Wahl. Eingetragene Abwesenheiten behalten ihn. Löschen geht nur, solange er nirgends eingetragen ist."
          />
        )}
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Leistungsarten
// ---------------------------------------------------------------------------

/**
 * Leistungsarten des Traegers (migrations/0092). Eine Art, auf die schon
 * Stunden gebucht sind, behaelt ihre Bezeichnung -- sie steht auf den
 * Leistungsnachweisen fuer das Amt. Der Weg ist dann: ausblenden und neu
 * anlegen.
 */
export function LeistungsartenVerwaltung({ darf }: { darf: boolean }) {
  const { liste } = useLeistungsarten();
  const [fehler, setFehler] = useState<string | null>(null);
  const [dialog, setDialog] = useState<LeistungsartDto | "neu" | null>(null);

  async function schieben(id: string, richtung: -1 | 1) {
    const ids = getauscht(
      liste.map((l) => l.id),
      id,
      richtung
    );
    if (!ids) return;
    setFehler(null);
    try {
      await api.leistungsartenReihenfolge(ids);
      await leistungsartenNeuLaden();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Reihenfolge konnte nicht gespeichert werden.");
    }
  }

  return (
    <div>
      <Kopf
        titel="Leistungsarten"
        text="Was beim Buchen von Stunden unter „Leistung“ steht. Die Bezeichnung erscheint auf den Leistungsnachweisen, deshalb bleibt sie fest, sobald Stunden darauf gebucht sind."
        darf={darf}
        neuText="Neue Leistungsart"
        onNeu={() => setDialog("neu")}
      />
      <Fehler text={fehler} />
      <div className="zv-karten-liste zv-typen-liste" style={{ "--zv-liste-spalten": darf ? AKTIONEN_SPALTEN : "2fr 1.4fr 1fr" } as CSSProperties}>
        <div className="zv-liste-kopf">
          <span>Bezeichnung</span>
          <span>Gebucht</span>
          <span>Status</span>
          <span></span>
        </div>
        {liste.map((l, i) => (
          <div key={l.id} className={`zv-info-karte${l.aktiv ? "" : " zv-typen-aus"}`} data-testid="leistungsart">
            <span className="zv-liste-zelle-titel">
              {l.bezeichnung}
              {l.gesperrt && <Gesperrt warum={LEISTUNG_SPERRE[l.schluessel]} />}
            </span>
            <span className="zv-liste-zelle" data-label="Gebucht">
              {l.benutzt ? "Stunden gebucht" : "noch nicht"}
            </span>
            <span className="zv-liste-zelle" data-label="Status">
              <span className={`zv-pill ${l.aktiv ? "zv-pill-zugeordnet" : "zv-pill-neutral"}`}>{l.aktiv ? "Aktiv" : "Ausgeblendet"}</span>
            </span>
            <span className="zv-liste-zelle-aktionen">
              {darf && !l.gesperrt && (
                <button type="button" className="zv-link-btn" onClick={() => setDialog(l)}>
                  <IBearbeiten />
                  Bearbeiten
                </button>
              )}
              {darf && <Pfeile name={l.bezeichnung} i={i} anzahl={liste.length} onSchieben={(r) => void schieben(l.id, r)} />}
            </span>
          </div>
        ))}
      </div>
      <GesperrtErklaerung eintraege={liste.filter((l) => l.gesperrt).map((l) => ({ name: l.bezeichnung, warum: LEISTUNG_SPERRE[l.schluessel] }))} />
      {!darf && <p className="zv-feld-hilfe">Ändern darf, wer die Stunden-Einstellungen verwalten darf.</p>}
      {dialog && <LeistungsartDialog art={dialog === "neu" ? null : dialog} onClose={() => setDialog(null)} />}
    </div>
  );
}

function LeistungsartDialog({ art, onClose }: { art: LeistungsartDto | null; onClose: () => void }) {
  const [bezeichnung, setBezeichnung] = useState(art?.bezeichnung ?? "");
  const [fehler, setFehler] = useState<string | null>(null);
  const [wirdGespeichert, setWirdGespeichert] = useState(false);
  const nameFest = !!art?.benutzt;

  async function ausfuehren(f: () => Promise<unknown>, fallback: string) {
    setFehler(null);
    try {
      await f();
      await leistungsartenNeuLaden();
      onClose();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : fallback);
    }
  }

  async function speichern(e: FormEvent) {
    e.preventDefault();
    setWirdGespeichert(true);
    const eingabe = { bezeichnung: bezeichnung.trim() };
    await ausfuehren(() => (art ? api.leistungsartAendern(art.id, eingabe) : api.leistungsartAnlegen(eingabe)), "Leistungsart konnte nicht gespeichert werden.");
    setWirdGespeichert(false);
  }

  return (
    <Modal titel={art ? `Leistungsart „${art.bezeichnung}“` : "Neue Leistungsart"} onClose={onClose}>
      <form onSubmit={speichern}>
        <Fehler text={fehler} />
        <div className="zv-field">
          <label htmlFor="leistung-bezeichnung">Bezeichnung</label>
          <input
            id="leistung-bezeichnung"
            value={bezeichnung}
            onChange={(e) => setBezeichnung(e.target.value)}
            placeholder="z. B. Hausaufgabenhilfe"
            maxLength={60}
            required
            disabled={nameFest}
            autoFocus
          />
          {nameFest && <p className="zv-feld-hilfe">Auf diese Leistungsart sind schon Stunden gebucht. Die Bezeichnung bleibt, weil sie auf den Leistungsnachweisen steht.</p>}
        </div>
        {!nameFest && (
          <button className="zv-btn zv-btn-block" type="submit" disabled={wirdGespeichert || !bezeichnung.trim()}>
            <ISpeichern />
            {wirdGespeichert ? "Speichert…" : art ? "Speichern" : "Leistungsart anlegen"}
          </button>
        )}
        {art && (
          <DialogFuss
            aktiv={art.aktiv}
            onAktivSchalten={() => void ausfuehren(() => api.leistungsartAendern(art.id, { aktiv: !art.aktiv }), "Leistungsart konnte nicht geändert werden.")}
            onLoeschen={() => void ausfuehren(() => api.leistungsartLoeschen(art.id), "Leistungsart konnte nicht gelöscht werden.")}
            hilfe="Ausgeblendet steht die Art nicht mehr zur Wahl. Gebuchte Stunden und Termine behalten sie. Löschen geht nur, solange nichts darauf zeigt."
          />
        )}
      </form>
    </Modal>
  );
}

/** Die Sperrgruende einmal ausgeschrieben unter der Liste -- ein title allein erreicht auf dem Handy niemanden. */
function GesperrtErklaerung({ eintraege }: { eintraege: { name: string; warum?: string }[] }) {
  if (eintraege.length === 0) return null;
  return (
    <div className="zv-typen-sperren">
      <p className="zv-sub">
        <ISperre /> Gesperrt sind nur Einträge, an denen Logik hängt. Sie lassen sich nicht umbenennen, ausblenden oder löschen, nur verschieben.
      </p>
      <ul>
        {eintraege.map((e) => (
          <li key={e.name}>
            <strong>{e.name}:</strong> {e.warum ?? "an diesem Eintrag hängt Logik."}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Zimmer-Merkmale (migrations/0110)
// ---------------------------------------------------------------------------

/**
 * Merkmale, die man beim Zimmer ankreuzt und nach denen die Zimmerliste
 * filtert (Balkon, Bad im Zimmer …). Eine Traeger-Liste statt fester Werte:
 * welches Merkmal bei der Zuweisung zaehlt, weiss die Einrichtung, nicht wir.
 * Nichts ist gesperrt -- an keinem Merkmal haengt Logik. Ein benutztes
 * Merkmal laesst sich nur ausblenden, damit kein Zimmer es still verliert.
 */
export function ZimmerMerkmaleVerwaltung({ darf }: { darf: boolean }) {
  const [liste, setListe] = useState<ZimmerMerkmalDto[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [dialog, setDialog] = useState<ZimmerMerkmalDto | "neu" | null>(null);

  useEffect(() => {
    api.zimmerMerkmale().then(setListe).catch((err) => setFehler(err instanceof Error ? err.message : "Merkmale konnten nicht geladen werden."));
  }, []);

  async function schieben(id: string, richtung: -1 | 1) {
    const ids = getauscht(
      liste.map((m) => m.id),
      id,
      richtung
    );
    if (!ids) return;
    setFehler(null);
    try {
      setListe(await api.zimmerMerkmaleReihenfolge(ids));
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Reihenfolge konnte nicht gespeichert werden.");
    }
  }

  return (
    <div>
      <Kopf
        titel="Zimmer-Merkmale"
        text="Was man beim Anlegen eines Zimmers ankreuzen kann, etwa Balkon oder eigenes Bad. Die Zimmerliste lässt sich danach filtern."
        darf={darf}
        neuText="Neues Merkmal"
        onNeu={() => setDialog("neu")}
      />
      <Fehler text={fehler} />
      <div className="zv-karten-liste zv-typen-liste" style={{ "--zv-liste-spalten": darf ? AKTIONEN_SPALTEN : "2fr 1.4fr 1fr" } as CSSProperties}>
        <div className="zv-liste-kopf">
          <span>Bezeichnung</span>
          <span>Zimmer</span>
          <span>Status</span>
          <span></span>
        </div>
        {liste.map((m, i) => (
          <div key={m.id} className={`zv-info-karte${m.aktiv ? "" : " zv-typen-aus"}`} data-testid="zimmer-merkmal">
            <span className="zv-liste-zelle-titel">{m.bezeichnung}</span>
            <span className="zv-liste-zelle" data-label="Zimmer">
              {m.zimmerAnzahl === 0 ? "keins" : m.zimmerAnzahl === 1 ? "1 Zimmer" : `${m.zimmerAnzahl} Zimmer`}
            </span>
            <span className="zv-liste-zelle" data-label="Status">
              <span className={`zv-pill ${m.aktiv ? "zv-pill-zugeordnet" : "zv-pill-neutral"}`}>{m.aktiv ? "Aktiv" : "Ausgeblendet"}</span>
            </span>
            <span className="zv-liste-zelle-aktionen">
              {darf && (
                <button type="button" className="zv-link-btn" onClick={() => setDialog(m)}>
                  <IBearbeiten />
                  Bearbeiten
                </button>
              )}
              {darf && <Pfeile name={m.bezeichnung} i={i} anzahl={liste.length} onSchieben={(r) => void schieben(m.id, r)} />}
            </span>
          </div>
        ))}
      </div>
      {!darf && <p className="zv-feld-hilfe">Ändern darf, wer Zimmer bearbeiten darf.</p>}
      {dialog && (
        <MerkmalDialog
          merkmal={dialog === "neu" ? null : dialog}
          onClose={() => setDialog(null)}
          onGespeichert={(neu) => {
            setListe(neu);
            setDialog(null);
          }}
        />
      )}
    </div>
  );
}

function MerkmalDialog({ merkmal, onClose, onGespeichert }: { merkmal: ZimmerMerkmalDto | null; onClose: () => void; onGespeichert: (liste: ZimmerMerkmalDto[]) => void }) {
  const [bezeichnung, setBezeichnung] = useState(merkmal?.bezeichnung ?? "");
  const [fehler, setFehler] = useState<string | null>(null);
  const [wirdGespeichert, setWirdGespeichert] = useState(false);

  async function ausfuehren(f: () => Promise<ZimmerMerkmalDto[]>, fallback: string) {
    setFehler(null);
    try {
      onGespeichert(await f());
    } catch (err) {
      setFehler(err instanceof Error ? err.message : fallback);
    }
  }

  async function speichern(e: FormEvent) {
    e.preventDefault();
    setWirdGespeichert(true);
    const b = bezeichnung.trim();
    await ausfuehren(() => (merkmal ? api.zimmerMerkmalAendern(merkmal.id, { bezeichnung: b }) : api.zimmerMerkmalAnlegen(b)), "Merkmal konnte nicht gespeichert werden.");
    setWirdGespeichert(false);
  }

  return (
    <Modal titel={merkmal ? `Merkmal „${merkmal.bezeichnung}“` : "Neues Merkmal"} onClose={onClose}>
      <form onSubmit={speichern}>
        <Fehler text={fehler} />
        <div className="zv-field">
          <label htmlFor="merkmal-bezeichnung">Bezeichnung</label>
          <input id="merkmal-bezeichnung" value={bezeichnung} onChange={(e) => setBezeichnung(e.target.value)} placeholder="z. B. Balkon" maxLength={40} required autoFocus />
        </div>
        <button className="zv-btn zv-btn-block" type="submit" disabled={wirdGespeichert || !bezeichnung.trim()}>
          <ISpeichern />
          {wirdGespeichert ? "Speichert…" : merkmal ? "Speichern" : "Merkmal anlegen"}
        </button>
        {merkmal && (
          <DialogFuss
            aktiv={merkmal.aktiv}
            onAktivSchalten={() => void ausfuehren(() => api.zimmerMerkmalAendern(merkmal.id, { aktiv: !merkmal.aktiv }), "Merkmal konnte nicht geändert werden.")}
            onLoeschen={() => void ausfuehren(() => api.zimmerMerkmalLoeschen(merkmal.id), "Merkmal konnte nicht gelöscht werden.")}
            hilfe="Ausgeblendet steht das Merkmal beim Anlegen nicht mehr zur Wahl; Zimmer, die es haben, behalten es. Löschen geht nur, solange kein Zimmer es hat."
          />
        )}
      </form>
    </Modal>
  );
}
