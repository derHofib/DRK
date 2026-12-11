import { FormEvent, useEffect, useState } from "react";
import type { AufgabePrioritaet, AufgabeWiederholung, BenutzerListEintragDto, KlientListEintragDto, RaumplanDto, StandortDto } from "@zimmerakte/shared";
import { AUFGABE_WIEDERHOLUNG_LABEL } from "@zimmerakte/shared";
import { api } from "../api/client";
import { Modal } from "./Modal";
import { Datumsfeld } from "./Datumsfeld";
import { IFehler, IPerson, ISpeichern, ITopf } from "./icons";
import { ZustaendigeAuswahl } from "./ZustaendigeAuswahl";
import { SchritteEditor } from "./SchritteEditor";
import { meldeAufgabenGeaendert } from "../aufgabenZaehler";

/** Wert im Feld "Gehört zu" fuer eine Aufgabe zur Klient:in (statt einer Einrichtungs-ID). */
const ZU_KLIENT = "klient";

/**
 * Ein Formular fuer jede neue Aufgabe -- "Meine Aufgaben" und der Reiter
 * "Aufgaben" einer Einrichtung teilen es, damit Uhrzeit, Wiederholung und
 * Ort an beiden Stellen gleich funktionieren.
 *
 * Der Ort ist zweistufig (Einrichtung, dann "Wo genau"), weil eine
 * Einrichtung leicht 30 Zimmer hat: eine einzige Liste aller Zimmer aller
 * Haeuser waere unbedienbar. Mit festerStandort entfaellt Stufe eins.
 *
 * Eine Aufgabe kann auch zu einer Klient:in gehoeren (Migration 0096): dann
 * steht sie in der Akte und ist fuer alle sichtbar, die die Akte sehen.
 * Mit festerKlient (aus der Akte heraus) ist das schon gewaehlt.
 */
/** Wochentag zu einem ISO-Datum, ohne Zeitzonen-Verschiebung (Mittag statt Mitternacht). */
function wochentag(iso: string): string {
  return new Date(`${iso}T12:00:00`).toLocaleDateString("de-DE", { weekday: "long" });
}

/** „Jeden Freitag“, „Alle 2 Wochen“ … fuer den Klartext unter dem Formular. */
function rundeText(w: AufgabeWiederholung, intervall: number, faelligAm: string): string {
  if (intervall > 1) return `Alle ${intervall} ${AUFGABE_WIEDERHOLUNG_LABEL[w].einheit}`;
  if (w === "woechentlich" && faelligAm) return `Jeden ${wochentag(faelligAm)}`;
  if (w === "monatlich" && faelligAm) return `Jeden Monat am ${Number(faelligAm.slice(8, 10))}.`;
  return AUFGABE_WIEDERHOLUNG_LABEL[w].eins;
}

export function AufgabeFormular({
  festerStandort,
  festerKlient,
  benutzerListe,
  aktuelleBenutzerId,
  vorgabeTopf = false,
  onSchliessen,
  onGespeichert,
}: {
  festerStandort?: { id: string; name: string };
  festerKlient?: { id: string; name: string };
  benutzerListe: BenutzerListEintragDto[];
  aktuelleBenutzerId: string | null;
  /** Aus dem Reiter „Topf“ geoeffnet: Ort und „In den Topf“ sind schon gewaehlt. */
  vorgabeTopf?: boolean;
  onSchliessen: () => void;
  onGespeichert: () => void;
}) {
  const [standorte, setStandorte] = useState<StandortDto[]>([]);
  const [standortId, setStandortId] = useState(festerStandort?.id ?? (festerKlient ? ZU_KLIENT : ""));
  const [klienten, setKlienten] = useState<KlientListEintragDto[]>([]);
  const [klientId, setKlientId] = useState(festerKlient?.id ?? "");
  const [zustaendig, setZustaendig] = useState<string[]>([]);
  // Mit Ort ist „In den Topf“ die Vorgabe (0101): genau das war vorher
  // „Niemand, offen fuers Team“. Ohne Ort ist es die persoenliche Aufgabe.
  const [inDenTopf, setInDenTopf] = useState(Boolean(festerStandort || festerKlient) || vorgabeTopf);
  const [raumplan, setRaumplan] = useState<RaumplanDto | null>(null);
  const [ort, setOrt] = useState("");
  const [titelText, setTitelText] = useState("");
  const [faelligAm, setFaelligAm] = useState("");
  const [wiederholung, setWiederholung] = useState<AufgabeWiederholung | "">("");
  const [intervall, setIntervall] = useState(1);
  const [schritte, setSchritte] = useState<string[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [wirdGespeichert, setWirdGespeichert] = useState(false);

  // Das eigene Haus zuerst: wer in den Topf legt, meint fast immer die
  // Einrichtung, in der er arbeitet. Sonst das erste aktive Haus.
  const eigeneEinheiten = benutzerListe.find((b) => b.id === aktuelleBenutzerId)?.einheitIds ?? [];
  function hausVorschlag(liste: StandortDto[]): string {
    return liste.find((s) => eigeneEinheiten.includes(s.id))?.id ?? liste[0]?.id ?? "";
  }

  useEffect(() => {
    if (festerStandort) return;
    api
      .standorteListe()
      .then((liste) => {
        const aktiv = liste.filter((s) => s.aktiv !== false);
        setStandorte(aktiv);
        if (vorgabeTopf && !festerKlient) setStandortId((alt) => alt || hausVorschlag(aktiv));
      })
      .catch(() => setStandorte([]));
    // hausVorschlag haengt nur an der Benutzerliste, die beim Oeffnen feststeht.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [festerStandort]);

  useEffect(() => {
    setOrt("");
    setRaumplan(null);
    if (!standortId || standortId === ZU_KLIENT) return;
    api.raumplan(standortId).then(setRaumplan).catch(() => setRaumplan(null));
  }, [standortId]);

  // Erst laden, wenn jemand "Klient:in" waehlt: die Liste kann lang sein.
  useEffect(() => {
    if (standortId !== ZU_KLIENT || festerKlient || klienten.length > 0) return;
    api
      .klientenListe()
      .then((liste) => setKlienten([...liste].sort((a, b) => a.nachname.localeCompare(b.nachname, "de"))))
      .catch(() => setKlienten([]));
  }, [standortId, festerKlient, klienten.length]);

  const raeume = raumplan?.etagen.flatMap((e) => e.raeume) ?? [];
  const zimmer = raumplan?.etagen.flatMap((e) => e.zimmer) ?? [];

  function ortWaehlen(id: string) {
    // Von „Persönlich“ zu einem Ort: dann gilt die Vorgabe fuer Ort-Aufgaben,
    // der Topf. Wer schon „Bestimmte Personen“ bei einem Ort gewaehlt hat,
    // behaelt das beim Wechsel des Hauses.
    if (!standortId && id) setInDenTopf(true);
    setStandortId(id);
    // Persoenliche Aufgaben sieht nur, wer zustaendig ist -- im Topf saehe sie niemand.
    if (!id) setInDenTopf(false);
  }

  function topfWaehlen(an: boolean) {
    setInDenTopf(an);
    // „In den Topf“ ohne Ort waere eine Aufgabe, die niemand sieht: dann
    // das eigene Haus vorschlagen, statt einen Fehler zu zeigen.
    if (an && !standortId && !festerKlient) setStandortId(hausVorschlag(standorte));
  }

  async function speichern(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setFehler(null);
    const [art, id] = ort.split(":");
    const zuKlient = standortId === ZU_KLIENT;
    const topfJetzt = Boolean(standortId) && inDenTopf;
    if (inDenTopf && !standortId) {
      setFehler("Für den Topf bitte wählen, wo die Aufgabe hingehört.");
      return;
    }
    if (standortId && !inDenTopf && zustaendig.length === 0) {
      setFehler("Bitte mindestens eine Person wählen oder die Aufgabe in den Topf legen.");
      return;
    }
    setWirdGespeichert(true);
    try {
      const faelligUm = String(form.get("faelligUm") ?? "");
      await api.aufgabeAnlegen({
        titel: titelText.trim(),
        beschreibung: String(form.get("beschreibung") ?? "").trim() || undefined,
        prioritaet: form.get("prioritaet") as AufgabePrioritaet,
        faelligAm: faelligAm || undefined,
        faelligUm: (faelligAm && faelligUm) || undefined,
        wiederholung: wiederholung || undefined,
        wiederholungIntervall: wiederholung && intervall > 1 ? intervall : undefined,
        standortId: standortId && !zuKlient && !ort ? standortId : undefined,
        raumId: art === "raum" ? id : undefined,
        zimmerId: art === "zimmer" ? id : undefined,
        klientId: zuKlient ? klientId || undefined : undefined,
        zustaendigIds: topfJetzt ? undefined : zustaendig.length > 0 ? zustaendig : undefined,
        schritte: schritte.map((t) => t.trim()).filter(Boolean),
      });
      meldeAufgabenGeaendert();
      onGespeichert();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Aufgabe konnte nicht angelegt werden.");
    } finally {
      setWirdGespeichert(false);
    }
  }

  const zuKlient = standortId === ZU_KLIENT;
  const mitOrt = Boolean(standortId) && !zuKlient;
  const topf = Boolean(standortId) && inDenTopf;
  const hausName = festerStandort?.name ?? standorte.find((s) => s.id === standortId)?.name ?? "";
  const ortName = (() => {
    const [art, id] = ort.split(":");
    if (art === "raum") return raeume.find((r) => r.id === id)?.name;
    if (art === "zimmer") return `Zimmer ${zimmer.find((z) => z.id === id)?.nummer ?? ""}`;
    return null;
  })();
  // Wer den Topf sieht, folgt der Standort-Sicht (0084): genau die Personen
  // zaehlen, damit der Satz unten stimmt und nicht nur schaetzt.
  const sehenAnzahl = mitOrt
    ? benutzerListe.filter((b) => b.aktiv && (b.sicht.alle || b.sicht.eintraege.some((e) => e.standortId === standortId))).length
    : 0;
  const titel = festerStandort
    ? `Neue Aufgabe in ${festerStandort.name}`
    : festerKlient
      ? `Neue Aufgabe zu ${festerKlient.name}`
      : "Neue Aufgabe";
  const aufgabeName = titelText.trim() ? `„${titelText.trim()}“` : "die Aufgabe";

  return (
    <Modal titel={titel} onClose={onSchliessen}>
      <form onSubmit={speichern} className="zv-aufgabe-formular">
        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler">
            <IFehler />
            {fehler}
          </div>
        )}
        <div className="zv-field">
          <label htmlFor="aufgabe-titel">Titel</label>
          <input id="aufgabe-titel" name="titel" required autoFocus value={titelText} onChange={(e) => setTitelText(e.target.value)} />
        </div>

        {!festerStandort && !festerKlient && (
          <div className="zv-field">
            <label htmlFor="aufgabe-einrichtung">Wo?</label>
            <select id="aufgabe-einrichtung" value={standortId} onChange={(e) => ortWaehlen(e.target.value)}>
              {standorte.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} · Einrichtung
                </option>
              ))}
              <option value={ZU_KLIENT}>Zu einer Klient:in (steht in der Akte)</option>
              <option value="">Persönlich (nur ich und wer zuständig ist)</option>
            </select>
          </div>
        )}
        {zuKlient && !festerKlient && (
          <div className="zv-field">
            <label htmlFor="aufgabe-klient">Klient:in</label>
            <select id="aufgabe-klient" value={klientId} onChange={(e) => setKlientId(e.target.value)} required>
              <option value="">Bitte wählen</option>
              {klienten.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.nachname}, {k.vorname}
                  {k.aktuellesZimmer ? ` · ${k.aktuellesZimmer.standortName}` : ""}
                </option>
              ))}
            </select>
          </div>
        )}
        {mitOrt && (
          <div className="zv-field">
            <label htmlFor="aufgabe-ort">Wo genau</label>
            <select id="aufgabe-ort" value={ort} onChange={(e) => setOrt(e.target.value)} disabled={!raumplan}>
              <option value="">Ganze Einrichtung</option>
              {raeume.length > 0 && (
                <optgroup label="Gemeinschaftsräume">
                  {raeume.map((r) => (
                    <option key={r.id} value={`raum:${r.id}`}>
                      {r.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {zimmer.length > 0 && (
                <optgroup label="Zimmer und Wohnungen">
                  {zimmer.map((z) => (
                    <option key={z.id} value={`zimmer:${z.id}`}>
                      Zimmer {z.nummer}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>
        )}

        <div className="zv-field">
          <span className="zv-feldtitel" id="aufgabe-wer-titel">
            Wer macht es?
          </span>
          <div className="zv-regel-wahl" role="radiogroup" aria-labelledby="aufgabe-wer-titel">
            <button type="button" role="radio" aria-checked={inDenTopf} className="zv-regel-wahlkarte" onClick={() => topfWaehlen(true)}>
              <ITopf aria-hidden="true" />
              <strong>In den Topf</strong>
              <span>
                {zuKlient ? "Alle, die die Akte sehen, sehen sie." : hausName ? `Alle in ${hausName} sehen sie.` : "Alle in der Einrichtung sehen sie."} Eine
                Person übernimmt.
              </span>
            </button>
            <button type="button" role="radio" aria-checked={!inDenTopf} className="zv-regel-wahlkarte" onClick={() => topfWaehlen(false)}>
              <IPerson aria-hidden="true" />
              <strong>Bestimmte Personen</strong>
              <span>Sie legen fest, wer zuständig ist.</span>
            </button>
          </div>
          {!inDenTopf && (
            <div className="zv-aufgabe-zustaendig">
              <ZustaendigeAuswahl
                benutzerListe={benutzerListe}
                aktuelleBenutzerId={aktuelleBenutzerId}
                gewaehlt={zustaendig}
                onAendern={setZustaendig}
                label={zustaendig.length === 0 ? (standortId ? "Personen wählen" : "Nur ich") : "Zuständig"}
              />
              {zustaendig.length > 1 && <span className="zv-sub-inline">Gemeinsame Aufgabe: Wer abhakt, erledigt sie für alle.</span>}
            </div>
          )}
        </div>

        <div className="zv-field">
          <span className="zv-feldtitel" id="aufgabe-wann-titel">
            Wann?
          </span>
          <div className="zv-aufgabe-wann" role="group" aria-labelledby="aufgabe-wann-titel">
            <Datumsfeld
              id="aufgabe-faelligkeit"
              name="faelligAm"
              schnellwahl="faelligkeit"
              value={faelligAm}
              onChange={setFaelligAm}
              required={Boolean(wiederholung)}
              aria-label={wiederholung ? "Erstes Mal am" : "Fällig am (optional)"}
            />
            <input
              id="aufgabe-uhrzeit"
              name="faelligUm"
              type="time"
              disabled={!faelligAm}
              aria-label="Uhrzeit (optional)"
              title={!faelligAm ? "Erst ein Datum wählen" : undefined}
            />
            <select
              id="aufgabe-wiederholung"
              aria-label="Wiederholen"
              value={wiederholung}
              onChange={(e) => setWiederholung(e.target.value as AufgabeWiederholung | "")}
            >
              <option value="">einmalig</option>
              {(Object.keys(AUFGABE_WIEDERHOLUNG_LABEL) as AufgabeWiederholung[]).map((w) => (
                <option key={w} value={w}>
                  {AUFGABE_WIEDERHOLUNG_LABEL[w].eins.replace(/^J/, "j")}
                </option>
              ))}
            </select>
            {wiederholung && (
              <div className="zv-aufgabe-intervall">
                <label htmlFor="aufgabe-intervall">alle</label>
                <input
                  id="aufgabe-intervall"
                  name="intervall"
                  type="number"
                  min={1}
                  max={99}
                  value={intervall}
                  onChange={(e) => setIntervall(Math.max(1, Number(e.target.value) || 1))}
                />
                <span>{AUFGABE_WIEDERHOLUNG_LABEL[wiederholung].einheit}</span>
              </div>
            )}
          </div>
          {wiederholung && (
            <span className="zv-sub-inline">
              {topf
                ? "Jede neue Runde landet wieder im Topf, nicht bei der Person von letztem Mal."
                : "Wenn die Aufgabe erledigt ist, steht die nächste sofort in der Liste, mit denselben Zuständigen."}
            </span>
          )}
        </div>

        <div className="zv-field">
          <label htmlFor="aufgabe-schritte">
            Schritte zum Abhaken <span className="zv-sub-inline">(optional)</span>
          </label>
          <SchritteEditor id="aufgabe-schritte" schritte={schritte} onAendern={setSchritte} />
        </div>

        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="aufgabe-beschreibung">Beschreibung (optional)</label>
            <textarea id="aufgabe-beschreibung" name="beschreibung" rows={2} />
          </div>
          <div className="zv-field">
            <label htmlFor="aufgabe-prioritaet">Priorität</label>
            <select id="aufgabe-prioritaet" name="prioritaet" defaultValue="normal">
              <option value="niedrig">Niedrig</option>
              <option value="normal">Normal</option>
              <option value="hoch">Hoch</option>
            </select>
          </div>
        </div>

        {topf && (
          <p className="zv-topf-klartext" aria-live="polite">
            Ab heute sehen{" "}
            <strong>
              {zuKlient
                ? "alle, die die Akte sehen,"
                : sehenAnzahl > 0
                  ? `${sehenAnzahl === 1 ? "eine Person" : `alle ${sehenAnzahl} Personen`} mit Sicht auf ${hausName}${ortName ? ` (${ortName})` : ""}`
                  : `alle in ${hausName}`}
            </strong>{" "}
            {aufgabeName} im Topf. Wer zuerst übernimmt, hat die Aufgabe.
            {wiederholung && (
              <>
                {" "}
                <strong>{rundeText(wiederholung, intervall, faelligAm)}</strong> liegt sie neu im Topf.
              </>
            )}
          </p>
        )}

        <div className="zv-aufgabe-formular-fuss">
          <button type="button" className="zv-btn zv-btn-sekundaer" onClick={onSchliessen}>
            Abbrechen
          </button>
          <button className="zv-btn" type="submit" disabled={wirdGespeichert}>
            {topf ? <ITopf /> : <ISpeichern />}
            {wirdGespeichert ? "Speichert…" : topf ? "In den Topf legen" : "Anlegen"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
