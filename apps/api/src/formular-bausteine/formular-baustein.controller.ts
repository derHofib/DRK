import { BadRequestException, Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from "@nestjs/common";
import { z } from "zod";
import type { Baustein } from "@zimmerakte/shared";
import { Authenticated } from "../common/authenticated.decorator";
import { FormularBausteinService } from "./formular-baustein.service";

// Kein globaler ZodError-Filter (CLAUDE.md): safeParse, sonst 500.
function lies<S extends z.ZodTypeAny>(schema: S, wert: unknown): z.output<S> {
  const r = schema.safeParse(wert);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(" "));
  return r.data;
}

const name = z.string().trim().min(1, "Bitte einen Namen angeben.").max(120);
// Den Baustein selbst prueft der Service mit pruefeDefinition() -- dieselbe
// Pruefung wie beim Speichern eines Formulars, statt hier ein zweites,
// auseinanderlaufendes Schema zu pflegen.
const merkenSchema = z.object({ name, baustein: z.record(z.string(), z.unknown()) });
const umbenennenSchema = z.object({ name });

@Controller("formular-bausteine")
@Authenticated()
export class FormularBausteinController {
  constructor(private readonly bausteine: FormularBausteinService) {}

  @Get()
  liste() {
    return this.bausteine.liste();
  }

  @Post()
  merken(@Body() body: unknown) {
    const e = lies(merkenSchema, body);
    return this.bausteine.merken(e.name, e.baustein as unknown as Baustein);
  }

  @Patch(":id")
  umbenennen(@Param("id", new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.bausteine.umbenennen(id, lies(umbenennenSchema, body).name);
  }

  @Delete(":id")
  async loeschen(@Param("id", new ParseUUIDPipe()) id: string) {
    await this.bausteine.loeschen(id);
    return { geloescht: true };
  }
}
