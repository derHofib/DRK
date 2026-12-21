import { BadRequestException, Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from "@nestjs/common";
import { z } from "zod";
import { Authenticated } from "../common/authenticated.decorator";
import { FesteKostenService } from "./feste-kosten.service";

function pruefe<T>(schema: z.ZodType<T>, wert: unknown): T {
  const e = schema.safeParse(wert);
  if (!e.success) throw new BadRequestException(e.error.issues.map((i) => i.message).join(" "));
  return e.data;
}

const monatsErster = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-01$/, "Ein Betrag gilt immer ab dem Ersten eines Monats (JJJJ-MM-01).");
const art = z.enum(["euro", "prozent"]);
const cent = z.number().int().min(1, "Betrag muss größer als 0 sein.").max(100_000_000);
// Basispunkte: 1 = 0,01 %, 9999 = 99,99 %.
const bp = z.number().int().min(1, "Prozent muss größer als 0 sein.").max(9999, "Höchstens 99,99 %.");
const giltFuer = z.enum(["alle", "haeuser", "auswahl"]);

const betragSchema = z.object({
  standortId: z.uuid().nullable(),
  giltAb: monatsErster,
  art,
  betragCent: cent.nullable(),
  prozentBp: bp.nullable(),
});
const anlegenSchema = z.object({
  typId: z.uuid(),
  giltFuer,
  standortIds: z.array(z.uuid()).max(200),
  ohneRegel: z.boolean(),
  betrag: betragSchema,
});
const aendernSchema = z.object({
  giltFuer: giltFuer.optional(),
  standortIds: z.array(z.uuid()).max(200).optional(),
  ohneRegel: z.boolean().optional(),
  aktiv: z.boolean().optional(),
});
const personSchema = z.object({
  giltAb: monatsErster,
  wirkung: z.enum(["standard", "betrag", "entfaellt"]),
  art: art.nullable(),
  betragCent: cent.nullable(),
  prozentBp: bp.nullable(),
  grund: z.string().trim().max(300).nullable(),
});
const monatQuery = z.object({
  monat: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Monat im Format JJJJ-MM."),
  probeMonatsbetragCent: z.coerce.number().int().min(1).max(100_000_000).optional(),
});

/** Feste Kosten (Migration 0116): Träger-Einstellung und Abweichungen je Person. */
@Controller("kassenbuchungen")
@Authenticated()
export class FesteKostenController {
  constructor(private readonly feste: FesteKostenService) {}

  @Get("feste-kosten")
  liste() {
    return this.feste.liste();
  }

  @Post("feste-kosten")
  anlegen(@Body() body: unknown) {
    return this.feste.anlegen(pruefe(anlegenSchema, body));
  }

  @Patch("feste-kosten/:id")
  aendern(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.feste.aendern(id, pruefe(aendernSchema, body));
  }

  @Post("feste-kosten/:id/betrag-vorschau")
  betragVorschau(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.feste.betragVorschau(id, pruefe(betragSchema, body));
  }

  @Post("feste-kosten/:id/betraege")
  betragSetzen(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.feste.betragSetzen(id, pruefe(betragSchema, body));
  }

  @Delete("feste-kosten-betraege/:betragId")
  betragZuruecknehmen(@Param("betragId", ParseUUIDPipe) betragId: string) {
    return this.feste.betragZuruecknehmen(betragId);
  }

  @Get("klient/:klientId/feste-kosten")
  klient(@Param("klientId", ParseUUIDPipe) klientId: string, @Query() q: unknown) {
    const { monat, probeMonatsbetragCent } = pruefe(monatQuery, q);
    return this.feste.klient(klientId, monat, probeMonatsbetragCent);
  }

  @Post("klient/:klientId/feste-kosten/:id")
  personEintragen(@Param("klientId", ParseUUIDPipe) klientId: string, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.feste.personEintragen(klientId, id, pruefe(personSchema, body));
  }

  @Delete("feste-kosten-person/:eintragId")
  personEintragZuruecknehmen(@Param("eintragId", ParseUUIDPipe) eintragId: string) {
    return this.feste.personEintragZuruecknehmen(eintragId);
  }
}
