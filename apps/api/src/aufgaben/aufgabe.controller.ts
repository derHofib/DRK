import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import { Authenticated } from "../common/authenticated.decorator";
import type { AufgabenImHausDto, AufgabenZaehlerDto, AufgabeVerlaufDto } from "@zimmerakte/shared";
import { FreigabeService } from "../freigaben/freigabe.service";
import { AufgabePrioritaet, AufgabeService, MAX_SCHRITTE, MAX_ZUSTAENDIGE } from "./aufgabe.service";

const prioritaetSchema = z.enum(["niedrig", "normal", "hoch"]);
const wiederholungSchema = z.enum(["taeglich", "woechentlich", "monatlich", "jaehrlich"]);
// "HH:MM" -- Sekunden braucht eine Aufgabe nicht.
const uhrzeitSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Uhrzeit als HH:MM angeben.");
const intervallSchema = z.number().int().min(1).max(99);
const zustaendigeSchema = z.array(z.uuid()).max(MAX_ZUSTAENDIGE, `Höchstens ${MAX_ZUSTAENDIGE} Zuständige.`);
const schritteSchema = z
  .array(z.string().trim().max(200, "Ein Schritt hat höchstens 200 Zeichen."))
  .max(MAX_SCHRITTE, `Höchstens ${MAX_SCHRITTE} Schritte.`);
const schrittSetzenSchema = z.object({ erledigt: z.boolean() });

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
  zimmerId: z.uuid().optional(),
  standortId: z.uuid().optional(),
  raumId: z.uuid().optional(),
  klientId: z.uuid().optional(),
  zustaendigIds: zustaendigeSchema.optional(),
  schritte: schritteSchema.optional(),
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
    zustaendigIds: zustaendigeSchema.optional(),
    topf: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Mindestens ein Feld muss angegeben werden.");

@Controller()
@Authenticated()
export class AufgabeController {
  constructor(
    private readonly aufgaben: AufgabeService,
    private readonly freigaben: FreigabeService
  ) {}

  @Get("aufgaben")
  async liste(
    @Query("zimmerId") zimmerId?: string,
    @Query("standortId") standortId?: string,
    @Query("klientId") klientId?: string,
    @Query("zustaendig") zustaendig?: string,
    @Query("ansicht") ansicht?: string,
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
    for (const [wert, meldung] of [
      [standortId, "Ungültige Einrichtung."],
      [klientId, "Ungültige Klient:in."],
      [zustaendig, "Ungültige Person."],
      [zimmerId, "Ungültiges Zimmer."],
    ] as const) {
      if (wert !== undefined && !z.uuid().safeParse(wert).success) throw new BadRequestException(meldung);
    }
    const ansichtGeprueft = z.enum(["meine", "topf", "team", "erledigt"]).safeParse(ansicht);
    if (ansicht !== undefined && !ansichtGeprueft.success) throw new BadRequestException("Unbekannte Ansicht.");
    return this.aufgaben.findeAlle({
      zimmerId,
      standortId,
      klientId,
      zustaendig,
      ansicht: ansichtGeprueft.success ? ansichtGeprueft.data : undefined,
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

  /**
   * Die Zahl am Menuepunkt: alles, was bei mir liegt -- offene Aufgaben,
   * fuer die ich (mit) zustaendig bin, und Freigaben, die ich entscheiden
   * darf. Aufgaben ohne Zustaendige zaehlen nicht (Reiter "Im Team").
   */
  @Get("aufgaben/im-haus")
  async imHaus(): Promise<AufgabenImHausDto> {
    return this.aufgaben.imHaus();
  }

  @Get("aufgaben/zaehler")
  async zaehler(): Promise<AufgabenZaehlerDto> {
    const [a, freigaben, koordinieren] = await Promise.all([this.aufgaben.zaehleOffene(), this.freigaben.anzahl(), this.aufgaben.darfKoordinieren()]);
    return {
      aufgaben: a.eigene,
      ueberfaellig: a.eigeneUeberfaellig,
      heute: a.eigeneHeute,
      dieseWoche: a.eigeneDieseWoche,
      freigaben,
      topf: a.imTopf,
      koordinieren,
    };
  }

  @Post("aufgaben")
  async anlegen(@Body() body: unknown) {
    // safeParse statt parse: es gibt keinen globalen ZodError-Filter (CLAUDE.md).
    const geprueft = anlegenSchema.safeParse(body);
    if (!geprueft.success) throw new BadRequestException(geprueft.error.issues[0]?.message ?? "Ungültige Angaben.");
    return this.aufgaben.anlegen(geprueft.data);
  }

  /**
   * 204 ohne Inhalt, wenn die Aufgabe danach fuer mich nicht mehr sichtbar
   * ist (aus einer fremden persoenlichen Aufgabe herausgenommen) -- das ist
   * gewollt, kein Fehler.
   */
  @Patch("aufgaben/:id")
  async aktualisieren(@Param("id") id: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const geprueft = aktualisierenSchema.safeParse(body);
    if (!geprueft.success) throw new BadRequestException(geprueft.error.issues[0]?.message ?? "Ungültige Angaben.");
    const ergebnis = await this.aufgaben.aktualisieren(id, geprueft.data);
    if (ergebnis === null) res.status(204);
    return ergebnis ?? undefined;
  }

  // Bewusst kein @Body() hier: erledigt_am/erledigt_von werden ausschliesslich
  // serverseitig gesetzt (siehe aufgabe.service.ts), ein manipulierter
  // Body wird nicht nur ignoriert, sondern gar nicht erst gelesen.
  /** Aus dem Topf nehmen (0101); 409 mit Namen, wenn jemand schneller war. */
  @Post("aufgaben/:id/uebernehmen")
  async uebernehmen(@Param("id") id: string) {
    if (!z.uuid().safeParse(id).success) throw new BadRequestException("Ungültige Kennung.");
    return this.aufgaben.uebernehmen(id);
  }

  /** Zurück in den Topf: die Person selbst oder die Leitung. */
  @Post("aufgaben/:id/zurueckgeben")
  async zurueckgeben(@Param("id") id: string, @Res({ passthrough: true }) res: Response) {
    if (!z.uuid().safeParse(id).success) throw new BadRequestException("Ungültige Kennung.");
    const ergebnis = await this.aufgaben.zurueckgeben(id);
    if (ergebnis === null) res.status(204);
    return ergebnis ?? undefined;
  }

  @Get("aufgaben/:id/verlauf")
  async verlauf(@Param("id") id: string): Promise<AufgabeVerlaufDto> {
    if (!z.uuid().safeParse(id).success) throw new BadRequestException("Ungültige Kennung.");
    return this.aufgaben.verlauf(id);
  }

  @Patch("aufgaben/:id/erledigen")
  async erledigen(@Param("id") id: string) {
    return this.aufgaben.erledigen(id);
  }

  /** Haken an einem Schritt; Person und Zeit setzt der Server. */
  @Patch("aufgaben/:id/schritte/:schrittId")
  async schrittSetzen(@Param("id") id: string, @Param("schrittId") schrittId: string, @Body() body: unknown) {
    if (!z.uuid().safeParse(id).success || !z.uuid().safeParse(schrittId).success) throw new BadRequestException("Ungültige Kennung.");
    const geprueft = schrittSetzenSchema.safeParse(body);
    if (!geprueft.success) throw new BadRequestException("erledigt muss true oder false sein.");
    return this.aufgaben.schrittSetzen(id, schrittId, geprueft.data.erledigt);
  }

  @Delete("aufgaben/:id")
  async loeschen(@Param("id") id: string) {
    await this.aufgaben.loeschen(id);
    return { ok: true };
  }
}
