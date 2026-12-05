import { CSSProperties, FormEvent, useEffect, useState } from "react";
import type { HauskontoAbschlagDto, HauskontoArtDto, StandortDto } from "@zimmerakte/shared";
import { api } from "../api/client";
import { formatBetrag } from "../format";
import { Modal } from "../components/Modal";
import { Monatsfeld } from "../components/Datumsfeld";
import { centAusEingabe } from "../components/kassenbuch/kassenbuch-logik";
import { IAbbrechen, IAktivieren, IBearbeiten, IDeaktivieren, IFehler, IHauskonto, ILoeschen, INeu, ISpeichern } from "../components/icons";

/**
 * Hauskonten (Teil 5, Migration 0095): Verrechnungskonten je Haus unter der
 * Kostenstelle, z. B. "Strom". Gespeist aus Buchungsarten mit der Regel
 * "Einbehalten"; Ausgaben bucht das Haus per Überweisung. Bargeld bleibt in
 * der Hauskasse -- ein Hauskonto ist nie eine zweite Kasse.
 *
 * Der Abschlag je Haus (z. B. 280 € Strom im Monat) ist nur ein Vergleichswert
 * fuer die Haus-Übersicht ("reicht das einbehaltene Stromgeld?").
 */
export function Hauskonten() {
  const [konten, setKonten] = useState<HauskontoArtDto[]>([]);
  const [abschlaege, setAbschlaege] = useState<HauskontoAbschlagDto[]>([]);
  const [standorte, setStandorte] = useState<StandortDto[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [bearbeitet, setBearbeitet] = useState<HauskontoArtDto | "neu" | null>(null);
  const [abschlagFuer, setAbschlagFuer] = useState<HauskontoArtDto | null>(null);
  const [formFehler, setFormFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);
  const heute = new Date().toISOString().slice(0, 7);
  const [abMonat, setAbMonat] = useState(heute);

  function laden() {
    api.hauskonten().then(setKonten).catch((e) => setFehler(e.message));
    api.hauskontoAbschlaege().then(setAbschlaege).catch(() => setAbschlaege([]));
    api.standorteListe().then(setStandorte).catch(() => setStandorte([]));
  }
  useEffect(laden, []);

  async function speichern(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const daten = {
      bezeichnung: String(form.get("bezeichnung") ?? "").trim(),
      beschreibung: String(form.get("beschreibung") ?? "").trim() || null,
      mitAbschlag: form.get("mitAbschlag") === "on",
    };
    setFormFehler(null);
    setSpeichert(true);
    try {
      setKonten(bearbeitet === "neu" ? await api.hauskontoAnlegen(daten) : await api.hauskontoAendern((bearbeitet as HauskontoArtDto).id, daten));
      setBearbeitet(null);
    } catch (err) {
      setFormFehler(err instanceof Error ? err.message : "Speichern fehlgeschlagen.");
    } finally {
      setSpeichert(false);
    }
  }

  async function aktivSchalten(k: HauskontoArtDto) {
    try {
      setKonten(await api.hauskontoAendern(k.id, { aktiv: !k.aktiv }));
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Ändern fehlgeschlagen.");
    }
  }

  async function abschlagSpeichern(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!abschlagFuer) return;
    const form = new FormData(e.currentTarget);
    const betragCent = centAusEingabe(String(form.get("betrag") ?? ""));
    if (!Number.isFinite(betragCent) || betragCent <= 0) {
      setFormFehler("Bitte einen Betrag wie 280,00 eingeben.");
      return;
    }
    setFormFehler(null);
    setSpeichert(true);
    try {
      setAbschlaege(
        await api.hauskontoAbschlagSetzen({ standortId: String(form.get("standortId")), hauskontoArtId: abschlagFuer.id, betragCent, giltAb: `${abMonat}-01` })
      );
    } catch (err) {
      setFormFehler(err instanceof Error ? err.message : "Speichern fehlgeschlagen.");
    } finally {
      setSpeichert(false);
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
      <div className="zv-seiten-kopf zv-seiten-kopf-ohne-titel">
        <button
          className="zv-btn"
          onClick={() => {
            setFormFehler(null);
            setBearbeitet("neu");
          }}
        >
          <INeu />
          Neues Hauskonto
        </button>
      </div>
      <p className="zv-sub zv-kb-erklaerung">
        Konten je Haus für Geld, das der Träger einbehält (z. B. Stromgeld). Jedes Haus hat jedes Konto; die Übersicht steht im
        Kassenbuch unter „Häuser“. Bargeld bleibt in der Hauskasse.
      </p>
      <div className="zv-karten-liste" style={{ "--zv-liste-spalten": "1.6fr 2fr 1.6fr 1fr 1.6fr" } as CSSProperties}>
        <div className="zv-liste-kopf">
          <span>Hauskonto</span>
          <span>Gespeist aus</span>
          <span>Abschlag</span>
          <span>Status</span>
          <span></span>
        </div>
        {konten.map((k) => {
          const eigene = abschlaege.filter((a) => a.hauskontoArtId === k.id);
          return (
            <div key={k.id} className="zv-info-karte">
              <span className="zv-liste-zelle-titel">
                <IHauskonto className="zv-kb-icon-inline" />
                {k.bezeichnung}
                {k.beschreibung && <span className="zv-sub-inline">{k.beschreibung}</span>}
              </span>
              <span className="zv-liste-zelle" data-label="Gespeist aus">
                {k.arten.length ? k.arten.join(", ") : "noch keine Buchungsart"}
              </span>
              <span className="zv-liste-zelle" data-label="Abschlag">
                {k.mitAbschlag ? (
                  <button className="zv-link-btn" onClick={() => { setFormFehler(null); setAbschlagFuer(k); }}>
                    {eigene.length ? `${eigene.length} ${eigene.length === 1 ? "Haus" : "Häuser"}` : "festlegen"}
                  </button>
                ) : (
                  "–"
                )}
              </span>
              <span className="zv-liste-zelle" data-label="Status">
                <span className={`zv-pill ${k.aktiv ? "zv-pill-zugeordnet" : "zv-pill-neutral"}`}>{k.aktiv ? "Aktiv" : "Inaktiv"}</span>
              </span>
              <span className="zv-liste-zelle-aktionen">
                <button className="zv-link-btn" onClick={() => { setFormFehler(null); setBearbeitet(k); }}>
                  <IBearbeiten />
                  Bearbeiten
                </button>
                <button className="zv-link-btn" onClick={() => aktivSchalten(k)}>
                  {k.aktiv ? <IDeaktivieren /> : <IAktivieren />}
                  {k.aktiv ? "Deaktivieren" : "Aktivieren"}
                </button>
              </span>
            </div>
          );
        })}
      </div>

      {bearbeitet && (
        <Modal titel={bearbeitet === "neu" ? "Neues Hauskonto" : "Hauskonto bearbeiten"} onClose={() => setBearbeitet(null)}>
          <form onSubmit={speichern}>
            {formFehler && (
              <div className="zv-hinweis zv-hinweis-fehler">
                <IFehler />
                {formFehler}
              </div>
            )}
            <div className="zv-field">
              <label htmlFor="hk-name">Name</label>
              <input id="hk-name" name="bezeichnung" defaultValue={bearbeitet === "neu" ? "" : bearbeitet.bezeichnung} placeholder="z. B. Gemeinschaft" required autoFocus />
            </div>
            <div className="zv-field">
              <label htmlFor="hk-beschreibung">Beschreibung (optional)</label>
              <input id="hk-beschreibung" name="beschreibung" defaultValue={bearbeitet === "neu" ? "" : (bearbeitet.beschreibung ?? "")} />
            </div>
            <label className="zv-checkbox-zeile">
              <input type="checkbox" name="mitAbschlag" defaultChecked={bearbeitet === "neu" ? false : bearbeitet.mitAbschlag} />
              Mit monatlichem Abschlag je Haus (zum Vergleich in der Übersicht)
            </label>
            <div className="zv-vorschau-zeile zv-kb-formular-knoepfe">
              <button className="zv-btn" type="submit" disabled={speichert}>
                <ISpeichern />
                {speichert ? "Speichert…" : "Speichern"}
              </button>
              <button className="zv-btn zv-btn-still" type="button" onClick={() => setBearbeitet(null)}>
                <IAbbrechen />
                Abbrechen
              </button>
            </div>
          </form>
        </Modal>
      )}

      {abschlagFuer && (
        <Modal titel={`Abschlag ${abschlagFuer.bezeichnung} je Haus`} onClose={() => setAbschlagFuer(null)}>
          {formFehler && (
            <div className="zv-hinweis zv-hinweis-fehler">
              <IFehler />
              {formFehler}
            </div>
          )}
          <table className="zv-table zv-kb-abschlag-tabelle">
            <thead>
              <tr>
                <th>Haus</th>
                <th>Gilt ab</th>
                <th className="zv-num">Betrag im Monat</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {abschlaege
                .filter((a) => a.hauskontoArtId === abschlagFuer.id)
                .map((a) => (
                  <tr key={a.id}>
                    <td>{a.standortName}</td>
                    <td>{a.giltAb.slice(5, 7)}/{a.giltAb.slice(0, 4)}</td>
                    <td className="zv-num">{formatBetrag(a.betragCent)}</td>
                    <td>
                      <button
                        className="zv-link-btn"
                        aria-label={`Abschlag ${a.standortName} ab ${a.giltAb} entfernen`}
                        onClick={async () => setAbschlaege(await api.hauskontoAbschlagLoeschen(a.id))}
                      >
                        <ILoeschen />
                      </button>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
          <form onSubmit={abschlagSpeichern} className="zv-kb-abschlag-form">
            <div className="zv-field">
              <label htmlFor="ab-haus">Haus</label>
              <select id="ab-haus" name="standortId" required>
                {standorte.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="zv-field">
              <label id="ab-monat-label" htmlFor="ab-monat">Gilt ab</label>
              <Monatsfeld id="ab-monat" value={abMonat} onChange={setAbMonat} aria-labelledby="ab-monat-label" />
            </div>
            <div className="zv-field">
              <label htmlFor="ab-betrag">Betrag im Monat</label>
              <input id="ab-betrag" name="betrag" inputMode="decimal" placeholder="280,00" required />
            </div>
            <button className="zv-btn" type="submit" disabled={speichert}>
              <ISpeichern />
              Abschlag speichern
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}
