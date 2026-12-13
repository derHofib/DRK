import { CSSProperties, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import type { AnwaerterDto, AnwaerterStatus, HzlRhythmus, KlientListEintragDto, ZimmerListEintragDto } from "@zimmerakte/shared";
import { ANWAERTER_STATUS_LABEL, HZL_RHYTHMUS_LABEL } from "@zimmerakte/shared";
import { api } from "../api/client";
import { formatDatum, heuteBerlin } from "../format";
import { filterTextAus, type ListenExport } from "../export/listenExport";
import type { KlientenAnsicht } from "../navigation";
import { GrundAbfrage } from "../components/GrundAbfrage";
import { Filterleiste, OptionenFilter, trifftSuche } from "../components/Listenfilter";
import { Leerzustand } from "../components/Leerzustand";
import { Modal } from "../components/Modal";
import { Seitenpanel } from "../components/Seitenpanel";
import {
  IAblehnen,
  IAuszahlen,
  IBearbeiten,
  IFehler,
  IGenehmigen,
  IKlienten,
  ILeerAnwaerter,
  ILeerArchiv,
  ILeerKlienten,
  ILoeschen,
  INeu,
  ISpeichern,
  IStandort,
  ITraeger,
  IZimmer,
} from "../components/icons";
import { KlientDetail } from "./KlientDetail";
import type { ProtokollSprung } from "../components/ProtokollSprung";
import { Datumsfeld } from "../components/Datumsfeld";
import { AmtAuswahl } from "../components/AmtAuswahl";
import {
  AnsichtPille,
  KlientBelegung,
  KlientKarten,
  KlientKompakt,
  KlientNachStandort,
  standortFarbtoene,
  useListenAnsicht,
} from "./klient/KlientenAnsichten";


// Die Ansicht wird jetzt ausschliesslich ueber die Navigation gewaehlt
// (Sidebar-Unterpunkte bzw. mobiles Panel, siehe Shell.tsx) -- der
// Seitentitel hier ist die einzige verbleibende Orientierung, welche
// Ansicht gerade aktiv ist.
const ANSICHT_TITEL: Record<KlientenAnsicht, string> = {
  aktiv: "Klienten",
  archiv: "Archiv",
  anwaerter: "Anwärter",
};

type KlientSortierung = "name-az" | "name-za" | "aktenzeichen" | "zimmer";
const KLIENT_SORTIERUNG_LABEL: Record<KlientSortierung, string> = {
  "name-az": "Name A–Z",
  "name-za": "Name Z–A",
  aktenzeichen: "Aktenzeichen",
  zimmer: "Zimmer",
};
const KEIN_ZIMMER = "__kein__";

export function Klienten({
  ansicht,
  onAnsichtChange,
  oeffneKlientId,
  oeffneProtokoll,
}: {
  ansicht: KlientenAnsicht;
  onAnsichtChange: (ansicht: KlientenAnsicht) => void;
  /** Aus der Befehlspalette: diese Akte beim Einhaengen oeffnen. */
  oeffneKlientId?: string;
  /** „In der Akte öffnen“ aus einem Protokoll: in der Akte gleich dieses Protokoll zeigen. */
  oeffneProtokoll?: ProtokollSprung;
}) {
  // Der Zustand liegt in Shell.tsx (fuer den Sidebar-Unterpunkt
  // "Anwärter", siehe dort) -- hier nur noch ein Alias, damit der Rest
  // dieser Datei unveraendert bleibt.
  const setAnsicht = onAnsichtChange;
  useEffect(() => {
    if (oeffneKlientId) setAnsicht("aktiv");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [klienten, setKlienten] = useState<KlientListEintragDto[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [formularOffen, setFormularOffen] = useState(false);
  // Gewähltes Amt der beiden Anlege-Dialoge; ein Dialog ist immer nur einer offen.
  const [neuAmtId, setNeuAmtId] = useState<string | null>(null);
  const [formFehler, setFormFehler] = useState<string | null>(null);
  const [ausgewaehlterKlientId, setAusgewaehlterKlientId] = useState<string | null>(oeffneKlientId ?? null);
  // Nur fuer das erste Oeffnen dieser Akte; wer schliesst oder wechselt, kommt normal zurueck.
  const [protokollStart, setProtokollStart] = useState<ProtokollSprung | null>(oeffneProtokoll ?? null);
  useEffect(() => {
    if (protokollStart && protokollStart.klientId !== ausgewaehlterKlientId) setProtokollStart(null);
  }, [ausgewaehlterKlientId, protokollStart]);

  // Wer über die Seitenleiste zwischen Klient:innen, Anwärter:innen und
  // Archiv wechselt, will die neue Liste sehen -- eine offen gebliebene Akte
  // läge sonst über ihr (Rückmeldung d8bea340). Bewusst am WECHSEL der
  // Ansicht festgemacht, nicht an der Ansicht selbst: „Anfrage annehmen"
  // öffnet die neue Akte absichtlich innerhalb der Anwärter-Ansicht. Den
  // einen Wechsel, den das Öffnen aus der Befehlspalette selbst auslöst
  // (oben, auf „aktiv"), lassen wir durch, sonst ginge die Akte gleich wieder zu.
  const vorigeAnsicht = useRef(ansicht);
  const wechselDurchOeffnenAusstehend = useRef(Boolean(oeffneKlientId) && ansicht !== "aktiv");
  useEffect(() => {
    if (vorigeAnsicht.current === ansicht) return;
    vorigeAnsicht.current = ansicht;
    const durchOeffnen = wechselDurchOeffnenAusstehend.current && ansicht === "aktiv";
    wechselDurchOeffnenAusstehend.current = false;
    if (!durchOeffnen) setAusgewaehlterKlientId(null);
  }, [ansicht]);

  const [anwaerterStatus, setAnwaerterStatus] = useState<AnwaerterStatus>("offen");
  const [anwaerter, setAnwaerter] = useState<AnwaerterDto[]>([]);
  const [anwaerterFormularOffen, setAnwaerterFormularOffen] = useState(false);
  const [anwaerterBearbeitenEintrag, setAnwaerterBearbeitenEintrag] = useState<AnwaerterDto | null>(null);
  const [anwaerterAnnehmenEintrag, setAnwaerterAnnehmenEintrag] = useState<AnwaerterDto | null>(null);
  const [anwaerterAblehnenEintrag, setAnwaerterAblehnenEintrag] = useState<AnwaerterDto | null>(null);
  const [anwaerterFormFehler, setAnwaerterFormFehler] = useState<string | null>(null);


  const [suche, setSuche] = useState("");
  const [sortierung, setSortierung] = useState<KlientSortierung>("name-az");
  const [amtFilter, setAmtFilter] = useState("");
  const [hzlFilter, setHzlFilter] = useState("");
  const [standortFilter, setStandortFilter] = useState("");
  const [zimmerFilter, setZimmerFilter] = useState("");

  const [listenAnsicht, setListenAnsicht] = useListenAnsicht(ansicht === "archiv");
  // Nur für „Nach Standort“ und „Belegung“ (freie Plätze). Schlägt das Laden
  // fehl, gruppieren beide trotzdem -- nur ohne freie Plätze.
  const [zimmer, setZimmer] = useState<ZimmerListEintragDto[] | null>(null);
  const brauchtZimmer = ansicht === "aktiv" && (listenAnsicht === "standort" || listenAnsicht === "belegung");
  useEffect(() => {
    if (!brauchtZimmer) return;
    let abgebrochen = false;
    api
      .zimmerListe()
      .then((z) => !abgebrochen && setZimmer(z))
      .catch(() => !abgebrochen && setZimmer(null));
    return () => {
      abgebrochen = true;
    };
  }, [brauchtZimmer, klienten]);
  const farbtoene = useMemo(() => standortFarbtoene(klienten, zimmer), [klienten, zimmer]);

  function laden() {
    api
      .klientenListe(ansicht === "archiv")
      .then(setKlienten)
      .catch((err) => setFehler(err.message));
  }

  function ladeAnwaerter() {
    api
      .anwaerterListe(anwaerterStatus)
      .then(setAnwaerter)
      .catch((err) => setFehler(err.message));
  }

  useEffect(() => {
    if (ansicht === "anwaerter") ladeAnwaerter();
    else laden();
  }, [ansicht, anwaerterStatus]);

  const amtOptionen = useMemo(
    () => [...new Set(klienten.map((k) => k.amt).filter(Boolean))].sort((a, b) => a.localeCompare(b, "de")).map((a) => ({ wert: a, label: a })),
    [klienten],
  );
  const standortOptionen = useMemo(
    () =>
      [...new Set(klienten.map((k) => k.aktuellesZimmer?.standortName).filter((n): n is string => Boolean(n)))]
        .sort((a, b) => a.localeCompare(b, "de"))
        .map((n) => ({ wert: n, label: n })),
    [klienten],
  );
  const sichtbareKlienten = useMemo(() => {
    const gefiltert = klienten.filter(
      (k) =>
        (!amtFilter || k.amt === amtFilter) &&
        (!hzlFilter || k.hzlRhythmus === hzlFilter) &&
        (!standortFilter || k.aktuellesZimmer?.standortName === standortFilter) &&
        (!zimmerFilter || (zimmerFilter === KEIN_ZIMMER ? k.aktuellesZimmer === null : k.aktuellesZimmer !== null)) &&
        trifftSuche(suche, [k.vorname, k.nachname, `${k.vorname} ${k.nachname}`, k.aktenzeichen, k.amt, k.aktuellesZimmer?.nummer]),
    );
    const nachName = (a: KlientListEintragDto, b: KlientListEintragDto) =>
      a.nachname.localeCompare(b.nachname, "de") || a.vorname.localeCompare(b.vorname, "de") || a.id.localeCompare(b.id);
    return gefiltert.sort((a, b) => {
      switch (sortierung) {
        case "name-az":
          return nachName(a, b);
        case "name-za":
          return nachName(b, a);
        case "aktenzeichen":
          return a.aktenzeichen.localeCompare(b.aktenzeichen, "de", { numeric: true }) || nachName(a, b);
        case "zimmer": {
          // Ohne Zimmer ans Ende: wer ein Zimmer sucht, will die Belegten oben.
          const za = a.aktuellesZimmer?.nummer;
          const zb = b.aktuellesZimmer?.nummer;
          if (!za !== !zb) return za ? -1 : 1;
          return (za ?? "").localeCompare(zb ?? "", "de", { numeric: true }) || nachName(a, b);
        }
      }
    });
  }, [klienten, amtFilter, hzlFilter, standortFilter, zimmerFilter, suche, sortierung]);
  // Exportiert wird die sichtbare Liste (nach Filter und Sortierung), nicht
  // der volle Bestand: was die Person nicht sieht, soll sie auch nicht
  // versehentlich in einer Datei weitergeben.
  function klientenExport(): ListenExport {
    const archiv = ansicht === "archiv";
    return {
      titel: archiv ? "Klient:innen (Archiv)" : "Klient:innen",
      dateiname: archiv ? "klientinnen-archiv" : "klientinnen",
      filterText: filterTextAus([
        ["Amt", amtFilter],
        ["HZL", hzlFilter ? HZL_RHYTHMUS_LABEL[hzlFilter as HzlRhythmus] : ""],
        ["Standort", standortFilter],
        ["Zimmer", zimmerFilter ? (zimmerFilter === KEIN_ZIMMER ? "Ohne Zimmer" : "Mit Zimmer") : ""],
        ["Suche", suche.trim()],
      ]),
      spalten: [
        { titel: "Nachname", breite: 14 },
        { titel: "Vorname", breite: 14 },
        { titel: "Aktenzeichen", breite: 14 },
        { titel: "Amt", breite: 18 },
        { titel: "HZL", breite: 12 },
        { titel: archiv ? "Archiviert am" : "Zimmer", breite: 18 },
      ],
      zeilen: sichtbareKlienten.map((k) => [
        k.nachname,
        k.vorname,
        k.aktenzeichen,
        k.amt,
        HZL_RHYTHMUS_LABEL[k.hzlRhythmus],
        archiv
          ? k.archiviertAm
            ? formatDatum(k.archiviertAm.slice(0, 10))
            : ""
          : k.aktuellesZimmer
            ? `${k.aktuellesZimmer.nummer} · ${k.aktuellesZimmer.standortName}`
            : "Kein Zimmer",
      ]),
    };
  }
  const klientFilterAktiv = Boolean(amtFilter || hzlFilter || standortFilter || zimmerFilter || suche.trim());

  async function anlegen(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // Formularelement vorab merken -- React setzt e.currentTarget nach dem
    // Event-Dispatch auf null zurueck, ein Zugriff nach einem await schlaegt
    // sonst fehl (siehe facebook/react#20544).
    const formElement = e.currentTarget;
    const form = new FormData(formElement);
    setFormFehler(null);
    if (!neuAmtId) {
      setFormFehler("Bitte ein Amt auswählen.");
      return;
    }
    try {
      await api.klientAnlegen({
        vorname: String(form.get("vorname")),
        nachname: String(form.get("nachname")),
        geburtsdatum: String(form.get("geburtsdatum")),
        aktenzeichen: String(form.get("aktenzeichen")),
        amtId: neuAmtId,
        hzlRhythmus: form.get("hzlRhythmus") as HzlRhythmus,
      });
      setFormularOffen(false);
      laden();
    } catch (err) {
      setFormFehler(err instanceof Error ? err.message : "Klient:in konnte nicht angelegt werden.");
    }
  }

  async function anwaerterAnlegen(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setAnwaerterFormFehler(null);
    try {
      await api.anwaerterAnlegen({
        vorname: String(form.get("vorname")),
        nachname: String(form.get("nachname")),
        geburtsdatum: String(form.get("geburtsdatum")) || undefined,
        telefon: String(form.get("telefon")) || undefined,
        email: String(form.get("email")) || undefined,
        anfragendeStelle: String(form.get("anfragendeStelle")) || undefined,
        notiz: String(form.get("notiz")) || undefined,
      });
      setAnwaerterFormularOffen(false);
      ladeAnwaerter();
    } catch (err) {
      setAnwaerterFormFehler(err instanceof Error ? err.message : "Anfrage konnte nicht angelegt werden.");
    }
  }

  async function anwaerterBearbeiten(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!anwaerterBearbeitenEintrag) return;
    const form = new FormData(e.currentTarget);
    setAnwaerterFormFehler(null);
    try {
      await api.anwaerterAktualisieren(anwaerterBearbeitenEintrag.id, {
        vorname: String(form.get("vorname")),
        nachname: String(form.get("nachname")),
        geburtsdatum: String(form.get("geburtsdatum")) || undefined,
        telefon: String(form.get("telefon")) || undefined,
        email: String(form.get("email")) || undefined,
        anfragendeStelle: String(form.get("anfragendeStelle")) || undefined,
        notiz: String(form.get("notiz")) || undefined,
      });
      setAnwaerterBearbeitenEintrag(null);
      ladeAnwaerter();
    } catch (err) {
      setAnwaerterFormFehler(err instanceof Error ? err.message : "Anfrage konnte nicht geändert werden.");
    }
  }

  async function anwaerterLoeschen(id: string) {
    try {
      await api.anwaerterLoeschen(id);
      ladeAnwaerter();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Anfrage konnte nicht gelöscht werden.");
    }
  }

  async function anwaerterAnnehmen(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!anwaerterAnnehmenEintrag) return;
    const form = new FormData(e.currentTarget);
    setAnwaerterFormFehler(null);
    if (!neuAmtId) {
      setAnwaerterFormFehler("Bitte ein Amt auswählen.");
      return;
    }
    try {
      const klient = await api.anwaerterAnnehmen(anwaerterAnnehmenEintrag.id, {
        aktenzeichen: String(form.get("aktenzeichen")),
        amtId: neuAmtId,
        hzlRhythmus: form.get("hzlRhythmus") as HzlRhythmus,
      });
      setAnwaerterAnnehmenEintrag(null);
      setAnsicht("aktiv");
      setAusgewaehlterKlientId(klient.id);
    } catch (err) {
      setAnwaerterFormFehler(err instanceof Error ? err.message : "Anfrage konnte nicht angenommen werden.");
    }
  }

  async function anwaerterAblehnen(grund: string) {
    if (!anwaerterAblehnenEintrag) return;
    try {
      await api.anwaerterAblehnen(anwaerterAblehnenEintrag.id, grund);
      setAnwaerterAblehnenEintrag(null);
      ladeAnwaerter();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Anfrage konnte nicht abgelehnt werden.");
    }
  }

  return (
    <div>
      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler">
          <IFehler />
          {fehler}
        </div>
      )}

      <div className="zv-seiten-kopf">
        <div className="zv-kl-titel">
          <h2>{ANSICHT_TITEL[ansicht]}</h2>
          {ansicht !== "anwaerter" && klienten.length > 0 && (
            <AnsichtPille ansicht={listenAnsicht} archiv={ansicht === "archiv"} onWaehlen={setListenAnsicht} />
          )}
        </div>
        {ansicht === "aktiv" && (
          <button
            className="zv-btn"
            onClick={() => {
              setFormFehler(null);
              setNeuAmtId(null);
              setFormularOffen(true);
            }}
          >
            <INeu />
            Neuer Klient
          </button>
        )}
        {ansicht === "anwaerter" && anwaerterStatus === "offen" && (
          <button
            className="zv-btn"
            onClick={() => {
              setAnwaerterFormFehler(null);
              setAnwaerterFormularOffen(true);
            }}
          >
            <INeu />
            Neue Anfrage
          </button>
        )}
      </div>

      {formularOffen && (
        <Modal titel="Neue Klient:in" onClose={() => setFormularOffen(false)}>
          <form onSubmit={anlegen}>
            {formFehler && (
              <div className="zv-hinweis zv-hinweis-fehler">
                <IFehler />
                {formFehler}
              </div>
            )}
            <div className="zv-field-row">
              <div className="zv-field">
                <label>Vorname</label>
                <input name="vorname" required autoFocus />
              </div>
              <div className="zv-field">
                <label>Nachname</label>
                <input name="nachname" required />
              </div>
            </div>
            <div className="zv-field-row">
              <div className="zv-field">
                <label htmlFor="klient-neu-geburtsdatum">Geburtsdatum</label>
                <Datumsfeld id="klient-neu-geburtsdatum" name="geburtsdatum" required max={heuteBerlin()} ohneKalender />
              </div>
              <div className="zv-field">
                <label>Aktenzeichen</label>
                <input name="aktenzeichen" required />
              </div>
            </div>
            <div className="zv-field">
              <label htmlFor="klient-neu-amt">Zuständiges Amt</label>
              <AmtAuswahl id="klient-neu-amt" wert={neuAmtId} onWaehlen={(a) => setNeuAmtId(a.id)} required />
            </div>
            <div className="zv-field-row">
              <div className="zv-field">
                <label>HZL-Rhythmus</label>
                <select name="hzlRhythmus" defaultValue="monatlich">
                  <option value="monatlich">Monatlich</option>
                  <option value="woechentlich">Wöchentlich</option>
                </select>
              </div>
            </div>
            <button className="zv-btn zv-btn-block" type="submit">
              <ISpeichern />
              Anlegen
            </button>
          </form>
        </Modal>
      )}

      {ansicht !== "anwaerter" ? (
        <>
          {klienten.length > 0 && (
            <Filterleiste
              ariaLabel="Klient:innen filtern und sortieren"
              suche={{ wert: suche, onChange: setSuche, placeholder: "Name, Aktenzeichen, Amt…", ariaLabel: "Klient:innen durchsuchen" }}
              zusatz={[
                {
                  id: "standort",
                  label: "Standort",
                  icon: <IStandort />,
                  wert: standortFilter || null,
                  optionen: standortOptionen,
                  gewaehlt: standortFilter || null,
                  onWaehlen: setStandortFilter,
                  onEntfernen: () => setStandortFilter(""),
                },
                ...(ansicht === "archiv"
                  ? []
                  : [
                      {
                        id: "zimmer",
                        label: "Zimmer",
                        icon: <IZimmer />,
                        wert: zimmerFilter ? (zimmerFilter === KEIN_ZIMMER ? "Ohne Zimmer" : "Mit Zimmer") : null,
                        optionen: [
                          { wert: "mit", label: "Mit Zimmer" },
                          { wert: KEIN_ZIMMER, label: "Ohne Zimmer" },
                        ],
                        gewaehlt: zimmerFilter || null,
                        onWaehlen: setZimmerFilter,
                        onEntfernen: () => setZimmerFilter(""),
                      },
                    ]),
              ]}
              sortierung={{
                optionen: (Object.keys(KLIENT_SORTIERUNG_LABEL) as KlientSortierung[]).map((o) => ({ wert: o, label: KLIENT_SORTIERUNG_LABEL[o] })),
                wert: sortierung,
                onWaehlen: (o) => setSortierung(o as KlientSortierung),
              }}
              aktiv={klientFilterAktiv}
              exportListe={klientenExport}
              onZuruecksetzen={() => {
                setAmtFilter("");
                setHzlFilter("");
                setStandortFilter("");
                setZimmerFilter("");
                setSuche("");
              }}
            >
              <OptionenFilter icon={<ITraeger />} label="Amt" optionen={amtOptionen} wert={amtFilter} onWaehlen={setAmtFilter} />
              <OptionenFilter
                icon={<IAuszahlen />}
                label="HZL"
                optionen={(Object.keys(HZL_RHYTHMUS_LABEL) as HzlRhythmus[]).map((r) => ({ wert: r, label: HZL_RHYTHMUS_LABEL[r] }))}
                wert={hzlFilter}
                onWaehlen={setHzlFilter}
              />
            </Filterleiste>
          )}
          {klienten.length > 0 && (
            <div className="zv-sub-inline" aria-live="polite" style={{ marginBottom: "var(--zv-space-3)" }}>
              {sichtbareKlienten.length} {sichtbareKlienten.length === 1 ? "Klient:in" : "Klient:innen"} ·{" "}
              {listenAnsicht === "standort" || listenAnsicht === "belegung" ? "nach Standort und Zimmer" : KLIENT_SORTIERUNG_LABEL[sortierung]}
            </div>
          )}
          {klienten.length === 0 ? (
            ansicht === "archiv" ? (
              <Leerzustand icon={ILeerArchiv}>Keine archivierten Klient:innen.</Leerzustand>
            ) : (
              <Leerzustand icon={ILeerKlienten}>Keine Klient:innen erfasst.</Leerzustand>
            )
          ) : sichtbareKlienten.length === 0 ? (
            <Leerzustand icon={ILeerKlienten}>Keine Klient:innen für diese Auswahl.</Leerzustand>
          ) : listenAnsicht === "karten" ? (
            <KlientKarten
              klienten={sichtbareKlienten}
              ausgewaehltId={ausgewaehlterKlientId}
              onOeffnen={setAusgewaehlterKlientId}
              farbtoene={farbtoene}
              archiv={ansicht === "archiv"}
            />
          ) : listenAnsicht === "kompakt" ? (
            <KlientKompakt
              klienten={sichtbareKlienten}
              ausgewaehltId={ausgewaehlterKlientId}
              onOeffnen={setAusgewaehlterKlientId}
              farbtoene={farbtoene}
              archiv={ansicht === "archiv"}
              buchstaben={sortierung === "name-az" || sortierung === "name-za"}
            />
          ) : listenAnsicht === "standort" || listenAnsicht === "belegung" ? (
            (() => {
              const Ansicht = listenAnsicht === "standort" ? KlientNachStandort : KlientBelegung;
              return (
                <Ansicht
                  klienten={sichtbareKlienten}
                  alle={klienten}
                  zimmer={zimmer}
                  filterAktiv={klientFilterAktiv}
                  ausgewaehltId={ausgewaehlterKlientId}
                  onOeffnen={setAusgewaehlterKlientId}
                  farbtoene={farbtoene}
                />
              );
            })()
          ) : (
            <div className="zv-karten-liste" style={{ "--zv-liste-spalten": "2fr 1fr 1fr 1fr 1.3fr" } as CSSProperties}>
              <div className="zv-liste-kopf">
                <span>Name</span>
                <span>Aktenzeichen</span>
                <span>Amt</span>
                <span>HZL</span>
                <span>{ansicht === "archiv" ? "Archiviert am" : "Zimmer"}</span>
              </div>
              {sichtbareKlienten.map((k) => (
                <div
                  key={k.id}
                  className={`zv-info-karte zv-info-karte-klickbar${ausgewaehlterKlientId === k.id ? " zv-info-karte-aktiv" : ""}`}
                  onClick={() => setAusgewaehlterKlientId(k.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setAusgewaehlterKlientId(k.id);
                    }
                  }}
                  role="button"
                  tabIndex={0}
                >
                  <span className="zv-liste-zelle-titel">
                    {k.vorname} {k.nachname}
                  </span>
                  <span className="zv-liste-zelle" data-label="Aktenzeichen">
                    <strong className="zv-mono">{k.aktenzeichen}</strong>
                  </span>
                  <span className="zv-liste-zelle" data-label="Amt">
                    <strong>{k.amt}</strong>
                  </span>
                  <span className="zv-liste-zelle" data-label="HZL">
                    <strong>{HZL_RHYTHMUS_LABEL[k.hzlRhythmus]}</strong>
                  </span>
                  {ansicht === "archiv" ? (
                    <span className="zv-liste-zelle" data-label="Archiviert am">
                      <span className="zv-pill zv-pill-neutral">
                        {k.archiviertAm ? formatDatum(k.archiviertAm.slice(0, 10)) : ""}
                      </span>
                    </span>
                  ) : (
                    <span className="zv-liste-zelle" data-label="Zimmer">
                      {k.aktuellesZimmer ? (
                        <span className="zv-pill zv-pill-vergeben">
                          {k.aktuellesZimmer.nummer} · {k.aktuellesZimmer.standortName}
                        </span>
                      ) : (
                        <span className="zv-sub-inline">Kein Zimmer</span>
                      )}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}

          <Seitenpanel offen={ausgewaehlterKlientId !== null} onSchliessen={() => setAusgewaehlterKlientId(null)}>
            {ausgewaehlterKlientId && (
              <KlientDetail klientId={ausgewaehlterKlientId} startProtokoll={protokollStart ?? undefined} onZurueck={() => setAusgewaehlterKlientId(null)} />
            )}
          </Seitenpanel>
        </>
      ) : (
        <>
          <div className="zv-segmented" role="radiogroup" aria-label="Status" style={{ marginBottom: 16 }}>
            {(["offen", "angenommen", "abgelehnt"] as const).map((status) => (
              <button
                key={status}
                type="button"
                role="radio"
                aria-checked={anwaerterStatus === status}
                className={anwaerterStatus === status ? "active" : ""}
                onClick={() => setAnwaerterStatus(status)}
              >
                {ANWAERTER_STATUS_LABEL[status]}
              </button>
            ))}
          </div>

          {anwaerter.length === 0 ? (
            <Leerzustand icon={ILeerAnwaerter}>
              {anwaerterStatus === "offen"
                ? "Keine offenen Anfragen."
                : anwaerterStatus === "angenommen"
                  ? "Keine angenommenen Anfragen."
                  : "Keine abgelehnten Anfragen."}
            </Leerzustand>
          ) : (
            <div className="zv-karten-liste" style={{ "--zv-liste-spalten": "1.8fr 1.4fr 1.4fr 1.6fr" } as CSSProperties}>
              <div className="zv-liste-kopf">
                <span>Name</span>
                <span>Kontakt</span>
                <span>Anfragende Stelle</span>
                <span>
                  {anwaerterStatus === "abgelehnt" ? "Grund" : anwaerterStatus === "angenommen" ? "Angenommen am" : "Aktion"}
                </span>
              </div>
              {anwaerter.map((a) => (
                <div key={a.id} className="zv-info-karte">
                  <span className="zv-liste-zelle-titel">
                    {a.vorname} {a.nachname}
                    {a.geburtsdatum && (
                      <div className="zv-sub-inline">geb. {formatDatum(a.geburtsdatum)}</div>
                    )}
                  </span>
                  <span className="zv-liste-zelle" data-label="Kontakt">
                    {a.telefon && <div>{a.telefon}</div>}
                    {a.email && <div>{a.email}</div>}
                    {!a.telefon && !a.email && <span className="zv-sub-inline">–</span>}
                  </span>
                  <span className="zv-liste-zelle" data-label="Anfragende Stelle">
                    {a.anfragendeStelle || <span className="zv-sub-inline">–</span>}
                  </span>
                  {anwaerterStatus === "abgelehnt" ? (
                    <span className="zv-liste-zelle" data-label="Grund">
                      {a.ablehnungGrund}
                    </span>
                  ) : anwaerterStatus === "angenommen" ? (
                    <span className="zv-liste-zelle" data-label="Angenommen am">
                      {a.entschiedenAm && formatDatum(a.entschiedenAm.slice(0, 10))}
                      {a.klientId && (
                        <div>
                          <button className="zv-link-btn" onClick={() => setAusgewaehlterKlientId(a.klientId)}>
                            <IKlienten />
                            Akte öffnen
                          </button>
                        </div>
                      )}
                    </span>
                  ) : (
                    <span className="zv-liste-zelle-aktionen" data-label="Aktion">
                      <button
                        className="zv-link-btn"
                        onClick={() => {
                          setAnwaerterFormFehler(null);
                          setAnwaerterBearbeitenEintrag(a);
                        }}
                      >
                        <IBearbeiten />
                        Bearbeiten
                      </button>
                      <button className="zv-link-btn" onClick={() => anwaerterLoeschen(a.id)}>
                        <ILoeschen />
                        Löschen
                      </button>
                      <button
                        className="zv-link-btn"
                        onClick={() => {
                          setAnwaerterFormFehler(null);
                          setNeuAmtId(null);
                          setAnwaerterAnnehmenEintrag(a);
                        }}
                      >
                        <IGenehmigen />
                        Annehmen
                      </button>
                      <button className="zv-link-btn" onClick={() => setAnwaerterAblehnenEintrag(a)}>
                        <IAblehnen />
                        Ablehnen
                      </button>
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}

          <Seitenpanel offen={ausgewaehlterKlientId !== null} onSchliessen={() => setAusgewaehlterKlientId(null)}>
            {ausgewaehlterKlientId && (
              <KlientDetail klientId={ausgewaehlterKlientId} startProtokoll={protokollStart ?? undefined} onZurueck={() => setAusgewaehlterKlientId(null)} />
            )}
          </Seitenpanel>
        </>
      )}

      {anwaerterFormularOffen && (
        <Modal titel="Neue Anfrage" onClose={() => setAnwaerterFormularOffen(false)}>
          <form onSubmit={anwaerterAnlegen}>
            {anwaerterFormFehler && (
              <div className="zv-hinweis zv-hinweis-fehler">
                <IFehler />
                {anwaerterFormFehler}
              </div>
            )}
            <div className="zv-field-row">
              <div className="zv-field">
                <label>Vorname</label>
                <input name="vorname" required autoFocus />
              </div>
              <div className="zv-field">
                <label>Nachname</label>
                <input name="nachname" required />
              </div>
            </div>
            <div className="zv-field-row">
              <div className="zv-field">
                <label htmlFor="anwaerter-neu-geburtsdatum">Geburtsdatum</label>
                <Datumsfeld id="anwaerter-neu-geburtsdatum" name="geburtsdatum" max={heuteBerlin()} ohneKalender />
              </div>
              <div className="zv-field">
                <label>Anfragende Stelle</label>
                <input name="anfragendeStelle" placeholder="Jugendamt, Familie, …" />
              </div>
            </div>
            <div className="zv-field-row">
              <div className="zv-field">
                <label>Telefon</label>
                <input name="telefon" type="tel" />
              </div>
              <div className="zv-field">
                <label>E-Mail</label>
                <input name="email" type="email" />
              </div>
            </div>
            <div className="zv-field">
              <label>Notiz</label>
              <textarea name="notiz" rows={3} />
            </div>
            <button className="zv-btn zv-btn-block" type="submit">
              <ISpeichern />
              Anlegen
            </button>
          </form>
        </Modal>
      )}

      {anwaerterBearbeitenEintrag && (
        <Modal titel="Anfrage bearbeiten" onClose={() => setAnwaerterBearbeitenEintrag(null)}>
          <form onSubmit={anwaerterBearbeiten}>
            {anwaerterFormFehler && (
              <div className="zv-hinweis zv-hinweis-fehler">
                <IFehler />
                {anwaerterFormFehler}
              </div>
            )}
            <div className="zv-field-row">
              <div className="zv-field">
                <label>Vorname</label>
                <input name="vorname" required autoFocus defaultValue={anwaerterBearbeitenEintrag.vorname} />
              </div>
              <div className="zv-field">
                <label>Nachname</label>
                <input name="nachname" required defaultValue={anwaerterBearbeitenEintrag.nachname} />
              </div>
            </div>
            <div className="zv-field-row">
              <div className="zv-field">
                <label htmlFor="anwaerter-bearbeiten-geburtsdatum">Geburtsdatum</label>
                <Datumsfeld
                  id="anwaerter-bearbeiten-geburtsdatum"
                  name="geburtsdatum"
                  defaultValue={anwaerterBearbeitenEintrag.geburtsdatum ?? ""}
                  max={heuteBerlin()}
                  ohneKalender
                />
              </div>
              <div className="zv-field">
                <label>Anfragende Stelle</label>
                <input name="anfragendeStelle" defaultValue={anwaerterBearbeitenEintrag.anfragendeStelle ?? ""} />
              </div>
            </div>
            <div className="zv-field-row">
              <div className="zv-field">
                <label>Telefon</label>
                <input name="telefon" type="tel" defaultValue={anwaerterBearbeitenEintrag.telefon ?? ""} />
              </div>
              <div className="zv-field">
                <label>E-Mail</label>
                <input name="email" type="email" defaultValue={anwaerterBearbeitenEintrag.email ?? ""} />
              </div>
            </div>
            <div className="zv-field">
              <label>Notiz</label>
              <textarea name="notiz" rows={3} defaultValue={anwaerterBearbeitenEintrag.notiz ?? ""} />
            </div>
            <button className="zv-btn zv-btn-block" type="submit">
              <ISpeichern />
              Speichern
            </button>
          </form>
        </Modal>
      )}

      {anwaerterAnnehmenEintrag && (
        <Modal
          titel={`Anfrage annehmen — ${anwaerterAnnehmenEintrag.vorname} ${anwaerterAnnehmenEintrag.nachname}`}
          onClose={() => setAnwaerterAnnehmenEintrag(null)}
        >
          <form onSubmit={anwaerterAnnehmen}>
            {anwaerterFormFehler && (
              <div className="zv-hinweis zv-hinweis-fehler">
                <IFehler />
                {anwaerterFormFehler}
              </div>
            )}
            <p className="zv-sub" style={{ margin: "0 0 12px" }}>
              Legt einen vollständigen Klienten an und übernimmt Vorname, Nachname und Geburtsdatum aus der Anfrage.
            </p>
            <div className="zv-field-row">
              <div className="zv-field">
                <label>Aktenzeichen</label>
                <input name="aktenzeichen" required autoFocus />
              </div>
            </div>
            <div className="zv-field">
              <label htmlFor="anfrage-annehmen-amt">Zuständiges Amt</label>
              <AmtAuswahl id="anfrage-annehmen-amt" wert={neuAmtId} onWaehlen={(a) => setNeuAmtId(a.id)} required />
            </div>
            <div className="zv-field">
              <label>HZL-Rhythmus</label>
              <select name="hzlRhythmus" defaultValue="monatlich">
                <option value="monatlich">Monatlich</option>
                <option value="woechentlich">Wöchentlich</option>
              </select>
            </div>
            <button className="zv-btn zv-btn-block" type="submit">
              <IGenehmigen />
              Annehmen
            </button>
          </form>
        </Modal>
      )}

      {anwaerterAblehnenEintrag && (
        <GrundAbfrage
          titel={`Anfrage ablehnen — ${anwaerterAblehnenEintrag.vorname} ${anwaerterAblehnenEintrag.nachname}`}
          label="Grund der Ablehnung"
          bestaetigenText="Ablehnen"
          onBestaetigen={anwaerterAblehnen}
          onAbbrechen={() => setAnwaerterAblehnenEintrag(null)}
        />
      )}
    </div>
  );
}
