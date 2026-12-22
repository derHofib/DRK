import { Body, Controller, Get, HttpCode, Param, Patch, Post } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { z } from "zod";
import { PASSWORT_MIN_LAENGE } from "@zimmerakte/shared";
import { Authenticated, TeilnehmerAuthenticated } from "../common/authenticated.decorator";
import { AuthService } from "./auth.service";

// Enger als die globale Schranke (100/min, app.module.ts) -- das hier sind
// die Endpunkte, an denen ein Angreifer tatsaechlich etwas erraten koennte
// (Passwort, TOTP-Code). 10/min laesst normales Vertippen zu, macht
// Durchprobieren aber unwirtschaftlich langsam.
const RATEN_SCHRANKE = { default: { limit: 10, ttl: 60_000 } };

const loginSchema = z.object({
  mandantSlug: z.string().min(1),
  email: z.email(),
  passwort: z.string().min(1),
});

const totpVerifizierenSchema = z.object({
  pendingToken: z.string().min(1),
  code: z.string().min(6).max(8),
});

const totpCodeSchema = z.object({
  code: z.string().min(6).max(8),
});

const passwortAendernSchema = z.object({
  aktuellesPasswort: z.string().min(1),
  neuesPasswort: z.string().min(PASSWORT_MIN_LAENGE),
});

const passwortResetEinloesenSchema = z.object({
  token: z.string().min(1),
  neuesPasswort: z.string().min(PASSWORT_MIN_LAENGE),
});

const klientEinladungEinloesenSchema = z.object({
  token: z.string().min(1),
  neuesPasswort: z.string().min(PASSWORT_MIN_LAENGE),
});

const einladungTokenSchema = z.object({ token: z.string().min(1).max(200) });

// totpSecret kommt aus /auth/einladung/totp (vom Server erzeugt) zurueck; es
// ist das eigene 2FA-Geheimnis der Person, ein selbst gewaehltes waere kein
// Angriff auf jemand anderen. Format trotzdem eng: Base32, uebliche Laenge.
const einladungAnnehmenSchema = z.object({
  token: z.string().min(1).max(200),
  neuesPasswort: z.string().min(PASSWORT_MIN_LAENGE),
  totp: z
    .object({
      secret: z.string().regex(/^[A-Z2-7]{16,64}$/),
      code: z.string().min(6).max(8),
    })
    .optional(),
});

const klientEmailAendernSchema = z.object({
  token: z.string().min(1),
  neueEmail: z.email(),
  passwort: z.string().min(1),
});

@Controller("auth")
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Throttle(RATEN_SCHRANKE)
  @Post("login")
  async login(@Body() body: unknown) {
    const { mandantSlug, email, passwort } = loginSchema.parse(body);
    return this.auth.login(mandantSlug, email, passwort);
  }

  @Throttle(RATEN_SCHRANKE)
  @Post("login/totp")
  async loginTotp(@Body() body: unknown) {
    const { pendingToken, code } = totpVerifizierenSchema.parse(body);
    return this.auth.totpVerifizieren(pendingToken, code);
  }

  @Get("totp/status")
  @Authenticated()
  async totpStatus() {
    return this.auth.status();
  }

  @Post("totp/einrichten")
  @Authenticated()
  async totpEinrichten() {
    return this.auth.einrichten();
  }

  @Throttle(RATEN_SCHRANKE)
  @Post("totp/aktivieren")
  @Authenticated()
  async totpAktivieren(@Body() body: unknown) {
    const { code } = totpCodeSchema.parse(body);
    return { aktiviert: true, ...(await this.auth.aktivieren(code)) };
  }

  @Throttle(RATEN_SCHRANKE)
  @Post("totp/deaktivieren")
  @Authenticated()
  async totpDeaktivieren(@Body() body: unknown) {
    const { code } = totpCodeSchema.parse(body);
    return { aktiviert: false, ...(await this.auth.deaktivieren(code)) };
  }

  @Throttle(RATEN_SCHRANKE)
  @Patch("passwort")
  @Authenticated()
  async passwortAendern(@Body() body: unknown) {
    const { aktuellesPasswort, neuesPasswort } = passwortAendernSchema.parse(body);
    return { ok: true, ...(await this.auth.passwortAendern(aktuellesPasswort, neuesPasswort)) };
  }

  // Sicherheitspruefung 22.12.2026: alle Anmeldungen dieses Kontos beenden,
  // z. B. nach einem verlorenen Handy. Das eigene Geraet eingeschlossen.
  @Post("abmelden-ueberall")
  @HttpCode(204)
  @Authenticated()
  async ueberallAbmelden() {
    await this.auth.ueberallAbmelden();
  }

  // Bewusst OHNE @Authenticated(): wer diesen Endpunkt aufruft, ist per
  // Definition ausgesperrt und kann sich nicht erst einloggen. Der Schutz
  // liegt im Token selbst (256 Bit, siehe common/reset-token.ts) und in der
  // engen Raten-Schranke -- derselbe Grundsatz wie beim Login.
  @Throttle(RATEN_SCHRANKE)
  @Post("passwort-reset/einloesen")
  async passwortResetEinloesen(@Body() body: unknown) {
    const { token, neuesPasswort } = passwortResetEinloesenSchema.parse(body);
    await this.auth.passwortZuruecksetzenEinloesen(token, neuesPasswort);
    return { ok: true };
  }

  // Einladung annehmen (Migration 0105), ohne Auth wie der Reset: die Person
  // hat noch kein Passwort. Token im Koerper statt im Pfad, damit er nicht in
  // Zugriffsprotokollen des Proxys landet.
  @Throttle(RATEN_SCHRANKE)
  @Post("einladung/info")
  async einladungInfo(@Body() body: unknown) {
    return this.auth.einladungInfo(einladungTokenSchema.parse(body).token);
  }

  @Throttle(RATEN_SCHRANKE)
  @Post("einladung/totp")
  async einladungTotp(@Body() body: unknown) {
    return this.auth.einladungTotpVorbereiten(einladungTokenSchema.parse(body).token);
  }

  @Throttle(RATEN_SCHRANKE)
  @Post("einladung/annehmen")
  async einladungAnnehmen(@Body() body: unknown) {
    const { token, neuesPasswort, totp } = einladungAnnehmenSchema.parse(body);
    return this.auth.einladungAnnehmen(token, neuesPasswort, totp ?? null);
  }

  @Throttle(RATEN_SCHRANKE)
  @Post("klient/login")
  async klientLogin(@Body() body: unknown) {
    const { mandantSlug, email, passwort } = loginSchema.parse(body);
    return this.auth.klientLogin(mandantSlug, email, passwort);
  }

  // Wie passwort-reset/einloesen bewusst ohne Auth: die Person hat noch kein
  // Passwort. Schutz = 256-Bit-Token + Raten-Schranke.
  @Throttle(RATEN_SCHRANKE)
  @Post("klient/einladung/einloesen")
  async klientEinladungEinloesen(@Body() body: unknown) {
    const { token, neuesPasswort } = klientEinladungEinloesenSchema.parse(body);
    await this.auth.klientEinladungEinloesen(token, neuesPasswort);
    return { ok: true };
  }

  // Ohne Auth wie die Einladung; der Pfad-Parameter ist ein Roh-Token.
  @Throttle(RATEN_SCHRANKE)
  @Get("klient/email-aendern/:token")
  async klientEmailAendernPruefen(@Param("token") token: string) {
    return this.auth.klientEmailAendernPruefen(token);
  }

  @Throttle(RATEN_SCHRANKE)
  @Post("klient/email-aendern/einloesen")
  async klientEmailAendernEinloesen(@Body() body: unknown) {
    const { token, neueEmail, passwort } = klientEmailAendernSchema.parse(body);
    await this.auth.klientEmailAendernEinloesen(token, neueEmail, passwort);
    return { ok: true };
  }

  @Get("klient/ich")
  @TeilnehmerAuthenticated()
  async klientIch() {
    return this.auth.klientIch();
  }
}
