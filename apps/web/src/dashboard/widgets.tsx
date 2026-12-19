import { CSSProperties, ReactNode, useMemo, useState } from "react";
import {
  FREIGABE_ART_LABEL,
  KENNZAHLEN,
  WIDGETS,
  ZU_ERLEDIGEN_QUELLEN,
  type AufgabenImHausDto,
  type AufgabenZaehlerDto,
  type DashboardAufgabeDto,
  type DashboardDto,
  type FreigabeDto,
  type StandortUebersichtDto,
  type StartseiteDatenDto,
  type StartseiteWidget,
  type TerminDto,
} from "@zimmerakte/shared";
import { api } from "../api/client";
import { aufgabeOrtText, wiederholungText } from "../components/AufgabeZeile";
import { FREIGABE_AKTION_LABEL } from "../components/FreigabeOeffnen";
import { Leerzustand } from "../components/Leerzustand";
import { zustaendigeText } from "../components/ZustaendigeAuswahl";
import { ILeerAufgaben } from "../components/icons";
import { meldeAufgabenGeaendert } from "../aufgabenZaehler";
import { formatBetrag, formatDatum, formatTerminUhrzeit, lokalesDatum, terminTag } from "../format";
import type { Tab } from "../navigation";
import { AuslastungAnzeige } from "./AuslastungAnzeige";
import { Diagramm, Funke, zusammenfassung } from "./Diagramm";
import { filtere, zusammenfuehren } from "./standortListen";

/**
 * Inhalt je Widget-Typ und Ausbaustufe. Klein (S) zeigt eine Zahl, mittel
 * (M) die wichtigsten Zeilen, gross (L) die Liste mit Einzelheiten -- so
 * steht es im Konzept, und so laesst sich jede Stufe ohne Scrollen lesen.
 *
 * Die Daten kommen von aussen (pages/Dashboard.tsx): was der Server je
 * Instanz rechnet (GET /startseite/daten) und was ueber eigene
 * Schnittstellen kommt (Freigaben, Termine, Aufgaben im Haus, Listen je
 * Standort). Hier wird nur noch dargestellt und schnell gefiltert -- ein
 * schneller Filter in der Kachel aendert nichts Gespeichertes.
 */

export interface WidgetNavigation {
  zu: (
    ziel: Tab,
    extra?: { klientId?: string; kassenbuchKlientId?: string; neueBuchung?: boolean; tagesberichtKlientId?: string },
  ) => void;
  belegung: (standortId: string | null) => void;
}

export interface WidgetKontext {
  /** Teil aus GET /startseite/daten; undefined = noch nicht gespeichert oder noch nicht geladen. */
  daten: StartseiteDatenDto["widgets"][string] | undefined;
  /** Standorte dieses Widgets; null = alle, die das Konto sehen darf. */
  bereich: string[] | null;
  freigaben: FreigabeDto[] | null;
  termine: TerminDto[];
  imHaus: AufgabenImHausDto | null;
  /** Standort-Uebersichten (Listen, Kasse), schon auf den Bereich des Widgets beschraenkt. */
  standortTeile: StandortUebersichtDto[] | null;
  aufgabenZaehler: AufgabenZaehlerDto | undefined;
  heute: string;
  jetzt: Date;
  suche: string;
  ichId: string | null;
  seiteStandort: string | null;
  /** Unter "Anpassen" fuehrt ein Klick auf die Kachel nirgendwohin -- dort wird verschoben und eingestellt. */
  bearbeiten: boolean;
  navigation: WidgetNavigation;
  neuLaden: () => void;
  freigabeOeffnen: (f: FreigabeDto) => void | Promise<void>;
  fehler: (text: string) => void;
}

export function widgetTitel(w: StartseiteWidget): string {
  // Ein Diagramm heisst ohne eigenen Titel wie seine Kennzahl -- "Diagramm" sagt nichts.
  const vorgabe = w.typ === "diagramm" && w.einstellungen.diagramm ? KENNZAHLEN[w.einstellungen.diagramm.kennzahl].label : WIDGETS[w.typ].label;
  return w.einstellungen.titel?.trim() || vorgabe;
}

// ---------------------------------------------------------------------------
// Bausteine
// ---------------------------------------------------------------------------

/**
 * Kachel anklickbar (Wunsch Dennis, 19.12.2026): ein Knopf, der die ganze
 * Kachel ueberdeckt, statt die Kachel selbst zum Knopf zu machen. In einem
 * <button> duerfte kein <p> und keine Liste stehen, und Knoepfe IN der
 * Kachel (Belegung, Übernehmen) muessen weiter fuer sich klickbar bleiben --
 * sie liegen per z-index ueber dem Deckel (14-kacheln-katze.css).
 */
function Deckel({ label, ziel }: { label: string; ziel: () => void }) {
  return <button type="button" className="zv-kachel-deckel" aria-label={label} onClick={ziel} />;
}

/** Ziel nur ausserhalb von "Anpassen". */
function zielWennNicht(k: WidgetKontext, ziel: () => void): (() => void) | undefined {
  return k.bearbeiten ? undefined : ziel;
}

function Karte({
  titel,
  zeile,
  link,
  ganz,
  extra,
  children,
}: {
  titel: string;
  zeile?: string;
  link?: { label: string; ziel: () => void };
  /** Die ganze Kachel fuehrt zu `link` -- nur bei Kacheln ohne eigene Knoepfe im Inhalt. */
  ganz?: boolean;
  extra?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="zv-kachel-karte" aria-label={titel}>
      {ganz && link && <Deckel label={`${titel}: ${link.label} öffnen`} ziel={link.ziel} />}
      <div className="zv-kachel-kopf">
        <div className="zv-kachel-titel">
          {/* Der Titel fuehrt zur selben Seite wie der Link rechts: dorthin klickt man zuerst. */}
          {link ? (
            <h3>
              <button type="button" className="zv-kachel-titel-link" onClick={link.ziel}>
                {titel}
              </button>
            </h3>
          ) : (
            <h3>{titel}</h3>
          )}
          {zeile && <p className="zv-kachel-zeile">{zeile}</p>}
        </div>
        {extra}
        {link && (
          <button type="button" className="zv-link-btn" onClick={link.ziel}>
            {link.label}
          </button>
        )}
      </div>
      {children}
    </section>
  );
}

function Zahl({
  label,
  wert,
  folge,
  achtung,
  zeile,
  ziel,
}: {
  label: string;
  wert: ReactNode;
  folge: ReactNode;
  achtung?: boolean;
  zeile?: string;
  /** Seite mit allen Einzelheiten; ohne Ziel ist die Kachel nur eine Zahl. */
  ziel?: { label: string; oeffnen: (() => void) | undefined };
}) {
  return (
    <div className="zv-kachel-stat">
      {ziel?.oeffnen && <Deckel label={`${label}: ${ziel.label} öffnen`} ziel={ziel.oeffnen} />}
      <p className="zv-stat-label">{label}</p>
      <p className="zv-stat-wert zv-mono">{wert}</p>
      <p className={`zv-stat-sub${achtung ? " zv-stat-achtung" : ""}`}>{folge}</p>
      {zeile && <p className="zv-kachel-zeile">{zeile}</p>}
    </div>
  );
}

/** Fuer ein Widget, das erst nach "Fertig" Daten bekommt: die Einstellungen liest der Server aus dem Gespeicherten. */
function NochOhneDaten({ titel }: { titel: string }) {
  return (
    <Karte titel={titel}>
      <p className="zv-rand-leer">Die Daten erscheinen, sobald Sie mit „Fertig“ speichern.</p>
    </Karte>
  );
}

/** Hoechstens `zeilen` Eintraege, darunter ein Hinweis auf den Rest. */
function begrenzt<T>(liste: T[], zeilen: number | undefined): { sichtbar: T[]; rest: number } {
  if (!zeilen || liste.length <= zeilen) return { sichtbar: liste, rest: 0 };
  return { sichtbar: liste.slice(0, zeilen), rest: liste.length - zeilen };
}

function Rest({ anzahl, ziel }: { anzahl: number; ziel?: () => void }) {
  if (anzahl <= 0) return null;
  const text = `${anzahl} ${anzahl === 1 ? "weiterer" : "weitere"}`;
  return ziel ? (
    <button type="button" className="zv-link-btn zv-kachel-rest" onClick={ziel}>
      {text}
    </button>
  ) : (
    <p className="zv-todo-meta zv-kachel-rest">{text}</p>
  );
}

export function tageZwischen(von: string, bis: string): number {
  const [j1, m1, t1] = von.split("-").map(Number);
  const [j2, m2, t2] = bis.split("-").map(Number);
  return Math.round((Date.UTC(j2, m2 - 1, t2) - Date.UTC(j1, m1 - 1, t1)) / 86_400_000);
}

function fristAnzeige(frist: string | null, heute: string, ohne: string): { text: string; ueberfaellig: boolean } {
  if (!frist) return { text: ohne, ueberfaellig: false };
  const tage = tageZwischen(heute, frist);
  if (tage < 0) return { text: `seit ${-tage} ${tage === -1 ? "Tag" : "Tagen"}`, ueberfaellig: true };
  if (tage === 0) return { text: "heute", ueberfaellig: false };
  if (tage === 1) return { text: "morgen", ueberfaellig: false };
  return { text: formatDatum(frist), ueberfaellig: false };
}

function tageVor(datum: string, tage: number): string {
  const [j, m, t] = datum.split("-").map(Number);
  return lokalesDatum(new Date(j, m - 1, t - tage));
}

/** Ort, Uhrzeit und Wiederholung in einer Zeile -- die Frist selbst steht daneben. */
function aufgabeMeta(a: DashboardAufgabeDto): string {
  const ort = a.bezug === "persoenlich" ? "Persönliche Aufgabe" : aufgabeOrtText(a);
  // Gemeinsame Aufgaben: wer noch dabei ist, steht mit in der Zeile.
  const mit = a.zustaendigeNamen.length > 1 ? `mit ${zustaendigeText(a.zustaendigeNamen.map((name) => ({ name })))}` : null;
  return [ort, a.faelligUm ? `${a.faelligUm} Uhr` : null, wiederholungText(a.wiederholung), mit].filter(Boolean).join(" · ");
}

function imBereich(standortId: string | null | undefined, bereich: string[] | null): boolean {
  return bereich === null || !standortId || bereich.includes(standortId);
}

// ---------------------------------------------------------------------------
// Verteiler
// ---------------------------------------------------------------------------

export function WidgetInhalt({ widget: w, zeile, k }: { widget: StartseiteWidget; zeile: string; k: WidgetKontext }) {
  const titel = widgetTitel(w);
  const props = { w, titel, zeile, k };
  switch (w.typ) {
    case "ueberschrift":
      return <h3 className="zv-abschnitt-titel">{titel}</h3>;
    case "freigaben":
      return <FreigabenWidget {...props} />;
    case "termine":
      return <TermineWidget {...props} />;
    case "aufgabenImHaus":
      return <ImHausWidget {...props} />;
    case "zimmerliste":
    case "klientenliste":
    case "hauskasse":
    case "letzteBuchungen":
      return <StandortListenWidget {...props} />;
    default:
      break;
  }
  // Alles Weitere rechnet der Server je Instanz.
  if (!k.daten) return <NochOhneDaten titel={titel} />;
  switch (w.typ) {
    case "auslastung":
      return <AuslastungWidget {...props} d={k.daten} />;
    case "hzl":
    case "rechnungen":
    case "stornoantraege":
    case "mitarbeitende":
      return <KennzahlWidget {...props} d={k.daten} />;
    case "meineAufgaben":
      return <MeineAufgabenWidget {...props} d={k.daten} />;
    case "zuErledigen":
      return <ZuErledigenWidget {...props} d={k.daten} />;
    case "ohneTagesbericht":
      return <OhneTagesberichtWidget {...props} d={k.daten} />;
    case "kostenuebernahmen":
      return <KostenuebernahmenWidget {...props} d={k.daten} />;
    case "aufgabenOhneZustaendige":
      return <OhneZustaendigeWidget {...props} d={k.daten} />;
    case "freieZimmer":
      return <FreieZimmerWidget {...props} d={k.daten} />;
    case "diagramm":
      return <DiagrammWidget {...props} d={k.daten} />;
    default:
      return null;
  }
}

interface P {
  w: StartseiteWidget;
  titel: string;
  zeile: string;
  k: WidgetKontext;
}
type PD = P & { d: Partial<DashboardDto> };

// ---------------------------------------------------------------------------
// Auswertung
// ---------------------------------------------------------------------------

function DiagrammWidget({ w, titel, zeile, d }: P & { d: NonNullable<WidgetKontext["daten"]> }) {
  const e = w.einstellungen.diagramm;
  const dd = d.diagramm;
  if (!e || !dd) return <NochOhneDaten titel={titel} />;
  if (w.groesse === "S") {
    const z = zusammenfassung(dd);
    const werte = dd.form === "verlauf" && dd.reihen.length === 1 ? dd.reihen[0].werte : [];
    return (
      <div className="zv-kachel-stat zv-diagramm-klein">
        <p className="zv-stat-label">{titel}</p>
        <p className="zv-stat-wert zv-mono">{z.wert}</p>
        <p className="zv-stat-sub">{z.folge}</p>
        {werte.length > 1 && <Funke werte={werte} />}
        {zeile && <p className="zv-kachel-zeile">{zeile}</p>}
      </div>
    );
  }
  return (
    <Karte titel={titel} zeile={zeile}>
      <Diagramm d={dd} art={e.art} beschriftung={!!e.beschriftung} titel={titel} />
    </Karte>
  );
}

// ---------------------------------------------------------------------------
// Haus
// ---------------------------------------------------------------------------

function AuslastungWidget({ w, titel, zeile, k, d }: PD) {
  const z = d.zimmer ?? { frei: 0, gesamt: 0, standorte: 0 };
  if (w.groesse === "S") {
    return <Zahl label={titel} wert={`${z.gesamt - z.frei} / ${z.gesamt}`} folge={z.frei === 0 ? "Haus voll" : `${z.frei} frei`} zeile={zeile} ziel={{ label: "Belegung", oeffnen: zielWennNicht(k, () => k.navigation.belegung(k.seiteStandort)) }} />;
  }
  return (
    <Karte titel={titel} zeile={zeile} ganz={!k.bearbeiten} link={{ label: "Belegung", ziel: () => k.navigation.belegung(k.seiteStandort) }}>
      <AuslastungAnzeige gesamt={z.gesamt} frei={z.frei} darstellung={w.einstellungen.darstellung} />
    </Karte>
  );
}

function FreieZimmerWidget({ w, titel, zeile, k, d }: PD) {
  const liste = d.freieZimmer ?? [];
  if (w.groesse === "S") {
    const plaetze = liste.reduce((s, z) => s + z.freiePlaetze, 0);
    return <Zahl label={titel} wert={plaetze} folge={plaetze === 0 ? "kein Platz frei" : `in ${liste.length} ${liste.length === 1 ? "Zimmer" : "Zimmern"}`} zeile={zeile} ziel={{ label: "Belegung", oeffnen: zielWennNicht(k, () => k.navigation.belegung(k.seiteStandort)) }} />;
  }
  const { sichtbar, rest } = begrenzt(liste, w.einstellungen.zeilen);
  return (
    <Karte titel={titel} zeile={zeile} link={{ label: "Belegung", ziel: () => k.navigation.belegung(k.seiteStandort) }}>
      {liste.length === 0 ? (
        <p className="zv-rand-leer">Kein Platz frei.</p>
      ) : (
        <ul className="zv-rand-liste">
          {sichtbar.map((z) => (
            <li key={z.zimmerId}>
              <span className="zv-mono zv-rand-nummer">{z.nummer}</span>
              <span className="zv-todo-text">
                <span className="zv-todo-titel">{z.standortName}</span>
                <span className="zv-todo-meta">
                  {z.etage ? `${z.etage} · ` : ""}
                  {z.freiePlaetze} {z.freiePlaetze === 1 ? "Platz" : "Plätze"} frei
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <Rest anzahl={rest} ziel={() => k.navigation.belegung(k.seiteStandort)} />
    </Karte>
  );
}

function OhneZustaendigeWidget({ w, titel, zeile, k, d }: PD) {
  const liste = d.unzugewieseneZimmeraufgaben ?? [];
  if (w.groesse === "S") {
    return <Zahl label={titel} wert={liste.length} folge={liste.length === 0 ? "Topf ist leer" : "warten auf jemanden"} achtung={liste.length > 0} zeile={zeile} ziel={{ label: "Aufgaben", oeffnen: zielWennNicht(k, () => k.navigation.zu("aufgaben")) }} />;
  }
  const { sichtbar, rest } = begrenzt(liste, w.einstellungen.zeilen);
  return (
    <Karte titel={titel} zeile={zeile} link={{ label: "Aufgaben", ziel: () => k.navigation.zu("aufgaben") }}>
      {liste.length === 0 ? (
        <p className="zv-rand-leer">Im Topf liegt gerade nichts.</p>
      ) : (
        <ul className="zv-aufgaben-kachel-liste">
          {sichtbar.map((a) => {
            const f = fristAnzeige(a.faelligAm, k.heute, "ohne Termin");
            return (
              <li key={a.id}>
                <span className="zv-todo-text">
                  <span className="zv-todo-titel">{a.titel}</span>
                  <span className="zv-todo-meta">{aufgabeMeta(a)}</span>
                </span>
                <span className={`zv-todo-frist zv-mono${f.ueberfaellig ? " zv-todo-frist-achtung" : ""}`}>{f.text}</span>
                <button
                  type="button"
                  className="zv-btn zv-btn-sekundaer zv-btn-klein"
                  disabled={!k.ichId}
                  onClick={() => {
                    if (!k.ichId) return;
                    // Topf (0101): eigener Weg, damit "war schneller" mit Namen kommt.
                    api
                      .aufgabeUebernehmen(a.id)
                      .then(() => {
                        meldeAufgabenGeaendert();
                        k.neuLaden();
                      })
                      .catch((err) => k.fehler(err.message));
                  }}
                >
                  Übernehmen
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <Rest anzahl={rest} ziel={() => k.navigation.zu("aufgaben")} />
    </Karte>
  );
}

// ---------------------------------------------------------------------------
// Geld und Team: kleine Kennzahlen
// ---------------------------------------------------------------------------

function KennzahlWidget({ w, titel, zeile, k, d }: PD) {
  if (w.typ === "hzl" && d.hzlWoche) {
    const h = d.hzlWoche;
    const offen = h.gesamt - h.bezahlt;
    // Ohne eigenen Titel steht die Kalenderwoche im Label -- wie bisher.
    const label = w.einstellungen.titel?.trim() ? titel : `HZL KW ${h.isoWoche}`;
    return <Zahl label={label} wert={`${h.bezahlt} / ${h.gesamt}`} folge={offen === 0 ? "alle ausgezahlt" : `${offen} offen`} achtung={offen > 0} zeile={zeile} ziel={{ label: "HZL", oeffnen: zielWennNicht(k, () => k.navigation.zu("hzl")) }} />;
  }
  if (w.typ === "rechnungen" && d.offeneRechnungen) {
    const r = d.offeneRechnungen;
    return <Zahl label={titel} wert={r.anzahl} folge={r.anzahl === 0 ? "nichts offen" : formatBetrag(r.summeCent)} zeile={zeile} />;
  }
  if (w.typ === "stornoantraege" && d.offeneStornoantraege) {
    const n = d.offeneStornoantraege.anzahl;
    return <Zahl label={titel} wert={n} folge={n === 0 ? "nichts wartet" : "warten auf Bewilligung"} achtung={n > 0} zeile={zeile} ziel={{ label: "Freigaben", oeffnen: zielWennNicht(k, () => k.navigation.zu("aufgaben")) }} />;
  }
  if (w.typ === "mitarbeitende" && d.mitarbeitende) {
    const m = d.mitarbeitende;
    return (
      <Zahl
        label={titel}
        wert={m.aktiv}
        folge={m.ausstehendeResets > 0 ? `aktiv · ${m.ausstehendeResets} Passwort-Reset(s) ausstehend` : "aktiv"}
        zeile={zeile}
        ziel={{ label: "Mitarbeitende", oeffnen: zielWennNicht(k, () => k.navigation.zu("mitarbeitende")) }}
      />
    );
  }
  return null;
}

// ---------------------------------------------------------------------------
// Arbeit
// ---------------------------------------------------------------------------

function FreigabenWidget({ w, titel, zeile, k }: P) {
  const liste = k.freigaben ?? [];
  if (w.groesse === "S") {
    return <Zahl label={titel} wert={liste.length} folge={liste.length === 0 ? "nichts wartet" : "warten auf Sie"} achtung={liste.length > 0} zeile={zeile} ziel={{ label: "Freigaben", oeffnen: zielWennNicht(k, () => k.navigation.zu("aufgaben")) }} />;
  }
  const { sichtbar, rest } = begrenzt(liste, w.einstellungen.zeilen);
  return (
    <Karte titel={titel} zeile={zeile} link={{ label: "Alle", ziel: () => k.navigation.zu("aufgaben") }}>
      {liste.length === 0 ? (
        <p className="zv-rand-leer">Nichts wartet auf Ihre Entscheidung.</p>
      ) : (
        <ul className="zv-todo-liste">
          {sichtbar.map((f) => (
            <li key={`${f.art}:${f.id}`} className="zv-todo-zeile">
              <span className="zv-pill">{FREIGABE_ART_LABEL[f.art]}</span>
              <span className="zv-todo-text">
                <span className="zv-todo-titel">{f.titel}</span>
                {w.groesse === "L" && (
                  <span className="zv-todo-meta">{[f.meta, f.beantragtVonName ? `von ${f.beantragtVonName}` : null].filter(Boolean).join(" · ")}</span>
                )}
              </span>
              <span className="zv-todo-frist zv-mono">{f.beantragtAm ? formatDatum(f.beantragtAm.slice(0, 10)) : ""}</span>
              <button
                type="button"
                className="zv-btn zv-btn-sekundaer zv-btn-klein"
                onClick={() => void Promise.resolve(k.freigabeOeffnen(f)).catch((err) => k.fehler(err.message))}
              >
                {FREIGABE_AKTION_LABEL[f.art]}
              </button>
            </li>
          ))}
        </ul>
      )}
      <Rest anzahl={rest} ziel={() => k.navigation.zu("aufgaben")} />
    </Karte>
  );
}

function MeineAufgabenWidget({ w, titel, zeile, k, d }: PD) {
  const z = k.aufgabenZaehler;
  const offen = d.meineOffenenAufgaben ?? [];
  if (w.groesse === "S") {
    const ueber = z?.ueberfaellig ?? 0;
    return <Zahl label={titel} wert={z?.aufgaben ?? offen.length} folge={ueber > 0 ? `${ueber} überfällig` : "offen"} achtung={ueber > 0} zeile={zeile} ziel={{ label: "Aufgaben", oeffnen: zielWennNicht(k, () => k.navigation.zu("aufgaben")) }} />;
  }
  // Bewusst KEIN Erledigen-Knopf: dafuer gibt es "Zu erledigen"; die Kachel
  // ist der Blick auf den Stapel, nicht eine zweite Arbeitsliste.
  const zahlen: { label: string; wert: number; achtung?: boolean }[] = [
    { label: "Überfällig", wert: z?.ueberfaellig ?? 0, achtung: (z?.ueberfaellig ?? 0) > 0 },
    { label: "Heute", wert: z?.heute ?? 0 },
    { label: "Woche", wert: z?.dieseWoche ?? 0 },
    { label: "Freigaben", wert: z?.freigaben ?? 0 },
  ];
  const { sichtbar, rest } = begrenzt(offen, w.einstellungen.zeilen ?? (w.groesse === "L" ? 8 : 3));
  return (
    <Karte titel={titel} zeile={zeile} link={{ label: "Alle", ziel: () => k.navigation.zu("aufgaben") }}>
      <dl className="zv-aufgaben-kachel-zahlen">
        {zahlen.map((x) => (
          <div key={x.label}>
            <dt>{x.label}</dt>
            <dd className={`zv-mono${x.achtung ? " zv-stat-achtung" : ""}`}>{x.wert}</dd>
          </div>
        ))}
      </dl>
      {offen.length === 0 ? (
        <p className="zv-rand-leer">Keine offenen Aufgaben für Sie.</p>
      ) : (
        <ul className="zv-aufgaben-kachel-liste">
          {sichtbar.map((a) => {
            const f = fristAnzeige(a.faelligAm, k.heute, "ohne Termin");
            return (
              <li key={a.id}>
                <span className="zv-todo-text">
                  <span className="zv-todo-titel">{a.titel}</span>
                  <span className="zv-todo-meta">{aufgabeMeta(a)}</span>
                </span>
                <span className={`zv-todo-frist zv-mono${f.ueberfaellig ? " zv-todo-frist-achtung" : ""}`}>{f.text}</span>
              </li>
            );
          })}
        </ul>
      )}
      <Rest anzahl={rest} ziel={() => k.navigation.zu("aufgaben")} />
    </Karte>
  );
}

type Zustaendigkeit = "meine" | "ohne";
type Gruppe = "heute" | "woche" | "spaeter";
type Filter = "alle" | Zustaendigkeit;
const FILTER_LABEL: Record<Filter, string> = { alle: "Alle", meine: "Meine", ohne: "Im Topf" };
const GRUPPE_LABEL: Record<Gruppe, string> = { heute: "Heute fällig", woche: "Diese Woche", spaeter: "Später" };

interface Eintrag {
  schluessel: string;
  art: string;
  titel: string;
  meta: string;
  /** ISO-Datum; null = ohne feste Frist. */
  frist: string | null;
  fristText: string;
  zustaendigkeit: Zustaendigkeit;
  aktion: { label: string; ausfuehren: () => void | Promise<void> };
}

/**
 * Frist -> Gruppe. Eintraege ohne feste Frist (Freigaben, HZL) landen
 * bewusst in "Diese Woche" statt in "Heute faellig": sie warten auf eine
 * Entscheidung, nicht auf einen Termin, und wuerden "Heute faellig" sonst
 * jeden Tag fuellen -- dann liest niemand mehr, was wirklich heute dran ist.
 */
function gruppeVon(frist: string | null, heute: string): Gruppe {
  if (!frist) return "woche";
  const tage = tageZwischen(heute, frist);
  if (tage <= 0) return "heute";
  if (tage <= 7) return "woche";
  return "spaeter";
}

/**
 * Die Sammelliste. Welche Quellen sie zeigt, steht im Zahnrad (Konzept,
 * Entscheidung 5); jede Quelle liefert der Server nur mit ihrem Recht. Die
 * Freigaben kommen ueber /freigaben, dort nach Recht und Vier-Augen-Regel
 * gefiltert.
 */
function ZuErledigenWidget({ w, titel, zeile, k, d }: PD) {
  const [filter, setFilter] = useState<Filter>("alle");
  const quellen = new Set(w.einstellungen.quellen ?? ZU_ERLEDIGEN_QUELLEN);
  const { heute, navigation, ichId } = k;
  const eintraege = useMemo<Eintrag[]>(() => {
    const liste: Eintrag[] = [];
    const nach = navigation.zu;
    for (const a of d.meineOffenenAufgaben ?? []) {
      liste.push({
        schluessel: `aufgabe:${a.id}`,
        art: "Aufgabe",
        titel: a.titel,
        meta: aufgabeMeta(a),
        frist: a.faelligAm,
        fristText: "ohne Termin",
        zustaendigkeit: "meine",
        aktion: {
          label: "Erledigen",
          ausfuehren: async () => {
            await api.aufgabeErledigen(a.id);
            meldeAufgabenGeaendert();
            k.neuLaden();
          },
        },
      });
    }
    for (const a of d.unzugewieseneZimmeraufgaben ?? []) {
      liste.push({
        schluessel: `zimmeraufgabe:${a.id}`,
        art: "Aufgabe",
        titel: a.titel,
        meta: aufgabeMeta(a),
        frist: a.faelligAm,
        fristText: "ohne Termin",
        zustaendigkeit: "ohne",
        aktion: {
          label: "Übernehmen",
          ausfuehren: async () => {
            if (!ichId) return;
            await api.aufgabeAktualisieren(a.id, { zustaendigIds: [ichId] });
            meldeAufgabenGeaendert();
            k.neuLaden();
          },
        },
      });
    }
    if (d.hzlWoche && d.hzlWoche.gesamt > d.hzlWoche.bezahlt) {
      const offen = d.hzlWoche.gesamt - d.hzlWoche.bezahlt;
      liste.push({
        schluessel: "hzl",
        art: "HZL",
        titel: `HZL KW ${d.hzlWoche.isoWoche}: ${offen} ${offen === 1 ? "Auszahlung" : "Auszahlungen"} offen`,
        meta: `${d.hzlWoche.bezahlt} von ${d.hzlWoche.gesamt} ausgezahlt`,
        frist: null,
        fristText: "diese Woche",
        zustaendigkeit: "ohne",
        aktion: { label: "Auszahlen", ausfuehren: () => nach("hzl") },
      });
    }
    for (const b of d.klientenOhneTagesbericht ?? []) {
      liste.push({
        schluessel: `bericht:${b.klientId}`,
        art: "Bericht",
        titel: `Tagesbericht fehlt: ${b.klientName}`,
        meta: `${b.standortName}, ${b.zimmerNummer} · ${
          b.tageSeitLetztem === null ? "noch nie ein Bericht" : `letzter vor ${b.tageSeitLetztem} ${b.tageSeitLetztem === 1 ? "Tag" : "Tagen"}`
        }`,
        // Der Bericht ist taeglich faellig; wer seit N Tagen keinen hat, ist N Tage ueber.
        frist: b.tageSeitLetztem === null ? heute : tageVor(heute, b.tageSeitLetztem),
        fristText: "heute",
        zustaendigkeit: "ohne",
        aktion: { label: "Schreiben", ausfuehren: () => nach("tagesberichte", { tagesberichtKlientId: b.klientId }) },
      });
    }
    for (const u of d.kostenuebernahmenBaldEndend ?? []) {
      liste.push({
        schluessel: `ku:${u.klientId}:${u.bis}`,
        art: "Kostenübernahme",
        titel: `Kostenübernahme endet: ${u.klientName}`,
        meta: `${u.amt} · bis ${formatDatum(u.bis)} · noch ${u.tageVerbleibend} ${u.tageVerbleibend === 1 ? "Tag" : "Tage"}`,
        frist: u.bis.slice(0, 10),
        fristText: "",
        zustaendigkeit: "ohne",
        aktion: { label: "Öffnen", ausfuehren: () => nach("klienten", { klientId: u.klientId }) },
      });
    }
    if (quellen.has("freigaben")) {
      for (const f of k.freigaben ?? []) {
        if (!imBereich(f.standortId, k.bereich)) continue;
        liste.push({
          schluessel: `freigabe:${f.art}:${f.id}`,
          art: FREIGABE_ART_LABEL[f.art],
          titel: f.titel,
          meta: [f.meta, f.beantragtVonName ? `von ${f.beantragtVonName}` : null].filter(Boolean).join(" · "),
          frist: null,
          fristText: "offen",
          zustaendigkeit: "meine",
          aktion: { label: FREIGABE_AKTION_LABEL[f.art], ausfuehren: () => k.freigabeOeffnen(f) },
        });
      }
    }
    return liste;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d, k.freigaben, k.bereich, heute, ichId, navigation, w.einstellungen.quellen]);

  const gefiltert = eintraege.filter((e) => filter === "alle" || e.zustaendigkeit === filter);
  const gruppen = (["heute", "woche", "spaeter"] as Gruppe[])
    .map((g) => ({
      gruppe: g,
      eintraege: gefiltert.filter((e) => gruppeVon(e.frist, heute) === g).sort((a, b) => (a.frist ?? "9999").localeCompare(b.frist ?? "9999")),
    }))
    .filter((g) => g.eintraege.length > 0);

  return (
    <Karte
      titel={titel}
      zeile={zeile}
      extra={
        <div className="zv-segmented" role="group" aria-label="Filter">
          {(Object.keys(FILTER_LABEL) as Filter[]).map((f) => (
            <button key={f} type="button" className={filter === f ? "active" : ""} aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {FILTER_LABEL[f]}
            </button>
          ))}
        </div>
      }
    >
      {gruppen.length === 0 ? (
        <Leerzustand
          icon={ILeerAufgaben}
          aktion={
            <button type="button" className="zv-btn zv-btn-sekundaer" onClick={() => navigation.zu("aufgaben")}>
              Aufgabe anlegen
            </button>
          }
        >
          {filter === "alle" ? "Nichts offen." : "Für diesen Filter ist nichts offen."}
        </Leerzustand>
      ) : (
        gruppen.map((g) => (
          <div key={g.gruppe} className="zv-todo-gruppe">
            <h4 className="zv-gruppenlabel-inline">
              {GRUPPE_LABEL[g.gruppe]} <span className="zv-mono">{g.eintraege.length}</span>
            </h4>
            <ul className="zv-todo-liste">
              {g.eintraege.map((e) => {
                const f = fristAnzeige(e.frist, heute, e.fristText);
                return (
                  <li key={e.schluessel} className="zv-todo-zeile">
                    <span className="zv-pill">{e.art}</span>
                    <span className="zv-todo-text">
                      <span className="zv-todo-titel">{e.titel}</span>
                      {w.groesse !== "M" && <span className="zv-todo-meta">{e.meta}</span>}
                    </span>
                    <span className={`zv-todo-frist zv-mono${f.ueberfaellig ? " zv-todo-frist-achtung" : ""}`}>{f.text}</span>
                    <button
                      type="button"
                      className="zv-btn zv-btn-sekundaer zv-btn-klein"
                      onClick={() => {
                        void Promise.resolve(e.aktion.ausfuehren()).catch((err) => k.fehler(err.message));
                      }}
                    >
                      {e.aktion.label}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))
      )}
    </Karte>
  );
}

const TAG_FORMAT = new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "numeric", month: "long" });

function TermineWidget({ w, titel, zeile, k }: P) {
  const zeitraum = w.einstellungen.zeitraum ?? "heute";
  const tage = zeitraum === "heute" ? 1 : zeitraum === "morgen" ? 2 : 7;
  const [j, m, t] = k.heute.split("-").map(Number);
  const letzter = lokalesDatum(new Date(j, m - 1, t + tage - 1));
  const liste = k.termine
    .filter((x) => !x.abgesagtAm)
    .filter((x) => terminTag(x.beginn, x.ganztaegig) <= letzter && terminTag(x.ende, x.ganztaegig) >= k.heute)
    .sort((a, b) => terminTag(a.beginn, a.ganztaegig).localeCompare(terminTag(b.beginn, b.ganztaegig)) || Number(b.ganztaegig) - Number(a.ganztaegig) || a.beginn.localeCompare(b.beginn));
  const naechster = liste.find((x) => !x.ganztaegig && new Date(x.ende) > k.jetzt);
  if (w.groesse === "S") {
    return (
      <Zahl
        label={titel}
        wert={liste.length}
        folge={naechster ? `als Nächstes ${formatTerminUhrzeit(naechster)}` : liste.length === 0 ? "keine Termine" : "Termine"}
        zeile={zeile}
        ziel={{ label: "Kalender", oeffnen: zielWennNicht(k, () => k.navigation.zu("kalender")) }}
      />
    );
  }
  const { sichtbar, rest } = begrenzt(liste, w.einstellungen.zeilen);
  let tagVorher = "";
  return (
    <Karte titel={titel} zeile={zeile} link={{ label: "Kalender", ziel: () => k.navigation.zu("kalender") }}>
      {liste.length === 0 ? (
        <p className="zv-rand-leer">{zeitraum === "heute" ? "Heute keine Termine." : "Keine Termine in diesem Zeitraum."}</p>
      ) : (
        <ol className="zv-zeitleiste">
          {sichtbar.map((x) => {
            const vorbei = !x.ganztaegig && new Date(x.ende) <= k.jetzt;
            const tag = terminTag(x.beginn, x.ganztaegig) < k.heute ? k.heute : terminTag(x.beginn, x.ganztaegig);
            const neuerTag = zeitraum !== "heute" && tag !== tagVorher;
            tagVorher = tag;
            const [tj, tm, tt] = tag.split("-").map(Number);
            return (
              <li key={x.id} className={`${vorbei ? "zv-zeit-vorbei" : ""}${naechster?.id === x.id ? " zv-zeit-naechster" : ""}`} data-tag={neuerTag ? TAG_FORMAT.format(new Date(tj, tm - 1, tt)) : undefined}>
                <span className="zv-zeit-punkt" aria-hidden="true" />
                <span className="zv-zeit-uhr zv-mono">{formatTerminUhrzeit(x)}</span>
                <span className="zv-zeit-titel">{x.titel}</span>
                {x.ort && <span className="zv-todo-meta">{x.ort}</span>}
              </li>
            );
          })}
        </ol>
      )}
      <Rest anzahl={rest} ziel={() => k.navigation.zu("kalender")} />
    </Karte>
  );
}

// ---------------------------------------------------------------------------
// Klient:innen
// ---------------------------------------------------------------------------

function OhneTagesberichtWidget({ w, titel, zeile, k, d }: PD) {
  const liste = d.klientenOhneTagesbericht ?? [];
  if (w.groesse === "S") {
    return <Zahl label={titel} wert={liste.length} folge={liste.length === 0 ? "alle aktuell" : liste.length === 1 ? "Person" : "Personen"} achtung={liste.length > 0} zeile={zeile} ziel={{ label: "Berichte", oeffnen: zielWennNicht(k, () => k.navigation.zu("tagesberichte")) }} />;
  }
  const { sichtbar, rest } = begrenzt(liste, w.einstellungen.zeilen);
  return (
    <Karte titel={titel} zeile={zeile} link={{ label: "Berichte", ziel: () => k.navigation.zu("tagesberichte") }}>
      {liste.length === 0 ? (
        <p className="zv-rand-leer">Für alle gibt es einen aktuellen Bericht.</p>
      ) : (
        <ul className="zv-aufgaben-kachel-liste">
          {sichtbar.map((b) => (
            <li key={b.klientId}>
              <span className="zv-todo-text">
                <span className="zv-todo-titel">{b.klientName}</span>
                {w.groesse === "L" && (
                  <span className="zv-todo-meta">
                    {b.standortName}, {b.zimmerNummer}
                  </span>
                )}
              </span>
              <span className="zv-todo-frist zv-mono">{b.tageSeitLetztem === null ? "noch nie" : `${b.tageSeitLetztem} ${b.tageSeitLetztem === 1 ? "Tag" : "Tage"}`}</span>
              <button type="button" className="zv-btn zv-btn-sekundaer zv-btn-klein" onClick={() => k.navigation.zu("tagesberichte", { tagesberichtKlientId: b.klientId })}>
                Schreiben
              </button>
            </li>
          ))}
        </ul>
      )}
      <Rest anzahl={rest} ziel={() => k.navigation.zu("tagesberichte")} />
    </Karte>
  );
}

type KuEintrag = NonNullable<DashboardDto["kostenuebersicht"]>[number];
type KuFilter = "alle" | "bald" | "ohne";
const KU_FILTER_LABEL: Record<KuFilter, string> = { alle: "Alle", bald: "Bald endend", ohne: "Ohne" };

/**
 * Ende als Klartext mit Farbe nach Dringlichkeit: Koralle (achtung) fuer
 * "keine" und die letzten 30 Tage -- dieselbe Stufe, ab der auch die
 * Erinnerungsaufgabe dringend wird --, Gelb (frist) bis zur Schwelle.
 */
function KuEnde({ eintrag: e, heute, schwelle }: { eintrag: KuEintrag; heute: string; schwelle: number }) {
  if (e.amt === null) return <span className="zv-pill zv-pill-achtung">keine</span>;
  if (e.von && e.von > heute) return <span className="zv-pill zv-pill-info">beginnt {formatDatum(e.von)}</span>;
  if (e.bis === null || e.tageVerbleibend === null) return <span className="zv-pill">unbefristet</span>;
  const t = e.tageVerbleibend;
  const rest = t === 0 ? "endet heute" : `noch ${t} ${t === 1 ? "Tag" : "Tage"}`;
  const klasse = t <= 30 ? "zv-pill zv-pill-achtung" : t <= schwelle ? "zv-pill zv-pill-frist" : "zv-pill zv-pill-ok";
  return (
    <span className="zv-ku-ende">
      <span className="zv-mono">{formatDatum(e.bis)}</span>
      <span className={klasse}>{rest}</span>
    </span>
  );
}

/**
 * Was das Widget dauerhaft zeigt, steht im Zahnrad (zeigen, schwelleTage);
 * die Knoepfe Alle / Bald endend / Ohne sind nur ein schneller Blick
 * innerhalb davon. Der Server liefert den ganzen Bestand, den die Person
 * ohnehin sehen darf, gefiltert wird hier.
 */
function KostenuebernahmenWidget({ w, titel, zeile, k, d }: PD) {
  const [filter, setFilter] = useState<KuFilter>("alle");
  const schwelle = w.einstellungen.schwelleTage ?? 90;
  const zeigen = new Set(w.einstellungen.zeigen ?? ["bald", "ohne", "laufend"]);
  const istBald = (e: KuEintrag) => e.amt !== null && e.tageVerbleibend !== null && e.tageVerbleibend <= schwelle;
  const istOhne = (e: KuEintrag) => e.amt === null;
  const alle = (d.kostenuebersicht ?? []).filter((e) => zeigen.has("laufend") || (zeigen.has("bald") && istBald(e)) || (zeigen.has("ohne") && istOhne(e)));
  const q = k.suche.trim().toLowerCase();
  const gesucht = q ? alle.filter((e) => [e.klientName, e.amt, e.standortName, e.zimmerNummer].some((t) => t?.toLowerCase().includes(q))) : alle;
  if (w.groesse === "S") {
    const bald = alle.filter(istBald).length;
    const ohne = alle.filter(istOhne).length;
    return (
      <Zahl
        label={titel}
        wert={bald + ohne}
        folge={bald + ohne === 0 ? "nichts zu tun" : [bald ? `${bald} enden bald` : null, ohne ? `${ohne} ohne` : null].filter(Boolean).join(" · ")}
        achtung={bald + ohne > 0}
        zeile={zeile}
        ziel={{ label: "Klient:innen", oeffnen: zielWennNicht(k, () => k.navigation.zu("klienten")) }}
      />
    );
  }
  const anzahl: Record<KuFilter, number> = { alle: gesucht.length, bald: gesucht.filter(istBald).length, ohne: gesucht.filter(istOhne).length };
  const gefiltert = gesucht.filter((e) => (filter === "bald" ? istBald(e) : filter === "ohne" ? istOhne(e) : true));
  const { sichtbar, rest } = begrenzt(gefiltert, w.einstellungen.zeilen);
  const mehrere = w.groesse === "L" && new Set(alle.map((e) => e.standortName).filter(Boolean)).size > 1;
  const oeffnen = (klientId: string) => k.navigation.zu("klienten", { klientId });
  return (
    <Karte
      titel={titel}
      zeile={zeile}
      extra={
        <div className="zv-segmented" role="group" aria-label="Kostenübernahmen filtern">
          {(Object.keys(KU_FILTER_LABEL) as KuFilter[]).map((f) => (
            <button key={f} type="button" className={filter === f ? "active" : ""} aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {KU_FILTER_LABEL[f]} <span className="zv-mono">{anzahl[f]}</span>
            </button>
          ))}
        </div>
      }
    >
      {gefiltert.length === 0 ? (
        <p className="zv-rand-leer">
          {filter === "ohne"
            ? "Alle, die hier wohnen, haben eine Kostenübernahme."
            : filter === "bald"
              ? `Keine Kostenübernahme endet in den nächsten ${schwelle} Tagen.`
              : q
                ? "Nichts gefunden."
                : "Nichts zu zeigen."}
        </p>
      ) : (
        <div
          className="zv-karten-liste"
          style={
            {
              "--zv-liste-spalten": `minmax(0,1.5fr) ${mehrere ? "minmax(0,1.1fr) " : ""}${w.groesse === "L" ? "minmax(0,1.3fr) " : ""}minmax(110px,1fr)`,
            } as CSSProperties
          }
        >
          <div className="zv-liste-kopf">
            <span>Name</span>
            {mehrere && <span>Standort</span>}
            {w.groesse === "L" && <span>Amt</span>}
            <span>Läuft bis</span>
          </div>
          {sichtbar.map((e) => {
            const zimmer = e.zimmerNummer ?? "ohne Zimmer";
            return (
              <div
                key={e.klientId}
                className="zv-info-karte zv-info-karte-klickbar"
                role="button"
                tabIndex={0}
                title="Akte öffnen"
                onClick={() => oeffnen(e.klientId)}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter" || ev.key === " ") {
                    ev.preventDefault();
                    oeffnen(e.klientId);
                  }
                }}
              >
                <span className="zv-liste-zelle-titel">
                  {e.klientName}
                  {!mehrere && <span className="zv-todo-meta zv-ku-zimmer">{zimmer}</span>}
                </span>
                {mehrere && (
                  <span className="zv-liste-zelle" data-label="Standort">
                    {e.standortName ?? "ausgezogen"}
                    {e.standortName && ` · ${zimmer}`}
                  </span>
                )}
                {w.groesse === "L" && (
                  <span className="zv-liste-zelle" data-label="Amt">
                    {e.amt ?? "–"}
                  </span>
                )}
                <span className="zv-liste-zelle" data-label="Läuft bis">
                  <KuEnde eintrag={e} heute={k.heute} schwelle={schwelle} />
                </span>
              </div>
            );
          })}
        </div>
      )}
      <Rest anzahl={rest} />
    </Karte>
  );
}

// ---------------------------------------------------------------------------
// Team
// ---------------------------------------------------------------------------

/**
 * Offene und ueberfaellige Aufgaben je Haus, darunter nach Person. "Ohne
 * Zuweisung" steht mit drin, weil gerade das liegen bleibt. Nur Zahlen und
 * Namen von Mitarbeitenden -- keine Klient:innen, damit die Kachel auch auf
 * einem geteilten Bildschirm nichts preisgibt.
 */
function ImHausWidget({ w, titel, zeile, k }: P) {
  const haeuser = (k.imHaus?.standorte ?? []).filter((h) => imBereich(h.standortId, k.bereich));
  return (
    <Karte titel={titel} zeile={zeile} link={{ label: "Im Team", ziel: () => k.navigation.zu("aufgaben") }}>
      {haeuser.length === 0 ? (
        <p className="zv-rand-leer">Im Haus liegt keine offene Aufgabe.</p>
      ) : (
        <div className="zv-im-haus">
          {haeuser.map((h) => (
            <div key={h.standortId} className="zv-im-haus-spalte">
              <div className="zv-im-haus-kopf">
                <strong>{h.standortName}</strong>
                <span className="zv-todo-meta">
                  {h.offen} offen
                  {h.ueberfaellig > 0 && (
                    <>
                      {" · "}
                      <span className="zv-stat-achtung">{h.ueberfaellig} überfällig</span>
                    </>
                  )}
                </span>
              </div>
              {w.groesse === "L" && (
                <ul className="zv-im-haus-personen">
                  {h.personen.map((p) => (
                    <li key={p.benutzerId ?? "ohne"} data-ohne={p.benutzerId === null || undefined}>
                      <span className="zv-im-haus-name">{p.name}</span>
                      <span className="zv-im-haus-zahl">
                        <span className="zv-mono">{p.offen}</span> offen
                        {p.ueberfaellig > 0 && (
                          <span className="zv-stat-achtung">
                            , <span className="zv-mono">{p.ueberfaellig}</span> überfällig
                          </span>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </Karte>
  );
}

// ---------------------------------------------------------------------------
// Listen aus der Standort-Uebersicht
// ---------------------------------------------------------------------------

function StandortListenWidget({ w, titel, zeile, k }: P) {
  if (!k.standortTeile) {
    return (
      <Karte titel={titel} zeile={zeile}>
        <p className="zv-rand-leer">Wird geladen …</p>
      </Karte>
    );
  }
  const z = filtere(zusammenfuehren(k.standortTeile), k.suche);
  if (w.typ === "hauskasse") {
    if (w.groesse === "S") return <Zahl label={titel} wert={formatBetrag(z.hausSaldoCent)} folge={`Klientengelder: ${formatBetrag(z.klientenSaldoCent)}`} zeile={zeile} ziel={{ label: "Kassenbuch", oeffnen: zielWennNicht(k, () => k.navigation.zu("kassenbuch")) }} />;
    return (
      <Karte titel={titel} zeile={zeile} ganz={!k.bearbeiten} link={{ label: "Kassenbuch", ziel: () => k.navigation.zu("kassenbuch") }}>
        <dl className="zv-hauskasse-zahlen">
          <div>
            <dt>Haus-Kasse</dt>
            <dd className="zv-mono">{formatBetrag(z.hausSaldoCent)}</dd>
          </div>
          <div>
            <dt>Klientengelder</dt>
            <dd className="zv-mono">{formatBetrag(z.klientenSaldoCent)}</dd>
          </div>
        </dl>
        {z.mehrere && (
          <ul className="zv-hauskasse-haeuser">
            {k.standortTeile.map((t) => (
              <li key={t.standort.id}>
                <span>{t.standort.name}</span>
                <span className="zv-mono">{formatBetrag(t.kassenbuch.hausSaldoCent)}</span>
              </li>
            ))}
          </ul>
        )}
      </Karte>
    );
  }
  if (w.typ === "zimmerliste") {
    return (
      <Karte titel={titel} zeile={zeile} link={{ label: "Belegung", ziel: () => k.navigation.belegung(k.seiteStandort) }}>
        {z.zimmer.length === 0 ? (
          <p className="zv-rand-leer">Keine Zimmer.</p>
        ) : (
          <div
            className="zv-karten-liste"
            style={{ "--zv-liste-spalten": `minmax(44px,0.8fr) ${z.mehrere ? "minmax(0,1.2fr) " : ""}minmax(64px,1fr) minmax(0,1.6fr) minmax(52px,0.9fr)` } as CSSProperties}
          >
            <div className="zv-liste-kopf">
              <span>Zimmer</span>
              {z.mehrere && <span>Standort</span>}
              <span>Etage</span>
              <span>Bewohner:innen</span>
              <span>Belegung</span>
            </div>
            {z.zimmer.map((r) => {
              const belegt = r.bewohner.length;
              const pill = belegt === 0 ? "zv-pill-zugeordnet" : belegt >= r.kapazitaet ? "zv-pill-vergeben" : "zv-pill-teilweise";
              return (
                <div key={r.id} className="zv-info-karte">
                  <span className="zv-liste-zelle-titel zv-mono">{r.nummer}</span>
                  {z.mehrere && (
                    <span className="zv-liste-zelle" data-label="Standort">
                      {r.standort}
                    </span>
                  )}
                  <span className="zv-liste-zelle" data-label="Etage">
                    {r.etage || "–"}
                  </span>
                  <span className="zv-liste-zelle" data-label="Bewohner:innen">
                    {belegt === 0 ? "frei" : r.bewohner.map((b) => b.name).join(", ")}
                  </span>
                  <span className="zv-liste-zelle" data-label="Belegung">
                    <span className={`zv-pill ${pill}`}>
                      {belegt} / {r.kapazitaet}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </Karte>
    );
  }
  if (w.typ === "klientenliste") {
    return (
      <Karte titel={titel} zeile={zeile} link={{ label: "Öffnen", ziel: () => k.navigation.zu("klienten") }}>
        {z.klienten.length === 0 ? (
          <p className="zv-rand-leer">Zurzeit wohnt hier niemand.</p>
        ) : (
          <div
            className="zv-karten-liste"
            style={{ "--zv-liste-spalten": `minmax(0,1.6fr) ${z.mehrere ? "minmax(0,1.2fr) " : ""}minmax(44px,0.7fr) minmax(0,1.2fr) minmax(80px,1fr)` } as CSSProperties}
          >
            <div className="zv-liste-kopf">
              <span>Name</span>
              {z.mehrere && <span>Standort</span>}
              <span>Zimmer</span>
              <span>Aktenzeichen</span>
              <span>Einzug</span>
            </div>
            {z.klienten.map((r) => (
              <div
                key={r.id}
                className="zv-info-karte zv-info-karte-klickbar"
                role="button"
                tabIndex={0}
                title="Akte öffnen"
                onClick={() => k.navigation.zu("klienten", { klientId: r.id })}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter" || ev.key === " ") {
                    ev.preventDefault();
                    k.navigation.zu("klienten", { klientId: r.id });
                  }
                }}
              >
                <span className="zv-liste-zelle-titel">{r.name}</span>
                {z.mehrere && (
                  <span className="zv-liste-zelle" data-label="Standort">
                    {r.standort}
                  </span>
                )}
                <span className="zv-liste-zelle" data-label="Zimmer">
                  {r.zimmerNummer}
                </span>
                <span className="zv-liste-zelle" data-label="Aktenzeichen">
                  {r.aktenzeichen ?? "–"}
                </span>
                <span className="zv-liste-zelle" data-label="Einzug">
                  {formatDatum(r.einzug)}
                </span>
              </div>
            ))}
          </div>
        )}
      </Karte>
    );
  }
  // Letzte Buchungen
  const { sichtbar, rest } = begrenzt(z.buchungen, w.einstellungen.zeilen);
  return (
    <Karte titel={titel} zeile={zeile} link={{ label: "Kassenbuch", ziel: () => k.navigation.zu("kassenbuch") }}>
      {z.buchungen.length === 0 ? (
        <p className="zv-rand-leer">Noch keine Buchungen.</p>
      ) : (
        <div
          className="zv-karten-liste"
          style={{ "--zv-liste-spalten": `minmax(84px,0.8fr) ${z.mehrere ? "minmax(0,1fr) " : ""}minmax(0,1.2fr) minmax(0,1.6fr) minmax(70px,0.9fr)` } as CSSProperties}
        >
          <div className="zv-liste-kopf">
            <span>Datum</span>
            {z.mehrere && <span>Standort</span>}
            <span>Für</span>
            <span>Art / Zweck</span>
            <span>Betrag</span>
          </div>
          {sichtbar.map((b) => (
            <div key={b.id} className="zv-info-karte">
              <span className="zv-liste-zelle-titel">{formatDatum(b.datum)}</span>
              {z.mehrere && (
                <span className="zv-liste-zelle" data-label="Standort">
                  {b.standort}
                </span>
              )}
              <span className="zv-liste-zelle" data-label="Für">
                {b.klientName ?? "Haus"}
              </span>
              <span className="zv-liste-zelle" data-label="Art / Zweck">
                {b.typBezeichnung}
                {b.verwendungszweck && ` · ${b.verwendungszweck}`}
              </span>
              <span className="zv-liste-zelle zv-num" data-label="Betrag">
                {formatBetrag(b.betragCent)}
              </span>
            </div>
          ))}
        </div>
      )}
      <Rest anzahl={rest} ziel={() => k.navigation.zu("kassenbuch")} />
    </Karte>
  );
}
