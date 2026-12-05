import { BadRequestException, Body, Controller, Get, Param, Patch, Post } from "@nestjs/common";
import { z } from "zod";
import { Authenticated } from "../common/authenticated.decorator";
import { KassenbuchungTypService } from "./kassenbuchung-typ.service";

const regelSchema = {
  verwendung: z.enum(["auszahlen", "einbehalten", "ansparen", "spartopf_auszahlen"]).optional(),
  hauskontoArtId: z.string().uuid().nullable().optional(),
  alsAbzug: z.boolean().optional(),
  belegNoetig: z.boolean().optional(),
};

const anlegenSchema = z.object({
  bezeichnung: z.string().trim().min(1, "Bezeichnung darf nicht leer sein.").max(60),
  kommentarPflicht: z.boolean(),
  ...regelSchema,
});

const aktualisierenSchema = z.object({
  bezeichnung: z.string().trim().min(1, "Bezeichnung darf nicht leer sein.").max(60).optional(),
  kommentarPflicht: z.boolean().optional(),
  aktiv: z.boolean().optional(),
  ...regelSchema,
});

function pruefe<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues[0]?.message ?? "Ungültige Eingabe.");
  return r.data;
}

@Controller("kassenbuchungstypen")
@Authenticated()
export class KassenbuchungTypController {
  constructor(private readonly typen: KassenbuchungTypService) {}

  @Get()
  async list() {
    return this.typen.findeAlle();
  }

  @Post()
  async anlegen(@Body() body: unknown) {
    return this.typen.anlegen(pruefe(anlegenSchema, body));
  }

  @Patch(":id")
  async aktualisieren(@Param("id") id: string, @Body() body: unknown) {
    return this.typen.aktualisieren(id, pruefe(aktualisierenSchema, body));
  }
}
