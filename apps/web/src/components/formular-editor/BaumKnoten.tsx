import { type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import {
  ausrichtungVon,
  beschriftungSichtbar,
  BAUSTEIN_LABEL,
  bedingungAlsSatz,
  istEingabe,
  type Baustein,
  type FormularDefinition,
} from "@zimmerakte/shared";
import { IGriff, IMehrAktionen, IVerborgen } from "../icons";
import { langesDruecken, type KontextPunkt } from "../KontextMenue";
import { type Ziel } from "./baum";

export function BaumKnoten({
  b,
  definition,
  gewaehlt,
  zug,
  onWaehlen,
  onGriff,
  onGriffTaste,
  onMenue,
}: {
  onMenue: (p: KontextPunkt, schluessel: string) => void;
  b: Baustein;
  definition: FormularDefinition;
  gewaehlt: string | null;
  zug: { schluessel: string; ziel: Ziel | null } | null;
  onWaehlen: (s: string) => void;
  onGriff: (e: ReactPointerEvent<HTMLButtonElement>, b: Baustein) => void;
  onGriffTaste: (e: ReactKeyboardEvent<HTMLButtonElement>, schluessel: string) => void;
}) {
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
  return (
    <li
      className={[
        "zv-fe-knoten",
        b.typ === "abschnitt" ? "zv-fe-knoten-abschnitt" : "",
        zug?.schluessel === b.schluessel ? "zv-fe-gezogen" : "",
        zug?.ziel?.bezug === b.schluessel ? `zv-fe-ziel-${zug.ziel.lage}` : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-fe-knoten={b.schluessel}
      data-fe-abschnitt={b.typ === "abschnitt" ? "1" : undefined}
    >
      <div
        className="zv-fe-zeilen-rahmen"
        data-fe-zeile={b.schluessel}
        data-fe-abschnitt={b.typ === "abschnitt" ? "1" : undefined}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onMenue({ x: e.clientX, y: e.clientY }, b.schluessel);
        }}
      >
        <button
          type="button"
          className={`zv-fe-zeile${gewaehlt === b.schluessel ? " active" : ""}${versteckt ? " zv-fe-zeile-versteckt" : ""}`}
          aria-pressed={gewaehlt === b.schluessel}
          onClick={() => onWaehlen(b.schluessel)}
          {...langesDruecken((p) => onMenue(p, b.schluessel))}
        >
          <span className="zv-fe-typ">{BAUSTEIN_LABEL[b.typ]}</span>
          {/* Im Editor bleibt eine ausgeblendete Beschriftung sichtbar (grau, mit Auge), sonst faende man das Feld nicht wieder. */}
          {versteckt && (
            <span className="zv-fe-versteckt-zeichen" title={b.typ === "abschnitt" ? "Überschrift wird nicht angezeigt" : "Beschriftung wird nicht angezeigt"}>
              <IVerborgen size={14} />
              <span className="zv-sr-only">{b.typ === "abschnitt" ? "Überschrift ausgeblendet:" : "Beschriftung ausgeblendet:"}</span>
            </span>
          )}
          <span className="zv-fe-beschriftung">{b.beschriftung || <em>ohne Beschriftung</em>}</span>
          {merkmale.map((m) => (
            <span key={m} className="zv-pill zv-fe-merkmal">
              {m}
            </span>
          ))}
          {b.sichtbarWenn && <span className="zv-fe-logik">nur wenn {bedingungAlsSatz(definition, b.sichtbarWenn)}</span>}
        </button>
        <button
          type="button"
          className="zv-fe-griff"
          data-fe-griff={b.schluessel}
          aria-label={`${b.beschriftung || BAUSTEIN_LABEL[b.typ]} verschieben (ziehen oder Pfeiltasten)`}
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
          aria-label={`Aktionen für ${b.beschriftung || BAUSTEIN_LABEL[b.typ]}`}
          aria-haspopup="menu"
          title="Aktionen (auch Rechtsklick)"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            onMenue({ x: r.left, y: r.bottom + 2 }, b.schluessel);
          }}
        >
          <IMehrAktionen size={16} />
        </button>
      </div>
      {b.typ === "abschnitt" && (
        <ul className="zv-fe-baum">
          {b.kinder.length === 0 && <li className="zv-fe-leer-abschnitt">Leer. Abschnitt wählen und links Bausteine hinzufügen oder hierher ziehen.</li>}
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
            />
          ))}
        </ul>
      )}
    </li>
  );
}
