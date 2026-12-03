import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from "@nestjs/common";
import { z } from "zod";
import { Authenticated } from "../common/authenticated.decorator";
import { LeistungsartService } from "./leistungsart.service";

const bezeichnungSchema = z
  .string()
  .trim()
  .min(1, "Bezeichnung darf nicht leer sein.")
  .max(60, "Bezeichnung ist zu lang (höchstens 60 Zeichen).");

const anlegenSchema = z.object({ bezeichnung: bezeichnungSchema }).strict();

const aendernSchema = z
  .object({ bezeichnung: bezeichnungSchema.optional(), aktiv: z.boolean().optional() })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Mindestens ein Feld muss angegeben werden.");

const reihenfolgeSchema = z.object({ ids: z.array(z.uuid()).min(1).max(200) }).strict();
const idSchema = z.uuid("Ungültige Leistungsart.");

/** safeParse statt parse: es gibt keinen globalen ZodError-Filter (CLAUDE.md). */
function pruefe<T>(schema: z.ZodType<T>, wert: unknown): T {
  const e = schema.safeParse(wert);
  if (!e.success) throw new BadRequestException(e.error.issues[0]?.message ?? "Ungültige Eingabe.");
  return e.data;
}

@Controller("leistungsarten")
@Authenticated()
export class LeistungsartController {
  constructor(private readonly arten: LeistungsartService) {}

  @Get()
  async liste() {
    return this.arten.liste();
  }

  @Post()
  async anlegen(@Body() body: unknown) {
    return this.arten.anlegen(pruefe(anlegenSchema, body));
  }

  // Vor ":id", sonst faengt PATCH ":id" "reihenfolge" als ID ab.
  @Put("reihenfolge")
  async reihenfolge(@Body() body: unknown) {
    return this.arten.reihenfolge(pruefe(reihenfolgeSchema, body).ids);
  }

  @Patch(":id")
  async aendern(@Param("id") id: string, @Body() body: unknown) {
    return this.arten.aendern(pruefe(idSchema, id), pruefe(aendernSchema, body));
  }

  @Delete(":id")
  @HttpCode(204)
  async loeschen(@Param("id") id: string) {
    await this.arten.loeschen(pruefe(idSchema, id));
  }
}
