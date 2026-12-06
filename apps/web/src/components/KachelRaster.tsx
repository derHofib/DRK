import { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode, useCallback, useMemo, useRef, useState } from "react";
import { IVerschieben } from "./icons";

/**
 * Position und Groesse einer Kachel in Rasterzeilen (je 40px plus Luecke).
 * y und h duerfen auf halbe Zeilen enden (z. B. h 1.5 fuer eine
 * Ueberschrift) -- siehe TEILUNG.
 */
export interface KachelPlatz {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface KachelDef {
  id: string;
  /** Beschriftung fuer Screenreader am Anfasser. */
  titel: string;
  platz: KachelPlatz;
  /** Mindestgroesse in Zellen: darunter wuerde Inhalt abgeschnitten. */
  minW: number;
  minH: number;
  /** Hoechstens so hoch; = minH ergibt eine Kachel mit fester Hoehe (Ueberschrift). */
  maxH?: number;
  /** "abschnitt": Ueberschrift ohne Kartenrahmen, nur in der Breite veraenderbar. */
  art?: "abschnitt";
  /** Reihenfolge auf dem Handy (einspaltig). */
  handy: number;
  /** Auf dem Handy halb breit, damit zwei Kennzahlen nebeneinander passen. */
  halbAufHandy?: boolean;
  /** Leiste im Bearbeiten-Modus (Groesse, Zahnrad, Entfernen). */
  werkzeuge?: ReactNode;
  inhalt: ReactNode;
}

export const RASTER_SPALTEN = 12;
const ZEILE_PX = 40;
const LUECKE_PX = 12;

/**
 * Intern rechnet das Raster in HALBEN Zeilen: Eine Ueberschrift soll halb so
 * hoch sein wie eine kleine Kennzahl. 1.5 Zeilen gehen in einem 40px-Raster
 * nicht, darum ist eine interne Zeile (40 - 12) / 2 = 14px hoch: zwei davon
 * plus eine Luecke ergeben exakt eine Zeile. Nach aussen bleibt die Einheit
 * "Zeile" mit erlaubten .5.
 */
const TEILUNG = 2;
const HALBZEILE_PX = (ZEILE_PX - LUECKE_PX) / TEILUNG;

/** Positionen in internen Halbzeilen (y, h); x und w in Spalten. */
export type Layout = Record<string, KachelPlatz>;

function intern(p: KachelPlatz): KachelPlatz {
  return { x: p.x, w: p.w, y: Math.round(p.y * TEILUNG), h: Math.round(p.h * TEILUNG) };
}

function extern(p: KachelPlatz): KachelPlatz {
  return { x: p.x, w: p.w, y: p.y / TEILUNG, h: p.h / TEILUNG };
}

function kollidiert(a: KachelPlatz, b: KachelPlatz) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * Loest Ueberlappungen auf und zieht Kacheln nach oben. Die gerade bewegte
 * Kachel (`fest`) behaelt ihren Platz, alle anderen weichen ihr nach unten
 * aus -- so bleibt jedes Layout lueckenarm und ueberlappungsfrei, egal was
 * gespeichert war.
 */
function ordnen(layout: Layout, fest?: string): Layout {
  const ids = Object.keys(layout).sort((a, b) => layout[a].y - layout[b].y || layout[a].x - layout[b].x);
  const gesetzt: Layout = {};
  if (fest && layout[fest]) gesetzt[fest] = layout[fest];
  for (const id of ids) {
    if (id === fest) continue;
    const p = { ...layout[id] };
    while (Object.values(gesetzt).some((q) => kollidiert(p, q))) p.y += 1;
    while (p.y > 0 && !Object.values(gesetzt).some((q) => kollidiert({ ...p, y: p.y - 1 }, q))) p.y -= 1;
    gesetzt[id] = p;
  }
  return gesetzt;
}

/** Grenzen in internen Einheiten; p ist bereits intern. */
function begrenzen(p: KachelPlatz, d: Pick<KachelDef, "minW" | "minH" | "maxH">): KachelPlatz {
  const w = Math.min(RASTER_SPALTEN, Math.max(d.minW, Math.round(p.w)));
  const minH = Math.round(d.minH * TEILUNG);
  const maxH = d.maxH === undefined ? Infinity : Math.round(d.maxH * TEILUNG);
  const h = Math.min(maxH, Math.max(minH, Math.round(p.h)));
  return { w, h, x: Math.min(RASTER_SPALTEN - w, Math.max(0, Math.round(p.x))), y: Math.max(0, Math.round(p.y)) };
}

/**
 * Ordnet Plaetze von aussen (Zeilen) wie das Raster es tun wuerde und gibt
 * sie in Zeilen zurueck -- fuer neu hinzugefuegte oder umgeschaltete Widgets,
 * damit gespeichert wird, was auch angezeigt wird.
 */
export function rasterOrdnen(plaetze: Record<string, KachelPlatz & { minW: number; minH: number; maxH?: number }>): Record<string, KachelPlatz> {
  const l: Layout = {};
  for (const [id, p] of Object.entries(plaetze)) l[id] = begrenzen(intern(p), p);
  const geordnet = ordnen(l);
  return Object.fromEntries(Object.entries(geordnet).map(([id, p]) => [id, extern(p)]));
}

interface Griff {
  id: string;
  art: "ziehen" | "groesse";
  startX: number;
  startY: number;
  start: KachelPlatz;
  schrittX: number;
  schrittY: number;
}

/**
 * Kacheln auf einem 12-Spalten-Raster. Die Plaetze gehoeren der Seite
 * (gespeichert am Konto, siehe pages/Dashboard.tsx); das Raster zeigt sie nur
 * an und meldet nach dem Loslassen das neue Layout.
 *
 * Verschieben und Groesse aendern gibt es nur im Bearbeiten-Modus. Frueher
 * lagen Griff und Ecke dauerhaft auf jeder Kachel -- im Alltag verschob man
 * damit aus Versehen etwas, wenn man eigentlich in eine Liste scrollen wollte.
 *
 * Unter 641px stapelt CSS einspaltig (kleine Kennzahlen zu zweit); die
 * Reihenfolge dort kommt aus `handy`, unabhaengig von der Anordnung am Rechner.
 */
export function KachelRaster({
  kacheln,
  bearbeiten,
  onAendern,
}: {
  kacheln: KachelDef[];
  bearbeiten: boolean;
  /** Nach dem Loslassen: alle Plaetze in Zeilen; `geaendert` ist die bewegte Kachel. */
  onAendern?: (plaetze: Record<string, KachelPlatz>, geaendert: { id: string; art: "ziehen" | "groesse" }) => void;
}) {
  const vorgabe = useMemo(() => {
    const l: Layout = {};
    for (const k of kacheln) l[k.id] = begrenzen(intern(k.platz), k);
    return ordnen(l);
  }, [kacheln]);
  // Nur waehrend des Ziehens ein eigener Stand; sonst gilt, was die Seite sagt.
  const [entwurf, setEntwurf] = useState<Layout | null>(null);
  const layout = entwurf ?? vorgabe;
  const [aktiv, setAktiv] = useState<string | null>(null);
  const rasterRef = useRef<HTMLDivElement>(null);
  const griffRef = useRef<Griff | null>(null);
  const defsRef = useRef(kacheln);
  defsRef.current = kacheln;

  const anfassen = (id: string, art: Griff["art"]) => (e: ReactPointerEvent<HTMLElement>) => {
    const raster = rasterRef.current;
    if (!raster || e.button > 0 || !layout[id]) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const spaltePx = (raster.clientWidth - LUECKE_PX * (RASTER_SPALTEN - 1)) / RASTER_SPALTEN;
    griffRef.current = {
      id,
      art,
      startX: e.clientX,
      startY: e.clientY,
      start: layout[id],
      schrittX: spaltePx + LUECKE_PX,
      schrittY: HALBZEILE_PX + LUECKE_PX,
    };
    setEntwurf(layout);
    setAktiv(id);
  };

  const bewegen = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    const g = griffRef.current;
    if (!g) return;
    const dx = Math.round((e.clientX - g.startX) / g.schrittX);
    const dy = Math.round((e.clientY - g.startY) / g.schrittY);
    const def = defsRef.current.find((k) => k.id === g.id);
    if (!def) return;
    const neu = begrenzen(
      g.art === "ziehen" ? { ...g.start, x: g.start.x + dx, y: g.start.y + dy } : { ...g.start, w: g.start.w + dx, h: g.start.h + dy },
      def,
    );
    // Eine Groessenaenderung darf die Kachel nicht ueber den rechten Rand schieben.
    if (g.art === "groesse") neu.w = Math.min(neu.w, RASTER_SPALTEN - neu.x);
    setEntwurf((alt) => {
      if (!alt) return alt;
      const a = alt[g.id];
      if (a.x === neu.x && a.y === neu.y && a.w === neu.w && a.h === neu.h) return alt;
      return ordnen({ ...alt, [g.id]: neu }, g.id);
    });
  }, []);

  function loslassen() {
    const g = griffRef.current;
    if (!g) return;
    griffRef.current = null;
    setAktiv(null);
    // Beim Loslassen einmal ohne festgehaltene Kachel ordnen: Waehrend des
    // Ziehens darf sie ueber einer Luecke schweben, gemeldet wird aber, was
    // auch das Neuladen zeigen wuerde -- sonst springt sie dann hoch.
    const fertig = ordnen(entwurf ?? layout);
    setEntwurf(null);
    onAendern?.(Object.fromEntries(Object.entries(fertig).map(([id, p]) => [id, extern(p)])), { id: g.id, art: g.art });
  }

  const zeilen = Math.max(1, ...Object.values(layout).map((p) => p.y + p.h));

  return (
    <div
      ref={rasterRef}
      className={`zv-raster${bearbeiten ? " zv-raster-bearbeiten" : ""}`}
      style={{ "--zv-raster-zeilen": zeilen, "--zv-raster-zeile": `${HALBZEILE_PX}px`, "--zv-raster-luecke": `${LUECKE_PX}px` } as CSSProperties}
    >
      {kacheln.map((k) => {
        const p = layout[k.id];
        if (!p) return null;
        return (
          <section
            key={k.id}
            className={`zv-raster-kachel${k.art === "abschnitt" ? " zv-raster-abschnitt" : ""}${aktiv === k.id ? " zv-raster-kachel-aktiv" : ""}`}
            data-kachel={k.id}
            data-halb={k.halbAufHandy || undefined}
            style={{ "--x": p.x + 1, "--y": p.y + 1, "--w": p.w, "--h": p.h, "--o": k.handy } as CSSProperties}
          >
            {bearbeiten && (
              <div className="zv-raster-werkzeuge">
                <div
                  className="zv-raster-griff"
                  onPointerDown={anfassen(k.id, "ziehen")}
                  onPointerMove={bewegen}
                  onPointerUp={loslassen}
                  onPointerCancel={loslassen}
                  title={`${k.titel} verschieben`}
                >
                  <IVerschieben />
                </div>
                {k.werkzeuge}
              </div>
            )}
            {/* inert: Im Bearbeiten-Modus loest ein Tipp in die Kachel nichts aus
                (Erledigen, Akte oeffnen). React 18 kennt das Attribut noch nicht als
                Prop, als leerer String kommt es trotzdem im DOM an. */}
            <div className="zv-raster-inhalt" {...((bearbeiten ? { inert: "" } : {}) as Record<string, string>)}>
              {k.inhalt}
            </div>
            {bearbeiten && (
              <div
                className="zv-raster-ecke"
                onPointerDown={anfassen(k.id, "groesse")}
                onPointerMove={bewegen}
                onPointerUp={loslassen}
                onPointerCancel={loslassen}
                role="presentation"
                title={k.art === "abschnitt" ? `${k.titel}: Breite ändern` : `${k.titel}: Größe ändern`}
              />
            )}
          </section>
        );
      })}
    </div>
  );
}
