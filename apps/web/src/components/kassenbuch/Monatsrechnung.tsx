import { Monatsfeld } from "../Datumsfeld";
import { formatBetrag } from "../../format";
import type { Monatsrechnung as Rechnung } from "./kassenbuch-logik";

/**
 * Kopf des Kassenbuchs: Monatswahl und die klassische Kassenbuch-Rechnung
 * Anfangsbestand + Einnahmen − Ausgaben = Endbestand. Ersetzt den frueheren
 * Gesamtsaldo ("68 Buchungen, ohne stornierte"), aus dem sich weder ablesen
 * liess, was im Monat passiert ist, noch ob der Endbestand stimmt.
 *
 * `kompakt`: im Seitenpanel und auf schmalen Flaechen nur die vier Zahlen
 * ohne Erlaeuterungszeile. Das Umbrechen auf zwei mal zwei Felder macht eine
 * Container-Abfrage (29-kassenbuch.css), nicht die Fensterbreite.
 */
export function Monatsrechnung({
  monat,
  onMonat,
  rechnung,
  hinweisEnde,
  idPrefix,
  kompakt = false,
}: {
  monat: string;
  onMonat: (monat: string) => void;
  rechnung: Rechnung | null;
  /** Kleine Zeile unter dem Endbestand, z. B. "alle Klient:innen · alle Häuser". */
  hinweisEnde?: string;
  idPrefix: string;
  kompakt?: boolean;
}) {
  const [j, m] = monat.split("-");
  const letzter = new Date(Date.UTC(Number(j), Number(m), 0)).getUTCDate();
  const tagAnfang = `01.${m}.`;
  const tagEnde = `${String(letzter).padStart(2, "0")}.${m}.`;
  const anzahl = (n: number) => `${n} ${n === 1 ? "Buchung" : "Buchungen"}`;
  return (
    <section className={`zv-kb-rechnung${kompakt ? " zv-kb-rechnung-kompakt" : ""}`} aria-label="Monatsrechnung">
      <div className="zv-kb-rechnung-monat">
        <span id={`${idPrefix}-monat-label`} className="zv-sr-only">
          Monat
        </span>
        <Monatsfeld id={`${idPrefix}-monat`} aria-labelledby={`${idPrefix}-monat-label`} value={monat} onChange={onMonat} />
      </div>
      <dl className="zv-kb-rechnung-zahlen" aria-busy={rechnung === null}>
        <div>
          <dt>Anfangsbestand {tagAnfang}</dt>
          <dd className="zv-mono">{rechnung ? formatBetrag(rechnung.anfangCent) : "…"}</dd>
          {!kompakt && <dd className="zv-kb-rechnung-fuss">Übertrag aus dem Vormonat</dd>}
        </div>
        <div>
          <dt>
            <span aria-hidden="true">+ </span>Einnahmen
          </dt>
          <dd className="zv-mono zv-kb-einnahme">{rechnung ? formatBetrag(rechnung.einnahmenCent) : "…"}</dd>
          {!kompakt && <dd className="zv-kb-rechnung-fuss">{rechnung ? anzahl(rechnung.anzahlEinnahmen) : ""}</dd>}
        </div>
        <div>
          <dt>
            <span aria-hidden="true">− </span>Ausgaben
          </dt>
          <dd className="zv-mono">{rechnung ? formatBetrag(rechnung.ausgabenCent) : "…"}</dd>
          {!kompakt && <dd className="zv-kb-rechnung-fuss">{rechnung ? anzahl(rechnung.anzahlAusgaben) : ""}</dd>}
        </div>
        <div className="zv-kb-rechnung-ende">
          <dt>
            <span aria-hidden="true">= </span>Endbestand {tagEnde}
          </dt>
          <dd className="zv-mono">{rechnung ? formatBetrag(rechnung.endeCent) : "…"}</dd>
          {!kompakt && hinweisEnde && <dd className="zv-kb-rechnung-fuss">{hinweisEnde}</dd>}
        </div>
      </dl>
    </section>
  );
}
