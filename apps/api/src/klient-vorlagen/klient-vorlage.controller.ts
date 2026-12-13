import { BadRequestException, Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from "@nestjs/common";
import { z } from "zod";
import { KLIENT_VORLAGE_ZUSATZFELDER, type KlientVorlageZusatzfeld } from "@zimmerakte/shared";
import { Authenticated } from "../common/authenticated.decorator";
import { KlientVorlageService } from "./klient-vorlage.service";

const leerZuNull = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => (v ? v : null));

const eingabeSchema = z.object({
  bezeichnung: z.string().trim().min(1).max(80),
  standortId: z.uuid().nullable(),
  amtId: z.uuid().nullable(),
  betreuungsstunden: leerZuNull(100),
  hzlRhythmus: z.enum(["monatlich", "woechentlich"]).nullable(),
  hzlAuszahlungsart: z.enum(["bar", "ueberweisung"]).nullable(),
  kuAbEinzug: z.boolean(),
  zusatzfelder: z.array(z.enum(Object.keys(KLIENT_VORLAGE_ZUSATZFELDER) as [KlientVorlageZusatzfeld, ...KlientVorlageZusatzfeld[]])).max(20),
  formularIds: z.array(z.uuid()).max(20),
});

function pruefe(body: unknown) {
  const r = eingabeSchema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues[0]?.message ?? "Ungültige Eingabe.");
  return r.data;
}

@Controller("klient-vorlagen")
@Authenticated()
export class KlientVorlageController {
  constructor(private readonly vorlagen: KlientVorlageService) {}

  @Get()
  liste() {
    return this.vorlagen.liste();
  }

  @Get("formulare")
  formulare() {
    return this.vorlagen.formularWahl();
  }

  @Post()
  anlegen(@Body() body: unknown) {
    return this.vorlagen.anlegen(pruefe(body));
  }

  @Patch(":id")
  aendern(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.vorlagen.aendern(id, pruefe(body));
  }

  @Delete(":id")
  loeschen(@Param("id", ParseUUIDPipe) id: string) {
    return this.vorlagen.loeschen(id);
  }
}
