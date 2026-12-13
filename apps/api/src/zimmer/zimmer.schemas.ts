import { z } from "zod";
import { ZIMMER_SERIE_MAX, zimmerSerieNummern } from "@zimmerakte/shared";

/**
 * Eingaben rund um die Zimmer-Angaben (migrations/0110, 0111). Die Grenzen
 * decken sich mit den CHECKs dort -- eine unsinnige Eingabe faellt so als
 * 400 auf (globaler ZodExceptionFilter), nicht erst als 500 am Constraint.
 */

// Obergrenze deckt sich mit dem CHECK in migrations/0032_zimmer_kapazitaet.sql.
export const kapazitaetSchema = z.number().int().min(1).max(12);

const leerZuNull = (max: number) =>
  z
    .string()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v === undefined ? undefined : v === null || v.trim() === "" ? null : v.trim()));

const datumSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Datum im Format JJJJ-MM-TT");

export const inventarEingabeSchema = z.object({
  bezeichnung: z.string().trim().min(1, "Bitte den Gegenstand benennen.").max(80),
  anzahl: z.number().int().min(1).max(999),
  zustand: z.enum(["neu", "gut", "gebraucht", "beschaedigt"]),
});

export const zaehlerEingabeSchema = z.object({
  art: z.enum(["strom", "wasser_kalt", "wasser_warm", "heizung", "gas"]),
  nummer: leerZuNull(60),
  stand: z.number().min(0).max(99_999_999_999).nullable().optional(),
  abgelesenAm: datumSchema.nullable().optional(),
});

export const mieteEingabeSchema = z.object({
  kaltmieteCent: z.number().int().min(0).max(100_000_000),
  nebenkostenCent: z.number().int().min(0).max(100_000_000),
  giltAb: datumSchema,
  vermieter: leerZuNull(200),
  vermieterKontakt: leerZuNull(200),
});

export const angabenSchema = z.object({
  art: z.enum(["zimmer", "appartement", "wohnung"]).optional(),
  bezeichnung: leerZuNull(80),
  flaecheQm: z.number().positive().max(9999).nullable().optional(),
  barrierefreiheit: z.enum(["barrierefrei", "teilweise", "nicht"]).nullable().optional(),
  barrierefreiheitHinweis: leerZuNull(300),
  schluesselAnzahl: z.number().int().min(0).max(99).nullable().optional(),
  schluesselKennung: leerZuNull(80),
  hinweise: leerZuNull(2000),
  merkmalIds: z.array(z.uuid()).max(50).optional(),
});

export const anlegenSchema = angabenSchema.extend({
  standortId: z.uuid(),
  nummer: z.string().trim().min(1).max(80),
  etage: z.string().trim().min(1).max(40).optional(),
  kapazitaet: kapazitaetSchema.optional(),
  anschrift: leerZuNull(300),
  inventar: z.array(inventarEingabeSchema).max(100).optional(),
  zaehler: z.array(zaehlerEingabeSchema).max(5).optional(),
  miete: mieteEingabeSchema.nullable().optional(),
  vorlageId: z.uuid().nullable().optional(),
});

export const SERIE_MAX = ZIMMER_SERIE_MAX;

// Zahl bleibt erlaubt: aeltere App-Staende schicken von/bis als Zahl.
const serienGrenze = z.union([z.string().trim().min(1).max(80), z.number().int().min(0).max(99999).transform(String)]);

export const serieSchema = angabenSchema
  .extend({
    standortId: z.uuid(),
    von: serienGrenze,
    bis: serienGrenze,
    etage: z.string().trim().min(1).max(40).optional(),
    kapazitaet: kapazitaetSchema.optional(),
    inventar: z.array(inventarEingabeSchema).max(100).optional(),
    vorlageId: z.uuid().nullable().optional(),
  })
  .superRefine((s, ctx) => {
    const r = zimmerSerieNummern(s.von, s.bis);
    if ("fehler" in r) ctx.addIssue({ code: "custom", path: ["bis"], message: r.fehler });
  });

// anschrift: eigene Wohnanschrift (Einzelwohnen, Migration 0079). Weglassen
// = unveraendert, leer oder null = es gilt wieder die Anschrift des Standorts.
export const aktualisierenSchema = angabenSchema.extend({
  nummer: z.string().trim().min(1).max(80),
  etage: z.string().trim().min(1).max(40).optional(),
  anschrift: leerZuNull(300),
});

export const pruefenSchema = z.object({
  standortId: z.uuid(),
  nummern: z.array(z.string().trim().min(1).max(80)).min(1).max(SERIE_MAX),
});

export const inventarAendernSchema = z.object({
  bezeichnung: z.string().trim().min(1).max(80).optional(),
  anzahl: z.number().int().min(1).max(999).optional(),
  zustand: z.enum(["neu", "gut", "gebraucht", "beschaedigt"]).optional(),
  ausmustern: z.literal(true).optional(),
});

export const zaehlerstandSchema = z.object({
  stand: z.number().min(0).max(99_999_999_999),
  abgelesenAm: datumSchema,
  anlass: z.enum(["einzug", "auszug", "ablesung", "korrektur"]),
  bemerkung: leerZuNull(300),
});

export const zaehlerNummerSchema = z.object({ nummer: leerZuNull(60) });

export const merkmalEingabeSchema = z.object({
  bezeichnung: z.string().trim().min(1, "Bitte eine Bezeichnung eingeben.").max(40),
});

export const merkmalAendernSchema = z.object({
  bezeichnung: z.string().trim().min(1).max(40).optional(),
  aktiv: z.boolean().optional(),
});

export const reihenfolgeSchema = z.object({ ids: z.array(z.uuid()).max(200) });

/** Zimmer-Vorlage (migrations/0112): keine Wohnung, siehe Kopf der Migration. */
export const vorlageEingabeSchema = z.object({
  name: z.string().trim().min(1, "Bitte einen Namen eingeben.").max(60),
  art: z.enum(["zimmer", "appartement"]),
  kapazitaet: kapazitaetSchema,
  flaecheQm: z.number().positive().max(9999).nullable(),
  barrierefreiheit: z.enum(["barrierefrei", "teilweise", "nicht"]).nullable(),
  schluesselAnzahl: z.number().int().min(0).max(99).nullable(),
  merkmalIds: z.array(z.uuid()).max(50),
  inventar: z.array(inventarEingabeSchema).max(100),
});
