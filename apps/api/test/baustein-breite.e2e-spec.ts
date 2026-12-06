/**
 * Breite Halb/Drittel (Konzept formular-editor-neu 3.4, Stufe 2, 06.12.2026).
 *
 * Gemessen am fertigen PDF: Werte halber Felder stehen auf derselben Hoehe,
 * der zweite beginnt etwa in der Mitte der Satzbreite; Drittel teilen sie in
 * drei. Im Stil "liste" wirkt die Breite bewusst nicht (dort steht links die
 * Beschriftungsspalte).
 */
import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream, type PDFRef } from "pdf-lib";
import {
  breiteVon,
  formularVergleich,
  inZeilen,
  pdfGestaltungVorgabe,
  pruefeDefinition,
  type Baustein,
  type FormularDefinition,
  type PdfFeldstil,
} from "@zimmerakte/shared";
import { pdfExportRendern, type PdfRenderEingabe } from "../src/pdf-export/pdf-export-render";

type Breite = "halb" | "drittel" | undefined;

function definition(breiten: Breite[]): FormularDefinition {
  return {
    bausteine: breiten.map((breite, i) => ({ typ: "kurztext", schluessel: `f${i}`, beschriftung: `Feld ${i}`, ...(breite ? { breite } : {}) }) as Baustein),
  };
}

function eingabe(def: FormularDefinition, feldstil: PdfFeldstil): PdfRenderEingabe {
  const werte: Record<string, string> = {};
  def.bausteine.forEach((b, i) => (werte[b.schluessel] = `W${i}`));
  return {
    gestaltung: { ...pdfGestaltungVorgabe("akte"), feldstil },
    zielgruppe: "intern",
    traegerfarbe: "#c00000",
    logo: null,
    formular: { name: "Hausbesuch", version: 1, definition: def },
    werte,
    anzeige: {},
    personen: {},
    platzhalter: {},
    empfaenger: null,
  };
}

/** Lage jedes Textes auf Seite 1, mit Klartext (die Schrift ist als Teilmenge eingebettet: Glyphen-IDs, daher ueber die Laenge). */
async function texte(bytes: Uint8Array): Promise<{ x: number; y: number; hex: string }[]> {
  const doc = await PDFDocument.load(bytes);
  const inhalt = doc.getPage(0).node.Contents();
  const stroeme = inhalt instanceof PDFArray ? inhalt.asArray().map((r) => doc.context.lookup(r as PDFRef)) : [inhalt];
  let roh = "";
  for (const s of stroeme) {
    if (s instanceof PDFRawStream) roh += Buffer.from(decodePDFRawStream(s).decode()).toString("latin1");
    else if (s) roh += Buffer.from((s as unknown as { getContents(): Uint8Array }).getContents()).toString("latin1");
  }
  return [...roh.matchAll(/1 0 0 1 (-?[\d.]+) (-?[\d.]+) Tm\s+<([0-9A-Fa-f]+)> Tj/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]), hex: m[3] }));
}

/** Werte "W0", "W1" ... sind die einzigen Texte mit 2 Zeichen (4 Hex je Glyphe). */
async function wertLagen(def: FormularDefinition, stil: PdfFeldstil) {
  const t = await texte(await pdfExportRendern(eingabe(def, stil)));
  const werte = t.filter((x) => x.hex.length === 8 && x.y > 100);
  // Satzbreite aus dem linken Rand (fruehester Text) und symmetrischen Raendern (A4: 595,28 pt).
  const rand = Math.min(...t.map((x) => x.x));
  return Object.assign(werte, { satz: 595.28 - 2 * rand });
}

describe("Breite Halb/Drittel", () => {
  it("inZeilen fuellt Zeilen bis 6 Sechstel, Ganz steht allein", () => {
    const def = definition(["halb", "halb", "drittel", "drittel", "drittel", undefined, "halb", "drittel", "drittel"]);
    expect(inZeilen(def.bausteine).map((z) => z.map((b) => b.schluessel).join("+"))).toEqual(["f0+f1", "f2+f3+f4", "f5", "f6+f7", "f8"]);
  });

  it("ausgerichtete Bausteine, Abschnitte und Unterschriften sind immer ganz", () => {
    expect(breiteVon({ typ: "kurztext", breite: "halb", ausrichtung: "mitte" })).toBe("ganz");
    expect(breiteVon({ typ: "abschnitt", breite: "halb" })).toBe("ganz");
    expect(breiteVon({ typ: "kurztext", breite: "drittel" })).toBe("drittel");
    expect(breiteVon({ typ: "kurztext", breite: "viertel" as never })).toBe("ganz");
  });

  it.each(["kaesten", "kompakt"] as PdfFeldstil[])("zwei halbe Felder stehen nebeneinander, drei Drittel ebenso (%s)", async (stil) => {
    const halb = await wertLagen(definition(["halb", "halb"]), stil);
    expect(halb).toHaveLength(2);
    expect(Math.abs(halb[0].y - halb[1].y)).toBeLessThan(0.5);
    const satz = halb.satz;
    expect(halb[1].x - halb[0].x).toBeGreaterThan(satz * 0.45);
    expect(halb[1].x - halb[0].x).toBeLessThan(satz * 0.6);

    const drittel = await wertLagen(definition(["drittel", "drittel", "drittel"]), stil);
    expect(drittel).toHaveLength(3);
    expect(new Set(drittel.map((d) => Math.round(d.y))).size).toBe(1);
    const abstand = drittel[1].x - drittel[0].x;
    expect(abstand).toBeGreaterThan(satz * 0.28);
    expect(abstand).toBeLessThan(satz * 0.4);
    expect(Math.abs(drittel[2].x - drittel[1].x - abstand)).toBeLessThan(1);
  });

  it("ein halbes Feld vor einem ganzen bleibt allein (keine automatische Paarung mehr)", async () => {
    // Ohne Breite paart "kaesten" zwei kurze Felder automatisch (Stand vor Stufe 2) ...
    const alt = await wertLagen(definition([undefined, undefined]), "kaesten");
    expect(Math.abs(alt[0].y - alt[1].y)).toBeLessThan(0.5);
    // ... mit gesetzter Breite gilt sie: halb + ganz = zwei Zeilen.
    const neu = await wertLagen(definition(["halb", undefined]), "kaesten");
    expect(Math.abs(neu[0].y - neu[1].y)).toBeGreaterThan(5);
  });

  it("im Stil Liste wirkt die Breite nicht", async () => {
    const l = await wertLagen(definition(["halb", "halb"]), "liste");
    expect(l).toHaveLength(2);
    expect(Math.abs(l[0].y - l[1].y)).toBeGreaterThan(5);
    expect(Math.abs(l[0].x - l[1].x)).toBeLessThan(0.5);
  });

  it("die Definition kennt nur halb/drittel, nicht an Abschnitten; der Vergleich nennt die Aenderung", () => {
    expect(pruefeDefinition(definition(["halb", "drittel"]))).toEqual([]);
    const kaputt = definition([undefined]);
    (kaputt.bausteine[0] as { breite?: unknown }).breite = "viertel";
    expect(pruefeDefinition(kaputt).join(" ")).toMatch(/unbekannte Breite/);
    const abschnitt: FormularDefinition = { bausteine: [{ typ: "abschnitt", schluessel: "a", beschriftung: "A", breite: "halb", kinder: [] } as Baustein] };
    expect(pruefeDefinition(abschnitt).join(" ")).toMatch(/keine Breite/);
    expect(formularVergleich(definition([undefined]), definition(["halb"])).map((a) => a.text)).toEqual(["„Feld 0“: Breite Ganz → Halb"]);
  });
});
