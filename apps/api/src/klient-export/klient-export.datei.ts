import { PDFDocument, type PDFFont, type PDFPage } from "pdf-lib";
import { bettePdfSchriftEin } from "../common/pdf-schrift";
import { erzeugeZip, type ZipDatei } from "../buchhaltung/zip";
import {
  ContentBuilder,
  GRAU,
  HELLGRAU,
  INHALT_BREITE,
  RAND,
  SEITE_BREITE,
  SEITE_HOEHE,
  euro,
  kuerzen,
  schreibeBelegungen,
  schreibeKassenbuchungen,
  schreibeKontakte,
  schreibeKostenuebernahmen,
  schreibeRechnung,
  schreibeStammdaten,
  schreibeTagesbericht,
  schreibeVerlaufEintrag,
  tocSeitenzahlBerechnen,
  tocZeichnen,
  zeilenUmbruch,
  type ArchivPdfDokument,
} from "../klienten/klient-archiv-pdf";
import type { KlientKontakt, KlientStammdaten } from "../klienten/klient.service";
import type { Bestand } from "./klient-export.daten";
import { deDatum } from "./klient-export.baum";

/**
 * Was beim Export herauskommt (Konzept klienten-export, Abschnitt 4). Ein
 * fehlender Teil (undefined) wurde nicht gewaehlt; ein leerer ([]) wurde
 * gewaehlt, enthaelt im Zeitraum aber nichts -- der Fall tritt nicht auf,
 * weil leere Blaetter nicht waehlbar sind, schadet aber auch nicht.
 */
export interface Auszug {
  kopf: {
    name: string;
    aktenzeichen: string;
    amt: string;
    geburtsdatum: string | null;
    zeitraum: string;
    erstelltAm: string;
    erstelltVon: string;
    anlass: string;
  };
  stammdaten?: KlientStammdaten | null;
  kontakte?: KlientKontakt[];
  unterbringung?: Bestand["belegungen"];
  verlauf?: Bestand["verlauf"];
  tagesberichte?: (Bestand["tagesberichte"][number] & { dokumente: (ArchivPdfDokument & { id: string })[] })[];
  protokolle?: { formularName: string; datum: string; pdf: Uint8Array }[];
  hilfeplan?: Bestand["hilfeplaene"];
  kassenbuch?: Bestand["kassenbuchungen"];
  kostenuebernahmen?: Bestand["kostenuebernahmen"];
  rechnungen?: (Bestand["rechnungen"][number] & { dokument: ArchivPdfDokument | null })[];
  termine?: Bestand["termine"];
  mitAnhaengen: boolean;
}

const VERTRAULICH = "Vertraulich – Sozialdaten";

// ---------------------------------------------------------------------------
// Abschnitte, die es im Aktenauszug (noch) nicht gibt
// ---------------------------------------------------------------------------

function schreibeHilfeplan(b: ContentBuilder, plaene: Bestand["hilfeplaene"]) {
  for (const h of plaene) {
    b.absatz(`Hilfeplan ${deDatum(h.von)} – ${h.bis ? deDatum(h.bis) : "offen"}`, 12, true);
    b.feld("Nächstes Hilfeplangespräch", h.naechstesGespraech ? deDatum(h.naechstesGespraech) : null);
    b.feld("Bemerkung", h.bemerkung);
    b.leerzeile(4);
    if (h.ziele.length === 0) b.absatz("Keine Ziele erfasst.");
    for (const z of h.ziele) {
      const teile = [
        z.fortschritt !== null ? `${z.fortschritt} %` : null,
        z.faelligAm ? `fällig ${deDatum(z.faelligAm)}` : null,
        z.verworfen ? "verworfen" : null,
      ].filter(Boolean);
      b.absatz(`${z.titel}${teile.length ? ` (${teile.join(", ")})` : ""}`, 10, true);
      if (z.beschreibung) b.absatz(z.beschreibung, 9);
      for (const e of z.eintraege) b.absatz(`${deDatum(e.am)} · ${e.fortschritt} %${e.notiz ? ` · ${e.notiz}` : ""}`, 9);
      b.leerzeile(4);
    }
    b.leerzeile();
  }
}

function schreibeTermine(b: ContentBuilder, termine: Bestand["termine"]) {
  b.tabelle(
    [
      { titel: "Datum", breite: 70 },
      { titel: "Uhrzeit", breite: 75 },
      { titel: "Termin", breite: 200 },
      { titel: "Ort", breite: 100 },
      { titel: "Status", breite: 50 },
    ],
    termine.map((t) => [deDatum(t.datum), t.uhrzeit ?? "ganztägig", t.titel, t.ort ?? "–", t.abgesagt ? "abgesagt" : ""])
  );
}

/** Kassenbuch mit Summen: wer nach einer Woche fragt, fragt meist nach dem Ergebnis. */
function schreibeKassenbuch(b: ContentBuilder, buchungen: Bestand["kassenbuchungen"]) {
  schreibeKassenbuchungen(b, buchungen.map((k) => ({ ...k, datum: deDatum(k.datum) })));
  const gueltig = buchungen.filter((k) => !k.storniert);
  const ein = gueltig.filter((k) => k.richtung === "einzahlung").reduce((s, k) => s + k.betragCent, 0);
  const aus = gueltig.filter((k) => k.richtung === "auszahlung").reduce((s, k) => s + k.betragCent, 0);
  b.absatz(`Einzahlungen ${euro(ein)} · Auszahlungen ${euro(aus)} · Saldo im Zeitraum ${ein - aus < 0 ? "−" : ""}${euro(Math.abs(ein - aus))}`, 9, true);
  b.absatz("Stornierte Buchungen sind aufgeführt, aber nicht mitgerechnet.", 8);
}

const belegungenDe = (l: Bestand["belegungen"]) =>
  l.map((x) => ({ ...x, einzug: deDatum(x.einzug), auszug: x.auszug ? deDatum(x.auszug) : null }));
const kuDe = (l: Bestand["kostenuebernahmen"]) => l.map((x) => ({ ...x, von: deDatum(x.von), bis: x.bis ? deDatum(x.bis) : null }));

// ---------------------------------------------------------------------------
// Rahmen: Deckblatt, Fusszeile
// ---------------------------------------------------------------------------

function deckblattZeichnen(seite: PDFPage, font: PDFFont, fett: PDFFont, kopf: Auszug["kopf"], untertitel: string) {
  let y = SEITE_HOEHE - 100;
  seite.drawText("Aktenauszug", { x: RAND, y, size: 13, font, color: GRAU });
  y -= 30;
  seite.drawText(kuerzen(kopf.name, fett, 24, INHALT_BREITE), { x: RAND, y, size: 24, font: fett });
  y -= 22;
  seite.drawText(untertitel, { x: RAND, y, size: 11, font, color: GRAU });
  y -= 40;
  const zeile = (label: string, wert: string | null) => {
    if (!wert) return;
    seite.drawText(label, { x: RAND, y, size: 10.5, font, color: GRAU });
    const zeilen = zeilenUmbruch(wert, font, 10.5, INHALT_BREITE - 130);
    for (const z of zeilen) {
      seite.drawText(z, { x: RAND + 130, y, size: 10.5, font });
      y -= 15;
    }
    seite.drawLine({ start: { x: RAND, y: y + 9 }, end: { x: SEITE_BREITE - RAND, y: y + 9 }, thickness: 0.4, color: HELLGRAU });
    y -= 6;
  };
  zeile("Aktenzeichen", kopf.aktenzeichen);
  zeile("Amt", kopf.amt);
  zeile("Geburtsdatum", kopf.geburtsdatum ? deDatum(kopf.geburtsdatum) : null);
  zeile("Zeitraum", kopf.zeitraum);
  zeile("Erstellt", kopf.erstelltAm);
  zeile("Erstellt von", kopf.erstelltVon);
  zeile("Anlass", kopf.anlass);
  return y;
}

function vertraulichZeichnen(seite: PDFPage, font: PDFFont) {
  let y = 130;
  seite.drawLine({ start: { x: RAND, y: y + 20 }, end: { x: SEITE_BREITE - RAND, y: y + 20 }, thickness: 0.5, color: HELLGRAU });
  for (const zl of zeilenUmbruch(
    "Vertraulich — enthält besondere Kategorien personenbezogener Daten (Art. 9 DSGVO, Sozialdaten nach SGB X). " +
      "Nur für den genannten Anlass bestimmt. Bitte nur verschlüsselt weitergeben und nach Gebrauch löschen.",
    font,
    9,
    INHALT_BREITE
  )) {
    seite.drawText(zl, { x: RAND, y, size: 9, font, color: GRAU });
    y -= 13;
  }
}

/**
 * Fusszeile auf jede eigene Seite: Name, Aktenzeichen, Vertraulich-Hinweis
 * und Seitenzahl. Ein einzelnes Blatt aus einem Stapel muss sich ohne
 * Deckblatt zuordnen lassen. Fremde Seiten (Protokoll-Exporte, Anhaenge)
 * bleiben unberuehrt; sie haben ihre eigene Gestaltung.
 */
function fusszeilen(doc: PDFDocument, font: PDFFont, kopf: Auszug["kopf"], fremd: Set<number>) {
  const seiten = doc.getPages();
  const links = kuerzen(`${kopf.name} · ${kopf.aktenzeichen} · ${VERTRAULICH}`, font, 8, INHALT_BREITE - 70);
  seiten.forEach((seite, i) => {
    if (fremd.has(i)) return;
    seite.drawText(links, { x: RAND, y: 26, size: 8, font, color: GRAU });
    const rechts = `Seite ${i + 1} von ${seiten.length}`;
    seite.drawText(rechts, { x: SEITE_BREITE - RAND - font.widthOfTextAtSize(rechts, 8), y: 26, size: 8, font, color: GRAU });
  });
}

/** Haengt fremde PDF-Seiten an (Protokoll-Exporte) und merkt sie als fremd. */
async function fremdesPdfAnhaengen(b: ContentBuilder, pdf: Uint8Array) {
  const quelle = await PDFDocument.load(pdf);
  for (const seite of await b.doc.copyPages(quelle, quelle.getPageIndices())) {
    b.doc.addPage(seite);
    b.fremdeSeiten.add(b.doc.getPageCount() - 1);
  }
  b.neueSeite();
}

/** Leere Schlussseite, die ContentBuilder nach einem Seitenwechsel stehen laesst, entfernen. */
function leereLetzteSeiteEntfernen(b: ContentBuilder) {
  if (b.doc.getPageCount() > 1 && b.leer) b.doc.removePage(b.doc.getPageCount() - 1);
}

// ---------------------------------------------------------------------------
// Eine PDF-Datei
// ---------------------------------------------------------------------------

type Kapitel = { titel: string; schreiben: (b: ContentBuilder, nummer: string) => Promise<void> | void };

/** Die gewaehlten Teile in Baumreihenfolge; jedes Kapitel kennt seinen Titel und weiss, wie es sich schreibt. */
function kapitelListe(a: Auszug): Kapitel[] {
  const k: Kapitel[] = [];
  const stammTeile: Kapitel[] = [];
  if (a.stammdaten !== undefined) stammTeile.push({ titel: "Stammdaten", schreiben: (b) => schreibeStammdaten(b, a.stammdaten!) });
  if (a.kontakte) stammTeile.push({ titel: "Kontakte", schreiben: (b) => schreibeKontakte(b, a.kontakte!) });
  if (a.unterbringung) stammTeile.push({ titel: "Unterbringung", schreiben: (b) => schreibeBelegungen(b, belegungenDe(a.unterbringung!)) });
  if (stammTeile.length) k.push(unterkapitel("Stammdaten und Kontakte", stammTeile));
  if (a.verlauf) k.push({ titel: "Verlauf", schreiben: (b) => a.verlauf!.forEach((e) => schreibeVerlaufEintrag(b, e)) });
  if (a.tagesberichte) {
    k.push({
      titel: "Tagesberichte",
      schreiben: async (b) => {
        for (const t of a.tagesberichte!) await schreibeTagesbericht(b, { ...t, datum: deDatum(t.datum) }, a.mitAnhaengen);
      },
    });
  }
  if (a.protokolle) {
    k.push({
      titel: "Protokolle",
      schreiben: async (b) => {
        b.absatz(`${a.protokolle!.length} Protokoll(e), jeweils im Design ihres PDF-Exports auf den folgenden Seiten.`, 9);
        for (const p of a.protokolle!) b.absatz(`${deDatum(p.datum)} · ${p.formularName}`, 9);
        for (const p of a.protokolle!) await fremdesPdfAnhaengen(b, p.pdf);
      },
    });
  }
  if (a.hilfeplan) k.push({ titel: "Hilfeplan", schreiben: (b) => schreibeHilfeplan(b, a.hilfeplan!) });
  const finanzTeile: Kapitel[] = [];
  if (a.kassenbuch) finanzTeile.push({ titel: "Kassenbuch", schreiben: (b) => schreibeKassenbuch(b, a.kassenbuch!) });
  if (a.kostenuebernahmen) finanzTeile.push({ titel: "Kostenübernahmen", schreiben: (b) => schreibeKostenuebernahmen(b, kuDe(a.kostenuebernahmen!)) });
  if (a.rechnungen) {
    finanzTeile.push({
      titel: "Rechnungen",
      schreiben: async (b) => {
        for (const r of a.rechnungen!) await schreibeRechnung(b, { ...r, datum: deDatum(r.datum) }, a.mitAnhaengen);
      },
    });
  }
  if (finanzTeile.length) k.push(unterkapitel("Finanzen", finanzTeile));
  if (a.termine) k.push({ titel: "Termine", schreiben: (b) => schreibeTermine(b, a.termine!) });
  return k;
}

function unterkapitel(titel: string, teile: Kapitel[]): Kapitel {
  return {
    titel,
    schreiben: async (b, nummer) => {
      for (const [i, t] of teile.entries()) {
        b.kapitel(`${nummer}.${i + 1} ${t.titel}`, 2);
        await t.schreiben(b, `${nummer}.${i + 1}`);
      }
    },
  };
}

export async function gesamtPdfErzeugen(a: Auszug): Promise<Buffer> {
  const b = await ContentBuilder.erstellen();
  for (const [i, kap] of kapitelListe(a).entries()) {
    b.kapitel(`${i + 1}. ${kap.titel}`);
    await kap.schreiben(b, String(i + 1));
  }
  leereLetzteSeiteEntfernen(b);

  const doc = await PDFDocument.create();
  const { normal: font, fett } = await bettePdfSchriftEin(doc);
  doc.setTitle(`Aktenauszug ${a.kopf.name}`);
  const deckblatt = doc.addPage([SEITE_BREITE, SEITE_HOEHE]);
  deckblattZeichnen(deckblatt, font, fett, a.kopf, a.kopf.zeitraum);
  vertraulichZeichnen(deckblatt, font);
  const tocAnzahl = tocSeitenzahlBerechnen(b.toc.length);
  const tocSeiten = Array.from({ length: tocAnzahl }, () => doc.addPage([SEITE_BREITE, SEITE_HOEHE]));
  for (const seite of await doc.copyPages(b.doc, b.doc.getPageIndices())) doc.addPage(seite);
  tocZeichnen(tocSeiten, font, fett, b.toc, 1 + tocAnzahl);
  const versatz = 1 + tocAnzahl;
  fusszeilen(doc, font, a.kopf, new Set([...b.fremdeSeiten].map((i) => i + versatz)));
  return Buffer.from(await doc.save());
}

// ---------------------------------------------------------------------------
// ZIP-Ordner
// ---------------------------------------------------------------------------

/** Ein PDF mit einem einzigen Abschnitt; die Ueberschrift nennt Person und Zeitraum. */
async function einzelPdf(kopf: Auszug["kopf"], titel: string, schreiben: (b: ContentBuilder) => Promise<void> | void): Promise<Buffer> {
  const b = await ContentBuilder.erstellen();
  b.kapitel(titel);
  b.absatz(`${kopf.name} · ${kopf.aktenzeichen} · ${kopf.zeitraum}`, 9);
  b.leerzeile(6);
  await schreiben(b);
  leereLetzteSeiteEntfernen(b);
  b.doc.setTitle(`${titel} – ${kopf.name}`);
  fusszeilen(b.doc, b.font, kopf, b.fremdeSeiten);
  return Buffer.from(await b.doc.save());
}

/** Zeichen, die Windows, macOS oder ein ZIP-Pfad nicht vertragen, raus. */
export function dateiname(roh: string): string {
  return (
    roh
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120) || "Datei"
  );
}

function eindeutig(vergeben: Set<string>, pfad: string): string {
  if (!vergeben.has(pfad)) {
    vergeben.add(pfad);
    return pfad;
  }
  const punkt = pfad.lastIndexOf(".");
  const [stamm, endung] = punkt > pfad.lastIndexOf("/") ? [pfad.slice(0, punkt), pfad.slice(punkt)] : [pfad, ""];
  for (let n = 2; ; n++) {
    const kandidat = `${stamm} (${n})${endung}`;
    if (!vergeben.has(kandidat)) {
      vergeben.add(kandidat);
      return kandidat;
    }
  }
}

export async function zipErzeugen(a: Auszug, wurzel: string, zeitpunkt: Date): Promise<Buffer> {
  const dateien: ZipDatei[] = [];
  const vergeben = new Set<string>();
  const hinzu = (pfad: string, inhalt: Buffer) => dateien.push({ name: eindeutig(vergeben, `${wurzel}/${pfad}`), inhalt });
  let nr = 0;
  const nummer = () => String(++nr).padStart(2, "0");

  const stammTeile = [a.stammdaten !== undefined, !!a.kontakte, !!a.unterbringung].some(Boolean);
  if (stammTeile) {
    hinzu(
      `${nummer()} Stammdaten und Kontakte.pdf`,
      await einzelPdf(a.kopf, "Stammdaten und Kontakte", (b) => {
        if (a.stammdaten !== undefined) {
          b.kapitel("Stammdaten", 2);
          schreibeStammdaten(b, a.stammdaten);
        }
        if (a.kontakte) {
          b.kapitel("Kontakte", 2);
          schreibeKontakte(b, a.kontakte);
        }
        if (a.unterbringung) {
          b.kapitel("Unterbringung", 2);
          schreibeBelegungen(b, belegungenDe(a.unterbringung));
        }
      })
    );
  }
  if (a.verlauf) {
    hinzu(`${nummer()} Verlauf.pdf`, await einzelPdf(a.kopf, "Verlauf", (b) => a.verlauf!.forEach((e) => schreibeVerlaufEintrag(b, e))));
  }
  if (a.tagesberichte || a.protokolle) {
    const ordner = `${nummer()} Dokumentation`;
    for (const t of a.tagesberichte ?? []) {
      hinzu(
        `${ordner}/Tagesberichte/${t.datum} Tagesbericht.pdf`,
        await einzelPdf(a.kopf, `Tagesbericht ${deDatum(t.datum)}`, (b) => schreibeTagesbericht(b, { ...t, datum: deDatum(t.datum) }, false))
      );
      if (a.mitAnhaengen) for (const d of t.dokumente) hinzu(`${ordner}/Anhänge/${t.datum} ${dateiname(d.dateiname)}`, d.inhalt);
    }
    for (const p of a.protokolle ?? []) {
      hinzu(`${ordner}/Protokolle/${p.datum} ${dateiname(p.formularName)}.pdf`, Buffer.from(p.pdf));
    }
  }
  if (a.hilfeplan) hinzu(`${nummer()} Hilfeplan.pdf`, await einzelPdf(a.kopf, "Hilfeplan", (b) => schreibeHilfeplan(b, a.hilfeplan!)));
  if (a.kassenbuch || a.kostenuebernahmen || a.rechnungen) {
    const ordner = `${nummer()} Finanzen`;
    if (a.kassenbuch) hinzu(`${ordner}/Kassenbuch.pdf`, await einzelPdf(a.kopf, "Kassenbuch", (b) => schreibeKassenbuch(b, a.kassenbuch!)));
    if (a.kostenuebernahmen) {
      hinzu(`${ordner}/Kostenübernahmen.pdf`, await einzelPdf(a.kopf, "Kostenübernahmen", (b) => schreibeKostenuebernahmen(b, kuDe(a.kostenuebernahmen!))));
    }
    for (const r of a.rechnungen ?? []) {
      hinzu(
        `${ordner}/Rechnungen/${r.datum} Rechnung.pdf`,
        await einzelPdf(a.kopf, `Rechnung ${deDatum(r.datum)}`, (b) => schreibeRechnung(b, { ...r, datum: deDatum(r.datum) }, false))
      );
      if (a.mitAnhaengen && r.dokument) hinzu(`${ordner}/Rechnungen/${r.datum} Beleg ${dateiname(r.dokument.dateiname)}`, r.dokument.inhalt);
    }
  }
  if (a.termine) hinzu(`${nummer()} Termine.pdf`, await einzelPdf(a.kopf, "Termine", (b) => schreibeTermine(b, a.termine!)));

  // Deckblatt mit Dateiliste zuletzt gebaut (es listet die anderen), aber
  // als "00" vorne einsortiert.
  const liste = dateien.map((d) => d.name.slice(wurzel.length + 1));
  const deckblatt = await deckblattMitListe(a.kopf, liste);
  return erzeugeZip([{ name: `${wurzel}/00 Deckblatt.pdf`, inhalt: deckblatt }, ...dateien], zeitpunkt);
}

async function deckblattMitListe(kopf: Auszug["kopf"], liste: string[]): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const { normal: font, fett } = await bettePdfSchriftEin(doc);
  doc.setTitle(`Aktenauszug ${kopf.name}`);
  const seite = doc.addPage([SEITE_BREITE, SEITE_HOEHE]);
  let y = deckblattZeichnen(seite, font, fett, kopf, kopf.zeitraum) - 20;
  let aktuelle = seite;
  aktuelle.drawText(`Inhalt (${liste.length} Dateien)`, { x: RAND, y, size: 12, font: fett });
  y -= 20;
  for (const name of liste) {
    if (y < (aktuelle === seite ? 170 : RAND + 20)) {
      aktuelle = doc.addPage([SEITE_BREITE, SEITE_HOEHE]);
      y = SEITE_HOEHE - RAND;
    }
    aktuelle.drawText(kuerzen(name, font, 9.5, INHALT_BREITE), { x: RAND, y, size: 9.5, font });
    y -= 14;
  }
  vertraulichZeichnen(seite, font);
  fusszeilen(doc, font, kopf, new Set());
  return Buffer.from(await doc.save());
}
