import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { IBestaetigen, IVor, IZurueckPfeil } from "./icons";

/**
 * Ein Menue fuer Rechtsklick, "⋯"-Knopf und langes Druecken (Konzept
 * formular-editor-neu, Regel 3): ueberall dieselben Eintraege. Es gibt
 * bewusst keine Funktion, die NUR hier erreichbar ist -- Rechtsklick kennt
 * auf Touch niemand, und wer die Tastatur nutzt, findet es nicht von selbst.
 *
 * Gesteuert von aussen (offen = Punkt am Bildschirm), damit ein Editor ein
 * einziges Menue fuer alle Bausteine haelt, statt je Zeile eines zu bauen.
 * position: fixed wie AktionsMenue: umgebende Karten haben overflow:hidden.
 */
export type KontextEintrag =
  | "trenner"
  | {
      label: string;
      icon?: ReactNode;
      /** Tastenkuerzel oder aktueller Wert ("Links ›"), rechts grau. */
      neben?: string;
      /** Haken davor: Schalter, der gerade an ist. */
      an?: boolean;
      gefahr?: boolean;
      /** Grau und mit Grund im title, statt still zu fehlen. */
      gesperrt?: string;
      unter?: KontextEintrag[];
      aktion?: () => void;
    };

export interface KontextPunkt {
  x: number;
  y: number;
  /** Untermenue: so weit nach links springen, wenn rechts kein Platz ist (Breite des Eltern-Eintrags). */
  zurueckBreite?: number;
}

export function KontextMenue({
  punkt,
  titel,
  eintraege,
  onSchliessen,
}: {
  punkt: KontextPunkt | null;
  /** Wofuer das Menue ist; fuer Bildschirmleser ("Aktionen für Zustand der Wohnung"). */
  titel: string;
  eintraege: KontextEintrag[];
  onSchliessen: () => void;
}) {
  if (!punkt) return null;
  return <Liste punkt={punkt} titel={titel} eintraege={eintraege} onSchliessen={onSchliessen} ebene={0} />;
}

/**
 * Am Handy (Konzept formular-editor-neu 5) kommt das Menue als Bogen von
 * unten statt am Finger: ein Menue unter dem Daumen waere halb verdeckt, und
 * 44 px hohe Eintraege passen dort besser als in ein schwebendes Kaestchen.
 * Gemessen beim Oeffnen, nicht laufend -- waehrend es offen ist, dreht
 * niemand das Geraet.
 */
const BOGEN_BIS = "(max-width: 719px)";
function alsBogen(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(BOGEN_BIS).matches;
}

function Liste({
  punkt,
  titel,
  eintraege,
  onSchliessen,
  ebene,
  onZurueck,
}: {
  punkt: KontextPunkt;
  titel: string;
  eintraege: KontextEintrag[];
  onSchliessen: () => void;
  ebene: number;
  onZurueck?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [lage, setLage] = useState<{ left: number; top: number } | null>(null);
  const [unter, setUnter] = useState<{ i: number; punkt: KontextPunkt } | null>(null);
  const [bogen] = useState(alsBogen);

  // Erst messen, dann zeigen: am rechten/unteren Rand nach links/oben klappen.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (bogen) {
      // Der Bogen liegt per CSS unten; "lage" dient nur als Zeichen fuer den Fokus.
      setLage({ left: 0, top: 0 });
      return;
    }
    const r = el.getBoundingClientRect();
    const rand = 8;
    let left = punkt.x;
    let top = punkt.y;
    if (left + r.width > window.innerWidth - rand) left = ebene ? punkt.x - r.width - (punkt.zurueckBreite ?? 0) : window.innerWidth - rand - r.width;
    if (top + r.height > window.innerHeight - rand) top = Math.max(rand, window.innerHeight - rand - r.height);
    setLage({ left: Math.max(rand, left), top });
  }, [punkt, ebene, bogen]);

  useEffect(() => {
    if (ebene) return;
    function aussen(e: globalThis.PointerEvent) {
      if (!(e.target as Element).closest?.(".zv-kontextmenue")) onSchliessen();
    }
    const zu = () => onSchliessen();
    // Geschlossen wird nur, wenn sich verschiebt, WORAN das Menue haengt (die
    // Seite oder ein Vorfahr des angeklickten Elements). Scrollen im Menue
    // selbst (langer Bogen am Handy) oder in einer Nachbarspalte -- etwa das
    // Eigenschaften-Panel, das sich beim Waehlen neu aufbaut -- laesst es offen.
    // Gemessen wird die Lage des Ankers: ein Scroll-Ereignis, das erst NACH dem
    // Oeffnen eintrifft, aber von davor stammt (Scrollen wird zum naechsten Bild
    // gemeldet), hat ihn nicht bewegt und schliesst nichts.
    const anker = document.elementFromPoint(punkt.x, punkt.y);
    const ankerOben = anker?.getBoundingClientRect().top ?? 0;
    const gescrollt = (e: Event) => {
      const t = e.target;
      if (t instanceof Element && t.closest(".zv-kontextmenue")) return;
      if (t instanceof Element && anker && !t.contains(anker)) return;
      if (anker && Math.abs(anker.getBoundingClientRect().top - ankerOben) < 2) return;
      onSchliessen();
    };
    document.addEventListener("pointerdown", aussen, true);
    window.addEventListener("resize", zu);
    window.addEventListener("scroll", gescrollt, true);
    window.addEventListener("blur", zu);
    return () => {
      document.removeEventListener("pointerdown", aussen, true);
      window.removeEventListener("resize", zu);
      window.removeEventListener("scroll", gescrollt, true);
      window.removeEventListener("blur", zu);
    };
    // punkt bewusst nicht in den Abhaengigkeiten: der Anker gilt fuer das Oeffnen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ebene, onSchliessen]);

  useEffect(() => {
    if (lage) ref.current?.querySelector<HTMLElement>("[role^=menuitem]:not([aria-disabled=true])")?.focus();
  }, [lage]);

  function unterOeffnen(i: number, el: HTMLElement) {
    const r = el.getBoundingClientRect();
    setUnter({ i, punkt: { x: r.right + 2, y: r.top - 5, zurueckBreite: r.width + 4 } });
  }

  function taste(e: KeyboardEvent) {
    const items = Array.from(ref.current!.querySelectorAll<HTMLElement>(":scope > [role^=menuitem]"));
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      if (!items.length) return;
      items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1) + items.length) % items.length].focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (onZurueck) onZurueck();
      else onSchliessen();
    } else if (e.key === "ArrowLeft" && onZurueck) {
      e.preventDefault();
      e.stopPropagation();
      onZurueck();
    } else if (e.key === "ArrowRight" && i >= 0) {
      const nr = Number(items[i].dataset.nr);
      const eintrag = eintraege[nr];
      if (eintrag !== "trenner" && eintrag?.unter) {
        e.preventDefault();
        e.stopPropagation();
        unterOeffnen(nr, items[i]);
      }
    } else if (e.key === "Tab") {
      // Ein Menue ist kein Formular: Tab verlaesst es, statt durch die Eintraege zu springen.
      onSchliessen();
    }
  }

  return (
    <>
      {bogen && ebene === 0 && <div className="zv-kontextmenue-schleier" aria-hidden="true" />}
      <div
        ref={ref}
        role="menu"
        aria-label={titel}
        className={`zv-kontextmenue${ebene ? " zv-kontextmenue-unter" : ""}${bogen ? " zv-kontextmenue-bogen" : ""}`}
        style={bogen ? undefined : lage ? { left: lage.left, top: lage.top } : { left: punkt.x, top: punkt.y, visibility: "hidden" }}
        onKeyDown={taste}
        onContextMenu={(e) => e.preventDefault()}
      >
        {bogen && (
          <div className="zv-kontextmenue-bogen-kopf">
            {onZurueck ? (
              <button type="button" className="zv-kontextmenue-zurueck" onClick={onZurueck}>
                <IZurueckPfeil size={16} />
                {titel}
              </button>
            ) : (
              <span>{titel}</span>
            )}
          </div>
        )}
        {eintraege.map((e, i) => {
          if (e === "trenner") return <div key={`t${i}`} role="separator" className="zv-kontextmenue-trenner" />;
          const gesperrt = !!e.gesperrt;
          return (
            <button
              key={e.label}
              type="button"
              role={e.an === undefined ? "menuitem" : "menuitemcheckbox"}
              data-nr={i}
              aria-disabled={gesperrt || undefined}
              aria-haspopup={e.unter ? "menu" : undefined}
              aria-expanded={e.unter ? unter?.i === i : undefined}
              aria-checked={e.an}
              title={e.gesperrt}
              className={["zv-kontextmenue-eintrag", e.gefahr ? "zv-kontextmenue-gefahr" : "", unter?.i === i ? "zv-kontextmenue-offen" : ""].filter(Boolean).join(" ")}
              onPointerEnter={(ev) => {
                if (e.unter && !gesperrt) unterOeffnen(i, ev.currentTarget);
                else if (unter) setUnter(null);
              }}
              onClick={(ev) => {
                if (gesperrt) return;
                if (e.unter) return unterOeffnen(i, ev.currentTarget);
                onSchliessen();
                e.aktion?.();
              }}
            >
              <span className="zv-kontextmenue-icon" aria-hidden="true">
                {e.an ? <IBestaetigen size={15} /> : e.icon}
              </span>
              <span className="zv-kontextmenue-text">{e.label}</span>
              {(e.neben || e.unter) && (
                <span className="zv-kontextmenue-neben">
                  {e.neben}
                  {e.unter && <IVor size={13} />}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {unter && (() => {
        const e = eintraege[unter.i];
        if (e === "trenner" || !e.unter) return null;
        return (
          <Liste
            punkt={unter.punkt}
            titel={e.label}
            eintraege={e.unter}
            onSchliessen={onSchliessen}
            ebene={ebene + 1}
            onZurueck={() => {
              setUnter(null);
              ref.current?.querySelector<HTMLElement>(`[data-nr="${unter.i}"]`)?.focus();
            }}
          />
        );
      })()}
    </>
  );
}

/**
 * Langes Druecken auf Touch oeffnet dasselbe Menue (iOS Safari kennt kein
 * contextmenu-Ereignis). Bewegt sich der Finger, ist es Scrollen, kein Druecken.
 */
export function langesDruecken(oeffnen: (p: KontextPunkt) => void) {
  let zeit = 0;
  let start: KontextPunkt | null = null;
  const ende = () => {
    window.clearTimeout(zeit);
    start = null;
  };
  return {
    onPointerDown(e: PointerEvent) {
      if (e.pointerType !== "touch") return;
      start = { x: e.clientX, y: e.clientY };
      const p = start;
      zeit = window.setTimeout(() => {
        if (start === p) oeffnen(p);
        start = null;
      }, 500);
    },
    onPointerMove(e: PointerEvent) {
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) ende();
    },
    onPointerUp: ende,
    onPointerCancel: ende,
  };
}
