import { FormEvent, useEffect, useState } from "react";
import {
  ARBEITSZEIT_LOHNART_LABEL,
  ARBEITSZEIT_ZUSCHLAG_LABEL,
  BUNDESLAND_LABEL,
  formatArbeitszeit,
  type ArbeitszeitLohnartSchluessel,
  type ArbeitszeitRechteDto,
  type ArbeitszeitRegelwerkDto,
  type ArbeitszeitRegelwerkWerte,
  type ArbeitszeitZuschlagArt,
  type Bundesland,
  type DienstartDto,
} from "@zimmerakte/shared";
import { api } from "../api/client";
import { formatDatum, heuteBerlin } from "../format";
import { Modal } from "./Modal";
import { IBearbeiten, IErfolg, IFehler, ILoeschen, INeu, ISpeichern } from "./icons";

/**
 * Einstellungen → Arbeitszeit. Das Gesetz (ArbZG, JArbSchG) steht nicht
 * hier, es ist im Server fest verdrahtet und nicht abschaltbar. Hier steht
 * nur, was von Traeger zu Traeger verschieden ist: Tarif oder
 * Betriebsvereinbarung, Dienstarten, Lohnarten.
 *
 * Das Regelwerk wird nie ueberschrieben, sondern bekommt eine neue Fassung
 * mit "gilt ab" -- abgezeichnete Monate muessen sich spaeter noch mit den
 * Regeln erklaeren lassen, die damals galten.
 */
export function ArbeitszeitEinstellungen({ rechte }: { rechte: ArbeitszeitRechteDto }) {
  return (
    <div className="zv-einstellungen-raster">
      {rechte.regelwerk && <Regelwerk />}
      {rechte.regelwerk && <Dienstarten />}
      {rechte.lohnexport && <LohnEinstellung />}
    </div>
  );
}

function stundenText(minuten: number | null): string {
  return minuten === null ? "" : String(Math.round((minuten / 60) * 100) / 100).replace(".", ",");
}
function minutenAus(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 60) : null;
}

function Regelwerk() {
  const [daten, setDaten] = useState<{ aktuell: ArbeitszeitRegelwerkDto; fassungen: ArbeitszeitRegelwerkDto[] } | null>(null);
  const [werte, setWerte] = useState<ArbeitszeitRegelwerkWerte | null>(null);
  const [giltAb, setGiltAb] = useState(`${heuteBerlin().slice(0, 7)}-01`);
  const [notiz, setNotiz] = useState("");
  const [texte, setTexte] = useState({ vollzeit: "", ober: "", unter: "" });
  const [fehler, setFehler] = useState<string | null>(null);
  const [erfolg, setErfolg] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);

  function uebernehmen(d: { aktuell: ArbeitszeitRegelwerkDto; fassungen: ArbeitszeitRegelwerkDto[] }) {
    setDaten(d);
    setWerte(d.aktuell.werte);
    setTexte({
      vollzeit: stundenText(d.aktuell.werte.vollzeitWochenminuten),
      ober: stundenText(d.aktuell.werte.kontoObergrenzeMinuten),
      unter: stundenText(d.aktuell.werte.kontoUntergrenzeMinuten === null ? null : -d.aktuell.werte.kontoUntergrenzeMinuten),
    });
  }

  useEffect(() => {
    api.arbeitszeitRegelwerk().then(uebernehmen).catch((e: Error) => setFehler(e.message));
  }, []);

  if (!werte || !daten) {
    return (
      <section className="zv-einstellungen-abschnitt">
        <h3>Regelwerk</h3>
        {fehler ? <div className="zv-hinweis zv-hinweis-fehler"><IFehler />{fehler}</div> : <p className="zv-sub">Lädt …</p>}
      </section>
    );
  }

  const setze = <K extends keyof ArbeitszeitRegelwerkWerte>(k: K, v: ArbeitszeitRegelwerkWerte[K]) => setWerte({ ...werte, [k]: v });

  async function speichern(e: FormEvent) {
    e.preventDefault();
    if (!werte) return;
    setFehler(null);
    setErfolg(null);
    const vollzeit = minutenAus(texte.vollzeit);
    if (vollzeit === null) {
      setFehler("Bitte die Wochenstunden für Vollzeit angeben.");
      return;
    }
    const unter = minutenAus(texte.unter);
    const neu: ArbeitszeitRegelwerkWerte = {
      ...werte,
      tarifGrundlage: werte.tarifGrundlage?.trim() ? werte.tarifGrundlage.trim() : null,
      vollzeitWochenminuten: vollzeit,
      kontoObergrenzeMinuten: minutenAus(texte.ober),
      kontoUntergrenzeMinuten: unter === null ? null : -Math.abs(unter),
    };
    setSpeichert(true);
    try {
      await api.arbeitszeitRegelwerkAnlegen(giltAb, neu, notiz.trim() || null);
      uebernehmen(await api.arbeitszeitRegelwerk());
      setNotiz("");
      setErfolg(`Neue Fassung gilt ab ${formatDatum(giltAb)}.`);
    } catch (err) {
      setFehler((err as Error).message);
    } finally {
      setSpeichert(false);
    }
  }

  const ohneTarif = !werte.tarifGrundlage?.trim();

  return (
    <section className="zv-einstellungen-abschnitt zv-az-regelwerk">
      <h3>Regelwerk</h3>
      <p className="zv-sub">
        {daten.aktuell.id
          ? `Gilt seit ${formatDatum(daten.aktuell.giltAb!)}: ${daten.aktuell.werte.name}.`
          : "Noch keine eigene Fassung: es gelten nur die gesetzlichen Mindestregeln."}{" "}
        Das Arbeitszeitgesetz prüft die Zimmerakte immer, unabhängig von diesen Angaben.
      </p>
      {fehler && <div className="zv-hinweis zv-hinweis-fehler" role="alert"><IFehler />{fehler}</div>}
      {erfolg && <div className="zv-hinweis zv-hinweis-erfolg"><IErfolg />{erfolg}</div>}

      <form onSubmit={speichern}>
        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="az-rw-name">Bezeichnung</label>
            <input id="az-rw-name" value={werte.name} maxLength={80} required onChange={(e) => setze("name", e.target.value)} placeholder="z. B. TV DRK, Betriebsvereinbarung 2026" />
          </div>
          <div className="zv-field">
            <label htmlFor="az-rw-land">Bundesland (Feiertage)</label>
            <select id="az-rw-land" value={werte.bundesland} onChange={(e) => setze("bundesland", e.target.value as Bundesland)}>
              {(Object.keys(BUNDESLAND_LABEL) as Bundesland[]).map((b) => (
                <option key={b} value={b}>{BUNDESLAND_LABEL[b]}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="az-rw-vollzeit">Vollzeit, Stunden je Woche</label>
            <input id="az-rw-vollzeit" inputMode="decimal" value={texte.vollzeit} required onChange={(e) => setTexte({ ...texte, vollzeit: e.target.value })} />
          </div>
          <div className="zv-field">
            <label htmlFor="az-rw-ausgleich">Ausgleichszeitraum (Wochen)</label>
            <input id="az-rw-ausgleich" type="number" min={1} max={52} value={werte.ausgleichszeitraumWochen} onChange={(e) => setze("ausgleichszeitraumWochen", Number(e.target.value))} />
            <p className="zv-sub">Über diesen Zeitraum dürfen es im Schnitt höchstens 48 Stunden je Woche sein (§ 3 ArbZG: 24 Wochen).</p>
          </div>
        </div>

        <div className="zv-field">
          <label htmlFor="az-rw-tarif">Tarifvertrag oder Betriebsvereinbarung (Fundstelle)</label>
          <input id="az-rw-tarif" value={werte.tarifGrundlage ?? ""} maxLength={300} onChange={(e) => setze("tarifGrundlage", e.target.value)} placeholder="z. B. § 9 TV DRK, Anlage 5" />
          <p className="zv-sub">Abweichungen nach § 7 ArbZG sind nur mit Tarif oder Betriebsvereinbarung zulässig. Ohne Fundstelle wirken sie nicht.</p>
        </div>

        <label className="zv-checkbox-zeile">
          <input type="checkbox" checked={werte.ueber10StundenMitBereitschaft} disabled={ohneTarif} onChange={(e) => setze("ueber10StundenMitBereitschaft", e.target.checked)} />
          Mehr als 10 Stunden am Tag, wenn regelmäßig Bereitschaft dazugehört (§ 7 Abs. 1 Nr. 1a ArbZG)
        </label>
        <label className="zv-checkbox-zeile">
          <input type="checkbox" checked={werte.ruhezeitVerkuerzung} onChange={(e) => setze("ruhezeitVerkuerzung", e.target.checked)} />
          Ruhezeit 10 statt 11 Stunden, mit Ausgleich (§ 5 Abs. 2 ArbZG, Betreuungseinrichtungen)
        </label>
        <label className="zv-checkbox-zeile">
          <input type="checkbox" checked={werte.pauseInBereitschaftAbfragen} onChange={(e) => setze("pauseInBereitschaftAbfragen", e.target.checked)} />
          Beim Dienstende nach der Pause in der Bereitschaft fragen
        </label>

        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="az-rw-bb">Bereitschaft zählt für den Lohn zu (%)</label>
            <input id="az-rw-bb" type="number" min={0} max={100} value={werte.bereitschaftBewertungProzent} onChange={(e) => setze("bereitschaftBewertungProzent", Number(e.target.value))} />
          </div>
          <div className="zv-field">
            <label htmlFor="az-rw-rb">Rufbereitschaft zählt zu (%)</label>
            <input id="az-rw-rb" type="number" min={0} max={100} value={werte.rufbereitschaftBewertungProzent} onChange={(e) => setze("rufbereitschaftBewertungProzent", Number(e.target.value))} />
          </div>
        </div>

        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="az-rw-frist">Selbst nachtragen bis (Tage nach dem Dienst)</label>
            <input id="az-rw-frist" type="number" min={0} max={14} value={werte.nachtragFristTage} onChange={(e) => setze("nachtragFristTage", Number(e.target.value))} />
          </div>
          <div className="zv-field">
            <label htmlFor="az-rw-ober">Zeitkonto höchstens (Stunden, leer = ohne)</label>
            <input id="az-rw-ober" inputMode="decimal" value={texte.ober} onChange={(e) => setTexte({ ...texte, ober: e.target.value })} />
          </div>
          <div className="zv-field">
            <label htmlFor="az-rw-unter">Zeitkonto höchstens im Minus (Stunden)</label>
            <input id="az-rw-unter" inputMode="decimal" value={texte.unter} onChange={(e) => setTexte({ ...texte, unter: e.target.value })} />
          </div>
        </div>

        <h4 className="zv-az-zwischen">Zuschläge</h4>
        {werte.zuschlaege.length === 0 && <p className="zv-sub">Keine Zuschläge eingetragen.</p>}
        {werte.zuschlaege.map((z, i) => {
          const aendern = (teil: Partial<typeof z>) => setze("zuschlaege", werte.zuschlaege.map((x, j) => (j === i ? { ...x, ...teil } : x)));
          return (
            <div key={i} className="zv-field-row zv-az-zuschlag">
              <div className="zv-field">
                <label htmlFor={`az-zs-art-${i}`}>Art</label>
                <select id={`az-zs-art-${i}`} value={z.art} onChange={(e) => aendern({ art: e.target.value as ArbeitszeitZuschlagArt })}>
                  {(Object.keys(ARBEITSZEIT_ZUSCHLAG_LABEL) as ArbeitszeitZuschlagArt[]).map((a) => (
                    <option key={a} value={a}>{ARBEITSZEIT_ZUSCHLAG_LABEL[a]}</option>
                  ))}
                </select>
              </div>
              <div className="zv-field">
                <label htmlFor={`az-zs-von-${i}`}>von</label>
                <input id={`az-zs-von-${i}`} type="time" value={z.von} required onChange={(e) => aendern({ von: e.target.value })} />
              </div>
              <div className="zv-field">
                <label htmlFor={`az-zs-bis-${i}`}>bis</label>
                <input id={`az-zs-bis-${i}`} type="time" value={z.bis} required onChange={(e) => aendern({ bis: e.target.value })} />
              </div>
              <div className="zv-field">
                <label htmlFor={`az-zs-pz-${i}`}>%</label>
                <input id={`az-zs-pz-${i}`} type="number" min={0} max={300} value={z.prozent} onChange={(e) => aendern({ prozent: Number(e.target.value) })} />
              </div>
              <div className="zv-field">
                <label htmlFor={`az-zs-la-${i}`}>Lohnart</label>
                <input id={`az-zs-la-${i}`} inputMode="numeric" value={z.lohnart} pattern="[0-9]{0,6}" onChange={(e) => aendern({ lohnart: e.target.value })} />
              </div>
              <button type="button" className="zv-icon-btn" aria-label="Zuschlag entfernen" title="Zuschlag entfernen" onClick={() => setze("zuschlaege", werte.zuschlaege.filter((_, j) => j !== i))}>
                <ILoeschen />
              </button>
            </div>
          );
        })}
        <p className="zv-sub">Ganzer Tag: von 00:00 bis 00:00. Endet „bis“ vor „von“, geht der Zeitraum über Mitternacht.</p>
        <button
          type="button"
          className="zv-btn zv-btn-sekundaer zv-btn-klein"
          disabled={werte.zuschlaege.length >= 20}
          onClick={() => setze("zuschlaege", [...werte.zuschlaege, { art: "nacht", von: "20:00", bis: "06:00", prozent: 20, lohnart: "" }])}
        >
          <INeu />
          Zuschlag hinzufügen
        </button>

        <h4 className="zv-az-zwischen">Lohnarten für den Export</h4>
        <div className="zv-field-row">
          {(Object.keys(ARBEITSZEIT_LOHNART_LABEL) as ArbeitszeitLohnartSchluessel[]).map((k) => (
            <div key={k} className="zv-field">
              <label htmlFor={`az-la-${k}`}>{ARBEITSZEIT_LOHNART_LABEL[k]}</label>
              <input id={`az-la-${k}`} inputMode="numeric" pattern="[0-9]{0,6}" value={werte.lohnarten[k]} onChange={(e) => setze("lohnarten", { ...werte.lohnarten, [k]: e.target.value })} />
            </div>
          ))}
        </div>
        <p className="zv-sub">Die Nummern vergibt das Lohnbüro. Leere Lohnarten werden nicht exportiert.</p>

        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="az-rw-ab">Gilt ab</label>
            <input id="az-rw-ab" type="date" value={giltAb} required onChange={(e) => setGiltAb(e.target.value)} />
          </div>
          <div className="zv-field">
            <label htmlFor="az-rw-notiz">Notiz zur Änderung</label>
            <input id="az-rw-notiz" value={notiz} maxLength={1000} onChange={(e) => setNotiz(e.target.value)} placeholder="z. B. neuer Tarifabschluss" />
          </div>
        </div>
        <button className="zv-btn" type="submit" disabled={speichert}>
          <ISpeichern />
          Als neue Fassung speichern
        </button>
      </form>

      {daten.fassungen.length > 0 && (
        <>
          <h4 className="zv-az-zwischen">Bisherige Fassungen</h4>
          <ul className="zv-az-fassungen">
            {daten.fassungen.map((f) => (
              <li key={f.id}>
                <strong>ab {formatDatum(f.giltAb!)}</strong>: {f.werte.name}, Vollzeit {formatArbeitszeit(f.werte.vollzeitWochenminuten)} Std.
                {f.erstelltVonName && <span className="zv-sub"> · {f.erstelltVonName}</span>}
                {f.notiz && <span className="zv-sub"> · {f.notiz}</span>}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function Dienstarten() {
  const [liste, setListe] = useState<DienstartDto[]>([]);
  const [bearbeiten, setBearbeiten] = useState<DienstartDto | "neu" | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  const laden = () => api.dienstarten().then(setListe).catch((e: Error) => setFehler(e.message));
  useEffect(() => {
    void laden();
  }, []);

  return (
    <section className="zv-einstellungen-abschnitt">
      <h3>Dienstarten</h3>
      <p className="zv-sub">
        Was beim Dienstbeginn ausgewählt wird. Mit Bereitschaftsfenster wird die Zeit darin automatisch als Bereitschaft
        gebucht, Einsätze stempelt die Person selbst.
      </p>
      {fehler && <div className="zv-hinweis zv-hinweis-fehler"><IFehler />{fehler}</div>}
      <ul className="zv-az-dienstarten">
        {liste.map((d) => (
          <li key={d.id}>
            <span>
              <strong>{d.name}</strong>
              {!d.aktiv && <span className="zv-pill">ausgeblendet</span>}
              <span className="zv-sub">
                {d.bereitschaftVon ? ` · Bereitschaft ${d.bereitschaftVon}–${d.bereitschaftBis}` : ""}
                {d.rufbereitschaftIstArbeitszeit ? " · Rufbereitschaft zählt als Arbeitszeit" : ""}
              </span>
            </span>
            <button type="button" className="zv-icon-btn" aria-label={`${d.name} bearbeiten`} title="Bearbeiten" onClick={() => setBearbeiten(d)}>
              <IBearbeiten />
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="zv-btn zv-btn-sekundaer" onClick={() => setBearbeiten("neu")}>
        <INeu />
        Dienstart anlegen
      </button>
      {bearbeiten && (
        <DienstartFormular
          dienstart={bearbeiten === "neu" ? null : bearbeiten}
          naechsteReihenfolge={liste.length ? Math.max(...liste.map((d) => d.reihenfolge)) + 1 : 0}
          onClose={() => setBearbeiten(null)}
          onGespeichert={() => {
            setBearbeiten(null);
            void laden();
          }}
        />
      )}
    </section>
  );
}

function DienstartFormular({
  dienstart,
  naechsteReihenfolge,
  onClose,
  onGespeichert,
}: {
  dienstart: DienstartDto | null;
  naechsteReihenfolge: number;
  onClose: () => void;
  onGespeichert: () => void;
}) {
  const [fehler, setFehler] = useState<string | null>(null);

  async function absenden(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const von = String(f.get("von") || "") || null;
    const bis = String(f.get("bis") || "") || null;
    try {
      await api.dienstartSpeichern(dienstart?.id ?? null, {
        name: String(f.get("name") || "").trim(),
        bereitschaftVon: von,
        bereitschaftBis: bis,
        rufbereitschaftIstArbeitszeit: f.get("ruf") === "on",
        reihenfolge: dienstart?.reihenfolge ?? naechsteReihenfolge,
        aktiv: f.get("aktiv") === "on",
      });
      onGespeichert();
    } catch (err) {
      setFehler((err as Error).message);
    }
  }

  return (
    <Modal titel={dienstart ? "Dienstart bearbeiten" : "Dienstart anlegen"} onClose={onClose}>
      <form onSubmit={absenden}>
        {fehler && <div className="zv-hinweis zv-hinweis-fehler" role="alert"><IFehler />{fehler}</div>}
        <div className="zv-field">
          <label htmlFor="da-name">Name</label>
          <input id="da-name" name="name" defaultValue={dienstart?.name ?? ""} maxLength={60} required autoFocus />
        </div>
        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="da-von">Bereitschaft von</label>
            <input id="da-von" name="von" type="time" defaultValue={dienstart?.bereitschaftVon ?? ""} />
          </div>
          <div className="zv-field">
            <label htmlFor="da-bis">bis</label>
            <input id="da-bis" name="bis" type="time" defaultValue={dienstart?.bereitschaftBis ?? ""} />
          </div>
        </div>
        <label className="zv-checkbox-zeile">
          <input type="checkbox" name="ruf" defaultChecked={dienstart?.rufbereitschaftIstArbeitszeit ?? false} />
          Rufbereitschaft zählt bei dieser Dienstart ganz als Arbeitszeit
        </label>
        <label className="zv-checkbox-zeile">
          <input type="checkbox" name="aktiv" defaultChecked={dienstart?.aktiv ?? true} />
          Beim Dienstbeginn auswählbar
        </label>
        <button className="zv-btn zv-btn-block" type="submit">
          <ISpeichern />
          Speichern
        </button>
      </form>
    </Modal>
  );
}

function LohnEinstellung() {
  const [berater, setBerater] = useState("");
  const [mandant, setMandant] = useState("");
  const [fehler, setFehler] = useState<string | null>(null);
  const [erfolg, setErfolg] = useState(false);

  useEffect(() => {
    api
      .arbeitszeitEinstellung()
      .then((e) => {
        setBerater(e.beraternummer ?? "");
        setMandant(e.mandantennummer ?? "");
      })
      .catch((e: Error) => setFehler(e.message));
  }, []);

  async function speichern(e: FormEvent) {
    e.preventDefault();
    setFehler(null);
    setErfolg(false);
    try {
      await api.arbeitszeitEinstellungSpeichern({ beraternummer: berater.trim() || null, mandantennummer: mandant.trim() || null });
      setErfolg(true);
    } catch (err) {
      setFehler((err as Error).message);
    }
  }

  return (
    <section className="zv-einstellungen-abschnitt">
      <h3>DATEV-Lohnexport</h3>
      <p className="zv-sub">Berater- und Mandantennummer stehen im Kopf der LODAS-Datei. Beide gibt das Lohnbüro vor.</p>
      {fehler && <div className="zv-hinweis zv-hinweis-fehler" role="alert"><IFehler />{fehler}</div>}
      {erfolg && <div className="zv-hinweis zv-hinweis-erfolg"><IErfolg />Gespeichert.</div>}
      <form onSubmit={speichern}>
        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="az-berater">Beraternummer</label>
            <input id="az-berater" inputMode="numeric" pattern="[0-9]{4,7}" value={berater} onChange={(e) => setBerater(e.target.value)} />
          </div>
          <div className="zv-field">
            <label htmlFor="az-mandant">Mandantennummer</label>
            <input id="az-mandant" inputMode="numeric" pattern="[0-9]{1,5}" value={mandant} onChange={(e) => setMandant(e.target.value)} />
          </div>
        </div>
        <button className="zv-btn" type="submit">
          <ISpeichern />
          Speichern
        </button>
      </form>
    </section>
  );
}
