import { BadRequestException, Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";
import { Authenticated } from "../common/authenticated.decorator";
import { leseRohKoerper } from "../common/roh-koerper";
import { KassenbuchRegelnService } from "./kassenbuch-regeln.service";

function pruefe<T>(schema: z.ZodType<T>, wert: unknown): T {
  const e = schema.safeParse(wert);
  if (!e.success) throw new BadRequestException(e.error.issues.map((i) => i.message).join(" "));
  return e.data;
}

const tag = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Datum im Format JJJJ-MM-TT.")
  .refine((t) => !Number.isNaN(Date.parse(t)) && new Date(t).toISOString().slice(0, 10) === t, "Ungültiges Datum.");
const cent = z.number().int().min(1, "Betrag muss größer als 0 sein.").max(100_000_000);
const zeitraum = z.object({ von: tag, bis: tag }).refine((z) => z.von <= z.bis, "„von“ liegt nach „bis“.");

const hauskontoSchema = z.object({
  bezeichnung: z.string().trim().min(1, "Bitte einen Namen angeben.").max(60),
  beschreibung: z.string().trim().max(200).nullish(),
  mitAbschlag: z.boolean().optional(),
});
const hauskontoAendernSchema = hauskontoSchema.partial().extend({ aktiv: z.boolean().optional() });
const abschlagSchema = z.object({ standortId: z.uuid(), hauskontoArtId: z.uuid(), betragCent: cent, giltAb: tag });
const regelSchema = z.object({
  giltAb: tag,
  giltBis: tag.nullable(),
  monatsbetragCent: cent,
  rhythmus: z.enum(["woechentlich", "zweiwoechentlich", "monatlich"]),
  auszahlungstag: z.number().int().min(1).max(7),
  abzugZeitpunkt: z.enum(["monatsanfang", "eingang"]),
  abzuege: z.array(z.object({ typId: z.uuid(), betragCent: cent })).max(9),
});
const umbuchenSchema = z.object({
  eintraege: z.array(z.object({ klientId: z.uuid(), monat: z.string().regex(/^\d{4}-\d{2}$/) })).min(1).max(500),
});
const ersetztSchema = z.object({ grund: z.string().trim().min(3, "Bitte kurz begründen, warum der Beleg ersetzt wird.").max(300) });

/** Ein Handyfoto hat 3-12 MB, ein gescanntes PDF selten mehr. */
const MAX_BELEG_BYTES = 15_000_000;

/** Kassenbuch Teil 5 (Migration 0095): Hauskonten, Häuser, Auszahlungsregel, Monatsumbuchungen, Belege. */
@Controller("kassenbuchungen")
@Authenticated()
export class KassenbuchRegelnController {
  constructor(private readonly regeln: KassenbuchRegelnService) {}

  @Get("hauskonten")
  hauskonten() {
    return this.regeln.hauskonten();
  }

  @Post("hauskonten")
  hauskontoAnlegen(@Body() body: unknown) {
    return this.regeln.hauskontoAnlegen(pruefe(hauskontoSchema, body));
  }

  @Patch("hauskonten/:id")
  hauskontoAendern(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.regeln.hauskontoAendern(id, pruefe(hauskontoAendernSchema, body));
  }

  @Get("hauskonto-abschlaege")
  abschlaege() {
    return this.regeln.abschlaege();
  }

  @Post("hauskonto-abschlaege")
  abschlagSetzen(@Body() body: unknown) {
    return this.regeln.abschlagSetzen(pruefe(abschlagSchema, body));
  }

  @Delete("hauskonto-abschlaege/:id")
  abschlagLoeschen(@Param("id", ParseUUIDPipe) id: string) {
    return this.regeln.abschlagLoeschen(id);
  }

  @Get("haeuser")
  haeuser(@Query() q: unknown) {
    const z = pruefe(zeitraum, q);
    return this.regeln.haeuser(z.von, z.bis);
  }

  @Get("haeuser/:standortId")
  haus(@Param("standortId", ParseUUIDPipe) standortId: string, @Query() q: unknown) {
    const z = pruefe(zeitraum, q);
    return this.regeln.haus(standortId, z.von, z.bis);
  }

  @Get("klient/:klientId/auszahlungsregeln")
  regelnLesen(@Param("klientId", ParseUUIDPipe) klientId: string) {
    return this.regeln.regeln(klientId);
  }

  @Post("klient/:klientId/auszahlungsregeln")
  regelAnlegen(@Param("klientId", ParseUUIDPipe) klientId: string, @Body() body: unknown) {
    return this.regeln.regelAnlegen(klientId, pruefe(regelSchema, body));
  }

  @Post("auszahlungsregeln/:id/aufheben")
  regelAufheben(@Param("id", ParseUUIDPipe) id: string) {
    return this.regeln.regelAufheben(id);
  }

  @Get("monatsumbuchungen")
  monatsumbuchungen() {
    return this.regeln.monatsumbuchungen();
  }

  @Post("monatsumbuchungen")
  monatsumbuchungenBuchen(@Body() body: unknown) {
    return this.regeln.monatsumbuchungenBuchen(pruefe(umbuchenSchema, body).eintraege);
  }

  @Get(":id/belege")
  belege(@Param("id", ParseUUIDPipe) id: string) {
    return this.regeln.belege(id);
  }

  /**
   * Roher Body (wie beim Profilbild): ein Foto als Base64-JSON waere ein
   * Drittel groesser und fiele unter das 100-kB-Limit des JSON-Parsers.
   * Der Dateiname kommt als Query, weil der Body nur die Datei ist.
   */
  @Post(":id/belege")
  async belegHochladen(@Param("id", ParseUUIDPipe) id: string, @Query("name") name: string | undefined, @Req() req: Request) {
    const mimeType = (req.headers["content-type"] ?? "").split(";")[0].trim();
    const inhalt = await leseRohKoerper(req, MAX_BELEG_BYTES);
    if (inhalt.length === 0) throw new BadRequestException("Die Datei ist leer.");
    return this.regeln.belegHochladen(id, { inhalt, mimeType, dateiname: (name ?? "Beleg").slice(0, 200) });
  }

  @Get("belege/:belegId")
  async beleg(@Param("belegId", ParseUUIDPipe) belegId: string, @Res() res: Response) {
    const b = await this.regeln.beleg(belegId);
    res.setHeader("Content-Type", b.mimeType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    // Sozialdaten: nie in einem Zwischen-Cache, und als Anzeige statt Download.
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(b.dateiname)}`);
    res.send(b.inhalt);
  }

  @Post("belege/:belegId/ersetzt")
  belegErsetzt(@Param("belegId", ParseUUIDPipe) belegId: string, @Body() body: unknown) {
    return this.regeln.belegErsetzt(belegId, pruefe(ersetztSchema, body).grund);
  }
}
