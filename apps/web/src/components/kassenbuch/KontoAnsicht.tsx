import { ReactNode, useCallback, useEffect, useState } from "react";
import type { KassenbuchungDto } from "@zimmerakte/shared";
import { api } from "../../api/client";
import { Leerzustand } from "../Leerzustand";
import { IFehler, IHerunterladen, ILeerKassenbuch } from "../icons";
import { formatBetrag, heuteBerlin } from "../../format";
import { BuchungsListe, type BuchungsAktionen } from "./BuchungsListe";
import { useBuchungsAktionen } from "./BuchungDetail";
import { laufendeStaende } from "./kassenbuch-logik";
import { Monatsfeld } from "../Datumsfeld";

/**
 * Konto EINER Klient:in: Stand gross, alle Buchungen (neueste zuerst) mit
 * dem Stand nach jeder Buchung, Monatsabschluss als PDF. Der Monat steht
 * nur noch am Abschluss -- als Filter der Liste liess er Anfang des Monats
 * ein leeres Konto stehen (Wunsch 03.12.2026). Dieselbe Ansicht im
 * Kassenbuch (Seitenpanel unter „Personen“) und in der Akte (Finanzen →
 * Kassenbuch) -- vorher zeigte die Akte eine eigene Kartenliste ganz ohne
 * Stand, und „Wie viel hat Mia?“ liess sich nur im Ueberblick ablesen.
 *
 * Laedt bewusst ALLE Buchungen der Person: eine Person hat ueberschaubar
 * viele (eine HZL je Woche), und nur so stimmt der Stand je Zeile auch fuer
 * fruehere Monate, ohne eine zweite Abfrage.
 */
export function KontoAnsicht({
  klientId,
  titel,
  unterzeile,
  aktionen: kopfAktionen,
  aktualisierung = 0,
  onGeaendert,
  fremdeAktionen,
}: {
  klientId: string;
  /** Name als Ueberschrift; ohne Angabe (in der Akte steht er schon oben) keine. */
  titel?: string;
  unterzeile?: string;
  /** Knoepfe neben dem Stand, z. B. „Buchung“ oder „Zur Akte“. */
  aktionen?: ReactNode;
  /** Hochzaehlen, um von aussen neu zu laden (nach einer neuen Buchung). */
  aktualisierung?: number;
  onGeaendert?: () => void;
  /**
   * Im Seitenpanel des Kassenbuchs: Detail und Storno-Dialoge gehoeren der
   * Seite, nicht dem Panel. Ein Panel IM Panel laege im transformierten
   * Panel-Element und waere dort statt am Fensterrand verankert.
   */
  fremdeAktionen?: { aktionen: BuchungsAktionen; ausgewaehltId: string | null };
}) {
  const [buchungen, setBuchungen] = useState<KassenbuchungDto[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  // Vormonat: ein Monatsabschluss wird nach Monatsende gemacht.
  const [monat, setMonat] = useState(() => {
    const [j, m] = heuteBerlin().slice(0, 7).split("-").map(Number);
    return m === 1 ? `${j - 1}-12` : `${j}-${String(m - 1).padStart(2, "0")}`;
  });
  const [abschlussLaeuft, setAbschlussLaeuft] = useState(false);

  const laden = useCallback(() => {
    api
      .kassenbuchungenListe({ klientId })
      .then(setBuchungen)
      .catch((err) => setFehler(err.message));
  }, [klientId]);
  useEffect(laden, [laden, aktualisierung]);

  const geaendert = useCallback(() => {
    laden();
    onGeaendert?.();
  }, [laden, onGeaendert]);
  const eigene = useBuchungsAktionen(geaendert, setFehler);
  const { aktionen, ausgewaehltId } = fremdeAktionen ?? eigene;

  async function monatsabschluss() {
    setAbschlussLaeuft(true);
    setFehler(null);
    try {
      await api.kassenbuchMonatsabschlussHerunterladen(klientId, monat);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Der Monatsabschluss konnte nicht erstellt werden.");
    } finally {
      setAbschlussLaeuft(false);
    }
  }

  const alle = buchungen ?? [];
  const stand = alle.filter((b) => !b.storniert).reduce((s, b) => s + b.betragCent, 0);
  const staende = laufendeStaende(alle, 0);
  // Zukuenftige Monate gibt es noch nicht abzuschliessen; der laufende ist
  // erlaubt -- ein vorlaeufiger Abschluss wird fuer Amtsnachfragen gebraucht.
  const abschlussMoeglich = monat <= heuteBerlin().slice(0, 7);

  return (
    <div className="zv-kb-konto">
      <div className="zv-kb-konto-kopf">
        <div>
          {unterzeile && <p className="zv-kontextzeile">{unterzeile}</p>}
          {titel && <h2 className="zv-kb-detail-titel">{titel}</h2>}
          <p className="zv-kb-klein">Stand heute</p>
          <p className={`zv-kb-stand-gross zv-mono${stand < 0 ? " zv-kb-negativ" : ""}`} data-pruef="konto-stand">
            {buchungen ? formatBetrag(stand) : "…"}
          </p>
        </div>
        <div className="zv-kb-knoepfe">
          {kopfAktionen}
        </div>
      </div>
      <div className="zv-kb-abschluss">
        <span id={`konto-${klientId}-monat-label`} className="zv-kb-klein">
          Monatsabschluss
        </span>
        <Monatsfeld id={`konto-${klientId}-monat`} aria-labelledby={`konto-${klientId}-monat-label`} value={monat} onChange={setMonat} />
        <button
            type="button"
            className="zv-btn zv-btn-sekundaer zv-btn-klein"
            onClick={monatsabschluss}
            disabled={abschlussLaeuft || !abschlussMoeglich}
            title={abschlussMoeglich ? undefined : "Für einen künftigen Monat gibt es noch nichts abzuschließen."}
          >
            <IHerunterladen />
            {abschlussLaeuft ? "Wird erstellt …" : "PDF"}
          </button>
      </div>
      {stand < 0 && buchungen && (
        <div className="zv-hinweis zv-hinweis-achtung">
          <IFehler />
          Der Stand liegt unter null. Fehlt eine Einnahme, z. B. der Zahlungseingang vom Amt?
        </div>
      )}
      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler">
          <IFehler />
          {fehler}
        </div>
      )}
      {buchungen && alle.length === 0 ? (
        <Leerzustand icon={ILeerKassenbuch}>Noch keine Buchungen für diese Person.</Leerzustand>
      ) : (
        <BuchungsListe
          buchungen={alle}
          bezug="keiner"
          staende={staende}
          aktionen={aktionen}
          ausgewaehltId={ausgewaehltId}
          label="Buchungen dieses Kontos"
        />
      )}
      {!fremdeAktionen && eigene.dialoge}
    </div>
  );
}
