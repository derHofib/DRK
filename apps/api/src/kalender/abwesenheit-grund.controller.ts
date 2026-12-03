import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from "@nestjs/common";
import { z } from "zod";
import { ABWESENHEIT_GRUND_FARBEN, type AbwesenheitGrundFarbe } from "@zimmerakte/shared";
import { Authenticated } from "../common/authenticated.decorator";
import { AbwesenheitGrundService } from "./abwesenheit-grund.service";

const bezeichnungSchema = z
  .string()
  .trim()
  .min(1, "Bezeichnung darf nicht leer sein.")
  .max(60, "Bezeichnung ist zu lang (höchstens 60 Zeichen).");
const farbeSchema = z.enum(ABWESENHEIT_GRUND_FARBEN as unknown as [AbwesenheitGrundFarbe, ...AbwesenheitGrundFarbe[]], {
  error: "Unbekannte Farbe.",
});

const anlegenSchema = z.object({ bezeichnung: bezeichnungSchema, farbe: farbeSchema, gutschrift: z.boolean() }).strict();

const aendernSchema = z
  .object({
    bezeichnung: bezeichnungSchema.optional(),
    farbe: farbeSchema.optional(),
    gutschrift: z.boolean().optional(),
    aktiv: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Mindestens ein Feld muss angegeben werden.");

const reihenfolgeSchema = z.object({ ids: z.array(z.uuid()).min(1).max(200) }).strict();
const idSchema = z.uuid("Ungültiger Abwesenheitsgrund.");

/** safeParse statt parse: es gibt keinen globalen ZodError-Filter (CLAUDE.md). */
function pruefe<T>(schema: z.ZodType<T>, wert: unknown): T {
  const e = schema.safeParse(wert);
  if (!e.success) throw new BadRequestException(e.error.issues[0]?.message ?? "Ungültige Eingabe.");
  return e.data;
}

/** Nur Mitarbeitende: Klient:innen sehen keine Abwesenheiten (0074). */
@Controller("kalender/abwesenheitsgruende")
@Authenticated()
export class AbwesenheitGrundController {
  constructor(private readonly gruende: AbwesenheitGrundService) {}

  @Get()
  async liste() {
    return this.gruende.liste();
  }

  @Post()
  async anlegen(@Body() body: unknown) {
    return this.gruende.anlegen(pruefe(anlegenSchema, body));
  }

  // Vor ":id", sonst faengt PATCH ":id" "reihenfolge" als ID ab.
  @Put("reihenfolge")
  async reihenfolge(@Body() body: unknown) {
    return this.gruende.reihenfolge(pruefe(reihenfolgeSchema, body).ids);
  }

  @Patch(":id")
  async aendern(@Param("id") id: string, @Body() body: unknown) {
    return this.gruende.aendern(pruefe(idSchema, id), pruefe(aendernSchema, body));
  }

  @Delete(":id")
  @HttpCode(204)
  async loeschen(@Param("id") id: string) {
    await this.gruende.loeschen(pruefe(idSchema, id));
  }
}
