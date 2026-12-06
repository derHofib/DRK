/**
 * PDF gestalten als ein Bildschirm (Konzept formular-editor-neu, Stufe 3, 06.12.2026).
 *
 * Gemessen am Renderer, der auch die echten PDFs erzeugt:
 *  - die Lagen der Bereiche (fuer das anklickbare Blatt) liegen auf der Seite,
 *    folgen der gesetzten Reihenfolge und den nebeneinander stehenden Feldern
 *  - die Reihenfolge der Abschnitte je Export: genannte Abschnitte tauschen
 *    nur untereinander die Plaetze, neue bleiben, wo das Formular sie hat
 *  - "Formblatt" ist eine Akte mit Kaestchen, keine neue Grundform
 * Die HTTP-Seite (anlegen mit Formblatt/Zielgruppe, Lagen ohne Inhalt,
 * ungueltige Reihenfolge = 400) steht in pdf-exporte.e2e-spec.ts.
 */
import {
  pdfGestaltungMitVorgaben,
  pdfGestaltungVorgabe,
  pdfIstFormblatt,
  pdfReihenfolge,
  pdfStartGestaltung,
  type Baustein,
  type FormularDefinition,
  type PdfGestaltung,
  type PdfLage,
} from "@zimmerakte/shared";
import { pdfExportRendernMitBericht, type PdfRenderEingabe } from "../src/pdf-export/pdf-export-render";

const DEFINITION: FormularDefinition = {
  bausteine: [
    {
      typ: "abschnitt",
      schluessel: "besuch",
      beschriftung: "Besuch",
      kinder: [
        { typ: "kurztext", schluessel: "datum", beschriftung: "Datum" },
        { typ: "kurztext", schluessel: "dauer", beschriftung: "Dauer" },
      ],
    },
    { typ: "kurztext", schluessel: "lose", beschriftung: "Loses Feld" },
    {
      typ: "abschnitt",
      schluessel: "wohnen",
      beschriftung: "Wohnen",
      kinder: [{ typ: "kurztext", schluessel: "zustand", beschriftung: "Zustand" }],
    },
    {
      typ: "abschnitt",
      schluessel: "ziele",
      beschriftung: "Ziele",
      kinder: [{ typ: "langtext", schluessel: "ziel", beschriftung: "Ziel" }],
    },
  ] as Baustein[],
};

function eingabe(g: Partial<PdfGestaltung> = {}): PdfRenderEingabe {
  return {
    gestaltung: { ...pdfGestaltungVorgabe("akte"), ...g },
    zielgruppe: "intern",
    traegerfarbe: "#c00000",
    logo: null,
    formular: { name: "Hausbesuch", version: 1, definition: DEFINITION },
    werte: { datum: "06.12.2026", dauer: "45", lose: "x", zustand: "gut", ziel: "Selbststaendig einkaufen" },
    anzeige: {},
    personen: {},
    platzhalter: { "klient.name": "Mira Beispiel", "formular.name": "Hausbesuch" },
    empfaenger: null,
  };
}

const lagenVon = async (g: Partial<PdfGestaltung> = {}) => (await pdfExportRendernMitBericht(eingabe(g))).lagen;
const lage = (l: PdfLage[], b: string): PdfLage => {
  const x = l.find((y) => y.bereich === b);
  if (!x) throw new Error(`keine Lage fuer ${b}`);
  return x;
};

describe("PDF gestalten: Lagen, Reihenfolge, Formblatt", () => {
  it("jede Lage liegt auf der A4-Seite; Kopf, Titel, Abschnitte, Felder und Fuss sind dabei", async () => {
    const l = await lagenVon();
    const namen = l.map((x) => x.bereich);
    expect(namen).toEqual(expect.arrayContaining(["titel", "untertitel", "abschnitt:besuch", "feld:datum", "feld:lose", "abschnitt:ziele", "feld:ziel", "fuss"]));
    for (const x of l) {
      expect(x.x).toBeGreaterThanOrEqual(0);
      expect(x.y).toBeGreaterThanOrEqual(0);
      expect(x.x + x.b).toBeLessThanOrEqual(595.3);
      expect(x.y + x.h).toBeLessThanOrEqual(841.9);
      expect(x.h).toBeGreaterThan(0);
      // Nur Name und Koordinaten -- nie ein Wert aus dem Protokoll.
      expect(Object.keys(x).sort()).toEqual(["b", "bereich", "h", "x", "y"]);
    }
    // Lagen folgen dem Blatt von oben nach unten.
    expect(lage(l, "titel").y).toBeLessThan(lage(l, "abschnitt:besuch").y);
    expect(lage(l, "feld:datum").y).toBeLessThan(lage(l, "feld:ziel").y);
    expect(lage(l, "feld:ziel").y).toBeLessThan(lage(l, "fuss").y);
  });

  it("Reihenfolge je Export: Ziele vor Besuch -- der Server zeichnet sie auch so", async () => {
    const vorher = await lagenVon();
    expect(lage(vorher, "abschnitt:besuch").y).toBeLessThan(lage(vorher, "abschnitt:ziele").y);
    const nachher = await lagenVon({ reihenfolge: ["ziele", "wohnen", "besuch"] });
    // Gegenprobe zur Wirkung: ohne pdfReihenfolge im Renderer bleibt Besuch oben und dieser Test wird rot.
    expect(lage(nachher, "abschnitt:ziele").y).toBeLessThan(lage(nachher, "abschnitt:besuch").y);
    expect(lage(nachher, "feld:ziel").y).toBeLessThan(lage(nachher, "feld:datum").y);
  });

  it("genannte Abschnitte tauschen nur ihre Plaetze; lose Felder und neue Abschnitte bleiben stehen", () => {
    const k = (l: Baustein[]) => l.map((b) => b.schluessel);
    expect(k(pdfReihenfolge(DEFINITION.bausteine, []))).toEqual(["besuch", "lose", "wohnen", "ziele"]);
    expect(k(pdfReihenfolge(DEFINITION.bausteine, ["ziele", "wohnen", "besuch"]))).toEqual(["ziele", "lose", "wohnen", "besuch"]);
    // "wohnen" kam nach dem Speichern dazu (nicht genannt): bleibt an Platz 3.
    expect(k(pdfReihenfolge(DEFINITION.bausteine, ["ziele", "besuch"]))).toEqual(["ziele", "lose", "wohnen", "besuch"]);
    // Geloeschte, doppelte oder lose Schluessel werden uebergangen.
    expect(k(pdfReihenfolge(DEFINITION.bausteine, ["weg", "ziele", "ziele", "lose", "besuch"]))).toEqual(["ziele", "lose", "wohnen", "besuch"]);
  });

  it("ausgeblendete Ueberschrift: der Bereich bleibt anklickbar, nimmt aber weniger Platz", async () => {
    const an = lage(await lagenVon(), "abschnitt:besuch");
    const aus = lage(await lagenVon({ beschriftungen: { besuch: false } }), "abschnitt:besuch");
    expect(aus.h).toBeGreaterThan(0);
    expect(aus.h).toBeLessThan(an.h);
  });

  it("nebeneinander stehende Kaestchen bekommen je eine halbe Lage", async () => {
    const l = await lagenVon({ feldstil: "kaesten" });
    const datum = lage(l, "feld:datum");
    const dauer = lage(l, "feld:dauer");
    // Gegenprobe: ohne die Zellen fuer Paare lagen beide ueber die ganze Breite und deckten sich.
    expect(Math.abs(datum.y - dauer.y)).toBeLessThan(0.5);
    expect(datum.x + datum.b).toBeLessThanOrEqual(dauer.x);
    expect(dauer.b).toBeLessThan(lage(l, "feld:ziel").b * 0.6);
  });

  it("Lagen nur fuer Seite 1: was auf Seite 2 umbricht, fehlt statt falsch zu liegen", async () => {
    const lang = "Sehr langer Text. ".repeat(900);
    const r = await pdfExportRendernMitBericht({ ...eingabe(), werte: { ...eingabe().werte, ziel: lang } });
    expect(r.seiten).toBeGreaterThan(1);
    expect(r.lagen.some((x) => x.bereich === "feld:ziel")).toBe(false);
    expect(r.lagen.some((x) => x.bereich === "feld:datum")).toBe(true);
  });

  it("Formblatt ist eine Akte mit Kaestchen und Ankreuzen; alte Versionen ohne Reihenfolge bleiben lesbar", () => {
    const f = pdfStartGestaltung("formblatt");
    expect(f).toMatchObject({ vorlage: "akte", feldstil: "kaesten", jaNein: "kreuz", reihenfolge: [] });
    expect(pdfIstFormblatt(f)).toBe(true);
    expect(pdfIstFormblatt(pdfStartGestaltung("akte"))).toBe(false);
    expect(pdfGestaltungMitVorgaben({ vorlage: "akte" }).reihenfolge).toEqual([]);
    expect(pdfGestaltungMitVorgaben({ vorlage: "akte", reihenfolge: ["ziele", "Kaputt Leer", 3] }).reihenfolge).toEqual(["ziele"]);
  });
});
