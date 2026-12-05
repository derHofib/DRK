import { useEffect, useState } from "react";
import type { MonatsumbuchungDto } from "@zimmerakte/shared";
import { api } from "../../api/client";
import { Modal } from "../Modal";
import { formatBetrag, formatDatum } from "../../format";
import { IFehler, IHauskonto, ISErledigt, ISpartopf, IUmbuchung } from "../icons";

function monatText(monat: string): string {
  const [j, m] = monat.split("-").map(Number);
  return new Date(Date.UTC(j, m - 1, 1)).toLocaleDateString("de-DE", { month: "long", year: "numeric", timeZone: "UTC" });
}

/**
 * Monatsumbuchungen (Teil 5): die Abzuege aus den Auszahlungsregeln --
 * Spargeld in den Spartopf, Stromgeld aufs Hauskonto -- einmal im Monat,
 * gesammelt bestaetigt. Kein Bargeld, keine Unterschrift. Doppelt buchen
 * geht nicht: der Server erkennt einen gebuchten Monat am festen
 * Schluessel je Person und Monat, auch bei zwei gleichzeitigen Klicks.
 */
export function Monatsumbuchungen({ onSchliessen, onGebucht }: { onSchliessen: () => void; onGebucht: () => void }) {
  const [liste, setListe] = useState<MonatsumbuchungDto[] | null>(null);
  const [auswahl, setAuswahl] = useState<Set<string>>(new Set());
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [ergebnis, setErgebnis] = useState<{ ok: number; fehler: string[] } | null>(null);
  const schluessel = (m: { klientId: string; monat: string }) => `${m.klientId}|${m.monat}`;

  function laden() {
    api
      .monatsumbuchungen()
      .then((l) => {
        setListe(l);
        setAuswahl(new Set(l.filter((m) => m.faellig).map(schluessel)));
      })
      .catch((e) => setFehler(e instanceof Error ? e.message : "Konnte nicht geladen werden."));
  }
  useEffect(laden, []);

  const gewaehlt = (liste ?? []).filter((m) => auswahl.has(schluessel(m)));
  const summe = gewaehlt.reduce((s, m) => s + m.summeCent, 0);

  async function buchen() {
    setLaeuft(true);
    setFehler(null);
    try {
      const r = await api.monatsumbuchungenBuchen(gewaehlt.map((m) => ({ klientId: m.klientId, monat: m.monat })));
      setErgebnis({
        ok: r.filter((x) => x.ok).length,
        fehler: r.filter((x) => !x.ok).map((x) => `${liste?.find((m) => m.klientId === x.klientId)?.klientName ?? ""} ${monatText(x.monat)}: ${x.fehler}`),
      });
      onGebucht();
      laden();
    } catch (e) {
      setFehler(e instanceof Error ? e.message : "Buchen fehlgeschlagen.");
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <Modal titel="Monatsumbuchungen" onClose={onSchliessen}>
      <div className="zv-kb-formular" data-pruefung="monatsumbuchungen">
        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler" role="alert">
            <IFehler />
            {fehler}
          </div>
        )}
        {ergebnis && (
          <div className={`zv-hinweis ${ergebnis.fehler.length ? "zv-hinweis-achtung" : "zv-hinweis-erfolg"}`} role="status">
            <ISErledigt />
            <span>
              {ergebnis.ok} {ergebnis.ok === 1 ? "Umbuchung" : "Umbuchungen"} gebucht.
              {ergebnis.fehler.map((f) => (
                <span key={f} className="zv-kb-block">
                  {f}
                </span>
              ))}
            </span>
          </div>
        )}
        <p className="zv-kb-hinweiszeile">
          Abzüge aus den Auszahlungsregeln. Spargeld geht in den Spartopf, Stromgeld und Ähnliches aufs Hauskonto des Hauses. Kein Bargeld, keine Unterschrift.
        </p>
        {liste && liste.length === 0 ? (
          <p className="zv-kb-hinweiszeile">Nichts fällig.</p>
        ) : (
          <ul className="zv-kb-umbuchung-liste">
            {(liste ?? []).map((m) => (
              <li key={schluessel(m)}>
                <label className="zv-checkbox-zeile">
                  <input
                    type="checkbox"
                    disabled={!m.faellig}
                    checked={auswahl.has(schluessel(m))}
                    onChange={(e) =>
                      setAuswahl((alt) => {
                        const neu = new Set(alt);
                        if (e.target.checked) neu.add(schluessel(m));
                        else neu.delete(schluessel(m));
                        return neu;
                      })
                    }
                  />
                  <span>
                    <strong>{m.klientName}</strong> · {monatText(m.monat)}
                    {m.standortName ? <span className="zv-kb-klein"> · {m.standortName}</span> : null}
                    <span className="zv-kb-umbuchung-teile">
                      {m.abzuege.map((a) => (
                        <span key={a.typId}>
                          {a.verwendung === "ansparen" ? <ISpartopf /> : <IHauskonto />}
                          {a.typBezeichnung} {formatBetrag(a.betragCent)}
                        </span>
                      ))}
                    </span>
                    {!m.faellig && m.grund && <span className="zv-kb-klein zv-kb-block">{m.grund}</span>}
                    {m.faellig && <span className="zv-kb-klein zv-kb-block">Buchungstag {formatDatum(m.datum)}</span>}
                  </span>
                  <span className="zv-mono">{formatBetrag(m.summeCent)}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
        <button type="button" className="zv-btn zv-btn-block" disabled={laeuft || gewaehlt.length === 0} onClick={buchen}>
          <IUmbuchung />
          {laeuft ? "Bucht …" : `${gewaehlt.length} ${gewaehlt.length === 1 ? "Umbuchung" : "Umbuchungen"} buchen · ${formatBetrag(summe)}`}
        </button>
      </div>
    </Modal>
  );
}
