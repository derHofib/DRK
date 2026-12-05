import { PDFDocument, PDFFont, PDFPage, rgb } from "pdf-lib";
import { bettePdfSchriftEin } from "../common/pdf-schrift";

/**
 * Die PDFs im DATEV-Paket: ein Beleg je Buchung, ein Kassenbericht je
 * Standortkasse, ein Exportprotokoll. Bewusst schlicht (eine Schrift, keine
 * Traegerfarbe): das sind Buchhaltungsbelege, keine Briefe. Personenangaben
 * kommen bereits nach der Namensregel des Traegers aufbereitet herein --
 * diese Datei sieht nie mehr, als in die ZIP darf.
 */

export const BREITE = 595.28;
const HOEHE = 841.89;
export const RAND = 50;
export const GRAU = rgb(0.42, 0.42, 0.42);
const LINIE = rgb(0.82, 0.82, 0.82);

export function euro(cent: number): string {
  const a = Math.abs(cent);
  const text = `${Math.floor(a / 100)},${String(a % 100).padStart(2, "0")}`.replace(/\B(?=(\d{3})+(?=,))/g, ".");
  return `${cent < 0 ? "−" : ""}${text} €`;
}

export function datumDe(iso: string): string {
  const [j, m, t] = iso.slice(0, 10).split("-");
  return `${t}.${m}.${j}`;
}

export class Blatt {
  seite!: PDFPage;
  y = 0;
  constructor(
    readonly doc: PDFDocument,
    readonly normal: PDFFont,
    readonly fett: PDFFont
  ) {
    this.neueSeite();
  }
  neueSeite() {
    this.seite = this.doc.addPage([BREITE, HOEHE]);
    this.y = HOEHE - RAND;
  }
  platz(h: number) {
    if (this.y - h < RAND) this.neueSeite();
  }
  kuerzen(text: string, f: PDFFont, g: number, max: number): string {
    if (f.widthOfTextAtSize(text, g) <= max) return text;
    let t = text;
    while (t.length > 1 && f.widthOfTextAtSize(`${t}…`, g) > max) t = t.slice(0, -1);
    return `${t}…`;
  }
  text(t: string, x: number, g = 10, f = this.normal, farbe = rgb(0, 0, 0), max = BREITE - RAND - x) {
    this.seite.drawText(this.kuerzen(t, f, g, max), { x, y: this.y, size: g, font: f, color: farbe });
  }
  rechts(t: string, xRechts: number, g = 10, f = this.normal, farbe = rgb(0, 0, 0)) {
    this.seite.drawText(t, { x: xRechts - f.widthOfTextAtSize(t, g), y: this.y, size: g, font: f, color: farbe });
  }
  linie() {
    this.seite.drawLine({ start: { x: RAND, y: this.y }, end: { x: BREITE - RAND, y: this.y }, thickness: 0.5, color: LINIE });
  }
  titel(t: string, unter: string) {
    this.text(t, RAND, 17, this.fett);
    this.y -= 20;
    this.text(unter, RAND, 10, this.normal, GRAU);
    this.y -= 26;
  }
  /** Zweispaltige Angaben "Bezeichnung  Wert". */
  angaben(paare: [string, string][]) {
    for (const [k, v] of paare) {
      this.platz(16);
      this.text(k, RAND, 10, this.normal, GRAU, 140);
      this.text(v, RAND + 150, 10, this.fett);
      this.y -= 17;
    }
  }
  /** Tabelle; Spalten mit "rechts" werden rechtsbuendig an ihrem Ende ausgerichtet. */
  tabelle(spalten: { titel: string; x: number; bis: number; rechts?: boolean }[], zeilen: string[][], grau?: (i: number) => boolean) {
    const kopf = () => {
      for (const s of spalten) {
        if (s.rechts) this.rechts(s.titel, s.bis, 8.5, this.fett, GRAU);
        else this.text(s.titel, s.x, 8.5, this.fett, GRAU, s.bis - s.x);
      }
      this.y -= 6;
      this.linie();
      this.y -= 12;
    };
    this.platz(40);
    kopf();
    zeilen.forEach((z, i) => {
      if (this.y - 13 < RAND) {
        this.neueSeite();
        kopf();
      }
      const farbe = grau?.(i) ? GRAU : rgb(0, 0, 0);
      spalten.forEach((s, j) => {
        if (s.rechts) this.rechts(z[j] ?? "", s.bis, 9, this.normal, farbe);
        else this.text(z[j] ?? "", s.x, 9, this.normal, farbe, s.bis - s.x - 4);
      });
      this.y -= 13;
    });
  }
  fusszeile(text: string) {
    const seiten = this.doc.getPages();
    seiten.forEach((s, i) => {
      s.drawText(text, { x: RAND, y: RAND / 2, size: 7.5, font: this.normal, color: GRAU });
      const z = `Seite ${i + 1} von ${seiten.length}`;
      s.drawText(z, { x: BREITE - RAND - this.normal.widthOfTextAtSize(z, 7.5), y: RAND / 2, size: 7.5, font: this.normal, color: GRAU });
    });
  }
}

export async function neuesBlatt(titel: string): Promise<Blatt> {
  const doc = await PDFDocument.create();
  // Fester Zeitstempel statt "jetzt": dieselben Daten ergeben dieselben Bytes.
  doc.setCreationDate(new Date(0));
  doc.setModificationDate(new Date(0));
  doc.setProducer("hecaso");
  doc.setCreator("hecaso");
  doc.setTitle(titel);
  const { normal, fett } = await bettePdfSchriftEin(doc);
  return new Blatt(doc, normal, fett);
}

// ---------------------------------------------------------------------------

export interface BelegInput {
  traegerName: string;
  belegnummer: string;
  datum: string;
  erfasstAm: string;
  betragCent: number;
  typ: string;
  text: string;
  /** Nach Namensregel aufbereitet, null bei Standortbuchungen. */
  person: string | null;
  standortName: string;
  konto: number;
  gegenkonto: number;
  kost1: string;
  storniert: { am: string; grund: string } | null;
  unterschriftPng: Buffer | null;
  exportNummer: string;
}

export async function belegPdf(b: BelegInput): Promise<Buffer> {
  const blatt = await neuesBlatt(`Beleg ${b.belegnummer}`);
  blatt.titel(`Kassenbeleg ${b.belegnummer}`, `${b.traegerName} · Kasse ${b.standortName}`);
  blatt.angaben([
    ["Datum", datumDe(b.datum)],
    [b.betragCent > 0 ? "Einnahme" : "Ausgabe", euro(Math.abs(b.betragCent))],
    ["Buchungstyp", b.typ],
    ["Text", b.text || "–"],
    ...(b.person ? ([["Klient:in", b.person]] as [string, string][]) : []),
    ["Konto / Gegenkonto", `${b.konto} / ${b.gegenkonto}`],
    ["Kostenstelle", b.kost1 || "–"],
    ["Erfasst am", datumDe(b.erfasstAm)],
  ]);
  if (b.storniert) {
    blatt.y -= 6;
    blatt.text(`Storniert am ${datumDe(b.storniert.am)}: ${b.storniert.grund}`, RAND, 10, blatt.fett);
    blatt.y -= 18;
  }
  if (b.unterschriftPng) {
    blatt.y -= 10;
    blatt.text("Unterschrift bei Auszahlung", RAND, 9, blatt.normal, GRAU);
    blatt.y -= 8;
    try {
      const bild = await blatt.doc.embedPng(b.unterschriftPng);
      const massstab = Math.min(220 / bild.width, 90 / bild.height, 1);
      const w = bild.width * massstab;
      const h = bild.height * massstab;
      blatt.y -= h;
      blatt.seite.drawImage(bild, { x: RAND, y: blatt.y, width: w, height: h });
      blatt.y -= 6;
      blatt.linie();
    } catch {
      // Ein nicht lesbares Bild darf den ganzen Export nicht kippen; der Hash
      // in der Datenbank bleibt der Nachweis.
      blatt.text("(Unterschriftenbild nicht lesbar)", RAND, 9, blatt.normal, GRAU);
    }
  }
  blatt.fusszeile(`Aus dem Kassenbuch von hecaso · DATEV-Export ${b.exportNummer}`);
  return Buffer.from(await blatt.doc.save());
}

// ---------------------------------------------------------------------------

export interface KassenberichtInput {
  traegerName: string;
  standortName: string;
  konto: number;
  kost1: string;
  monatLesbar: string;
  anfangCent: number;
  buchungen: { belegnummer: string; datum: string; text: string; betragCent: number; storniert: boolean }[];
  exportNummer: string;
}

export async function kassenberichtPdf(k: KassenberichtInput): Promise<Buffer> {
  const blatt = await neuesBlatt(`Kassenbericht ${k.standortName}`);
  blatt.titel(`Kassenbericht ${k.monatLesbar}`, `${k.traegerName} · Kasse ${k.standortName} · Konto ${k.konto}${k.kost1 ? ` · Kostenstelle ${k.kost1}` : ""}`);
  let saldo = k.anfangCent;
  let ein = 0;
  let aus = 0;
  const zeilen: string[][] = [["", "", "Anfangsbestand", "", "", euro(saldo)]];
  for (const b of k.buchungen) {
    if (!b.storniert) {
      saldo += b.betragCent;
      if (b.betragCent > 0) ein += b.betragCent;
      else aus -= b.betragCent;
    }
    zeilen.push([
      b.belegnummer,
      datumDe(b.datum),
      b.storniert ? `${b.text} (storniert, nicht gezählt)` : b.text,
      b.betragCent > 0 ? euro(b.betragCent) : "",
      b.betragCent < 0 ? euro(-b.betragCent) : "",
      b.storniert ? "" : euro(saldo),
    ]);
  }
  zeilen.push(["", "", "Endbestand", euro(ein), euro(aus), euro(saldo)]);
  const grau = new Set(k.buchungen.map((b, i) => (b.storniert ? i + 1 : -1)));
  blatt.tabelle(
    [
      { titel: "Beleg", x: RAND, bis: RAND + 62 },
      { titel: "Datum", x: RAND + 62, bis: RAND + 120 },
      { titel: "Text", x: RAND + 120, bis: 345 },
      { titel: "Einnahme", x: 345, bis: 415, rechts: true },
      { titel: "Ausgabe", x: 415, bis: 480, rechts: true },
      { titel: "Bestand", x: 480, bis: BREITE - RAND, rechts: true },
    ],
    zeilen,
    (i) => grau.has(i)
  );
  blatt.fusszeile(`Aus dem Kassenbuch von hecaso · DATEV-Export ${k.exportNummer}`);
  return Buffer.from(await blatt.doc.save());
}

// ---------------------------------------------------------------------------

export interface ProtokollInput {
  traegerName: string;
  exportNummer: string;
  art: string;
  monatLesbar: string;
  erstelltAm: string;
  erstelltVon: string;
  einstellungen: [string, string][];
  uebertragen: { belegnummer: string; datum: string; art: string; konto: number; gegenkonto: number; sollHaben: string; betragCent: number }[];
  ausgelassen: { belegnummer: string; datum: string; grund: string }[];
  stapelHash: string;
  dateien: string[];
}

export async function protokollPdf(p: ProtokollInput): Promise<Buffer> {
  const blatt = await neuesBlatt(`Exportprotokoll ${p.exportNummer}`);
  blatt.titel(`Exportprotokoll ${p.exportNummer}`, `${p.traegerName} · ${p.art} ${p.monatLesbar}`);
  blatt.angaben([
    ["Erstellt", `${p.erstelltAm} von ${p.erstelltVon}`],
    ["Buchungen übertragen", String(p.uebertragen.length)],
    ["Nicht übertragen", String(p.ausgelassen.length)],
    ...p.einstellungen,
    ["SHA-256 Buchungsstapel", p.stapelHash.slice(0, 32)],
    ["", p.stapelHash.slice(32)],
  ]);
  blatt.y -= 10;
  blatt.text("Übertragene Buchungen", RAND, 11, blatt.fett);
  blatt.y -= 18;
  blatt.tabelle(
    [
      { titel: "Beleg", x: RAND, bis: RAND + 70 },
      { titel: "Datum", x: RAND + 70, bis: RAND + 130 },
      { titel: "Art", x: RAND + 130, bis: RAND + 200 },
      { titel: "Konto", x: RAND + 200, bis: RAND + 260 },
      { titel: "Gegenkonto", x: RAND + 260, bis: RAND + 330 },
      { titel: "S/H", x: RAND + 330, bis: RAND + 360 },
      { titel: "Betrag", x: RAND + 360, bis: BREITE - RAND, rechts: true },
    ],
    p.uebertragen.map((u) => [u.belegnummer, datumDe(u.datum), u.art, String(u.konto), String(u.gegenkonto), u.sollHaben, euro(u.betragCent)])
  );
  if (p.ausgelassen.length > 0) {
    blatt.y -= 12;
    blatt.platz(40);
    blatt.text("Nicht übertragen (vor dem Export storniert)", RAND, 11, blatt.fett);
    blatt.y -= 18;
    blatt.tabelle(
      [
        { titel: "Beleg", x: RAND, bis: RAND + 70 },
        { titel: "Datum", x: RAND + 70, bis: RAND + 130 },
        { titel: "Grund", x: RAND + 130, bis: BREITE - RAND },
      ],
      p.ausgelassen.map((a) => [a.belegnummer, datumDe(a.datum), a.grund])
    );
  }
  blatt.y -= 12;
  blatt.platz(30 + 12 * p.dateien.length);
  blatt.text("Inhalt des Pakets", RAND, 11, blatt.fett);
  blatt.y -= 16;
  for (const d of p.dateien) {
    blatt.platz(13);
    blatt.text(d, RAND, 9);
    blatt.y -= 12;
  }
  blatt.fusszeile(`hecaso · DATEV-Export ${p.exportNummer}`);
  return Buffer.from(await blatt.doc.save());
}
