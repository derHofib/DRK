import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";
import { Authenticated } from "../common/authenticated.decorator";
import { ZimmerService } from "./zimmer.service";
import { ZimmerSteckbriefService } from "./zimmer-steckbrief.service";
import { erkenneBildTyp } from "../common/datei";
import { leseRohKoerper } from "../common/roh-koerper";
import {
  aktualisierenSchema,
  anlegenSchema,
  inventarAendernSchema,
  inventarEingabeSchema,
  kapazitaetSchema,
  merkmalAendernSchema,
  merkmalEingabeSchema,
  vorlageEingabeSchema,
  mieteEingabeSchema,
  pruefenSchema,
  reihenfolgeSchema,
  serieSchema,
  zaehlerEingabeSchema,
  zaehlerNummerSchema,
  zaehlerstandSchema,
} from "./zimmer.schemas";

/** Ein aktuelles Handyfoto hat 3-12 MB; mehr wird vor dem Verkleinern nicht angenommen (wie Profilbilder). */
const MAX_FOTO_BYTES = 15_000_000;

const kapazitaetAendernSchema = z.object({
  neueKapazitaet: kapazitaetSchema,
});

const kapazitaetEntscheidenSchema = z.object({
  entscheidung: z.enum(["bestaetigt", "abgelehnt"]),
  grund: z.string().min(1).optional(),
});

@Controller("zimmer")
@Authenticated()
export class ZimmerController {
  constructor(
    private readonly zimmer: ZimmerService,
    private readonly steckbrief: ZimmerSteckbriefService
  ) {}

  @Get()
  async list() {
    return this.zimmer.findeAlle();
  }

  @Post()
  async anlegen(@Body() body: unknown) {
    return this.zimmer.anlegen(anlegenSchema.parse(body));
  }

  // Feste Pfade VOR ":id"-Pfaden, sonst faengt ":id" sie ab.
  @Post("serie")
  async serie(@Body() body: unknown) {
    return this.zimmer.serie(serieSchema.parse(body));
  }

  @Post("pruefen")
  async pruefen(@Body() body: unknown) {
    const { standortId, nummern } = pruefenSchema.parse(body);
    return this.zimmer.nummernPruefen(standortId, nummern);
  }

  @Get("vorlagen")
  async vorlagen() {
    return this.steckbrief.vorlagen();
  }

  @Post("vorlagen")
  async vorlageAnlegen(@Body() body: unknown) {
    return this.steckbrief.vorlageSpeichern(null, vorlageEingabeSchema.parse(body));
  }

  @Put("vorlagen/:vorlageId")
  async vorlageAendern(@Param("vorlageId", new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.steckbrief.vorlageSpeichern(id, vorlageEingabeSchema.parse(body));
  }

  @Delete("vorlagen/:vorlageId")
  async vorlageLoeschen(@Param("vorlageId", new ParseUUIDPipe()) id: string) {
    return this.steckbrief.vorlageLoeschen(id);
  }

  @Get("merkmale")
  async merkmale() {
    return this.steckbrief.merkmale();
  }

  @Post("merkmale")
  async merkmalAnlegen(@Body() body: unknown) {
    return this.steckbrief.merkmalAnlegen(merkmalEingabeSchema.parse(body).bezeichnung);
  }

  @Put("merkmale/reihenfolge")
  async merkmaleReihenfolge(@Body() body: unknown) {
    return this.steckbrief.merkmaleReihenfolge(reihenfolgeSchema.parse(body).ids);
  }

  @Patch("merkmale/:merkmalId")
  async merkmalAendern(@Param("merkmalId", new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.steckbrief.merkmalAendern(id, merkmalAendernSchema.parse(body));
  }

  @Delete("merkmale/:merkmalId")
  async merkmalLoeschen(@Param("merkmalId", new ParseUUIDPipe()) id: string) {
    return this.steckbrief.merkmalLoeschen(id);
  }

  @Get("inventar-vorschlaege")
  async inventarVorschlaege() {
    return this.steckbrief.inventarVorschlaege();
  }

  @Get(":id/steckbrief")
  async steckbriefLesen(@Param("id", new ParseUUIDPipe()) id: string) {
    return this.steckbrief.steckbrief(id);
  }

  @Patch(":id/reaktivieren")
  async reaktivieren(@Param("id", new ParseUUIDPipe()) id: string) {
    return this.zimmer.reaktivieren(id);
  }

  @Post(":id/inventar")
  async inventarHinzufuegen(@Param("id", new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.steckbrief.inventarHinzufuegen(id, inventarEingabeSchema.parse(body));
  }

  @Patch(":id/inventar/:inventarId")
  async inventarAendern(
    @Param("id", new ParseUUIDPipe()) id: string,
    @Param("inventarId", new ParseUUIDPipe()) inventarId: string,
    @Body() body: unknown
  ) {
    return this.steckbrief.inventarAendern(id, inventarId, inventarAendernSchema.parse(body));
  }

  @Post(":id/zaehler")
  async zaehlerHinzufuegen(@Param("id", new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.steckbrief.zaehlerHinzufuegen(id, zaehlerEingabeSchema.parse(body));
  }

  @Patch(":id/zaehler/:zaehlerId")
  async zaehlerNummer(
    @Param("id", new ParseUUIDPipe()) id: string,
    @Param("zaehlerId", new ParseUUIDPipe()) zaehlerId: string,
    @Body() body: unknown
  ) {
    return this.steckbrief.zaehlerNummerAendern(id, zaehlerId, zaehlerNummerSchema.parse(body).nummer);
  }

  @Post(":id/zaehler/:zaehlerId/staende")
  async zaehlerstand(
    @Param("id", new ParseUUIDPipe()) id: string,
    @Param("zaehlerId", new ParseUUIDPipe()) zaehlerId: string,
    @Body() body: unknown
  ) {
    return this.steckbrief.zaehlerstandErfassen(id, zaehlerId, zaehlerstandSchema.parse(body));
  }

  @Post(":id/miete")
  async miete(@Param("id", new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.steckbrief.mieteErfassen(id, mieteEingabeSchema.parse(body));
  }

  /** Roher Body wie bei Profilbildern (common/roh-koerper.ts); gespeichert wird ein neu kodiertes WebP ohne Metadaten. */
  @Post(":id/fotos")
  async fotoHinzufuegen(@Param("id", new ParseUUIDPipe()) id: string, @Query("beschriftung") beschriftung: string | undefined, @Req() req: Request) {
    const deklariert = (req.headers["content-type"] ?? "").split(";")[0].trim();
    const inhalt = await leseRohKoerper(req, MAX_FOTO_BYTES);
    const erkannt = erkenneBildTyp(inhalt);
    if (!erkannt || erkannt !== deklariert) throw new BadRequestException("Bitte ein Foto im Format JPG, PNG oder WebP hochladen.");
    if (beschriftung && beschriftung.length > 60) throw new BadRequestException("Die Beschriftung ist zu lang (höchstens 60 Zeichen).");
    return this.steckbrief.fotoHinzufuegen(id, inhalt, beschriftung ?? null);
  }

  @Get(":id/fotos/:fotoId")
  async foto(
    @Param("id", new ParseUUIDPipe()) id: string,
    @Param("fotoId", new ParseUUIDPipe()) fotoId: string,
    @Res({ passthrough: false }) res: Response
  ) {
    const foto = await this.steckbrief.foto(id, fotoId);
    if (!foto) throw new NotFoundException("Foto nicht gefunden.");
    res.setHeader("Content-Type", "image/webp");
    res.setHeader("X-Content-Type-Options", "nosniff");
    // Wie Profilbilder: nur dieser Browser, nie ein Zwischen-Cache; die URL
    // traegt ?v=<Version>, ein neues Foto hat eine neue URL.
    res.setHeader("Cache-Control", "private, max-age=86400");
    res.setHeader("ETag", `"${foto.version}"`);
    res.send(foto.inhalt);
  }

  @Delete(":id/fotos/:fotoId")
  async fotoEntfernen(@Param("id", new ParseUUIDPipe()) id: string, @Param("fotoId", new ParseUUIDPipe()) fotoId: string) {
    return this.steckbrief.fotoEntfernen(id, fotoId);
  }

  @Patch(":id")
  async aktualisieren(@Param("id") id: string, @Body() body: unknown) {
    return this.zimmer.aktualisieren(id, aktualisierenSchema.parse(body));
  }

  @Patch(":id/deaktivieren")
  async deaktivieren(@Param("id") id: string) {
    return this.zimmer.deaktivieren(id);
  }

  @Patch(":id/kapazitaet")
  async kapazitaetAendern(@Param("id") id: string, @Body() body: unknown) {
    const { neueKapazitaet } = kapazitaetAendernSchema.parse(body);
    return this.zimmer.kapazitaetAendern(id, neueKapazitaet);
  }

  @Patch("kapazitaetsantraege/:antragId")
  async kapazitaetEntscheiden(@Param("antragId") antragId: string, @Body() body: unknown) {
    const { entscheidung, grund } = kapazitaetEntscheidenSchema.parse(body);
    return this.zimmer.kapazitaetEntscheiden(antragId, entscheidung, grund);
  }

  @Get(":id/belegungsverlauf")
  async belegungsverlauf(@Param("id") id: string) {
    return this.zimmer.belegungsverlauf(id);
  }

  @Post(":id/warteliste")
  async wartelisteHinzufuegen(@Param("id") id: string, @Body() body: unknown) {
    const { klientId } = z.object({ klientId: z.uuid() }).parse(body);
    return this.zimmer.wartelisteHinzufuegen(id, klientId);
  }

  @Delete(":id/warteliste/:eintragId")
  async wartelisteEntfernen(@Param("id") id: string, @Param("eintragId") eintragId: string) {
    return this.zimmer.wartelisteEntfernen(id, eintragId);
  }
}
