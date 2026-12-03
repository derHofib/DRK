import { FormEvent, useCallback, useEffect, useState } from "react";
import {
  ARBEITSZEIT_ABSCHLUSS_LABEL,
  ARBEITSZEIT_QUELLE_LABEL,
  ARBEITSZEIT_ZEITARTEN,
  ARBEITSZEIT_ZEITART_LABEL,
  ARBEITSZEIT_ZUSCHLAG_LABEL,
  formatArbeitszeit,
  type ArbeitszeitAbschlussStatus,
  type ArbeitszeitDienstDto,
  type ArbeitszeitHinweisDto,
  type ArbeitszeitLohnVorschauDto,
  type ArbeitszeitMonatDto,
  type ArbeitszeitRechteDto,
  type ArbeitszeitStatusDto,
  type ArbeitszeitTeamDto,
  type ArbeitszeitVerlaufDto,
  type ArbeitszeitZeitart,
  type MitarbeiterVertragDto,
} from "@zimmerakte/shared";
import { api, type ArbeitszeitStempelEingabe } from "../api/client";
import { useAbwesenheitGruende } from "../listen/abwesenheitGruende";
import { formatDatum, heuteBerlin } from "../format";
import { GrundAbfrage } from "../components/GrundAbfrage";
import { Leerzustand } from "../components/Leerzustand";
import { Modal } from "../components/Modal";
import { Reiterleiste, reiterPanelProps } from "../components/Reiterleiste";
import {
  IArbeitszeit,
  IBearbeiten,
  IBestaetigen,
  IDienstBeginn,
  IDienstEnde,
  IErfolg,
  IFehler,
  IHerunterladen,
  IInfo,
  ILoeschen,
  INeu,
  IOffline,
  ISpeichern,
  IUebertragen,
  IVerlauf,
  IVor,
  IWechsel,
  IZurueck,
  IZurueckPfeil,
  IZurueckziehen,
} from "../components/icons";
import { stempeln, stempelVerwerfen, uebertragen, useStempelWarteschlange } from "../offline/stempel-warteschlange";

/**
 * Arbeitszeit der Mitarbeitenden (migrations/0090, Konzept in
 * /mnt/project-files/zeiterfassung). Vier Reiter: der eigene Dienst (stempeln),
 * der eigene Monat (Nachweis, Nachtrag, Bestaetigen), das Team (Leitung:
 * Hinweise, Abzeichnen, Korrektur) und der Lohnexport.
 *
 * Alle Zahlen kommen vom Server. Die Oberflaeche rechnet nichts nach -- eine
 * zweite Berechnung im Browser waere ein zweiter Ort fuer dieselbe Wahrheit
 * (CLAUDE.md, Regel 4) und liefe bei Sommerzeit oder Feiertagen auseinander.
 */

type Reiter = "dienst" | "monat" | "team" | "lohn";

const BERLIN = "Europe/Berlin";
const MONATSNAMEN = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const WOCHENTAGE = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

// --- Zeit in Europe/Berlin ---------------------------------------------------
// Bewusst mit fester Zeitzone statt der des Geraets: ein Dienst in Bayern ist
// auch auf einem Laptop mit UTC-Uhr um 22 Uhr zu Ende.

function uhrzeit(iso: string): string {
  return new Intl.DateTimeFormat("de-DE", { timeZone: BERLIN, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}
function berlinDatum(iso: string): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: BERLIN }).format(new Date(iso));
}
function offsetMinuten(ms: number): number {
  const teile = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: BERLIN, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value])
  );
  const lokal = Date.UTC(Number(teile.year), Number(teile.month) - 1, Number(teile.day), Number(teile.hour), Number(teile.minute));
  return Math.round((lokal - Math.floor(ms / 60000) * 60000) / 60000);
}
/** "2026-11-30" + "22:15" in Berlin -> ISO in UTC. Zwei Runden fangen die Umstellungsnacht ab. */
function berlinZuIso(datum: string, hhmm: string): string {
  const [j, m, t] = datum.split("-").map(Number);
  const [h, mi] = hhmm.split(":").map(Number);
  const naiv = Date.UTC(j, m - 1, t, h, mi);
  let utc = naiv;
  for (let i = 0; i < 2; i++) utc = naiv - offsetMinuten(utc) * 60000;
  return new Date(utc).toISOString();
}
function tagePlus(datum: string, n: number): string {
  const [j, m, t] = datum.split("-").map(Number);
  return new Date(Date.UTC(j, m - 1, t + n)).toISOString().slice(0, 10);
}
function wochentag(datum: string): string {
  const [j, m, t] = datum.split("-").map(Number);
  return WOCHENTAGE[new Date(Date.UTC(j, m - 1, t)).getUTCDay()];
}
function monatPlus(monat: string, n: number): string {
  const [j, m] = monat.split("-").map(Number);
  const d = new Date(Date.UTC(j, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
function monatText(monat: string): string {
  const [j, m] = monat.split("-");
  return `${MONATSNAMEN[Number(m) - 1]} ${j}`;
}
function std(minuten: number): string {
  return `${formatArbeitszeit(minuten)} Std.`;
}

const STATUS_PILL: Record<ArbeitszeitAbschlussStatus, string> = {
  offen: "zv-pill",
  bestaetigt: "zv-pill zv-pill-info",
  abgezeichnet: "zv-pill zv-pill-ok",
  zurueckgegeben: "zv-pill zv-pill-frist",
  ueberholt: "zv-pill zv-pill-frist",
};

function Fehler({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <div className="zv-hinweis zv-hinweis-fehler" role="alert">
      <IFehler />
      {text}
    </div>
  );
}

export function Arbeitszeit() {
  const [rechte, setRechte] = useState<ArbeitszeitRechteDto | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [reiter, setReiter] = useState<Reiter>("dienst");

  useEffect(() => {
    api.arbeitszeitRechte().then(setRechte).catch((e: Error) => setFehler(e.message));
  }, []);

  if (!rechte) {
    return (
      <div>
        <div className="zv-seiten-kopf"><h2>Arbeitszeit</h2></div>
        {fehler ? <Fehler text={fehler} /> : <p className="zv-sub">Lädt …</p>}
      </div>
    );
  }

  const alle: { wert: Reiter; label: string; da: boolean }[] = [
    { wert: "dienst", label: "Mein Dienst", da: rechte.erfassen },
    { wert: "monat", label: "Mein Monat", da: rechte.erfassen },
    { wert: "team", label: "Team", da: rechte.teamSehen },
    { wert: "lohn", label: "Lohnexport", da: rechte.lohnexport },
  ];
  const sichtbar = alle.filter((r) => r.da);
  if (!sichtbar.length) {
    return (
      <div>
        <div className="zv-seiten-kopf"><h2>Arbeitszeit</h2></div>
        <Leerzustand icon={IArbeitszeit}>
          Für die Arbeitszeiterfassung fehlt die Berechtigung. Bitte die Leitung, sie in den Account-Typ-Rechten („Arbeitszeit“) zu vergeben.
        </Leerzustand>
      </div>
    );
  }
  const aktiv = sichtbar.some((r) => r.wert === reiter) ? reiter : sichtbar[0].wert;

  return (
    <div className="zv-az">
      <div className="zv-seiten-kopf">
        <h2>Arbeitszeit</h2>
      </div>
      {sichtbar.length > 1 && (
        <Reiterleiste reiter={sichtbar.map((r) => ({ wert: r.wert, label: r.label }))} aktiv={aktiv} onWahl={setReiter} label="Arbeitszeit" idPraefix="az" />
      )}
      <div {...(sichtbar.length > 1 ? reiterPanelProps("az", aktiv) : {})}>
        {aktiv === "dienst" && <MeinDienst />}
        {aktiv === "monat" && <MonatAnsicht />}
        {aktiv === "team" && <Team rechte={rechte} />}
        {aktiv === "lohn" && <Lohnexport />}
      </div>
    </div>
  );
}

// =============================================================================
// Mein Dienst: stempeln
// =============================================================================

/** Was die Knoepfe aus der laufenden Zeitart heraus anbieten. */
function wechselZiele(art: ArbeitszeitZeitart, mitFenster: boolean): { ziel: ArbeitszeitZeitart; label: string }[] {
  switch (art) {
    case "arbeit":
      return [
        { ziel: "pause", label: "Pause" },
        { ziel: "bereitschaft", label: "Bereitschaft" },
        { ziel: "rufbereitschaft", label: "Rufbereitschaft" },
      ];
    case "pause":
      return [{ ziel: "arbeit", label: "Pause beenden" }];
    case "bereitschaft":
      return [
        { ziel: "bereitschaft_einsatz", label: "Einsatz" },
        { ziel: "arbeit", label: "Zurück zur Arbeit" },
      ];
    // Nach dem Einsatz zurueck: mit Bereitschaftsfenster der Dienstart auf
    // "Arbeit" -- der Server teilt beim Schliessen selbst nach dem Fenster
    // auf, sonst liefe nach 6 Uhr weiter Bereitschaft, bis jemand drueckt.
    case "bereitschaft_einsatz":
      return [{ ziel: mitFenster ? "arbeit" : "bereitschaft", label: "Einsatz beenden" }];
    case "rufbereitschaft":
      return [{ ziel: "ruf_einsatz", label: "Einsatz" }];
    case "ruf_einsatz":
      return [{ ziel: "rufbereitschaft", label: "Einsatz beenden" }];
  }
}

function MeinDienst() {
  const [status, setStatus] = useState<ArbeitszeitStatusDto | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [meldung, setMeldung] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [dienstartId, setDienstartId] = useState("");
  const [standortId, setStandortId] = useState("");
  const [endeDialog, setEndeDialog] = useState(false);
  const [, setTakt] = useState(0);

  const laden = useCallback(() => {
    api
      .arbeitszeitStatus()
      .then((s) => {
        setStatus(s);
        setFehler(null);
      })
      .catch((e: Error) => setFehler(e.message));
  }, []);
  const warteschlange = useStempelWarteschlange(laden);

  useEffect(() => {
    laden();
    // Die Dauer laeuft sichtbar mit; neu vom Server geholt wird nur bei
    // einem Druck, nicht im Takt.
    const t = window.setInterval(() => setTakt((n) => n + 1), 30_000);
    return () => window.clearInterval(t);
  }, [laden]);

  useEffect(() => {
    if (status && !dienstartId && status.dienstarten.length) setDienstartId(status.dienstarten[0].id);
    if (status && !standortId && status.standorte.length === 1) setStandortId(status.standorte[0].id);
  }, [status, dienstartId, standortId]);

  if (!status) return fehler ? <Fehler text={fehler} /> : <p className="zv-sub">Lädt …</p>;

  // Offline gestempelt: was zuletzt gedrueckt wurde, gilt fuer die Knoepfe,
  // bis der Server es bestaetigt hat.
  const wartend = warteschlange.filter((e) => e.status === "wartet");
  const abgelehnt = warteschlange.filter((e) => e.status === "abgelehnt");
  const letzter = wartend[wartend.length - 1]?.eingabe;
  const laufend = status.laufend;
  const imDienst = letzter ? letzter.aktion !== "ende" : !!laufend;
  const aktuelleArt: ArbeitszeitZeitart | null = letzter
    ? letzter.aktion === "ende"
      ? null
      : letzter.aktion === "wechsel"
        ? letzter.zeitart!
        : (letzter.zeitart ?? "arbeit")
    : (laufend?.aktuelleZeitart ?? null);
  const dienstart = status.dienstarten.find((d) => d.id === (laufend?.dienstartId ?? letzter?.dienstartId ?? dienstartId));
  const mitFenster = !!dienstart?.bereitschaftVon;
  const offenerAbschnitt = laufend?.abschnitte.find((a) => a.ende === null);
  const seit = letzter?.geraetezeit ?? offenerAbschnitt?.beginn ?? laufend?.beginn ?? null;
  const ruheBis = status.naechsterBeginnFruehestens && Date.parse(status.naechsterBeginnFruehestens) > Date.now() ? status.naechsterBeginnFruehestens : null;

  async function druecken(e: ArbeitszeitStempelEingabe) {
    setLaeuft(true);
    setFehler(null);
    setMeldung(null);
    try {
      const ergebnis = await stempeln(e);
      if (ergebnis === "wartet") setMeldung("Keine Verbindung: gespeichert mit der Uhrzeit dieses Geräts, wird automatisch übertragen.");
      laden();
    } catch (err) {
      setFehler((err as Error).message);
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <div className="zv-az-dienst">
      <Fehler text={fehler} />
      {meldung && (
        <div className="zv-hinweis zv-hinweis-info">
          <IOffline />
          {meldung}
        </div>
      )}
      {wartend.length > 0 && (
        <div className="zv-hinweis zv-hinweis-info">
          <IOffline />
          <span>
            {wartend.length === 1 ? "1 Stempel wartet" : `${wartend.length} Stempel warten`} auf Verbindung.{" "}
            <button type="button" className="zv-btn zv-btn-still zv-btn-klein" onClick={() => void uebertragen().then(laden)}>
              <IUebertragen />
              Jetzt übertragen
            </button>
          </span>
        </div>
      )}
      {abgelehnt.map((e) => (
        <div key={e.schluessel} className="zv-hinweis zv-hinweis-fehler">
          <IFehler />
          <span>
            Offline-Stempel vom {formatDatum(berlinDatum(e.eingabe.geraetezeit))}, {uhrzeit(e.eingabe.geraetezeit)} Uhr wurde abgelehnt: {e.fehler}{" "}
            Bitte als Nachtrag erfassen.{" "}
            <button type="button" className="zv-btn zv-btn-still zv-btn-klein" onClick={() => stempelVerwerfen(e.schluessel)}>
              Verwerfen
            </button>
          </span>
        </div>
      ))}

      <section className="zv-card zv-az-stempel" aria-label="Stempeln">
        {imDienst && aktuelleArt ? (
          <>
            <p className="zv-stat-label">Im Dienst{dienstart ? ` · ${dienstart.name}` : ""}{laufend?.standortName ? ` · ${laufend.standortName}` : ""}</p>
            <p className="zv-az-jetzt" data-art={aktuelleArt}>
              {ARBEITSZEIT_ZEITART_LABEL[aktuelleArt]}
            </p>
            {seit && (
              <p className="zv-sub">
                seit {uhrzeit(seit)} Uhr ({formatArbeitszeit(Math.max(0, Math.floor((Date.now() - Date.parse(seit)) / 60000)))} Std.)
                {laufend && ` · Dienstbeginn ${uhrzeit(laufend.beginn)} Uhr, bisher ${std(laufend.minuten.arbzg)} Arbeitszeit`}
              </p>
            )}
            <div className="zv-az-knoepfe">
              {wechselZiele(aktuelleArt, mitFenster).map((w) => (
                <button key={w.ziel} type="button" className="zv-btn zv-btn-sekundaer" disabled={laeuft} onClick={() => void druecken({ aktion: "wechsel", zeitart: w.ziel })}>
                  <IWechsel />
                  {w.label}
                </button>
              ))}
              <button type="button" className="zv-btn" disabled={laeuft} onClick={() => setEndeDialog(true)}>
                <IDienstEnde />
                Dienst beenden
              </button>
            </div>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void druecken({ aktion: "beginn", dienstartId: dienstartId || null, standortId: standortId || null });
            }}
          >
            <p className="zv-stat-label">Nicht im Dienst</p>
            {ruheBis && (
              <div className="zv-hinweis zv-hinweis-info">
                <IInfo />
                Ruhezeit: der nächste Dienst sollte frühestens am {formatDatum(berlinDatum(ruheBis))} um {uhrzeit(ruheBis)} Uhr beginnen.
              </div>
            )}
            <div className="zv-field-row">
              {status.dienstarten.length > 0 && (
                <div className="zv-field">
                  <label htmlFor="az-dienstart">Dienstart</label>
                  <select id="az-dienstart" value={dienstartId} onChange={(e) => setDienstartId(e.target.value)}>
                    {status.dienstarten.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                        {d.bereitschaftVon ? ` (Bereitschaft ${d.bereitschaftVon}–${d.bereitschaftBis})` : ""}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {status.standorte.length > 0 && (
                <div className="zv-field">
                  <label htmlFor="az-standort">Einrichtung</label>
                  <select id="az-standort" value={standortId} onChange={(e) => setStandortId(e.target.value)}>
                    <option value="">Keine Angabe</option>
                    {status.standorte.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            <button type="submit" className="zv-btn zv-az-beginn" disabled={laeuft}>
              <IDienstBeginn />
              Dienst beginnen
            </button>
          </form>
        )}
      </section>

      {endeDialog && (
        <EndeDialog
          laufend={laufend}
          fragePause={(mitFenster && status.pauseInBereitschaftAbfragen) || (!!laufend && laufend.minuten.arbzg > 6 * 60 && laufend.minuten.pause < 30)}
          mitFenster={mitFenster}
          onAbbrechen={() => setEndeDialog(false)}
          onBeenden={(zusatz) => {
            setEndeDialog(false);
            void druecken({ aktion: "ende", ...zusatz });
          }}
        />
      )}

      <h3 className="zv-gruppe-kopf">Heute</h3>
      {status.heute.length === 0 ? (
        <p className="zv-sub">Heute noch kein Dienst erfasst.</p>
      ) : (
        status.heute.map((d) => <DienstKarte key={d.dienstId} dienst={d} />)
      )}
    </div>
  );
}

function EndeDialog({
  laufend,
  fragePause,
  mitFenster,
  onAbbrechen,
  onBeenden,
}: {
  laufend: ArbeitszeitDienstDto | null;
  fragePause: boolean;
  mitFenster: boolean;
  onAbbrechen: () => void;
  onBeenden: (zusatz: Pick<ArbeitszeitStempelEingabe, "pause" | "keinePauseMoeglich">) => void;
}) {
  const [wahl, setWahl] = useState<"keine_angabe" | "pause" | "keine">(fragePause ? "pause" : "keine_angabe");
  const [von, setVon] = useState("");
  const [bis, setBis] = useState("");
  const [fehler, setFehler] = useState<string | null>(null);

  function absenden(e: FormEvent) {
    e.preventDefault();
    if (wahl === "keine") return onBeenden({ keinePauseMoeglich: true });
    if (wahl === "pause" && fragePause && laufend) {
      // Zeiten vor dem Dienstbeginn gehoeren zum Folgetag (Nachtdienst).
      const start = laufend.beginn;
      const startTag = berlinDatum(start);
      const startZeit = uhrzeit(start);
      const tag = (t: string) => (t < startZeit ? tagePlus(startTag, 1) : startTag);
      const b = berlinZuIso(tag(von), von);
      let en = berlinZuIso(tag(bis), bis);
      if (en <= b) en = berlinZuIso(tagePlus(tag(bis), 1), bis);
      if (Date.parse(en) > Date.now()) {
        setFehler("Die Pause kann nicht in der Zukunft enden.");
        return;
      }
      return onBeenden({ pause: { beginn: b, ende: en } });
    }
    onBeenden({});
  }

  return (
    <Modal titel="Dienst beenden" onClose={onAbbrechen}>
      <form onSubmit={absenden}>
        <Fehler text={fehler} />
        {fragePause && laufend ? (
          <>
            <p className="zv-sub">
              {mitFenster
                ? "Konntest du in der Bereitschaft eine Pause machen? Ab 6 Stunden Arbeitszeit sind 30 Minuten vorgeschrieben, ab 9 Stunden 45 Minuten (§ 4 ArbZG)."
                : "Für diesen Dienst ist noch keine ausreichende Pause gestempelt (§ 4 ArbZG: ab 6 Stunden 30 Minuten, ab 9 Stunden 45 Minuten)."}
            </p>
            <label className="zv-checkbox-zeile">
              <input type="radio" name="wahl" checked={wahl === "pause"} onChange={() => setWahl("pause")} />
              Ja, Pause von … bis …
            </label>
            {wahl === "pause" && (
              <div className="zv-field-row">
                <div className="zv-field">
                  <label htmlFor="az-pause-von">Pause von</label>
                  <input id="az-pause-von" type="time" value={von} required onChange={(e) => setVon(e.target.value)} />
                </div>
                <div className="zv-field">
                  <label htmlFor="az-pause-bis">bis</label>
                  <input id="az-pause-bis" type="time" value={bis} required onChange={(e) => setBis(e.target.value)} />
                </div>
              </div>
            )}
            <label className="zv-checkbox-zeile">
              <input type="radio" name="wahl" checked={wahl === "keine"} onChange={() => setWahl("keine")} />
              Nein, es war keine Pause möglich
            </label>
            <label className="zv-checkbox-zeile">
              <input type="radio" name="wahl" checked={wahl === "keine_angabe"} onChange={() => setWahl("keine_angabe")} />
              Ohne Angabe beenden
            </label>
          </>
        ) : (
          <p className="zv-sub">Der Dienst endet jetzt.</p>
        )}
        <button className="zv-btn zv-btn-block" type="submit">
          <IDienstEnde />
          Dienst beenden
        </button>
      </form>
    </Modal>
  );
}

function Kennzeichen({ dienst }: { dienst: ArbeitszeitDienstDto }) {
  const k = dienst.kennzeichen;
  return (
    <>
      {k.offline && <span className="zv-pill">offline</span>}
      {k.nachtrag && <span className="zv-pill">Nachtrag</span>}
      {/* Eintraege anderer laufen immer als "Korrektur" (arbeitszeit.service.ts):
          "von der Leitung" sagt dann schon alles, beide Pillen waeren doppelt. */}
      {k.korrigiert && !k.vonAnderen && <span className="zv-pill zv-pill-frist">korrigiert</span>}
      {k.vonAnderen && <span className="zv-pill zv-pill-info">von der Leitung</span>}
    </>
  );
}

function HinweisListe({ hinweise, onBegruenden }: { hinweise: ArbeitszeitHinweisDto[]; onBegruenden?: (h: ArbeitszeitHinweisDto) => void }) {
  if (!hinweise.length) return null;
  return (
    <ul className="zv-az-hinweise">
      {hinweise.map((h, i) => (
        <li key={`${h.regel}-${i}`} data-stufe={h.stufe}>
          {h.stufe === "verstoss" ? <IFehler /> : <IInfo />}
          <div>
            <span>{h.text}</span> <span className="zv-sub">({h.grundlage})</span>
            {h.begruendungen.map((b, j) => (
              <p key={j} className="zv-sub">
                Begründung von {b.vonName}: {b.text}
              </p>
            ))}
            {onBegruenden && h.stufe === "verstoss" && (
              <button type="button" className="zv-btn zv-btn-still zv-btn-klein" onClick={() => onBegruenden(h)}>
                Begründung ergänzen
              </button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

function DienstKarte({ dienst }: { dienst: ArbeitszeitDienstDto }) {
  return (
    <div className="zv-card zv-az-dienstkarte">
      <p>
        <strong>
          {uhrzeit(dienst.beginn)}–{dienst.ende ? uhrzeit(dienst.ende) : "läuft"}
        </strong>
        {dienst.dienstartName && ` · ${dienst.dienstartName}`} · {std(dienst.minuten.arbzg)} Arbeitszeit
        {dienst.minuten.pause > 0 && `, ${formatArbeitszeit(dienst.minuten.pause)} Pause`} <Kennzeichen dienst={dienst} />
      </p>
      <ol className="zv-az-abschnitte">
        {dienst.abschnitte.map((a) => (
          <li key={a.id} data-art={a.zeitart}>
            {uhrzeit(a.beginn)}–{a.ende ? uhrzeit(a.ende) : "…"} {ARBEITSZEIT_ZEITART_LABEL[a.zeitart]}
          </li>
        ))}
      </ol>
      <HinweisListe hinweise={dienst.hinweise} />
    </div>
  );
}

// =============================================================================
// Monat: Nachweis, Nachtrag, Abschluss
// =============================================================================

function MonatAnsicht({ benutzerId, startMonat, onZurueck }: { benutzerId?: string; startMonat?: string; onZurueck?: () => void }) {
  const gruende = useAbwesenheitGruende();
  const [monat, setMonat] = useState(startMonat ?? heuteBerlin().slice(0, 7));
  const [daten, setDaten] = useState<ArbeitszeitMonatDto | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [erfolg, setErfolg] = useState<string | null>(null);
  const [formular, setFormular] = useState<ArbeitszeitDienstDto | "neu" | null>(null);
  const [entfernen, setEntfernen] = useState<ArbeitszeitDienstDto | null>(null);
  const [verlauf, setVerlauf] = useState<string | null>(null);
  const [zurueckgeben, setZurueckgeben] = useState(false);
  const [begruenden, setBegruenden] = useState<{ dienstId: string; regel: string } | null>(null);

  const laden = useCallback(() => {
    api
      .arbeitszeitMonat(monat, benutzerId)
      .then((d) => {
        setDaten(d);
        setFehler(null);
      })
      .catch((e: Error) => setFehler(e.message));
  }, [monat, benutzerId]);
  useEffect(() => {
    setDaten(null);
    laden();
  }, [laden]);

  async function aktion(f: () => Promise<unknown>, text: string) {
    setFehler(null);
    setErfolg(null);
    try {
      await f();
      setErfolg(text);
      laden();
    } catch (err) {
      setFehler((err as Error).message);
    }
  }

  const s = daten?.summen;
  const darfAendern = !!daten && (daten.darf.nachtragen || daten.darf.korrigieren);

  return (
    <div className="zv-az-monat">
      <div className="zv-az-monatskopf">
        {onZurueck && (
          <button type="button" className="zv-btn zv-btn-still" onClick={onZurueck}>
            <IZurueck />
            Team
          </button>
        )}
        <div className="zv-az-monatswahl">
          <button type="button" className="zv-icon-btn" aria-label="Vormonat" title="Vormonat" onClick={() => setMonat(monatPlus(monat, -1))}>
            <IZurueckPfeil />
          </button>
          <h3>
            {daten && benutzerId ? `${daten.benutzerName} · ` : ""}
            {monatText(monat)}
          </h3>
          <button type="button" className="zv-icon-btn" aria-label="Folgemonat" title="Folgemonat" onClick={() => setMonat(monatPlus(monat, 1))}>
            <IVor />
          </button>
        </div>
        {daten?.darf.nachtragen && (
          <button type="button" className="zv-btn zv-btn-sekundaer" onClick={() => setFormular("neu")}>
            <INeu />
            Dienst nachtragen
          </button>
        )}
      </div>

      <Fehler text={fehler} />
      {erfolg && (
        <div className="zv-hinweis zv-hinweis-erfolg">
          <IErfolg />
          {erfolg}
        </div>
      )}
      {!daten && !fehler && <p className="zv-sub">Lädt …</p>}

      {daten && s && (
        <>
          <div className="zv-stat-grid">
            <div className="zv-stat-karte">
              <p className="zv-stat-label">Soll</p>
              <p className="zv-stat-wert">{formatArbeitszeit(s.soll)}</p>
              <p className="zv-stat-sub">{daten.vertrag?.wochenminuten != null ? `${formatArbeitszeit(daten.vertrag.wochenminuten)} Std./Woche` : "kein Vertrag hinterlegt"}</p>
            </div>
            <div className="zv-stat-karte">
              <p className="zv-stat-label">Ist (bewertet)</p>
              <p className="zv-stat-wert">{formatArbeitszeit(s.ist)}</p>
              <p className="zv-stat-sub">
                {formatArbeitszeit(s.arbzg)} Arbeitszeit nach ArbZG
                {s.gutschrift > 0 && `, ${formatArbeitszeit(s.gutschrift)} Gutschrift`}
              </p>
            </div>
            <div className="zv-stat-karte">
              <p className="zv-stat-label">Saldo Monat</p>
              <p className="zv-stat-wert">{formatArbeitszeit(s.saldo)}</p>
              <p className="zv-stat-sub">Zeitkonto: {std(s.kontoStand)}</p>
            </div>
            <div className="zv-stat-karte">
              <p className="zv-stat-label">Abschluss</p>
              <p className="zv-stat-wert zv-az-status">
                <span className={STATUS_PILL[daten.abschluss.status]}>{ARBEITSZEIT_ABSCHLUSS_LABEL[daten.abschluss.status]}</span>
              </p>
              <p className="zv-stat-sub">Regelwerk: {daten.regelwerk.name}</p>
            </div>
          </div>

          <div className="zv-az-aktionen">
            {daten.darf.bestaetigen && (
              <button type="button" className="zv-btn" onClick={() => void aktion(() => api.arbeitszeitBestaetigen(monat), "Monat bestätigt. Die Leitung kann ihn jetzt abzeichnen.")}>
                <IBestaetigen />
                Monat bestätigen
              </button>
            )}
            {daten.darf.abzeichnen && (
              <button type="button" className="zv-btn" onClick={() => void aktion(() => api.arbeitszeitAbzeichnen(monat, daten.benutzerId), "Monat abgezeichnet.")}>
                <IBestaetigen />
                Abzeichnen
              </button>
            )}
            {daten.darf.zurueckgeben && (
              <button type="button" className="zv-btn zv-btn-sekundaer" onClick={() => setZurueckgeben(true)}>
                <IZurueckziehen />
                Zurückgeben
              </button>
            )}
          </div>

          {daten.abschluss.verlauf.length > 0 && (
            <ul className="zv-az-abschlussverlauf">
              {daten.abschluss.verlauf.map((v, i) => (
                <li key={i} className="zv-sub">
                  {v.schritt === "bestaetigt" ? "Bestätigt" : v.schritt === "abgezeichnet" ? "Abgezeichnet" : "Zurückgegeben"} von {v.vonName} am{" "}
                  {formatDatum(berlinDatum(v.am))}, {uhrzeit(v.am)} Uhr{v.notiz ? `: ${v.notiz}` : ""}
                </li>
              ))}
            </ul>
          )}

          <HinweisListe hinweise={daten.hinweise} />
          <p className="zv-sub">
            Freie Sonntage {daten.freieSonntage.jahr}: {daten.freieSonntage.frei} (mindestens {daten.freieSonntage.mindestens} im Jahr, § 11 ArbZG) · Schnitt der letzten{" "}
            {daten.schnitt.wochen} Wochen: {std(daten.schnitt.minutenProWoche)} je Woche
          </p>

          <table className="zv-table zv-az-tabelle">
            <thead>
              <tr>
                <th>Tag</th>
                <th>Dienst</th>
                <th>Arbeitszeit</th>
                <th>Bereitschaft</th>
                <th>Pause</th>
                <th>Hinweise</th>
                <th aria-label="Aktionen" />
              </tr>
            </thead>
            <tbody>
              {daten.tage.flatMap((t) => {
                const kopf = (
                  <span>
                    {wochentag(t.datum)} {formatDatum(t.datum).slice(0, 6)}
                    {t.feiertag && <span className="zv-sub"> · {t.feiertag}</span>}
                  </span>
                );
                if (!t.dienste.length) {
                  return [
                    <tr key={t.datum} className="zv-az-leertag">
                      <td>{kopf}</td>
                      <td colSpan={6} className="zv-sub">
                        {t.abwesenheit ? (t.abwesenheit === "abwesend" ? "abwesend" : gruende.label(t.abwesenheit)) : t.sollMinuten > 0 ? "–" : ""}
                        {t.gutschriftMinuten > 0 && ` (Gutschrift ${formatArbeitszeit(t.gutschriftMinuten)})`}
                      </td>
                    </tr>,
                  ];
                }
                return t.dienste.map((d, i) => (
                  <tr key={d.dienstId}>
                    <td>{i === 0 ? kopf : ""}</td>
                    <td>
                      {uhrzeit(d.beginn)}–{d.ende ? uhrzeit(d.ende) : "läuft"}
                      {d.dienstartName && <span className="zv-sub"> · {d.dienstartName}</span>} <Kennzeichen dienst={d} />
                    </td>
                    <td>{formatArbeitszeit(d.minuten.arbzg)}</td>
                    <td>{d.minuten.bereitschaft + d.minuten.rufbereitschaft > 0 ? formatArbeitszeit(d.minuten.bereitschaft + d.minuten.rufbereitschaft) : ""}</td>
                    <td>{d.minuten.pause > 0 ? formatArbeitszeit(d.minuten.pause) : ""}</td>
                    <td>
                      <HinweisListe hinweise={d.hinweise} onBegruenden={daten.darf.begruenden ? (h) => setBegruenden({ dienstId: d.dienstId, regel: h.regel }) : undefined} />
                    </td>
                    <td className="zv-az-zeilenknoepfe">
                      <button type="button" className="zv-icon-btn" aria-label="Verlauf" title="Verlauf" onClick={() => setVerlauf(d.dienstId)}>
                        <IVerlauf />
                      </button>
                      {darfAendern && !d.laeuft && (
                        <>
                          <button type="button" className="zv-icon-btn" aria-label="Bearbeiten" title="Bearbeiten" onClick={() => setFormular(d)}>
                            <IBearbeiten />
                          </button>
                          <button type="button" className="zv-icon-btn" aria-label="Entfernen" title="Entfernen" onClick={() => setEntfernen(d)}>
                            <ILoeschen />
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ));
              })}
            </tbody>
          </table>

          {s.zuschlaege.length > 0 && (
            <p className="zv-sub">
              Zuschläge: {s.zuschlaege.map((z) => `${ARBEITSZEIT_ZUSCHLAG_LABEL[z.art]} ${std(z.minuten)}`).join(" · ")}
            </p>
          )}
        </>
      )}

      {formular && daten && (
        <DienstFormular
          dienst={formular === "neu" ? null : formular}
          benutzerId={benutzerId}
          monat={monat}
          onClose={() => setFormular(null)}
          onGespeichert={(text) => {
            setFormular(null);
            setErfolg(text);
            laden();
          }}
        />
      )}
      {entfernen && (
        <GrundAbfrage
          titel="Dienst entfernen"
          label={`Grund für das Entfernen des Dienstes vom ${formatDatum(entfernen.datum)}, ${uhrzeit(entfernen.beginn)} Uhr`}
          bestaetigenText="Entfernen"
          onAbbrechen={() => setEntfernen(null)}
          onBestaetigen={(grund) => {
            const d = entfernen;
            setEntfernen(null);
            void aktion(() => api.arbeitszeitEntfernen(d.dienstId, grund), "Dienst entfernt. Er bleibt im Verlauf sichtbar.");
          }}
        />
      )}
      {zurueckgeben && daten && (
        <GrundAbfrage
          titel="Monat zurückgeben"
          label="Was soll geprüft oder ergänzt werden?"
          bestaetigenText="Zurückgeben"
          onAbbrechen={() => setZurueckgeben(false)}
          onBestaetigen={(notiz) => {
            setZurueckgeben(false);
            void aktion(() => api.arbeitszeitZurueckgeben(monat, daten.benutzerId, notiz), "Monat zurückgegeben.");
          }}
        />
      )}
      {begruenden && daten && (
        <GrundAbfrage
          titel="Begründung ergänzen"
          label="Warum ließ sich die Regel hier nicht einhalten? (z. B. Notfall, Krankheitsausfall)"
          bestaetigenText="Speichern"
          onAbbrechen={() => setBegruenden(null)}
          onBestaetigen={(text) => {
            const b = begruenden;
            setBegruenden(null);
            void aktion(() => api.arbeitszeitBegruenden({ benutzerId: daten.benutzerId, dienstId: b.dienstId, regel: b.regel, text }), "Begründung gespeichert.");
          }}
        />
      )}
      {verlauf && <VerlaufModal dienstId={verlauf} onClose={() => setVerlauf(null)} />}
    </div>
  );
}

interface Zeile {
  zeitart: ArbeitszeitZeitart;
  von: string;
  bis: string;
}

function DienstFormular({
  dienst,
  benutzerId,
  monat,
  onClose,
  onGespeichert,
}: {
  dienst: ArbeitszeitDienstDto | null;
  benutzerId?: string;
  monat: string;
  onClose: () => void;
  onGespeichert: (text: string) => void;
}) {
  const heute = heuteBerlin();
  const [datum, setDatum] = useState(dienst?.datum ?? (heute.startsWith(monat) ? heute : `${monat}-01`));
  const [zeilen, setZeilen] = useState<Zeile[]>(
    dienst
      ? dienst.abschnitte.filter((a) => a.ende).map((a) => ({ zeitart: a.zeitart, von: uhrzeit(a.beginn), bis: uhrzeit(a.ende!) }))
      : [{ zeitart: "arbeit", von: "", bis: "" }]
  );
  const [grund, setGrund] = useState("");
  const [fehler, setFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);

  async function absenden(e: FormEvent) {
    e.preventDefault();
    setFehler(null);
    // Uhrzeiten vor dem Dienstbeginn liegen am Folgetag (Nachtdienst), ein
    // Ende vor seinem Beginn ebenso.
    const start = zeilen[0].von;
    const tag = (t: string) => (t < start ? tagePlus(datum, 1) : datum);
    const abschnitte = zeilen.map((z) => {
      const beginn = berlinZuIso(tag(z.von), z.von);
      let ende = berlinZuIso(tag(z.bis), z.bis);
      if (ende <= beginn) ende = berlinZuIso(tagePlus(tag(z.bis), 1), z.bis);
      return { zeitart: z.zeitart, beginn, ende };
    });
    setSpeichert(true);
    try {
      if (dienst) {
        await api.arbeitszeitKorrigieren(dienst.dienstId, { dienstartId: dienst.dienstartId, standortId: dienst.standortId, abschnitte, grund });
        onGespeichert("Korrektur gespeichert. Die vorherige Fassung bleibt im Verlauf.");
      } else {
        await api.arbeitszeitNachtragen({ benutzerId, abschnitte, grund });
        onGespeichert("Dienst nachgetragen.");
      }
    } catch (err) {
      setFehler((err as Error).message);
    } finally {
      setSpeichert(false);
    }
  }

  const aendern = (i: number, teil: Partial<Zeile>) => setZeilen(zeilen.map((z, j) => (j === i ? { ...z, ...teil } : z)));

  return (
    <Modal titel={dienst ? "Dienst korrigieren" : "Dienst nachtragen"} onClose={onClose}>
      <form onSubmit={absenden}>
        <Fehler text={fehler} />
        <div className="zv-field">
          <label htmlFor="az-df-datum">Datum (Dienstbeginn)</label>
          <input id="az-df-datum" type="date" value={datum} max={heute} required disabled={!!dienst} onChange={(e) => setDatum(e.target.value)} />
        </div>
        {zeilen.map((z, i) => (
          <div key={i} className="zv-field-row zv-az-zeile">
            <div className="zv-field">
              <label htmlFor={`az-df-art-${i}`}>Art</label>
              <select id={`az-df-art-${i}`} value={z.zeitart} onChange={(e) => aendern(i, { zeitart: e.target.value as ArbeitszeitZeitart })}>
                {ARBEITSZEIT_ZEITARTEN.map((a) => (
                  <option key={a} value={a}>{ARBEITSZEIT_ZEITART_LABEL[a]}</option>
                ))}
              </select>
            </div>
            <div className="zv-field">
              <label htmlFor={`az-df-von-${i}`}>von</label>
              <input id={`az-df-von-${i}`} type="time" value={z.von} required onChange={(e) => aendern(i, { von: e.target.value })} />
            </div>
            <div className="zv-field">
              <label htmlFor={`az-df-bis-${i}`}>bis</label>
              <input id={`az-df-bis-${i}`} type="time" value={z.bis} required onChange={(e) => aendern(i, { bis: e.target.value })} />
            </div>
            {zeilen.length > 1 && (
              <button type="button" className="zv-icon-btn" aria-label="Abschnitt entfernen" title="Abschnitt entfernen" onClick={() => setZeilen(zeilen.filter((_, j) => j !== i))}>
                <ILoeschen />
              </button>
            )}
          </div>
        ))}
        <button
          type="button"
          className="zv-btn zv-btn-still zv-btn-klein"
          disabled={zeilen.length >= 40}
          onClick={() => setZeilen([...zeilen, { zeitart: "pause", von: zeilen[zeilen.length - 1]?.bis ?? "", bis: "" }])}
        >
          <INeu />
          Abschnitt hinzufügen
        </button>
        <p className="zv-sub">Pausen und Einsätze als eigene Abschnitte innerhalb der Arbeits- oder Bereitschaftszeit. Zeiten vor dem Beginn zählen zum Folgetag.</p>
        <div className="zv-field">
          <label htmlFor="az-df-grund">Grund</label>
          <textarea id="az-df-grund" rows={2} value={grund} required maxLength={1000} onChange={(e) => setGrund(e.target.value)} placeholder="z. B. Stempeln vergessen, Einsatz nachgetragen" />
        </div>
        <button className="zv-btn zv-btn-block" type="submit" disabled={speichert}>
          <ISpeichern />
          Speichern
        </button>
      </form>
    </Modal>
  );
}

function VerlaufModal({ dienstId, onClose }: { dienstId: string; onClose: () => void }) {
  const [daten, setDaten] = useState<ArbeitszeitVerlaufDto | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  useEffect(() => {
    api.arbeitszeitVerlauf(dienstId).then(setDaten).catch((e: Error) => setFehler(e.message));
  }, [dienstId]);

  return (
    <Modal titel="Verlauf des Dienstes" onClose={onClose} breit>
      <Fehler text={fehler} />
      {daten && (
        <>
          {daten.kette.ok ? (
            <div className="zv-hinweis zv-hinweis-erfolg">
              <IErfolg />
              Prüfkette in Ordnung: kein Eintrag wurde nachträglich verändert.
            </div>
          ) : (
            <div className="zv-hinweis zv-hinweis-fehler">
              <IFehler />
              Prüfkette unterbrochen: {daten.kette.fehler}
            </div>
          )}
          <table className="zv-table">
            <thead>
              <tr>
                <th>Erfasst</th>
                <th>Von</th>
                <th>Abschnitt</th>
                <th>Herkunft</th>
                <th>Stand</th>
              </tr>
            </thead>
            <tbody>
              {daten.eintraege.map((e) => (
                <tr key={e.id} className={e.gueltig ? "" : "zv-az-ungueltig"}>
                  <td>
                    {formatDatum(berlinDatum(e.erfasstAm))}, {uhrzeit(e.erfasstAm)}
                  </td>
                  <td>{e.erfasstVonName}</td>
                  <td>
                    {e.entfernt ? "entfernt" : `${ARBEITSZEIT_ZEITART_LABEL[e.zeitart]} ${uhrzeit(e.beginn)}–${e.ende ? uhrzeit(e.ende) : "…"}`}
                    {e.grund && <span className="zv-sub"> · {e.grund}</span>}
                  </td>
                  <td>
                    {ARBEITSZEIT_QUELLE_LABEL[e.quelle]}
                    {e.geraetezeit && <span className="zv-sub"> (Gerät {uhrzeit(e.geraetezeit)})</span>}
                  </td>
                  <td>{e.gueltig ? "gültig" : "ersetzt"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Modal>
  );
}

// =============================================================================
// Team
// =============================================================================

function Team({ rechte }: { rechte: ArbeitszeitRechteDto }) {
  const [monat, setMonat] = useState(heuteBerlin().slice(0, 7));
  const [daten, setDaten] = useState<ArbeitszeitTeamDto | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [person, setPerson] = useState<string | null>(null);
  const [vertrag, setVertrag] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    if (person) return;
    setDaten(null);
    api
      .arbeitszeitTeam(monat)
      .then(setDaten)
      .catch((e: Error) => setFehler(e.message));
  }, [monat, person]);

  if (person) return <MonatAnsicht benutzerId={person} startMonat={monat} onZurueck={() => setPerson(null)} />;

  const verstoesse = daten?.hinweise.filter((h) => h.stufe === "verstoss") ?? [];

  return (
    <div className="zv-az-team">
      <div className="zv-az-monatswahl">
        <button type="button" className="zv-icon-btn" aria-label="Vormonat" title="Vormonat" onClick={() => setMonat(monatPlus(monat, -1))}>
          <IZurueckPfeil />
        </button>
        <h3>{monatText(monat)}</h3>
        <button type="button" className="zv-icon-btn" aria-label="Folgemonat" title="Folgemonat" onClick={() => setMonat(monatPlus(monat, 1))}>
          <IVor />
        </button>
      </div>
      <Fehler text={fehler} />
      {!daten && !fehler && <p className="zv-sub">Lädt …</p>}
      {daten && (
        <>
          {verstoesse.length > 0 && (
            <section className="zv-card" aria-label="Verstöße">
              <h4 className="zv-az-zwischen">Zu prüfen ({verstoesse.length})</h4>
              <ul className="zv-az-hinweise">
                {verstoesse.map((h, i) => (
                  <li key={i} data-stufe={h.stufe}>
                    <IFehler />
                    <div>
                      <button type="button" className="zv-btn zv-btn-still zv-btn-klein" onClick={() => setPerson(h.benutzerId)}>
                        {h.name}
                      </button>{" "}
                      {formatDatum(h.datum)}: {h.text} <span className="zv-sub">({h.grundlage})</span>
                      {h.begruendungen.length > 0 && <span className="zv-sub"> · begründet</span>}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {daten.zeilen.length === 0 ? (
            <Leerzustand icon={IArbeitszeit}>Für diesen Monat ist niemand im Team sichtbar.</Leerzustand>
          ) : (
            <table className="zv-table zv-az-tabelle">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Soll</th>
                  <th>Ist</th>
                  <th>Saldo</th>
                  <th>Zeitkonto</th>
                  <th>Verstöße</th>
                  <th>Abschluss</th>
                  <th aria-label="Aktionen" />
                </tr>
              </thead>
              <tbody>
                {daten.zeilen.map((z) => (
                  <tr key={z.benutzerId}>
                    <td>
                      <button type="button" className="zv-btn zv-btn-still zv-btn-klein" onClick={() => setPerson(z.benutzerId)}>
                        {z.name}
                      </button>
                      {z.laeuft && <span className="zv-pill zv-pill-ok">im Dienst</span>}
                      {z.minijob && <span className="zv-pill">Minijob</span>}
                    </td>
                    <td>{formatArbeitszeit(z.summen.soll)}</td>
                    <td>{formatArbeitszeit(z.summen.ist)}</td>
                    <td>{formatArbeitszeit(z.summen.saldo)}</td>
                    <td>{formatArbeitszeit(z.summen.kontoStand)}</td>
                    <td>{z.verstoesse > 0 ? <span className="zv-pill zv-pill-danger">{z.verstoesse}</span> : "–"}</td>
                    <td>
                      <span className={STATUS_PILL[z.status]}>{ARBEITSZEIT_ABSCHLUSS_LABEL[z.status]}</span>
                    </td>
                    <td>
                      {rechte.vertrag && (
                        <button type="button" className="zv-btn zv-btn-still zv-btn-klein" onClick={() => setVertrag({ id: z.benutzerId, name: z.name })}>
                          Vertrag
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
      {vertrag && <VertragModal benutzerId={vertrag.id} name={vertrag.name} onClose={() => setVertrag(null)} />}
    </div>
  );
}

function VertragModal({ benutzerId, name, onClose }: { benutzerId: string; name: string; onClose: () => void }) {
  const [liste, setListe] = useState<MitarbeiterVertragDto[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const laden = useCallback(() => {
    api.mitarbeiterVertraege(benutzerId).then(setListe).catch((e: Error) => setFehler(e.message));
  }, [benutzerId]);
  useEffect(laden, [laden]);
  const letzter = liste[0];

  async function absenden(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const zahl = (k: string) => {
      const t = String(f.get(k) || "").trim().replace(",", ".");
      return t ? Math.round(Number(t) * 60) : null;
    };
    setFehler(null);
    try {
      await api.mitarbeiterVertragAnlegen(benutzerId, {
        giltAb: String(f.get("giltAb")),
        wochenminuten: zahl("wochenstunden"),
        personalnummer: String(f.get("personalnummer") || "").trim() || null,
        minijob: f.get("minijob") === "on",
        jugendlich: f.get("jugendlich") === "on",
        kontoUebertragMinuten: zahl("uebertrag") ?? 0,
      });
      laden();
    } catch (err) {
      setFehler((err as Error).message);
    }
  }

  return (
    <Modal titel={`Vertrag: ${name}`} onClose={onClose}>
      <Fehler text={fehler} />
      {liste.length > 0 && (
        <ul className="zv-az-fassungen">
          {liste.map((v) => (
            <li key={v.id}>
              <strong>ab {formatDatum(v.giltAb)}</strong>: {v.wochenminuten != null ? `${formatArbeitszeit(v.wochenminuten)} Std./Woche` : "Vollzeit laut Regelwerk"}
              {v.personalnummer && ` · Pers.-Nr. ${v.personalnummer}`}
              {v.minijob && " · Minijob"}
              {v.jugendlich && " · unter 18"}
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={absenden} key={liste.length}>
        <h4 className="zv-az-zwischen">Neue Fassung</h4>
        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="vt-ab">Gilt ab</label>
            <input id="vt-ab" name="giltAb" type="date" required defaultValue={`${heuteBerlin().slice(0, 7)}-01`} />
          </div>
          <div className="zv-field">
            <label htmlFor="vt-std">Stunden je Woche</label>
            <input
              id="vt-std"
              name="wochenstunden"
              inputMode="decimal"
              placeholder="leer = Vollzeit"
              defaultValue={letzter?.wochenminuten != null ? String(letzter.wochenminuten / 60).replace(".", ",") : ""}
            />
          </div>
        </div>
        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="vt-pnr">Personalnummer (Lohnbüro)</label>
            <input id="vt-pnr" name="personalnummer" maxLength={20} defaultValue={letzter?.personalnummer ?? ""} />
          </div>
          {!letzter && (
            <div className="zv-field">
              <label htmlFor="vt-ueb">Zeitkonto-Übertrag (Std., +/−)</label>
              <input id="vt-ueb" name="uebertrag" inputMode="decimal" defaultValue="0" />
            </div>
          )}
        </div>
        <label className="zv-checkbox-zeile">
          <input type="checkbox" name="minijob" defaultChecked={letzter?.minijob ?? false} />
          Minijob (Aufzeichnungspflicht nach § 17 MiLoG)
        </label>
        <label className="zv-checkbox-zeile">
          <input type="checkbox" name="jugendlich" defaultChecked={letzter?.jugendlich ?? false} />
          Unter 18 (Jugendarbeitsschutzgesetz)
        </label>
        <button className="zv-btn zv-btn-block" type="submit">
          <ISpeichern />
          Speichern
        </button>
      </form>
    </Modal>
  );
}

// =============================================================================
// Lohnexport
// =============================================================================

function Lohnexport() {
  const [monat, setMonat] = useState(monatPlus(heuteBerlin().slice(0, 7), -1));
  const [daten, setDaten] = useState<ArbeitszeitLohnVorschauDto | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  const laden = useCallback(() => {
    setDaten(null);
    api
      .arbeitszeitLohnVorschau(monat)
      .then((d) => {
        setDaten(d);
        setFehler(null);
      })
      .catch((e: Error) => setFehler(e.message));
  }, [monat]);
  useEffect(laden, [laden]);

  async function exportieren(format: "lodas" | "csv") {
    setLaeuft(true);
    setFehler(null);
    try {
      await api.arbeitszeitLohnExport(monat, format);
      laden();
    } catch (err) {
      setFehler((err as Error).message);
    } finally {
      setLaeuft(false);
    }
  }

  const bereit = daten?.personen.filter((p) => !p.probleme.length) ?? [];

  return (
    <div className="zv-az-lohn">
      <div className="zv-az-monatswahl">
        <button type="button" className="zv-icon-btn" aria-label="Vormonat" title="Vormonat" onClick={() => setMonat(monatPlus(monat, -1))}>
          <IZurueckPfeil />
        </button>
        <h3>{monatText(monat)}</h3>
        <button type="button" className="zv-icon-btn" aria-label="Folgemonat" title="Folgemonat" onClick={() => setMonat(monatPlus(monat, 1))}>
          <IVor />
        </button>
      </div>
      <div className="zv-hinweis zv-hinweis-info">
        <IInfo />
        Exportiert werden nur abgezeichnete Monate, mit den Summen vom Zeitpunkt des Abzeichnens. Den ersten LODAS-Export bitte mit dem Lohnbüro an einem Testmandanten einlesen.
      </div>
      <Fehler text={fehler} />
      {!daten && !fehler && <p className="zv-sub">Lädt …</p>}
      {daten && (
        <>
          {daten.probleme.map((p) => (
            <div key={p} className="zv-hinweis zv-hinweis-fehler">
              <IFehler />
              {p}
            </div>
          ))}
          <div className="zv-az-aktionen">
            <button type="button" className="zv-btn" disabled={laeuft || !bereit.length || daten.probleme.length > 0} onClick={() => void exportieren("lodas")}>
              <IHerunterladen />
              DATEV LODAS ({bereit.length})
            </button>
            <button type="button" className="zv-btn zv-btn-sekundaer" disabled={laeuft || !bereit.length} onClick={() => void exportieren("csv")}>
              <IHerunterladen />
              CSV ({bereit.length})
            </button>
          </div>
          {daten.personen.length === 0 ? (
            <Leerzustand icon={IArbeitszeit}>In diesem Monat gibt es keine Arbeitszeit zum Exportieren.</Leerzustand>
          ) : (
            <table className="zv-table zv-az-tabelle">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Pers.-Nr.</th>
                  <th>Lohnarten</th>
                  <th>Stand</th>
                </tr>
              </thead>
              <tbody>
                {daten.personen.map((p) => (
                  <tr key={p.benutzerId}>
                    <td>{p.name}</td>
                    <td>{p.personalnummer ?? "–"}</td>
                    <td>
                      {p.zeilen.map((z) => (
                        <div key={`${z.lohnart}-${z.bezeichnung}`}>
                          {z.lohnart} {z.bezeichnung}: {std(z.minuten)}
                        </div>
                      ))}
                    </td>
                    <td>
                      {p.probleme.length ? (
                        p.probleme.map((x) => (
                          <div key={x} className="zv-sub">
                            {x}
                          </div>
                        ))
                      ) : (
                        <span className="zv-pill zv-pill-ok">bereit</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {daten.frueher.length > 0 && (
            <>
              <h4 className="zv-az-zwischen">Bisherige Exporte</h4>
              <ul className="zv-az-fassungen">
                {daten.frueher.map((f, i) => (
                  <li key={i} className="zv-sub">
                    {f.format === "lodas" ? "LODAS" : "CSV"} von {f.vonName} am {formatDatum(berlinDatum(f.am))}, {uhrzeit(f.am)} Uhr · {f.personen} Personen
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  );
}
