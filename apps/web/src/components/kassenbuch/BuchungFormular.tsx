import { FormEvent, useEffect, useState } from "react";
import { formatBelegnummer } from "@zimmerakte/shared";
import type {
  BenutzerListEintragDto,
  KassenbuchungDto,
  KassenbuchungTypDto,
  KassenbuchVorgabeDto,
  KlientListEintragDto,
  StandortDto,
} from "@zimmerakte/shared";
import { api } from "../../api/client";
import { einreihen, entfernen, senden } from "../../offline/warteschlange";
import { Datumsfeld } from "../Datumsfeld";
import { Modal } from "../Modal";
import { SignaturePad } from "../SignaturePad";
import { IAbbrechen, IAusgabe, IBestaetigen, IDrucken, IEinnahme, IFehler, IHauskonto, IKlienten, INeu, IStandort, IUeberweisung, IAuszahlen } from "../icons";
import { BelegeBereich } from "./BelegeBereich";
import type { HauskontoArtDto } from "@zimmerakte/shared";
import { formatBetrag, heuteBerlin } from "../../format";
import { centAusEingabe, isoWocheVonTag, montagDerWoche, quittungOeffnen, wochenSpanne } from "./kassenbuch-logik";

export type Buchungsart = "ausgabe" | "einnahme";

interface TeilZeile {
  typId: string;
  /** Text wie eingegeben ("20,50"), erst beim Speichern in Cent. */
  betrag: string;
  zweck: string;
}

export interface BuchungVorbelegung {
  klientId?: string;
  art?: Buchungsart;
  /** HZL fuer eine bestimmte Woche (aus der HZL-Seite, „Manuell buchen“). */
  isoJahr?: number;
  isoWoche?: number;
}

/**
 * Neue Buchung in der Reihenfolge, in der man darueber nachdenkt:
 * Buchungsart → Konto → Buchungstyp → Betrag/Datum → Zweck → Unterschrift.
 *
 * Was gegenueber dem alten Formular anders ist und warum (Konzept 03.12.2026):
 *  - Das alte Formular startete mit Typ „HZL“ und Richtung „Einzahlung (+)“ --
 *    eine Kombination, die es fachlich nicht gibt. Jetzt kommt die
 *    Buchungsart zuerst, und angeboten werden nur Typen, die dazu passen
 *    (HZL ist immer eine Ausgabe an eine Person).
 *  - Die HZL-Woche kommt aus dem Datum statt aus zwei Zahlenfeldern; „andere
 *    Woche“ bleibt fuer Nachbuchungen.
 *  - Vor dem Speichern steht der neue Stand der Person da. Unter null ist nur
 *    ein Hinweis, keine Sperre (Entscheidung 03.12.2026): eine fehlende
 *    Einnahme vom Amt darf die Auszahlung an die Person nicht blockieren.
 *  - Begriffe aus der Buchhaltung (Einnahme/Ausgabe, Konto, Buchungstyp),
 *    keine Umgangssprache -- ausdruecklich so gewuenscht.
 *
 * An den Server geht dieselbe Anfrage wie vorher (Vorzeichen, Typ, ISO-Woche,
 * Unterschrift), auch offline ueber die Warteschlange.
 *
 * Erweiterung 05.12.2026 (Migration 0094):
 *  - Zahlungsweg Bar/Überweisung. Vorgabe kommt aus der Akte (Stammdaten →
 *    HZL-Auszahlung), gilt fuer jede Ausgabe an die Person, nicht nur HZL --
 *    wer sein Geld ueberwiesen bekommt, bekommt auch Taschengeld ueberwiesen.
 *    Unterschrieben wird nur bei Ausgabe + bar: eine Unterschrift unter einer
 *    Ueberweisung saehe aus wie eine Barübergabe (der Server lehnt sie ab).
 *  - „Mehrere Teile“: eine Auszahlung, die aus HZL, Stromgeld, Spargeld …
 *    besteht. Vorbelegt aus dem Auszahlungsplan der Akte. Spargeld bewegt kein
 *    Geld (Umbuchung in den Spartopf), braucht also keine Unterschrift.
 *  - „Anschaffung aus Erspartem“ steht hier nicht zur Wahl: sie laeuft ueber
 *    „Aus Spartopf auszahlen“ im Konto, weil sie eine Freigabe braucht.
 *  - Nach dem Buchen bleibt das Fenster mit der Belegnummer offen, damit die
 *    Quittung direkt gedruckt werden kann (der Moment, in dem die Person noch
 *    am Tisch sitzt).
 */
export function BuchungFormular({
  klienten,
  standorte,
  mitarbeitende,
  typen,
  staende,
  vorbelegung,
  onSchliessen,
  onGebucht,
}: {
  klienten: KlientListEintragDto[];
  standorte: StandortDto[];
  mitarbeitende: BenutzerListEintragDto[];
  typen: KassenbuchungTypDto[];
  /** Stand je Klient:in (aus dem Ueberblick) fuer die Vorschau; fehlt eine Person, keine Vorschau. */
  staende: Map<string, number>;
  vorbelegung: BuchungVorbelegung | null;
  onSchliessen: () => void;
  /** "wartet": offline eingereiht, kommt spaeter an. */
  onGebucht: (ergebnis: "gebucht" | "wartet") => void;
}) {
  const [art, setArt] = useState<Buchungsart>(vorbelegung?.art ?? "ausgabe");
  const [ziel, setZiel] = useState<"klient" | "standort">("klient");
  const [klientId, setKlientId] = useState(vorbelegung?.klientId ?? "");
  const [standortId, setStandortId] = useState("");
  const [datum, setDatum] = useState(heuteBerlin());
  const [betrag, setBetrag] = useState("");
  const [zweck, setZweck] = useState<string | null>(null);
  const [andereWoche, setAndereWoche] = useState(vorbelegung?.isoWoche !== undefined);
  const [isoJahr, setIsoJahr] = useState(vorbelegung?.isoJahr ?? isoWocheVonTag(heuteBerlin()).jahr);
  const [isoWoche, setIsoWoche] = useState(vorbelegung?.isoWoche ?? isoWocheVonTag(heuteBerlin()).woche);
  const [unterschrift, setUnterschrift] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [wirdGespeichert, setWirdGespeichert] = useState(false);
  const [vorgabe, setVorgabe] = useState<KassenbuchVorgabeDto | null>(null);
  /** null = Vorgabe aus der Akte (bzw. bar) -- erst eine Wahl der Person ueberschreibt sie. */
  const [wegWahl, setWegWahl] = useState<"bar" | "ueberweisung" | null>(null);
  const [vermerk, setVermerk] = useState("");
  const [mehrereTeile, setMehrereTeile] = useState(false);
  const [teile, setTeile] = useState<TeilZeile[]>([]);
  const [gebucht, setGebucht] = useState<KassenbuchungDto | null>(null);
  const [quittungFehler, setQuittungFehler] = useState<string | null>(null);
  // Teil 5: Bankzahlung eines Hauses auf ein Hauskonto (z. B. Abschlag Strom).
  const [hauskonten, setHauskonten] = useState<HauskontoArtDto[]>([]);
  const [hauskontoId, setHauskontoId] = useState("");
  useEffect(() => {
    api.hauskonten().then((h) => setHauskonten(h.filter((x) => x.aktiv))).catch(() => setHauskonten([]));
  }, []);

  const kontoKlientId = ziel === "klient" ? klientId : "";
  useEffect(() => {
    setVorgabe(null);
    setWegWahl(null);
    if (!kontoKlientId) return;
    let aktiv = true;
    // Offline oder ohne Recht: ohne Vorgabe weiter (bar), das Formular bleibt nutzbar.
    api
      .kassenbuchVorgabe(kontoKlientId)
      .then((v) => aktiv && setVorgabe(v))
      .catch(() => undefined);
    return () => {
      aktiv = false;
    };
  }, [kontoKlientId]);

  const passendeTypen = typen.filter(
    (t) =>
      t.aktiv &&
      t.spartopf !== "auszahlen" &&
      (!t.istHzl || (ziel === "klient" && art === "ausgabe")) &&
      (t.spartopf !== "ansparen" || (ziel === "klient" && art === "ausgabe")) &&
      // Einbehalten geht nur vom Konto einer Person aus, als Ausgabe.
      (!t.hauskontoArtId || (ziel === "klient" && art === "ausgabe"))
  );
  const standardTyp = () => (art === "ausgabe" && ziel === "klient" ? passendeTypen.find((t) => t.istHzl) : undefined) ?? passendeTypen[0];
  const [typIdWahl, setTypIdWahl] = useState<string | null>(null);
  // Passt die getroffene Wahl nach einem Wechsel von Art oder Konto nicht
  // mehr, faellt sie auf den Standard zurueck, statt unsichtbar stehen zu bleiben.
  const typ = passendeTypen.find((t) => t.id === typIdWahl) ?? standardTyp();
  const teilTypen = teile.map((t) => passendeTypen.find((p) => p.id === t.typId));
  const istHzl = mehrereTeile ? teilTypen.some((t) => t?.istHzl) : (typ?.istHzl ?? false);
  const vorgabeWeg = ziel === "klient" && art === "ausgabe" ? (vorgabe?.hzlAuszahlungsart ?? "bar") : "bar";
  const aufHauskonto = ziel === "standort" && hauskontoId !== "";
  // Ein Hauskonto ist ein Bankkonto des Hauses: dort nur Überweisung (DB-CHECK).
  const zahlungsweg = aufHauskonto ? "ueberweisung" : (wegWahl ?? vorgabeWeg);

  const woche = andereWoche ? { jahr: isoJahr, woche: isoWoche } : isoWocheVonTag(datum || heuteBerlin());
  const montag = montagDerWoche(woche.jahr, woche.woche);
  const sonntagDatum = new Date(`${montag}T00:00:00Z`);
  sonntagDatum.setUTCDate(sonntagDatum.getUTCDate() + 6);
  const spanne = wochenSpanne(montag, sonntagDatum.toISOString().slice(0, 10));
  const zweckVorschlag = istHzl ? `HZL-Auszahlung KW ${woche.woche}` : "";
  const zweckWert = zweck ?? zweckVorschlag;

  const teilCent = teile.map((t) => centAusEingabe(t.betrag));
  const betragCentAbs = mehrereTeile ? teilCent.reduce((s, c) => s + (Number.isFinite(c) ? c : 0), 0) : centAusEingabe(betrag);
  const teileGueltig = teile.length > 0 && teilCent.every((c) => Number.isFinite(c) && c > 0) && teilTypen.every(Boolean);
  const betragGueltig = Number.isFinite(betragCentAbs) && betragCentAbs > 0 && (!mehrereTeile || teileGueltig);
  const betragCent = art === "ausgabe" ? -betragCentAbs : betragCentAbs;
  const klient = klienten.find((k) => k.id === klientId);
  const standAlt = ziel === "klient" && klientId ? staende.get(klientId) : undefined;
  // Spargeld bleibt beim Traeger: es senkt „verfuegbar“, aber es fliesst kein Geld.
  const bewegtCent = mehrereTeile
    ? teile.reduce((s, _t, i) => s + (teilTypen[i]?.spartopf === "ansparen" || teilTypen[i]?.hauskontoArtId || !Number.isFinite(teilCent[i]) ? 0 : teilCent[i]), 0)
    : typ?.spartopf === "ansparen" || typ?.hauskontoArtId
      ? 0
      : betragCentAbs;
  const standNeu = standAlt !== undefined && betragGueltig ? standAlt + betragCent : undefined;
  const brauchtUnterschrift = art === "ausgabe" && zahlungsweg === "bar" && bewegtCent > 0;
  const nurEinbehalten = !mehrereTeile && Boolean(typ?.hauskontoArtId);
  const vorStichtag = Boolean(vorgabe?.startwertStichtag && datum && datum < vorgabe.startwertStichtag);

  function teileStarten() {
    const plan = art === "ausgabe" ? (vorgabe?.plan ?? []).filter((p) => passendeTypen.some((t) => t.id === p.typId)) : [];
    if (plan.length >= 2) {
      setTeile(plan.map((p) => ({ typId: p.typId, betrag: (p.betragCent / 100).toFixed(2).replace(".", ","), zweck: p.zweck ?? "" })));
    } else {
      // Ohne Plan: das bisher Eingetragene als erster Teil, ein leerer zweiter.
      const zweiter = passendeTypen.find((t) => t.id !== typ?.id);
      setTeile([
        { typId: typ?.id ?? "", betrag, zweck: zweck ?? "" },
        { typId: zweiter?.id ?? "", betrag: "", zweck: "" },
      ]);
    }
    setMehrereTeile(true);
  }

  // Sobald die Person feststeht, den Auszahlungsplan der Akte vorschlagen
  // (Konzept: „Aus dem Auszahlungsplan der Akte übernommen · änderbar“) --
  // einmal je Person und nur, solange noch nichts eingetragen ist.
  const [planFuer, setPlanFuer] = useState<string | null>(null);
  useEffect(() => {
    if (!vorgabe || planFuer === kontoKlientId || art !== "ausgabe" || vorgabe.plan.length === 0) return;
    setPlanFuer(kontoKlientId);
    if (betrag !== "" || mehrereTeile) return;
    if (vorgabe.plan.length >= 2) teileStarten();
    else if (passendeTypen.some((t) => t.id === vorgabe.plan[0].typId)) {
      setTypIdWahl(vorgabe.plan[0].typId);
      setBetrag((vorgabe.plan[0].betragCent / 100).toFixed(2).replace(".", ","));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vorgabe]);

  function teilAendern(i: number, aenderung: Partial<TeilZeile>) {
    setTeile((alt) => alt.map((t, j) => (j === i ? { ...t, ...aenderung } : t)));
  }

  const gewaehlterStandortName = standorte.find((s) => s.id === standortId)?.name;
  const amStandort = gewaehlterStandortName ? klienten.filter((k) => k.aktuellesZimmer?.standortName === gewaehlterStandortName) : [];
  const teilnehmerOptionen = amStandort.length > 0 ? amStandort : klienten;

  async function speichern(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // Vor dem ersten await merken (CLAUDE.md, Fallstricke).
    const form = new FormData(e.currentTarget);
    setFehler(null);
    if (!mehrereTeile && !typ) return setFehler("Für diese Buchungsart ist kein Buchungstyp angelegt.");
    if (mehrereTeile && !teilTypen.every(Boolean)) return setFehler("Bitte für jeden Teil einen Buchungstyp wählen.");
    if (mehrereTeile && teile.length < 2) return setFehler("Eine Sammelbuchung braucht mindestens zwei Teile.");
    if (!betragGueltig) return setFehler(mehrereTeile ? "Bitte für jeden Teil einen Betrag größer als 0 eingeben, z. B. 20,00." : "Bitte einen Betrag größer als 0 eingeben, z. B. 20,00.");
    if (brauchtUnterschrift && !unterschrift) return setFehler("Für eine Barauszahlung wird eine Unterschrift benötigt.");
    if (!mehrereTeile && typ?.kommentarPflicht && !zweckWert.trim()) return setFehler("Bitte einen Zweck angeben.");
    if (mehrereTeile && teile.some((t, i) => teilTypen[i]?.kommentarPflicht && !t.zweck.trim() && !zweckWert.trim())) {
      return setFehler("Bitte bei jedem Teil, dessen Typ einen Zweck verlangt, einen Zweck angeben.");
    }
    if (vorStichtag) return setFehler("Vor dem Stichtag des Startwerts kann nicht gebucht werden.");
    const vorzeichen = art === "ausgabe" ? -1 : 1;
    setWirdGespeichert(true);
    try {
      // Erst einreihen, dann senden -- auch mit Verbindung (offline/warteschlange.ts).
      const eintrag = einreihen({
        klientId: ziel === "klient" ? klientId : undefined,
        standortId: ziel === "standort" ? standortId : undefined,
        datum,
        betragCent,
        verwendungszweck: zweckWert.trim(),
        typId: mehrereTeile ? undefined : typ!.id,
        teile: mehrereTeile
          ? teile.map((t, i) => ({ typId: t.typId, betragCent: vorzeichen * teilCent[i], verwendungszweck: t.zweck.trim() || undefined }))
          : undefined,
        zahlungsweg,
        zahlungsvermerk: zahlungsweg === "ueberweisung" && vermerk.trim() ? vermerk.trim() : undefined,
        isoJahr: istHzl ? woche.jahr : undefined,
        isoWoche: istHzl ? woche.woche : undefined,
        unterschriftBase64: brauchtUnterschrift ? (unterschrift ?? undefined) : undefined,
        teilnehmerKlientIds: ziel === "standort" ? form.getAll("teilnehmerKlientIds").map(String) : undefined,
        teilnehmerBenutzerIds: ziel === "standort" ? form.getAll("teilnehmerBenutzerIds").map(String) : undefined,
        hauskontoArtId: aufHauskonto ? hauskontoId : undefined,
      });
      const { ergebnis, fehler: sendeFehler, buchung } = await senden(eintrag);
      if (ergebnis === "abgelehnt") {
        // Das Formular ist noch offen: hier korrigieren statt spaeter in der Warteschlange suchen.
        entfernen(eintrag.schluessel);
        setFehler(sendeFehler instanceof Error ? sendeFehler.message : "Die Buchung konnte nicht gespeichert werden.");
        return;
      }
      if (ergebnis === "gebucht" && buchung) {
        setGebucht(buchung);
        return;
      }
      onGebucht(ergebnis);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Die Buchung konnte nicht gespeichert werden.");
    } finally {
      setWirdGespeichert(false);
    }
  }

  const artText = art === "ausgabe" ? "Ausgabe" : "Einnahme";

  if (gebucht) {
    const schliessen = () => onGebucht("gebucht");
    return (
      <Modal titel="Gebucht" onClose={schliessen}>
        <div className="zv-kb-formular">
          <div className="zv-hinweis zv-hinweis-erfolg" role="status">
            <IBestaetigen />
            <span>
              Gebucht als <strong className="zv-mono">{formatBelegnummer(gebucht.belegnummer)}</strong> · {formatBetrag(Math.abs(gebucht.betragCent))}
              {gebucht.zahlungsweg === "ueberweisung" ? " · Überweisung" : ""}
            </span>
          </div>
          {gebucht.zahlungsweg === "ueberweisung" && (
            <p className="zv-kb-hinweiszeile">Die Überweisung selbst führen Sie im Online-Banking aus. Der Beleg heißt „Auszahlungsbeleg“ und braucht keine Unterschrift.</p>
          )}
          {quittungFehler && (
            <div className="zv-hinweis zv-hinweis-fehler" role="alert">
              <IFehler />
              {quittungFehler}
            </div>
          )}
          <BelegeBereich kassenbuchungId={gebucht.id} belegNoetig={gebucht.belegNoetig} />
          <div className="zv-aktionen-reihe">
            <button
              type="button"
              className="zv-btn"
              onClick={() => {
                setQuittungFehler(null);
                quittungOeffnen(gebucht.id, api.kassenbuchQuittungUrl).catch((err) =>
                  setQuittungFehler(err instanceof Error ? err.message : "Die Quittung konnte nicht erzeugt werden.")
                );
              }}
            >
              <IDrucken />
              {gebucht.zahlungsweg === "ueberweisung" ? "Auszahlungsbeleg öffnen" : "Quittung öffnen"}
            </button>
            <button type="button" className="zv-btn zv-btn-sekundaer" onClick={schliessen}>
              Fertig
            </button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal titel="Neue Buchung" onClose={onSchliessen}>
      <form onSubmit={speichern} className="zv-kb-formular">
        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler" role="alert">
            <IFehler />
            {fehler}
          </div>
        )}

        <fieldset className="zv-kb-feldgruppe">
          <legend>1 · Buchungsart</legend>
          <div className="zv-kb-art" role="radiogroup" aria-label="Buchungsart">
            {(
              [
                ["ausgabe", "Ausgabe", "Auszahlung an Klient:in, Einkauf", <IAusgabe key="a" />],
                ["einnahme", "Einnahme", "Zahlungseingang vom Amt, Rückzahlung", <IEinnahme key="e" />],
              ] as const
            ).map(([wert, titel, text, icon]) => (
              <button
                key={wert}
                type="button"
                role="radio"
                aria-checked={art === wert}
                className={art === wert ? "zv-kb-art-wahl active" : "zv-kb-art-wahl"}
                onClick={() => setArt(wert)}
              >
                {icon}
                <span>
                  <strong>{titel}</strong>
                  <small>{text}</small>
                </span>
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="zv-kb-feldgruppe">
          <legend>2 · Konto</legend>
          {!vorbelegung?.klientId && (
            <div className="zv-segmented" role="radiogroup" aria-label="Konto">
              <button type="button" role="radio" aria-checked={ziel === "klient"} className={ziel === "klient" ? "active" : ""} onClick={() => setZiel("klient")}>
                <IKlienten />
                Person
              </button>
              <button type="button" role="radio" aria-checked={ziel === "standort"} className={ziel === "standort" ? "active" : ""} onClick={() => setZiel("standort")}>
                <IStandort />
                Hauskasse
              </button>
            </div>
          )}
          {ziel === "klient" ? (
            <div className="zv-field">
              <label htmlFor="kb-konto-person">Klient:in</label>
              <select id="kb-konto-person" required value={klientId} onChange={(e) => setKlientId(e.target.value)} autoFocus={!vorbelegung?.klientId}>
                <option value="" disabled>
                  Bitte wählen
                </option>
                {klienten.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.vorname} {k.nachname}
                    {k.aktuellesZimmer ? ` · ${k.aktuellesZimmer.standortName}` : ""}
                  </option>
                ))}
              </select>
              {standAlt !== undefined && <span className="zv-kb-klein">Stand heute {formatBetrag(standAlt)}</span>}
            </div>
          ) : (
            <>
              <div className="zv-field">
                <label htmlFor="kb-konto-haus">Haus</label>
                <select id="kb-konto-haus" required value={standortId} onChange={(e) => setStandortId(e.target.value)} autoFocus>
                  <option value="" disabled>
                    Bitte wählen
                  </option>
                  {standorte.filter((s) => s.aktiv).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              {hauskonten.length > 0 && (
                <div className="zv-field">
                  <label htmlFor="kb-konto-hauskonto">Konto des Hauses</label>
                  <select id="kb-konto-hauskonto" value={hauskontoId} onChange={(e) => setHauskontoId(e.target.value)}>
                    <option value="">Hauskasse (Bargeld)</option>
                    {hauskonten.map((h) => (
                      <option key={h.id} value={h.id}>
                        Hauskonto {h.bezeichnung} (Überweisung)
                      </option>
                    ))}
                  </select>
                  {aufHauskonto && <span className="zv-kb-klein">Zahlung vom Bankkonto, z. B. Abschlag an die Stadtwerke. Geht nicht an DATEV.</span>}
                </div>
              )}
              <div className="zv-field-row">
                <div className="zv-field">
                  <label htmlFor="kb-teilnehmer-klienten">Teilnehmende Klient:innen (optional)</label>
                  <select id="kb-teilnehmer-klienten" name="teilnehmerKlientIds" multiple size={4}>
                    {teilnehmerOptionen.map((k) => (
                      <option key={k.id} value={k.id}>
                        {k.vorname} {k.nachname}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="zv-field">
                  <label htmlFor="kb-teilnehmer-ma">Teilnehmende Mitarbeitende (optional)</label>
                  <select id="kb-teilnehmer-ma" name="teilnehmerBenutzerIds" multiple size={4}>
                    {mitarbeitende.filter((m) => m.aktiv).map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </>
          )}
        </fieldset>

        <fieldset className="zv-kb-feldgruppe">
          <legend>3 · Buchungstyp</legend>
          <div className="zv-segmented" role="radiogroup" aria-label="Aufteilung">
            <button type="button" role="radio" aria-checked={!mehrereTeile} className={!mehrereTeile ? "active" : ""} onClick={() => setMehrereTeile(false)}>
              Ein Betrag
            </button>
            <button type="button" role="radio" aria-checked={mehrereTeile} className={mehrereTeile ? "active" : ""} onClick={() => !mehrereTeile && teileStarten()}>
              Mehrere Teile
            </button>
          </div>
          {!mehrereTeile ? (
            <div className="zv-kb-chips" role="radiogroup" aria-label="Buchungstyp">
              {passendeTypen.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={typ?.id === t.id}
                  className={typ?.id === t.id ? "zv-kb-chip active" : "zv-kb-chip"}
                  onClick={() => setTypIdWahl(t.id)}
                >
                  {t.bezeichnung}
                </button>
              ))}
            </div>
          ) : (
            <div className="zv-kb-teile">
              {art === "ausgabe" && (vorgabe?.plan.length ?? 0) >= 2 && (
                <p className="zv-kb-hinweiszeile">Vorbelegt aus dem Auszahlungsplan der Akte, änderbar.</p>
              )}
              {teile.map((t, i) => (
                <div className="zv-kb-teil" key={i}>
                  <div className="zv-field">
                    <label htmlFor={`kb-teil-typ-${i}`}>Teil {i + 1}</label>
                    <select id={`kb-teil-typ-${i}`} value={t.typId} required onChange={(e) => teilAendern(i, { typId: e.target.value })}>
                      <option value="" disabled>
                        Typ wählen
                      </option>
                      {passendeTypen.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.bezeichnung}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="zv-field zv-kb-teil-zweck">
                    <label htmlFor={`kb-teil-zweck-${i}`}>Zweck{teilTypen[i]?.kommentarPflicht === false ? " (optional)" : ""}</label>
                    <input id={`kb-teil-zweck-${i}`} value={t.zweck} onChange={(e) => teilAendern(i, { zweck: e.target.value })} />
                  </div>
                  <div className="zv-field">
                    <label htmlFor={`kb-teil-betrag-${i}`}>Betrag (€)</label>
                    <input
                      id={`kb-teil-betrag-${i}`}
                      className="zv-mono"
                      type="text"
                      inputMode="decimal"
                      placeholder="0,00"
                      required
                      value={t.betrag}
                      onChange={(e) => teilAendern(i, { betrag: e.target.value })}
                    />
                  </div>
                  <button
                    type="button"
                    className="zv-icon-btn"
                    aria-label={`Teil ${i + 1} entfernen`}
                    disabled={teile.length <= 2}
                    onClick={() => setTeile((alt) => alt.filter((_, j) => j !== i))}
                  >
                    <IAbbrechen />
                  </button>
                  {teilTypen[i]?.spartopf === "ansparen" && (
                    <p className="zv-kb-hinweiszeile" style={{ gridColumn: "1 / -1" }}>
                      Spargeld bleibt auf dem Trägerkonto: Umbuchung in den Spartopf, keine Auszahlung.
                    </p>
                  )}
                </div>
              ))}
              {teile.length < 10 && (
                <button type="button" className="zv-link-btn" onClick={() => setTeile((alt) => [...alt, { typId: "", betrag: "", zweck: "" }])}>
                  <INeu />
                  Teil hinzufügen
                </button>
              )}
              <div className="zv-kb-teile-summe">
                <span>Summe ({teile.length} Teile)</span>
                <span className="zv-mono">{formatBetrag(betragCentAbs)}</span>
              </div>
              {bewegtCent !== betragCentAbs && betragGueltig && (
                <p className="zv-kb-hinweiszeile">
                  {art === "ausgabe" ? "Ausgezahlt" : "Eingenommen"} werden {formatBetrag(bewegtCent)}, {formatBetrag(betragCentAbs - bewegtCent)} gehen in den Spartopf.
                </p>
              )}
            </div>
          )}
          {passendeTypen.length === 0 && <p className="zv-kb-klein">Kein passender Buchungstyp angelegt (Einstellungen → Typen & Listen).</p>}
        </fieldset>

        <div className="zv-field-row">
          {!mehrereTeile && (
          <div className="zv-field">
            <label htmlFor="kb-betrag">Betrag (€)</label>
            <input
              id="kb-betrag"
              className="zv-kb-betrag-eingabe"
              type="text"
              inputMode="decimal"
              placeholder="20,00"
              required
              value={betrag}
              onChange={(e) => setBetrag(e.target.value)}
            />
          </div>
          )}
          <div className="zv-field">
            <label htmlFor="kb-datum">Datum</label>
            <Datumsfeld id="kb-datum" required value={datum} onChange={setDatum} schnellwahl="heute-gestern" />
            {vorStichtag && vorgabe?.startwertStichtag && (
              <span className="zv-kb-klein">Vor dem Stichtag des Startwerts kann nicht gebucht werden.</span>
            )}
            {istHzl && !andereWoche && (
              <span className="zv-kb-klein">
                HZL für <strong>KW {woche.woche}</strong> ({spanne}) ·{" "}
                <button
                  type="button"
                  className="zv-link-btn"
                  onClick={() => {
                    setIsoJahr(woche.jahr);
                    setIsoWoche(woche.woche);
                    setAndereWoche(true);
                  }}
                >
                  andere Woche
                </button>
              </span>
            )}
          </div>
        </div>

        {istHzl && andereWoche && (
          <div className="zv-field-row">
            <div className="zv-field">
              <label htmlFor="kb-iso-woche">HZL für Kalenderwoche</label>
              <input id="kb-iso-woche" type="number" min={1} max={53} required value={isoWoche} onChange={(e) => setIsoWoche(Number(e.target.value))} />
              <span className="zv-kb-klein">{spanne}</span>
            </div>
            <div className="zv-field">
              <label htmlFor="kb-iso-jahr">Jahr</label>
              <input id="kb-iso-jahr" type="number" min={2000} max={2100} required value={isoJahr} onChange={(e) => setIsoJahr(Number(e.target.value))} />
            </div>
          </div>
        )}

        <div className="zv-field">
          <label htmlFor="kb-zweck">
            {mehrereTeile ? "Zweck der Auszahlung (gilt für Teile ohne eigenen Zweck)" : typ?.kommentarPflicht === false ? "Kommentar (optional)" : "Zweck"}
            {zweckVorschlag && zweck === null && <span className="zv-kb-klein"> · vorgeschlagen, änderbar</span>}
          </label>
          <input id="kb-zweck" value={zweckWert} onChange={(e) => setZweck(e.target.value)} required={!mehrereTeile && (typ?.kommentarPflicht ?? true)} />
        </div>

        {standAlt !== undefined && klient && (
          <div className={`zv-kb-vorschau${standNeu !== undefined && standNeu < 0 ? " zv-kb-vorschau-warnung" : ""}`} aria-live="polite">
            <span>
              Stand {klient.vorname} {klient.nachname}
            </span>
            <strong className="zv-mono">{formatBetrag(standAlt)}</strong>
            <span aria-hidden="true">→</span>
            <strong className="zv-mono zv-kb-vorschau-neu">{standNeu !== undefined ? formatBetrag(standNeu) : "…"}</strong>
            {standNeu !== undefined && standNeu < 0 && <span className="zv-kb-vorschau-text">Der Stand fällt unter null. Fehlt eine Einnahme?</span>}
          </div>
        )}

        {nurEinbehalten ? (
          <div className="zv-kb-konto-box" data-pruefung="einbehalten-hinweis">
            <IHauskonto />
            <span>
              Einbehalten für das Haus: Umbuchung aufs Hauskonto {typ?.hauskontoBezeichnung ?? ""}. Kein Bargeld, keine Unterschrift.
            </span>
          </div>
        ) : (
        <fieldset className="zv-kb-feldgruppe">
          <legend>4 · Zahlungsweg</legend>
          {aufHauskonto ? (
            <p className="zv-kb-hinweiszeile">Überweisung vom Bankkonto des Trägers (Hauskonto).</p>
          ) : (
          <div className="zv-kb-weg" role="radiogroup" aria-label="Zahlungsweg">
            {(
              [
                ["bar", "Bar", art === "ausgabe" ? "aus der Kasse, mit Unterschrift" : "in die Kasse", <IAuszahlen key="b" />],
                ["ueberweisung", "Überweisung", art === "ausgabe" ? "vom Trägerkonto" : "auf das Trägerkonto", <IUeberweisung key="u" />],
              ] as const
            ).map(([wert, titel, text, icon]) => (
              <button
                key={wert}
                type="button"
                role="radio"
                aria-checked={zahlungsweg === wert}
                className={zahlungsweg === wert ? "zv-kb-art-wahl active" : "zv-kb-art-wahl"}
                onClick={() => setWegWahl(wert)}
              >
                {icon}
                <span>
                  <strong>{titel}</strong>
                  <small>{text}</small>
                </span>
              </button>
            ))}
          </div>
          )}
          {ziel === "klient" && art === "ausgabe" && vorgabe && (
            <p className="zv-kb-hinweiszeile">
              Vorgabe aus der Akte: {vorgabe.hzlAuszahlungsart === "ueberweisung" ? "Überweisung" : "bar"}
              {wegWahl && wegWahl !== vorgabe.hzlAuszahlungsart ? " · für diese Buchung abweichend gewählt" : ""}
            </p>
          )}
          {zahlungsweg === "ueberweisung" && (
            <>
              {ziel === "klient" && art === "ausgabe" && (
                <div className="zv-kb-konto-box">
                  <IUeberweisung />
                  <span>
                    {vorgabe?.ibanKurz ? (
                      <>
                        Auf das Konto {vorgabe.kontoinhaber ? `von ${vorgabe.kontoinhaber} ` : ""}
                        <span className="zv-mono">{vorgabe.ibanKurz}</span> (aus der Akte)
                      </>
                    ) : (
                      "In der Akte ist keine IBAN hinterlegt. Bitte unter Stammdaten → Weitere Informationen ergänzen."
                    )}
                  </span>
                </div>
              )}
              <div className="zv-field">
                <label htmlFor="kb-vermerk">Vermerk (optional)</label>
                <input id="kb-vermerk" value={vermerk} maxLength={200} placeholder="z. B. Verwendungszweck der Überweisung" onChange={(e) => setVermerk(e.target.value)} />
              </div>
            </>
          )}
        </fieldset>
        )}
        {!mehrereTeile && typ?.belegNoetig && (
          <p className="zv-kb-hinweiszeile">Für „{typ.bezeichnung}“ ist ein Beleg nötig. Nach dem Buchen können Sie ihn fotografieren oder hochladen.</p>
        )}

        {brauchtUnterschrift && (
          <div className="zv-field">
            <label>
              {ziel === "klient" && klient ? `Empfangsbestätigung (Unterschrift ${klient.vorname} ${klient.nachname})` : "Unterschrift zur Bestätigung der Ausgabe"}
            </label>
            <SignaturePad onChange={setUnterschrift} />
          </div>
        )}

        <button className="zv-btn zv-btn-block" type="submit" disabled={wirdGespeichert}>
          <IBestaetigen />
          {wirdGespeichert
            ? "Speichert …"
            : `${artText} buchen${mehrereTeile ? ` (${teile.length} Teile)` : ""}${betragGueltig ? ` · ${formatBetrag(betragCentAbs)}` : ""}`}
        </button>
      </form>
    </Modal>
  );
}
