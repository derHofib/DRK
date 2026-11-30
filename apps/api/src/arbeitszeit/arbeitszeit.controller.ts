import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import { ARBEITSZEIT_ZEITARTEN, BUNDESLAND_LABEL, type ArbeitszeitRegelwerkWerte } from "@zimmerakte/shared";
import { Authenticated } from "../common/authenticated.decorator";
import { ArbeitszeitService } from "./arbeitszeit.service";

// safeParse + BadRequestException: es gibt keinen globalen ZodError-Filter fuer
// 400 (CLAUDE.md), ein durchgereichter ZodError waere ein 500.
function pruefe<T>(schema: z.ZodType<T>, wert: unknown): T {
  const r = schema.safeParse(wert);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ` : "") + i.message).join(" "));
  return r.data;
}

const zeitart = z.enum(ARBEITSZEIT_ZEITARTEN as [string, ...string[]]) as unknown as z.ZodType<(typeof ARBEITSZEIT_ZEITARTEN)[number]>;
const zeitpunkt = z.string().datetime({ offset: true });
const monat = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Monat im Format JJJJ-MM.");
const uhrzeit = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Uhrzeit im Format HH:MM.");
const grund = z.string().trim().min(1, "Grund darf nicht leer sein.").max(1000);

const stempelSchema = z
  .object({
    aktion: z.enum(["beginn", "wechsel", "ende"]),
    zeitart: zeitart.optional(),
    dienstartId: z.string().uuid().nullable().optional(),
    standortId: z.string().uuid().nullable().optional(),
    geraetezeit: zeitpunkt.optional(),
    pause: z.object({ beginn: zeitpunkt, ende: zeitpunkt }).nullable().optional(),
    keinePauseMoeglich: z.boolean().optional(),
  })
  .strict();

const dienstSchema = z
  .object({
    benutzerId: z.string().uuid().optional(),
    dienstartId: z.string().uuid().nullable().optional(),
    standortId: z.string().uuid().nullable().optional(),
    abschnitte: z.array(z.object({ zeitart, beginn: zeitpunkt, ende: zeitpunkt }).strict()).min(1).max(40),
    grund,
  })
  .strict();

const lohnart = z.string().trim().regex(/^[0-9]{0,6}$/, "Lohnart: bis zu 6 Ziffern.");
const regelwerkSchema = z
  .object({
    giltAb: z.string().date(),
    notiz: z.string().trim().max(1000).nullable().optional(),
    werte: z
      .object({
        name: z.string().trim().min(1).max(80),
        bundesland: z.enum(Object.keys(BUNDESLAND_LABEL) as [string, ...string[]]),
        vollzeitWochenminuten: z.number().int().min(60).max(48 * 60),
        ausgleichszeitraumWochen: z.number().int().min(1).max(52),
        tarifGrundlage: z.string().trim().min(1).max(300).nullable(),
        ueber10StundenMitBereitschaft: z.boolean(),
        ruhezeitVerkuerzung: z.boolean(),
        bereitschaftBewertungProzent: z.number().min(0).max(100),
        rufbereitschaftBewertungProzent: z.number().min(0).max(100),
        pauseInBereitschaftAbfragen: z.boolean(),
        nachtragFristTage: z.number().int().min(0).max(14),
        kontoObergrenzeMinuten: z.number().int().min(0).max(1000 * 60).nullable(),
        kontoUntergrenzeMinuten: z.number().int().min(-1000 * 60).max(0).nullable(),
        zuschlaege: z
          .array(
            z.object({ art: z.enum(["nacht", "samstag", "sonntag", "feiertag"]), von: uhrzeit, bis: uhrzeit, prozent: z.number().min(0).max(300), lohnart }).strict()
          )
          .max(20),
        lohnarten: z.object({ arbeit: lohnart, bereitschaft: lohnart, rufbereitschaft: lohnart, abwesenheit: lohnart }).strict(),
      })
      .strict(),
  })
  .strict();

const dienstartSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    bereitschaftVon: uhrzeit.nullable(),
    bereitschaftBis: uhrzeit.nullable(),
    rufbereitschaftIstArbeitszeit: z.boolean(),
    reihenfolge: z.number().int().min(0).max(1000),
    aktiv: z.boolean(),
  })
  .strict()
  .refine((d) => (d.bereitschaftVon === null) === (d.bereitschaftBis === null), { message: "Bereitschaft braucht Beginn und Ende." });

const vertragSchema = z
  .object({
    giltAb: z.string().date(),
    wochenminuten: z.number().int().min(0).max(60 * 60).nullable(),
    personalnummer: z.string().trim().regex(/^[0-9A-Za-z-]{1,20}$/, "Personalnummer: Ziffern, Buchstaben, Bindestrich.").nullable(),
    minijob: z.boolean(),
    jugendlich: z.boolean(),
    kontoUebertragMinuten: z.number().int().min(-60000).max(60000),
  })
  .strict();

const einstellungSchema = z
  .object({
    beraternummer: z.string().regex(/^[0-9]{4,7}$/, "Beraternummer: 4 bis 7 Ziffern.").nullable(),
    mandantennummer: z.string().regex(/^[0-9]{1,5}$/, "Mandantennummer: 1 bis 5 Ziffern.").nullable(),
  })
  .strict();

@Controller("arbeitszeit")
@Authenticated()
export class ArbeitszeitController {
  constructor(private readonly az: ArbeitszeitService) {}

  @Get("rechte")
  rechte() {
    return this.az.meineRechte();
  }

  @Get("status")
  status() {
    return this.az.status();
  }

  // Idempotency-Key wie Kassenbuch und Stunden: die Offline-Warteschlange
  // schickt denselben Druck notfalls mehrmals.
  @Post("stempeln")
  @HttpCode(200)
  async stempeln(@Body() body: unknown, @Headers("idempotency-key") schluessel: string | undefined, @Res({ passthrough: true }) res: Response) {
    if (schluessel !== undefined && !z.string().uuid().safeParse(schluessel).success) throw new BadRequestException("Idempotency-Key muss eine UUID sein.");
    const e = pruefe(stempelSchema, body);
    if (e.aktion === "wechsel" && !e.zeitart) throw new BadRequestException("Beim Wechsel fehlt die Zeitart.");
    const { status, wiederholt } = await this.az.stempeln(e, schluessel);
    if (wiederholt) res.setHeader("Idempotency-Replayed", "true");
    return status;
  }

  @Get("monat")
  monat(@Query("monat") m: unknown, @Query("benutzerId") benutzerId: unknown) {
    return this.az.monat(pruefe(monat, m), benutzerId ? pruefe(z.string().uuid(), benutzerId) : undefined);
  }

  @Get("team")
  team(@Query("monat") m: unknown) {
    return this.az.team(pruefe(monat, m));
  }

  @Post("dienste")
  nachtragen(@Body() body: unknown) {
    return this.az.dienstNachtragen(pruefe(dienstSchema, body));
  }

  @Put("dienste/:id")
  korrigieren(@Param("id", new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const e = pruefe(dienstSchema, body);
    if (e.benutzerId) throw new BadRequestException("Die Person eines Dienstes lässt sich nicht ändern.");
    return this.az.dienstKorrigieren(id, e);
  }

  @Post("dienste/:id/entfernen")
  @HttpCode(204)
  entfernen(@Param("id", new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.az.dienstEntfernen(id, pruefe(z.object({ grund }).strict(), body).grund);
  }

  @Get("dienste/:id/verlauf")
  verlauf(@Param("id", new ParseUUIDPipe()) id: string) {
    return this.az.verlauf(id);
  }

  @Post("begruendungen")
  @HttpCode(204)
  begruenden(@Body() body: unknown) {
    return this.az.begruenden(
      pruefe(
        z.object({ benutzerId: z.string().uuid(), dienstId: z.string().uuid(), regel: z.string().regex(/^[a-z0-9_]{1,40}$/), text: grund }).strict(),
        body
      )
    );
  }

  @Post("monat/:monat/bestaetigen")
  @HttpCode(200)
  bestaetigen(@Param("monat") m: string) {
    return this.az.bestaetigen(pruefe(monat, m));
  }

  @Post("monat/:monat/abzeichnen")
  @HttpCode(200)
  abzeichnen(@Param("monat") m: string, @Body() body: unknown) {
    return this.az.abzeichnen(pruefe(monat, m), pruefe(z.object({ benutzerId: z.string().uuid() }).strict(), body).benutzerId);
  }

  @Post("monat/:monat/zurueckgeben")
  @HttpCode(200)
  zurueckgeben(@Param("monat") m: string, @Body() body: unknown) {
    const e = pruefe(z.object({ benutzerId: z.string().uuid(), notiz: grund }).strict(), body);
    return this.az.zurueckgeben(pruefe(monat, m), e.benutzerId, e.notiz);
  }

  @Get("regelwerk")
  regelwerk() {
    return this.az.regelwerk();
  }

  @Post("regelwerk")
  regelwerkAnlegen(@Body() body: unknown) {
    const e = pruefe(regelwerkSchema, body);
    return this.az.regelwerkAnlegen(e.giltAb, e.werte as ArbeitszeitRegelwerkWerte, e.notiz ?? null);
  }

  @Get("dienstarten")
  dienstarten() {
    return this.az.dienstarten();
  }

  @Post("dienstarten")
  dienstartAnlegen(@Body() body: unknown) {
    return this.az.dienstartSpeichern(null, pruefe(dienstartSchema, body));
  }

  @Put("dienstarten/:id")
  dienstartAendern(@Param("id", new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.az.dienstartSpeichern(id, pruefe(dienstartSchema, body));
  }

  @Get("vertraege/:benutzerId")
  vertraege(@Param("benutzerId", new ParseUUIDPipe()) benutzerId: string) {
    return this.az.vertraege(benutzerId);
  }

  @Post("vertraege/:benutzerId")
  vertragAnlegen(@Param("benutzerId", new ParseUUIDPipe()) benutzerId: string, @Body() body: unknown) {
    return this.az.vertragAnlegen(benutzerId, pruefe(vertragSchema, body));
  }

  @Get("einstellung")
  einstellung() {
    return this.az.einstellung();
  }

  @Put("einstellung")
  einstellungSpeichern(@Body() body: unknown) {
    return this.az.einstellungSpeichern(pruefe(einstellungSchema, body));
  }

  @Get("lohnexport")
  lohnVorschau(@Query("monat") m: unknown) {
    return this.az.lohnVorschau(pruefe(monat, m));
  }

  @Post("lohnexport")
  async lohnExport(@Body() body: unknown, @Res() res: Response) {
    const e = pruefe(z.object({ monat, format: z.enum(["lodas", "csv"]) }).strict(), body);
    const datei = await this.az.lohnExport(e.monat, e.format);
    res.setHeader("Content-Type", datei.mime);
    res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(datei.dateiname)}"`);
    res.send(datei.inhalt);
  }
}
