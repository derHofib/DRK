import { useEffect, useMemo, useState } from "react";
import type { AufgabeDto, AufgabePrioritaet, BenutzerListEintragDto } from "@zimmerakte/shared";
import { AUFGABE_PRIORITAET_LABEL } from "@zimmerakte/shared";
import { api, tokenBenutzerId } from "../api/client";
import { AufgabeZeile } from "../components/AufgabeZeile";
import { Filterleiste, OptionenFilter, trifftSuche } from "../components/Listenfilter";
import { Leerzustand } from "../components/Leerzustand";
import { AufgabeFormular } from "../components/AufgabeFormular";
import { IFehler, ILeerAufgaben, INeu, IPerson, IPrioritaetHoch, IStandort } from "../components/icons";

/**
 * Sonntag der laufenden Woche (ISO-Woche startet Montag) -- alles bis
 * einschliesslich diesem Datum faellt unter "diese Woche", alles danach
 * unter "später". Die Vorgabe nennt nur vier Gruppen (überfällig/heute/
 * diese Woche/ohne Termin) -- "später" kommt bewusst dazu, damit eine
 * Aufgabe mit fernem Fälligkeitsdatum nicht kommentarlos verschwindet.
 */
function endeDieserWoche(): string {
  const heute = new Date();
  const wochentag = heute.getDay(); // 0 = Sonntag .. 6 = Samstag
  const tageBisSonntag = wochentag === 0 ? 0 : 7 - wochentag;
  const ende = new Date(heute);
  ende.setDate(heute.getDate() + tageBisSonntag);
  return ende.toISOString().slice(0, 10);
}

function gruppiere(aufgaben: AufgabeDto[]) {
  const heuteStr = new Date().toISOString().slice(0, 10);
  const wochenEnde = endeDieserWoche();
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

export function Aufgaben() {
  const benutzerId = tokenBenutzerId();

  const [aufgaben, setAufgaben] = useState<AufgabeDto[]>([]);
  const [benutzerListe, setBenutzerListe] = useState<BenutzerListEintragDto[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [formularOffen, setFormularOffen] = useState(false);

  function laden() {
    // nurEigene deckt beide in der Vorgabe genannten Faelle ab (zugewiesene
    // UND eigene persoenliche Aufgaben) -- und zusaetzlich den Randfall
    // "Zimmer-Aufgabe von mir angelegt, an jemand anderen zugewiesen":
    // bewusst mit eingeschlossen, damit der Ueberblick auch selbst
    // angestossene Arbeit zeigt, nicht nur das, was an einem selbst haengt.
    api.aufgabenListe({ nurEigene: true, offen: true }).then(setAufgaben).catch((err) => setFehler(err.message));
  }

  useEffect(() => {
    laden();
    api.benutzerListe().then(setBenutzerListe).catch(() => {});
  }, []);

  async function erledigen(id: string) {
    try {
      await api.aufgabeErledigen(id);
      laden();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Aufgabe konnte nicht erledigt werden.");
    }
  }

  async function zuweisenAendern(id: string, zugewiesenAn: string | null) {
    try {
      await api.aufgabeAktualisieren(id, { zugewiesenAn });
      laden();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Zuweisung konnte nicht geändert werden.");
    }
  }

  async function loeschen(id: string) {
    try {
      await api.aufgabeLoeschen(id);
      laden();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Aufgabe konnte nicht gelöscht werden.");
    }
  }

  const [suche, setSuche] = useState("");
  const [prioFilter, setPrioFilter] = useState("");
  const [zugewiesenFilter, setZugewiesenFilter] = useState("");
  // "" = alle, "persoenlich" oder eine Einrichtungs-ID (alle Ebenen darin).
  const [ortFilter, setOrtFilter] = useState("");
  const [sortierung, setSortierung] = useState<AufgabenSortierung>("faellig");
  const sichtbar = useMemo(() => {
    const nachFaellig = (a: AufgabeDto, b: AufgabeDto) => (a.faelligAm ?? "9999").localeCompare(b.faelligAm ?? "9999");
    return aufgaben
      .filter(
        (a) =>
          (!prioFilter || a.prioritaet === prioFilter) &&
          (!zugewiesenFilter || a.zugewiesenAn === zugewiesenFilter) &&
          (!ortFilter || (ortFilter === "persoenlich" ? a.bezug === "persoenlich" : a.standortId === ortFilter)) &&
          trifftSuche(suche, [a.titel, a.beschreibung, a.zimmerNummer, a.raumName, a.standortName, a.zugewiesenAnName, a.erstelltVonName]),
      )
      .sort((a, b) => {
        switch (sortierung) {
          case "faellig":
            return nachFaellig(a, b) || PRIO_RANG[a.prioritaet] - PRIO_RANG[b.prioritaet];
          case "prioritaet":
            return PRIO_RANG[a.prioritaet] - PRIO_RANG[b.prioritaet] || nachFaellig(a, b);
          case "titel":
            return a.titel.localeCompare(b.titel, "de") || nachFaellig(a, b);
        }
      });
  }, [aufgaben, prioFilter, zugewiesenFilter, ortFilter, suche, sortierung]);
  const ortOptionen = useMemo(() => {
    const einrichtungen = [...new Map(aufgaben.filter((a) => a.standortId).map((a) => [a.standortId as string, a.standortName ?? "?"])).entries()]
      .map(([wert, label]) => ({ wert, label }))
      .sort((a, b) => a.label.localeCompare(b.label, "de"));
    return [...(aufgaben.some((a) => a.bezug === "persoenlich") ? [{ wert: "persoenlich", label: "Persönlich" }] : []), ...einrichtungen];
  }, [aufgaben]);
  const zugewiesenOptionen = useMemo(
    () =>
      [...new Map(aufgaben.filter((a) => a.zugewiesenAn).map((a) => [a.zugewiesenAn as string, a.zugewiesenAnName ?? "?"])).entries()]
        .map(([wert, label]) => ({ wert, label }))
        .sort((a, b) => a.label.localeCompare(b.label, "de")),
    [aufgaben],
  );
  const aufgabenFilterAktiv = Boolean(prioFilter || zugewiesenFilter || ortFilter || suche.trim());
  const gruppen = gruppiere(sichtbar);
  const reihenfolge = ["ueberfaellig", "heute", "dieseWoche", "spaeter", "ohneTermin"] as const;

  return (
    <div>
      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler">
          <IFehler />
          {fehler}
        </div>
      )}

      <div className="zv-seiten-kopf">
        <h2>Aufgaben</h2>
        <button
          className="zv-btn"
          onClick={() => setFormularOffen(true)}
        >
          <INeu />
          Neue Aufgabe
        </button>
      </div>

      {aufgaben.length > 0 && (
        <>
          <Filterleiste
            ariaLabel="Aufgaben filtern und sortieren"
            suche={{ wert: suche, onChange: setSuche, placeholder: "Titel, Einrichtung, Zimmer, Person…", ariaLabel: "Aufgaben durchsuchen" }}
            sortierung={{
              optionen: (Object.keys(AUFGABEN_SORTIERUNG_LABEL) as AufgabenSortierung[]).map((o) => ({ wert: o, label: AUFGABEN_SORTIERUNG_LABEL[o] })),
              wert: sortierung,
              onWaehlen: (o) => setSortierung(o as AufgabenSortierung),
            }}
            aktiv={aufgabenFilterAktiv}
            onZuruecksetzen={() => {
              setPrioFilter("");
              setZugewiesenFilter("");
              setOrtFilter("");
              setSuche("");
            }}
          >
            <OptionenFilter
              icon={<IPrioritaetHoch />}
              label="Priorität"
              optionen={(Object.keys(AUFGABE_PRIORITAET_LABEL) as AufgabePrioritaet[]).map((p) => ({ wert: p, label: AUFGABE_PRIORITAET_LABEL[p] }))}
              wert={prioFilter}
              onWaehlen={setPrioFilter}
            />
            <OptionenFilter icon={<IStandort />} label="Ort" optionen={ortOptionen} wert={ortFilter} onWaehlen={setOrtFilter} />
            <OptionenFilter icon={<IPerson />} label="Zugewiesen an" optionen={zugewiesenOptionen} wert={zugewiesenFilter} onWaehlen={setZugewiesenFilter} />
          </Filterleiste>
          <div className="zv-sub-inline" aria-live="polite" style={{ marginBottom: "var(--zv-space-3)" }}>
            {sichtbar.length} {sichtbar.length === 1 ? "Aufgabe" : "Aufgaben"} · Sortiert nach {AUFGABEN_SORTIERUNG_LABEL[sortierung]}
          </div>
          {sichtbar.length === 0 && <Leerzustand icon={ILeerAufgaben}>Keine Aufgaben für diese Auswahl.</Leerzustand>}
        </>
      )}

      {aufgaben.length === 0 && !fehler && (
        <Leerzustand icon={ILeerAufgaben}>Keine offenen Aufgaben -- weder zugewiesen noch persönlich angelegt.</Leerzustand>
      )}

      {reihenfolge.map((schluessel) => {
        const liste = gruppen[schluessel];
        if (liste.length === 0) return null;
        return (
          <div key={schluessel} style={{ marginBottom: 24 }}>
            <h3 className="zv-etagen-kopf">
              {GRUPPEN_LABEL[schluessel]} ({liste.length})
            </h3>
            <div className="zv-karten-liste">
              {liste.map((a) => (
                <AufgabeZeile
                  key={a.id}
                  aufgabe={a}
                  benutzerListe={benutzerListe}
                  aktuelleBenutzerId={benutzerId}
                  zeigeZimmer
                  onErledigen={() => erledigen(a.id)}
                  onZuweisenAendern={(zid) => zuweisenAendern(a.id, zid)}
                  onLoeschen={() => loeschen(a.id)}
                />
              ))}
            </div>
          </div>
        );
      })}

      {formularOffen && (
        <AufgabeFormular
          benutzerListe={benutzerListe}
          aktuelleBenutzerId={benutzerId}
          onSchliessen={() => setFormularOffen(false)}
          onGespeichert={() => {
            setFormularOffen(false);
            laden();
          }}
        />
      )}
    </div>
  );
}
