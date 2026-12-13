import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import type { AufgabeDto, AufgabePrioritaet, AufgabenAnsicht, AufgabenZaehlerDto, BenutzerListEintragDto, FreigabeArt, FreigabeDto } from "@zimmerakte/shared";
import { AUFGABE_PRIORITAET_LABEL, FREIGABE_ART_LABEL } from "@zimmerakte/shared";
import { api, tokenBenutzerId } from "../api/client";
import { AufgabeZeile, aufgabeSpalten } from "../components/AufgabeZeile";
import { Filterleiste, OptionenFilter, trifftSuche } from "../components/Listenfilter";
import { Leerzustand } from "../components/Leerzustand";
import { AufgabeFormular } from "../components/AufgabeFormular";
import { Reiterleiste, reiterPanelProps } from "../components/Reiterleiste";
import { FREIGABE_AKTION_LABEL, useFreigabeOeffnen, type FreigabeNavigation } from "../components/FreigabeOeffnen";
import { meldeAufgabenGeaendert } from "../aufgabenZaehler";
import { formatDatum, heuteBerlin } from "../format";
import { IFehler, IFreigabe, IGenehmigen, ILeerAufgaben, ILeerFreigaben, INeu, IPerson, IPrioritaetHoch, IStandort } from "../components/icons";

/**
 * Sonntag der laufenden Woche (ISO-Woche startet Montag) -- alles bis
 * einschliesslich diesem Datum faellt unter "diese Woche", alles danach
 * unter "später". Die Vorgabe nennt nur vier Gruppen (überfällig/heute/
 * diese Woche/ohne Termin) -- "später" kommt bewusst dazu, damit eine
 * Aufgabe mit fernem Fälligkeitsdatum nicht kommentarlos verschwindet.
 */
function endeDieserWoche(heuteStr: string): string {
  // Kalenderrechnung in UTC auf dem Berliner Datum: toISOString() auf
  // "jetzt" lieferte zwischen 0 und 1/2 Uhr Berliner Zeit noch gestern --
  // eine heute faellige Aufgabe stand dann unter "Diese Woche" und die
  // Gruppen passten nicht zu den Zahlen vom Server (gesehen 05.12.2026).
  const [j, m, t] = heuteStr.split("-").map(Number);
  const heute = new Date(Date.UTC(j, m - 1, t));
  const wochentag = heute.getUTCDay(); // 0 = Sonntag .. 6 = Samstag
  heute.setUTCDate(heute.getUTCDate() + (wochentag === 0 ? 0 : 7 - wochentag));
  return heute.toISOString().slice(0, 10);
}

function gruppiere(aufgaben: AufgabeDto[]) {
  const heuteStr = heuteBerlin();
  const wochenEnde = endeDieserWoche(heuteStr);
  const gruppen: Record<"ueberfaellig" | "heute" | "dieseWoche" | "spaeter" | "ohneTermin", AufgabeDto[]> = {
    ueberfaellig: [],
    heute: [],
    dieseWoche: [],
    spaeter: [],
    ohneTermin: [],
  };
  for (const a of aufgaben) {
    if (!a.faelligAm) gruppen.ohneTermin.push(a);
    else if (a.faelligAm < heuteStr) gruppen.ueberfaellig.push(a);
    else if (a.faelligAm === heuteStr) gruppen.heute.push(a);
    else if (a.faelligAm <= wochenEnde) gruppen.dieseWoche.push(a);
    else gruppen.spaeter.push(a);
  }
  return gruppen;
}

const GRUPPEN_LABEL = {
  ueberfaellig: "Überfällig",
  heute: "Heute",
  dieseWoche: "Diese Woche",
  spaeter: "Später",
  ohneTermin: "Ohne Termin",
} as const;

type AufgabenSortierung = "faellig" | "prioritaet" | "titel";
const AUFGABEN_SORTIERUNG_LABEL: Record<AufgabenSortierung, string> = {
  faellig: "Fälligkeit",
  prioritaet: "Priorität",
  titel: "Titel A–Z",
};
const PRIO_RANG: Record<AufgabePrioritaet, number> = { hoch: 0, normal: 1, niedrig: 2 };

type AufgabenReiter = "meine" | "topf" | "freigaben" | "team" | "erledigt";

/** Erledigtes reicht 30 Tage zurueck: genug fuer "war das schon?", ohne ein Archiv zu werden. */
const ERLEDIGT_TAGE = 30;

const LEER_TEXT: Record<Exclude<AufgabenReiter, "freigaben">, string> = {
  meine: "Keine offenen Aufgaben für Sie.",
  topf: "Im Topf liegt gerade nichts. Hier erscheint, was die Leitung für das ganze Haus einstellt.",
  team: "Im Team ist gerade nichts offen, was nicht schon jemandem gehört.",
  erledigt: `In den letzten ${ERLEDIGT_TAGE} Tagen wurde nichts erledigt.`,
};

function vorTagen(tage: number): string {
  const [j, m, t] = heuteBerlin().split("-").map(Number);
  return new Date(Date.UTC(j, m - 1, t - tage)).toISOString().slice(0, 10);
}

/** Ohne Navigation (Tests, eingebettete Nutzung) fuehren Freigaben nirgendwohin. */
const OHNE_NAVIGATION: FreigabeNavigation = { zu: () => {}, belegung: () => {} };

export function Aufgaben({
  navigation = OHNE_NAVIGATION,
  zaehler,
}: {
  navigation?: FreigabeNavigation;
  /** Zahlen fuer die Reiter, dieselben wie am Menuepunkt (Shell). */
  zaehler?: AufgabenZaehlerDto;
}) {
  const benutzerId = tokenBenutzerId();
  const [reiter, setReiter] = useState<AufgabenReiter>("meine");
  const [aufgaben, setAufgaben] = useState<AufgabeDto[]>([]);
  const [freigaben, setFreigaben] = useState<FreigabeDto[]>([]);
  const [geladen, setGeladen] = useState(false);
  const [benutzerListe, setBenutzerListe] = useState<BenutzerListEintragDto[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [formularOffen, setFormularOffen] = useState(false);
  /** Nach "Übernehmen": kurz bestätigen, mit Rückgängig (zurück in den Topf). */
  const [uebernommenHinweis, setUebernommenHinweis] = useState<{ id: string; titel: string } | null>(null);

  const laden = useCallback(() => {
    if (reiter === "freigaben") {
      api
        .freigaben()
        .then((f) => {
          setFreigaben(f);
          setGeladen(true);
        })
        .catch((err) => setFehler(err.message));
      return;
    }
    const ansicht: AufgabenAnsicht = reiter;
    api
      .aufgabenListe(ansicht === "erledigt" ? { ansicht, erledigtSeit: vorTagen(ERLEDIGT_TAGE) } : { ansicht, offen: true })
      .then((a) => {
        setAufgaben(a);
        setGeladen(true);
      })
      .catch((err) => setFehler(err.message));
  }, [reiter]);

  useEffect(() => {
    setGeladen(false);
    laden();
  }, [laden]);

  useEffect(() => {
    api.benutzerListe().then(setBenutzerListe).catch(() => {});
  }, []);

  const nachUnterschrift = useCallback(() => laden(), [laden]);
  const { oeffnen: freigabeOeffnen, dialog: unterschriftDialog } = useFreigabeOeffnen(navigation, nachUnterschrift);

  async function ausfuehren(aktion: () => Promise<unknown>, fehlerText: string) {
    setFehler(null);
    try {
      await aktion();
      meldeAufgabenGeaendert();
      laden();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : fehlerText);
    }
  }

  const [suche, setSuche] = useState("");
  const [prioFilter, setPrioFilter] = useState("");
  const [zustaendigFilter, setZustaendigFilter] = useState("");
  // "" = alle, "persoenlich" oder eine Einrichtungs-ID (alle Ebenen darin).
  const [ortFilter, setOrtFilter] = useState("");
  const [sortierung, setSortierung] = useState<AufgabenSortierung>("faellig");
  const [artFilter, setArtFilter] = useState("");

  const sichtbar = useMemo(() => {
    const nachFaellig = (a: AufgabeDto, b: AufgabeDto) => (a.faelligAm ?? "9999").localeCompare(b.faelligAm ?? "9999");
    const gefiltert = aufgaben.filter(
      (a) =>
        (!prioFilter || a.prioritaet === prioFilter) &&
        (!zustaendigFilter || a.zustaendige.some((p) => p.id === zustaendigFilter)) &&
        (!ortFilter || (ortFilter === "persoenlich" ? a.bezug === "persoenlich" : a.standortId === ortFilter)) &&
        trifftSuche(suche, [
          a.titel,
          a.beschreibung,
          a.zimmerNummer,
          a.raumName,
          a.standortName,
          a.klientName,
          a.erstelltVonName,
          a.regelName,
          ...a.zustaendige.map((p) => p.name),
        ]),
    );
    // Erledigt bleibt in der Reihenfolge des Servers (zuletzt erledigt zuerst).
    if (reiter === "erledigt") return gefiltert;
    return gefiltert.sort((a, b) => {
      switch (sortierung) {
        case "faellig":
          return nachFaellig(a, b) || PRIO_RANG[a.prioritaet] - PRIO_RANG[b.prioritaet];
        case "prioritaet":
          return PRIO_RANG[a.prioritaet] - PRIO_RANG[b.prioritaet] || nachFaellig(a, b);
        case "titel":
          return a.titel.localeCompare(b.titel, "de") || nachFaellig(a, b);
      }
    });
  }, [aufgaben, prioFilter, zustaendigFilter, ortFilter, suche, sortierung, reiter]);

  const ortOptionen = useMemo(() => {
    const einrichtungen = [...new Map(aufgaben.filter((a) => a.standortId).map((a) => [a.standortId as string, a.standortName ?? "?"])).entries()]
      .map(([wert, label]) => ({ wert, label }))
      .sort((a, b) => a.label.localeCompare(b.label, "de"));
    return [...(aufgaben.some((a) => a.bezug === "persoenlich") ? [{ wert: "persoenlich", label: "Persönlich" }] : []), ...einrichtungen];
  }, [aufgaben]);
  const zustaendigOptionen = useMemo(
    () =>
      [...new Map(aufgaben.flatMap((a) => a.zustaendige.map((p) => [p.id, p.name] as const))).entries()]
        .map(([wert, label]) => ({ wert, label }))
        .sort((a, b) => a.label.localeCompare(b.label, "de")),
    [aufgaben],
  );
  const artOptionen = useMemo(
    () =>
      [...new Set(freigaben.map((f) => f.art))].map((art) => ({ wert: art, label: FREIGABE_ART_LABEL[art] })).sort((a, b) => a.label.localeCompare(b.label, "de")),
    [freigaben],
  );
  const sichtbareFreigaben = useMemo(
    () => freigaben.filter((f) => (!artFilter || f.art === artFilter) && trifftSuche(suche, [f.titel, f.meta, f.beantragtVonName])),
    [freigaben, artFilter, suche],
  );

  const filterAktiv = Boolean(prioFilter || zustaendigFilter || ortFilter || artFilter || suche.trim());
  function filterZuruecksetzen() {
    setPrioFilter("");
    setZustaendigFilter("");
    setOrtFilter("");
    setArtFilter("");
    setSuche("");
  }

  function reiterWaehlen(r: AufgabenReiter) {
    // Filter gehoeren zur Liste, nicht zur Seite: ein Ort aus "Im Team"
    // liesse "Meine" sonst grundlos leer aussehen.
    filterZuruecksetzen();
    setUebernommenHinweis(null);
    setReiter(r);
  }

  // Topf: was heute schon jemand genommen hat, steht unten fuer sich --
  // sonst sucht man, wo "Muell rausbringen" eben noch stand.
  const uebernommen = reiter === "topf" ? sichtbar.filter((a) => a.uebernommenAm) : [];
  const gruppen = gruppiere(reiter === "topf" ? sichtbar.filter((a) => !a.uebernommenAm) : sichtbar);
  const reihenfolge = ["ueberfaellig", "heute", "dieseWoche", "spaeter", "ohneTermin"] as const;
  const zeile = (a: AufgabeDto) => (
    <AufgabeZeile
      key={a.id}
      aufgabe={a}
      benutzerListe={benutzerListe}
      aktuelleBenutzerId={benutzerId}
      zeigeZimmer
      onErledigen={() => ausfuehren(() => api.aufgabeErledigen(a.id), "Aufgabe konnte nicht erledigt werden.")}
      onZustaendigeAendern={(ids) => ausfuehren(() => api.aufgabeAktualisieren(a.id, { zustaendigIds: ids }), "Zuständigkeit konnte nicht geändert werden.")}
      onLoeschen={() => ausfuehren(() => api.aufgabeLoeschen(a.id), "Aufgabe konnte nicht gelöscht werden.")}
      onKlientOeffnen={(klientId) => navigation.zu("klienten", { klientId })}
      onTopf={(aktion) => {
        setUebernommenHinweis(null);
        void ausfuehren(
          async () => {
            if (aktion === "zurueckgeben") return api.aufgabeZurueckgeben(a.id);
            await api.aufgabeUebernehmen(a.id);
            setUebernommenHinweis({ id: a.id, titel: a.titel });
          },
          aktion === "uebernehmen" ? "Aufgabe konnte nicht übernommen werden." : "Aufgabe konnte nicht zurückgegeben werden.",
        );
      }}
    />
  );

  return (
    <div>
      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler">
          <IFehler />
          {fehler}
        </div>
      )}

      {uebernommenHinweis && (
        <div className="zv-hinweis zv-hinweis-erfolg" role="status">
          <IGenehmigen />
          <span>„{uebernommenHinweis.titel}“ gehört jetzt Ihnen und steht unter „Meine“.</span>
          <button
            type="button"
            className="zv-link-btn"
            onClick={() => {
              const id = uebernommenHinweis.id;
              setUebernommenHinweis(null);
              void ausfuehren(() => api.aufgabeZurueckgeben(id), "Aufgabe konnte nicht zurückgegeben werden.");
            }}
          >
            Rückgängig
          </button>
        </div>
      )}

      <div className="zv-seiten-kopf">
        <h2>Aufgaben</h2>
        <button className="zv-btn" onClick={() => setFormularOffen(true)}>
          <INeu />
          Neue Aufgabe
        </button>
      </div>

      <Reiterleiste
        label="Aufgaben"
        idPraefix="aufgaben"
        aktiv={reiter}
        onWahl={reiterWaehlen}
        reiter={[
          { wert: "meine", label: "Meine", zaehler: zaehler?.aufgaben },
          { wert: "topf", label: "Topf", zaehler: zaehler?.topf },
          { wert: "freigaben", label: "Freigaben", zaehler: zaehler?.freigaben },
          // Was frei ist, steht jetzt im Topf. "Im Team" bleibt fuer die
          // Leitung: was die anderen gerade haben (Konzept Topf).
          ...(zaehler?.koordinieren ? [{ wert: "team" as const, label: "Im Team" }] : []),
          { wert: "erledigt", label: "Erledigt" },
        ]}
      />

      <div {...reiterPanelProps("aufgaben", reiter)}>
        {reiter === "freigaben" ? (
          <>
            {freigaben.length > 0 && (
              <Filterleiste
                ariaLabel="Freigaben filtern"
                suche={{ wert: suche, onChange: setSuche, placeholder: "Titel, Person…", ariaLabel: "Freigaben durchsuchen" }}
                aktiv={filterAktiv}
                onZuruecksetzen={filterZuruecksetzen}
              >
                <OptionenFilter icon={<IFreigabe />} label="Art" optionen={artOptionen} wert={artFilter} onWaehlen={setArtFilter} />
              </Filterleiste>
            )}
            {geladen && freigaben.length === 0 && !fehler && (
              <Leerzustand icon={ILeerFreigaben}>Nichts wartet auf Ihre Entscheidung. Hier erscheint, was Sie freigeben oder unterschreiben dürfen.</Leerzustand>
            )}
            {freigaben.length > 0 && sichtbareFreigaben.length === 0 && <Leerzustand icon={ILeerFreigaben}>Keine Freigaben für diese Auswahl.</Leerzustand>}
            <div className="zv-karten-liste" style={{ "--zv-liste-spalten": "minmax(0, 2.4fr) minmax(0, 0.8fr) minmax(0, 1.4fr) auto" } as CSSProperties}>
              {sichtbareFreigaben.map((f) => (
                <FreigabeZeile key={`${f.art}:${f.id}`} freigabe={f} onOeffnen={() => void freigabeOeffnen(f).catch((err) => setFehler(err.message))} />
              ))}
            </div>
          </>
        ) : (
          <>
            {reiter === "team" && (
              <p className="zv-sub">Offene Aufgaben an Einrichtungen, Zimmern und Klient:innen, für die Sie nicht zuständig sind, auch die der anderen im Haus.</p>
            )}
            {reiter === "topf" && (
              <p className="zv-sub">Im Topf liegen Aufgaben für das ganze Haus. Wer übernimmt, hat sie in „Meine“. Die anderen sehen, wer sich kümmert.</p>
            )}
            {aufgaben.length > 0 && (
              <>
                <Filterleiste
                  ariaLabel="Aufgaben filtern und sortieren"
                  suche={{ wert: suche, onChange: setSuche, placeholder: "Titel, Einrichtung, Klient:in, Person…", ariaLabel: "Aufgaben durchsuchen" }}
                  sortierung={
                    reiter === "erledigt"
                      ? undefined
                      : {
                          optionen: (Object.keys(AUFGABEN_SORTIERUNG_LABEL) as AufgabenSortierung[]).map((o) => ({ wert: o, label: AUFGABEN_SORTIERUNG_LABEL[o] })),
                          wert: sortierung,
                          onWaehlen: (o) => setSortierung(o as AufgabenSortierung),
                        }
                  }
                  aktiv={filterAktiv}
                  onZuruecksetzen={filterZuruecksetzen}
                >
                  <OptionenFilter
                    icon={<IPrioritaetHoch />}
                    label="Priorität"
                    optionen={(Object.keys(AUFGABE_PRIORITAET_LABEL) as AufgabePrioritaet[]).map((p) => ({ wert: p, label: AUFGABE_PRIORITAET_LABEL[p] }))}
                    wert={prioFilter}
                    onWaehlen={setPrioFilter}
                  />
                  <OptionenFilter icon={<IStandort />} label="Ort" optionen={ortOptionen} wert={ortFilter} onWaehlen={setOrtFilter} />
                  {zustaendigOptionen.length > 0 && (
                    <OptionenFilter icon={<IPerson />} label="Zuständig" optionen={zustaendigOptionen} wert={zustaendigFilter} onWaehlen={setZustaendigFilter} />
                  )}
                </Filterleiste>
                <div className="zv-sub-inline" aria-live="polite" style={{ marginBottom: "var(--zv-space-3)" }}>
                  {sichtbar.length} {sichtbar.length === 1 ? "Aufgabe" : "Aufgaben"}
                  {reiter !== "erledigt" && ` · Sortiert nach ${AUFGABEN_SORTIERUNG_LABEL[sortierung]}`}
                </div>
                {sichtbar.length === 0 && <Leerzustand icon={ILeerAufgaben}>Keine Aufgaben für diese Auswahl.</Leerzustand>}
              </>
            )}

            {geladen && aufgaben.length === 0 && !fehler && <Leerzustand icon={ILeerAufgaben}>{LEER_TEXT[reiter]}</Leerzustand>}

            {reiter === "erledigt" ? (
              <div className="zv-karten-liste" style={{ "--zv-liste-spalten": aufgabeSpalten(true) } as CSSProperties}>
                {sichtbar.map(zeile)}
              </div>
            ) : (
              reihenfolge.map((schluessel) => {
                const liste = gruppen[schluessel];
                if (liste.length === 0) return null;
                return (
                  <div key={schluessel} className="zv-aufgaben-gruppe">
                    <h3 className="zv-etagen-kopf">
                      {GRUPPEN_LABEL[schluessel]} ({liste.length})
                    </h3>
                    <div className="zv-karten-liste" style={{ "--zv-liste-spalten": aufgabeSpalten(true) } as CSSProperties}>
                      {liste.map(zeile)}
                    </div>
                  </div>
                );
              })
            )}
            {uebernommen.length > 0 && (
              <div className="zv-aufgaben-gruppe">
                <h3 className="zv-etagen-kopf">Heute übernommen ({uebernommen.length})</h3>
                <div className="zv-karten-liste" style={{ "--zv-liste-spalten": aufgabeSpalten(true) } as CSSProperties}>
                  {uebernommen.map(zeile)}
                </div>
              </div>
            )}
            {reiter === "topf" && (
              <p className="zv-sub-inline">Übernehmen kann immer nur eine Person. Wer zu spät tippt, sieht, wer schneller war. Zurückgeben legt die Aufgabe wieder in den Topf.</p>
            )}
          </>
        )}
      </div>

      {formularOffen && (
        <AufgabeFormular
          benutzerListe={benutzerListe}
          aktuelleBenutzerId={benutzerId}
          vorgabeTopf={reiter === "topf"}
          onSchliessen={() => setFormularOffen(false)}
          onGespeichert={() => {
            setFormularOffen(false);
            laden();
          }}
        />
      )}
      {unterschriftDialog}
    </div>
  );
}

const FREIGABE_PILL: Record<FreigabeArt, string> = {
  storno: "zv-pill-achtung",
  spartopf: "zv-pill-info",
  kapazitaet: "zv-pill-info",
  vertretung: "zv-pill-info",
  unterschrift: "zv-pill-info",
  rueckmeldung: "zv-pill-info",
  rechnung: "zv-pill-offen",
  rang: "zv-pill-info",
};

function FreigabeZeile({ freigabe: f, onOeffnen }: { freigabe: FreigabeDto; onOeffnen: () => void }) {
  return (
    <div className="zv-info-karte">
      <span className="zv-liste-zelle-titel">
        {f.titel}
        {f.meta && <div className="zv-sub-inline">{f.meta}</div>}
      </span>
      <span className="zv-liste-zelle" data-label="Art">
        <span className={`zv-pill ${FREIGABE_PILL[f.art]}`}>{FREIGABE_ART_LABEL[f.art]}</span>
      </span>
      <span className="zv-liste-zelle" data-label="Beantragt">
        {f.beantragtVonName || f.beantragtAm ? (
          <span className="zv-sub-inline">
            {[f.beantragtVonName, f.beantragtAm ? `am ${formatDatum(f.beantragtAm.slice(0, 10))}` : null].filter(Boolean).join(" ")}
          </span>
        ) : (
          <span className="zv-sub-inline">–</span>
        )}
      </span>
      <span className="zv-liste-zelle" data-label="Aktion">
        <button type="button" className="zv-btn zv-btn-sekundaer zv-btn-klein" onClick={onOeffnen}>
          {FREIGABE_AKTION_LABEL[f.art]}
        </button>
      </span>
    </div>
  );
}
