import { useEffect, useState } from "react";
import type { AufgabeBezug, AufgabeDto, AufgabeSchrittDto, AufgabeVerlaufDto, AufgabeWiederholung, BenutzerListEintragDto } from "@zimmerakte/shared";
import { AUFGABE_PRIORITAET_LABEL, AUFGABE_WIEDERHOLUNG_LABEL } from "@zimmerakte/shared";
import { api } from "../api/client";
import { formatDatum, formatUhrzeit, heuteBerlin, lokalesDatum } from "../format";
import { AktionsMenue } from "./AktionsMenue";
import { IAbgeben, IAufgabeWiederholung, IGenehmigen, ILoeschen, IPrioritaetHoch, IPrioritaetNiedrig, IPrioritaetNormal, IRegel, ITopf, IUebernehmen } from "./icons";
import { UebernehmenKnopf, ZustaendigeAuswahl, zustaendigeText } from "./ZustaendigeAuswahl";

// Exportiert, damit andere Stellen (z.B. Dashboard.tsx) dieselbe Zuordnung
// verwenden statt sie ein zweites Mal nachzubauen -- sonst laeuft eine
// Kopie irgendwann auseinander.
export const PRIORITAET_ICON = {
  hoch: IPrioritaetHoch,
  normal: IPrioritaetNormal,
  niedrig: IPrioritaetNiedrig,
} as const;

// Bewusst NICHT nur Farbe (WCAG 1.4.1): jede Prioritaet hat ein eigenes
// Icon (Signalstaerke) UND einen eigenen Pill-Farbton -- beides zusammen
// traegt die Information, nicht die Farbe allein.
export const PRIORITAET_PILL_KLASSE = {
  hoch: "zv-pill-danger",
  normal: "zv-pill",
  niedrig: "zv-pill-vergeben",
} as const;

function jetztUhrzeitBerlin(): string {
  return new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" }).format(new Date());
}

export function faelligkeitsHinweis(faelligAm: string | null, faelligUm: string | null = null): { text: string; klasse: string } | null {
  if (!faelligAm) return null;
  // Berliner Tag, nicht UTC: sonst stimmt "ueberfaellig" zwischen 0 und
  // 1/2 Uhr nicht mit der roten Zahl auf der Zimmerkarte (Server) ueberein.
  const heute = heuteBerlin();
  const um = faelligUm ? `, ${faelligUm} Uhr` : "";
  if (faelligAm < heute) return { text: `überfällig seit ${formatDatum(faelligAm)}`, klasse: "zv-pill-danger" };
  if (faelligAm === heute) {
    // Mit Uhrzeit ist "heute 8:30" um 10 Uhr schon verpasst. Die Zaehler
    // auf den Zimmerkarten rechnen weiter tagesgenau (Server) -- dort
    // zaehlt erst der Folgetag als ueberfaellig, hier sieht man es frueher.
    if (faelligUm && faelligUm < jetztUhrzeitBerlin()) return { text: `überfällig seit ${faelligUm} Uhr`, klasse: "zv-pill-danger" };
    return { text: `heute fällig${um}`, klasse: "zv-pill-offen" };
  }
  return { text: `fällig am ${formatDatum(faelligAm)}${um}`, klasse: "zv-pill-vergeben" };
}

/** "Jede Woche", "Alle 2 Wochen" -- null ohne Wiederholung. */
export function wiederholungText(wiederholung: AufgabeWiederholung | null, intervall = 1): string | null {
  if (!wiederholung) return null;
  const l = AUFGABE_WIEDERHOLUNG_LABEL[wiederholung];
  return intervall <= 1 ? l.eins : `Alle ${intervall} ${l.einheit}`;
}

/**
 * Wo eine Aufgabe haengt, als eine Zeile. An EINER Stelle, damit Liste,
 * Einrichtung und Heute-Ansicht denselben Wortlaut zeigen.
 */
export function aufgabeOrtText(a: {
  bezug: AufgabeBezug;
  standortName: string | null;
  raumName: string | null;
  zimmerNummer: string | null;
  klientName?: string | null;
}): string {
  switch (a.bezug) {
    case "klient":
      return a.standortName ? `${a.klientName} · ${a.standortName}` : (a.klientName ?? "Klient:in");
    case "einrichtung":
      return a.standortName ?? "Einrichtung";
    case "raum":
      return `${a.standortName} · ${a.raumName}`;
    case "zimmer":
      return `${a.standortName} · Zimmer ${a.zimmerNummer}`;
    default:
      return "Persönlich";
  }
}

function WiederholungHinweis({ aufgabe }: { aufgabe: AufgabeDto }) {
  const text = wiederholungText(aufgabe.wiederholung, aufgabe.wiederholungIntervall);
  if (!text) return null;
  return (
    <span className="zv-aufgabe-wiederholung" title="Beim Erledigen entsteht die nächste Aufgabe der Reihe.">
      <IAufgabeWiederholung />
      {text}
    </span>
  );
}

/** "Angelegt von der Regel …": wer die Aufgabe nicht selbst kennt, sieht, woher sie kommt. */
function RegelHinweis({ aufgabe }: { aufgabe: AufgabeDto }) {
  if (!aufgabe.regelName) return null;
  // Nachgefasst (Stufe 3): die Leitung soll sehen, warum sie jetzt mit
  // zuständig ist -- und die anderen, dass es aufgefallen ist.
  const nachgefasst = aufgabe.nachgefasstAm ? ` Nachgefasst am ${formatDatum(lokalesDatum(new Date(aufgabe.nachgefasstAm)))}, weil sie überfällig war.` : "";
  return (
    <span className="zv-aufgabe-regel" title={`Von selbst angelegt durch die Regel „${aufgabe.regelName}“.${nachgefasst}`}>
      <IRegel aria-hidden="true" />
      {aufgabe.nachgefasstAm ? "Regel · nachgefasst" : "Regel"}
    </span>
  );
}

/** Aufgabe aus dem Topf (0101): sieht man auch in "Meine", nachdem man sie uebernommen hat. */
function TopfHinweis({ aufgabe }: { aufgabe: AufgabeDto }) {
  if (!aufgabe.topf) return null;
  return (
    <span className="zv-aufgabe-regel zv-aufgabe-topf" title="Aufgabe aus dem Topf: alle im Haus sehen sie, eine Person übernimmt. Jede neue Runde liegt wieder frei im Topf.">
      <ITopf aria-hidden="true" />
      Topf
    </span>
  );
}

const VERLAUF_TEXT: Record<AufgabeVerlaufDto["ereignisse"][number]["art"], string> = {
  uebernommen: "hat übernommen",
  zurueckgegeben: "hat zurückgegeben",
  zugeteilt: "zugeteilt",
};

function zeitpunkt(iso: string): string {
  return `${formatDatum(lokalesDatum(new Date(iso)))}, ${formatUhrzeit(iso)}`;
}

/**
 * Wer hat uebernommen, wer zurueckgegeben, wer die letzten Runden gemacht.
 * Erst beim Aufklappen geladen: die Liste zeigt viele Aufgaben, den
 * Verlauf will man nur bei einer.
 */
export function TopfVerlauf({ aufgabe }: { aufgabe: AufgabeDto }) {
  const [verlauf, setVerlauf] = useState<AufgabeVerlaufDto | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  if (!aufgabe.topf) return null;
  return (
    <details
      className="zv-aufgabe-schritte zv-topf-verlauf"
      onToggle={(e) => {
        if (!e.currentTarget.open || verlauf) return;
        api.aufgabeVerlauf(aufgabe.id).then(setVerlauf).catch((err: Error) => setFehler(err.message));
      }}
    >
      <summary>Verlauf</summary>
      {fehler && <p className="zv-feld-fehler">{fehler}</p>}
      {verlauf && (
        <ul>
          {verlauf.ereignisse.length === 0 && verlauf.letzteRunden.length === 0 && <li className="zv-sub-inline">Noch nichts passiert.</li>}
          {verlauf.ereignisse.map((e, i) => (
            <li key={i}>
              {e.art === "zugeteilt" ? `${e.vonName} hat ${e.name} zugeteilt` : e.art === "zurueckgegeben" && e.vonName !== e.name ? `${e.vonName} hat ${e.name} herausgenommen` : `${e.name} ${VERLAUF_TEXT[e.art]}`}
              <span className="zv-sub-inline"> · {zeitpunkt(e.am)}</span>
            </li>
          ))}
          {verlauf.letzteRunden.map((r, i) => (
            <li key={`r${i}`} className="zv-sub-inline">
              {r.faelligAm ? `Runde vom ${formatDatum(r.faelligAm)}` : "Frühere Runde"}: erledigt von {r.erledigtVonName ?? "–"}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

/** Wer und wann; "von selbst entfallen" hat keine Person (0097). */
function ErledigtText({ aufgabe }: { aufgabe: AufgabeDto }) {
  const am = formatDatum(lokalesDatum(new Date(aufgabe.erledigtAm!)));
  // Überwachung: "entfallen" heißt hier, die Ursache ist behoben (z. B. der
  // Tagesbericht ist geschrieben) -- das ist eine Erledigung, kein Wegfall.
  if (aufgabe.entfallenAm) return aufgabe.regelArt === "ueberwachung" ? <>von selbst erledigt am {am} (Ursache behoben)</> : <>von selbst entfallen am {am}</>;
  return (
    <>
      erledigt von {aufgabe.erledigtVonName} am {am}
    </>
  );
}

/**
 * Schritte zum Abhaken (0097). Der Haken geht direkt an den Server und die
 * Liste uebernimmt dessen Antwort -- so steht dort die Person und Zeit, die
 * auch alle anderen sehen. Eigener Zustand, damit keine der vielen Listen,
 * die eine Aufgabe zeigen, dafuer neu laden muss.
 */
export function AufgabeSchritte({ aufgabe }: { aufgabe: AufgabeDto }) {
  const [schritte, setSchritte] = useState<AufgabeSchrittDto[]>(aufgabe.schritte);
  const [arbeitet, setArbeitet] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  useEffect(() => setSchritte(aufgabe.schritte), [aufgabe.schritte]);
  if (schritte.length === 0) return null;
  const fertig = schritte.filter((s) => s.erledigtAm).length;
  const darf = aufgabe.darfBearbeiten && !aufgabe.erledigtAm;

  async function setzen(s: AufgabeSchrittDto, erledigt: boolean) {
    setArbeitet(s.id);
    setFehler(null);
    const vorher = schritte;
    // Haken sofort zeigen; Person und Zeit kommen gleich darauf vom Server.
    setSchritte((alt) => alt.map((x) => (x.id === s.id ? { ...x, erledigtAm: erledigt ? new Date().toISOString() : null, erledigtVonName: null } : x)));
    try {
      const neu = await api.aufgabeSchrittSetzen(aufgabe.id, s.id, erledigt);
      setSchritte(neu.schritte);
    } catch (err) {
      setSchritte(vorher);
      setFehler(err instanceof Error ? err.message : "Der Schritt ließ sich nicht speichern.");
    } finally {
      setArbeitet(null);
    }
  }

  return (
    <details className="zv-aufgabe-schritte" open={!aufgabe.erledigtAm}>
      <summary>
        {fertig} von {schritte.length} Schritten erledigt
      </summary>
      <ul>
        {schritte.map((s) => (
          <li key={s.id}>
            <label>
              <input
                type="checkbox"
                checked={Boolean(s.erledigtAm)}
                disabled={!darf || arbeitet !== null}
                onChange={(e) => void setzen(s, e.target.checked)}
              />
              <span className={s.erledigtAm ? "zv-aufgabe-schritt-fertig" : undefined}>{s.text}</span>
            </label>
            {s.erledigtAm && s.erledigtVonName && (
              <span className="zv-sub-inline">
                {s.erledigtVonName}, {formatDatum(lokalesDatum(new Date(s.erledigtAm)))} {formatUhrzeit(s.erledigtAm)}
              </span>
            )}
          </li>
        ))}
      </ul>
      {fehler && (
        <p className="zv-feld-fehler" role="alert">
          {fehler}
        </p>
      )}
    </details>
  );
}

/**
 * Spalten der Aufgabenliste am Desktop (--zv-liste-spalten). Ohne sie
 * standen die Zellen untereinander, weil .zv-info-karte ein Grid ohne
 * Spalten war -- jede Karte vier, fuenf Zeilen hoch.
 */
export function aufgabeSpalten(mitOrt: boolean): string {
  return `minmax(0, 2.2fr) ${mitOrt ? "minmax(0, 1.4fr) " : ""}minmax(0, 0.8fr) minmax(0, 1.3fr) minmax(0, 1.4fr) minmax(0, 1.2fr)`;
}

export function AufgabeZeile({
  aufgabe,
  benutzerListe,
  aktuelleBenutzerId,
  zeigeZimmer = false,
  onErledigen,
  onZustaendigeAendern,
  onLoeschen,
  onKlientOeffnen,
  onTopf,
}: {
  aufgabe: AufgabeDto;
  benutzerListe: BenutzerListEintragDto[];
  aktuelleBenutzerId: string | null;
  zeigeZimmer?: boolean;
  onErledigen: () => void;
  onZustaendigeAendern: (ids: string[]) => void;
  onLoeschen: () => void;
  /** Gesetzt: der Name der Klient:in springt in die Akte. */
  onKlientOeffnen?: (klientId: string) => void;
  /** Topf (0101) ueber die eigenen Wege mit "war schneller"-Meldung; ohne: ueber onZustaendigeAendern. */
  onTopf?: TopfAktion;
}) {
  const PrioritaetIcon = PRIORITAET_ICON[aufgabe.prioritaet];
  const faelligkeit = faelligkeitsHinweis(aufgabe.faelligAm, aufgabe.faelligUm);
  // Zuweisen ist die eine Ausnahme, die JEDE sichtbare Person darf (siehe
  // aufgabe.service.ts, Kommentar zu aktualisieren()) -- deshalb immer
  // anbieten. Erledigen/Loeschen dagegen nur nach dem Urteil des Servers
  // (darfBearbeiten), nicht nach einer clientseitigen Nachbildung: die
  // kannte das Koordinationsrecht der Leitung nicht.
  const darfSchreiben = aufgabe.darfBearbeiten;

  return (
    <div className="zv-info-karte" style={{ opacity: aufgabe.erledigtAm ? 0.6 : 1 }}>
      <span className="zv-liste-zelle-titel">
        {aufgabe.erledigtAm ? <s>{aufgabe.titel}</s> : aufgabe.titel}
        <TopfHinweis aufgabe={aufgabe} />
        <RegelHinweis aufgabe={aufgabe} />
        {aufgabe.beschreibung && <div className="zv-sub-inline">{aufgabe.beschreibung}</div>}
        <AufgabeSchritte aufgabe={aufgabe} />
        <TopfVerlauf aufgabe={aufgabe} />
      </span>
      {zeigeZimmer && (
        <span className="zv-liste-zelle" data-label="Ort">
          {aufgabe.klientId && onKlientOeffnen ? (
            <button type="button" className="zv-link-btn" onClick={() => onKlientOeffnen(aufgabe.klientId!)} title="Akte öffnen">
              {aufgabeOrtText(aufgabe)}
            </button>
          ) : (
            aufgabeOrtText(aufgabe)
          )}
        </span>
      )}
      <span className="zv-liste-zelle" data-label="Priorität">
        <span className={`zv-pill ${PRIORITAET_PILL_KLASSE[aufgabe.prioritaet]}`}>
          <PrioritaetIcon />
          {AUFGABE_PRIORITAET_LABEL[aufgabe.prioritaet]}
        </span>
      </span>
      <span className="zv-liste-zelle" data-label="Fälligkeit">
        <span className="zv-aufgabe-frist">
          {faelligkeit ? (
            <span className={`zv-pill ${faelligkeit.klasse}`}>
              <span className="zv-pill-text">{faelligkeit.text}</span>
            </span>
          ) : (
            <span className="zv-sub-inline">ohne Termin</span>
          )}
          <WiederholungHinweis aufgabe={aufgabe} />
        </span>
      </span>
      <span className="zv-liste-zelle" data-label="Zuständig">
        {aufgabe.erledigtAm ? (
          <span className="zv-sub-inline">
            <ErledigtText aufgabe={aufgabe} />
          </span>
        ) : (
          <Zustaendigkeit aufgabe={aufgabe} benutzerListe={benutzerListe} aktuelleBenutzerId={aktuelleBenutzerId} onAendern={onZustaendigeAendern} onTopf={onTopf} />
        )}
      </span>
      <span className="zv-liste-zelle zv-aufgabe-aktionen" data-label="Aktion">
        {!aufgabe.erledigtAm && darfSchreiben && (
          <button className="zv-link-btn" onClick={onErledigen}>
            <IGenehmigen />
            Erledigen
          </button>
        )}
        {darfSchreiben && (
          <button className="zv-link-btn" onClick={onLoeschen}>
            <ILoeschen />
            Löschen
          </button>
        )}
      </span>
    </div>
  );
}

/**
 * Schmale Fassung fuer das Zimmer-Panel (Rueckmeldung d5f8252d): dort ist
 * kein Platz fuer die fuenf Spalten von AufgabeZeile. Titel bekommt die
 * Breite, Faelligkeit und Zuweisung rutschen in eine Zeile darunter,
 * Erledigen bleibt als sichtbarer Knopf rechts (das ist die haeufigste
 * Handlung), Loeschen wandert ins Menue. Dieselben Rechte-Regeln wie oben:
 * Erledigen/Loeschen nach aufgabe.darfBearbeiten vom Server.
 */
export function AufgabeKompakt({
  aufgabe,
  benutzerListe,
  aktuelleBenutzerId,
  onErledigen,
  onZustaendigeAendern,
  onLoeschen,
  onTopf,
}: {
  aufgabe: AufgabeDto;
  benutzerListe: BenutzerListEintragDto[];
  aktuelleBenutzerId: string | null;
  onErledigen: () => void;
  onZustaendigeAendern: (ids: string[]) => void;
  onLoeschen: () => void;
  onTopf?: TopfAktion;
}) {
  const PrioritaetIcon = PRIORITAET_ICON[aufgabe.prioritaet];
  const faelligkeit = faelligkeitsHinweis(aufgabe.faelligAm, aufgabe.faelligUm);
  const erledigt = Boolean(aufgabe.erledigtAm);

  return (
    <li className={`zv-aufgabe-kompakt${erledigt ? " zv-erledigt" : ""}`}>
      <span className={`zv-pill ${PRIORITAET_PILL_KLASSE[aufgabe.prioritaet]} zv-aufgabe-kompakt-prio`}>
        <PrioritaetIcon />
        {AUFGABE_PRIORITAET_LABEL[aufgabe.prioritaet]}
      </span>
      <div className="zv-aufgabe-kompakt-text">
        <div className="zv-aufgabe-kompakt-titel">
          {erledigt ? <s>{aufgabe.titel}</s> : aufgabe.titel}
          <TopfHinweis aufgabe={aufgabe} />
          <RegelHinweis aufgabe={aufgabe} />
        </div>
        {aufgabe.beschreibung && <div className="zv-aufgabe-kompakt-beschreibung">{aufgabe.beschreibung}</div>}
        <AufgabeSchritte aufgabe={aufgabe} />
        <div className="zv-aufgabe-kompakt-meta">
          {erledigt ? (
            <span>
              <ErledigtText aufgabe={aufgabe} />
            </span>
          ) : (
            <>
              {faelligkeit ? (
                <span className={`zv-pill ${faelligkeit.klasse}`}>
                  <span className="zv-pill-text">{faelligkeit.text}</span>
                </span>
              ) : (
                <span>ohne Termin</span>
              )}
              <WiederholungHinweis aufgabe={aufgabe} />
              <Zustaendigkeit aufgabe={aufgabe} benutzerListe={benutzerListe} aktuelleBenutzerId={aktuelleBenutzerId} onAendern={onZustaendigeAendern} onTopf={onTopf} />
            </>
          )}
        </div>
      </div>
      {aufgabe.darfBearbeiten && (
        <div className="zv-aufgabe-kompakt-aktionen">
          {!erledigt && (
            <button type="button" className="zv-btn zv-btn-sekundaer zv-btn-klein" onClick={onErledigen}>
              <IGenehmigen />
              Erledigen
            </button>
          )}
          <AktionsMenue label={`Weitere Aktionen zu "${aufgabe.titel}"`}>
            <button type="button" role="menuitem" className="zv-menue-gefahr" onClick={onLoeschen}>
              <ILoeschen />
              Aufgabe löschen
            </button>
          </AktionsMenue>
        </div>
      )}
    </li>
  );
}

/**
 * Wer die Aufgabe voll bearbeiten darf, waehlt die Zustaendigen frei; alle
 * anderen sehen die Namen und koennen sich nur selbst dazunehmen oder
 * herausnehmen -- genau die Regel des Servers (darfBearbeiten).
 */
function Zustaendigkeit({
  aufgabe,
  benutzerListe,
  aktuelleBenutzerId,
  onAendern,
  onTopf,
}: {
  aufgabe: AufgabeDto;
  benutzerListe: BenutzerListEintragDto[];
  aktuelleBenutzerId: string | null;
  onAendern: (ids: string[]) => void;
  onTopf?: TopfAktion;
}) {
  if (aufgabe.topf) {
    return <TopfZustaendigkeit aufgabe={aufgabe} benutzerListe={benutzerListe} aktuelleBenutzerId={aktuelleBenutzerId} onAendern={onAendern} onTopf={onTopf} />;
  }
  if (aufgabe.darfBearbeiten) {
    return (
      <ZustaendigeAuswahl
        benutzerListe={benutzerListe}
        aktuelleBenutzerId={aktuelleBenutzerId}
        gewaehlt={aufgabe.zustaendige.map((p) => p.id)}
        onAendern={onAendern}
      />
    );
  }
  return (
    <span className="zv-aufgabe-zustaendig">
      <span className="zv-sub-inline">{zustaendigeText(aufgabe.zustaendige, aktuelleBenutzerId, "noch niemand")}</span>
      <UebernehmenKnopf zustaendige={aufgabe.zustaendige} aktuelleBenutzerId={aktuelleBenutzerId} onAendern={onAendern} />
    </span>
  );
}

export type TopfAktion = (aktion: "uebernehmen" | "zurueckgeben") => void;

/**
 * Topf (0101): genau eine Person. Frei -> "Übernehmen" fuer alle. Bei mir
 * -> "Zurückgeben". Bei jemand anderem -> der Name; die Leitung kann sie
 * zurück in den Topf legen oder jemand Bestimmtem geben (Auswahl mit
 * genau einer Person: die zuletzt angeklickte gilt).
 *
 * Was eine Regel durch Nachfassen dazugeholt hat, zaehlt hier nicht als
 * "hat übernommen" -- das kann der Browser nicht unterscheiden, deshalb
 * gilt uebernommenAm vom Server als Zeichen, dass jemand die Aufgabe hat.
 */
function TopfZustaendigkeit({
  aufgabe,
  benutzerListe,
  aktuelleBenutzerId,
  onAendern,
  onTopf,
}: {
  aufgabe: AufgabeDto;
  benutzerListe: BenutzerListEintragDto[];
  aktuelleBenutzerId: string | null;
  onAendern: (ids: string[]) => void;
  onTopf?: TopfAktion;
}) {
  const frei = !aufgabe.uebernommenAm;
  const ich = aufgabe.zustaendige.some((p) => p.id === aktuelleBenutzerId);
  const uebernehmen = () => (onTopf ? onTopf("uebernehmen") : aktuelleBenutzerId && onAendern([...aufgabe.zustaendige.map((p) => p.id), aktuelleBenutzerId]));
  const zurueck = () => (onTopf ? onTopf("zurueckgeben") : onAendern([]));
  if (frei) {
    return (
      <span className="zv-aufgabe-zustaendig">
        <span className="zv-sub-inline">noch frei</span>
        <button type="button" className="zv-btn zv-btn-klein" onClick={uebernehmen}>
          <IUebernehmen />
          Übernehmen
        </button>
      </span>
    );
  }
  return (
    <span className="zv-aufgabe-zustaendig">
      {aufgabe.darfBearbeiten && !ich ? (
        <ZustaendigeAuswahl
          benutzerListe={benutzerListe}
          aktuelleBenutzerId={aktuelleBenutzerId}
          gewaehlt={aufgabe.zustaendige.map((p) => p.id)}
          onAendern={(ids) => onAendern(ids.length > 0 ? [ids[ids.length - 1]] : [])}
        />
      ) : (
        <span className="zv-sub-inline">{zustaendigeText(aufgabe.zustaendige, aktuelleBenutzerId, "noch frei")}</span>
      )}
      {(ich || aufgabe.darfBearbeiten) && (
        <button type="button" className="zv-link-btn" onClick={zurueck}>
          <IAbgeben />
          {ich ? "Zurückgeben" : "Zurück in den Topf"}
        </button>
      )}
    </span>
  );
}
