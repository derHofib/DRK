import { useEffect, useMemo, useRef, useState } from "react";
import type {
  AufgabeAusloeser,
  AufgabeAusloeserArt,
  AufgabeNachfassenAn,
  AufgabePrioritaet,
  AufgabeRegelDto,
  AufgabeRegelEingabe,
  AufgabeRegelEmpfaenger,
  AufgabeRegelProbeDto,
  AufgabeRegelVorlageDto,
  BenutzerListEintragDto,
  FormularVerwaltungDto,
  StandortDto,
} from "@zimmerakte/shared";
import {
  AUFGABE_ABSTAND_EINHEIT_LABEL,
  AUFGABE_AUSLOESER,
  AUFGABE_AUSLOESER_ART_LABEL,
  AUFGABE_PLATZHALTER,
  AUFGABE_PRIORITAET_LABEL,
  AUFGABE_REGEL_EMPFAENGER_LABEL,
  aufgabeRegelAbstandText,
  aufgabeRegelEmpfaengerText,
  aufgabeRegelFaelligText,
  fuellePlatzhalter,
} from "@zimmerakte/shared";
import { api } from "../api/client";
import { formatDatum } from "../format";
import { Leerzustand } from "../components/Leerzustand";
import { SchritteEditor } from "../components/SchritteEditor";
import { IBestaetigen, IBearbeiten, IFehler, IGruppe, ILoeschen, INeu, IPerson, IRegel, ISichtbar, ISpeichern, IZurueck } from "../components/icons";

const LEERE_REGEL: AufgabeRegelEingabe = {
  name: "",
  ausloeser: "auszug_geplant",
  abstandWert: 1,
  abstandEinheit: "monate",
  richtung: "vor",
  alleStandorte: true,
  standortIds: [],
  titel: "",
  beschreibung: null,
  prioritaet: "normal",
  schritte: [],
  empfaenger: ["bezugsbetreuung"],
  empfaengerBenutzerId: null,
  jePerson: false,
  faelligBezug: "anlage",
  faelligTage: 7,
  nachholen: true,
  formularId: null,
  zeitplanAb: null,
  nachfassenTage: null,
  nachfassenAn: null,
};

const ROLLEN: AufgabeRegelEmpfaenger[] = ["bezugsbetreuung", "beteiligt", "einrichtungsleitung", "bereichsleitung", "team", "person"];

const ARTEN: AufgabeAusloeserArt[] = ["frist", "ereignis", "ueberwachung", "zeitplan"];

/** Erster Tag des nächsten Monats -- Startwert für Zeitpläne (Vorlage Rauchmelder). */
function ersterNaechsterMonat(): string {
  const d = new Date();
  const n = new Date(d.getFullYear(), d.getMonth() + 1, 1);
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-01`;
}

/**
 * Was zu einem Auslöser nicht passt, fällt beim Wechsel weg -- dieselbe
 * Regel wie normalisiere() im Server, damit Editor und Gespeichertes nie
 * auseinanderlaufen. Nur Frist kennt "vor", Nachholen und den Stichtag als
 * Fälligkeit; Überwachung und Zeitplan brauchen einen Abstand ab 1.
 */
export function passeAnAusloeser(r: AufgabeRegelEingabe): AufgabeRegelEingabe {
  const info = AUFGABE_AUSLOESER[r.ausloeser];
  const n = { ...r };
  if (info.art !== "frist") {
    n.richtung = "nach";
    n.nachholen = false;
    n.faelligBezug = "anlage";
    n.faelligTage = Math.abs(n.faelligTage);
  }
  if ((info.art === "ueberwachung" || info.art === "zeitplan") && n.abstandWert < 1) n.abstandWert = 1;
  n.zeitplanAb = info.art === "zeitplan" ? (n.zeitplanAb ?? ersterNaechsterMonat()) : null;
  if (!info.formular) n.formularId = null;
  let empf = n.empfaenger.filter((x) => (x !== "beteiligt" || info.beteiligt) && (x !== "bezugsbetreuung" || info.klient));
  if (empf.length === 0) empf = [info.klient ? "bezugsbetreuung" : "einrichtungsleitung"];
  n.empfaenger = empf;
  return n;
}

function grossAnfang(t: string): string {
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Platzhalter im Satz und im Beispiel als lesbare Wörter, wenn es keinen Fall gibt. */
const PLATZHALTER_LABEL = Object.fromEntries(AUFGABE_PLATZHALTER.map((p) => [p.schluessel, p.label]));

/**
 * Die Regel als ein ganzer Satz -- dieselben Bausteine wie die Liste, damit
 * Editor und Übersicht nie verschieden formulieren.
 */
export function regelSatz(r: AufgabeRegelEingabe, personName: string | null): string {
  const art = AUFGABE_AUSLOESER[r.ausloeser].art;
  // Ereignis und Überwachung beginnen mit einem Nebensatz ("Sobald …
  // angelegt wurde, bekommt …") -- der braucht das Komma.
  const komma = art === "ereignis" || art === "ueberwachung" ? "," : "";
  const wann = grossAnfang(aufgabeRegelAbstandText(r)) + komma;
  const titel = fuellePlatzhalter(r.titel || "…", PLATZHALTER_LABEL);
  const faellig = `Sie ist ${aufgabeRegelFaelligText(r)} fällig.`;
  const nachfassen =
    r.nachfassenTage && r.nachfassenAn
      ? ` Ist sie ${r.nachfassenTage} ${r.nachfassenTage === 1 ? "Tag" : "Tage"} überfällig, kommt die ${AUFGABE_REGEL_EMPFAENGER_LABEL[r.nachfassenAn]} dazu.`
      : "";
  const ende = art === "ueberwachung" ? " Ist die Ursache behoben, erledigt sie sich von selbst." : "";
  if (r.empfaenger.includes("team")) return `${wann} entsteht die Aufgabe „${titel}“ für das Team der Einrichtung. ${faellig}${nachfassen}${ende}`;
  const wer = aufgabeRegelEmpfaengerText(r.empfaenger, personName, r.ausloeser);
  const mehrere = r.empfaenger.length > 1;
  const wie = mehrere ? (r.jePerson ? " je eine eigene Aufgabe" : " gemeinsam die Aufgabe") : " die Aufgabe";
  return `${wann} ${mehrere ? "bekommen" : "bekommt"} ${wer}${wie} „${titel}“. ${faellig}${nachfassen}${ende}`;
}

/**
 * Organisatorisch → Aufgabenregeln (Konzept 05.12.2026, Migration 0097).
 * Liste mit Schalter je Regel und Editor mit den fünf Fragen. Was eine
 * Regel anlegt, entscheidet allein der Lauf in der Datenbank; die Seite
 * zeigt es im Probelauf nur vorher an.
 */
export function AufgabenRegeln() {
  const [regeln, setRegeln] = useState<AufgabeRegelDto[] | null>(null);
  const [vorlagen, setVorlagen] = useState<AufgabeRegelVorlageDto[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ regel: AufgabeRegelDto | null; eingabe: AufgabeRegelEingabe; vorlage: string | null } | null>(null);

  const laden = () =>
    api
      .aufgabenRegeln()
      .then(setRegeln)
      .catch((err) => setFehler(err instanceof Error ? err.message : "Regeln konnten nicht geladen werden."));

  useEffect(() => {
    void laden();
    api.aufgabenRegelVorlagen().then(setVorlagen).catch(() => setVorlagen([]));
  }, []);

  async function schalten(r: AufgabeRegelDto) {
    setFehler(null);
    try {
      const neu = await api.aufgabenRegelAktiv(r.id, !r.aktiv);
      setRegeln((alt) => alt?.map((x) => (x.id === r.id ? neu : x)) ?? null);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Die Regel ließ sich nicht umschalten.");
    }
  }

  async function loeschen(r: AufgabeRegelDto) {
    setFehler(null);
    try {
      await api.aufgabenRegelLoeschen(r.id);
      setRegeln((alt) => alt?.filter((x) => x.id !== r.id) ?? null);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Die Regel ließ sich nicht löschen.");
    }
  }

  if (editor) {
    return (
      <RegelEditor
        regel={editor.regel}
        start={editor.eingabe}
        vorlage={editor.vorlage}
        onZurueck={() => {
          setEditor(null);
          void laden();
        }}
      />
    );
  }

  const genutzteVorlagen = new Set((regeln ?? []).map((r) => r.vorlage).filter(Boolean));

  return (
    <div className="zv-regeln">
      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler" role="alert">
          <IFehler />
          {fehler}
        </div>
      )}
      <div className="zv-abschnittskopf">
        <h3>Regeln</h3>
        <button type="button" className="zv-btn" onClick={() => setEditor({ regel: null, eingabe: LEERE_REGEL, vorlage: null })}>
          <INeu />
          Neue Regel
        </button>
      </div>
      {regeln === null ? (
        <p className="zv-sub">Lädt…</p>
      ) : regeln.length === 0 ? (
        <Leerzustand icon={IRegel}>Noch keine Regel. Unten stehen Vorlagen zum Übernehmen; sie starten ausgeschaltet.</Leerzustand>
      ) : (
        <ul className="zv-regel-liste">
          {regeln.map((r) => (
            <li key={r.id} className="zv-regel-karte" data-aktiv={r.aktiv}>
              <label className="zv-schalter" title={r.aktiv ? "Regel ausschalten" : "Regel einschalten"}>
                <input type="checkbox" role="switch" checked={r.aktiv} onChange={() => void schalten(r)} aria-label={`${r.name} ${r.aktiv ? "ausschalten" : "einschalten"}`} />
                <span aria-hidden="true" />
              </label>
              <div className="zv-regel-karte-text">
                <strong>{r.name}</strong>
                <span className="zv-sub-inline">{regelSatz(r, r.empfaengerBenutzerName)}</span>
                <span className="zv-regel-karte-meta">
                  {r.alleStandorte ? "Alle Einrichtungen" : r.standortNamen.join(", ")}
                  {" · "}
                  {r.offeneAufgaben} offen · {r.erledigteAufgaben} erledigt
                  {!r.aktiv && " · ausgeschaltet"}
                </span>
              </div>
              <div className="zv-regel-karte-aktionen">
                <button type="button" className="zv-link-btn" onClick={() => setEditor({ regel: r, eingabe: r, vorlage: r.vorlage })}>
                  <IBearbeiten />
                  Bearbeiten
                </button>
                {r.faelle === 0 && (
                  <button type="button" className="zv-link-btn" onClick={() => void loeschen(r)}>
                    <ILoeschen />
                    Löschen
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {vorlagen.length > 0 && (
        <>
          <div className="zv-abschnittskopf">
            <h3>Vorlagen</h3>
          </div>
          <p className="zv-sub">Eine Vorlage öffnet den Editor schon ausgefüllt. Gespeichert ist sie ausgeschaltet, bis Sie sie einschalten.</p>
          <ul className="zv-regel-vorlagen">
            {vorlagen.map((v) => (
              <li key={v.schluessel}>
                <button type="button" className="zv-regel-vorlage" onClick={() => setEditor({ regel: null, eingabe: passeAnAusloeser({ ...v.eingabe, zeitplanAb: null }), vorlage: v.schluessel })}>
                  <strong>{v.name}</strong>
                  <span>{v.kurz}</span>
                  {genutzteVorlagen.has(v.schluessel) && <span className="zv-pill zv-pill-vergeben">schon übernommen</span>}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

const LEER_PROBE: Record<AufgabeAusloeserArt, string> = {
  frist: "Im Moment auf niemanden. Die Regel greift, sobald ein passendes Datum eingetragen ist.",
  ereignis: "In der letzten Woche ist das nicht passiert. Die Regel greift beim nächsten Mal.",
  ueberwachung: "Im Moment fehlt nichts. Die Regel greift, sobald etwas liegen bleibt.",
  zeitplan: "Für die gewählten Einrichtungen steht kein Termin an.",
};

const TREFFER_DATUM: Record<AufgabeAusloeserArt, string> = { frist: "Datum", ereignis: "am", ueberwachung: "seit", zeitplan: "Termin" };

function trefferName(f: AufgabeRegelProbeDto["faelle"][number]): string {
  return f.klientName ?? f.personName ?? (f.zimmerNummer ? `Zimmer ${f.zimmerNummer}` : null) ?? f.standortName ?? "Ohne Bezug";
}

function RegelEditor({
  regel,
  start,
  vorlage,
  onZurueck,
}: {
  regel: AufgabeRegelDto | null;
  start: AufgabeRegelEingabe;
  vorlage: string | null;
  onZurueck: () => void;
}) {
  const [e, setE] = useState<AufgabeRegelEingabe>(() => ({
    ...LEERE_REGEL,
    ...Object.fromEntries(Object.keys(LEERE_REGEL).map((k) => [k, start[k as keyof AufgabeRegelEingabe]])),
  }));
  const [gespeichert, setGespeichert] = useState<AufgabeRegelDto | null>(regel);
  const [standorte, setStandorte] = useState<StandortDto[]>([]);
  const [personen, setPersonen] = useState<BenutzerListEintragDto[]>([]);
  const [formulare, setFormulare] = useState<FormularVerwaltungDto[]>([]);
  const [probe, setProbe] = useState<AufgabeRegelProbeDto | null>(null);
  const [probeFehler, setProbeFehler] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [wirdGespeichert, setWirdGespeichert] = useState(false);
  const [probeNonce, setProbeNonce] = useState(0);
  const letztesFeld = useRef<"titel" | "beschreibung">("titel");
  const titelRef = useRef<HTMLInputElement>(null);
  const beschreibungRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    api.standorteListe().then((l) => setStandorte(l.filter((s) => s.aktiv !== false))).catch(() => setStandorte([]));
    api.benutzerListe().then((l) => setPersonen([...l].sort((a, b) => a.name.localeCompare(b.name, "de")))).catch(() => setPersonen([]));
    // Ohne Recht auf die Formularverwaltung bleibt nur "Alle Formulare".
    api.formulare().then((l) => setFormulare(l.filter((f) => f.status !== "in_entwicklung"))).catch(() => setFormulare([]));
  }, []);

  const setze = <K extends keyof AufgabeRegelEingabe>(k: K, v: AufgabeRegelEingabe[K]) => setE((alt) => ({ ...alt, [k]: v }));

  // Probelauf nach jeder Änderung, kurz verzögert: so steht "Trifft gerade
  // zu auf" immer neben dem, was man gerade einstellt.
  const probeEingabe = JSON.stringify({ ...e, titel: "x", name: "x", beschreibung: null, schritte: [] });
  useEffect(() => {
    const unvollstaendig = (e.empfaenger.includes("person") && !e.empfaengerBenutzerId) || (!e.alleStandorte && e.standortIds.length === 0);
    if (unvollstaendig) return;
    const t = setTimeout(() => {
      setProbeFehler(null);
      api
        .aufgabenRegelProbelauf({ ...e, name: e.name || "Probe", titel: e.titel || "Probe" }, gespeichert?.id ?? null)
        .then(setProbe)
        .catch((err) => setProbeFehler(err instanceof Error ? err.message : "Probelauf fehlgeschlagen."));
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- probeEingabe fasst die relevanten Felder zusammen
  }, [probeEingabe, gespeichert?.id, probeNonce]);

  const personName = personen.find((p) => p.id === e.empfaengerBenutzerId)?.name ?? null;
  const beispielFall = probe?.faelle[0] ?? null;
  const beispielWerte = beispielFall
    ? { klient: beispielFall.klientName, datum: beispielFall.stichtag, einrichtung: beispielFall.standortName, person: beispielFall.personName }
    : PLATZHALTER_LABEL;

  function platzhalterEinfuegen(schluessel: string) {
    const token = `{${schluessel}}`;
    const feld = letztesFeld.current === "beschreibung" ? beschreibungRef.current : titelRef.current;
    const alt = letztesFeld.current === "beschreibung" ? (e.beschreibung ?? "") : e.titel;
    const pos = feld?.selectionStart ?? alt.length;
    const neu = alt.slice(0, pos) + token + alt.slice(feld?.selectionEnd ?? pos);
    if (letztesFeld.current === "beschreibung") setze("beschreibung", neu);
    else setze("titel", neu);
    requestAnimationFrame(() => {
      feld?.focus();
      feld?.setSelectionRange(pos + token.length, pos + token.length);
    });
  }

  function rolleUmschalten(rolle: AufgabeRegelEmpfaenger) {
    setE((alt) => {
      // "Team" heißt: niemand fest -- schließt Personen aus (Server prüft dasselbe).
      if (rolle === "team") return { ...alt, empfaenger: alt.empfaenger.includes("team") ? ["bezugsbetreuung"] : ["team"], empfaengerBenutzerId: null };
      const ohneTeam = alt.empfaenger.filter((r) => r !== "team");
      const neu = ohneTeam.includes(rolle) ? ohneTeam.filter((r) => r !== rolle) : [...ohneTeam, rolle];
      return { ...alt, empfaenger: neu.length > 0 ? neu : [rolle], empfaengerBenutzerId: neu.includes("person") ? alt.empfaengerBenutzerId : null };
    });
  }

  function standortUmschalten(id: string) {
    setE((alt) => {
      const ids = alt.standortIds.includes(id) ? alt.standortIds.filter((x) => x !== id) : [...alt.standortIds, id];
      return { ...alt, alleStandorte: ids.length === 0, standortIds: ids };
    });
  }

  async function speichern() {
    setFehler(null);
    setWirdGespeichert(true);
    const eingabe = { ...e, schritte: e.schritte.map((s) => s.trim()).filter(Boolean) };
    try {
      const neu = gespeichert
        ? await api.aufgabenRegelAendern(gespeichert.id, eingabe)
        : await api.aufgabenRegelAnlegen({ ...eingabe, vorlage });
      setGespeichert(neu);
      setE({ ...eingabe });
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Die Regel ließ sich nicht speichern.");
    } finally {
      setWirdGespeichert(false);
    }
  }

  async function schalten() {
    if (!gespeichert) return;
    setFehler(null);
    try {
      setGespeichert(await api.aufgabenRegelAktiv(gespeichert.id, !gespeichert.aktiv));
      setProbeNonce((n) => n + 1);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Die Regel ließ sich nicht umschalten.");
    }
  }

  const faelligArt = e.faelligBezug === "anlage" ? "anlage" : e.faelligTage >= 0 ? "vor" : "nach";
  const info = AUFGABE_AUSLOESER[e.ausloeser];
  const bezugKurz = info.bezugText;
  // Gruppen nach Art (Frist, Ereignis, Überwachung, Zeitplan), darin nach
  // Bereich sortiert -- die Art entscheidet, wie die Satzzeile aussieht.
  const ausloeserNachArt = useMemo(
    () =>
      ARTEN.map((art) => [
        art,
        (Object.keys(AUFGABE_AUSLOESER) as AufgabeAusloeser[])
          .filter((k) => AUFGABE_AUSLOESER[k].art === art)
          .sort((a, b) => AUFGABE_AUSLOESER[a].bereich.localeCompare(AUFGABE_AUSLOESER[b].bereich, "de")),
      ] as const),
    []
  );
  const einheitWahl = (form: "zaehl" | "dativ") => (
    <select value={e.abstandEinheit} aria-label="Einheit" onChange={(x) => setze("abstandEinheit", x.target.value as AufgabeRegelEingabe["abstandEinheit"])}>
      {(Object.keys(AUFGABE_ABSTAND_EINHEIT_LABEL) as AufgabeRegelEingabe["abstandEinheit"][]).map((k) => (
        <option key={k} value={k}>
          {e.abstandWert === 1 ? AUFGABE_ABSTAND_EINHEIT_LABEL[k].eins : form === "dativ" ? AUFGABE_ABSTAND_EINHEIT_LABEL[k].dativ : AUFGABE_ABSTAND_EINHEIT_LABEL[k].mehr}
        </option>
      ))}
    </select>
  );
  const abstandFeld = (min: number) => (
    <input type="number" min={min} max={365} value={e.abstandWert} aria-label="Abstand" onChange={(x) => setze("abstandWert", Math.max(min, Math.min(365, Number(x.target.value) || 0)))} />
  );
  const mehrere = e.empfaenger.length > 1 && !e.empfaenger.includes("team");

  return (
    <div className="zv-regel-editor">
      <button type="button" className="zv-link-btn" onClick={onZurueck}>
        <IZurueck />
        Aufgabenregeln
      </button>
      <div className="zv-regel-editor-kopf">
        <h3>{e.name || (gespeichert ? gespeichert.name : "Neue Regel")}</h3>
        <div className="zv-regel-editor-knoepfe">
          {gespeichert && (
            <label className="zv-schalter-mit-text">
              <span className="zv-schalter">
                <input type="checkbox" role="switch" checked={gespeichert.aktiv} onChange={() => void schalten()} />
                <span aria-hidden="true" />
              </span>
              {gespeichert.aktiv ? "Aktiv" : "Aus"}
            </label>
          )}
          <button type="button" className="zv-btn zv-btn-sekundaer" onClick={() => setProbeNonce((n) => n + 1)}>
            <ISichtbar />
            Probelauf
          </button>
          <button type="button" className="zv-btn" onClick={() => void speichern()} disabled={wirdGespeichert}>
            <ISpeichern />
            {wirdGespeichert ? "Speichert…" : "Speichern"}
          </button>
        </div>
      </div>
      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler" role="alert">
          <IFehler />
          {fehler}
        </div>
      )}
      {!gespeichert && <p className="zv-sub">Eine neue Regel wird ausgeschaltet gespeichert. Einschalten können Sie sie danach oben rechts oder in der Liste.</p>}

      <div className="zv-regel-editor-raster">
        <div className="zv-card zv-card-weit zv-regel-fragen">
          <div className="zv-field">
            <label htmlFor="regel-name">Name der Regel</label>
            <input id="regel-name" value={e.name} maxLength={120} onChange={(x) => setze("name", x.target.value)} placeholder="z. B. Auszug: Daueraufträge stoppen" />
          </div>

          <section className="zv-regel-frage" aria-labelledby="regel-f1">
            <h4 id="regel-f1"><span className="zv-regel-nr">1</span>Wann soll die Aufgabe entstehen?</h4>
            <div className="zv-field">
              <label htmlFor="regel-ausloeser">Auslöser</label>
              <select id="regel-ausloeser" value={e.ausloeser} onChange={(x) => setE((a) => passeAnAusloeser({ ...a, ausloeser: x.target.value as AufgabeAusloeser }))}>
                {ausloeserNachArt.map(([art, liste]) => (
                  <optgroup key={art} label={AUFGABE_AUSLOESER_ART_LABEL[art].label}>
                    {liste.map((a) => (
                      <option key={a} value={a}>
                        {AUFGABE_AUSLOESER[a].bereich}: {AUFGABE_AUSLOESER[a].label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <span className="zv-sub-inline">
                {AUFGABE_AUSLOESER_ART_LABEL[info.art].label}. {AUFGABE_AUSLOESER_ART_LABEL[info.art].kurz}
              </span>
            </div>
            {info.formular && (
              <div className="zv-field">
                <label htmlFor="regel-formular">Formular</label>
                <select id="regel-formular" value={e.formularId ?? ""} onChange={(x) => setze("formularId", x.target.value || null)}>
                  <option value="">Alle Formulare</option>
                  {formulare.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {info.art === "frist" && (
              <div className="zv-field zv-regel-satzzeile">
                {abstandFeld(0)}
                {einheitWahl("zaehl")}
                <select value={e.richtung} aria-label="vor oder nach" onChange={(x) => setze("richtung", x.target.value as "vor" | "nach")}>
                  <option value="vor">vor</option>
                  <option value="nach">nach</option>
                </select>
                <span>{bezugKurz}</span>
              </div>
            )}
            {info.art === "ereignis" && (
              <div className="zv-field zv-regel-satzzeile">
                {abstandFeld(0)}
                {einheitWahl("zaehl")}
                <span>{`nachdem ${bezugKurz}${e.abstandWert === 0 ? " (also sofort)" : ""}`}</span>
              </div>
            )}
            {info.art === "ueberwachung" && (
              <div className="zv-field zv-regel-satzzeile">
                <span>Wenn seit</span>
                {abstandFeld(1)}
                {einheitWahl("dativ")}
                <span>{bezugKurz}</span>
              </div>
            )}
            {info.art === "zeitplan" && (
              <div className="zv-field zv-regel-satzzeile">
                <span>Alle</span>
                {abstandFeld(1)}
                {einheitWahl("zaehl")}
                <span>ab dem</span>
                <input type="date" aria-label="Erster Termin" value={e.zeitplanAb ?? ""} onChange={(x) => setze("zeitplanAb", x.target.value || null)} />
              </div>
            )}
            {info.art === "frist" && (
              <label className="zv-checkbox-zeile">
                <input type="checkbox" checked={e.nachholen} onChange={(x) => setze("nachholen", x.target.checked)} />
                Nachholen, wenn das Datum kurzfristiger eingetragen wird. Die Aufgabe entsteht dann sofort.
              </label>
            )}
            {info.art === "ereignis" && <p className="zv-sub-inline">Es zählt nur, was nach dem Einschalten passiert, höchstens eine Woche zurück.</p>}
            {info.art === "zeitplan" && <p className="zv-sub-inline">Für jede gewählte Einrichtung entsteht zum Termin eine eigene Aufgabe.</p>}
          </section>

          <section className="zv-regel-frage" aria-labelledby="regel-f2">
            <h4 id="regel-f2"><span className="zv-regel-nr">2</span>Für welche Einrichtungen?</h4>
            <div className="zv-regel-chips" role="group" aria-labelledby="regel-f2">
              <button type="button" className="zv-regel-chip" aria-pressed={e.alleStandorte} onClick={() => setE((a) => ({ ...a, alleStandorte: true, standortIds: [] }))}>
                {e.alleStandorte && <IBestaetigen aria-hidden="true" />}
                Alle Einrichtungen
              </button>
              {standorte.map((s) => (
                <button key={s.id} type="button" className="zv-regel-chip" aria-pressed={!e.alleStandorte && e.standortIds.includes(s.id)} onClick={() => standortUmschalten(s.id)}>
                  {!e.alleStandorte && e.standortIds.includes(s.id) && <IBestaetigen aria-hidden="true" />}
                  {s.name}
                </button>
              ))}
            </div>
          </section>

          <section className="zv-regel-frage" aria-labelledby="regel-f3">
            <h4 id="regel-f3"><span className="zv-regel-nr">3</span>Welche Aufgabe?</h4>
            <div className="zv-field">
              <label htmlFor="regel-titel">Titel</label>
              <input id="regel-titel" ref={titelRef} value={e.titel} maxLength={200} onFocus={() => (letztesFeld.current = "titel")} onChange={(x) => setze("titel", x.target.value)} />
            </div>
            <div className="zv-field">
              <label htmlFor="regel-beschreibung">Beschreibung</label>
              <textarea
                id="regel-beschreibung"
                ref={beschreibungRef}
                rows={3}
                maxLength={2000}
                value={e.beschreibung ?? ""}
                onFocus={() => (letztesFeld.current = "beschreibung")}
                onChange={(x) => setze("beschreibung", x.target.value || null)}
              />
            </div>
            <div className="zv-regel-platzhalter">
              <span className="zv-sub-inline">Platzhalter einfügen:</span>
              {AUFGABE_PLATZHALTER.filter((p) => (p.schluessel !== "person" || info.beteiligt) && (p.schluessel !== "klient" || info.klient)).map((p) => (
                <button key={p.schluessel} type="button" className="zv-regel-chip zv-regel-chip-klein" onMouseDown={(x) => x.preventDefault()} onClick={() => platzhalterEinfuegen(p.schluessel)}>
                  {p.label}
                </button>
              ))}
            </div>
            <p className="zv-sub-inline">Bitte keine Beträge und keine Gesundheitsangaben in den Text: alle Empfänger:innen sehen ihn.</p>
            <div className="zv-field">
              <label htmlFor="regel-schritte">Schritte zum Abhaken (optional)</label>
              <SchritteEditor id="regel-schritte" schritte={e.schritte} onAendern={(s) => setze("schritte", s)} />
            </div>
            <div className="zv-field">
              <span className="zv-feldtitel" id="regel-prio">Priorität</span>
              <div className="zv-segmented" role="radiogroup" aria-labelledby="regel-prio">
                {(["niedrig", "normal", "hoch"] as AufgabePrioritaet[]).map((p) => (
                  <button key={p} type="button" role="radio" aria-checked={e.prioritaet === p} className={e.prioritaet === p ? "active" : ""} onClick={() => setze("prioritaet", p)}>
                    {AUFGABE_PRIORITAET_LABEL[p]}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <section className="zv-regel-frage" aria-labelledby="regel-f4">
            <h4 id="regel-f4"><span className="zv-regel-nr">4</span>Wer bekommt sie?</h4>
            <div className="zv-regel-chips" role="group" aria-labelledby="regel-f4">
              {ROLLEN.filter((r) => (info.klient || r !== "bezugsbetreuung") && (info.beteiligt || r !== "beteiligt")).map((r) => (
                <button key={r} type="button" className="zv-regel-chip" aria-pressed={e.empfaenger.includes(r)} onClick={() => rolleUmschalten(r)}>
                  {e.empfaenger.includes(r) && <IBestaetigen aria-hidden="true" />}
                  {r === "beteiligt" && info.beteiligt ? grossAnfang(info.beteiligt.replace(/^die /, "")) : AUFGABE_REGEL_EMPFAENGER_LABEL[r]}
                </button>
              ))}
            </div>
            {e.empfaenger.includes("person") && (
              <div className="zv-field">
                <label htmlFor="regel-person">Person</label>
                <select id="regel-person" value={e.empfaengerBenutzerId ?? ""} onChange={(x) => setze("empfaengerBenutzerId", x.target.value || null)}>
                  <option value="">Bitte wählen</option>
                  {personen.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {mehrere && (
              <div className="zv-regel-wahl" role="radiogroup" aria-label="Gemeinsam oder je Person">
                <button type="button" role="radio" aria-checked={!e.jePerson} className="zv-regel-wahlkarte" onClick={() => setze("jePerson", false)}>
                  <IGruppe aria-hidden="true" />
                  <strong>Gemeinsame Aufgabe</strong>
                  <span>Eine Aufgabe für alle. Hakt eine Person ab, ist sie für alle erledigt.</span>
                </button>
                <button type="button" role="radio" aria-checked={e.jePerson} className="zv-regel-wahlkarte" onClick={() => setze("jePerson", true)}>
                  <IPerson aria-hidden="true" />
                  <strong>Jede Person eine eigene</strong>
                  <span>Jede Person hakt ihre Aufgabe selbst ab.</span>
                </button>
              </div>
            )}
            <p className="zv-sub-inline">
              {e.empfaenger.includes("team")
                ? "Die Aufgabe liegt im Topf der Einrichtung. Alle dort sehen sie, und wer sie übernimmt, ist zuständig."
                : "Fehlt die Bezugsbetreuung oder die gewählte Person, geht die Aufgabe an die Einrichtungsleitung, fehlt auch die, an die Bereichsleitung. Wechselt die Bezugsbetreuung oder die Leitung, wandert eine offene Aufgabe mit."}
            </p>
          </section>

          <section className="zv-regel-frage" aria-labelledby="regel-f5">
            <h4 id="regel-f5"><span className="zv-regel-nr">5</span>Bis wann?</h4>
            <div className="zv-field zv-regel-satzzeile">
              <span>Fällig</span>
              <input
                type="number"
                min={0}
                max={365}
                aria-label="Tage"
                value={Math.abs(e.faelligTage)}
                onChange={(x) => {
                  const n = Math.max(0, Math.min(365, Number(x.target.value) || 0));
                  setze("faelligTage", faelligArt === "nach" ? -n : n);
                }}
              />
              <select
                aria-label="Bezug der Fälligkeit"
                value={faelligArt}
                onChange={(x) => {
                  const n = Math.abs(e.faelligTage);
                  const art = x.target.value;
                  setE((a) => ({ ...a, faelligBezug: art === "anlage" ? "anlage" : "stichtag", faelligTage: art === "nach" ? -n : n }));
                }}
              >
                <option value="anlage">Tage nach dem Anlegen</option>
                {info.art === "frist" && <option value="vor">Tage vor {bezugKurz}</option>}
                {info.art === "frist" && <option value="nach">Tage nach {bezugKurz}</option>}
              </select>
            </div>
            {e.faelligBezug === "stichtag" && <p className="zv-sub-inline">Wird das Datum verschoben, wandert die Frist offener Aufgaben mit.</p>}
            <label className="zv-checkbox-zeile">
              <input
                type="checkbox"
                checked={e.nachfassenTage !== null}
                onChange={(x) => setE((a) => ({ ...a, nachfassenTage: x.target.checked ? 3 : null, nachfassenAn: x.target.checked ? "einrichtungsleitung" : null }))}
              />
              Nachfassen, wenn die Aufgabe liegen bleibt
            </label>
            {e.nachfassenTage !== null && (
              <div className="zv-field zv-regel-satzzeile">
                <span>Ist sie</span>
                <input
                  type="number"
                  min={1}
                  max={90}
                  aria-label="Tage überfällig"
                  value={e.nachfassenTage}
                  onChange={(x) => setze("nachfassenTage", Math.max(1, Math.min(90, Number(x.target.value) || 1)))}
                />
                <span>{e.nachfassenTage === 1 ? "Tag" : "Tage"} überfällig, kommt dazu:</span>
                <select aria-label="Wer dazukommt" value={e.nachfassenAn ?? "einrichtungsleitung"} onChange={(x) => setze("nachfassenAn", x.target.value as AufgabeNachfassenAn)}>
                  <option value="einrichtungsleitung">die Einrichtungsleitung</option>
                  <option value="bereichsleitung">die Bereichsleitung</option>
                </select>
              </div>
            )}
            {e.nachfassenTage !== null && (
              <p className="zv-sub-inline">Einmal je Aufgabe. Fehlt die Einrichtungsleitung, kommt die Bereichsleitung dazu. Wer schon zuständig ist, bleibt es.</p>
            )}
          </section>
        </div>

        <aside className="zv-regel-seite">
          <div className="zv-card zv-card-weit">
            <h4 className="zv-regel-seitentitel">
              <ISichtbar aria-hidden="true" />
              So liest sich die Regel
            </h4>
            <p className="zv-regel-satz">{regelSatz(e, personName)}</p>
            <span className="zv-feldtitel">Beispiel</span>
            <div className="zv-regel-beispiel">
              <strong>{fuellePlatzhalter(e.titel || "Titel der Aufgabe", beispielWerte)}</strong>
              {e.beschreibung && <span>{fuellePlatzhalter(e.beschreibung, beispielWerte)}</span>}
              {e.schritte.filter((s) => s.trim()).length > 0 && (
                <ul>
                  {e.schritte
                    .filter((s) => s.trim())
                    .map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                </ul>
              )}
              <span className="zv-aufgabe-regel">
                <IRegel aria-hidden="true" />
                Regel
              </span>
            </div>
          </div>

          <div className="zv-card zv-card-weit">
            <h4 className="zv-regel-seitentitel">
              <IGruppe aria-hidden="true" />
              Trifft gerade zu auf
            </h4>
            {probeFehler && <p className="zv-feld-fehler">{probeFehler}</p>}
            {!probe ? (
              // Bei einem Fehler steht die Meldung darüber; "Rechnet…" darunter hieße, es käme noch etwas.
              !probeFehler && <p className="zv-sub">Rechnet…</p>
            ) : probe.faelle.length === 0 ? (
              <p className="zv-sub">{LEER_PROBE[info.art]}</p>
            ) : (
              <ul className="zv-regel-treffer">
                {probe.faelle.map((f, i) => (
                  <li key={i}>
                    <div>
                      <strong>{trefferName(f)}</strong>
                      <span className="zv-sub-inline">
                        {TREFFER_DATUM[info.art]} {formatDatum(f.stichtag)}
                        {(f.klientName || f.personName || f.zimmerNummer) && f.standortName ? ` · ${f.standortName}` : ""}
                        {f.empfaengerNamen.length > 0 ? ` · ${f.empfaengerNamen.join(" + ")}` : " · Team"}
                      </span>
                    </div>
                    <span className={`zv-pill ${f.status === "heute" ? "zv-pill-offen" : "zv-pill-vergeben"}`}>
                      {f.status === "angelegt" ? "angelegt" : f.status === "heute" ? (gespeichert?.aktiv ? "entsteht jetzt" : "entsteht beim Einschalten") : `entsteht am ${formatDatum(f.ausloese)}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {probe && (probe.weitere > 0 || probe.uebersprungen > 0) && (
              <p className="zv-sub-inline">
                {probe.weitere > 0 && `${probe.weitere} weitere. `}
                {probe.uebersprungen > 0 && `${probe.uebersprungen} Fälle lagen schon vor dem Einschalten und werden nicht nachgeholt.`}
              </p>
            )}
            {gespeichert && (
              <p className="zv-sub-inline">
                Bisher {gespeichert.offeneAufgaben + gespeichert.erledigteAufgaben} Aufgaben angelegt, {gespeichert.erledigteAufgaben} erledigt. Der Probelauf legt nichts an.
              </p>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
