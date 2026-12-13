import { FormEvent, useEffect, useMemo, useState } from "react";
import type { BenutzerListEintragDto, HzlRhythmus, KlientDetailDto, ZimmerListEintragDto } from "@zimmerakte/shared";
import { api } from "../api/client";
import { formatDatum, heuteBerlin } from "../format";
import { AmtAuswahl, useAemter } from "./AmtAuswahl";
import { Datumsfeld } from "./Datumsfeld";
import { Modal } from "./Modal";
import { IAmt, IBestaetigen, IFehler, IKlienten, IPerson, IZimmer } from "./icons";

type Auszahlung = "bar" | "ueberweisung";

/** Ein Zimmer ist für den Einzug wählbar, wenn heute noch ein Platz frei ist. */
function freiePlaetze(z: ZimmerListEintragDto) {
  return z.kapazitaet - z.bewohner.length;
}

/**
 * „Neue Klient:in“ in Abschnitten (Konzept 13.12.2026, Stufe 2). Pflicht
 * bleibt wenig (Person, Amt, Aktenzeichen); Wohnen und Betreuung sind
 * optional und sparen den zweiten Gang in die Akte. Der Server legt alles
 * in EINER Transaktion an -- ist das Zimmer inzwischen voll, entsteht auch
 * keine Klient:in (klient.service.ts, anlegen()).
 *
 * Die Zimmerliste zeigt nur Zimmer mit freiem Platz HEUTE. Für einen
 * späteren Einzug kann ein heute volles Zimmer frei werden; das bleibt der
 * Weg über die Belegung, damit die Liste hier kurz und eindeutig bleibt.
 * Verbindlich prüft ohnehin die Datenbank.
 */
export function KlientNeuDialog({ onClose, onAngelegt }: { onClose: () => void; onAngelegt: (k: KlientDetailDto) => void }) {
  const { aemter } = useAemter();
  const [zimmer, setZimmer] = useState<ZimmerListEintragDto[] | null>(null);
  const [kolleg, setKolleg] = useState<BenutzerListEintragDto[]>([]);

  const [vorname, setVorname] = useState("");
  const [nachname, setNachname] = useState("");
  const [geburtsdatum, setGeburtsdatum] = useState("");
  const [telefon, setTelefon] = useState("");
  const [amtId, setAmtId] = useState<string | null>(null);
  const [aktenzeichen, setAktenzeichen] = useState("");
  const [sachbearbeitung, setSachbearbeitung] = useState("");
  const [zimmerId, setZimmerId] = useState("");
  const [einzug, setEinzug] = useState(heuteBerlin());
  const [mitKu, setMitKu] = useState(true);
  const [bezug, setBezug] = useState("");
  const [stunden, setStunden] = useState("");
  const [hzl, setHzl] = useState<HzlRhythmus>("monatlich");
  const [auszahlung, setAuszahlung] = useState<Auszahlung | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);

  useEffect(() => {
    api.zimmerListe().then(setZimmer).catch(() => setZimmer([]));
    api.benutzerListe().then(setKolleg).catch(() => {});
  }, []);

  const freieZimmer = useMemo(
    () =>
      (zimmer ?? [])
        .filter((z) => freiePlaetze(z) > 0)
        .sort((a, b) => a.standortName.localeCompare(b.standortName, "de") || a.nummer.localeCompare(b.nummer, "de", { numeric: true })),
    [zimmer]
  );
  const standorte = [...new Set(freieZimmer.map((z) => z.standortName))];
  const gewaehltesZimmer = freieZimmer.find((z) => z.id === zimmerId) ?? null;
  const amt = aemter?.find((a) => a.id === amtId) ?? null;
  const name = `${vorname.trim()} ${nachname.trim()}`.trim();

  async function anlegen(e: FormEvent) {
    e.preventDefault();
    setFehler(null);
    if (!amtId) {
      setFehler("Bitte ein Amt auswählen.");
      return;
    }
    if (!geburtsdatum) {
      setFehler("Bitte das Geburtsdatum eintragen.");
      return;
    }
    if (zimmerId && !einzug) {
      setFehler("Bitte das Einzugsdatum eintragen oder kein Zimmer wählen.");
      return;
    }
    setSpeichert(true);
    try {
      const klient = await api.klientAnlegen({
        vorname: vorname.trim(),
        nachname: nachname.trim(),
        geburtsdatum,
        aktenzeichen: aktenzeichen.trim(),
        amtId,
        hzlRhythmus: hzl,
        telefon: telefon.trim() || undefined,
        jugendamtSachbearbeiter: sachbearbeitung.trim() || undefined,
        bezugsbetreuerId: bezug || undefined,
        betreuungsstunden: stunden.trim() || undefined,
        hzlAuszahlungsart: auszahlung ?? undefined,
        einzug: zimmerId ? { zimmerId, datum: einzug, kostenuebernahme: mitKu } : undefined,
      });
      onAngelegt(klient);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Klient:in konnte nicht angelegt werden.");
    } finally {
      setSpeichert(false);
    }
  }

  return (
    <Modal titel="Neue Klient:in" onClose={onClose}>
      <form className="zv-klient-neu" onSubmit={anlegen}>
        <h3 className="zv-klient-neu-abschnitt">
          <IPerson /> Person
        </h3>
        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="kn-vorname">Vorname</label>
            <input id="kn-vorname" value={vorname} onChange={(e) => setVorname(e.target.value)} required autoFocus />
          </div>
          <div className="zv-field">
            <label htmlFor="kn-nachname">Nachname</label>
            <input id="kn-nachname" value={nachname} onChange={(e) => setNachname(e.target.value)} required />
          </div>
        </div>
        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="kn-geburtsdatum">Geburtsdatum</label>
            <Datumsfeld id="kn-geburtsdatum" value={geburtsdatum} onChange={setGeburtsdatum} required max={heuteBerlin()} ohneKalender />
          </div>
          <div className="zv-field">
            <label htmlFor="kn-telefon">
              Telefon <span className="zv-optional">(optional)</span>
            </label>
            <input id="kn-telefon" type="tel" value={telefon} onChange={(e) => setTelefon(e.target.value)} />
          </div>
        </div>

        <h3 className="zv-klient-neu-abschnitt">
          <IAmt /> Zuständiges Amt
        </h3>
        <div className="zv-field">
          <label htmlFor="kn-amt">Amt</label>
          <AmtAuswahl id="kn-amt" wert={amtId} onWaehlen={(a) => setAmtId(a.id)} required />
        </div>
        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="kn-aktenzeichen">Aktenzeichen</label>
            <input id="kn-aktenzeichen" value={aktenzeichen} onChange={(e) => setAktenzeichen(e.target.value)} required />
          </div>
          <div className="zv-field">
            <label htmlFor="kn-sachbearbeitung">
              Sachbearbeiter:in <span className="zv-optional">(optional)</span>
            </label>
            <input id="kn-sachbearbeitung" value={sachbearbeitung} onChange={(e) => setSachbearbeitung(e.target.value)} />
          </div>
        </div>

        <details className="zv-klient-neu-gruppe" open>
          <summary className="zv-klient-neu-abschnitt">
            <IZimmer /> Wohnen und Kostenübernahme <span className="zv-optional">(optional, geht auch später)</span>
          </summary>
          <div className="zv-field-row">
            <div className="zv-field">
              <label htmlFor="kn-zimmer">Einrichtung und Zimmer</label>
              <select id="kn-zimmer" value={zimmerId} onChange={(e) => setZimmerId(e.target.value)}>
                <option value="">{zimmer === null ? "Lädt …" : freieZimmer.length ? "Noch kein Zimmer" : "Kein Zimmer frei"}</option>
                {standorte.map((s) => (
                  <optgroup key={s} label={s}>
                    {freieZimmer
                      .filter((z) => z.standortName === s)
                      .map((z) => (
                        <option key={z.id} value={z.id}>
                          {`Zimmer ${z.nummer}${z.kapazitaet > 1 ? ` (${freiePlaetze(z)} von ${z.kapazitaet} frei)` : ""}`}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            </div>
            <div className="zv-field">
              <label htmlFor="kn-einzug">Einzug am</label>
              <Datumsfeld id="kn-einzug" value={einzug} onChange={setEinzug} required={!!zimmerId} />
            </div>
          </div>
          {zimmerId && (
            <label className="zv-checkbox-zeile zv-klient-neu-ku">
              <input type="checkbox" checked={mitKu} onChange={(e) => setMitKu(e.target.checked)} />
              Kostenübernahme beim Amt ab dem Einzug eintragen (Ende offen)
            </label>
          )}
        </details>

        <details className="zv-klient-neu-gruppe" open>
          <summary className="zv-klient-neu-abschnitt">
            <IKlienten /> Betreuung
          </summary>
          <div className="zv-field-row">
            <div className="zv-field">
              <label htmlFor="kn-bezug">Bezugsbetreuer:in</label>
              <select id="kn-bezug" value={bezug} onChange={(e) => setBezug(e.target.value)}>
                <option value="">Noch offen</option>
                {kolleg.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="zv-field">
              <label htmlFor="kn-stunden">Stunden je Woche</label>
              <input id="kn-stunden" inputMode="decimal" value={stunden} onChange={(e) => setStunden(e.target.value)} maxLength={100} />
            </div>
          </div>
          <div className="zv-field-row">
            <div className="zv-field">
              <span id="kn-hzl-label">HZL-Rhythmus</span>
              <div className="zv-segmented" role="group" aria-labelledby="kn-hzl-label">
                {(["monatlich", "woechentlich"] as const).map((w) => (
                  <button key={w} type="button" className={hzl === w ? "active" : ""} aria-pressed={hzl === w} onClick={() => setHzl(w)}>
                    {w === "monatlich" ? "Monatlich" : "Wöchentlich"}
                  </button>
                ))}
              </div>
            </div>
            <div className="zv-field">
              <span id="kn-auszahlung-label">Auszahlung</span>
              <div className="zv-segmented" role="group" aria-labelledby="kn-auszahlung-label">
                {(["bar", "ueberweisung"] as const).map((w) => (
                  <button
                    key={w}
                    type="button"
                    className={auszahlung === w ? "active" : ""}
                    aria-pressed={auszahlung === w}
                    // Zweiter Klick nimmt die Wahl zurück: „noch nicht festgelegt“ ist ein gültiger Stand.
                    onClick={() => setAuszahlung(auszahlung === w ? null : w)}
                  >
                    {w === "bar" ? "Bar" : "Überweisung"}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </details>

        {name && (
          <p className="zv-topf-klartext" data-testid="klient-neu-klartext">
            <strong>{name}</strong> wird angelegt
            {gewaehltesZimmer && einzug ? (
              <>
                {" "}und zieht am <strong>{formatDatum(einzug)}</strong> in {gewaehltesZimmer.standortName}, Zimmer {gewaehltesZimmer.nummer} ein.
                {mitKu && amt && (
                  <>
                    {" "}Kostenübernahme <strong>{amt.bezeichnung}</strong> ab {formatDatum(einzug)}.
                  </>
                )}
              </>
            ) : (
              <>. Ein Zimmer lässt sich später zuweisen.</>
            )}
          </p>
        )}

        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler" role="alert">
            <IFehler />
            {fehler}
          </div>
        )}
        <div className="zv-aufgabe-formular-fuss">
          <button type="button" className="zv-btn zv-btn-sekundaer" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="zv-btn" disabled={speichert}>
            <IBestaetigen />
            {speichert ? "Legt an…" : "Anlegen"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
