import { useState } from "react";
import type { KassenbuchungTypDto, WochenuebersichtEintragDto } from "@zimmerakte/shared";
import { api } from "../../api/client";
import { Modal } from "../Modal";
import { IBestaetigen, IFehler, ISErledigt, IUeberweisung } from "../icons";
import { formatBetrag, heuteBerlin } from "../../format";
import { hzlVorschlagCent } from "./kassenbuch-logik";

type Ergebnis = { ok: true } | { ok: false; meldung: string };

/**
 * „n Überweisungen buchen“ in der HZL-Woche: alle offenen Personen mit
 * Vorgabe Ueberweisung in einem Schritt, jede als eigene Buchung (bei einem
 * Plan mit mehreren Teilen als Sammelbuchung). Ohne Unterschrift -- bei
 * einer Ueberweisung gibt es keine Uebergabe am Tisch.
 *
 * Die Ueberweisungen selbst fuehrt die Person im Online-Banking aus; die
 * Liste mit IBAN-Endung und Betrag ist die Vorlage dafuer. Eine SEPA-Datei
 * ist ausdruecklich eine spaetere Stufe (offene Frage im Konzept).
 *
 * Einzeln nacheinander statt einer Sammelanfrage: scheitert eine (z. B.
 * inzwischen von jemand anderem gebucht), sollen die uebrigen trotzdem
 * gebucht werden, und die Liste zeigt genau, welche fehlt.
 */
export function HzlUeberweisungen({
  jahr,
  woche,
  eintraege: eintraegeBeimOeffnen,
  typen,
  onSchliessen,
  onGebucht,
}: {
  jahr: number;
  woche: number;
  eintraege: WochenuebersichtEintragDto[];
  typen: KassenbuchungTypDto[];
  onSchliessen: () => void;
  onGebucht: () => void;
}) {
  // Stand beim Oeffnen festhalten: nach dem Buchen laedt die Seite die Woche
  // neu, die Gebuchten fielen sonst aus der Liste, statt als „gebucht“ dazustehen.
  const [eintraege] = useState(eintraegeBeimOeffnen);
  const hzlTyp = typen.find((t) => t.istHzl && t.aktiv);
  const [ergebnisse, setErgebnisse] = useState<Record<string, Ergebnis>>({});
  const [laeuft, setLaeuft] = useState(false);
  // Je Person ein Schluessel fuer die Lebensdauer des Dialogs: ein zweiter
  // Klick nach einem Netzfehler bucht nicht doppelt (Idempotenz, Migration
  // 0062). Ueber Dialoge hinweg schuetzt die HZL-Wochensperre.
  const [schluessel] = useState(() => new Map(eintraege.map((e) => [e.klientId, crypto.randomUUID()])));
  const buchbar = eintraege.filter((e) => hzlVorschlagCent(e) !== null && hzlVorschlagCent(e)! > 0);
  const ohneBetrag = eintraege.filter((e) => !buchbar.includes(e));
  const summe = buchbar.reduce((s, e) => s + hzlVorschlagCent(e)!, 0);
  const fertig = buchbar.length > 0 && buchbar.every((e) => ergebnisse[e.klientId]?.ok);

  async function buchen() {
    if (!hzlTyp) return;
    setLaeuft(true);
    for (const e of buchbar) {
      if (ergebnisse[e.klientId]?.ok) continue;
      const cent = hzlVorschlagCent(e)!;
      try {
        await api.kassenbuchungAnlegen(
          {
            klientId: e.klientId,
            datum: heuteBerlin(),
            betragCent: -cent,
            verwendungszweck: `HZL KW ${woche}`,
            typId: e.plan.length >= 2 ? undefined : (e.plan[0]?.typId ?? hzlTyp.id),
            teile:
              e.plan.length >= 2
                ? e.plan.map((t) => ({ typId: t.typId, betragCent: -t.betragCent, verwendungszweck: t.istHzl ? `HZL KW ${woche}` : (t.zweck ?? undefined) }))
                : undefined,
            zahlungsweg: "ueberweisung",
            isoJahr: jahr,
            isoWoche: woche,
          },
          schluessel.get(e.klientId)
        );
        setErgebnisse((alt) => ({ ...alt, [e.klientId]: { ok: true } }));
      } catch (err) {
        setErgebnisse((alt) => ({ ...alt, [e.klientId]: { ok: false, meldung: err instanceof Error ? err.message : "Fehler" } }));
      }
    }
    setLaeuft(false);
    onGebucht();
  }

  return (
    <Modal titel={`Überweisungen KW ${woche} buchen`} onClose={onSchliessen}>
      <div className="zv-kb-formular">
        <p className="zv-kb-hinweiszeile">
          Gebucht wird, was im Auszahlungsplan der Akte steht (sonst die letzte HZL). Die Überweisung selbst führen Sie im Online-Banking aus.
        </p>
        {!hzlTyp && (
          <div className="zv-hinweis zv-hinweis-fehler">
            <IFehler />
            Es ist kein aktiver HZL-Buchungstyp angelegt.
          </div>
        )}
        <ul className="zv-kb-art-liste" aria-label="Überweisungen">
          {buchbar.map((e) => {
            const erg = ergebnisse[e.klientId];
            return (
              <li key={e.klientId} className="zv-kb-art-zeile">
                <span>
                  <strong>{e.klientName}</strong>
                  <span className="zv-kb-klein">
                    {" "}
                    · {e.kontoinhaber ? `${e.kontoinhaber}, ` : ""}
                    {e.ibanKurz ?? "keine IBAN in der Akte"}
                    {e.plan.length >= 2 ? ` · ${e.plan.length} Teile` : ""}
                  </span>
                  {erg?.ok && (
                    <span className="zv-pill zv-pill-ok">
                      <ISErledigt />
                      gebucht
                    </span>
                  )}
                  {erg && !erg.ok && <span className="zv-fehlertext"> {erg.meldung}</span>}
                </span>
                <span className="zv-mono">{formatBetrag(hzlVorschlagCent(e)!)}</span>
              </li>
            );
          })}
          <li className="zv-kb-art-zeile zv-kb-teile-summe">
            <span>Summe</span>
            <span className="zv-mono">{formatBetrag(summe)}</span>
          </li>
        </ul>
        {ohneBetrag.length > 0 && (
          <p className="zv-kb-hinweiszeile">
            Ohne Betrag (kein Plan, noch keine HZL): {ohneBetrag.map((e) => e.klientName).join(", ")}. Bitte einzeln über „Manuell buchen“.
          </p>
        )}
        {fertig ? (
          <button type="button" className="zv-btn zv-btn-block" onClick={onSchliessen}>
            <IBestaetigen />
            Fertig
          </button>
        ) : (
          <button type="button" className="zv-btn zv-btn-block" disabled={laeuft || !hzlTyp || buchbar.length === 0} onClick={() => void buchen()}>
            <IUeberweisung />
            {laeuft ? "Bucht …" : `${buchbar.length} ${buchbar.length === 1 ? "Überweisung" : "Überweisungen"} buchen · ${formatBetrag(summe)}`}
          </button>
        )}
      </div>
    </Modal>
  );
}
