import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { IBestaetigen, IVor } from "./icons";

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

  // Erst messen, dann zeigen: am rechten/unteren Rand nach links/oben klappen.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const rand = 8;
    let left = punkt.x;
    let top = punkt.y;
    if (left + r.width > window.innerWidth - rand) left = ebene ? punkt.x - r.width - (punkt.zurueckBreite ?? 0) : window.innerWidth - rand - r.width;
    if (top + r.height > window.innerHeight - rand) top = Math.max(rand, window.innerHeight - rand - r.height);
    setLage({ left: Math.max(rand, left), top });
  }, [punkt, ebene]);

  useEffect(() => {
    if (ebene) return;
    function aussen(e: globalThis.PointerEvent) {
      if (!(e.target as Element).closest?.(".zv-kontextmenue")) onSchliessen();
    }
    const zu = () => onSchliessen();
    document.addEventListener("pointerdown", aussen, true);
    window.addEventListener("resize", zu);
    window.addEventListener("scroll", zu, true);
    window.addEventListener("blur", zu);
    return () => {
      document.removeEventListener("pointerdown", aussen, true);
      window.removeEventListener("resize", zu);
      window.removeEventListener("scroll", zu, true);
      window.removeEventListener("blur", zu);
    };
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
      <div
        ref={ref}
        role="menu"
        aria-label={titel}
        className={`zv-kontextmenue${ebene ? " zv-kontextmenue-unter" : ""}`}
        style={lage ? { left: lage.left, top: lage.top } : { left: punkt.x, top: punkt.y, visibility: "hidden" }}
        onKeyDown={taste}
        onContextMenu={(e) => e.preventDefault()}
      >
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
