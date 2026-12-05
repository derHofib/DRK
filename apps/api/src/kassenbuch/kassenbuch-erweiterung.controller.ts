import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Patch, Post, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import { Authenticated } from "../common/authenticated.decorator";
import { KassenbuchErweiterungService } from "./kassenbuch-erweiterung.service";

// safeParse statt parse, wo ein 400 gewuenscht ist: es gibt keinen globalen
// ZodError-Filter fuer alle Faelle (CLAUDE.md, Konventionen).
function pruefe<T>(schema: z.ZodType<T>, wert: unknown): T {
  const e = schema.safeParse(wert);
  if (!e.success) throw new BadRequestException(e.error.issues.map((i) => i.message).join(" "));
  return e.data;
}

const tag = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Datum im Format JJJJ-MM-TT.")
  .refine((t) => !Number.isNaN(Date.parse(t)) && new Date(t).toISOString().slice(0, 10) === t, "Ungültiges Datum.");
const cent = z.number().int().min(-2147483648).max(2147483647);
const id = z.uuid();

const zeitraumSchema = z.object({ von: tag.optional(), bis: tag.optional() });
const planSchema = z.object({
  teile: z.array(z.object({ typId: z.uuid(), zweck: z.string().max(200).nullish(), betragCent: cent.refine((v) => v > 0, "Betrag muss größer als 0 sein.") })).max(10),
});
const einstellungSchema = z.object({
  spartopfFreigabe: z.boolean().optional(),
  uebernahmeStichtag: tag.nullable().optional(),
  fuenfteWoche: z.enum(["verschieben", "vorgriff"]).optional(),
});
const antragSchema = z.object({
  klientId: z.uuid(),
  betragCent: cent.refine((v) => v > 0, "Betrag muss größer als 0 sein."),
  anschaffung: z.string().trim().min(1, "Bitte die Anschaffung angeben.").max(200),
  zahlungsweg: z.enum(["bar", "ueberweisung"]),
});
const entscheidungSchema = z.object({ entscheidung: z.enum(["freigegeben", "abgelehnt"]), grund: z.string().trim().max(500).optional() });
const startwertSchema = z
  .object({
    klientId: z.uuid().optional(),
    standortId: z.uuid().optional(),
    stichtag: tag,
    standCent: cent,
    angespartCent: cent.optional(),
    herkunftText: z.string().trim().min(1, "Bitte die Herkunft angeben (z. B. „Excel 2025“).").max(200),
    vortrag: z.array(z.object({ typId: z.uuid(), seit: tag, betragCent: cent.refine((v) => v > 0) })).max(20).optional(),
  })
  .refine((v) => Boolean(v.klientId) !== Boolean(v.standortId), "Entweder Klient:in oder Hauskasse angeben.");
const importSchema = z.object({
  dateiname: z.string().trim().min(1).max(200),
  zeilen: z
    .array(
      z.object({
        zeile: z.number().int().min(1),
        datum: z.string().max(40),
        person: z.string().max(200),
        art: z.string().max(100),
        zweck: z.string().max(500).optional(),
        betrag: z.string().max(40),
        zahlungsweg: z.string().max(40).optional(),
      })
    )
    .min(1)
    .max(5000),
  artZuordnung: z.record(z.string(), z.uuid()),
  zahlungswegFest: z.enum(["bar", "ueberweisung"]),
  spalten: z.record(z.string(), z.string().max(200)),
  positivIstAusgabe: z.boolean(),
});
const sammelSchema = z.object({
  jahr: z.coerce.number().int().min(2000).max(2100),
  kw: z.coerce.number().int().min(1).max(53),
  standortId: z.uuid(),
});

function pdfSenden(res: Response, ergebnis: { pdf: Buffer; dateiname: string }, inline: boolean) {
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename="${ergebnis.dateiname}"`);
  res.setHeader("Cache-Control", "no-store");
  res.send(ergebnis.pdf);
}

@Controller("kassenbuchungen")
@Authenticated()
export class KassenbuchErweiterungController {
  constructor(private readonly kb: KassenbuchErweiterungService) {}

  @Get("hzl-sammelquittung")
  async sammelquittung(@Query() q: unknown, @Res({ passthrough: false }) res: Response) {
    const { jahr, kw, standortId } = pruefe(sammelSchema, q);
    pdfSenden(res, await this.kb.sammelquittung(jahr, kw, standortId), true);
  }

  @Get("einstellung")
  einstellung() {
    return this.kb.einstellung();
  }

  @Patch("einstellung")
  einstellungSetzen(@Body() body: unknown) {
    return this.kb.einstellungSetzen(pruefe(einstellungSchema, body));
  }

  @Post("spartopf-antraege")
  spartopfBeantragen(@Body() body: unknown) {
    return this.kb.spartopfBeantragen(pruefe(antragSchema, body));
  }

  @Patch("spartopf-antraege/:id")
  spartopfEntscheiden(@Param("id") antragId: string, @Body() body: unknown) {
    if (!id.safeParse(antragId).success) throw new NotFoundException("Antrag nicht gefunden.");
    const { entscheidung, grund } = pruefe(entscheidungSchema, body);
    return this.kb.spartopfEntscheiden(antragId, entscheidung, grund);
  }

  @Post("startwert")
  startwert(@Body() body: unknown) {
    return this.kb.startwertSetzen(pruefe(startwertSchema, body));
  }

  @Get("uebernahme")
  uebernahme() {
    return this.kb.uebernahme();
  }

  @Get("import/zuordnung")
  zuordnung() {
    return this.kb.letzteZuordnung();
  }

  @Post("import/pruefen")
  importPruefen(@Body() body: unknown) {
    return this.kb.importPruefen(pruefe(importSchema, body));
  }

  @Post("import")
  importieren(@Body() body: unknown) {
    return this.kb.importieren(pruefe(importSchema, body));
  }

  @Post("import/:id/storno")
  importStornieren(@Param("id") importId: string, @Body() body: unknown) {
    if (!id.safeParse(importId).success) throw new NotFoundException("Import nicht gefunden.");
    const { grund } = pruefe(z.object({ grund: z.string().trim().min(1, "Grund darf nicht leer sein.").max(500) }), body);
    return this.kb.importStornieren(importId, grund);
  }

  @Get("klient/:klientId/nach-art")
  nachArt(@Param("klientId") klientId: string, @Query() q: unknown) {
    if (!id.safeParse(klientId).success) throw new NotFoundException("Klient:in nicht gefunden.");
    const { von, bis } = pruefe(zeitraumSchema, q);
    return this.kb.nachArt(klientId, von, bis);
  }

  @Get("klient/:klientId/nach-art.pdf")
  async nachArtPdf(@Param("klientId") klientId: string, @Query() q: unknown, @Res({ passthrough: false }) res: Response) {
    if (!id.safeParse(klientId).success) throw new NotFoundException("Klient:in nicht gefunden.");
    const { von, bis } = pruefe(zeitraumSchema, q);
    pdfSenden(res, await this.kb.nachArtPdf(klientId, von, bis), false);
  }

  @Get("klient/:klientId/vorgabe")
  vorgabe(@Param("klientId") klientId: string) {
    if (!id.safeParse(klientId).success) throw new NotFoundException("Klient:in nicht gefunden.");
    return this.kb.vorgabe(klientId);
  }

  @Get("klient/:klientId/auszahlungsplan")
  plan(@Param("klientId") klientId: string) {
    if (!id.safeParse(klientId).success) throw new NotFoundException("Klient:in nicht gefunden.");
    return this.kb.auszahlungsplan(klientId);
  }

  @Put("klient/:klientId/auszahlungsplan")
  planSetzen(@Param("klientId") klientId: string, @Body() body: unknown) {
    if (!id.safeParse(klientId).success) throw new NotFoundException("Klient:in nicht gefunden.");
    return this.kb.auszahlungsplanSetzen(klientId, pruefe(planSchema, body).teile);
  }

  @Get("klient/:klientId/spartopf-antraege")
  spartopfAntraege(@Param("klientId") klientId: string) {
    if (!id.safeParse(klientId).success) throw new NotFoundException("Klient:in nicht gefunden.");
    return this.kb.spartopfAntraege(klientId);
  }

  @Get(":id/quittung")
  async quittung(@Param("id") buchungId: string, @Res({ passthrough: false }) res: Response) {
    if (!id.safeParse(buchungId).success) throw new NotFoundException("Buchung nicht gefunden.");
    pdfSenden(res, await this.kb.quittung(buchungId), true);
  }
}
