import { useEffect, useState } from "react";
import type { KassenbuchNachArtDto } from "@zimmerakte/shared";
import { api } from "../../api/client";
import { IFehler, IHerunterladen } from "../icons";
import { formatBetrag, heuteBerlin } from "../../format";

type Zeitraum = "monat" | "jahr" | "gesamt";

function spanne(z: Zeitraum): { von?: string; bis?: string } {
  const heute = heuteBerlin();
  if (z === "monat") return { von: `${heute.slice(0, 7)}-01`, bis: heute };
  if (z === "jahr") return { von: `${heute.slice(0, 4)}-01-01`, bis: heute };
  return {};
}

/**
 * „Ausgezahlt nach Art“ (Konzept Teil 3, Wunsch 05.12.2026: gesplittete
 * Buchungen anteilig in den Finanzen). Jeder Teil einer Sammelbuchung zaehlt
 * bei seiner Art. Gerechnet beim Lesen auf dem Server, nie gespeichert
 * (CLAUDE.md Regel 4). „Seit Aufnahme“ nimmt den Vortrag aus dem Startwert
 * dazu, falls einer eingetragen ist.
 */
export function NachArtKarte({ klientId, aktualisierung }: { klientId: string; aktualisierung: number }) {
  const [zeitraum, setZeitraum] = useState<Zeitraum>("jahr");
  const [daten, setDaten] = useState<KassenbuchNachArtDto | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [pdfLaeuft, setPdfLaeuft] = useState(false);

  useEffect(() => {
    const { von, bis } = spanne(zeitraum);
    setFehler(null);
    api
      .kassenbuchNachArt(klientId, von, bis)
      .then(setDaten)
      .catch((err) => setFehler(err instanceof Error ? err.message : "Konnte nicht geladen werden."));
  }, [klientId, zeitraum, aktualisierung]);

  async function pdf() {
    const { von, bis } = spanne(zeitraum);
    setPdfLaeuft(true);
    try {
      await api.kassenbuchNachArtPdf(klientId, von, bis);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Das PDF konnte nicht erstellt werden.");
    } finally {
      setPdfLaeuft(false);
    }
  }

  const arten = (daten?.arten ?? [])
    .map((a) => ({ ...a, summe: a.ausgabenCent + a.vortragCent }))
    .filter((a) => a.summe > 0)
    .sort((a, b) => b.summe - a.summe);
  const groesste = Math.max(1, ...arten.map((a) => a.summe));

  return (
    <section className="zv-kb-nach-art" aria-label="Ausgezahlt nach Art">
      <div className="zv-kb-abschnitt-kopf">
        <h3 className="zv-kb-abschnitt">Ausgezahlt nach Art</h3>
        <div className="zv-kb-knoepfe">
          <div className="zv-segmented" role="radiogroup" aria-label="Zeitraum">
            {(
              [
                ["monat", "Monat"],
                ["jahr", "Jahr"],
                ["gesamt", "Seit Aufnahme"],
              ] as const
            ).map(([wert, text]) => (
              <button key={wert} type="button" role="radio" aria-checked={zeitraum === wert} className={zeitraum === wert ? "active" : ""} onClick={() => setZeitraum(wert)}>
                {text}
              </button>
            ))}
          </div>
          <button type="button" className="zv-btn zv-btn-sekundaer zv-btn-klein" onClick={pdf} disabled={pdfLaeuft}>
            <IHerunterladen />
            PDF
          </button>
        </div>
      </div>
      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler">
          <IFehler />
          {fehler}
        </div>
      )}
      {daten && arten.length === 0 ? (
        <p className="zv-kb-hinweiszeile">In diesem Zeitraum wurde nichts ausgezahlt.</p>
      ) : (
        <ul className="zv-kb-art-liste">
          {arten.map((a) => (
            <li key={a.typId} className="zv-kb-art-zeile">
              <span>
                {a.bezeichnung}
                {a.vortragCent > 0 && <span className="zv-kb-klein"> · davon {formatBetrag(a.vortragCent)} Vortrag</span>}
              </span>
              <span className="zv-mono">{formatBetrag(a.summe)}</span>
              {/* Breite ist ein Datenwert (Anteil), keine Gestaltung -- deshalb inline. */}
              <span className="zv-kb-art-balken" aria-hidden="true">
                <span style={{ width: `${Math.round((a.summe / groesste) * 100)}%` }} />
              </span>
            </li>
          ))}
        </ul>
      )}
      {daten && (
        <p className="zv-kb-hinweiszeile">
          Ausgezahlt {formatBetrag(daten.ausgabenCent)} · Einnahmen {formatBetrag(daten.einnahmenCent)}
          {daten.angespartCent > 0 ? ` · in den Spartopf ${formatBetrag(daten.angespartCent)}` : ""}
          {daten.hinweis ? ` · ${daten.hinweis}` : ""}
        </p>
      )}
    </section>
  );
}
