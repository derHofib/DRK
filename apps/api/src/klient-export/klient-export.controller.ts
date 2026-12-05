import { BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import { Authenticated } from "../common/authenticated.decorator";
import { KlientExportService } from "./klient-export.service";

const datum = z.string().date().nullable();

const anfrageSchema = z.object({
  von: datum,
  bis: datum,
  auswahl: z.array(z.string().max(80)).max(5000),
  protokollExporte: z.record(z.uuid(), z.uuid()).default({}),
  mitAnhaengen: z.boolean(),
  format: z.enum(["zip", "pdf"]),
  anlass: z.string().max(300),
});

/**
 * Eigener Pfad statt unter /klienten: dort faengt GET /klienten/:id jeden
 * zweiten Pfadteil ab, und "export" ist keine UUID.
 */
@Controller("klient-export")
@Authenticated()
export class KlientExportController {
  constructor(private readonly exporte: KlientExportService) {}

  @Get("rechte")
  async rechte() {
    return { exportieren: await this.exporte.darfExportieren() };
  }

  @Get(":klientId/inhalt")
  inhalt(@Param("klientId", new ParseUUIDPipe()) klientId: string, @Query("von") von?: string, @Query("bis") bis?: string) {
    return this.exporte.inhalt(klientId, von || null, bis || null);
  }

  @Post(":klientId")
  async exportieren(@Param("klientId", new ParseUUIDPipe()) klientId: string, @Body() body: unknown, @Res({ passthrough: false }) res: Response) {
    // safeParse statt parse: es gibt keinen globalen ZodError-Filter (CLAUDE.md).
    const geprueft = anfrageSchema.safeParse(body);
    if (!geprueft.success) throw new BadRequestException("Ungültige Export-Anfrage.");
    const { datei, dateiname, mime } = await this.exporte.exportieren(klientId, geprueft.data);
    res.setHeader("Content-Type", mime);
    res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(dateiname)}"; filename*=UTF-8''${encodeURIComponent(dateiname)}`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    res.send(datei);
  }
}
