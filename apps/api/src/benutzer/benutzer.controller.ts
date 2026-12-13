import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from "@nestjs/common";
import { z } from "zod";
import { Authenticated } from "../common/authenticated.decorator";
import { BenutzerService } from "./benutzer.service";

// Kein Passwort mehr (Migration 0105): die Person legt es ueber den
// Einladungslink selbst fest. Ein mitgeschicktes "passwort" wird von zod
// verworfen, nicht stillschweigend gespeichert.
const anlegenSchema = z.object({
  name: z.string().trim().min(1),
  email: z.email(),
  einladen: z.boolean().default(true),
});

const emailSchema = z.object({ email: z.email() });

const standorteSetzenSchema = z.object({
  standortIds: z.array(z.uuid()),
});

const standortRegelSchema = z.object({ ausRang: z.boolean() });

const aktivSetzenSchema = z.object({ aktiv: z.boolean() });

// null = Person verliert jede Position (und damit alle Rechte).
// accountTypId waehlt einen Rang auch dann, wenn es dafuer noch keine Position gibt.
const positionWechselnSchema = z.union([
  z.object({ positionId: z.uuid().nullable() }),
  // einheitIds = die Einrichtungen, an denen die Person arbeitet (ersetzt den
  // bisherigen Stand); ohne Angabe bleiben ihre Standorte unveraendert.
  z.object({ accountTypId: z.uuid(), einheitIds: z.array(z.uuid()).optional() }),
]);

@Controller("benutzer")
@Authenticated()
export class BenutzerController {
  constructor(private readonly benutzer: BenutzerService) {}

  @Get()
  async list() {
    return this.benutzer.findeAlleImEigenenMandanten();
  }

  // Vor allen ":id"-Routen und bewusst ohne Rechtepruefung: jede
  // angemeldete Person darf ihren EIGENEN Namen und ihre Positionen sehen
  // (Benutzerblock in der Seitenleiste). Welche Person gemeint ist, kommt aus
  // dem verifizierten Token, nie aus dem Request.
  @Get("ich")
  async ich() {
    return this.benutzer.findeEigenes();
  }

  // Vorschau und Umschalten der Standortregel (Migration 0084). Rechte im
  // Service, neben dem SQL, das sie schuetzen.
  @Get("standort-sicht/vorschau")
  async standortSichtVorschau() {
    return this.benutzer.standortSichtVorschau();
  }

  @Put("standort-sicht/regel")
  async standortRegelSetzen(@Body() body: unknown) {
    const eingabe = standortRegelSchema.safeParse(body);
    if (!eingabe.success) throw new BadRequestException("Erwartet { ausRang: true | false }.");
    return this.benutzer.standortRegelSetzen(eingabe.data.ausRang);
  }

  // Fruehere Konten zur Eingabe im Anlegen-Dialog (vor den ":id"-Routen).
  @Get("aehnlich")
  async aehnlich(@Query("name") name?: string, @Query("email") email?: string) {
    return this.benutzer.aehnliche(String(name ?? "").slice(0, 200), String(email ?? "").slice(0, 320));
  }

  @Get(":id/zustaendigkeiten")
  async zustaendigkeiten(@Param("id", new ParseUUIDPipe()) id: string) {
    return this.benutzer.zustaendigkeit(id);
  }

  @Post()
  async anlegen(@Body() body: unknown) {
    return this.benutzer.anlegen(anlegenSchema.parse(body));
  }

  @Post(":id/einladung")
  async einladungErneuern(@Param("id", new ParseUUIDPipe()) id: string) {
    return this.benutzer.einladungErneuern(id);
  }

  @Delete(":id/einladung")
  @HttpCode(204)
  async einladungZurueckziehen(@Param("id", new ParseUUIDPipe()) id: string) {
    await this.benutzer.einladungZurueckziehen(id);
  }

  @Patch(":id/email")
  async emailKorrigieren(@Param("id", new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.benutzer.emailKorrigieren(id, emailSchema.parse(body).email);
  }

  @Post(":id/reaktivieren")
  async reaktivieren(@Param("id", new ParseUUIDPipe()) id: string) {
    return this.benutzer.reaktivierenMitEinladung(id);
  }

  @Post(":id/passwort-reset")
  async passwortResetErstellen(@Param("id") id: string) {
    return this.benutzer.passwortResetErstellen(id);
  }

  @Put(":id/standorte")
  async standorteSetzen(@Param("id") id: string, @Body() body: unknown) {
    const { standortIds } = standorteSetzenSchema.parse(body);
    return this.benutzer.standorteSetzen(id, standortIds);
  }

  @Patch(":id/aktiv")
  async aktivSetzen(@Param("id") id: string, @Body() body: unknown) {
    // safeParse statt parse: es gibt keinen globalen ZodError-Filter, ein
    // durchgereichter ZodError waere ein 500 (siehe CLAUDE.md).
    const eingabe = aktivSetzenSchema.safeParse(body);
    if (!eingabe.success) {
      throw new BadRequestException("Erwartet { aktiv: true | false }.");
    }
    return this.benutzer.aktivSetzen(id, eingabe.data.aktiv);
  }

  @Put(":id/position")
  async positionWechseln(@Param("id") id: string, @Body() body: unknown) {
    const eingabe = positionWechselnSchema.safeParse(body);
    if (!eingabe.success) {
      throw new BadRequestException("Erwartet { positionId: <uuid> | null } oder { accountTypId: <uuid> }.");
    }
    return "accountTypId" in eingabe.data
      ? this.benutzer.positionWechseln(id, null, eingabe.data.accountTypId, eingabe.data.einheitIds)
      : this.benutzer.positionWechseln(id, eingabe.data.positionId);
  }
}
