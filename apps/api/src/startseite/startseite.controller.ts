import { Body, Controller, Delete, Get, Put, Query } from "@nestjs/common";
import { z } from "zod";
import { Authenticated } from "../common/authenticated.decorator";
import { speichernSchema, StartseiteService } from "./startseite.service";

const datenSchema = z.object({
  standortId: z.uuid().optional(),
});

/**
 * Startseite "Heute" je Konto. Welche Widgets jemand sehen darf, entscheidet
 * der Server anhand der Rechte (Widget-Verzeichnis in packages/shared) --
 * der Browser zeigt nur, was hier zurueckkommt.
 */
@Controller("startseite")
@Authenticated()
export class StartseiteController {
  constructor(private readonly startseite: StartseiteService) {}

  @Get()
  lesen() {
    return this.startseite.lesen();
  }

  @Put()
  speichern(@Body() body: unknown) {
    return this.startseite.speichern(speichernSchema.parse(body));
  }

  @Delete()
  zuruecksetzen() {
    return this.startseite.zuruecksetzen();
  }

  /** "standortId" ist der Standort-Filter oben auf Heute; er gilt nur fuer Widgets auf "Wie die Seite". */
  @Get("daten")
  daten(@Query() query: unknown) {
    const { standortId } = datenSchema.parse(query);
    return this.startseite.daten(standortId);
  }
}
