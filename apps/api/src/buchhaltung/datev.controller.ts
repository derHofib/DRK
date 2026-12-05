import { BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import { Authenticated } from "../common/authenticated.decorator";
import { DatevService } from "./datev.service";

const monatSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "monat muss das Format JJJJ-MM haben.");

const kontoSchema = z.number().int().min(1).max(999999999).nullable();

const einstellungenSchema = z.object({
  einstellung: z.object({
    beraternummer: z.number().int().min(1001, "Die Beraternummer hat 4 bis 7 Stellen.").max(9999999, "Die Beraternummer hat 4 bis 7 Stellen.").nullable(),
    mandantennummer: z.number().int().min(1, "Die Mandantennummer hat 1 bis 5 Stellen.").max(99999, "Die Mandantennummer hat 1 bis 5 Stellen.").nullable(),
    wjBeginnMonat: z.number().int().min(1).max(12),
    kontenrahmen: z.enum(["skr03", "skr04", "skr49", "eigener"]),
    sachkontenlaenge: z.number().int().min(4).max(8),
    diktatkuerzel: z.string().trim().regex(/^[A-Za-z0-9]{0,2}$/, "Das Kürzel hat höchstens 2 Buchstaben oder Ziffern.").nullable(),
    namensregel: z.enum(["aktenzeichen", "initialen", "name"]),
    kost2Aktenzeichen: z.boolean(),
    festschreiben: z.boolean(),
    // Optional, damit ein Client von vor Migration 0094 weiter speichern kann.
    bankkonto: kontoSchema.optional(),
    datevAb: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Datum im Format JJJJ-MM-TT.").nullable().optional(),
    klientgeldKonto: kontoSchema.optional(),
  }),
  kassen: z.array(z.object({ standortId: z.uuid(), konto: kontoSchema })).max(500),
  typen: z
    .array(
      z.object({
        typId: z.uuid(),
        gegenkonto: kontoSchema,
        buSchluessel: z.string().trim().regex(/^[0-9]{0,4}$/, "Der BU-Schlüssel hat höchstens 4 Ziffern.").nullable(),
      })
    )
    .max(500),
});

function pruefe<T>(schema: z.ZodType<T>, wert: unknown): T {
  // safeParse statt parse: es gibt keinen globalen ZodError-Filter (CLAUDE.md).
  const e = schema.safeParse(wert);
  if (!e.success) throw new BadRequestException(e.error.issues.map((i) => i.message).join(" "));
  return e.data;
}

@Controller("buchhaltung/datev")
@Authenticated()
export class DatevController {
  constructor(private readonly datev: DatevService) {}

  @Get("einstellungen")
  einstellungen() {
    return this.datev.einstellungen();
  }

  @Put("einstellungen")
  speichern(@Body() body: unknown) {
    return this.datev.speichereEinstellungen(pruefe(einstellungenSchema, body));
  }

  @Get("vorpruefung")
  vorpruefung(@Query("monat") monat: unknown) {
    return this.datev.vorpruefung(pruefe(monatSchema, monat));
  }

  @Post("exporte")
  exportieren(@Body() body: unknown) {
    return this.datev.exportieren(pruefe(z.object({ monat: monatSchema }), body).monat);
  }

  @Get("exporte")
  verlauf() {
    return this.datev.verlauf();
  }

  @Get("exporte/:id/datei")
  async datei(@Param("id", new ParseUUIDPipe()) id: string, @Res({ passthrough: false }) res: Response) {
    const { datei, dateiname } = await this.datev.datei(id);
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${dateiname}"`);
    res.send(datei);
  }
}
