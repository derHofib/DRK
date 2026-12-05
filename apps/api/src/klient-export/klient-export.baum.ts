import type { KlientExportKnotenDto } from "@zimmerakte/shared";
import type { Bestand } from "./klient-export.daten";

export const BEREICHE = [
  "stammdaten",
  "kontakte",
  "unterbringung",
  "verlauf",
  "tagesberichte",
  "protokolle",
  "hilfeplan",
  "kassenbuch",
  "kostenuebernahmen",
  "rechnungen",
  "termine",
] as const;
export type Bereich = (typeof BEREICHE)[number];

const WOCHENTAG = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
const MONAT = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

/** UTC-Mittag statt lokaler Mitternacht: kein Tagessprung durch Zeitzone oder Sommerzeit. */
function tag(iso: string): Date {
  return new Date(`${iso}T12:00:00Z`);
}
function isoAus(d: Date): string {
  return d.toISOString().slice(0, 10);
}
export function deDatum(iso: string): string {
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
}
function deKurz(iso: string): string {
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.`;
}
function mitWochentag(iso: string, jahr: boolean): string {
  return `${WOCHENTAG[tag(iso).getUTCDay()]} ${jahr ? deDatum(iso) : deKurz(iso)}`;
}

/** ISO-Kalenderwoche (Montag als Wochenbeginn, Woche 1 enthaelt den 4. Januar). */
export function isoWoche(iso: string): { jahr: number; woche: number; montag: string } {
  const d = tag(iso);
  const wt = (d.getUTCDay() + 6) % 7;
  const montag = new Date(d.getTime() - wt * 86400000);
  const donnerstag = new Date(montag.getTime() + 3 * 86400000);
  const jahr = donnerstag.getUTCFullYear();
  const ersterJan = Date.UTC(jahr, 0, 1, 12);
  const woche = 1 + Math.floor((donnerstag.getTime() - ersterJan) / (7 * 86400000));
  return { jahr, woche, montag: isoAus(montag) };
}

function tageZwischen(von: string, bis: string): number {
  return Math.round((tag(bis).getTime() - tag(von).getTime()) / 86400000) + 1;
}

function blatt(schluessel: string, titel: string, anzahl: number, extra: Partial<KlientExportKnotenDto> = {}): KlientExportKnotenDto {
  return { schluessel, titel, zusatz: null, anzahl, anhaenge: 0, standardAus: false, exporte: null, kinder: null, ...extra };
}
function ordner(schluessel: string, titel: string, kinder: KlientExportKnotenDto[], extra: Partial<KlientExportKnotenDto> = {}): KlientExportKnotenDto {
  return {
    schluessel,
    titel,
    zusatz: null,
    anzahl: kinder.reduce((s, k) => s + k.anzahl, 0),
    anhaenge: kinder.reduce((s, k) => s + k.anhaenge, 0),
    standardAus: kinder.length > 0 && kinder.every((k) => k.standardAus),
    exporte: null,
    kinder,
    ...extra,
  };
}

/**
 * Gruppiert Dokumente fuer den Baum: eine Woche flach, bis etwa ein Quartal
 * nach Kalenderwoche, darueber (und fuer die ganze Akte) nach Monat -- damit
 * kein Ordner hunderte Zeilen hat (Konzept, Abschnitt 3).
 */
function gruppieren(
  praefix: string,
  dokumente: { datum: string; knoten: KlientExportKnotenDto }[],
  von: string | null,
  bis: string | null
): KlientExportKnotenDto[] {
  const tage = von && bis ? tageZwischen(von, bis) : Infinity;
  if (tage <= 7) return dokumente.map((d) => d.knoten);
  const gruppen = new Map<string, { titel: string; knoten: KlientExportKnotenDto[] }>();
  for (const d of dokumente) {
    let schluessel: string;
    let titel: string;
    if (tage <= 92) {
      const w = isoWoche(d.datum);
      const sonntag = isoAus(new Date(tag(w.montag).getTime() + 6 * 86400000));
      schluessel = `${w.jahr}-W${String(w.woche).padStart(2, "0")}`;
      titel = `KW ${w.woche} · ${deKurz(w.montag)}–${deKurz(sonntag)}`;
    } else {
      schluessel = d.datum.slice(0, 7);
      titel = `${MONAT[Number(d.datum.slice(5, 7)) - 1]} ${d.datum.slice(0, 4)}`;
    }
    const g = gruppen.get(schluessel) ?? { titel, knoten: [] };
    g.knoten.push(d.knoten);
    gruppen.set(schluessel, g);
  }
  return [...gruppen.entries()].map(([s, g]) => ordner(`ordner:${praefix}:${s}`, g.titel, g.knoten));
}

/**
 * Der Auswahlbaum. Bereiche ohne Leserecht fehlen ganz -- der Export kann nie
 * mehr zeigen als die Akte selbst. Leere Bereiche bleiben stehen (anzahl 0),
 * damit man sieht, dass im Zeitraum wirklich nichts war.
 */
export function baumBauen(
  b: Bestand,
  von: string | null,
  bis: string | null,
  darf: Record<Bereich, boolean>
): KlientExportKnotenDto[] {
  const baum: KlientExportKnotenDto[] = [];
  const mehrereJahre = !von || !bis || von.slice(0, 4) !== bis.slice(0, 4);

  baum.push(
    ordner(
      "ordner:akte",
      "Stammdaten & Kontakte",
      [
        blatt("bereich:stammdaten", "Stammdaten", 1),
        blatt("bereich:kontakte", "Kontakte", b.kontakte.length),
        blatt("bereich:unterbringung", "Unterbringung", b.belegungen.length),
      ],
      { zusatz: "Stand heute" }
    )
  );

  if (darf.verlauf) baum.push(blatt("bereich:verlauf", "Verlauf", b.verlauf.length));

  const doku: KlientExportKnotenDto[] = [];
  if (darf.tagesberichte) {
    const knoten = b.tagesberichte.map((t) => ({
      datum: t.datum,
      knoten: blatt(`tagesbericht:${t.id}`, mitWochentag(t.datum, mehrereJahre), 1, {
        zusatz: t.autorName,
        anhaenge: t.anhaenge.length,
      }),
    }));
    doku.push(ordner("ordner:tagesberichte", "Tagesberichte", gruppieren("tb", knoten, von, bis)));
  }
  if (darf.protokolle) {
    const jeFormular = new Map<string, { name: string; knoten: KlientExportKnotenDto[] }>();
    for (const p of b.protokolle) {
      const f = jeFormular.get(p.formularId) ?? { name: p.formularName, knoten: [] };
      f.knoten.push(blatt(`protokoll:${p.id}`, mitWochentag(p.datum, true), 1, { zusatz: p.autorName }));
      jeFormular.set(p.formularId, f);
    }
    doku.push(
      ordner(
        "ordner:protokolle",
        "Protokolle",
        [...jeFormular.entries()].map(([id, f]) =>
          ordner(`formular:${id}`, f.name, f.knoten, { exporte: b.formularExporte.get(id) ?? [] })
        )
      )
    );
  }
  if (doku.length > 0) baum.push(ordner("ordner:dokumentation", "Dokumentation", doku));

  baum.push(blatt("bereich:hilfeplan", "Hilfeplan", b.hilfeplaene.length));

  const finanzen: KlientExportKnotenDto[] = [];
  if (darf.kassenbuch) finanzen.push(blatt("bereich:kassenbuch", "Kassenbuch", b.kassenbuchungen.length, { zusatz: "Buchungen" }));
  if (darf.kostenuebernahmen) finanzen.push(blatt("bereich:kostenuebernahmen", "Kostenübernahmen", b.kostenuebernahmen.length));
  if (darf.rechnungen) {
    finanzen.push(
      ordner(
        "ordner:rechnungen",
        "Rechnungen",
        b.rechnungen.map((r) =>
          blatt(`rechnung:${r.id}`, `${deDatum(r.datum)} · ${(r.betragCent / 100).toFixed(2).replace(".", ",")} €`, 1, {
            zusatz: r.status,
            anhaenge: r.beleg ? 1 : 0,
          })
        )
      )
    );
  }
  if (finanzen.length > 0) baum.push(ordner("ordner:finanzen", "Finanzen", finanzen));

  // Termine standardmaessig abgewaehlt: sie stehen im Kalender, nicht in der
  // Akte, und fuer eine Anfrage vom Amt sind sie selten gemeint.
  baum.push(blatt("bereich:termine", "Termine", b.termine.length, { standardAus: true }));

  return baum;
}

/** Alle Blaetter des Baums nach Schluessel. */
export function blaetter(baum: KlientExportKnotenDto[]): Map<string, KlientExportKnotenDto> {
  const ergebnis = new Map<string, KlientExportKnotenDto>();
  const gehe = (knoten: KlientExportKnotenDto[]) => {
    for (const k of knoten) {
      if (k.kinder) gehe(k.kinder);
      else ergebnis.set(k.schluessel, k);
    }
  };
  gehe(baum);
  return ergebnis;
}

/** "tagesbericht:<id>" -> "tagesberichte", "bereich:kassenbuch" -> "kassenbuch". */
export function bereichVon(schluessel: string): Bereich {
  const [art, rest] = schluessel.split(":");
  if (art === "tagesbericht") return "tagesberichte";
  if (art === "protokoll") return "protokolle";
  if (art === "rechnung") return "rechnungen";
  return rest as Bereich;
}
