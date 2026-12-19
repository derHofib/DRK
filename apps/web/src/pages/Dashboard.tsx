import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DIENST_LABEL,
  diagrammVorgabe,
  dienstNachUhrzeit,
  widgetEinstellungText,
  type AufgabenImHausDto,
  type AufgabenZaehlerDto,
  type FreigabeDto,
  type StandortDto,
  type StandortSichtDto,
  type StandortUebersichtDto,
  type StartseiteDatenDto,
  type StartseiteDto,
  type StartseiteWidget,
  type StartseiteWidgetTyp,
  type TerminDto,
} from "@zimmerakte/shared";
import { SichtHinweis } from "../components/StandortSicht";
import { useFreigabeOeffnen } from "../components/FreigabeOeffnen";
import { api } from "../api/client";
import { KachelRaster, type KachelDef } from "../components/KachelRaster";
import { Leerzustand } from "../components/Leerzustand";
import { Seitenpanel } from "../components/Seitenpanel";
import { Filterleiste, StandortFilter } from "../components/Listenfilter";
import { IAnpassen, IBestaetigen, IFehler, ILeerAufgaben, INeu, ISuche, IZuruecksetzen } from "../components/icons";
import { kontextzeile, lokalesDatum } from "../format";
import {
  alteAnpassung,
  geordnet,
  grenzen,
  groesseSetzen,
  handyNormalisieren,
  handyVerschieben,
  platzUebernehmen,
  uebernommenKey,
  vorlageFuer,
  widgetAnhaengen,
} from "../dashboard/startseite";
import { WidgetInhalt, widgetTitel, type WidgetKontext } from "../dashboard/widgets";
import { HandyListe, WidgetEinstellungenPanel, WidgetGalerie, WidgetLeiste } from "../dashboard/WidgetAnpassen";
import type { Tab } from "../navigation";

/**
 * Der Standort-Filter oben ist eine Ansicht, keine Einstellung: er bleibt
 * je Geraet im localStorage. Widgets auf "Wie die Seite" folgen ihm.
 * Eine gespeicherte ID, die es nicht mehr gibt, faellt still auf "Alle" zurueck.
 */
const STANDORT_AUSWAHL_KEY = "zimmerakte_dashboard_standort";

function geleseneStandortAuswahl(): string | null {
  try {
    return localStorage.getItem(STANDORT_AUSWAHL_KEY);
  } catch {
    return null;
  }
}

function standortAuswahlSpeichern(standortId: string | null): void {
  try {
    if (standortId) localStorage.setItem(STANDORT_AUSWAHL_KEY, standortId);
    else localStorage.removeItem(STANDORT_AUSWAHL_KEY);
  } catch {
    // Nicht speichern zu koennen darf das Umschalten nicht verhindern.
  }
}

export interface DashboardNavigation {
  zu: (
    ziel: Tab,
    extra?: { klientId?: string; kassenbuchKlientId?: string; neueBuchung?: boolean; tagesberichtKlientId?: string },
  ) => void;
  suche: () => void;
  /** Belegung eines Standorts oeffnen; null = zuletzt gewaehlter/erster. */
  belegung: (standortId: string | null) => void;
}

/** Widgets, deren Daten der Browser ueber die Listen je Standort holt. */
const STANDORT_LISTEN: StartseiteWidgetTyp[] = ["zimmerliste", "klientenliste", "hauskasse", "letzteBuchungen"];

function bereichVon(w: StartseiteWidget, seiteStandort: string | null, standorte: StandortDto[]): string[] | null {
  const s = w.einstellungen.standort;
  const modus = s?.modus ?? "seite";
  if (modus === "seite") return seiteStandort ? [seiteStandort] : null;
  if (modus === "alle") return null;
  return (s?.ids ?? []).filter((id) => standorte.some((x) => x.id === id));
}

type Panel = { art: "galerie" } | { art: "einstellungen"; id: string } | null;

/**
 * "Heute": eine Seite aus Widgets, je Konto gespeichert (Konzept Dashboard,
 * 06.12.2026, Stufe 1). Die Auswahl, Anordnung und Daten-Einstellungen
 * liegen am Konto (GET/PUT /startseite) und gelten damit auf jedem Geraet;
 * angepasst wird in einem eigenen Bearbeiten-Modus mit "Fertig" und
 * "Abbrechen", damit im Alltag nichts aus Versehen verrutscht.
 */
export function Dashboard({
  navigation,
  nutzerId,
  sicht = null,
  aufgabenZaehler,
}: {
  navigation: DashboardNavigation;
  nutzerId: string;
  /** Dieselben Zahlen wie am Menuepunkt "Aufgaben" (Shell laedt sie einmal). */
  aufgabenZaehler?: AufgabenZaehlerDto;
  /** Eigene Standort-Sicht: Hinweis bei Vertretung oder ohne Standort (Migration 0084). */
  sicht?: StandortSichtDto | null;
}) {
  const [seite, setSeite] = useState<StartseiteDto | null>(null);
  const [entwurf, setEntwurf] = useState<StartseiteWidget[] | null>(null);
  // "Auf Vorlage zuruecksetzen" gewaehlt und danach nichts mehr geaendert:
  // dann loescht "Fertig" die eigene Seite, statt die Vorlage als eigene zu
  // speichern -- so bekommt das Konto spaetere Verbesserungen der Vorlage.
  const [vorlageGewaehlt, setVorlageGewaehlt] = useState(false);
  const [speichert, setSpeichert] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [daten, setDaten] = useState<StartseiteDatenDto | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [standorte, setStandorte] = useState<StandortDto[]>([]);
  const [standortAuswahl, setStandortAuswahl] = useState<string | null>(() => geleseneStandortAuswahl());
  const [standorteBereit, setStandorteBereit] = useState(false);
  const [wirdGeladen, setWirdGeladen] = useState(false);
  const [termine, setTermine] = useState<TerminDto[]>([]);
  const [ichId, setIchId] = useState<string | null>(null);
  const [neuOffen, setNeuOffen] = useState(false);
  const neuRef = useRef<HTMLDivElement>(null);
  const [jetzt, setJetzt] = useState(() => new Date());
  const [standortTeile, setStandortTeile] = useState<Record<string, StandortUebersichtDto> | null>(null);
  const [suche, setSuche] = useState("");
  const [freigaben, setFreigaben] = useState<FreigabeDto[] | null>(null);
  const [imHaus, setImHaus] = useState<AufgabenImHausDto | null>(null);
  const [ladeZaehler, setLadeZaehler] = useState(0);

  const bearbeiten = entwurf !== null;
  const widgets = entwurf ?? seite?.widgets ?? [];

  // Seite laden; beim ersten Mal die fruehere Anpassung aus dem Browser
  // uebernehmen (dashboard/startseite.ts, alteAnpassung).
  useEffect(() => {
    let aktiv = true;
    (async () => {
      try {
        let s = await api.startseite();
        const bekannt = nutzerId !== "unbekannt";
        let schonUebernommen = true;
        try {
          schonUebernommen = !bekannt || localStorage.getItem(uebernommenKey(nutzerId)) !== null;
        } catch {
          // Ohne Speicher gibt es auch nichts zu uebernehmen.
        }
        if (!s.angepasst && !schonUebernommen) {
          const alt = alteAnpassung(nutzerId, s.verfuegbar);
          if (alt) s = await api.startseiteSpeichern(alt);
        }
        if (bekannt) {
          try {
            localStorage.setItem(uebernommenKey(nutzerId), "1");
          } catch {
            // egal
          }
        }
        if (aktiv) setSeite(s);
      } catch (err) {
        if (aktiv) setFehler((err as Error).message);
      }
    })();
    return () => {
      aktiv = false;
    };
  }, [nutzerId]);

  useEffect(() => {
    api
      .standorteListe()
      .then((liste) => {
        const aktive = liste.filter((s) => s.aktiv);
        setStandorte(aktive);
        setStandortAuswahl((vorher) => (vorher && !aktive.some((s) => s.id === vorher) ? null : vorher));
      })
      .catch((err) => setFehler(err.message))
      .finally(() => setStandorteBereit(true));
    api.benutzerIch().then((b) => setIchId(b.id)).catch(() => {});
    // Minutentakt reicht, um "naechster Termin" und die Kontextzeile
    // nachzufuehren, ohne bei jedem Tick Daten nachzuladen.
    const takt = window.setInterval(() => setJetzt(new Date()), 60_000);
    return () => window.clearInterval(takt);
  }, []);

  const neuLaden = useCallback(() => setLadeZaehler((n) => n + 1), []);

  // Server-Daten: nur fuer die gespeicherte Seite (der Server liest die
  // Einstellungen aus der Datenbank, nicht aus der Anfrage).
  const gespeichertSchluessel = seite ? JSON.stringify(seite.widgets) : null;
  useEffect(() => {
    if (!standorteBereit || gespeichertSchluessel === null) return;
    let aktiv = true;
    setWirdGeladen(true);
    api
      .startseiteDaten(standortAuswahl ?? undefined)
      .then((d) => {
        if (!aktiv) return;
        setDaten(d);
        setFehler(null);
      })
      .catch((err) => aktiv && setFehler(err.message))
      .finally(() => aktiv && setWirdGeladen(false));
    return () => {
      aktiv = false;
    };
  }, [standorteBereit, gespeichertSchluessel, standortAuswahl, ladeZaehler]);

  // Was ueber eigene Schnittstellen kommt, nur laden, wenn ein Widget es
  // braucht -- auch im Entwurf, damit ein neu hinzugefuegtes gleich etwas zeigt.
  const brauchtFreigaben = widgets.some((w) => w.typ === "freigaben" || (w.typ === "zuErledigen" && (w.einstellungen.quellen ?? ["freigaben"]).includes("freigaben")));
  const brauchtImHaus = widgets.some((w) => w.typ === "aufgabenImHaus");
  const termineTage = Math.max(0, ...widgets.filter((w) => w.typ === "termine").map((w) => ({ heute: 1, morgen: 2, woche: 7 })[w.einstellungen.zeitraum ?? "heute"]));
  const listenIds = useMemo(() => {
    const ids = new Set<string>();
    for (const w of widgets) {
      if (!STANDORT_LISTEN.includes(w.typ)) continue;
      const b = bereichVon(w, standortAuswahl, standorte);
      for (const id of b ?? standorte.map((s) => s.id)) ids.add(id);
    }
    return [...ids].sort().join(",");
  }, [widgets, standortAuswahl, standorte]);

  useEffect(() => {
    if (!brauchtFreigaben) return;
    // Eigene Anfrage: sie haengt am Organigramm (wer ist hier Leitung?) und
    // darf "Heute" nicht mit einem Fehler leeren -- ohne sie fehlen nur diese Eintraege.
    api
      .freigaben()
      .then(setFreigaben)
      .catch(() => setFreigaben([]));
  }, [brauchtFreigaben, ladeZaehler]);

  useEffect(() => {
    if (!brauchtImHaus) return;
    api
      .aufgabenImHaus()
      .then(setImHaus)
      .catch(() => setImHaus(null));
  }, [brauchtImHaus, ladeZaehler]);

  useEffect(() => {
    if (termineTage === 0) return;
    // Einen Tag Puffer beidseitig: Zeitpunkt-Termine sind UTC gespeichert,
    // "heute" ist lokal (gleiches Vorgehen wie in Kalender.tsx).
    const h = new Date();
    const von = new Date(h.getFullYear(), h.getMonth(), h.getDate() - 1);
    const bis = new Date(h.getFullYear(), h.getMonth(), h.getDate() + termineTage);
    api
      .termine(lokalesDatum(von), lokalesDatum(bis))
      .then(setTermine)
      .catch(() => setTermine([]));
  }, [termineTage, ladeZaehler]);

  useEffect(() => {
    if (!listenIds) return;
    let aktiv = true;
    // allSettled: ein Haus, dessen Uebersicht fehlschlaegt (Recht, Sicht),
    // laesst die anderen trotzdem erscheinen.
    Promise.allSettled(listenIds.split(",").map((id) => api.standortUebersicht(id))).then((ergebnisse) => {
      if (!aktiv) return;
      const teile: Record<string, StandortUebersichtDto> = {};
      for (const e of ergebnisse) if (e.status === "fulfilled") teile[e.value.standort.id] = e.value;
      setStandortTeile(teile);
    });
    return () => {
      aktiv = false;
    };
  }, [listenIds, ladeZaehler]);

  const { oeffnen: freigabeOeffnen, dialog: unterschriftDialog } = useFreigabeOeffnen(navigation, neuLaden);

  useEffect(() => {
    if (!neuOffen) return;
    function aussen(e: MouseEvent) {
      if (neuRef.current && !neuRef.current.contains(e.target as Node)) setNeuOffen(false);
    }
    function esc(e: KeyboardEvent) {
      if (e.key === "Escape") setNeuOffen(false);
    }
    document.addEventListener("mousedown", aussen);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", aussen);
      document.removeEventListener("keydown", esc);
    };
  }, [neuOffen]);

  function standortWaehlen(id: string | null) {
    setStandortAuswahl(id);
    standortAuswahlSpeichern(id);
  }

  // --- Bearbeiten ----------------------------------------------------------

  function entwurfAendern(naechste: StartseiteWidget[]) {
    setEntwurf(naechste);
    setVorlageGewaehlt(false);
  }

  function bearbeitenStarten() {
    if (!seite) return;
    setEntwurf(seite.widgets);
    setVorlageGewaehlt(false);
  }

  function abbrechen() {
    setEntwurf(null);
    setPanel(null);
    setVorlageGewaehlt(false);
  }

  async function fertig() {
    if (!entwurf) return;
    setSpeichert(true);
    try {
      const s = vorlageGewaehlt ? await api.startseiteZuruecksetzen() : await api.startseiteSpeichern(handyNormalisieren(entwurf));
      setSeite(s);
      setEntwurf(null);
      setPanel(null);
      setVorlageGewaehlt(false);
      setFehler(null);
    } catch (err) {
      setFehler((err as Error).message);
    } finally {
      setSpeichert(false);
    }
  }

  function aufVorlage() {
    if (!seite) return;
    setEntwurf(vorlageFuer(seite.verfuegbar));
    setVorlageGewaehlt(true);
    setPanel(null);
  }

  function entfernen(id: string) {
    entwurfAendern(geordnet((entwurf ?? []).filter((w) => w.id !== id)));
    if (panel?.art === "einstellungen" && panel.id === id) setPanel(null);
  }

  function hinzufuegen(typ: StartseiteWidgetTyp) {
    const vorher = entwurf ?? [];
    // Ein Diagramm braucht eine Kennzahl: die erste, die das Konto sehen darf,
    // und gleich das Zahnrad dazu -- "Auslastung als Linie" ist selten genau
    // das, was jemand wollte.
    const kennzahl = seite?.kennzahlen[0];
    const einstellungen = typ === "diagramm" && kennzahl ? { diagramm: diagrammVorgabe(kennzahl) } : undefined;
    const naechste = geordnet(widgetAnhaengen(vorher, typ, einstellungen));
    entwurfAendern(naechste);
    // Gleich nach unten zum neuen Widget, sonst sieht man auf einer langen
    // Seite nicht, dass etwas passiert ist.
    const neu = naechste.find((w) => !vorher.some((v) => v.id === w.id));
    if (neu && typ === "diagramm") window.setTimeout(() => setPanel({ art: "einstellungen", id: neu.id }), 0);
    if (neu) {
      window.setTimeout(() => document.querySelector(`[data-kachel="${neu.id}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 50);
    }
  }

  const heute = lokalesDatum(jetzt);
  const standortName = (id: string) => standorte.find((s) => s.id === id)?.name;

  const kontextFuer = (w: StartseiteWidget): WidgetKontext => {
    const bereich = bereichVon(w, standortAuswahl, standorte);
    const ids = bereich ?? standorte.map((s) => s.id);
    return {
      daten: daten?.widgets[w.id],
      bereich,
      freigaben,
      termine,
      imHaus,
      standortTeile: standortTeile ? ids.map((id) => standortTeile[id]).filter((t): t is StandortUebersichtDto => !!t) : null,
      aufgabenZaehler,
      heute,
      jetzt,
      suche,
      ichId,
      seiteStandort: standortAuswahl,
      bearbeiten,
      navigation,
      neuLaden,
      freigabeOeffnen,
      fehler: setFehler,
    };
  };

  const kacheln: KachelDef[] = widgets.map((w) => ({
    id: w.id,
    titel: widgetTitel(w),
    platz: { x: w.x, y: w.y, w: w.w, h: w.h },
    ...grenzen(w.typ),
    art: w.typ === "ueberschrift" ? "abschnitt" : undefined,
    handy: w.handy,
    halbAufHandy: w.groesse === "S",
    werkzeuge: bearbeiten ? (
      <WidgetLeiste
        widget={w}
        onGroesse={(g) => entwurfAendern(groesseSetzen(entwurf ?? [], w.id, g))}
        onEinstellungen={() => setPanel({ art: "einstellungen", id: w.id })}
        onEntfernen={() => entfernen(w.id)}
      />
    ) : undefined,
    inhalt: <WidgetInhalt key={w.id} widget={w} zeile={widgetEinstellungText(w, standortName)} k={kontextFuer(w)} />,
  }));

  const einstellungsWidget = panel?.art === "einstellungen" ? widgets.find((w) => w.id === panel.id) : undefined;

  const neuEintraege: { label: string; ausfuehren: () => void }[] = [
    { label: "Neue Buchung", ausfuehren: () => navigation.zu("kassenbuch", { neueBuchung: true }) },
    { label: "Tagesbericht schreiben", ausfuehren: () => navigation.zu("tagesberichte") },
    { label: "Aufgabe anlegen", ausfuehren: () => navigation.zu("aufgaben") },
    { label: "Termin anlegen", ausfuehren: () => navigation.zu("kalender") },
  ];

  return (
    <div>
      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler">
          <IFehler />
          {fehler}
        </div>
      )}
      <SichtHinweis sicht={sicht} />

      <div className="zv-seiten-kopf">
        <div>
          <p className="zv-kontextzeile">{kontextzeile(jetzt, DIENST_LABEL[dienstNachUhrzeit(jetzt)])}</p>
          <h2>Heute im Haus</h2>
        </div>
        {!bearbeiten && (
          <div className="zv-kopf-aktionen">
            <button type="button" className="zv-suchfeld" onClick={navigation.suche} aria-label="Suchen oder Befehl ausführen">
              <ISuche />
              <span>Suchen …</span>
              <kbd className="zv-mono">Strg K</kbd>
            </button>
            <button type="button" className="zv-btn zv-btn-sekundaer" onClick={bearbeitenStarten} disabled={!seite}>
              <IAnpassen />
              Anpassen
            </button>
            <div className="zv-neu-menue" ref={neuRef}>
              <button type="button" className="zv-btn" aria-haspopup="menu" aria-expanded={neuOffen} onClick={() => setNeuOffen((o) => !o)}>
                <INeu />
                Neu
              </button>
              {neuOffen && (
                <div className="zv-neu-liste" role="menu">
                  {neuEintraege.map((n) => (
                    <button
                      key={n.label}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setNeuOffen(false);
                        n.ausfuehren();
                      }}
                    >
                      {n.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {bearbeiten && (
        <div className="zv-startseite-leiste" role="toolbar" aria-label="Startseite bearbeiten">
          <p className="zv-startseite-hinweis">
            <strong>Bearbeiten</strong>
            <span className="zv-sub">
              {" "}
              · {entwurf.length} von 24 Widgets.{" "}
              <span className="zv-nur-rechner">Am Griff verschieben, an der Ecke oder mit S, M, L die Größe ändern.</span>
              <span className="zv-nur-handy">Die Reihenfolge hier gilt nur auf dem Handy.</span>
            </span>
          </p>
          <div className="zv-kopf-aktionen">
            <button type="button" className="zv-btn zv-btn-sekundaer" onClick={() => setPanel({ art: "galerie" })}>
              <INeu />
              Widget hinzufügen
            </button>
            <button type="button" className="zv-btn zv-btn-still" onClick={aufVorlage} disabled={vorlageGewaehlt}>
              <IZuruecksetzen />
              Auf Vorlage zurücksetzen
            </button>
            <button type="button" className="zv-btn zv-btn-sekundaer" onClick={abbrechen} disabled={speichert}>
              Abbrechen
            </button>
            <button type="button" className="zv-btn" onClick={() => void fertig()} disabled={speichert}>
              <IBestaetigen />
              {speichert ? "Speichert …" : "Fertig"}
            </button>
          </div>
        </div>
      )}

      {!bearbeiten && (
        <Filterleiste
          ariaLabel="Heute filtern"
          suche={{ wert: suche, onChange: setSuche, placeholder: "Zimmer, Klient:in, Buchung…", ariaLabel: "Listen auf Heute durchsuchen" }}
          aktiv={standortAuswahl !== null || suche.trim() !== ""}
          onZuruecksetzen={() => {
            standortWaehlen(null);
            setSuche("");
          }}
        >
          <StandortFilter standorte={standorte} gewaehlt={standortAuswahl} onWaehlen={standortWaehlen} />
        </Filterleiste>
      )}

      {bearbeiten && (
        <HandyListe
          widgets={entwurf}
          onHoch={(id) => entwurfAendern(handyVerschieben(entwurf, id, -1))}
          onRunter={(id) => entwurfAendern(handyVerschieben(entwurf, id, 1))}
          onGroesse={(id, g) => entwurfAendern(groesseSetzen(entwurf, id, g))}
          onEinstellungen={(id) => setPanel({ art: "einstellungen", id })}
          onEntfernen={entfernen}
          onHinzufuegen={() => setPanel({ art: "galerie" })}
        />
      )}

      {seite && widgets.length === 0 && (
        <Leerzustand
          icon={ILeerAufgaben}
          aktion={
            <button type="button" className="zv-btn zv-btn-sekundaer" onClick={() => (bearbeiten ? setPanel({ art: "galerie" }) : bearbeitenStarten())}>
              Widget hinzufügen
            </button>
          }
        >
          Auf Ihrer Startseite steht noch kein Widget.
        </Leerzustand>
      )}

      {seite && widgets.length > 0 && (
        <div className={`zv-heute${bearbeiten ? " zv-heute-bearbeiten" : ""}`} style={{ opacity: wirdGeladen && !bearbeiten ? 0.6 : 1 }}>
          <KachelRaster
            kacheln={kacheln}
            bearbeiten={bearbeiten}
            onAendern={(plaetze, geaendert) => entwurfAendern(platzUebernehmen(entwurf ?? [], plaetze, geaendert))}
          />
        </div>
      )}

      <Seitenpanel offen={panel !== null && bearbeiten} onSchliessen={() => setPanel(null)} label={panel?.art === "galerie" ? "Widget hinzufügen" : "Widget einstellen"}>
        {panel?.art === "galerie" && seite && entwurf && (
          <WidgetGalerie
            verfuegbar={seite.verfuegbar}
            widgets={entwurf}
            onHinzufuegen={(typ) => {
              hinzufuegen(typ);
              setPanel(null);
            }}
          />
        )}
        {einstellungsWidget && seite && (
          <WidgetEinstellungenPanel
            key={einstellungsWidget.id}
            widget={einstellungsWidget}
            standorte={standorte}
            verfuegbar={seite.verfuegbar}
            kennzahlen={seite.kennzahlen}
            jePerson={seite.jePerson}
            onAendern={(einstellungen) => entwurfAendern((entwurf ?? []).map((w) => (w.id === einstellungsWidget.id ? { ...w, einstellungen } : w)))}
          />
        )}
      </Seitenpanel>
      {unterschriftDialog}
    </div>
  );
}
