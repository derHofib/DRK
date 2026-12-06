import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from "@nestjs/common";
import { z } from "zod";
import { AUFGABE_AUSLOESER, AUFGABE_MAX_SCHRITTE, AUFGABE_REGEL_VORLAGEN, type AufgabeAusloeser } from "@zimmerakte/shared";
import { Authenticated } from "../common/authenticated.decorator";
import { AufgabeRegelService } from "./aufgabe-regel.service";

const ausloeserWerte = Object.keys(AUFGABE_AUSLOESER) as [AufgabeAusloeser, ...AufgabeAusloeser[]];

// Dieselben Grenzen wie die CHECKs in 0097/0098 -- hier, damit es ein 400 mit
// verstaendlichem Text wird statt eines 500 aus der Datenbank.
const eingabeSchema = z.object({
  name: z.string().trim().min(1, "Bitte einen Namen angeben.").max(120),
  ausloeser: z.enum(ausloeserWerte),
  abstandWert: z.number().int().min(0).max(365),
  abstandEinheit: z.enum(["tage", "wochen", "monate"]),
  richtung: z.enum(["vor", "nach"]),
  alleStandorte: z.boolean(),
  standortIds: z.array(z.uuid()).max(200),
  titel: z.string().trim().min(1, "Bitte einen Titel angeben.").max(200),
  beschreibung: z.string().trim().max(2000).nullable(),
  prioritaet: z.enum(["niedrig", "normal", "hoch"]),
  schritte: z.array(z.string().trim().max(200, "Ein Schritt hat höchstens 200 Zeichen.")).max(AUFGABE_MAX_SCHRITTE),
  empfaenger: z
    .array(z.enum(["bezugsbetreuung", "einrichtungsleitung", "bereichsleitung", "person", "team", "beteiligt"]))
    .min(1, "Bitte auswählen, wer die Aufgabe bekommt.")
    .max(6)
    .refine((l) => new Set(l).size === l.length, "Jede Rolle nur einmal."),
  empfaengerBenutzerId: z.uuid().nullable(),
  jePerson: z.boolean(),
  faelligBezug: z.enum(["anlage", "stichtag"]),
  faelligTage: z.number().int().min(-365).max(365),
  nachholen: z.boolean(),
  formularId: z.uuid().nullable(),
  zeitplanAb: z.iso.date("Bitte ein gültiges Datum für den ersten Termin angeben.").nullable(),
  nachfassenTage: z.number().int().min(1, "Nachfassen frühestens nach einem Tag.").max(90).nullable(),
  nachfassenAn: z.enum(["einrichtungsleitung", "bereichsleitung"]).nullable(),
});

const anlegenSchema = eingabeSchema.extend({
  vorlage: z
    .string()
    .refine((v) => AUFGABE_REGEL_VORLAGEN.some((x) => x.schluessel === v), "Unbekannte Vorlage.")
    .nullable()
    .optional(),
});

const probeSchema = z.object({ regel: eingabeSchema, regelId: z.uuid().nullable().optional() });
const aktivSchema = z.object({ aktiv: z.boolean() });

function pruefe<T>(schema: z.ZodType<T>, body: unknown): T {
  // safeParse: es gibt keinen globalen ZodError-Filter (CLAUDE.md).
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues[0]?.message ?? "Ungültige Angaben.");
  return r.data;
}

function pruefeId(id: string): void {
  if (!z.uuid().safeParse(id).success) throw new BadRequestException("Ungültige Regel.");
}

@Controller("aufgaben-regeln")
@Authenticated()
export class AufgabeRegelController {
  constructor(private readonly regeln: AufgabeRegelService) {}

  @Get()
  async liste() {
    return this.regeln.liste();
  }

  @Get("vorlagen")
  vorlagen() {
    return this.regeln.vorlagen();
  }

  /** POST, weil die (noch ungespeicherte) Regel im Body steht; legt nichts an. */
  @Post("probelauf")
  @HttpCode(200)
  async probelauf(@Body() body: unknown) {
    const { regel, regelId } = pruefe(probeSchema, body);
    return this.regeln.probelauf(regel, regelId ?? null);
  }

  /** Fuer die Akte; prueft den Aktenzugriff, nicht das Regel-Recht. */
  @Get("fuer-klient/:klientId")
  async fuerKlient(@Param("klientId") klientId: string) {
    if (!z.uuid().safeParse(klientId).success) throw new BadRequestException("Ungültige Klient:in.");
    return this.regeln.fuerKlient(klientId);
  }

  @Get(":id")
  async eine(@Param("id") id: string) {
    pruefeId(id);
    return this.regeln.eine(id);
  }

  @Post()
  async anlegen(@Body() body: unknown) {
    const { vorlage, ...eingabe } = pruefe(anlegenSchema, body);
    return this.regeln.anlegen(eingabe, vorlage ?? null);
  }

  @Put(":id")
  async aendern(@Param("id") id: string, @Body() body: unknown) {
    pruefeId(id);
    return this.regeln.aendern(id, pruefe(eingabeSchema, body));
  }

  @Patch(":id/aktiv")
  async aktivSetzen(@Param("id") id: string, @Body() body: unknown) {
    pruefeId(id);
    return this.regeln.aktivSetzen(id, pruefe(aktivSchema, body).aktiv);
  }

  @Delete(":id")
  @HttpCode(204)
  async loeschen(@Param("id") id: string) {
    pruefeId(id);
    await this.regeln.loeschen(id);
  }
}
