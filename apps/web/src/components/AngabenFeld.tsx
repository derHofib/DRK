import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { INeu, ISuche } from "./icons";
import { useSchwebendSchliessen } from "./schwebend";

/**
 * Textfeld mit Angaben als Schildchen (Konzept formular-editor-neu 4.5):
 * „Klient:in · Name“ statt {klient.name}. Gespeichert wird unveraendert der
 * Text mit geschweiften Klammern -- bestehende Exporte bleiben gueltig, und
 * der Renderer muss nichts Neues lernen.
 *
 * Bewusst ein eigenes contenteditable statt einer Bibliothek: es gibt genau
 * zwei Arten Inhalt (Text, Schildchen), und die Umwandlung in beide
 * Richtungen ist eine Zeile Regex. Zeilenumbrueche stehen als "\n" im
 * Textknoten (white-space: pre-wrap) statt als <div>, damit das Lesen
 * aus dem DOM eindeutig bleibt.
 */

export interface Angabe {
  schluessel: string;
  gruppe: string;
  name: string;
  beispiel: string;
}

const MUSTER = /\{([a-z][a-z0-9_.]*)\}/g;

function schildText(a: Angabe): string {
  return `${a.gruppe} · ${a.name}`;
}

function aufbauen(el: HTMLElement, wert: string, angaben: Map<string, Angabe>) {
  el.replaceChildren();
  let letzte = 0;
  for (const m of wert.matchAll(MUSTER)) {
    const a = angaben.get(m[1]);
    if (!a) continue;
    if (m.index! > letzte) el.append(document.createTextNode(wert.slice(letzte, m.index)));
    el.append(schild(a));
    letzte = m.index! + m[0].length;
  }
  if (letzte < wert.length) el.append(document.createTextNode(wert.slice(letzte)));
  // Ein "\n" am Ende zeigt pre-wrap nicht als leere Zeile; der Platzhalter-<br>
  // macht sie sichtbar und wird beim Lesen uebergangen.
  if (wert.endsWith("\n")) {
    const br = document.createElement("br");
    br.dataset.ende = "1";
    el.append(br);
  }
}

function schild(a: Angabe): HTMLSpanElement {
  const s = document.createElement("span");
  s.className = "zv-angabe";
  s.contentEditable = "false";
  s.dataset.angabe = a.schluessel;
  s.title = `Beispiel: ${a.beispiel || "–"}`;
  s.textContent = schildText(a);
  return s;
}

function lesen(el: HTMLElement): string {
  let out = "";
  const lauf = (n: Node) => {
    if (n.nodeType === Node.TEXT_NODE) {
      out += (n.textContent ?? "").replace(/​/g, "");
      return;
    }
    if (!(n instanceof HTMLElement)) return;
    if (n.dataset.angabe) {
      out += `{${n.dataset.angabe}}`;
      return;
    }
    if (n.tagName === "BR") {
      if (!n.dataset.ende) out += "\n";
      return;
    }
    // Eingefuegtes <div>/<p> (manche Browser beim Einfuegen): wie Zeilenumbruch.
    if ((n.tagName === "DIV" || n.tagName === "P") && out && !out.endsWith("\n")) out += "\n";
    n.childNodes.forEach(lauf);
  };
  el.childNodes.forEach(lauf);
  return out;
}

export function AngabenFeld({
  id,
  label,
  wert,
  onAendern,
  angaben,
  mehrzeilig = false,
  zeilen = 1,
  hinweis,
}: {
  id: string;
  label: string;
  wert: string;
  onAendern: (w: string) => void;
  angaben: Angabe[];
  mehrzeilig?: boolean;
  zeilen?: number;
  hinweis?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const zuletzt = useRef<string | null>(null);
  const bereich = useRef<Range | null>(null);
  const [liste, setListe] = useState<{ x: number; y: number; ausKlammer: boolean } | null>(null);
  const karte = useMemo(() => new Map(angaben.map((a) => [a.schluessel, a])), [angaben]);

  // Nur neu aufbauen, wenn der Wert von aussen kommt (Verwerfen, Rueckgaengig,
  // Vorlage gewechselt) -- sonst springt beim Tippen die Einfuegemarke.
  useLayoutEffect(() => {
    if (!ref.current || wert === zuletzt.current) return;
    aufbauen(ref.current, wert, karte);
    zuletzt.current = wert;
  }, [wert, karte]);

  function melden() {
    const el = ref.current!;
    const neu = lesen(el);
    // Getippt oder eingefuegt "{klient.name}": gleich zum Schildchen machen.
    if ([...neu.matchAll(MUSTER)].some((m) => karte.has(m[1])) && el.querySelectorAll("[data-angabe]").length < [...neu.matchAll(MUSTER)].filter((m) => karte.has(m[1])).length) {
      aufbauen(el, neu, karte);
      ansEnde();
    }
    zuletzt.current = neu;
    onAendern(neu);
  }

  function ansEnde() {
    const el = ref.current!;
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(r);
  }

  function einfuegenText(t: string) {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const r = sel.getRangeAt(0);
    r.deleteContents();
    const n = document.createTextNode(t);
    r.insertNode(n);
    r.setStartAfter(n);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
  }

  function merken(): Range {
    const el = ref.current!;
    const sel = window.getSelection();
    if (sel && sel.rangeCount && el.contains(sel.getRangeAt(0).startContainer)) return sel.getRangeAt(0).cloneRange();
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    return r;
  }

  function oeffnen(ausKlammer: boolean, anker?: DOMRect) {
    bereich.current = merken();
    const rect = anker ?? (bereich.current.getClientRects()[0] || ref.current!.getBoundingClientRect());
    setListe({ x: rect.left, y: rect.bottom + 4, ausKlammer });
  }

  function waehlen(a: Angabe | null) {
    const el = ref.current!;
    const r = bereich.current;
    const ausKlammer = liste?.ausKlammer;
    setListe(null);
    el.focus();
    if (!r) return;
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(r);
    if (!a) {
      // Ohne Wahl geschlossen: die getippte Klammer gehoert trotzdem in den Text.
      if (ausKlammer) einfuegenText("{");
    } else {
      r.deleteContents();
      const s = schild(a);
      r.insertNode(s);
      // Leerer Textknoten dahinter: sonst landet die Marke in Chrome
      // vor dem nicht editierbaren Schildchen.
      const nach = document.createTextNode("​");
      s.after(nach);
      r.setStart(nach, 1);
      r.collapse(true);
      sel?.removeAllRanges();
      sel?.addRange(r);
    }
    melden();
  }

  function taste(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "{") {
      e.preventDefault();
      oeffnen(true);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (mehrzeilig) {
        einfuegenText("\n");
        // Am Ende braucht die neue Zeile etwas zum Anzeigen (siehe aufbauen).
        const el = ref.current!;
        if (lesen(el).endsWith("\n") && !el.querySelector("br[data-ende]")) {
          const br = document.createElement("br");
          br.dataset.ende = "1";
          el.append(br);
        }
        melden();
      }
    }
  }

  return (
    <div className="zv-field">
      <span className="zv-angaben-kopf">
        <label id={`${id}-label`} htmlFor={id} onClick={() => ref.current?.focus()}>
          {label}
        </label>
        <button
          type="button"
          className="zv-link-btn zv-angaben-knopf"
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => oeffnen(false, (e.currentTarget as HTMLElement).getBoundingClientRect())}
        >
          <INeu />
          Angabe einfügen
        </button>
      </span>
      <div
        ref={ref}
        id={id}
        className={`zv-angaben-feld${mehrzeilig ? " zv-angaben-mehrzeilig" : ""}`}
        style={mehrzeilig ? { minHeight: `calc(${Math.max(zeilen, 2)} * 1.5em + 2 * var(--zv-space-2))` } : undefined}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline={mehrzeilig}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-hilfe`}
        spellCheck={false}
        onInput={melden}
        onKeyDown={taste}
        onPaste={(e) => {
          e.preventDefault();
          let t = e.clipboardData.getData("text/plain").replace(/\r/g, "");
          if (!mehrzeilig) t = t.replace(/\n+/g, " ");
          einfuegenText(t);
          melden();
        }}
      />
      <span id={`${id}-hilfe`} className="zv-sub-inline">
        {hinweis ? `${hinweis} ` : ""}„{"{"}“ tippen oder „Angabe einfügen“ für Angaben aus Träger, Standort, Klient:in und Formular.
      </span>
      {liste && <AngabenListe punkt={liste} angaben={angaben} onWahl={waehlen} />}
    </div>
  );
}

function AngabenListe({ punkt, angaben, onWahl }: { punkt: { x: number; y: number }; angaben: Angabe[]; onWahl: (a: Angabe | null) => void }) {
  const [suche, setSuche] = useState("");
  const [aktiv, setAktiv] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const [lage, setLage] = useState(punkt);
  useSchwebendSchliessen(true, [ref], () => onWahl(null), () => undefined);

  const treffer = useMemo(() => {
    const s = suche.trim().toLowerCase();
    return s ? angaben.filter((a) => `${a.gruppe} ${a.name} ${a.beispiel} ${a.schluessel}`.toLowerCase().includes(s)) : angaben;
  }, [suche, angaben]);
  useEffect(() => setAktiv(0), [suche]);

  // Am unteren oder rechten Rand nach innen holen.
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    setLage({
      x: Math.max(8, Math.min(punkt.x, window.innerWidth - r.width - 8)),
      y: punkt.y + r.height > window.innerHeight - 8 ? Math.max(8, punkt.y - r.height - 28) : punkt.y,
    });
  }, [punkt]);

  useEffect(() => {
    ref.current?.querySelector<HTMLElement>(`[data-i="${aktiv}"]`)?.scrollIntoView({ block: "nearest" });
  }, [aktiv]);

  let gruppe = "";
  return createPortal(
    <div ref={ref} className="zv-angaben-wahl" style={{ left: lage.x, top: lage.y }} role="dialog" aria-label="Angabe einfügen">
      <label className="zv-angaben-suche">
        <ISuche />
        <input
          autoFocus
          value={suche}
          placeholder="Angabe suchen …"
          aria-label="Angabe suchen"
          onChange={(e) => setSuche(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") (e.preventDefault(), setAktiv((i) => Math.min(treffer.length - 1, i + 1)));
            else if (e.key === "ArrowUp") (e.preventDefault(), setAktiv((i) => Math.max(0, i - 1)));
            else if (e.key === "Enter") (e.preventDefault(), onWahl(treffer[aktiv] ?? null));
            else if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), onWahl(null));
          }}
        />
      </label>
      <div className="zv-angaben-treffer" role="listbox" aria-label="Angaben">
        {treffer.length === 0 && <p className="zv-sub-inline">Keine Angabe gefunden.</p>}
        {treffer.map((a, i) => {
          const kopf = a.gruppe !== gruppe ? a.gruppe : null;
          gruppe = a.gruppe;
          return (
            <div key={a.schluessel}>
              {kopf && <div className="zv-gruppenlabel">{kopf}</div>}
              <button
                type="button"
                role="option"
                aria-selected={i === aktiv}
                data-i={i}
                className={i === aktiv ? "aktiv" : undefined}
                onMouseEnter={() => setAktiv(i)}
                onClick={() => onWahl(a)}
              >
                <span>{a.name}</span>
                <span className="zv-sub-inline">{a.beispiel || "–"}</span>
              </button>
            </div>
          );
        })}
      </div>
    </div>,
    document.body
  );
}
