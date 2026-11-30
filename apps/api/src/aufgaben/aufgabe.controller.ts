import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query } from "@nestjs/common";
import { z } from "zod";
import { Authenticated } from "../common/authenticated.decorator";
import { AufgabePrioritaet, AufgabeService } from "./aufgabe.service";

const prioritaetSchema = z.enum(["niedrig", "normal", "hoch"]);
const wiederholungSchema = z.enum(["taeglich", "woechentlich", "monatlich", "jaehrlich"]);
// "HH:MM" -- Sekunden braucht eine Aufgabe nicht.
const uhrzeitSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Uhrzeit als HH:MM angeben.");
const intervallSchema = z.number().int().min(1).max(99);

const anlegenSchema = z.object({
  // .trim() VOR .min(1): sonst zaehlt reines Leerraum-Padding als
  // gueltiger Inhalt und legt eine fachlich leere Aufgabe an.
  titel: z.string().trim().min(1, "Titel darf nicht leer sein."),
  beschreibung: z.string().trim().min(1, "Beschreibung darf nicht leer sein.").optional(),
  prioritaet: prioritaetSchema.optional(),
  faelligAm: z.string().date().optional(),
  faelligUm: uhrzeitSchema.optional(),
  wiederholung: wiederholungSchema.optional(),
  wiederholungIntervall: intervallSchema.optional(),
  zimmerId: z.string().uuid().optional(),
  standortId: z.string().uuid().optional(),
  raumId: z.string().uuid().optional(),
  zugewiesenAn: z.string().uuid().optional(),
});

const aktualisierenSchema = z
  .object({
    titel: z.string().trim().min(1, "Titel darf nicht leer sein.").optional(),
    beschreibung: z.string().trim().min(1, "Beschreibung darf nicht leer sein.").nullable().optional(),
    prioritaet: prioritaetSchema.optional(),
    faelligAm: z.string().date().nullable().optional(),
    faelligUm: uhrzeitSchema.nullable().optional(),
    wiederholung: wiederholungSchema.nullable().optional(),
    wiederholungIntervall: intervallSchema.optional(),
    zugewiesenAn: z.string().uuid().nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Mindestens ein Feld muss angegeben werden.");

@Controller()
@Authenticated()
export class AufgabeController {
  constructor(private readonly aufgaben: AufgabeService) {}

  @Get("aufgaben")
  async liste(
    @Query("zimmerId") zimmerId?: string,
    @Query("standortId") standortId?: string,
    @Query("zugewiesenAn") zugewiesenAn?: string,
    @Query("nurEigene") nurEigene?: string,
    @Query("offen") offen?: string,
    @Query("faelligBis") faelligBis?: string,
    @Query("erledigtSeit") erledigtSeit?: string,
    @Query("prioritaet") prioritaet?: string,
    @Query("sortierung") sortierung?: string
  ) {
    const prioritaetGeprueft = prioritaetSchema.safeParse(prioritaet);
    // Ungueltiges Datum wird ignoriert statt 500 (kein globaler
    // ZodError-Filter) -- gleiches Muster wie bei prioritaet.
    const erledigtSeitGeprueft = z.string().date().safeParse(erledigtSeit);
    // Ungueltige ID wuerde sonst als uuid-Castfehler zum 500.
    if (standortId !== undefined && !z.string().uuid().safeParse(standortId).success) {
      throw new BadRequestException("Ungültige Einrichtung.");
    }
    return this.aufgaben.findeAlle({
      zimmerId,
      standortId,
      zugewiesenAn,
      nurEigene: nurEigene === "true",
      offen: offen === "true" ? true : offen === "false" ? false : undefined,
      faelligBis,
      erledigtSeit: erledigtSeitGeprueft.success ? erledigtSeitGeprueft.data : undefined,
      prioritaet: prioritaetGeprueft.success ? (prioritaetGeprueft.data as AufgabePrioritaet) : undefined,
      sortierung: sortierung === "prioritaet" ? "prioritaet" : "faelligkeit",
    });
  }

  @Get("aufgaben/anzahl-offen")
  async anzahlOffen() {
    return this.aufgaben.zaehleOffene();
  }

  @Post("aufgaben")
  async anlegen(@Body() body: unknown) {
    // safeParse statt parse: es gibt keinen globalen ZodError-Filter (CLAUDE.md).
    const geprueft = anlegenSchema.safeParse(body);
    if (!geprueft.success) throw new BadRequestException(geprueft.error.issues[0]?.message ?? "Ungültige Angaben.");
    return this.aufgaben.anlegen(geprueft.data);
  }

  @Patch("aufgaben/:id")
  async aktualisieren(@Param("id") id: string, @Body() body: unknown) {
    const geprueft = aktualisierenSchema.safeParse(body);
    if (!geprueft.success) throw new BadRequestException(geprueft.error.issues[0]?.message ?? "Ungültige Angaben.");
    return this.aufgaben.aktualisieren(id, geprueft.data);
  }

  // Bewusst kein @Body() hier: erledigt_am/erledigt_von werden ausschliesslich
  // serverseitig gesetzt (siehe aufgabe.service.ts), ein manipulierter
  // Body wird nicht nur ignoriert, sondern gar nicht erst gelesen.
  @Patch("aufgaben/:id/erledigen")
  async erledigen(@Param("id") id: string) {
    return this.aufgaben.erledigen(id);
  }

  @Delete("aufgaben/:id")
  async loeschen(@Param("id") id: string) {
    await this.aufgaben.loeschen(id);
    return { ok: true };
  }
}
