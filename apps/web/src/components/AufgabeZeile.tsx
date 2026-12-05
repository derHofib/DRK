import type { AufgabeBezug, AufgabeDto, AufgabeWiederholung, BenutzerListEintragDto } from "@zimmerakte/shared";
import { AUFGABE_PRIORITAET_LABEL, AUFGABE_WIEDERHOLUNG_LABEL } from "@zimmerakte/shared";
import { formatDatum, heuteBerlin } from "../format";
import { AktionsMenue } from "./AktionsMenue";
import { IAufgabeWiederholung, IGenehmigen, ILoeschen, IPrioritaetHoch, IPrioritaetNiedrig, IPrioritaetNormal } from "./icons";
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
        {aufgabe.beschreibung && <div className="zv-sub-inline">{aufgabe.beschreibung}</div>}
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
            erledigt von {aufgabe.erledigtVonName} am {formatDatum(aufgabe.erledigtAm.slice(0, 10))}
          </span>
        ) : (
          <Zustaendigkeit aufgabe={aufgabe} benutzerListe={benutzerListe} aktuelleBenutzerId={aktuelleBenutzerId} onAendern={onZustaendigeAendern} />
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
}: {
  aufgabe: AufgabeDto;
  benutzerListe: BenutzerListEintragDto[];
  aktuelleBenutzerId: string | null;
  onErledigen: () => void;
  onZustaendigeAendern: (ids: string[]) => void;
  onLoeschen: () => void;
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
        <div className="zv-aufgabe-kompakt-titel">{erledigt ? <s>{aufgabe.titel}</s> : aufgabe.titel}</div>
        {aufgabe.beschreibung && <div className="zv-aufgabe-kompakt-beschreibung">{aufgabe.beschreibung}</div>}
        <div className="zv-aufgabe-kompakt-meta">
          {erledigt ? (
            <span>
              erledigt von {aufgabe.erledigtVonName} am {formatDatum(aufgabe.erledigtAm!.slice(0, 10))}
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
              <Zustaendigkeit aufgabe={aufgabe} benutzerListe={benutzerListe} aktuelleBenutzerId={aktuelleBenutzerId} onAendern={onZustaendigeAendern} />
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
}: {
  aufgabe: AufgabeDto;
  benutzerListe: BenutzerListEintragDto[];
  aktuelleBenutzerId: string | null;
  onAendern: (ids: string[]) => void;
}) {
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
