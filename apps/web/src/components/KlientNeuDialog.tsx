import { FormEvent, useEffect, useMemo, useState } from "react";
import type { BenutzerListEintragDto, HzlRhythmus, KlientDetailDto, KlientVorlageDto, KlientVorlageZusatzfeld, ZimmerListEintragDto } from "@zimmerakte/shared";
import { KLIENT_VORLAGE_ZUSATZFELDER } from "@zimmerakte/shared";
import { api } from "../api/client";
import { formatDatum, heuteBerlin } from "../format";
import { AmtAuswahl, useAemter } from "./AmtAuswahl";
import { Datumsfeld } from "./Datumsfeld";
import { Modal } from "./Modal";
import { IAmt, IBestaetigen, IDokument, IFehler, IKlienten, IPerson, IRegel, IZimmer } from "./icons";

type Auszahlung = "bar" | "ueberweisung";

/** Was eine Vorlage vorbelegt hat -- solange der Wert noch gleich ist, steht „aus Vorlage“ daneben. */
interface Vorbelegt {
  zimmerId?: string;
  amtId?: string;
  stunden?: string;
  hzl?: HzlRhythmus;
  auszahlung?: Auszahlung;
}

function AusVorlage({ an }: { an: boolean }) {
  if (!an) return null;
  return (
    <span className="zv-aus-vorlage">
      <IRegel /> aus Vorlage
    </span>
  );
}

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
  const [vorlagen, setVorlagen] = useState<KlientVorlageDto[]>([]);
  const [vorlage, setVorlage] = useState<KlientVorlageDto | null>(null);
  const [vb, setVb] = useState<Vorbelegt>({});
  const [zusatz, setZusatz] = useState<Partial<Record<KlientVorlageZusatzfeld, string>>>({});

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
    api.klientVorlagen().then(setVorlagen).catch(() => {});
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

  /**
   * Vorlage anwenden: füllt nur, was sie vorgibt, und lässt Person,
   * Aktenzeichen und schon Getipptes sonst in Ruhe. „Ohne Vorlage“ nimmt die
   * Vorbelegungen wieder heraus, soweit sie noch unverändert sind.
   */
  function vorlageWaehlen(v: KlientVorlageDto | null) {
    const zurueck = <T,>(aktuell: T, vorher: T | undefined, leer: T) => (vorher !== undefined && aktuell === vorher ? leer : aktuell);
    const zZ = zurueck(zimmerId, vb.zimmerId, "");
    const zA = zurueck(amtId, vb.amtId, null);
    const zS = zurueck(stunden, vb.stunden, "");
    const zH = zurueck(hzl, vb.hzl, "monatlich");
    const zP = zurueck(auszahlung, vb.auszahlung, null);
    setVorlage(v);
    if (!v) {
      setZimmerId(zZ);
      setAmtId(zA);
      setStunden(zS);
      setHzl(zH);
      setAuszahlung(zP);
      setVb({});
      return;
    }
    const neu: Vorbelegt = {};
    // Einrichtung: das erste freie Zimmer dort vorschlagen.
    const zimmerVorschlag = v.standortId ? freieZimmer.find((z) => z.standortId === v.standortId)?.id : undefined;
    setZimmerId(zimmerVorschlag ?? zZ);
    if (zimmerVorschlag) neu.zimmerId = zimmerVorschlag;
    setAmtId(v.amtId ?? zA);
    if (v.amtId) neu.amtId = v.amtId;
    setStunden(v.betreuungsstunden ?? zS);
    if (v.betreuungsstunden) neu.stunden = v.betreuungsstunden;
    setHzl(v.hzlRhythmus ?? zH);
    if (v.hzlRhythmus) neu.hzl = v.hzlRhythmus;
    setAuszahlung(v.hzlAuszahlungsart ?? zP);
    if (v.hzlAuszahlungsart) neu.auszahlung = v.hzlAuszahlungsart;
    setMitKu(v.kuAbEinzug);
    setVb(neu);
  }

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
        // Nur die Felder der gewählten Vorlage -- was beim Wechsel der Vorlage liegen blieb, geht nicht mit.
        zusatz: vorlage ? Object.fromEntries(vorlage.zusatzfelder.map((k) => [k, zusatz[k]?.trim()]).filter(([, w]) => w)) : undefined,
        vorlageId: vorlage?.id,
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
        {vorlagen.length > 0 && (
          <div className="zv-vorlage-leiste" role="radiogroup" aria-label="Vorlage">
            <div className="zv-vorlage-leiste-kopf">
              <strong>Vorlage</strong>
              <small>füllt Einrichtung, Amt und Betreuung vor, alles bleibt änderbar</small>
            </div>
            <div className="zv-vorlage-chips">
              {[null, ...vorlagen].map((v) => (
                <button
                  key={v?.id ?? "ohne"}
                  type="button"
                  role="radio"
                  aria-checked={(vorlage?.id ?? null) === (v?.id ?? null)}
                  className={`zv-vorlage-chip${(vorlage?.id ?? null) === (v?.id ?? null) ? " aktiv" : ""}`}
                  onClick={() => vorlageWaehlen(v)}
                >
                  {(vorlage?.id ?? null) === (v?.id ?? null) && v && <IBestaetigen />}
                  {v?.bezeichnung ?? "Ohne Vorlage"}
                </button>
              ))}
            </div>
          </div>
        )}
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
          <label htmlFor="kn-amt">
            Amt <AusVorlage an={!!vb.amtId && vb.amtId === amtId} />
          </label>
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
              <label htmlFor="kn-zimmer">
                Einrichtung und Zimmer <AusVorlage an={!!vb.zimmerId && vb.zimmerId === zimmerId} />
              </label>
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
              <label htmlFor="kn-stunden">
                Stunden je Woche <AusVorlage an={!!vb.stunden && vb.stunden === stunden} />
              </label>
              <input id="kn-stunden" inputMode="decimal" value={stunden} onChange={(e) => setStunden(e.target.value)} maxLength={100} />
            </div>
          </div>
          <div className="zv-field-row">
            <div className="zv-field">
              <span id="kn-hzl-label">
                HZL-Rhythmus <AusVorlage an={!!vb.hzl && vb.hzl === hzl} />
              </span>
              <div className="zv-segmented" role="group" aria-labelledby="kn-hzl-label">
                {(["monatlich", "woechentlich"] as const).map((w) => (
                  <button key={w} type="button" className={hzl === w ? "active" : ""} aria-pressed={hzl === w} onClick={() => setHzl(w)}>
                    {w === "monatlich" ? "Monatlich" : "Wöchentlich"}
                  </button>
                ))}
              </div>
            </div>
            <div className="zv-field">
              <span id="kn-auszahlung-label">
                Auszahlung <AusVorlage an={!!vb.auszahlung && vb.auszahlung === auszahlung} />
              </span>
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

        {vorlage && vorlage.zusatzfelder.length > 0 && (
          <>
            <h3 className="zv-klient-neu-abschnitt">
              <IDokument /> Aus der Vorlage zusätzlich
            </h3>
            <div className="zv-vorlage-zusatz">
              {vorlage.zusatzfelder.map((k) => (
                <div className="zv-field" key={k}>
                  <label htmlFor={`kn-z-${k}`}>{KLIENT_VORLAGE_ZUSATZFELDER[k]}</label>
                  <input id={`kn-z-${k}`} value={zusatz[k] ?? ""} maxLength={2000} onChange={(e) => setZusatz({ ...zusatz, [k]: e.target.value })} />
                </div>
              ))}
            </div>
          </>
        )}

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
            {vorlage && vorlage.formulare.length > 0 && (
              <>
                {" "}Angeheftet {vorlage.formulare.length === 1 ? "wird" : "werden"}{" "}
                {vorlage.formulare.map((f, i) => (
                  <span key={f.id}>
                    {i > 0 && (i === vorlage.formulare.length - 1 ? " und " : ", ")}
                    <strong>{f.name}</strong>
                  </span>
                ))}
                .
              </>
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
