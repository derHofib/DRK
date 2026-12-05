import { useCallback, useEffect, useRef, useState } from "react";
import { formatBelegnummer, ZAHLUNGSWEG_LABEL } from "@zimmerakte/shared";
import type {
  BenutzerListEintragDto,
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
  IAnhang,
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
  IDrucken,
  IUebersicht,
  IUeberweisung,
  IUnterschrift,
  IVor,
  IZurueckPfeil,
} from "../components/icons";
import { Filterleiste, OptionenFilter, StandortFilter, trifftSuche } from "../components/Listenfilter";
import type { UebergabeStart } from "./HzlUebergabe";
import { formatBetrag, formatDatum, kontextzeile } from "../format";
import { BuchungFormular, type BuchungVorbelegung } from "../components/kassenbuch/BuchungFormular";
import { BuchungsListe } from "../components/kassenbuch/BuchungsListe";
import { useBuchungsAktionen } from "../components/kassenbuch/BuchungDetail";
import { KontoAnsicht } from "../components/kassenbuch/KontoAnsicht";
import { Bestaende } from "../components/kassenbuch/Bestaende";
import { hzlVorschlagCent, laufendeStaende, quittungOeffnen } from "../components/kassenbuch/kassenbuch-logik";
import { HzlUeberweisungen } from "../components/kassenbuch/HzlUeberweisungen";
import { HaeuserAnsicht } from "../components/kassenbuch/HaeuserAnsicht";
import { Monatsumbuchungen } from "../components/kassenbuch/Monatsumbuchungen";

type Teil = "buchungen" | "personen" | "hauskasse";
/** Buchungen je Ladeschritt („Ältere Buchungen laden“). */
const SCHRITT = 100;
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
 *  1. Bestand heute (Konten der Klient:innen, Hauskassen),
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
  // Die letzten Buchungen statt eines Monats (Wunsch 03.12.2026, zuerst
  // war der laufende Monat Standard): Anfang Dezember stand sonst eine
  // leere Seite da. Monate braucht nur noch der Monatsabschluss im Konto.
  // „Ältere laden“ hebt die Grenze schrittweise.
  const [anzahl, setAnzahl] = useState(SCHRITT);
  const [buchungen, setBuchungen] = useState<KassenbuchungDto[] | null>(null);
  const [ueberblick, setUeberblick] = useState<KassenbuchUeberblickDto | null>(null);
  const [hzlWoche, setHzlWoche] = useState<WochenuebersichtEintragDto[]>([]);
  const [suche, setSuche] = useState("");
  const [personFilter, setPersonFilter] = useState("");
  const [typFilter, setTypFilter] = useState("");
  const [richtung, setRichtung] = useState<Richtung | "">("");
  const [gebuchtVonFilter, setGebuchtVonFilter] = useState("");
  const [wegFilter, setWegFilter] = useState<"" | "bar" | "ueberweisung" | "umbuchung">("");
  // Teil 5: "Beleg fehlt" aus „Wartet auf Sie“; Monatsumbuchungen im Dialog.
  const [belegFilter, setBelegFilter] = useState<"" | "fehlt" | "vorhanden">("");
  const [umbuchungOffen, setUmbuchungOffen] = useState(false);
  const [ueberweisungenOffen, setUeberweisungenOffen] = useState(false);
  const [sammelquittungLaeuft, setSammelquittungLaeuft] = useState(false);
  const [kontoKlientId, setKontoKlientId] = useState<string | null>(startFilterKlientId ?? null);
  const [kontoStand, setKontoStand] = useState(0);
  const [formular, setFormular] = useState<BuchungVorbelegung | null>(null);

  // ---- HZL ----
  const initialeWoche = aktuelleIsoWoche();
  const [uebersichtJahr, setUebersichtJahr] = useState(initialeWoche.jahr);
  const [uebersichtWoche, setUebersichtWoche] = useState(initialeWoche.woche);
  const [uebersicht, setUebersicht] = useState<WochenuebersichtEintragDto[]>([]);

  const ladeBuchungen = useCallback(() => {
    if (ansicht === "hzl") return;
    const standortId = filterStandortId || undefined;
    const jetzt = aktuelleIsoWoche();
    // Die Person filtert der Server: unter den letzten Buchungen aller
    // stuende sonst nur ein Teil ihrer Buchungen.
    Promise.all([
      api.kassenbuchungenListe({ standortId, klientId: personFilter || undefined, anzahl }),
      api.kassenbuchUeberblick({ standortId }),
      api.wochenuebersicht(jetzt.jahr, jetzt.woche, standortId).catch(() => [] as WochenuebersichtEintragDto[]),
    ])
      .then(([liste, u, w]) => {
        setBuchungen(liste);
        setUeberblick(u);
        setHzlWoche(w);
        setKontoStand((n) => n + 1);
      })
      .catch((err) => setFehler(err.message));
  }, [ansicht, filterStandortId, personFilter, anzahl]);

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
  // Die Sammelquittung gilt je Haus (Unterschriftenliste am Tisch).
  const sammelStandortId = filterStandortId || (standorte.filter((st) => st.aktiv).length === 1 ? standorte.find((st) => st.aktiv)!.id : "");
  async function sammelquittung() {
    setSammelquittungLaeuft(true);
    setFehler(null);
    try {
      await quittungOeffnen(sammelStandortId, (id) => api.kassenbuchSammelquittungUrl(uebersichtJahr, uebersichtWoche, id));
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Die Sammelquittung konnte nicht erzeugt werden.");
    } finally {
      setSammelquittungLaeuft(false);
    }
  }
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
  // Hauskasse = Bargeld; Bankzeilen eines Hauskontos (Teil 5) zeigt die Haus-Übersicht.
  const hausBuchungen = alle.filter((b) => b.standortId !== null && !b.hauskontoArtId);
  // Die Grenze schneidet die aelteste Buchung ab; „Ältere laden“ zeigen,
  // solange sie gegriffen haben kann.
  const mehrVorhanden = buchungen !== null && buchungen.length >= anzahl;
  const staende = new Map((ueberblick?.konten ?? []).map((k) => [k.klientId, k.standCent]));

  const passtFilter = (b: KassenbuchungDto) =>
    (!typFilter || b.typId === typFilter) &&
    (!wegFilter || b.zahlungsweg === wegFilter) &&
    (!gebuchtVonFilter || b.gebuchtVonName === gebuchtVonFilter) &&
    (!belegFilter || (belegFilter === "fehlt" ? b.belegNoetig && b.belegAnzahl === 0 && !b.storniert : b.belegAnzahl > 0)) &&
    (richtung === ""
      ? true
      : richtung === "einnahmen"
        ? b.betragCent > 0 && !b.storniert
        : richtung === "ausgaben"
          ? b.betragCent < 0 && !b.storniert
          : b.storniert || b.offenerStornoantrag !== null) &&
    trifftSuche(suche, [b.verwendungszweck, b.klientName, b.standortName, b.typBezeichnung, b.gebuchtVonName, formatBelegnummer(b.belegnummer)]);
  // Trifft ein Teil einer Sammelbuchung, zeigen wir die ganze Sammelbuchung:
  // ein einzelner Teil ohne seine Geschwister laese sich wie eine eigene Buchung.
  const treffendeSammeln = new Set(personenBuchungen.filter((b) => b.sammelId && passtFilter(b)).map((b) => b.sammelId));
  const sichtbar = personenBuchungen.filter((b) => (b.sammelId ? treffendeSammeln.has(b.sammelId) : passtFilter(b)));

  const typOptionen = [...new Map(alle.filter((b) => b.typId !== null).map((b) => [b.typId as string, b.typBezeichnung])).entries()]
    .map(([wert, label]) => ({ wert, label }))
    .sort((a, b) => a.label.localeCompare(b.label, "de"));
  const gebuchtVonOptionen = [...new Set(alle.map((b) => b.gebuchtVonName).filter((n): n is string => Boolean(n)))]
    .sort((a, b) => a.localeCompare(b, "de"))
    .map((n) => ({ wert: n, label: n }));
  const filterAktiv = Boolean(filterStandortId || personFilter || typFilter || richtung || gebuchtVonFilter || wegFilter || belegFilter || suche.trim());
  function filterZuruecksetzen() {
    setFilterStandortId("");
    setPersonFilter("");
    setTypFilter("");
    setRichtung("");
    setGebuchtVonFilter("");
    setWegFilter("");
    setBelegFilter("");
    setSuche("");
  }

  // „Wartet auf Sie“: nur, was jetzt Handeln verlangt. Ist nichts offen,
  // entfaellt die Zeile ganz.
  const zuEntscheiden = (ueberblick?.offeneStornoantraege ?? []).filter((b) => b.darfStornoEntscheiden);
  const andereOffen = (ueberblick?.offeneStornoantraege ?? []).length - zuEntscheiden.length;
  const hzlOffen = hzlWoche.filter((e) => !e.bezahlt).length;
  const spartopfZuEntscheiden = ueberblick?.offeneSpartopfAntraege ?? [];
  const jetzt = aktuelleIsoWoche();

  const hzlJePerson = new Map(hzlWoche.map((e) => [e.klientId, e.bezahlt]));
  const konten = (ueberblick?.konten ?? []).filter((k) => trifftSuche(suche, [k.klientName, k.standortName]));
  const kontoOffen = kontoKlientId ? (ueberblick?.konten.find((k) => k.klientId === kontoKlientId) ?? null) : null;
  const kontoName = kontoOffen?.klientName ?? klienten.find((k) => k.id === kontoKlientId)?.vorname;

  const teile: { wert: Teil; label: string; icon: JSX.Element; anzahl: number | null }[] = [
    { wert: "buchungen", label: "Buchungen", icon: <IUebersicht />, anzahl: buchungen ? personenBuchungen.length : null },
    { wert: "personen", label: "Personen", icon: <IKlienten />, anzahl: ueberblick ? ueberblick.konten.length : null },
    { wert: "hauskasse", label: "Häuser", icon: <IStandort />, anzahl: ueberblick ? ueberblick.hauskassen.length : null },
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
            {uebersicht.some((e) => !e.bezahlt && e.hzlAuszahlungsart === "bar") && (
              <button
                type="button"
                className="zv-btn zv-btn-sekundaer"
                disabled={uebergabePruefung}
                onClick={() => void uebergabeStarten(uebersicht.filter((e) => !e.bezahlt && e.hzlAuszahlungsart === "bar").map((e) => e.klientId))}
              >
                <IUnterschrift />
                Alle offenen bar nacheinander
              </button>
            )}
            {uebersicht.some((e) => e.bezahlt) && (
              <button
                type="button"
                className="zv-btn zv-btn-sekundaer"
                disabled={sammelquittungLaeuft || !sammelStandortId}
                title={sammelStandortId ? "Eine Liste aller Auszahlungen dieser Woche zum Ausdrucken" : "Bitte oben ein Haus wählen"}
                onClick={() => void sammelquittung()}
              >
                <IDrucken />
                Sammelquittung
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
          (["bar", "ueberweisung"] as const).map((weg) => {
            // Getrennt nach Vorgabe aus der Akte (Konzept 05.12.2026): die
            // Barauszahlung passiert am Tisch mit Unterschrift, die
            // Ueberweisungen gesammelt am Schreibtisch.
            const gruppe = uebersicht.filter((e) => (e.bezahlt && e.zahlungsweg ? e.zahlungsweg === weg : e.hzlAuszahlungsart === weg));
            if (gruppe.length === 0) return null;
            const offeneUeberweisungen = gruppe.filter((e) => !e.bezahlt);
            const offeneSumme = offeneUeberweisungen.reduce((s, e) => s + (hzlVorschlagCent(e) ?? 0), 0);
            return (
              <div key={weg} className="zv-kb-hzl-gruppe">
                <div className="zv-kb-abschnitt-kopf">
                  <h4 className="zv-kb-abschnitt">
                    {weg === "bar" ? <IAuszahlen /> : <IUeberweisung />}
                    {weg === "bar" ? "Bar" : "Überweisung"} · {gruppe.length}
                  </h4>
                  {weg === "ueberweisung" && offeneUeberweisungen.length > 0 && (
                    <button type="button" className="zv-btn zv-btn-sekundaer zv-btn-klein" onClick={() => setUeberweisungenOffen(true)}>
                      <IUeberweisung />
                      {offeneUeberweisungen.length === 1 ? "1 Überweisung buchen" : `${offeneUeberweisungen.length} Überweisungen buchen`} · {formatBetrag(offeneSumme)}
                    </button>
                  )}
                </div>
                <div className="zv-journal-wrapper" role="region" aria-label={`HZL ${weg === "bar" ? "bar" : "per Überweisung"}`} tabIndex={0}>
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
                      {gruppe.map((e) => {
                        const vorschlag = hzlVorschlagCent(e);
                        return (
                          <tr key={e.klientId}>
                            <td>
                              {e.klientName}
                              {e.regel && !e.bezahlt && (
                                <span className="zv-todo-meta zv-kb-regel-hinweis" data-pruefung="regel-hinweis">
                                  {" "}
                                  · {e.regel.art === "kein-anteil" ? "Woche ohne Anteil (Monat hat 4 Auszahlungen)" : e.regel.text}
                                </span>
                              )}
                              {!e.regel && e.plan.length >= 2 && (
                                <span className="zv-todo-meta">
                                  {" "}
                                  · {e.plan.map((t) => t.typBezeichnung).join(", ")}
                                </span>
                              )}
                              {weg === "ueberweisung" && !e.bezahlt && (
                                <span className="zv-todo-meta"> · {e.ibanKurz ?? "keine IBAN in der Akte"}</span>
                              )}
                            </td>
                            <td>
                              <span className={`zv-pill ${e.bezahlt ? "zv-pill-ok" : "zv-pill-achtung"}`}>
                                {e.bezahlt ? <ISErledigt /> : <ISOffen />}
                                {e.bezahlt ? (e.zahlungsweg === "ueberweisung" ? "Überwiesen" : "Ausgezahlt") : "Offen"}
                              </span>
                              {e.bezahlt && e.datum && <span className="zv-todo-meta"> am {formatDatum(e.datum)}</span>}
                            </td>
                            <td className="zv-journal-zahl zv-mono">
                              {e.bezahlt
                                ? formatBetrag(e.summeCent ?? e.betragCent ?? 0)
                                : vorschlag !== null
                                  ? <span className="zv-kb-klein" title={e.regel ? "Anteil aus der Auszahlungsregel" : "Vorschlag aus Auszahlungsplan bzw. letzter HZL"}>{formatBetrag(vorschlag)}</span>
                                  : ""}
                            </td>
                            <td className="zv-journal-aktionen">
                              {!e.bezahlt && (
                                <>
                                  {weg === "bar" && (
                                    <button
                                      type="button"
                                      className="zv-btn zv-btn-klein"
                                      disabled={uebergabePruefung}
                                      onClick={() => void uebergabeStarten([e.klientId])}
                                    >
                                      <IUnterschrift />
                                      Auszahlen + unterschreiben
                                    </button>
                                  )}
                                  <button type="button" className="zv-link-btn" onClick={() => setFormular({ klientId: e.klientId, art: "ausgabe", isoJahr: uebersichtJahr, isoWoche: uebersichtWoche })}>
                                    <IAuszahlen />
                                    Manuell buchen
                                  </button>
                                </>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })
        )}
        {ueberweisungenOffen && (
          <HzlUeberweisungen
            jahr={uebersichtJahr}
            woche={uebersichtWoche}
            eintraege={uebersicht.filter((e) => !e.bezahlt && e.hzlAuszahlungsart === "ueberweisung")}
            typen={typen}
            onSchliessen={() => setUeberweisungenOffen(false)}
            onGebucht={() => ladeUebersicht(uebersichtJahr, uebersichtWoche)}
          />
        )}
      </section>
      )}

      {ansicht === "buchungen" && (
        <>
          <Bestaende ueberblick={ueberblick} hinweis={standortName ? `in ${standortName}` : undefined} />

          {(zuEntscheiden.length > 0 ||
            andereOffen > 0 ||
            hzlOffen > 0 ||
            spartopfZuEntscheiden.length > 0 ||
            (ueberblick?.monatsumbuchungenFaellig ?? 0) > 0 ||
            (ueberblick?.ohneBeleg ?? 0) > 0 ||
            (ueberblick?.regelnLaufenAus.length ?? 0) > 0) && (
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
              {spartopfZuEntscheiden.length > 0 && (
                <div className="zv-kb-wartet-eintrag zv-kb-wartet-achtung">
                  <ISOffen />
                  <span>
                    <strong>
                      {spartopfZuEntscheiden.length === 1
                        ? "1 Auszahlung aus dem Spartopf wartet"
                        : `${spartopfZuEntscheiden.length} Auszahlungen aus dem Spartopf warten`}
                    </strong>{" "}
                    auf Ihre Freigabe · {spartopfZuEntscheiden[0].klientName}, {spartopfZuEntscheiden[0].anschaffung}{" "}
                    {formatBetrag(spartopfZuEntscheiden[0].betragCent)}
                  </span>
                  <button type="button" className="zv-link-btn" onClick={() => setKontoKlientId(spartopfZuEntscheiden[0].klientId)}>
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
              {(ueberblick?.monatsumbuchungenFaellig ?? 0) > 0 && (
                <div className="zv-kb-wartet-eintrag zv-kb-wartet-achtung" data-pruefung="wartet-umbuchung">
                  <ISOffen />
                  <span>
                    <strong>Monatsumbuchung:</strong> {ueberblick!.monatsumbuchungenFaellig}{" "}
                    {ueberblick!.monatsumbuchungenFaellig === 1 ? "Person" : "Personen"} mit fälligen Abzügen (Spargeld, Stromgeld …)
                  </span>
                  <button type="button" className="zv-link-btn" onClick={() => setUmbuchungOffen(true)}>
                    Prüfen und buchen
                    <IVor />
                  </button>
                </div>
              )}
              {(ueberblick?.ohneBeleg ?? 0) > 0 && (
                <div className="zv-kb-wartet-eintrag zv-kb-wartet-info">
                  <IInfo />
                  <span>
                    <strong>
                      {ueberblick!.ohneBeleg === 1 ? "1 Buchung wartet" : `${ueberblick!.ohneBeleg} Buchungen warten`}
                    </strong>{" "}
                    auf einen Beleg (Bon oder Rechnung)
                  </span>
                  <button type="button" className="zv-link-btn" onClick={() => { setTeil("buchungen"); setBelegFilter("fehlt"); }}>
                    Zeigen
                    <IVor />
                  </button>
                </div>
              )}
              {(ueberblick?.regelnLaufenAus ?? []).map((r) => (
                <div key={r.klientId} className="zv-kb-wartet-eintrag zv-kb-wartet-info">
                  <IInfo />
                  <span>
                    <strong>Auszahlungsregel endet:</strong> {r.klientName} am {formatDatum(r.giltBis)}, noch keine neue Regel
                  </span>
                  <button type="button" className="zv-link-btn" onClick={() => setKontoKlientId(r.klientId)}>
                    Zum Konto
                    <IVor />
                  </button>
                </div>
              ))}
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
                    id: "zahlungsweg",
                    label: "Zahlungsweg",
                    icon: <IUeberweisung />,
                    wert: wegFilter ? ZAHLUNGSWEG_LABEL[wegFilter] : null,
                    optionen: (Object.keys(ZAHLUNGSWEG_LABEL) as (keyof typeof ZAHLUNGSWEG_LABEL)[]).map((w) => ({ wert: w, label: ZAHLUNGSWEG_LABEL[w] })),
                    gewaehlt: wegFilter || null,
                    onWaehlen: (w) => setWegFilter(w as typeof wegFilter),
                    onEntfernen: () => setWegFilter(""),
                  },
                  {
                    id: "beleg",
                    label: "Beleg",
                    icon: <IAnhang />,
                    wert: belegFilter === "fehlt" ? "Beleg fehlt" : belegFilter === "vorhanden" ? "Mit Beleg" : null,
                    optionen: [
                      { wert: "fehlt", label: "Beleg fehlt" },
                      { wert: "vorhanden", label: "Mit Beleg" },
                    ],
                    gewaehlt: belegFilter || null,
                    onWaehlen: (w) => setBelegFilter(w as typeof belegFilter),
                    onEntfernen: () => setBelegFilter(""),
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
                  {personenBuchungen.length === 0 ? "Es gibt noch keine Buchungen." : "Keine Buchung passt zu diesem Filter."}
                </Leerzustand>
              ) : (
                <BuchungsListe buchungen={sichtbar} bezug="person" aktionen={aktionen} ausgewaehltId={ausgewaehltId} label="Letzte Buchungen" />
              )}
              {mehrVorhanden && (
                <div className="zv-kb-mehr">
                  <span className="zv-kb-klein">
                    Die letzten {buchungen?.length} Buchungen{filterAktiv ? " · Filter und Suche gelten für diese" : ""}
                  </span>
                  <button type="button" className="zv-btn zv-btn-sekundaer zv-btn-klein" onClick={() => setAnzahl((n) => n + SCHRITT)}>
                    Ältere Buchungen laden
                  </button>
                </div>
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
                    <span role="columnheader">Letzte Buchung</span>
                    <span role="columnheader">Buchungen</span>
                    <span role="columnheader">HZL KW {jetzt.woche}</span>
                  </div>
                  {konten.map((k) => {
                    const hzl = hzlJePerson.get(k.klientId);
                    return (
                      <div key={k.klientId} role="row" className={`zv-kb-konto-zeile${kontoKlientId === k.klientId ? " zv-kb-ausgewaehlt" : ""}`}>
                        <span role="cell" className="zv-kb-konto-name">
                          <button type="button" className="zv-kb-oeffnen" onClick={() => setKontoKlientId(k.klientId)}>
                            {k.klientName}
                          </button>
                          <small>
                            {k.standortName ?? "ohne Zimmer"}
                            {/* Spartopf getrennt vom Stand: er liegt auf dem Traegerkonto, nicht in der Kasse. */}
                            {k.angespartCent !== 0 && ` · ${formatBetrag(k.angespartCent)} angespart`}
                          </small>
                        </span>
                        <span role="cell" className={`zv-mono zv-kb-konto-stand${k.standCent < 0 ? " zv-kb-negativ" : ""}`}>
                          {formatBetrag(k.standCent)}
                        </span>
                        <span role="cell" className="zv-mono" data-label="Letzte Buchung">
                          {k.letzteBuchung ? formatDatum(k.letzteBuchung) : "–"}
                        </span>
                        <span role="cell" className="zv-mono" data-label="Buchungen">
                          {k.anzahlBuchungen}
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
              <HaeuserAnsicht standortFilter={filterStandortId} />
              <h3 className="zv-abschnittstitel">Hauskasse: letzte Buchungen</h3>
              {buchungen && hausBuchungen.length === 0 ? (
                <Leerzustand icon={ILeerKassenbuch}>Unter den letzten Buchungen ist keine der Hauskasse.</Leerzustand>
              ) : (
                (ueberblick?.hauskassen ?? [])
                  .filter((h) => hausBuchungen.some((b) => b.standortId === h.standortId))
                  .map((h) => {
                    const eigene = hausBuchungen.filter((b) => b.standortId === h.standortId);
                    // Geladen sind nur die neuesten Buchungen: der Stand vor
                    // der aeltesten geladenen ergibt sich rueckwaerts aus dem
                    // Stand heute.
                    const vorher = h.standCent - eigene.filter((b) => !b.storniert).reduce((sum, b) => sum + b.betragCent, 0);
                    return (
                      <div key={h.standortId} className="zv-kb-haus-liste">
                        <h3 className="zv-abschnittstitel">{h.standortName}</h3>
                        <BuchungsListe
                          buchungen={eigene}
                          bezug="keiner"
                          staende={laufendeStaende(eigene, vorher)}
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

          {umbuchungOffen && (
            <Monatsumbuchungen
              onSchliessen={() => setUmbuchungOffen(false)}
              onGebucht={() => ladeBuchungen()}
            />
          )}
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
