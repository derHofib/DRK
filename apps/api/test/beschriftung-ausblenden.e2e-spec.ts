/**
 * Ueberschriften und Beschriftungen ausblenden (Konzept formular-editor-neu,
 * Stufe 1, 06.12.2026): im Formular je Baustein, im PDF-Export je Export
 * abweichend, dazu "keine Ueberschriften" fuer alle Abschnitte.
 *
 * Geprueft am fertigen PDF: gezaehlt werden die Textoperatoren der ersten
 * Seite, gemessen ihre x-Koordinaten. Eine ausgeblendete Beschriftung heisst:
 * ein Operator weniger, und der Wert beginnt am linken Rand statt rechts
 * neben der Beschriftungsspalte.
 */
import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream, type PDFRef } from "pdf-lib";
import {
  formularVergleich,
  pdfBeschriftungZeigen,
  pdfGestaltungMitVorgaben,
  pdfGestaltungVorgabe,
  pruefeDefinition,
  type FormularDefinition,
  type PdfFeldstil,
  type PdfGestaltung,
} from "@zimmerakte/shared";
import { pdfBloecke, pdfExportRendern, type PdfRenderEingabe } from "../src/pdf-export/pdf-export-render";

function definition(opt: { abschnittAus?: boolean; feldAus?: boolean } = {}): FormularDefinition {
  return {
    bausteine: [
      {
        typ: "abschnitt",
        schluessel: "wohnung",
        beschriftung: "Wohnsituation",
        ...(opt.abschnittAus ? { beschriftungZeigen: false as const } : {}),
        kinder: [
          { typ: "kurztext", schluessel: "zustand", beschriftung: "Zustand", ...(opt.feldAus ? { beschriftungZeigen: false as const } : {}) },
          { typ: "kurztext", schluessel: "post", beschriftung: "Post geöffnet" },
          { typ: "kurztext", schluessel: "geheim", beschriftung: "Interne Einschätzung", intern: true },
        ],
      },
    ],
  };
}

function eingabe(def: FormularDefinition, teil: Partial<PdfGestaltung> = {}, zielgruppe: "intern" | "extern" = "intern", feldstil: PdfFeldstil = "liste"): PdfRenderEingabe {
  return {
    gestaltung: { ...pdfGestaltungVorgabe("akte"), feldstil, ueberschriften: "schwarz", ...teil },
    zielgruppe,
    traegerfarbe: "#c00000",
    logo: null,
    formular: { name: "Hausbesuch", version: 1, definition: def },
    werte: { zustand: "gut", post: "ja", geheim: "nur für uns" },
    anzeige: {},
    personen: {},
    platzhalter: {},
    empfaenger: null,
  };
}

async function texte(bytes: Uint8Array): Promise<{ x: number; y: number }[]> {
  const doc = await PDFDocument.load(bytes);
  const inhalt = doc.getPage(0).node.Contents();
  const stroeme = inhalt instanceof PDFArray ? inhalt.asArray().map((r) => doc.context.lookup(r as PDFRef)) : [inhalt];
  let roh = "";
  for (const s of stroeme) {
    if (s instanceof PDFRawStream) roh += Buffer.from(decodePDFRawStream(s).decode()).toString("latin1");
    else if (s) roh += Buffer.from((s as unknown as { getContents(): Uint8Array }).getContents()).toString("latin1");
  }
  return [...roh.matchAll(/1 0 0 1 (-?[\d.]+) (-?[\d.]+) Tm\s+<([0-9A-Fa-f]+)> Tj/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }));
}

const anzahl = async (e: PdfRenderEingabe) => (await texte(await pdfExportRendern(e))).length;

describe("Ueberschriften und Beschriftungen ausblenden", () => {
  it("pdfBloecke folgen dem Formular, der Export kann es je Schluessel umdrehen", () => {
    const formular = pdfBloecke(eingabe(definition({ abschnittAus: true, feldAus: true })));
    expect(formular.map((b) => (b.art === "ueberschrift" ? `U:${b.zeigen}` : b.art === "feld" ? `${b.schluessel}:${b.labelZeigen}` : b.art))).toEqual([
      "U:false",
      "zustand:false",
      "post:true",
      "geheim:true",
    ]);
    const umgedreht = pdfBloecke(eingabe(definition({ abschnittAus: true, feldAus: true }), { beschriftungen: { wohnung: true, zustand: true, post: false } }));
    expect(umgedreht.map((b) => (b.art === "ueberschrift" ? `U:${b.zeigen}` : b.art === "feld" ? `${b.schluessel}:${b.labelZeigen}` : b.art))).toEqual([
      "U:true",
      "zustand:true",
      "post:false",
      "geheim:true",
    ]);
  });

  it("„keine Ueberschriften“ gilt fuer alle Abschnitte, ein Abschnitt kann sie wieder einschalten", () => {
    const g = { ...pdfGestaltungVorgabe("akte"), ueberschriften: "keine" as const };
    const a = { schluessel: "wohnung", typ: "abschnitt" as const };
    expect(pdfBeschriftungZeigen(g, a)).toBe(false);
    expect(pdfBeschriftungZeigen({ ...g, beschriftungen: { wohnung: true } }, a)).toBe(true);
    // Feldbeschriftungen bleiben davon unberuehrt.
    expect(pdfBeschriftungZeigen(g, { schluessel: "zustand", typ: "kurztext" })).toBe(true);
  });

  it("im PDF fehlt genau der ausgeblendete Text", async () => {
    const alle = await anzahl(eingabe(definition()));
    expect(await anzahl(eingabe(definition({ feldAus: true })))).toBe(alle - 1);
    expect(await anzahl(eingabe(definition({ abschnittAus: true })))).toBe(alle - 1);
    expect(await anzahl(eingabe(definition({ abschnittAus: true, feldAus: true })))).toBe(alle - 2);
    expect(await anzahl(eingabe(definition(), { ueberschriften: "keine" }))).toBe(alle - 1);
    // Der Export schaltet die im Formular ausgeblendete Beschriftung wieder ein.
    expect(await anzahl(eingabe(definition({ feldAus: true }), { beschriftungen: { zustand: true } }))).toBe(alle);
  });

  it.each(["liste", "kompakt", "kaesten"] as PdfFeldstil[])("ohne Beschriftung beginnt der Wert am linken Rand (%s)", async (feldstil) => {
    const mit = await texte(await pdfExportRendern(eingabe(definition(), {}, "intern", feldstil)));
    const ohne = await texte(await pdfExportRendern(eingabe(definition({ feldAus: true }), {}, "intern", feldstil)));
    const links = Math.min(...mit.map((t) => t.x));
    // Liste: Beschriftung und Wert stehen auf einer Zeile -- mit Beschriftung zwei Operatoren, ohne einer am Rand.
    if (feldstil === "liste") {
      const zeilen = (ts: { x: number; y: number }[]) => {
        const m = new Map<number, number[]>();
        // Fusszeile (unten, ebenfalls zwei Texte) zaehlt nicht mit.
        for (const t of ts) if (t.y > 100) m.set(Math.round(t.y), [...(m.get(Math.round(t.y)) ?? []), t.x]);
        return [...m.values()].filter((xs) => xs.length === 2 && Math.min(...xs) === links);
      };
      // Drei Felder mit Beschriftung links und Wert rechts; ohne Beschriftung nur noch zwei solche Zeilen.
      expect(zeilen(mit)).toHaveLength(3);
      expect(zeilen(ohne)).toHaveLength(2);
    }
    // In jedem Stil: kein Text liegt links vom Rand, und es gibt genau einen Operator weniger.
    expect(Math.min(...ohne.map((t) => t.x))).toBeGreaterThanOrEqual(links - 0.01);
    expect(ohne).toHaveLength(mit.length - 1);
  });

  it("„nur intern“ bleibt aus externen Exporten draussen, auch wenn der Export die Beschriftung einschaltet", () => {
    const b = pdfBloecke(eingabe(definition(), { beschriftungen: { geheim: true } }, "extern"));
    expect(b.some((x) => x.art === "feld" && x.schluessel === "geheim")).toBe(false);
  });

  it("die Definition kennt nur fehlend oder false; der Versionsvergleich nennt die Aenderung", () => {
    expect(pruefeDefinition(definition({ feldAus: true }))).toEqual([]);
    const kaputt = definition();
    (kaputt.bausteine[0] as { beschriftungZeigen?: unknown }).beschriftungZeigen = true;
    expect(pruefeDefinition(kaputt).join(" ")).toMatch(/Beschriftung zeigen/);
    const aenderungen = formularVergleich(definition(), definition({ abschnittAus: true, feldAus: true })).map((a) => a.text);
    expect(aenderungen).toEqual(["„Wohnsituation“: Überschrift ausgeblendet", "„Zustand“: Beschriftung ausgeblendet"]);
  });

  it("alte oder handgebaute Gestaltungen werden robust gelesen", () => {
    expect(pdfGestaltungMitVorgaben({}).beschriftungen).toEqual({});
    expect(pdfGestaltungMitVorgaben({ beschriftungen: { gut: false, "Böse Taste": true, zahl: 1 } }).beschriftungen).toEqual({ gut: false });
    expect(pdfGestaltungMitVorgaben({ ueberschriften: "keine" }).ueberschriften).toBe("keine");
  });
});
