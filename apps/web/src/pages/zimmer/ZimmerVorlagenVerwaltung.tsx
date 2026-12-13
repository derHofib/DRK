import { CSSProperties, FormEvent, useEffect, useState } from "react";
import type { StandortBarrierefreiheit, ZimmerInventarZustand, ZimmerMerkmalDto, ZimmerVorlageDto, ZimmerVorlageEingabe } from "@zimmerakte/shared";
import { STANDORT_BARRIEREFREIHEIT_LABEL, ZIMMER_ART_LABEL, ZIMMER_INVENTAR_ZUSTAND_LABEL } from "@zimmerakte/shared";
import { api } from "../../api/client";
import { Modal } from "../../components/Modal";
import { IAbbrechen, IBearbeiten, IBestaetigen, IFehler, ILoeschen, INeu, ISpeichern } from "../../components/icons";

type VorlageArt = ZimmerVorlageEingabe["art"];
type InventarZeile = { schluessel: number; bezeichnung: string; anzahl: string; zustand: ZimmerInventarZustand };
let naechsterSchluessel = 1;

function zusammenfassung(v: ZimmerVorlageDto, merkmale: ZimmerMerkmalDto[]): string {
  return [
    `${v.kapazitaet} ${v.kapazitaet === 1 ? "Platz" : "Plätze"}`,
    v.flaecheQm != null ? `${v.flaecheQm.toLocaleString("de-DE")} m²` : null,
    v.merkmalIds.length ? v.merkmalIds.map((id) => merkmale.find((m) => m.id === id)?.bezeichnung).filter(Boolean).join(", ") : null,
    v.inventar.length ? `${v.inventar.length} ${v.inventar.length === 1 ? "Gegenstand" : "Gegenstände"}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * Zimmer-Vorlagen unter Typen & Listen (Konzept „Neues Zimmer“, Stufe 3,
 * migrations/0112). Startet leer (Konzept, offene Frage 7): welche
 * Zimmertypen es gibt, weiss nur die Einrichtung. Eine Vorlage fuellt den
 * Dialog nur vor; Loeschen aendert deshalb kein bestehendes Zimmer.
 */
export function ZimmerVorlagenVerwaltung({ darf }: { darf: boolean }) {
  const [liste, setListe] = useState<ZimmerVorlageDto[]>([]);
  const [merkmale, setMerkmale] = useState<ZimmerMerkmalDto[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [dialog, setDialog] = useState<ZimmerVorlageDto | "neu" | null>(null);

  useEffect(() => {
    api.zimmerVorlagen().then(setListe).catch((err) => setFehler(err instanceof Error ? err.message : "Vorlagen konnten nicht geladen werden."));
    api.zimmerMerkmale().then(setMerkmale).catch(() => {});
  }, []);

  async function loeschen(v: ZimmerVorlageDto) {
    setFehler(null);
    try {
      setListe(await api.zimmerVorlageLoeschen(v.id));
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Vorlage konnte nicht gelöscht werden.");
    }
  }

  return (
    <div>
      <div className="zv-typen-kopf">
        <div>
          <h3 className="zv-typen-titel">Zimmer-Vorlagen</h3>
          <p className="zv-sub zv-typen-text">
            Füllen „Neues Zimmer“ vor: Art, Plätze, Fläche, Merkmale und Inventar. Alles bleibt beim Anlegen änderbar; ein Zimmer ändert sich nicht, wenn die Vorlage sich später ändert.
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
        <div className="zv-hinweis zv-hinweis-fehler">
          <IFehler />
          {fehler}
        </div>
      )}
      {liste.length === 0 ? (
        <p className="zv-rand-leer" data-testid="zimmer-vorlagen-leer">
          Noch keine Vorlagen. {darf ? "Legen Sie eine an, wenn viele Zimmer gleich ausgestattet sind." : ""}
        </p>
      ) : (
        <div className="zv-karten-liste zv-typen-liste" style={{ "--zv-liste-spalten": darf ? "1.4fr 2.6fr 11.5rem" : "1.4fr 2.6fr" } as CSSProperties}>
          <div className="zv-liste-kopf">
            <span>Name</span>
            <span>Inhalt</span>
            {darf && <span></span>}
          </div>
          {liste.map((v) => (
            <div key={v.id} className="zv-info-karte" data-testid="zimmer-vorlage">
              <span className="zv-liste-zelle-titel">
                {v.name} <span className="zv-optional">({ZIMMER_ART_LABEL[v.art]})</span>
              </span>
              <span className="zv-liste-zelle" data-label="Inhalt">
                {zusammenfassung(v, merkmale)}
              </span>
              {darf && (
                <span className="zv-liste-zelle-aktionen">
                  <button type="button" className="zv-link-btn" onClick={() => setDialog(v)}>
                    <IBearbeiten />
                    Bearbeiten
                  </button>
                  <button type="button" className="zv-link-btn zv-link-btn-gefahr" onClick={() => void loeschen(v)}>
                    <ILoeschen />
                    Löschen
                  </button>
                </span>
              )}
            </div>
          ))}
        </div>
      )}
      {!darf && <p className="zv-feld-hilfe">Ändern darf, wer Zimmer bearbeiten darf.</p>}
      {dialog && (
        <VorlageDialog
          vorlage={dialog === "neu" ? null : dialog}
          merkmale={merkmale}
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

function VorlageDialog({
  vorlage,
  merkmale,
  onClose,
  onGespeichert,
}: {
  vorlage: ZimmerVorlageDto | null;
  merkmale: ZimmerMerkmalDto[];
  onClose: () => void;
  onGespeichert: (liste: ZimmerVorlageDto[]) => void;
}) {
  const [name, setName] = useState(vorlage?.name ?? "");
  const [art, setArt] = useState<VorlageArt>(vorlage?.art ?? "zimmer");
  const [kapazitaet, setKapazitaet] = useState(String(vorlage?.kapazitaet ?? 1));
  const [flaeche, setFlaeche] = useState(vorlage?.flaecheQm != null ? String(vorlage.flaecheQm).replace(".", ",") : "");
  const [barrierefreiheit, setBarrierefreiheit] = useState<StandortBarrierefreiheit | "">(vorlage?.barrierefreiheit ?? "");
  const [schluessel, setSchluessel] = useState(vorlage?.schluesselAnzahl != null ? String(vorlage.schluesselAnzahl) : "");
  const [merkmalIds, setMerkmalIds] = useState<string[]>(vorlage?.merkmalIds ?? []);
  const [inventar, setInventar] = useState<InventarZeile[]>(
    (vorlage?.inventar ?? []).map((i) => ({ schluessel: naechsterSchluessel++, bezeichnung: i.bezeichnung, anzahl: String(i.anzahl), zustand: i.zustand })),
  );
  const [fehler, setFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);

  async function speichern(e: FormEvent) {
    e.preventDefault();
    setFehler(null);
    const flaecheQm = flaeche.trim() ? Number(flaeche.trim().replace(/\./g, "").replace(",", ".")) : null;
    if (flaecheQm !== null && (Number.isNaN(flaecheQm) || flaecheQm <= 0)) {
      setFehler("Bitte die Fläche als Zahl angeben, z. B. 16,5.");
      return;
    }
    const eingabe: ZimmerVorlageEingabe = {
      name: name.trim(),
      art,
      kapazitaet: Number(kapazitaet) || 1,
      flaecheQm,
      barrierefreiheit: barrierefreiheit || null,
      schluesselAnzahl: schluessel.trim() ? Number(schluessel) : null,
      merkmalIds,
      inventar: inventar
        .filter((z) => z.bezeichnung.trim())
        .map((z) => ({ bezeichnung: z.bezeichnung.trim(), anzahl: Number(z.anzahl) || 1, zustand: z.zustand })),
    };
    setSpeichert(true);
    try {
      onGespeichert(vorlage ? await api.zimmerVorlageAendern(vorlage.id, eingabe) : await api.zimmerVorlageAnlegen(eingabe));
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Vorlage konnte nicht gespeichert werden.");
      setSpeichert(false);
    }
  }

  // Ausgeblendete Merkmale nur zeigen, wenn die Vorlage sie schon hat -- sonst wuerde man sie neu waehlen koennen.
  const sichtbar = merkmale.filter((m) => m.aktiv || merkmalIds.includes(m.id));

  return (
    <Modal titel={vorlage ? `Vorlage „${vorlage.name}“` : "Neue Zimmer-Vorlage"} onClose={onClose}>
      <form className="zv-klient-neu zv-zimmer-formular" onSubmit={speichern}>
        <div className="zv-field">
          <label htmlFor="zv-vorlage-name">Name</label>
          <input id="zv-vorlage-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Standardzimmer" maxLength={60} required autoFocus />
        </div>
        <div className="zv-field">
          <span className="zv-field-label" id="zv-vorlage-art">Art</span>
          <div className="zv-segmented" role="group" aria-labelledby="zv-vorlage-art">
            {(["zimmer", "appartement"] as const).map((a) => (
              <button key={a} type="button" className={art === a ? "active" : undefined} aria-pressed={art === a} onClick={() => setArt(a)}>
                {ZIMMER_ART_LABEL[a]}
              </button>
            ))}
          </div>
        </div>
        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="zv-vorlage-plaetze">Plätze</label>
            <input id="zv-vorlage-plaetze" type="number" min={1} max={12} value={kapazitaet} onChange={(e) => setKapazitaet(e.target.value)} />
          </div>
          <div className="zv-field">
            <label htmlFor="zv-vorlage-flaeche">Fläche in m²</label>
            <input id="zv-vorlage-flaeche" inputMode="decimal" value={flaeche} onChange={(e) => setFlaeche(e.target.value)} placeholder="z. B. 16" />
          </div>
        </div>
        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="zv-vorlage-bf">Barrierefrei</label>
            <select id="zv-vorlage-bf" value={barrierefreiheit} onChange={(e) => setBarrierefreiheit(e.target.value as StandortBarrierefreiheit | "")}>
              <option value="">Keine Angabe</option>
              {(Object.keys(STANDORT_BARRIEREFREIHEIT_LABEL) as StandortBarrierefreiheit[]).map((b) => (
                <option key={b} value={b}>
                  {STANDORT_BARRIEREFREIHEIT_LABEL[b]}
                </option>
              ))}
            </select>
          </div>
          <div className="zv-field">
            <label htmlFor="zv-vorlage-schluessel">Schlüssel</label>
            <input id="zv-vorlage-schluessel" type="number" min={0} max={99} value={schluessel} onChange={(e) => setSchluessel(e.target.value)} placeholder="Anzahl" />
          </div>
        </div>
        {sichtbar.length > 0 && (
          <div className="zv-field">
            <span className="zv-field-label" id="zv-vorlage-merkmale">Merkmale</span>
            <div className="zv-regel-chips" role="group" aria-labelledby="zv-vorlage-merkmale">
              {sichtbar.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className="zv-regel-chip"
                  aria-pressed={merkmalIds.includes(m.id)}
                  onClick={() => setMerkmalIds((alt) => (alt.includes(m.id) ? alt.filter((x) => x !== m.id) : [...alt, m.id]))}
                >
                  {merkmalIds.includes(m.id) && <IBestaetigen />}
                  {m.bezeichnung}
                </button>
              ))}
            </div>
          </div>
        )}
        <span className="zv-field-label">Inventar</span>
        {inventar.length > 0 && (
          <ul className="zv-field zv-zimmer-inventar-zeilen" aria-label="Inventar der Vorlage">
            {inventar.map((z, i) => (
              <li key={z.schluessel} className="zv-zimmer-inventar-zeile">
                <input aria-label={`Gegenstand ${i + 1}`} value={z.bezeichnung} maxLength={80} placeholder="z. B. Bett" onChange={(e) => setInventar(inventar.map((x) => (x.schluessel === z.schluessel ? { ...x, bezeichnung: e.target.value } : x)))} />
                <input aria-label={`Anzahl Gegenstand ${i + 1}`} type="number" min={1} max={999} value={z.anzahl} onChange={(e) => setInventar(inventar.map((x) => (x.schluessel === z.schluessel ? { ...x, anzahl: e.target.value } : x)))} />
                <select aria-label={`Zustand Gegenstand ${i + 1}`} value={z.zustand} onChange={(e) => setInventar(inventar.map((x) => (x.schluessel === z.schluessel ? { ...x, zustand: e.target.value as ZimmerInventarZustand } : x)))}>
                  {(Object.keys(ZIMMER_INVENTAR_ZUSTAND_LABEL) as ZimmerInventarZustand[]).map((zu) => (
                    <option key={zu} value={zu}>
                      {ZIMMER_INVENTAR_ZUSTAND_LABEL[zu]}
                    </option>
                  ))}
                </select>
                <button type="button" className="zv-icon-btn" aria-label={`Gegenstand ${i + 1} entfernen`} onClick={() => setInventar(inventar.filter((x) => x.schluessel !== z.schluessel))}>
                  <IAbbrechen />
                </button>
              </li>
            ))}
          </ul>
        )}
        <button type="button" className="zv-link-btn zv-zimmer-formular-plus" onClick={() => setInventar([...inventar, { schluessel: naechsterSchluessel++, bezeichnung: "", anzahl: "1", zustand: "neu" }])}>
          <INeu />
          Gegenstand hinzufügen
        </button>
        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler" role="alert">
            <IFehler />
            {fehler}
          </div>
        )}
        <div className="zv-aufgabe-formular-fuss">
          <button type="button" className="zv-btn zv-btn-sekundaer" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="zv-btn" disabled={speichert || !name.trim()}>
            <ISpeichern />
            {speichert ? "Speichert…" : vorlage ? "Speichern" : "Vorlage anlegen"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
