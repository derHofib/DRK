import { FormEvent, useState } from "react";
import type { BenutzerListEintragDto, KassenbuchungTypDto, KlientListEintragDto, StandortDto } from "@zimmerakte/shared";
import { einreihen, entfernen, senden } from "../../offline/warteschlange";
import { Datumsfeld } from "../Datumsfeld";
import { Modal } from "../Modal";
import { SignaturePad } from "../SignaturePad";
import { IAusgabe, IBestaetigen, IEinnahme, IFehler, IKlienten, IStandort } from "../icons";
import { formatBetrag, heuteBerlin } from "../../format";
import { isoWocheVonTag, montagDerWoche, wochenSpanne } from "./kassenbuch-logik";

export type Buchungsart = "ausgabe" | "einnahme";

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

  const passendeTypen = typen.filter((t) => t.aktiv && (!t.istHzl || (ziel === "klient" && art === "ausgabe")));
  const standardTyp = () => (art === "ausgabe" && ziel === "klient" ? passendeTypen.find((t) => t.istHzl) : undefined) ?? passendeTypen[0];
  const [typIdWahl, setTypIdWahl] = useState<string | null>(null);
  // Passt die getroffene Wahl nach einem Wechsel von Art oder Konto nicht
  // mehr, faellt sie auf den Standard zurueck, statt unsichtbar stehen zu bleiben.
  const typ = passendeTypen.find((t) => t.id === typIdWahl) ?? standardTyp();
  const istHzl = typ?.istHzl ?? false;

  const woche = andereWoche ? { jahr: isoJahr, woche: isoWoche } : isoWocheVonTag(datum || heuteBerlin());
  const montag = montagDerWoche(woche.jahr, woche.woche);
  const sonntagDatum = new Date(`${montag}T00:00:00Z`);
  sonntagDatum.setUTCDate(sonntagDatum.getUTCDate() + 6);
  const spanne = wochenSpanne(montag, sonntagDatum.toISOString().slice(0, 10));
  const zweckVorschlag = istHzl ? `HZL-Auszahlung KW ${woche.woche}` : "";
  const zweckWert = zweck ?? zweckVorschlag;

  const betragCentAbs = Math.round(Number(betrag.trim().replace(",", ".")) * 100);
  const betragGueltig = Number.isFinite(betragCentAbs) && betragCentAbs > 0;
  const betragCent = art === "ausgabe" ? -betragCentAbs : betragCentAbs;
  const klient = klienten.find((k) => k.id === klientId);
  const standAlt = ziel === "klient" && klientId ? staende.get(klientId) : undefined;
  const standNeu = standAlt !== undefined && betragGueltig ? standAlt + betragCent : undefined;

  const gewaehlterStandortName = standorte.find((s) => s.id === standortId)?.name;
  const amStandort = gewaehlterStandortName ? klienten.filter((k) => k.aktuellesZimmer?.standortName === gewaehlterStandortName) : [];
  const teilnehmerOptionen = amStandort.length > 0 ? amStandort : klienten;

  async function speichern(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // Vor dem ersten await merken (CLAUDE.md, Fallstricke).
    const form = new FormData(e.currentTarget);
    setFehler(null);
    if (!typ) return setFehler("Für diese Buchungsart ist kein Buchungstyp angelegt.");
    if (!betragGueltig) return setFehler("Bitte einen Betrag größer als 0 eingeben, z. B. 20,00.");
    if (art === "ausgabe" && !unterschrift) return setFehler("Für eine Ausgabe wird eine Unterschrift benötigt.");
    if (typ.kommentarPflicht && !zweckWert.trim()) return setFehler("Bitte einen Zweck angeben.");
    setWirdGespeichert(true);
    try {
      // Erst einreihen, dann senden -- auch mit Verbindung (offline/warteschlange.ts).
      const eintrag = einreihen({
        klientId: ziel === "klient" ? klientId : undefined,
        standortId: ziel === "standort" ? standortId : undefined,
        datum,
        betragCent,
        verwendungszweck: zweckWert.trim(),
        typId: typ.id,
        isoJahr: istHzl ? woche.jahr : undefined,
        isoWoche: istHzl ? woche.woche : undefined,
        unterschriftBase64: unterschrift ?? undefined,
        teilnehmerKlientIds: ziel === "standort" ? form.getAll("teilnehmerKlientIds").map(String) : undefined,
        teilnehmerBenutzerIds: ziel === "standort" ? form.getAll("teilnehmerBenutzerIds").map(String) : undefined,
      });
      const { ergebnis, fehler: sendeFehler } = await senden(eintrag);
      if (ergebnis === "abgelehnt") {
        // Das Formular ist noch offen: hier korrigieren statt spaeter in der Warteschlange suchen.
        entfernen(eintrag.schluessel);
        setFehler(sendeFehler instanceof Error ? sendeFehler.message : "Die Buchung konnte nicht gespeichert werden.");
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
          {passendeTypen.length === 0 && <p className="zv-kb-klein">Kein passender Buchungstyp angelegt (Einstellungen → Typen & Listen).</p>}
        </fieldset>

        <div className="zv-field-row">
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
          <div className="zv-field">
            <label htmlFor="kb-datum">Datum</label>
            <Datumsfeld id="kb-datum" required value={datum} onChange={setDatum} schnellwahl="heute-gestern" />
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
            {typ?.kommentarPflicht === false ? "Kommentar (optional)" : "Zweck"}
            {zweckVorschlag && zweck === null && <span className="zv-kb-klein"> · vorgeschlagen, änderbar</span>}
          </label>
          <input id="kb-zweck" value={zweckWert} onChange={(e) => setZweck(e.target.value)} required={typ?.kommentarPflicht ?? true} />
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

        {art === "ausgabe" && (
          <div className="zv-field">
            <label>
              {ziel === "klient" && klient ? `Empfangsbestätigung (Unterschrift ${klient.vorname} ${klient.nachname})` : "Unterschrift zur Bestätigung der Ausgabe"}
            </label>
            <SignaturePad onChange={setUnterschrift} />
          </div>
        )}

        <button className="zv-btn zv-btn-block" type="submit" disabled={wirdGespeichert}>
          <IBestaetigen />
          {wirdGespeichert ? "Speichert …" : `${artText} buchen${betragGueltig ? ` · ${formatBetrag(betragCentAbs)}` : ""}`}
        </button>
      </form>
    </Modal>
  );
}
