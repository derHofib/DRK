import { FormEvent, useEffect, useRef, useState } from "react";
import type { KassenbuchBelegDto } from "@zimmerakte/shared";
import { api } from "../../api/client";
import { formatDatum } from "../../format";
import { IAnhang, IBelegFoto, IFehler, IHochladen, IRechnung } from "../icons";

/**
 * Belege an einer Buchung (Teil 5, Migration 0095): Kassenbon, Rechnung,
 * Quittung von außen -- als Foto (am Handy direkt die Kamera) oder PDF.
 * Fotos verkleinert der Server und entfernt Standort und Kameradaten.
 *
 * Löschen gibt es nicht (GoBD): ein falscher Beleg wird mit Grund als
 * "ersetzt" markiert und bleibt nachvollziehbar sichtbar.
 */
export function BelegeBereich({ kassenbuchungId, belegNoetig, darfHochladen = true }: { kassenbuchungId: string; belegNoetig: boolean; darfHochladen?: boolean }) {
  const [belege, setBelege] = useState<KassenbuchBelegDto[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laedtHoch, setLaedtHoch] = useState(false);
  const [ersetzen, setErsetzen] = useState<string | null>(null);
  const [vorschau, setVorschau] = useState<Record<string, string>>({});
  const kamera = useRef<HTMLInputElement>(null);
  const datei = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api
      .belege(kassenbuchungId)
      .then(setBelege)
      .catch((e) => setFehler(e instanceof Error ? e.message : "Belege konnten nicht geladen werden."));
  }, [kassenbuchungId]);

  // Vorschaubilder ueber blob-URLs: die Belege brauchen den Token, ein <img src> haette ihn nicht.
  useEffect(() => {
    let aktiv = true;
    const neu: string[] = [];
    for (const b of belege ?? []) {
      if (b.mimeType === "application/pdf" || vorschau[b.id]) continue;
      api
        .belegUrl(b.id)
        .then((url) => {
          neu.push(url);
          if (aktiv) setVorschau((alt) => ({ ...alt, [b.id]: url }));
        })
        .catch(() => undefined);
    }
    return () => {
      aktiv = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [belege]);

  async function hochladen(f: File | undefined) {
    if (!f) return;
    setFehler(null);
    setLaedtHoch(true);
    try {
      setBelege(await api.belegHochladen(kassenbuchungId, f));
    } catch (e) {
      setFehler(e instanceof Error ? e.message : "Hochladen fehlgeschlagen.");
    } finally {
      setLaedtHoch(false);
      if (kamera.current) kamera.current.value = "";
      if (datei.current) datei.current.value = "";
    }
  }

  async function oeffnen(b: KassenbuchBelegDto) {
    const url = vorschau[b.id] ?? (await api.belegUrl(b.id));
    window.open(url, "_blank", "noopener");
  }

  async function ersetztSpeichern(e: FormEvent<HTMLFormElement>, id: string) {
    e.preventDefault();
    const grund = String(new FormData(e.currentTarget).get("grund") ?? "").trim();
    setFehler(null);
    try {
      setBelege(await api.belegErsetzt(id, grund));
      setErsetzen(null);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Speichern fehlgeschlagen.");
    }
  }

  const gueltige = (belege ?? []).filter((b) => !b.ersetztAm);
  return (
    <section className="zv-kb-belege" aria-label="Belege" data-pruefung="belege">
      <div className="zv-kb-abschnitt-kopf">
        <span className="zv-kb-plan-titel">
          <IAnhang className="zv-kb-icon-inline" />
          Belege{belege ? ` (${gueltige.length})` : ""}
        </span>
        {belegNoetig && gueltige.length === 0 && <span className="zv-pill zv-pill-achtung">Beleg fehlt</span>}
      </div>
      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler" role="alert">
          <IFehler />
          {fehler}
        </div>
      )}
      {belege && belege.length > 0 && (
        <ul className="zv-kb-beleg-liste">
          {belege.map((b) => (
            <li key={b.id} className={b.ersetztAm ? "zv-kb-beleg zv-kb-beleg-ersetzt" : "zv-kb-beleg"}>
              <button type="button" className="zv-kb-beleg-bild" onClick={() => void oeffnen(b)} aria-label={`${b.dateiname} öffnen`}>
                {b.mimeType === "application/pdf" || !vorschau[b.id] ? <IRechnung /> : <img src={vorschau[b.id]} alt="" />}
              </button>
              <span className="zv-kb-beleg-text">
                <strong>{b.dateiname}</strong>
                <span className="zv-kb-klein">
                  {Math.max(1, Math.round(b.groesse / 1024))} kB · {formatDatum(b.hochgeladenAm.slice(0, 10))}
                  {b.hochgeladenVonName ? ` · ${b.hochgeladenVonName}` : ""}
                </span>
                {b.ersetztAm && (
                  <span className="zv-kb-klein">
                    Ersetzt am {formatDatum(b.ersetztAm.slice(0, 10))}
                    {b.ersetztVonName ? ` von ${b.ersetztVonName}` : ""}: {b.ersetztGrund}
                  </span>
                )}
                {!b.ersetztAm && darfHochladen && ersetzen !== b.id && (
                  <button type="button" className="zv-link-btn" onClick={() => setErsetzen(b.id)}>
                    Als ersetzt markieren
                  </button>
                )}
                {ersetzen === b.id && (
                  <form className="zv-kb-beleg-ersetzen" onSubmit={(e) => void ersetztSpeichern(e, b.id)}>
                    <label htmlFor={`ersetzt-${b.id}`}>Grund</label>
                    <input id={`ersetzt-${b.id}`} name="grund" minLength={3} maxLength={300} required placeholder="z. B. falscher Bon fotografiert" autoFocus />
                    <button type="submit" className="zv-btn zv-btn-klein">
                      Speichern
                    </button>
                    <button type="button" className="zv-link-btn" onClick={() => setErsetzen(null)}>
                      Abbrechen
                    </button>
                  </form>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {darfHochladen && (
        <div className="zv-aktionen-reihe">
          <input ref={kamera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void hochladen(e.target.files?.[0])} />
          <input ref={datei} type="file" accept="image/jpeg,image/png,application/pdf" hidden onChange={(e) => void hochladen(e.target.files?.[0])} />
          <button type="button" className="zv-btn zv-btn-sekundaer zv-btn-klein" disabled={laedtHoch} onClick={() => kamera.current?.click()}>
            <IBelegFoto />
            Beleg fotografieren
          </button>
          <button type="button" className="zv-btn zv-btn-sekundaer zv-btn-klein" disabled={laedtHoch} onClick={() => datei.current?.click()}>
            <IHochladen />
            {laedtHoch ? "Lädt hoch …" : "Datei wählen (Foto, PDF)"}
          </button>
        </div>
      )}
    </section>
  );
}
