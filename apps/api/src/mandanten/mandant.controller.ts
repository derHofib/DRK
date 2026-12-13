import { Body, Controller, Get, Patch } from "@nestjs/common";
import { z } from "zod";
import { Authenticated } from "../common/authenticated.decorator";
import { MandantService } from "./mandant.service";

// Case-insensitiv annehmen, klein speichern: der CHECK in Migration 0019/
// 0029 laesst nur Kleinbuchstaben zu, ein <input type="color"> liefert aber
// je nach Browser "#5EC4C0". Normalisieren statt ablehnen -- eine gueltige
// Farbe soll nicht an der Schreibweise scheitern.
const hexFarbe = (beispiel: string) =>
  z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, `Bitte eine Farbe als Hex-Wert angeben, z. B. ${beispiel}.`)
    .transform((wert) => wert.toLowerCase());

// Beide Felder optional, aber mindestens eins muss da sein -- die
// Traegerfarbe und die dunkle Grundfarbe werden im Einstellungsformular
// unabhaengig voneinander gespeichert (siehe Einstellungen.tsx), teilen
// sich aber denselben Endpunkt und dieselbe Rollenpruefung.
const erscheinungsbildSchema = z
  .object({
    akzentfarbe: hexFarbe("#2d6a4f").optional(),
    dunkelGrundfarbe: hexFarbe("#10131a").optional(),
  })
  .refine((wert) => wert.akzentfarbe !== undefined || wert.dunkelGrundfarbe !== undefined, {
    message: "Mindestens akzentfarbe oder dunkelGrundfarbe angeben.",
  });

// Dieselben Grenzen wie CHAT_LOESCHFRIST_MIN/MAX_TAGE in @zimmerakte/shared und
// der CHECK in Migration 0061 -- hier bewusst als Zahl statt als Import: die
// API darf aus shared nur Typen beziehen. Das Paket liefert rohes TypeScript
// (main: src/index.ts), und im Docker-Image (node:20, pnpm deploy) gibt es
// niemanden, der es zur Laufzeit uebersetzt -- ein Wert-Import laesst den
// Container beim Start mit "Unexpected token 'export'" abbrechen.
const CHAT_LOESCHFRIST_MIN_TAGE = 7;
const CHAT_LOESCHFRIST_MAX_TAGE = 3650;

const chatLoeschfristSchema = z.object({
  tage: z
    .number()
    .int("Bitte ganze Tage angeben.")
    .min(CHAT_LOESCHFRIST_MIN_TAGE, `Mindestens ${CHAT_LOESCHFRIST_MIN_TAGE} Tage.`)
    .max(CHAT_LOESCHFRIST_MAX_TAGE, `Höchstens ${CHAT_LOESCHFRIST_MAX_TAGE} Tage.`),
});

// Wie oben: Zahlen statt Import aus shared, gleiche Grenzen wie der CHECK in 0070.
// null schaltet die automatische Loeschung aus.
const KLIENT_LOESCHFRIST_MIN_TAGE = 30;
const KLIENT_LOESCHFRIST_MAX_TAGE = 7300;

const klientLoeschfristSchema = z.object({
  tage: z
    .number()
    .int("Bitte ganze Tage angeben.")
    .min(KLIENT_LOESCHFRIST_MIN_TAGE, `Mindestens ${KLIENT_LOESCHFRIST_MIN_TAGE} Tage.`)
    .max(KLIENT_LOESCHFRIST_MAX_TAGE, `Höchstens ${KLIENT_LOESCHFRIST_MAX_TAGE} Tage.`)
    .nullable(),
});

const rueckmeldungWeitergabeSchema = z.object({ aktiv: z.boolean() });

@Controller("mandant")
@Authenticated()
export class MandantController {
  constructor(private readonly mandant: MandantService) {}

  @Get("me")
  async me() {
    return this.mandant.findEigenenMandanten();
  }

  @Get("me/einstellungen-rechte")
  async einstellungenRechte() {
    return this.mandant.einstellungenRechte();
  }

  /**
   * Die Rollenpruefung sitzt bewusst im Service, nicht hier: dort liegt sie
   * neben dem SQL, das sie schuetzt, und gilt auch fuer jeden kuenftigen
   * Aufrufer, der nicht ueber diesen Controller kommt.
   */
  @Patch("me")
  async erscheinungsbildAendern(@Body() body: unknown) {
    // .parse() statt safeParse(): ein durchgereichter ZodError wird global
    // von ZodExceptionFilter (common/zod-exception.filter.ts) in ein 400
    // uebersetzt, wie fuer jeden anderen Controller auch. Vor dessen
    // Einfuehrung war das hier lokal mit safeParse + BadRequestException
    // geloest -- siehe Commit-Historie, falls das Muster woanders noch
    // gebraucht wird.
    const patch = erscheinungsbildSchema.parse(body);
    return this.mandant.aktualisiereErscheinungsbild(patch);
  }

  @Patch("me/chat-loeschfrist")
  async chatLoeschfristSetzen(@Body() body: unknown) {
    return this.mandant.setzeChatLoeschfrist(chatLoeschfristSchema.parse(body).tage);
  }

  @Patch("me/klient-loeschfrist")
  async klientLoeschfristSetzen(@Body() body: unknown) {
    return this.mandant.setzeKlientLoeschfrist(klientLoeschfristSchema.parse(body).tage);
  }

  @Patch("me/rueckmeldung-weitergabe")
  async rueckmeldungWeitergabeSetzen(@Body() body: unknown) {
    return this.mandant.setzeRueckmeldungWeitergabe(rueckmeldungWeitergabeSchema.parse(body).aktiv);
  }

  @Patch("me/einladung-2fa-pflicht")
  async einladung2faPflichtSetzen(@Body() body: unknown) {
    return this.mandant.setzeEinladung2faPflicht(rueckmeldungWeitergabeSchema.parse(body).aktiv);
  }
}
