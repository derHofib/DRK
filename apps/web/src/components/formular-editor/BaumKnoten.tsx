import { useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import {
  ausrichtungVon,
  BAUSTEIN_BREITE_SECHSTEL,
  beschriftungSichtbar,
  BAUSTEIN_LABEL,
  bedingungAlsSatz,
  breiteVon,
  DATENQUELLEN,
  istEingabe,
  type Baustein,
  type FormularDefinition,
} from "@zimmerakte/shared";
import { IGriff, IMehrAktionen, INeu, IVerborgen } from "../icons";
import { langesDruecken, type KontextPunkt } from "../KontextMenue";
import { breiteMoeglich, type Ziel } from "./baum";

/** Was beim Ziehen gerade passiert: welcher Baustein (oder ein neuer aus dem Baukasten) wohin. */
export interface Zug {
  schluessel: string;
  ziel: Ziel | null;
  /** Text am Einfuegeschild, z. B. „Skala hier einfügen“. */
  schild: string;
}

export function BaumKnoten({
  b,
  definition,
  gewaehlt,
  zug,
  onWaehlen,
  onGriff,
  onGriffTaste,
  onMenue,
  onPlus,
  onUmbenennen,
}: {
  onMenue: (p: KontextPunkt, schluessel: string) => void;
  b: Baustein;
  definition: FormularDefinition;
  gewaehlt: string | null;
  zug: Zug | null;
  onWaehlen: (s: string) => void;
  onGriff: (e: ReactPointerEvent<HTMLButtonElement>, b: Baustein) => void;
  onGriffTaste: (e: ReactKeyboardEvent<HTMLButtonElement>, schluessel: string) => void;
  /** „+“ an der Unterkante: neuer Baustein an genau dieser Stelle. */
  onPlus: (p: KontextPunkt, ziel: Ziel) => void;
  onUmbenennen: (schluessel: string, beschriftung: string) => void;
}) {
  const [bearbeiten, setBearbeiten] = useState(false);
  const merkmale: string[] = [];
  if (istEingabe(b)) {
    if (b.pflicht === true) merkmale.push("Pflicht");
    else if (b.pflicht) merkmale.push("Pflicht unter Bedingung");
    if (b.vorausfuellen) merkmale.push(b.vorausfuellen.art === "festgehalten" ? "festgehalten" : "vorausgefüllt");
    if (b.intern) merkmale.push("intern");
  }
  if ((istEingabe(b) || b.typ === "berechnung") && b.inTagesberichtListe) merkmale.push("in der Liste");
  if (definition.bezugsdatumFeld === b.schluessel) merkmale.push("Bezugsdatum");
  if (b.typ === "unterschriften") {
    merkmale.push(`${b.plaetze.length} ${b.plaetze.length === 1 ? "Platz" : "Plätze"}`);
    merkmale.push(b.spalten === 1 ? "untereinander" : `${b.spalten} nebeneinander`);
  }
  const versteckt = b.typ !== "hinweis" && !beschriftungSichtbar(b);
  if (ausrichtungVon(b) !== "links") merkmale.push(ausrichtungVon(b) === "mitte" ? "mittig" : "rechts");
  const breite = breiteVon(b);
  if (breite !== "ganz") merkmale.push(breite === "halb" ? "halbe Breite" : "Drittel");
  const abschnitt = b.typ === "abschnitt";
  const ziel = zug?.ziel?.bezug === b.schluessel ? zug.ziel : null;
  const name = b.beschriftung || BAUSTEIN_LABEL[b.typ];

  return (
    <li
      className={[
        "zv-fe-knoten",
        abschnitt ? "zv-fe-knoten-abschnitt" : "",
        zug?.schluessel === b.schluessel ? "zv-fe-gezogen" : "",
        ziel ? `zv-fe-ziel-${ziel.lage}` : "",
      ]
        .filter(Boolean)
        .join(" ")}
      style={{ "--zv-sechstel": BAUSTEIN_BREITE_SECHSTEL[breite] } as CSSProperties}
      data-fe-knoten={b.schluessel}
      data-fe-abschnitt={abschnitt ? "1" : undefined}
    >
      <div
        className="zv-fe-zeilen-rahmen"
        data-fe-zeile={b.schluessel}
        data-fe-abschnitt={abschnitt ? "1" : undefined}
        data-fe-breite={breiteMoeglich(b) ? "1" : undefined}
        data-fe-schild={ziel && zug!.schild ? zug!.schild : undefined}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onMenue({ x: e.clientX, y: e.clientY }, b.schluessel);
        }}
      >
        {bearbeiten ? (
          // Doppelklick auf die Beschriftung aendert sie an Ort und Stelle (Konzept 3.2 E).
          <div className={`zv-fe-zeile active${versteckt ? " zv-fe-zeile-versteckt" : ""}`}>
            <span className="zv-fe-typ">{BAUSTEIN_LABEL[b.typ]}</span>
            <input
              className="zv-fe-direkt"
              aria-label={`Beschriftung von ${name}`}
              defaultValue={b.beschriftung}
              autoFocus
              onFocus={(e) => e.currentTarget.select()}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") {
                  e.currentTarget.value = b.beschriftung;
                  e.currentTarget.blur();
                }
              }}
              onBlur={(e) => {
                const t = e.currentTarget.value.trim();
                setBearbeiten(false);
                // Leer gilt als Abbruch: die Beschriftung ist Pflicht (Fehlermeldungen, Bildschirmleser).
                if (t && t !== b.beschriftung) onUmbenennen(b.schluessel, t);
                requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-fe-zeile="${CSS.escape(b.schluessel)}"] .zv-fe-zeile`)?.focus());
              }}
            />
          </div>
        ) : (
          <button
            type="button"
            className={`zv-fe-zeile${gewaehlt === b.schluessel ? " active" : ""}${versteckt ? " zv-fe-zeile-versteckt" : ""}`}
            aria-pressed={gewaehlt === b.schluessel}
            onClick={() => onWaehlen(b.schluessel)}
            onDoubleClick={(e) => {
              if (b.typ === "hinweis") return;
              if ((e.target as HTMLElement).closest(".zv-fe-beschriftung")) setBearbeiten(true);
            }}
            {...langesDruecken((p) => onMenue(p, b.schluessel))}
          >
            <span className="zv-fe-zeile-kopf">
              {/* Im Editor bleibt eine ausgeblendete Beschriftung sichtbar (grau, mit Auge), sonst faende man das Feld nicht wieder. */}
              {versteckt && (
                <span className="zv-fe-versteckt-zeichen" title={abschnitt ? "Überschrift wird nicht angezeigt" : "Beschriftung wird nicht angezeigt"}>
                  <IVerborgen size={14} />
                  <span className="zv-sr-only">{abschnitt ? "Überschrift ausgeblendet:" : "Beschriftung ausgeblendet:"}</span>
                </span>
              )}
              <span className="zv-fe-beschriftung" title={b.typ === "hinweis" ? undefined : "Doppelklick zum Umbenennen"}>
                {b.beschriftung || <em>ohne Beschriftung</em>}
              </span>
              <span className="zv-fe-typ">{BAUSTEIN_LABEL[b.typ]}</span>
              {merkmale.map((m) => (
                <span key={m} className="zv-pill zv-fe-merkmal">
                  {m}
                </span>
              ))}
            </span>
            {!abschnitt && <Vorschau b={b} />}
            {b.sichtbarWenn && <span className="zv-fe-logik">nur wenn {bedingungAlsSatz(definition, b.sichtbarWenn)}</span>}
          </button>
        )}
        <button
          type="button"
          className="zv-fe-griff"
          data-fe-griff={b.schluessel}
          aria-label={`${name} verschieben (ziehen oder Pfeiltasten)`}
          title="Ziehen zum Verschieben"
          onPointerDown={(e) => onGriff(e, b)}
          onKeyDown={(e) => onGriffTaste(e, b.schluessel)}
          onClick={() => onWaehlen(b.schluessel)}
        >
          <IGriff />
        </button>
        <button
          type="button"
          className="zv-fe-mehr"
          aria-label={`Aktionen für ${name}`}
          aria-haspopup="menu"
          title="Aktionen (auch Rechtsklick)"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            onMenue({ x: r.left, y: r.bottom + 2 }, b.schluessel);
          }}
        >
          <IMehrAktionen size={16} />
        </button>
        {/* Konzept 3.2 D: zwischen zwei Bausteinen ein Plus, ohne Umweg ueber den Baukasten.
            Bei einem Abschnitt gleich unter die Ueberschrift, sonst hinter den Baustein. */}
        <button
          type="button"
          className="zv-fe-plus"
          aria-label={abschnitt ? `Baustein am Anfang von ${name} einfügen` : `Baustein nach ${name} einfügen`}
          aria-haspopup="menu"
          title="Baustein hier einfügen"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            onPlus({ x: r.left, y: r.bottom + 2 }, { bezug: b.schluessel, lage: abschnitt ? "anfang" : "nach" });
          }}
        >
          <INeu size={12} />
        </button>
      </div>
      {abschnitt && (
        <ul className="zv-fe-baum">
          {b.kinder.length === 0 && <li className="zv-fe-leer-abschnitt">Leer. Bausteine links hierher ziehen oder „+“ an der Überschrift.</li>}
          {b.kinder.map((k) => (
            <BaumKnoten
              key={k.schluessel}
              b={k}
              definition={definition}
              gewaehlt={gewaehlt}
              zug={zug}
              onWaehlen={onWaehlen}
              onGriff={onGriff}
              onGriffTaste={onGriffTaste}
              onMenue={onMenue}
              onPlus={onPlus}
              onUmbenennen={onUmbenennen}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/**
 * Das Feld so, wie es beim Ausfuellen aussieht -- nur angedeutet, nicht
 * bedienbar (Konzept 3.1). Bewusst keine echten Eingabefelder: die Zeile ist
 * selbst ein Knopf, und Eingaben darin waeren ungueltiges HTML und fingen
 * Klicks ab. Fuer Bildschirmleser verborgen, der Typ steht schon im Kopf.
 */
function Vorschau({ b }: { b: Baustein }) {
  const inhalt = (() => {
    switch (b.typ) {
      case "hinweis":
        return null;
      case "langtext":
        return <span className="zv-fe-v-feld zv-fe-v-lang" />;
      case "kurztext":
        return <span className="zv-fe-v-feld" />;
      case "zahl":
        return <span className="zv-fe-v-feld zv-fe-v-kurz">{b.einheit ?? ""}</span>;
      case "datum":
        return <span className="zv-fe-v-feld zv-fe-v-kurz">TT.MM.JJJJ</span>;
      case "uhrzeit":
        return <span className="zv-fe-v-feld zv-fe-v-kurz">--:--</span>;
      case "mitarbeitende":
        return <span className="zv-fe-v-feld">Person wählen</span>;
      case "anzeige":
        return <span className="zv-fe-v-text">{DATENQUELLEN[b.quelle]?.label ?? "Wert"} (vorausgefüllt)</span>;
      case "berechnung":
        return <span className="zv-fe-v-text">= berechnet{b.einheit ? ` (${b.einheit})` : ""}</span>;
      case "ja_nein":
        return (
          <span className="zv-fe-v-knoepfe">
            <span className="zv-fe-v-knopf">Ja</span>
            <span className="zv-fe-v-knopf">Nein</span>
          </span>
        );
      case "auswahl":
      case "mehrfachauswahl": {
        const sichtbar = b.optionen.filter((o) => !o.ausgeblendet);
        return (
          <span className={b.typ === "auswahl" ? "zv-fe-v-knoepfe" : "zv-fe-v-haken"}>
            {sichtbar.slice(0, 5).map((o) => (
              <span key={o.wert} className={b.typ === "auswahl" ? "zv-fe-v-knopf" : "zv-fe-v-haken-eintrag"}>
                {o.label}
              </span>
            ))}
            {sichtbar.length > 5 && <span className="zv-fe-v-mehr">+{sichtbar.length - 5}</span>}
          </span>
        );
      }
      case "skala": {
        const stufen = Math.max(0, Math.min(b.max - b.min + 1, 11));
        return (
          <span className="zv-fe-v-knoepfe">
            {Array.from({ length: stufen }, (_, i) => (
              <span key={i} className="zv-fe-v-knopf zv-fe-v-stufe">
                {b.min + i}
              </span>
            ))}
          </span>
        );
      }
      case "unterschriften":
        return (
          <span className="zv-fe-v-unterschriften" style={{ "--zv-spalten": Math.max(1, Math.min(4, b.spalten)) } as CSSProperties}>
            {b.plaetze.map((p) => (
              <span key={p.id} className="zv-fe-v-linie" />
            ))}
          </span>
        );
      default:
        return null;
    }
  })();
  if (!inhalt) return null;
  return (
    <span className="zv-fe-vorschau" aria-hidden="true">
      {inhalt}
    </span>
  );
}
