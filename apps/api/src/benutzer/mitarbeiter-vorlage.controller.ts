import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from "@nestjs/common";
import { z } from "zod";
import { Authenticated } from "../common/authenticated.decorator";
import { MitarbeiterVorlageService } from "./mitarbeiter-vorlage.service";

const vorlageSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    accountTypId: z.uuid().nullable(),
    arbeitetAn: z.enum(["wie_anlegende", "fest", "keine"]),
    einheitId: z.uuid().nullable(),
    // Gleiche Grenzen wie die CHECKs in 0107 und 0090.
    wochenminuten: z.number().int().min(0).max(3600).nullable(),
    minijob: z.boolean(),
    jugendlich: z.boolean(),
    leitungDarfRang: z.boolean(),
  })
  .refine((v) => v.arbeitetAn !== "fest" || v.einheitId !== null, { message: "Feste Einrichtung: bitte eine Einrichtung wählen.", path: ["einheitId"] })
  .refine((v) => !v.leitungDarfRang || v.accountTypId !== null, { message: "Ohne Rang gibt es nichts freizugeben.", path: ["leitungDarfRang"] });

@Controller("mitarbeiter-vorlagen")
@Authenticated()
export class MitarbeiterVorlageController {
  constructor(private readonly vorlagen: MitarbeiterVorlageService) {}

  @Get()
  liste(@Query("alle") alle?: string) {
    return this.vorlagen.liste(alle === "1");
  }

  @Post()
  anlegen(@Body() body: unknown) {
    return this.vorlagen.anlegen(vorlageSchema.parse(body));
  }

  @Put(":id")
  aendern(@Param("id", new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.vorlagen.aendern(id, vorlageSchema.parse(body));
  }

  @Patch(":id/aktiv")
  aktiv(@Param("id", new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.vorlagen.aktivSetzen(id, z.object({ aktiv: z.boolean() }).parse(body).aktiv);
  }
}
