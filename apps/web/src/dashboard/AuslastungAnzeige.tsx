import { CSSProperties, useId } from "react";
import type { AuslastungDarstellung } from "@zimmerakte/shared";
import { auslastungBerechnen, bogenPfad, tachoFarbton } from "./tacho";

/**
 * Auslastung in der Akzentfarbe des Traegers (Wunsch Dennis, 19.12.2026:
 * der Ampel-Tacho "passt von den Farben nicht zum hecaso-Design").
 *
 * Bewusst EINE Farbe statt Gruen -> Rot: eine volle Einrichtung ist kein
 * Alarm, sondern das Ziel. Die Akzentfarbe kommt wie ueberall aus den Tokens
 * (--zv-accent), Helligkeit je Theme fest im CSS -- damit haelt der
 * Kontrast der Fuellung gegen Kachel und Spur bei jedem Traeger
 * (gemessen in design-pruefung.mjs, "Auslastung: …").
 *
 * "ampel" behaelt die Farbskala Gruen -> Rot des alten Tachos, aber in der
 * Form des Halbkreises (Wunsch Dennis, 19.12.2026: "mach das aehnlich wie
 * beim Halbkreis") -- dick, runde Enden, ohne Zeiger.
 */

/** Feiner sieht niemand; grober zeigt Treppen im Verlauf. */
const AMPEL_SEGMENTE = 48;
/**
 * Die Skala liegt FEST auf dem ganzen Bogen (links gruen, rechts rot);
 * sichtbar wird nur das Stueck bis zum Wert, per Maske. So hat dieselbe
 * Stelle immer dieselbe Farbe, und Rot erscheint erst, wenn das Haus voll
 * ist. SVG kann keinen Verlauf entlang eines Bogens, daher kurze Segmente
 * mit je eigenem Farbton (Helligkeit fest im CSS, CLAUDE.md Regel 7). Jedes
 * ragt etwas ins naechste, sonst zeichnet die Kantenglaettung Fugen.
 */
const AMPEL_PFADE = Array.from({ length: AMPEL_SEGMENTE }, (_, i) => {
  const breite = 180 / AMPEL_SEGMENTE;
  const von = -90 + i * breite;
  return { d: bogenPfad(60, 62, 48, von, Math.min(90, von + breite + 0.8)), hue: tachoFarbton((i + 0.5) / AMPEL_SEGMENTE) };
});

/** Ab so vielen Plaetzen werden Einzelpunkte zu klein zum Zaehlen; dann zeigt "plaetze" den Balken. */
export const PLAETZE_HOECHSTENS = 40;

export function AuslastungAnzeige({
  gesamt,
  frei,
  darstellung = "ring",
  vorschau = false,
}: {
  gesamt: number;
  frei: number;
  darstellung?: AuslastungDarstellung;
  /** Nur die Grafik, ohne Text -- fuer die Auswahl unter "Einstellen". */
  vorschau?: boolean;
}) {
  const maskeId = `zv-ampel-${useId().replace(/:/g, "")}`;
  const a = auslastungBerechnen(gesamt, frei);
  const art = darstellung === "plaetze" && a.gesamt > PLAETZE_HOECHSTENS ? "balken" : darstellung;
  const label = `Auslastung ${a.prozent} %, ${a.belegt} von ${a.gesamt} Plätzen belegt`;
  const text = vorschau ? null : (
    <div className="zv-auslastung-text">
      <p className="zv-auslastung-zeile">
        <span className="zv-mono">{a.belegt}</span> von <span className="zv-mono">{a.gesamt}</span> Plätzen belegt
      </p>
      <p className="zv-stat-sub">{a.gesamt === 0 ? "Keine Plätze erfasst" : frei <= 0 ? "Haus voll" : `${frei} frei`}</p>
    </div>
  );

  if (art === "balken" || art === "plaetze") {
    return (
      <div className={`zv-auslastung zv-auslastung-${art}${vorschau ? " zv-auslastung-vorschau" : ""}`}>
        {!vorschau && <p className="zv-auslastung-prozent zv-mono">{a.prozent} %</p>}
        {art === "balken" ? (
          <div className="zv-auslastung-spur" role="img" aria-label={label}>
            {a.anteil > 0 && <span className="zv-auslastung-fuellung" style={{ width: `${a.anteil * 100}%` }} />}
          </div>
        ) : (
          <ul className="zv-auslastung-punkte" role="img" aria-label={label}>
            {Array.from({ length: a.gesamt }, (_, i) => (
              <li key={i} className={i < a.belegt ? "zv-auslastung-belegt" : undefined} />
            ))}
          </ul>
        )}
        {text}
      </div>
    );
  }

  // Ring und Halbkreis: Spur + Fuellung mit runden Enden. Die Fuellung ist
  // derselbe Pfad wie die Spur, nur per stroke-dasharray gekuerzt -- so
  // sitzen beide exakt aufeinander.
  const halb = art === "halbkreis" || art === "ampel";
  const pfad = halb ? bogenPfad(60, 62, 48, -90, 90) : bogenPfad(60, 60, 48, 0, 359.999);
  return (
    <div className={`zv-auslastung zv-auslastung-${halb ? "halbkreis" : "ring"}${art === "ampel" ? " zv-auslastung-ampel" : ""}${vorschau ? " zv-auslastung-vorschau" : ""}`}>
      <svg className="zv-auslastung-svg" viewBox={halb ? "0 0 120 72" : "0 0 120 120"} role="img" aria-label={label}>
        <path className="zv-auslastung-bogen-spur" d={pfad} />
        {art === "ampel" && a.anteil > 0 && (
          <>
            <defs>
              {/* mask-type: alpha (CSS): nur die Deckkraft zaehlt. Runde Enden wie beim Halbkreis. */}
              <mask id={maskeId} className="zv-ampel-maske" maskUnits="userSpaceOnUse" x="0" y="0" width="120" height="72">
                <path className="zv-ampel-maskenbogen" d={pfad} pathLength={100} style={{ strokeDasharray: `${a.anteil * 100} 100` } as CSSProperties} />
              </mask>
            </defs>
            <g mask={`url(#${maskeId})`}>
              {AMPEL_PFADE.map((seg, i) => (
                <path key={i} className="zv-ampel-segment" d={seg.d} style={{ "--zv-tacho-h": seg.hue } as CSSProperties} />
              ))}
            </g>
          </>
        )}
        {/* Bei 0 % keine Fuellung: ein runder Linienkopf ohne Laenge waere ein Punkt, der nach "fast leer" aussieht. */}
        {a.anteil > 0 && art !== "ampel" && (
          <path
            className="zv-auslastung-bogen"
            d={pfad}
            pathLength={100}
            style={{ strokeDasharray: `${a.anteil * 100} 100` } as CSSProperties}
          />
        )}
        {!vorschau && (
          <text className="zv-auslastung-wert zv-mono" x={60} y={halb ? 58 : 60} textAnchor="middle" dominantBaseline={halb ? "auto" : "middle"}>
            {a.prozent} %
          </text>
        )}
      </svg>
      {text}
    </div>
  );
}
