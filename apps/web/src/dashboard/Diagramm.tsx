import { CSSProperties, KeyboardEvent, PointerEvent, ReactNode, RefObject, useEffect, useRef, useState } from "react";
import { DIAGRAMM_ART_LABEL, type DiagrammArt, type DiagrammDatenDto, type DiagrammEinheit, type DiagrammReihe, type DiagrammSchritt } from "@zimmerakte/shared";
import { formatBetrag } from "../format";
import { AuslastungAnzeige } from "./AuslastungAnzeige";

/**
 * Diagramm-Widget der Startseite (Konzept Dashboard, Stufe 2).
 *
 * Eigene, kleine SVG-Zeichnung statt einer Diagramm-Bibliothek: die Arten
 * sind fest (Katalog), eine Bibliothek braechte hundert Kilobyte fuer neun
 * Formen, eigene Farben und eigene Barrierefreiheit -- und ihre Farben
 * muessten wir ohnehin ueberschreiben.
 *
 * Regeln aus der Diagramm-Pruefung, die hier gelten:
 *  - Farbe folgt der Reihe (Index im Ergebnis), nie dem Rang; ab der
 *    fuenften Reihe liefert der Server "Übrige" (grau).
 *  - Eine Achse. Text (Werte, Achsen, Legende) steht in Textfarben, nie in
 *    der Reihenfarbe -- die Marke daneben traegt die Zuordnung.
 *  - Ab zwei Reihen gibt es immer eine Legende; Werte stehen nur am Ende
 *    (Beschriftung), nie an jedem Punkt.
 *  - Jeder Wert ist ohne Maus erreichbar: Pfeiltasten im Diagramm, und die
 *    Art "Tabelle" zeigt dieselben Zahlen als Tabelle.
 *
 * Masse in echten Pixeln (ResizeObserver) statt viewBox-Skalierung: sonst
 * werden Linien und Schrift in breiten Kacheln dick und in schmalen winzig.
 */

const ZAHL = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 });
const KOMPAKT = new Intl.NumberFormat("de-DE", { notation: "compact", maximumFractionDigits: 1 });
const MONAT_KURZ = new Intl.DateTimeFormat("de-DE", { month: "short", timeZone: "UTC" });
const MONAT_LANG = new Intl.DateTimeFormat("de-DE", { month: "long", year: "numeric", timeZone: "UTC" });
const TAG_LANG = new Intl.DateTimeFormat("de-DE", { weekday: "short", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export function wertText(v: number, einheit: DiagrammEinheit): string {
  if (einheit === "cent") return formatBetrag(v);
  if (einheit === "prozent") return `${ZAHL.format(v)} %`;
  return ZAHL.format(v);
}

function achsenText(v: number, einheit: DiagrammEinheit): string {
  if (einheit === "cent") return `${KOMPAKT.format(v / 100)} €`;
  if (einheit === "prozent") return `${ZAHL.format(v)} %`;
  return KOMPAKT.format(v);
}

const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);

function kalenderwoche(iso: string): number {
  const d = utc(iso);
  d.setUTCDate(d.getUTCDate() + 3 - ((d.getUTCDay() + 6) % 7));
  const jan4 = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((d.getTime() - jan4.getTime()) / 86400000 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
}

function kategorieKurz(k: string, schritt: DiagrammSchritt | null, i: number): string {
  if (!schritt) return k;
  const d = utc(k);
  if (schritt === "tag") return `${d.getUTCDate()}.${d.getUTCMonth() + 1}.`;
  if (schritt === "woche") return `KW ${kalenderwoche(k)}`;
  // Beim Januar (und am Anfang) das Jahr dazu, sonst liest man 12 Monate falsch herum.
  const monat = MONAT_KURZ.format(d).replace(".", "");
  return i === 0 || d.getUTCMonth() === 0 ? `${monat} ${String(d.getUTCFullYear()).slice(2)}` : monat;
}

/** Fuer Tabellenzeilen: eindeutig, aber kurz genug fuer eine schmale Kachel. */
function kategorieTabelle(k: string, schritt: DiagrammSchritt | null): string {
  if (!schritt) return k;
  const d = utc(k);
  if (schritt === "tag") return `${d.getUTCDate()}.${d.getUTCMonth() + 1}.${d.getUTCFullYear()}`;
  if (schritt === "woche") return `KW ${kalenderwoche(k)} (ab ${d.getUTCDate()}.${d.getUTCMonth() + 1}.)`;
  return MONAT_LANG.format(d);
}

export function kategorieLang(k: string, schritt: DiagrammSchritt | null): string {
  if (!schritt) return k;
  if (schritt === "tag") return TAG_LANG.format(utc(k));
  if (schritt === "woche") return `KW ${kalenderwoche(k)}, ab ${TAG_LANG.format(utc(k))}`;
  return MONAT_LANG.format(utc(k));
}

/** Farbe einer Reihe: fest nach Position, "Übrige" grau, der freie Rest als Spur. */
export function reihenFarbe(r: Pick<DiagrammReihe, "uebrige" | "leer" | "name"> | undefined, i: number): string {
  if (r?.leer) return "var(--zv-reihe-spur)";
  if (r?.uebrige || r?.name === "Übrige") return "var(--zv-reihe-uebrige)";
  return `var(--zv-reihe-${(i % 4) + 1})`;
}

/** Eine Zahl je Diagramm -- fuer die kleine Kachel und die Art "Zahl". */
export function zusammenfassung(d: DiagrammDatenDto): { wert: string; folge: string } {
  const summe = (r: DiagrammReihe) => r.werte.reduce((a, b) => a + b, 0);
  if (d.form === "verlauf") {
    const [erste, ...weitere] = d.reihen;
    if (!erste || erste.werte.length === 0) return { wert: "–", folge: "keine Daten" };
    const n = erste.werte.length - 1;
    const wert = wertText(erste.werte[n], d.einheit);
    if (weitere.length > 0) {
      return { wert, folge: `${erste.name}; ${weitere.map((r) => `${r.name} ${wertText(r.werte[n], d.einheit)}`).join(", ")}` };
    }
    if (d.vorjahr) return { wert, folge: `Vorjahr: ${wertText(d.vorjahr[n], d.einheit)}` };
    return { wert, folge: `${kategorieLang(d.kategorien[0], d.schritt)}: ${wertText(erste.werte[0], d.einheit)}` };
  }
  if (d.kennzahl === "auslastung" && d.gesamt) {
    const plaetze = d.gesamt.reduce((a, b) => a + b, 0);
    const belegt = d.reihen[0] ? summe(d.reihen[0]) : 0;
    const prozent = plaetze > 0 ? Math.round((belegt / plaetze) * 1000) / 10 : 0;
    return { wert: `${ZAHL.format(prozent)} %`, folge: `${belegt} von ${plaetze} Plätzen belegt` };
  }
  const gesamt = d.reihen.reduce((a, r) => a + summe(r), 0);
  if (d.reihen.length > 1) {
    return { wert: wertText(gesamt, d.einheit), folge: `davon ${wertText(summe(d.reihen[0]), d.einheit)} ${d.reihen[0].name.toLocaleLowerCase("de")}` };
  }
  const groesster = d.kategorien[0];
  return { wert: wertText(gesamt, d.einheit), folge: groesster ? `${groesster}: ${wertText(d.reihen[0]?.werte[0] ?? 0, d.einheit)}` : "" };
}

// ---------------------------------------------------------------------------

function useMasse<T extends HTMLElement>(): [RefObject<T>, { w: number; h: number }] {
  const ref = useRef<T>(null);
  const [m, setM] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const beob = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect;
      setM((alt) => (Math.abs(alt.w - width) < 1 && Math.abs(alt.h - height) < 1 ? alt : { w: Math.floor(width), h: Math.floor(height) }));
    });
    beob.observe(el);
    return () => beob.disconnect();
  }, []);
  return [ref, m];
}

/** Runde Achsenschritte (1, 2, 2,5, 5 mal 10^n), damit die Hilfslinien glatte Zahlen tragen. */
function achse(min: number, max: number, einheit: DiagrammEinheit): number[] {
  if (einheit === "prozent" && max <= 100) max = Math.max(max, 1);
  if (max === min) max = min + (einheit === "cent" ? 10000 : 1);
  const roh = (max - min) / 3;
  const p = 10 ** Math.floor(Math.log10(roh));
  const schritt = [1, 2, 2.5, 5, 10].map((f) => f * p).find((s) => s >= roh) ?? 10 * p;
  const ganz = einheit === "anzahl" ? Math.max(1, Math.ceil(schritt)) : schritt;
  const ticks: number[] = [];
  for (let v = Math.floor(min / ganz) * ganz; v < max + ganz; v += ganz) {
    ticks.push(Math.round(v * 1000) / 1000);
    if (v >= max) break;
  }
  return ticks;
}

interface DiagrammProps {
  d: DiagrammDatenDto;
  art: DiagrammArt;
  beschriftung: boolean;
  titel: string;
}

/** Was fuer Bildschirmleser ueber dem Diagramm steht: Art, Spanne, letzter Wert. */
function beschreibung(d: DiagrammDatenDto, art: DiagrammArt, titel: string): string {
  const z = zusammenfassung(d);
  const spanne = d.schritt && d.kategorien.length > 0 ? `, ${kategorieLang(d.kategorien[0], d.schritt)} bis heute` : "";
  return `${titel}: ${DIAGRAMM_ART_LABEL[art]}${spanne}. Aktuell ${z.wert}, ${z.folge}. Pfeiltasten zeigen die einzelnen Werte.`;
}

export function Diagramm({ d, art, beschriftung, titel }: DiagrammProps) {
  if (d.reihen.length === 0 || d.kategorien.length === 0) {
    return <p className="zv-rand-leer">Für diese Auswahl gibt es noch keine Daten.</p>;
  }
  const mitLegende = d.reihen.length > 1 || (d.vorjahr !== null && art !== "tabelle") || (art === "ring" && d.reihen.length === 1);
  let inhalt: ReactNode;
  switch (art) {
    case "zahl":
      inhalt = <ZahlMitVerlauf d={d} />;
      break;
    case "tabelle":
      return <DiagrammTabelle d={d} />;
    case "tacho": {
      const plaetze = (d.gesamt ?? []).reduce((a, b) => a + b, 0);
      const frei = d.reihen.find((r) => r.leer)?.werte.reduce((a, b) => a + b, 0) ?? 0;
      // Dieselbe Optik wie die Kachel "Auslastung": Halbkreis in der Akzentfarbe.
      return <AuslastungAnzeige gesamt={plaetze} frei={frei} darstellung="halbkreis" />;
    }
    case "ring":
      return <Ring d={d} titel={titel} />;
    case "balken":
    case "anteile":
      inhalt = <Balken d={d} anteile={art === "anteile"} />;
      break;
    default:
      inhalt = <Verlauf d={d} art={art} beschriftung={beschriftung} titel={titel} />;
  }
  return (
    <div className="zv-diagramm">
      {mitLegende && art !== "zahl" && <Legende d={d} />}
      {inhalt}
    </div>
  );
}

function Legende({ d }: { d: DiagrammDatenDto }) {
  return (
    <ul className="zv-diagramm-legende" aria-hidden="true">
      {d.reihen.map((r, i) => (
        <li key={r.name}>
          <span className="zv-diagramm-marke" style={{ "--zv-reihe": reihenFarbe(r, i) } as CSSProperties} />
          {r.name}
        </li>
      ))}
      {d.vorjahr && (
        <li>
          <span className="zv-diagramm-marke zv-diagramm-marke-vorjahr" />
          Vorjahr
        </li>
      )}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Verlauf: Linie, Flaeche, Saeulen
// ---------------------------------------------------------------------------

const RAND = { oben: 8, unten: 22, rechts: 8 };

function Verlauf({ d, art, beschriftung, titel }: { d: DiagrammDatenDto; art: DiagrammArt; beschriftung: boolean; titel: string }) {
  const [ref, { w, h }] = useMasse<HTMLDivElement>();
  const [aktiv, setAktiv] = useState<number | null>(null);
  const n = d.kategorien.length;
  const alle = [...d.reihen.flatMap((r) => r.werte), ...(d.vorjahr ?? [])];
  const ticks = achse(Math.min(0, ...alle), Math.max(0, ...alle), d.einheit);
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  const links = 8 + Math.max(...ticks.map((t) => achsenText(t, d.einheit).length)) * 6.5;
  const rechts = RAND.rechts + (beschriftung && art !== "saeulen" ? 44 : 0);
  const breite = Math.max(1, w - links - rechts);
  const hoehe = Math.max(1, h - RAND.oben - RAND.unten);
  const y = (v: number) => RAND.oben + hoehe - ((v - lo) / (hi - lo || 1)) * hoehe;
  const saeulen = art === "saeulen";
  const band = breite / n;
  const x = (i: number) => (saeulen || n === 1 ? links + band * (i + 0.5) : links + (i / (n - 1)) * breite);
  // Hoechstens jede ~56 px eine Beschriftung; die letzte (heute) immer.
  const jede = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(breite / 56))));
  const zeigeLabel = (i: number) => i === n - 1 || (i % jede === 0 && n - 1 - i >= jede * 0.6);

  const index = (e: PointerEvent<SVGRectElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - box.left;
    const i = saeulen || n === 1 ? Math.floor(px / band) : Math.round((px / breite) * (n - 1));
    setAktiv(Math.max(0, Math.min(n - 1, i)));
  };
  const taste = (e: KeyboardEvent) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      setAktiv((a) => Math.max(0, Math.min(n - 1, (a ?? (e.key === "ArrowLeft" ? n : -1)) + (e.key === "ArrowRight" ? 1 : -1))));
    } else if (e.key === "Escape") setAktiv(null);
  };

  const pfad = (werte: number[]) => werte.map((v, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const reihenAnzahl = d.reihen.length;
  // Saeulen einer Gruppe stehen nebeneinander, 2 px Flaeche dazwischen.
  const gruppe = Math.min(band * 0.72, reihenAnzahl * 28);
  const saeuleB = Math.max(1, (gruppe - 2 * (reihenAnzahl - 1)) / reihenAnzahl);

  return (
    <div
      ref={ref}
      className="zv-diagramm-flaeche"
      tabIndex={0}
      role="img"
      aria-label={beschreibung(d, art, titel)}
      onKeyDown={taste}
      onBlur={() => setAktiv(null)}
    >
      {w > 0 && h > 0 && (
        <svg width={w} height={h} className="zv-diagramm-svg" aria-hidden="true">
          {ticks.map((t) => (
            <g key={t}>
              <line className={t === 0 ? "zv-diagramm-nulllinie" : "zv-diagramm-gitter"} x1={links} x2={links + breite} y1={y(t)} y2={y(t)} />
              <text className="zv-diagramm-achse" x={links - 6} y={y(t)} textAnchor="end" dominantBaseline="middle">
                {achsenText(t, d.einheit)}
              </text>
            </g>
          ))}
          {d.kategorien.map((k, i) =>
            zeigeLabel(i) ? (
              <text key={k} className="zv-diagramm-achse" x={x(i)} y={h - 6} textAnchor={i === n - 1 && !saeulen ? "end" : "middle"}>
                {kategorieKurz(k, d.schritt, i)}
              </text>
            ) : null,
          )}
          {aktiv !== null && !saeulen && <line className="zv-diagramm-fadenkreuz" x1={x(aktiv)} x2={x(aktiv)} y1={RAND.oben} y2={RAND.oben + hoehe} />}
          {aktiv !== null && saeulen && <rect className="zv-diagramm-band" x={links + band * aktiv} y={RAND.oben} width={band} height={hoehe} />}
          {d.vorjahr && !saeulen && <path className="zv-diagramm-vorjahr" d={pfad(d.vorjahr)} />}
          {saeulen &&
            d.reihen.map((r, ri) =>
              r.werte.map((v, i) => {
                const sx = x(i) - gruppe / 2 + ri * (saeuleB + 2);
                const oben = Math.min(y(v), y(0));
                const hh = Math.max(v === 0 ? 0 : 1, Math.abs(y(v) - y(0)));
                const rad = Math.min(4, saeuleB / 2, hh);
                // Rund nur am Datenende, gerade an der Grundlinie.
                const dPfad =
                  v >= 0
                    ? `M${sx},${oben + hh}V${oben + rad}Q${sx},${oben} ${sx + rad},${oben}H${sx + saeuleB - rad}Q${sx + saeuleB},${oben} ${sx + saeuleB},${oben + rad}V${oben + hh}Z`
                    : `M${sx},${oben}V${oben + hh - rad}Q${sx},${oben + hh} ${sx + rad},${oben + hh}H${sx + saeuleB - rad}Q${sx + saeuleB},${oben + hh} ${sx + saeuleB},${oben + hh - rad}V${oben}Z`;
                return <path key={`${ri}-${i}`} className="zv-diagramm-saeule" d={dPfad} style={{ "--zv-reihe": reihenFarbe(r, ri) } as CSSProperties} />;
              }),
            )}
          {!saeulen &&
            d.reihen.map((r, ri) => (
              <g key={r.name} style={{ "--zv-reihe": reihenFarbe(r, ri) } as CSSProperties}>
                {art === "flaeche" && (
                  <path className="zv-diagramm-flaechenfuellung" d={`${pfad(r.werte)}L${x(n - 1)},${y(Math.max(lo, 0))}L${x(0)},${y(Math.max(lo, 0))}Z`} />
                )}
                <path className="zv-diagramm-linie" d={pfad(r.werte)} />
                {n === 1 && <circle className="zv-diagramm-punkt" cx={x(0)} cy={y(r.werte[0])} r={4} />}
                {aktiv !== null && <circle className="zv-diagramm-punkt" cx={x(aktiv)} cy={y(r.werte[aktiv])} r={4} />}
                {beschriftung && (
                  <text className="zv-diagramm-wert" x={x(n - 1) + 6} y={y(r.werte[n - 1])} dominantBaseline="middle">
                    {achsenText(r.werte[n - 1], d.einheit)}
                  </text>
                )}
              </g>
            ))}
          {saeulen && beschriftung && reihenAnzahl === 1 && (
            <text className="zv-diagramm-wert" x={x(n - 1)} y={y(d.reihen[0].werte[n - 1]) - 4} textAnchor="middle">
              {achsenText(d.reihen[0].werte[n - 1], d.einheit)}
            </text>
          )}
          {/* Trefferflaeche groesser als die Marken: die ganze Zeichenflaeche. */}
          <rect
            className="zv-diagramm-treffer"
            x={links}
            y={RAND.oben}
            width={breite}
            height={hoehe}
            onPointerMove={index}
            onPointerDown={index}
            onPointerLeave={(e) => e.pointerType === "mouse" && setAktiv(null)}
          />
        </svg>
      )}
      {aktiv !== null && (
        <Tooltip x={x(aktiv)} breite={w} titel={kategorieLang(d.kategorien[aktiv], d.schritt)}>
          {d.reihen.map((r, ri) => (
            <TooltipZeile key={r.name} farbe={reihenFarbe(r, ri)} name={r.name} wert={wertText(r.werte[aktiv], d.einheit)} />
          ))}
          {d.vorjahr && <TooltipZeile farbe={null} name="Vorjahr" wert={wertText(d.vorjahr[aktiv], d.einheit)} />}
        </Tooltip>
      )}
    </div>
  );
}

function Tooltip({ x, breite, titel, children }: { x: number; breite: number; titel: string; children: ReactNode }) {
  // Rechts vom Punkt, in der rechten Haelfte links davon -- so ragt er nie hinaus.
  const stil: CSSProperties = x > breite / 2 ? { right: breite - x + 10 } : { left: x + 10 };
  return (
    <div className="zv-diagramm-tooltip" style={stil} role="status">
      <p className="zv-diagramm-tooltip-titel">{titel}</p>
      {children}
    </div>
  );
}

function TooltipZeile({ farbe, name, wert }: { farbe: string | null; name: string; wert: string }) {
  return (
    <p className="zv-diagramm-tooltip-zeile">
      <span
        className={`zv-diagramm-marke${farbe ? "" : " zv-diagramm-marke-vorjahr"}`}
        style={farbe ? ({ "--zv-reihe": farbe } as CSSProperties) : undefined}
      />
      <span>{name}</span>
      <span className="zv-mono">{wert}</span>
    </p>
  );
}

// ---------------------------------------------------------------------------
// Stand: Balken, Anteile, Ring
// ---------------------------------------------------------------------------

/** Waagerechte Balken als HTML: lange Namen (Haeuser, Aemter) brechen sauber ab. */
function Balken({ d, anteile }: { d: DiagrammDatenDto; anteile: boolean }) {
  const [aktiv, setAktiv] = useState<number | null>(null);
  const summen = d.kategorien.map((_, i) => d.reihen.reduce((a, r) => a + r.werte[i], 0));
  const max = Math.max(1, ...summen);
  const ganz = (i: number) => (anteile ? d.gesamt?.[i] || summen[i] || 1 : max);
  return (
    <div className="zv-diagramm-balken" onPointerLeave={() => setAktiv(null)}>
      {d.kategorien.map((k, i) => {
        const prozent = anteile && d.reihen[0] ? Math.round((d.reihen[0].werte[i] / ganz(i)) * 1000) / 10 : null;
        const wert = prozent !== null ? `${ZAHL.format(prozent)} %` : wertText(summen[i], d.einheit);
        return (
          <div
            key={k}
            className={`zv-diagramm-balken-zeile${aktiv === i ? " zv-diagramm-balken-aktiv" : ""}`}
            tabIndex={0}
            onPointerEnter={() => setAktiv(i)}
            onFocus={() => setAktiv(i)}
            onBlur={() => setAktiv(null)}
            aria-label={`${k}: ${d.reihen.map((r) => `${r.name} ${wertText(r.werte[i], d.einheit)}`).join(", ")}`}
          >
            <span className="zv-diagramm-balken-name">{k}</span>
            <span className="zv-diagramm-balken-spur" aria-hidden="true">
              {d.reihen.map((r, ri) =>
                r.werte[i] > 0 ? (
                  <span
                    key={r.name}
                    className="zv-diagramm-balken-teil"
                    style={{ width: `${(r.werte[i] / ganz(i)) * 100}%`, "--zv-reihe": reihenFarbe(r, ri) } as CSSProperties}
                  />
                ) : null,
              )}
            </span>
            {/* Ein Wert je Zeile (Summe bzw. Anteil), nicht je Teil -- die Teile stehen im Tooltip. */}
            <span className="zv-diagramm-balken-wert zv-mono">{wert}</span>
            {aktiv === i && d.reihen.length > 1 && (
              <span className="zv-diagramm-tooltip zv-diagramm-tooltip-balken" role="status">
                {d.reihen.map((r, ri) => (
                  <TooltipZeile key={r.name} farbe={reihenFarbe(r, ri)} name={r.name} wert={wertText(r.werte[i], d.einheit)} />
                ))}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

const R_AUSSEN = 46;
const R_INNEN = 30;

function bogen(von: number, bis: number): string {
  // Ein voller Kreis laesst sich als ein Bogen nicht zeichnen: knapp darunter.
  const b = Math.min(bis, von + Math.PI * 2 - 0.0001);
  const p = (r: number, w: number) => `${(50 + r * Math.sin(w)).toFixed(2)},${(50 - r * Math.cos(w)).toFixed(2)}`;
  const gross = b - von > Math.PI ? 1 : 0;
  return `M${p(R_AUSSEN, von)}A${R_AUSSEN},${R_AUSSEN} 0 ${gross} 1 ${p(R_AUSSEN, b)}L${p(R_INNEN, b)}A${R_INNEN},${R_INNEN} 0 ${gross} 0 ${p(R_INNEN, von)}Z`;
}

/**
 * Ring: bei mehreren Reihen sind die Reihen die Teile (Belegt/Frei,
 * Überfällig/Noch nicht fällig, ueber alle Haeuser addiert), bei einer Reihe
 * die Kategorien (Aemter, Restlaufzeiten). Hoechstens fuenf Teile.
 */
function Ring({ d, titel }: { d: DiagrammDatenDto; titel: string }) {
  const [aktiv, setAktiv] = useState<number | null>(null);
  const teile =
    d.reihen.length > 1
      ? d.reihen.map((r, i) => ({ name: r.name, wert: r.werte.reduce((a, b) => a + b, 0), farbe: reihenFarbe(r, i) }))
      : d.kategorien.map((k, i) => ({ name: k, wert: d.reihen[0].werte[i], farbe: reihenFarbe({ name: k }, i) }));
  const gesamt = teile.reduce((a, t) => a + t.wert, 0);
  let winkel = 0;
  const z = zusammenfassung(d);
  return (
    <div className="zv-diagramm-ring">
      <svg viewBox="0 0 100 100" className="zv-diagramm-ring-svg" role="img" aria-label={`${titel}: ${teile.map((t) => `${t.name} ${wertText(t.wert, d.einheit)}`).join(", ")}`}>
        {gesamt === 0 ? (
          <path className="zv-diagramm-ring-teil" d={bogen(0, Math.PI * 2)} style={{ "--zv-reihe": "var(--zv-reihe-spur)" } as CSSProperties} />
        ) : (
          teile.map((t, i) => {
            const von = winkel;
            winkel += (t.wert / gesamt) * Math.PI * 2;
            return t.wert > 0 ? (
              <path
                key={t.name}
                className={`zv-diagramm-ring-teil${aktiv === i ? " zv-diagramm-ring-aktiv" : ""}`}
                d={bogen(von, winkel)}
                style={{ "--zv-reihe": t.farbe } as CSSProperties}
                onPointerEnter={() => setAktiv(i)}
                onPointerLeave={() => setAktiv(null)}
              />
            ) : null;
          })
        )}
        <text className="zv-diagramm-ring-mitte zv-mono" x="50" y="50" textAnchor="middle" dominantBaseline="middle">
          {aktiv !== null ? wertText(teile[aktiv].wert, d.einheit) : d.kennzahl === "auslastung" ? z.wert : wertText(gesamt, d.einheit)}
        </text>
      </svg>
      <ul className="zv-diagramm-ring-legende">
        {teile.map((t, i) => (
          <li key={t.name} className={aktiv === i ? "zv-diagramm-ring-legende-aktiv" : undefined} onPointerEnter={() => setAktiv(i)} onPointerLeave={() => setAktiv(null)}>
            <span className="zv-diagramm-marke" style={{ "--zv-reihe": t.farbe } as CSSProperties} />
            <span className="zv-diagramm-ring-name">{t.name}</span>
            <span className="zv-mono">{wertText(t.wert, d.einheit)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Zahl und Tabelle
// ---------------------------------------------------------------------------

function ZahlMitVerlauf({ d }: { d: DiagrammDatenDto }) {
  const z = zusammenfassung(d);
  const werte = d.form === "verlauf" ? d.reihen[0]?.werte ?? [] : [];
  return (
    <div className="zv-diagramm-zahl">
      <p className="zv-stat-wert zv-mono">{z.wert}</p>
      <p className="zv-stat-sub">{z.folge}</p>
      {werte.length > 1 && <Funke werte={werte} />}
    </div>
  );
}

/** Kleiner Verlauf ohne Achsen unter der Zahl. */
export function Funke({ werte }: { werte: number[] }) {
  const [ref, { w, h }] = useMasse<HTMLDivElement>();
  const lo = Math.min(...werte);
  const hi = Math.max(...werte);
  const y = (v: number) => 3 + (h - 6) * (1 - (v - lo) / (hi - lo || 1));
  const x = (i: number) => 3 + ((w - 6) * i) / (werte.length - 1);
  return (
    <div ref={ref} className="zv-diagramm-funke" aria-hidden="true">
      {w > 0 && h > 0 && (
        <svg width={w} height={h} style={{ "--zv-reihe": "var(--zv-reihe-1)" } as CSSProperties}>
          <path className="zv-diagramm-linie" d={werte.map((v, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("")} />
          <circle className="zv-diagramm-punkt" cx={x(werte.length - 1)} cy={y(werte[werte.length - 1])} r={3} />
        </svg>
      )}
    </div>
  );
}

function DiagrammTabelle({ d }: { d: DiagrammDatenDto }) {
  // Neueste Zeile oben: wer eine Tabelle waehlt, sucht meist den letzten Wert.
  const zeilen = d.kategorien.map((k, i) => ({ k, i }));
  if (d.form === "verlauf") zeilen.reverse();
  return (
    <div className="zv-diagramm-tabelle">
      <table className="zv-table">
        <thead>
          <tr>
            <th scope="col">{d.form === "verlauf" ? "Zeitraum" : ""}</th>
            {d.reihen.map((r) => (
              <th key={r.name} scope="col" className="zv-num">
                {r.name}
              </th>
            ))}
            {d.vorjahr && (
              <th scope="col" className="zv-num">
                Vorjahr
              </th>
            )}
            {d.gesamt && (
              <th scope="col" className="zv-num">
                Plätze
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {zeilen.map(({ k, i }) => (
            <tr key={k}>
              <th scope="row">{kategorieTabelle(k, d.schritt)}</th>
              {d.reihen.map((r) => (
                <td key={r.name} className="zv-num zv-mono">
                  {wertText(r.werte[i], d.einheit)}
                </td>
              ))}
              {d.vorjahr && <td className="zv-num zv-mono">{wertText(d.vorjahr[i], d.einheit)}</td>}
              {d.gesamt && <td className="zv-num zv-mono">{wertText(d.gesamt[i], "anzahl")}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
