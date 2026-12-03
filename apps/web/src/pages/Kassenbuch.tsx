import { useCallback, useEffect, useRef, useState } from "react";
import { formatBelegnummer } from "@zimmerakte/shared";
import type {
  BenutzerListEintragDto,
  KassenbuchSaldenDto,
  KassenbuchUeberblickDto,
  KassenbuchungDto,
  KassenbuchungTypDto,
  KlientListEintragDto,
  StandortDto,
  WochenuebersichtEintragDto,
} from "@zimmerakte/shared";
import { api } from "../api/client";
import { useWarteschlange } from "../offline/warteschlange";
import { Leerzustand } from "../components/Leerzustand";
import { Seitenpanel } from "../components/Seitenpanel";
import {
  IAnpassen,
  IAuszahlen,
  IFehler,
  IInfo,
  IKlienten,
  ILeerKassenbuch,
  ILeerWoche,
  INeu,
  IPerson,
  ISErledigt,
  ISOffen,
  ISperre,
  IStandort,
  ITag,
  IUebersicht,
  IUnterschrift,
  IVor,
  IZurueckPfeil,
} from "../components/icons";
import { Filterleiste, OptionenFilter, StandortFilter, trifftSuche } from "../components/Listenfilter";
import type { UebergabeStart } from "./HzlUebergabe";
import { formatBetrag, formatDatum, heuteBerlin, kontextzeile } from "../format";
import { BuchungFormular, type BuchungVorbelegung } from "../components/kassenbuch/BuchungFormular";
import { BuchungsListe } from "../components/kassenbuch/BuchungsListe";
import { useBuchungsAktionen } from "../components/kassenbuch/BuchungDetail";
import { KontoAnsicht } from "../components/kassenbuch/KontoAnsicht";
import { Monatsrechnung } from "../components/kassenbuch/Monatsrechnung";
import { formatMitVorzeichen, laufendeStaende, monatsGrenzen, monatsrechnung } from "../components/kassenbuch/kassenbuch-logik";

type Teil = "buchungen" | "personen" | "hauskasse";
type Richtung = "einnahmen" | "ausgaben" | "stornos";
const RICHTUNG_LABEL: Record<Richtung, string> = { einnahmen: "Einnahmen", ausgaben: "Ausgaben", stornos: "Stornos und Anträge" };

function isoWocheVon(datum: Date): { jahr: number; woche: number } {
  const d = new Date(Date.UTC(datum.getFullYear(), datum.getMonth(), datum.getDate()));
  const tagNr = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - tagNr + 3);
  const ersterDonnerstag = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const ersterTagNr = (ersterDonnerstag.getUTCDay() + 6) % 7;
  ersterDonnerstag.setUTCDate(ersterDonnerstag.getUTCDate() - ersterTagNr + 3);
  const woche = 1 + Math.round((d.getTime() - ersterDonnerstag.getTime()) / (7 * 24 * 3600 * 1000));
  return { jahr: d.getUTCFullYear(), woche };
}

function aktuelleIsoWoche(): { jahr: number; woche: number } {
  return isoWocheVon(new Date());
}

// Der 28. Dezember liegt kalendarisch immer in der letzten ISO-Kalenderwoche
// des Jahres (Definition der ISO-8601-Woche) -- daran laesst sich ablesen, ob
// ein Jahr 52 oder 53 Wochen hat, ohne das selbst nachzurechnen.
function isoWochenImJahr(jahr: number): number {
  return isoWocheVon(new Date(jahr, 11, 28)).woche;
}

// Montag der gegebenen ISO-Woche, um darauf 7 Tage auf-/abzurechnen und ueber
// isoWocheVon() das Jahr korrekt mitzuverschieben (Jahreswechsel bei KW 1/52/53).
function montagDerIsoWoche(jahr: number, woche: number): Date {
  const jan4 = new Date(Date.UTC(jahr, 0, 4));
  const jan4TagNr = (jan4.getUTCDay() + 6) % 7;
  const montagWoche1 = new Date(jan4);
  montagWoche1.setUTCDate(jan4.getUTCDate() - jan4TagNr);
  const montag = new Date(montagWoche1);
  montag.setUTCDate(montagWoche1.getUTCDate() + (woche - 1) * 7);
  return montag;
}

function formatTagMonat(d: Date): string {
  const tag = String(d.getUTCDate()).padStart(2, "0");
  const monat = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${tag}.${monat}.`;
}

// Zeigt Wochennummer, Datumsspanne und Jahr in einem -- ersetzt zwei getrennte
// Angaben (Zahl im Select, Jahr daneben) durch die vollstaendige, sofort
// lesbare Spanne wie "KW 34 - 17.08.-23.08.2026".
function formatKwSpanne(jahr: number, woche: number): string {
  const montag = montagDerIsoWoche(jahr, woche);
  const sonntag = new Date(montag);
  sonntag.setUTCDate(montag.getUTCDate() + 6);
  return `KW ${woche} - ${formatTagMonat(montag)}-${formatTagMonat(sonntag)}${sonntag.getUTCFullYear()}`;
}


/**
 * Kassenbuch (Kassenbuch-Umbau 03.12.2026, Konzept und Entwuerfe unter
 * /mnt/project-files/kassenbuch/). „Erst die Antwort, dann die Liste“:
 *  1. Monatsrechnung (Anfangsbestand + Einnahmen − Ausgaben = Endbestand),
 *  2. „Wartet auf Sie“ (Storno-Antraege, offene HZL der Woche),
 *  3. drei Ansichten: Buchungen · Personen (Konto) · Hauskasse.
 * Vorher gab es einen Gesamtsaldo, zwei Tabellen untereinander und eine
 * Saldo-Spalte ueber alle Personen, die neben „Jonas“ wie Jonas' Stand aussah.
 *
 * "hzl": die HZL-Wochenuebersicht -- eigener Menue-Unterpunkt (navigation.ts),
 * teilt sich Stammdaten, Standortwahl und Formular mit dem Kassenbuch.
 */
export function Kassenbuch({
  ansicht = "buchungen",
  onUebergabeStarten,
  onZurHzl,
  startFilterKlientId,
  startNeueBuchung,
}: {
  ansicht?: "buchungen" | "hzl";
  onUebergabeStarten?: (start: UebergabeStart) => void;
  /** Sprung aus „Wartet auf Sie“ zur HZL-Seite. */
  onZurHzl?: () => void;
  /** Aus der Befehlspalette: das Konto dieser Person oeffnen. */
  startFilterKlientId?: string;
  /** Aus der Befehlspalette: das Buchungsformular sofort oeffnen. */
  startNeueBuchung?: boolean;
}) {
  const [klienten, setKlienten] = useState<KlientListEintragDto[]>([]);
  const [standorte, setStandorte] = useState<StandortDto[]>([]);
  const [mitarbeitende, setMitarbeitende] = useState<BenutzerListEintragDto[]>([]);
  const [typen, setTypen] = useState<KassenbuchungTypDto[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [filterStandortId, setFilterStandortId] = useState("");

  // ---- Buchungen ----
  const [teil, setTeil] = useState<Teil>("buchungen");
  // Laufender Monat als Standard (Entscheidung 03.12.2026) statt „letzte 30
  // Tage“: Monatsabschluss und DATEV-Export denken in Monaten, die
  // Monatsrechnung oben auch.
  const [monat, setMonat] = useState(() => heuteBerlin().slice(0, 7));
  const [buchungen, setBuchungen] = useState<KassenbuchungDto[] | null>(null);
  const [salden, setSalden] = useState<KassenbuchSaldenDto | null>(null);
  const [ueberblick, setUeberblick] = useState<KassenbuchUeberblickDto | null>(null);
  const [hzlWoche, setHzlWoche] = useState<WochenuebersichtEintragDto[]>([]);
  const [suche, setSuche] = useState("");
  const [personFilter, setPersonFilter] = useState("");
  const [typFilter, setTypFilter] = useState("");
  const [richtung, setRichtung] = useState<Richtung | "">("");
  const [gebuchtVonFilter, setGebuchtVonFilter] = useState("");
  const [kontoKlientId, setKontoKlientId] = useState<string | null>(startFilterKlientId ?? null);
  const [kontoStand, setKontoStand] = useState(0);
  const [formular, setFormular] = useState<BuchungVorbelegung | null>(null);

  // ---- HZL ----
  const initialeWoche = aktuelleIsoWoche();
  const [uebersichtJahr, setUebersichtJahr] = useState(initialeWoche.jahr);
  const [uebersichtWoche, setUebersichtWoche] = useState(initialeWoche.woche);
  const [uebersicht, setUebersicht] = useState<WochenuebersichtEintragDto[]>([]);

  const { von, bis } = monatsGrenzen(monat);

  const ladeBuchungen = useCallback(() => {
    if (ansicht === "hzl") return;
    const standortId = filterStandortId || undefined;
    const jetzt = aktuelleIsoWoche();
    // Alles zusammen setzen: sonst stuende kurz eine Monatsrechnung neben
    // Buchungen aus dem vorigen Monat.
    Promise.all([
      api.kassenbuchungenListe({ standortId, von, bis }),
      api.kassenbuchSalden({ standortId, vor: von }),
      api.kassenbuchUeberblick({ standortId, vor: von }),
      api.wochenuebersicht(jetzt.jahr, jetzt.woche, standortId).catch(() => [] as WochenuebersichtEintragDto[]),
    ])
      .then(([liste, s, u, w]) => {
        setBuchungen(liste);
        setSalden(s);
        setUeberblick(u);
        setHzlWoche(w);
        setKontoStand((n) => n + 1);
      })
      .catch((err) => setFehler(err.message));
  }, [ansicht, filterStandortId, von, bis]);

  function ladeUebersicht(jahr: number, woche: number, standortId: string = filterStandortId) {
    if (ansicht !== "hzl") return;
    api
      .wochenuebersicht(jahr, woche, standortId || undefined)
      .then(setUebersicht)
      .catch((err) => setFehler(err.message));
  }

  useEffect(() => {
    api.klientenListe().then(setKlienten).catch((err) => setFehler(err.message));
    api.standorteListe().then(setStandorte).catch((err) => setFehler(err.message));
    api.benutzerListe().then(setMitarbeitende).catch((err) => setFehler(err.message));
    api.kassenbuchungTypenListe().then(setTypen).catch((err) => setFehler(err.message));
  }, []);

  useEffect(ladeBuchungen, [ladeBuchungen]);

  useEffect(() => {
    ladeUebersicht(uebersichtJahr, uebersichtWoche, filterStandortId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterStandortId, uebersichtJahr, uebersichtWoche]);

  // Kommt eine wartende Buchung an (Warteschlange wird kuerzer), nachladen --
  // sonst fehlte sie hier bis zum naechsten Seitenwechsel.
  const warteschlange = useWarteschlange();
  const wartendAnzahl = warteschlange.filter((e) => e.status === "wartet").length;
  const vorherWartend = useRef(wartendAnzahl);
  useEffect(() => {
    if (wartendAnzahl < vorherWartend.current) {
      ladeBuchungen();
      ladeUebersicht(uebersichtJahr, uebersichtWoche);
    }
    vorherWartend.current = wartendAnzahl;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wartendAnzahl]);

  const { aktionen, ausgewaehltId, dialoge } = useBuchungsAktionen(ladeBuchungen, setFehler);

  // Aus der Befehlspalette: erst oeffnen, wenn die Buchungstypen da sind --
  // sonst bliebe der vorbelegte Typ leer.
  const startFormularErledigt = useRef(false);
  useEffect(() => {
    if (startNeueBuchung && !startFormularErledigt.current && typen.length > 0) {
      startFormularErledigt.current = true;
      setFormular({});
    }
  }, [startNeueBuchung, typen]);

  function wocheVerschieben(deltaWochen: number) {
    const montag = montagDerIsoWoche(uebersichtJahr, uebersichtWoche);
    montag.setUTCDate(montag.getUTCDate() + deltaWochen * 7);
    const naechste = isoWocheVon(montag);
    setUebersichtJahr(naechste.jahr);
    setUebersichtWoche(naechste.woche);
  }
  const jahrOptionen = [-2, -1, 0, 1, 2].map((delta) => uebersichtJahr + delta);
  const wochenOptionen = Array.from({ length: isoWochenImJahr(uebersichtJahr) }, (_, i) => i + 1);

  // Vorab-Pruefung, damit niemand erst nach der Unterschrift erfaehrt, dass
  // die Buchung am fehlenden Recht scheitert (der Server prueft trotzdem).
  const [uebergabePruefung, setUebergabePruefung] = useState(false);
  async function uebergabeStarten(klientIds: string[]) {
    if (!onUebergabeStarten || klientIds.length === 0) return;
    setUebergabePruefung(true);
    setFehler(null);
    try {
      const { darf } = await api.kassenbuchDarfBuchen();
      if (!darf) {
        setFehler("Mit diesem Konto dürfen keine Kassenbuchungen erfasst werden – die Übergabe wurde nicht gestartet.");
        return;
      }
      onUebergabeStarten({ jahr: uebersichtJahr, woche: uebersichtWoche, standortId: filterStandortId || null, klientIds });
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Die Berechtigung konnte nicht geprüft werden.");
    } finally {
      setUebergabePruefung(false);
    }
  }

  function nachBuchung(ergebnis: "gebucht" | "wartet") {
    setFormular(null);
    // "wartet": kein Nachladen -- ohne Netz schluege es nur fehl. Die
    // Warteschlangen-Leiste zeigt den Eintrag, der Effekt oben laedt nach.
    if (ergebnis === "gebucht") {
      ladeBuchungen();
      ladeUebersicht(uebersichtJahr, uebersichtWoche);
    }
  }

  const bezahltAnzahl = uebersicht.filter((e) => e.bezahlt).length;
  const standortName = filterStandortId
    ? standorte.find((s) => s.id === filterStandortId)?.name
    : standorte.length === 1
      ? standorte[0].name
      : undefined;

  // ---- abgeleitete Daten der Buchungsansicht ----
  const alle = buchungen ?? [];
  // Hauskasse (Spaßgeld) gehoert dem Haus, nicht einer Person (Migration
  // 0030) -- deshalb eigene Ansicht statt in der Personen-Rechnung mitgezaehlt.
  const personenBuchungen = alle.filter((b) => b.klientId !== null);
  const hausBuchungen = alle.filter((b) => b.standortId !== null);
  const rechnung = buchungen && salden ? monatsrechnung(personenBuchungen, salden.klientVorherCent) : null;
  const staende = new Map((ueberblick?.konten ?? []).map((k) => [k.klientId, k.standCent]));

  const passtFilter = (b: KassenbuchungDto) =>
    (!personFilter || b.klientId === personFilter) &&
    (!typFilter || b.typId === typFilter) &&
    (!gebuchtVonFilter || b.gebuchtVonName === gebuchtVonFilter) &&
    (richtung === ""
      ? true
      : richtung === "einnahmen"
        ? b.betragCent > 0 && !b.storniert
        : richtung === "ausgaben"
          ? b.betragCent < 0 && !b.storniert
          : b.storniert || b.offenerStornoantrag !== null) &&
    trifftSuche(suche, [b.verwendungszweck, b.klientName, b.standortName, b.typBezeichnung, b.gebuchtVonName, formatBelegnummer(b.belegnummer)]);
  const sichtbar = personenBuchungen.filter(passtFilter);

  const typOptionen = [...new Map(alle.map((b) => [b.typId, b.typBezeichnung])).entries()]
    .map(([wert, label]) => ({ wert, label }))
    .sort((a, b) => a.label.localeCompare(b.label, "de"));
  const gebuchtVonOptionen = [...new Set(alle.map((b) => b.gebuchtVonName).filter((n): n is string => Boolean(n)))]
    .sort((a, b) => a.localeCompare(b, "de"))
    .map((n) => ({ wert: n, label: n }));
  const filterAktiv = Boolean(filterStandortId || personFilter || typFilter || richtung || gebuchtVonFilter || suche.trim());
  function filterZuruecksetzen() {
    setFilterStandortId("");
    setPersonFilter("");
    setTypFilter("");
    setRichtung("");
    setGebuchtVonFilter("");
    setSuche("");
  }

  // „Wartet auf Sie“: nur, was jetzt Handeln verlangt. Ist nichts offen,
  // entfaellt die Zeile ganz.
  const zuEntscheiden = (ueberblick?.offeneStornoantraege ?? []).filter((b) => b.darfStornoEntscheiden);
  const andereOffen = (ueberblick?.offeneStornoantraege ?? []).length - zuEntscheiden.length;
  const hzlOffen = hzlWoche.filter((e) => !e.bezahlt).length;
  const jetzt = aktuelleIsoWoche();

  // Monatswerte je Person (Ansicht „Personen“) aus der geladenen Monatsliste.
  const monatJePerson = new Map<string, { rein: number; raus: number }>();
  for (const b of personenBuchungen) {
    if (b.storniert || !b.klientId) continue;
    const m = monatJePerson.get(b.klientId) ?? { rein: 0, raus: 0 };
    if (b.betragCent > 0) m.rein += b.betragCent;
    else m.raus += -b.betragCent;
    monatJePerson.set(b.klientId, m);
  }
  const hzlJePerson = new Map(hzlWoche.map((e) => [e.klientId, e.bezahlt]));
  const konten = (ueberblick?.konten ?? []).filter((k) => trifftSuche(suche, [k.klientName, k.standortName]));
  const kontoOffen = kontoKlientId ? (ueberblick?.konten.find((k) => k.klientId === kontoKlientId) ?? null) : null;
  const kontoName = kontoOffen?.klientName ?? klienten.find((k) => k.id === kontoKlientId)?.vorname;

  const teile: { wert: Teil; label: string; icon: JSX.Element; anzahl: number | null }[] = [
    { wert: "buchungen", label: "Buchungen", icon: <IUebersicht />, anzahl: buchungen ? personenBuchungen.length : null },
    { wert: "personen", label: "Personen", icon: <IKlienten />, anzahl: ueberblick ? ueberblick.konten.length : null },
    { wert: "hauskasse", label: "Hauskasse", icon: <IStandort />, anzahl: ueberblick ? ueberblick.hauskassen.length : null },
  ];

  const standortPille = (
    <StandortFilter
      standorte={standorte.filter((st) => st.aktiv || st.id === filterStandortId).map((st) => ({ id: st.id, name: st.name }))}
      gewaehlt={filterStandortId || null}
      onWaehlen={(id) => setFilterStandortId(id ?? "")}
    />
  );

  return (
    <div className="zv-kb-seite">
      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler">
          <IFehler />
          {fehler}
        </div>
      )}

      <div className="zv-seiten-kopf">
        <div>
          <p className="zv-kontextzeile">{kontextzeile()}</p>
          <h2>{ansicht === "hzl" ? "HZL" : "Kassenbuch"}</h2>
          {ansicht === "hzl" && (
            <p className="zv-sub" style={{ margin: "2px 0 0" }}>
              {standortName ? `Wöchentliche Auszahlungen am Standort ${standortName}` : "Wöchentliche Auszahlungen (Hilfe zum Lebensunterhalt)"}
            </p>
          )}
        </div>
        {ansicht === "buchungen" && (
          <button className="zv-btn" onClick={() => setFormular({})}>
            <INeu />
            Neue Buchung
          </button>
        )}
      </div>

      {ansicht === "hzl" && standorte.length > 1 && (
        <div className="zv-filterleiste" role="search" aria-label="Standort wählen">
          {standortPille}
        </div>
      )}

      {formular && (
        <BuchungFormular
          klienten={klienten}
          standorte={standorte}
          mitarbeitende={mitarbeitende}
          typen={typen}
          staende={staende}
          vorbelegung={formular}
          onSchliessen={() => setFormular(null)}
          onGebucht={nachBuchung}
        />
      )}

      {ansicht === "hzl" && (
      <section className="zv-hzl-flaeche" aria-label="HZL-Woche">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap", marginBottom: 14 }}>
          <div>
            <h3 className="zv-abschnittstitel">KW {uebersichtWoche}</h3>
            {uebersicht.length > 0 && (
              <>
                <p className="zv-hzl-fortschritt-text">
                  <span className="zv-mono">{bezahltAnzahl}</span> von <span className="zv-mono">{uebersicht.length}</span>{" "}
                  ausgezahlt
                </p>
                <div
                  className="zv-laufzeit zv-hzl-balken"
                  role="img"
                  aria-label={`${bezahltAnzahl} von ${uebersicht.length} ausgezahlt`}
                >
                  <div style={{ width: `${(bezahltAnzahl / uebersicht.length) * 100}%` }} />
                </div>
              </>
            )}
          </div>
          <div style={{ display: "flex", gap: 4, alignItems: "center", flexWrap: "wrap" }}>
            {uebersicht.some((e) => !e.bezahlt) && (
              <button
                type="button"
                className="zv-btn zv-btn-sekundaer"
                disabled={uebergabePruefung}
                onClick={() => void uebergabeStarten(uebersicht.filter((e) => !e.bezahlt).map((e) => e.klientId))}
              >
                <IUnterschrift />
                Alle offenen nacheinander
              </button>
            )}
            <button
              type="button"
              className="zv-icon-btn"
              aria-label="Vorherige Kalenderwoche"
              onClick={() => wocheVerschieben(-1)}
            >
              <IZurueckPfeil />
            </button>
            <select
              aria-label="Kalenderwoche"
              value={uebersichtWoche}
              onChange={(e) => setUebersichtWoche(Number(e.target.value))}
            >
              {wochenOptionen.map((w) => (
                <option key={w} value={w}>
                  {formatKwSpanne(uebersichtJahr, w)}
                  {w === initialeWoche.woche && uebersichtJahr === initialeWoche.jahr ? " (aktuell)" : ""}
                </option>
              ))}
            </select>
            <select
              aria-label="Jahr"
              value={uebersichtJahr}
              onChange={(e) => {
                const neuesJahr = Number(e.target.value);
                setUebersichtJahr(neuesJahr);
                setUebersichtWoche((w) => Math.min(w, isoWochenImJahr(neuesJahr)));
              }}
            >
              {jahrOptionen.map((j) => (
                <option key={j} value={j}>
                  {j}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="zv-icon-btn"
              aria-label="Naechste Kalenderwoche"
              onClick={() => wocheVerschieben(1)}
            >
              <IVor />
            </button>
          </div>
        </div>

        {uebersicht.length === 0 ? (
          <Leerzustand icon={ILeerWoche}>Keine Klient:innen mit wöchentlichem HZL-Rhythmus.</Leerzustand>
        ) : (
          <div className="zv-journal-wrapper" role="region" aria-label="HZL-Auszahlungen der Woche" tabIndex={0}>
            <table className="zv-journal">
              <thead>
                <tr>
                  <th>Klient:in</th>
                  <th>Status</th>
                  <th className="zv-journal-zahl">Betrag</th>
                  <th>
                    <span className="zv-sr-only">Aktion</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {uebersicht.map((e) => (
                  <tr key={e.klientId}>
                    <td>{e.klientName}</td>
                    <td>
                      <span className={`zv-pill ${e.bezahlt ? "zv-pill-ok" : "zv-pill-achtung"}`}>
                        {e.bezahlt ? <ISErledigt /> : <ISOffen />}
                        {e.bezahlt ? "Ausgezahlt" : "Offen"}
                      </span>
                      {e.bezahlt && e.datum && <span className="zv-todo-meta"> am {formatDatum(e.datum)}</span>}
                    </td>
                    <td className="zv-journal-zahl zv-mono">
                      {e.bezahlt && e.betragCent !== null ? formatBetrag(e.betragCent) : ""}
                    </td>
                    <td className="zv-journal-aktionen">
                      {!e.bezahlt && (
                        <>
                          <button
                            type="button"
                            className="zv-btn zv-btn-klein"
                            disabled={uebergabePruefung}
                            onClick={() => void uebergabeStarten([e.klientId])}
                          >
                            <IUnterschrift />
                            Auszahlen + unterschreiben
                          </button>
                          <button type="button" className="zv-link-btn" onClick={() => setFormular({ klientId: e.klientId, art: "ausgabe", isoJahr: uebersichtJahr, isoWoche: uebersichtWoche })}>
                            <IAuszahlen />
                            Manuell buchen
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      )}

      {ansicht === "buchungen" && (
        <>
          {teil !== "hauskasse" && (
            <Monatsrechnung
              monat={monat}
              onMonat={setMonat}
              rechnung={rechnung}
              idPrefix="kb"
              hinweisEnde={standortName ? `Klient:innen in ${standortName}` : "alle Klient:innen"}
            />
          )}

          {(zuEntscheiden.length > 0 || andereOffen > 0 || hzlOffen > 0) && (
            <div className="zv-kb-wartet" aria-label="Wartet auf Sie">
              {zuEntscheiden.length > 0 && (
                <div className="zv-kb-wartet-eintrag zv-kb-wartet-achtung">
                  <ISOffen />
                  <span>
                    <strong>
                      {zuEntscheiden.length === 1 ? "1 Storno-Antrag wartet" : `${zuEntscheiden.length} Storno-Anträge warten`}
                    </strong>{" "}
                    auf Ihre Entscheidung
                    {zuEntscheiden.length === 1 &&
                      ` · ${zuEntscheiden[0].klientName ?? zuEntscheiden[0].standortName}, ${zuEntscheiden[0].verwendungszweck} ${formatBetrag(Math.abs(zuEntscheiden[0].betragCent))}`}
                  </span>
                  <button type="button" className="zv-link-btn" onClick={() => aktionen.oeffnen(zuEntscheiden[0])}>
                    Ansehen
                    <IVor />
                  </button>
                </div>
              )}
              {andereOffen > 0 && (
                <div className="zv-kb-wartet-eintrag zv-kb-wartet-info">
                  <IInfo />
                  <span>
                    <strong>{andereOffen === 1 ? "1 Storno-Antrag" : `${andereOffen} Storno-Anträge`}</strong> warten auf eine Leitung
                  </span>
                </div>
              )}
              {hzlOffen > 0 && (
                <div className="zv-kb-wartet-eintrag zv-kb-wartet-info">
                  <IInfo />
                  <span>
                    <strong>HZL KW {jetzt.woche}:</strong> {hzlOffen} von {hzlWoche.length} noch offen
                  </span>
                  {onZurHzl && (
                    <button type="button" className="zv-link-btn" onClick={onZurHzl}>
                      Zur HZL
                      <IVor />
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="zv-kb-leiste">
            <div className="zv-segmented" role="radiogroup" aria-label="Ansicht">
              {teile.map((t) => (
                <button
                  key={t.wert}
                  type="button"
                  role="radio"
                  aria-checked={teil === t.wert}
                  className={teil === t.wert ? "active" : ""}
                  onClick={() => setTeil(t.wert)}
                >
                  {t.icon}
                  {t.label}
                  {t.anzahl !== null && <span className="zv-kb-anzahl">{t.anzahl}</span>}
                </button>
              ))}
            </div>
          </div>

          {teil === "buchungen" && (
            <>
              <Filterleiste
                ariaLabel="Buchungen filtern"
                suche={{ wert: suche, onChange: setSuche, placeholder: "Zweck, Beleg, Person …", ariaLabel: "Buchungen durchsuchen" }}
                zusatz={[
                  {
                    id: "richtung",
                    label: "Einnahme/Ausgabe",
                    icon: <IAnpassen />,
                    wert: richtung ? RICHTUNG_LABEL[richtung] : null,
                    optionen: (Object.keys(RICHTUNG_LABEL) as Richtung[]).map((r) => ({ wert: r, label: RICHTUNG_LABEL[r] })),
                    gewaehlt: richtung || null,
                    onWaehlen: (w) => setRichtung(w as Richtung),
                    onEntfernen: () => setRichtung(""),
                  },
                  {
                    id: "typ",
                    label: "Buchungstyp",
                    icon: <ITag />,
                    wert: typOptionen.find((o) => o.wert === typFilter)?.label ?? null,
                    optionen: typOptionen,
                    gewaehlt: typFilter || null,
                    onWaehlen: setTypFilter,
                    onEntfernen: () => setTypFilter(""),
                  },
                  {
                    id: "gebucht-von",
                    label: "Gebucht von",
                    icon: <IPerson />,
                    wert: gebuchtVonFilter || null,
                    optionen: gebuchtVonOptionen,
                    gewaehlt: gebuchtVonFilter || null,
                    onWaehlen: setGebuchtVonFilter,
                    onEntfernen: () => setGebuchtVonFilter(""),
                  },
                ]}
                aktiv={filterAktiv}
                onZuruecksetzen={filterZuruecksetzen}
              >
                {standortPille}
                <OptionenFilter
                  icon={<IKlienten />}
                  label="Person"
                  optionen={klienten.map((k) => ({ wert: k.id, label: `${k.vorname} ${k.nachname}` }))}
                  wert={personFilter}
                  onWaehlen={setPersonFilter}
                />
              </Filterleiste>

              {buchungen && sichtbar.length === 0 ? (
                <Leerzustand
                  icon={ILeerKassenbuch}
                  aktion={
                    personenBuchungen.length === 0 ? (
                      <button type="button" className="zv-btn zv-btn-sekundaer" onClick={() => setFormular({})}>
                        Buchung anlegen
                      </button>
                    ) : undefined
                  }
                >
                  {personenBuchungen.length === 0 ? "In diesem Monat gibt es noch keine Buchungen." : "Keine Buchung passt zu diesem Filter."}
                </Leerzustand>
              ) : (
                <BuchungsListe buchungen={sichtbar} bezug="person" aktionen={aktionen} ausgewaehltId={ausgewaehltId} label="Buchungen des Monats" />
              )}
            </>
          )}

          {teil === "personen" && (
            <>
              <Filterleiste
                ariaLabel="Personen filtern"
                suche={{ wert: suche, onChange: setSuche, placeholder: "Name …", ariaLabel: "Personen durchsuchen" }}
                aktiv={Boolean(filterStandortId || suche.trim())}
                onZuruecksetzen={filterZuruecksetzen}
              >
                {standortPille}
              </Filterleiste>
              {ueberblick && konten.length === 0 ? (
                <Leerzustand icon={ILeerKassenbuch}>Keine Person passt zu diesem Filter.</Leerzustand>
              ) : (
                <div className="zv-kb-konten" role="table" aria-label="Konten nach Person">
                  <div className="zv-kb-konto-zeile zv-kb-konten-kopf" role="row">
                    <span role="columnheader">Person</span>
                    <span role="columnheader">Stand heute</span>
                    <span role="columnheader">Einnahmen im Monat</span>
                    <span role="columnheader">Ausgaben im Monat</span>
                    <span role="columnheader">HZL KW {jetzt.woche}</span>
                  </div>
                  {konten.map((k) => {
                    const m = monatJePerson.get(k.klientId);
                    const hzl = hzlJePerson.get(k.klientId);
                    return (
                      <div key={k.klientId} role="row" className={`zv-kb-konto-zeile${kontoKlientId === k.klientId ? " zv-kb-ausgewaehlt" : ""}`}>
                        <span role="cell" className="zv-kb-konto-name">
                          <button type="button" className="zv-kb-oeffnen" onClick={() => setKontoKlientId(k.klientId)}>
                            {k.klientName}
                          </button>
                          <small>{k.standortName ?? "ohne Zimmer"}</small>
                        </span>
                        <span role="cell" className={`zv-mono zv-kb-konto-stand${k.standCent < 0 ? " zv-kb-negativ" : ""}`}>
                          {formatBetrag(k.standCent)}
                        </span>
                        <span role="cell" className="zv-mono zv-kb-einnahme" data-label="Einnahmen">
                          {m && m.rein ? formatMitVorzeichen(m.rein) : "–"}
                        </span>
                        <span role="cell" className="zv-mono" data-label="Ausgaben">
                          {m && m.raus ? formatMitVorzeichen(-m.raus) : "–"}
                        </span>
                        <span role="cell">
                          {hzl === undefined ? (
                            <span className="zv-kb-klein">monatlich</span>
                          ) : hzl ? (
                            <span className="zv-pill zv-pill-ok">
                              <ISErledigt />
                              ausgezahlt
                            </span>
                          ) : (
                            <span className="zv-pill zv-pill-achtung">
                              <ISOffen />
                              offen
                            </span>
                          )}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
              <p className="zv-kb-fuss">
                <IInfo />
                Stand = alle nicht stornierten Buchungen seit Aufnahme. Ein Klick auf den Namen öffnet das Konto.
              </p>
            </>
          )}

          {teil === "hauskasse" && (
            <>
              <div className="zv-kb-hauskassen">
                {(ueberblick?.hauskassen ?? []).map((h) => {
                  const imMonat = hausBuchungen.filter((b) => b.standortId === h.standortId);
                  const r = monatsrechnung(imMonat, h.standVorherCent);
                  return (
                    <section key={h.standortId} className="zv-kb-hauskasse" aria-label={`Hauskasse ${h.standortName}`}>
                      <h3>
                        <IStandort />
                        {h.standortName}
                      </h3>
                      <p className="zv-kb-stand-gross zv-mono">{formatBetrag(h.standCent)}</p>
                      <p className="zv-kb-klein">
                        Im Monat: <span className="zv-kb-einnahme">{formatMitVorzeichen(r.einnahmenCent)}</span> /{" "}
                        {formatMitVorzeichen(-r.ausgabenCent)} · Endbestand {formatBetrag(r.endeCent)}
                      </p>
                    </section>
                  );
                })}
              </div>
              <Monatsrechnung
                monat={monat}
                onMonat={setMonat}
                idPrefix="kb-haus"
                kompakt
                rechnung={
                  ueberblick && buchungen
                    ? monatsrechnung(
                        hausBuchungen,
                        ueberblick.hauskassen.reduce((s, h) => s + h.standVorherCent, 0)
                      )
                    : null
                }
              />
              {buchungen && hausBuchungen.length === 0 ? (
                <Leerzustand icon={ILeerKassenbuch}>In diesem Monat gibt es keine Buchungen der Hauskasse.</Leerzustand>
              ) : (
                (ueberblick?.hauskassen ?? [])
                  .filter((h) => hausBuchungen.some((b) => b.standortId === h.standortId))
                  .map((h) => {
                    const eigene = hausBuchungen.filter((b) => b.standortId === h.standortId);
                    return (
                      <div key={h.standortId} className="zv-kb-haus-liste">
                        <h3 className="zv-abschnittstitel">{h.standortName}</h3>
                        <BuchungsListe
                          buchungen={eigene}
                          bezug="keiner"
                          staende={laufendeStaende(eigene, h.standVorherCent)}
                          aktionen={aktionen}
                          ausgewaehltId={ausgewaehltId}
                          label={`Hauskasse ${h.standortName}`}
                        />
                      </div>
                    );
                  })
              )}
            </>
          )}

          <p className="zv-kb-fuss">
            <ISperre />
            Buchungen sind unveränderlich. Korrekturen nur per Storno.
          </p>

          <Seitenpanel offen={kontoKlientId !== null} onSchliessen={() => setKontoKlientId(null)} label="Konto" angedockt>
            {kontoKlientId && (
              <KontoAnsicht
                key={kontoKlientId}
                klientId={kontoKlientId}
                titel={kontoName}
                unterzeile={kontoOffen?.standortName ? `Konto · ${kontoOffen.standortName}` : "Konto"}
                aktualisierung={kontoStand}
                onGeaendert={ladeBuchungen}
                fremdeAktionen={{ aktionen, ausgewaehltId }}
                aktionen={
                  <button type="button" className="zv-btn zv-btn-klein" onClick={() => setFormular({ klientId: kontoKlientId })}>
                    <INeu />
                    Buchung
                  </button>
                }
              />
            )}
          </Seitenpanel>
        </>
      )}

      {dialoge}
    </div>
  );
}
