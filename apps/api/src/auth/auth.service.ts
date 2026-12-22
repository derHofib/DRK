import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import * as bcrypt from "bcryptjs";
import { NobleCryptoPlugin, ScureBase32Plugin, TOTP } from "otplib";
import * as QRCode from "qrcode";
import { DatabaseService } from "../database/database.service";
import { aktuellerTeilnehmer, requireTenantContext } from "../common/tenant-context";
import { KontoSperre, kontoSchluessel } from "./konto-sperre";
import { entschluesseln, verschluesseln } from "../common/geheimnis";
import { resetTokenHash } from "../common/reset-token";
import type { EinladungInfoDto, EinladungTotpDto } from "@zimmerakte/shared";

// +-1 Zeitschritt (30s) Toleranz fuer Uhrendrift zwischen Server und
// Authenticator-App -- Standardempfehlung, kein beliebig gewaehlter Wert.
const ZEIT_TOLERANZ_SEKUNDEN: [number, number] = [30, 30];

// Die (Klassen-)TOTP aus "otplib" verlangt Crypto-/Base32-Plugins explizit
// -- anders als die generische OTP-Wrapperklasse oder die Funktions-API
// setzt sie keine Defaults, dafuer sind ihre Rueckgabetypen korrekt auf
// TOTP (mit timeStep) statt auf eine TOTP|HOTP-Union verengt.
const cryptoPlugin = new NobleCryptoPlugin();
const base32Plugin = new ScureBase32Plugin();

/**
 * Jede Operation bekommt ihre eigene TOTP-Instanz mit dem (entschluesselten)
 * Secret des jeweiligen Benutzers -- die Klasse ist dafuer gedacht, ein
 * Secret ueber Konstruktor-Optionen zu tragen, nicht ueber einen globalen
 * Zustand fuer wechselnde Benutzer.
 */
function totpFuer(secret?: string): TOTP {
  return new TOTP({ secret, crypto: cryptoPlugin, base32: base32Plugin });
}

interface LoginLookupRow {
  benutzer_id: string;
  mandant_id: string;
  mandant_aktiv: boolean;
  email: string;
  name: string;
  // NULL = eingeladen, Einladung noch nicht angenommen (0105).
  passwort_hash: string | null;
  benutzer_aktiv: boolean;
  totp_aktiviert: boolean;
}

interface KlientLoginLookupRow {
  zugang_id: string;
  klient_id: string;
  mandant_id: string;
  mandant_aktiv: boolean;
  passwort_hash: string | null;
  zugang_aktiv: boolean;
  klient_gesperrt: boolean;
}

interface TotpLoginLookupRow {
  mandant_aktiv: boolean;
  benutzer_aktiv: boolean;
  totp_secret: string | null;
  totp_aktiviert: boolean;
  totp_letzter_schritt: string | null; // bigint kommt als string aus pg
}

interface PendingPayload {
  typ: "totp_pending";
  benutzerId: string;
  /** Konto-Schluessel der Bremse (konto-sperre.ts), signiert mitgegeben, damit Code-Versuche aufs selbe Konto zaehlen. */
  sperre?: string;
  mandantId: string;
}

export type LoginErgebnis = { accessToken: string } | { totpErforderlich: true; pendingToken: string };

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DatabaseService,
    private readonly jwt: JwtService,
    private readonly sperre: KontoSperre
  ) {}

  /**
   * Einzige Stelle in der Anwendung (neben totpVerifizieren()), die
   * DatabaseService.withoutTenant() benutzt -- weil hier per Definition
   * noch kein Mandant bekannt ist. Die eigentliche RLS-Umgehung passiert
   * nicht hier, sondern in der SECURITY DEFINER-Funktion login_lookup() in
   * der Datenbank (siehe migrations/0005_login_lookup.sql); dieser Code
   * ruft nur eine ganz normale, eng begrenzte Funktion auf.
   */
  async login(mandantSlug: string, email: string, passwort: string): Promise<LoginErgebnis> {
    // Vor jeder Abfrage und vor bcrypt: ein gesperrtes Konto kostet nichts.
    const schluessel = kontoSchluessel("benutzer", mandantSlug, email);
    this.sperre.pruefen(schluessel);
    const row = await this.db.withoutTenant(async (client) => {
      const { rows } = await client.query<LoginLookupRow>("SELECT * FROM login_lookup($1, $2)", [
        mandantSlug,
        email,
      ]);
      return rows[0] ?? null;
    });

    // Absichtlich dieselbe Fehlermeldung fuer "Mandant/E-Mail existiert
    // nicht" und "Passwort falsch" -- sonst laesst sich per Fehlermeldung
    // erraten, welche Logins existieren.
    // Ohne Passwort (Einladung offen) gibt es keinen Login -- ausdruecklich
    // geprueft, denn bcrypt.compare wirft bei NULL, statt abzulehnen.
    if (!row || !row.mandant_aktiv || !row.benutzer_aktiv || !row.passwort_hash) {
      this.sperre.fehlversuch(schluessel);
      throw new UnauthorizedException("Anmeldedaten ungültig.");
    }

    const passwortOk = await bcrypt.compare(passwort, row.passwort_hash);
    if (!passwortOk) {
      this.sperre.fehlversuch(schluessel);
      throw new UnauthorizedException("Anmeldedaten ungültig.");
    }
    // Bei 2FA erst nach dem richtigen Code: sonst setzte das Passwort allein
    // die Zaehlung der Code-Versuche zurueck.
    if (!row.totp_aktiviert) this.sperre.erfolg(schluessel);

    if (row.totp_aktiviert) {
      const pendingPayload: PendingPayload = { typ: "totp_pending", benutzerId: row.benutzer_id, mandantId: row.mandant_id, sperre: schluessel };
      const pendingToken = this.jwt.sign(pendingPayload, { expiresIn: "5m" });
      return { totpErforderlich: true, pendingToken };
    }

    const accessToken = this.jwt.sign({
      typ: "access",
      ausgestelltMs: Date.now(),
      sub: row.benutzer_id,
      mandantId: row.mandant_id,
    });
    return { accessToken };
  }

  /**
   * Zweiter Schritt eines 2FA-Logins: tauscht ein kurzlebiges
   * "pending"-Token (aus login(), 5 Minuten gueltig) plus einen gueltigen
   * TOTP-Code gegen ein echtes Zugriffstoken. Laeuft bewusst nicht hinter
   * AuthGuard/Authenticated() -- das pending-Token ist kein Zugriffstoken
   * (siehe typ-Pruefung in auth.guard.ts) und braucht seinen eigenen,
   * schmalen Verifikationspfad.
   */
  async totpVerifizieren(pendingToken: string, code: string): Promise<{ accessToken: string }> {
    let payload: PendingPayload;
    try {
      payload = this.jwt.verify<PendingPayload>(pendingToken);
    } catch {
      throw new UnauthorizedException("Anmeldevorgang abgelaufen, bitte erneut anmelden.");
    }
    if (payload.typ !== "totp_pending") {
      throw new UnauthorizedException("Ungültiges Token für diesen Schritt.");
    }

    const row = await this.db.withoutTenant(async (client) => {
      const { rows } = await client.query<TotpLoginLookupRow>("SELECT * FROM totp_login_lookup($1, $2)", [
        payload.benutzerId,
        payload.mandantId,
      ]);
      return rows[0] ?? null;
    });

    if (!row || !row.mandant_aktiv || !row.benutzer_aktiv || !row.totp_aktiviert || !row.totp_secret) {
      throw new UnauthorizedException("Anmeldedaten ungültig.");
    }
    // Code-Versuche zaehlen auf dasselbe Konto wie Passwort-Versuche; der
    // Schluessel steht signiert im Pending-Token (Tokens von vor diesem
    // Stand: Konto-Id, damit auch sie gebremst werden).
    const schluessel = payload.sperre ?? `benutzer-id:${payload.benutzerId}`;
    this.sperre.pruefen(schluessel);

    const secret = entschluesseln(row.totp_secret);
    const ergebnis = await totpFuer(secret).verify(code, {
      epochTolerance: ZEIT_TOLERANZ_SEKUNDEN,
      afterTimeStep: row.totp_letzter_schritt ? Number(row.totp_letzter_schritt) : undefined,
    });

    if (!ergebnis.valid) {
      this.sperre.fehlversuch(schluessel);
      throw new UnauthorizedException("Code ungültig oder abgelaufen.");
    }
    this.sperre.erfolg(schluessel);

    await this.db.withoutTenant(async (client) => {
      await client.query("SELECT totp_letzten_schritt_setzen($1, $2, $3)", [
        payload.benutzerId,
        payload.mandantId,
        ergebnis.timeStep,
      ]);
    });

    const accessToken = this.jwt.sign({
      typ: "access",
      ausgestelltMs: Date.now(),
      sub: payload.benutzerId,
      mandantId: payload.mandantId,
    });
    return { accessToken };
  }

  /**
   * Erzeugt ein neues, noch NICHT aktives Secret fuer den aktuell
   * eingeloggten Benutzer (requireTenantContext() -- niemand kann 2FA fuer
   * ein fremdes Konto einrichten, die ID kommt nie aus dem Request-Body).
   * Aktiv wird es erst nach einem bestaetigten Code in aktivieren(), damit
   * ein Tippfehler beim Einscannen niemand aussperrt.
   */
  async status(): Promise<{ aktiviert: boolean }> {
    const { benutzerId } = requireTenantContext();
    const aktiviert = await this.db.withTenant(async (client) => {
      const { rows } = await client.query<{ totp_aktiviert: boolean }>(
        "SELECT totp_aktiviert FROM benutzer WHERE id = $1",
        [benutzerId]
      );
      return rows[0]?.totp_aktiviert ?? false;
    });
    return { aktiviert };
  }

  async einrichten(): Promise<{ secret: string; otpauthUrl: string; qrCodeDataUrl: string }> {
    const { benutzerId } = requireTenantContext();
    const secret = totpFuer().generateSecret();

    const { email, mandantSlug } = await this.db.withTenant(async (client) => {
      const { rows } = await client.query<{ email: string; slug: string }>(
        "SELECT b.email, m.slug FROM benutzer b JOIN mandant m ON m.id = b.mandant_id WHERE b.id = $1",
        [benutzerId]
      );
      await client.query(
        "UPDATE benutzer SET totp_secret = $1, totp_aktiviert = false, totp_letzter_schritt = NULL WHERE id = $2",
        [verschluesseln(secret), benutzerId]
      );
      return { email: rows[0].email, mandantSlug: rows[0].slug };
    });

    const otpauthUrl = totpFuer(secret).toURI({ issuer: "Zimmerakte", label: `${mandantSlug}:${email}` });
    const qrCodeDataUrl = await QRCode.toDataURL(otpauthUrl);
    return { secret, otpauthUrl, qrCodeDataUrl };
  }

  /**
   * Neues Zugangstoken fuer DIESES Geraet nach einer Aenderung, die alle
   * bisherigen Anmeldungen beendet (Trigger benutzer_sitzungen_beenden,
   * Migration 0117). Erst nach dem Commit ausstellen: sonst laege die
   * Ausstellungszeit vor der Schwelle.
   */
  private neuesZugangsToken(): string {
    const { benutzerId, mandantId } = requireTenantContext();
    return this.jwt.sign({ typ: "access", ausgestelltMs: Date.now(), sub: benutzerId, mandantId });
  }

  /** "Auf allen Geraeten abmelden", dieses eingeschlossen. */
  async ueberallAbmelden(): Promise<void> {
    const { benutzerId } = requireTenantContext();
    await this.db.withTenant((client) => client.query("UPDATE benutzer SET sitzungen_ab = clock_timestamp() WHERE id = $1", [benutzerId]));
  }

  async aktivieren(code: string): Promise<{ accessToken: string }> {
    const { benutzerId } = requireTenantContext();
    const row = await this.db.withTenant(async (client) => {
      const { rows } = await client.query<{ totp_secret: string | null; totp_aktiviert: boolean }>(
        "SELECT totp_secret, totp_aktiviert FROM benutzer WHERE id = $1",
        [benutzerId]
      );
      return rows[0] ?? null;
    });

    if (!row?.totp_secret) {
      throw new BadRequestException("Kein 2FA-Setup gestartet. Zuerst /auth/totp/einrichten aufrufen.");
    }
    if (row.totp_aktiviert) {
      throw new BadRequestException("2FA ist bereits aktiviert.");
    }

    const secret = entschluesseln(row.totp_secret);
    const ergebnis = await totpFuer(secret).verify(code, { epochTolerance: ZEIT_TOLERANZ_SEKUNDEN });
    if (!ergebnis.valid) {
      throw new BadRequestException("Code ungültig.");
    }

    await this.db.withTenant(async (client) => {
      await client.query("UPDATE benutzer SET totp_aktiviert = true, totp_letzter_schritt = $1 WHERE id = $2", [
        ergebnis.timeStep,
        benutzerId,
      ]);
    });
    return { accessToken: this.neuesZugangsToken() };
  }

  /**
   * Verlangt einen gueltigen Code, um 2FA abzuschalten -- ein gestohlenes
   * Zugriffstoken allein (das laeuft ohnehin durch eine bereits bestandene
   * TOTP-Pruefung) soll nicht automatisch reichen, um den Schutz fuer die
   * Zukunft zu deaktivieren.
   */
  async deaktivieren(code: string): Promise<{ accessToken: string }> {
    const { benutzerId } = requireTenantContext();
    const row = await this.db.withTenant(async (client) => {
      const { rows } = await client.query<{ totp_secret: string | null; totp_aktiviert: boolean }>(
        "SELECT totp_secret, totp_aktiviert FROM benutzer WHERE id = $1",
        [benutzerId]
      );
      return rows[0] ?? null;
    });

    if (!row?.totp_aktiviert || !row.totp_secret) {
      throw new BadRequestException("2FA ist nicht aktiviert.");
    }

    const secret = entschluesseln(row.totp_secret);
    const ergebnis = await totpFuer(secret).verify(code, { epochTolerance: ZEIT_TOLERANZ_SEKUNDEN });
    if (!ergebnis.valid) {
      throw new BadRequestException("Code ungültig.");
    }

    await this.db.withTenant(async (client) => {
      await client.query(
        "UPDATE benutzer SET totp_aktiviert = false, totp_secret = NULL, totp_letzter_schritt = NULL WHERE id = $1",
        [benutzerId]
      );
    });
    return { accessToken: this.neuesZugangsToken() };
  }

  /**
   * Passwort selbst aendern, waehrend man eingeloggt ist. Verlangt das
   * aktuelle Passwort -- ein gestohlenes, aber noch nicht abgelaufenes
   * Zugriffstoken allein soll nicht reichen, um jemanden dauerhaft
   * auszusperren. Betrifft ausschliesslich die eigene Zeile
   * (requireTenantContext().benutzerId kommt nie aus dem Request-Body).
   */
  async passwortAendern(aktuellesPasswort: string, neuesPasswort: string): Promise<{ accessToken: string }> {
    const { benutzerId } = requireTenantContext();
    await this.db.withTenant(async (client) => {
      const { rows } = await client.query<{ passwort_hash: string }>(
        "SELECT passwort_hash FROM benutzer WHERE id = $1",
        [benutzerId]
      );
      const passwortOk = await bcrypt.compare(aktuellesPasswort, rows[0].passwort_hash);
      if (!passwortOk) {
        throw new UnauthorizedException("Aktuelles Passwort ist falsch.");
      }
      const neuerHash = await bcrypt.hash(neuesPasswort, 10);
      await client.query("UPDATE benutzer SET passwort_hash = $1 WHERE id = $2", [neuerHash, benutzerId]);
    });
    // Alle anderen Geraete sind ab jetzt abgemeldet (Migration 0117), dieses bleibt angemeldet.
    return { accessToken: this.neuesZugangsToken() };
  }

  /**
   * Zweite Haelfte des "Leitung stoesst Reset an, sieht aber nur einen
   * Link"-Flusses (siehe benutzer.service.ts::passwortResetErstellen).
   * Laeuft bewusst OHNE Tenant-Kontext -- wer diesen Endpunkt aufruft, ist
   * per Definition ausgesperrt, kann sich also nicht erst einloggen. Die
   * eigentliche Pruefung (gueltig? nicht abgelaufen? noch nicht benutzt?)
   * plus das Setzen des neuen Passworts laufen atomar in der SECURITY
   * DEFINER-Funktion passwort_reset_einloesen (Migration 0025) -- hier wird
   * nur gehasht und die Funktion aufgerufen.
   */
  async passwortZuruecksetzenEinloesen(token: string, neuesPasswort: string): Promise<void> {
    const neuerHash = await bcrypt.hash(neuesPasswort, 10);
    const erfolgreich = await this.db.withoutTenant(async (client) => {
      const { rows } = await client.query<{ passwort_reset_einloesen: boolean }>(
        "SELECT passwort_reset_einloesen($1, $2) AS passwort_reset_einloesen",
        [resetTokenHash(token), neuerHash]
      );
      return rows[0].passwort_reset_einloesen;
    });
    if (!erfolgreich) {
      throw new UnauthorizedException("Link ungültig oder abgelaufen.");
    }
  }

  /**
   * Was die Annehmen-Seite zeigt. 404 fuer jeden ungueltigen Link (unbekannt,
   * abgelaufen, schon angenommen, Konto deaktiviert) -- nicht zu
   * unterscheiden, damit sich Links nicht erraten lassen. Der Lookup laeuft
   * ueber die SECURITY DEFINER-Funktion einladung_info (0105), dieselbe
   * dokumentierte Ausnahme wie login_lookup.
   */
  async einladungInfo(token: string): Promise<EinladungInfoDto> {
    const row = await this.db.withoutTenant(async (client) => {
      const { rows } = await client.query<{
        name: string;
        email: string;
        mandant_name: string;
        mandant_slug: string;
        zwei_faktor_pflicht: boolean;
      }>("SELECT * FROM einladung_info($1)", [resetTokenHash(token)]);
      return rows[0] ?? null;
    });
    if (!row) throw new NotFoundException("Link ungültig oder abgelaufen.");
    return {
      name: row.name,
      email: row.email,
      traegerName: row.mandant_name,
      traegerKennung: row.mandant_slug,
      zweiFaktorPflicht: row.zwei_faktor_pflicht,
    };
  }

  /**
   * Neues 2FA-Geheimnis fuer die Annehmen-Seite. Gespeichert wird hier
   * nichts: die Seite schickt Geheimnis und Code beim Annehmen zurueck, erst
   * dann landet es (verschluesselt) am Konto. So bleibt kein halb
   * eingerichtetes Geheimnis an einem Konto haengen, wenn jemand die Seite
   * schliesst.
   */
  async einladungTotpVorbereiten(token: string): Promise<EinladungTotpDto> {
    const info = await this.einladungInfo(token);
    const secret = totpFuer().generateSecret();
    const otpauthUrl = totpFuer(secret).toURI({ issuer: "Zimmerakte", label: `${info.traegerKennung}:${info.email}` });
    return { secret, qrCodeDataUrl: await QRCode.toDataURL(otpauthUrl) };
  }

  /**
   * Einladung annehmen: Passwort (und je nach Traeger 2FA) in einem Schritt.
   * Den TOTP-Code prueft otplib hier; dass bei 2FA-Pflicht ueberhaupt ein
   * Geheimnis mitkommt, erzwingt die Datenbankfunktion einladung_annehmen
   * (0105) zusaetzlich -- ein vergessener Check hier schaltet trotzdem kein
   * Konto ohne 2FA frei.
   */
  async einladungAnnehmen(
    token: string,
    neuesPasswort: string,
    totp: { secret: string; code: string } | null
  ): Promise<{ traegerKennung: string; email: string }> {
    const info = await this.einladungInfo(token).catch(() => null);
    if (!info) throw new UnauthorizedException("Link ungültig oder abgelaufen.");
    if (info.zweiFaktorPflicht && !totp) {
      throw new BadRequestException("Bitte richten Sie die Zwei-Faktor-Anmeldung ein.");
    }
    let schritt: number | null = null;
    if (totp) {
      const ergebnis = await totpFuer(totp.secret).verify(totp.code, { epochTolerance: ZEIT_TOLERANZ_SEKUNDEN });
      if (!ergebnis.valid) throw new BadRequestException("Der Code aus der App stimmt nicht. Bitte den aktuellen Code eingeben.");
      schritt = ergebnis.timeStep;
    }
    const neuerHash = await bcrypt.hash(neuesPasswort, 10);
    const erfolgreich = await this.db.withoutTenant(async (client) => {
      const { rows } = await client.query<{ ok: boolean }>("SELECT einladung_annehmen($1, $2, $3, $4) AS ok", [
        resetTokenHash(token),
        neuerHash,
        totp ? verschluesseln(totp.secret) : null,
        schritt,
      ]);
      return rows[0].ok;
    });
    if (!erfolgreich) throw new UnauthorizedException("Link ungültig oder abgelaufen.");
    return { traegerKennung: info.traegerKennung, email: info.email };
  }

  /**
   * Gleiche nichtssagende Fehlermeldung wie login() fuer jede Ablehnung --
   * auch fuer "Zugang deaktiviert" oder "Einladung noch nicht eingeloest",
   * sonst liesse sich per Antwort erraten, welche Klient:innen einen Zugang
   * haben. Lookup ueber die SECURITY DEFINER-Funktion klient_login_lookup()
   * (migrations/0052), dieselbe dokumentierte Ausnahme wie bei login().
   */
  async klientLogin(mandantSlug: string, email: string, passwort: string): Promise<{ accessToken: string }> {
    const schluessel = kontoSchluessel("klient", mandantSlug, email);
    this.sperre.pruefen(schluessel);
    const row = await this.db.withoutTenant(async (client) => {
      const { rows } = await client.query<KlientLoginLookupRow>("SELECT * FROM klient_login_lookup($1, $2)", [
        mandantSlug,
        email,
      ]);
      return rows[0] ?? null;
    });

    if (!row || !row.mandant_aktiv || !row.zugang_aktiv || row.klient_gesperrt || !row.passwort_hash) {
      this.sperre.fehlversuch(schluessel);
      throw new UnauthorizedException("Anmeldedaten ungültig.");
    }
    if (!(await bcrypt.compare(passwort, row.passwort_hash))) {
      this.sperre.fehlversuch(schluessel);
      throw new UnauthorizedException("Anmeldedaten ungültig.");
    }
    this.sperre.erfolg(schluessel);

    const accessToken = this.jwt.sign({
      typ: "klient_access",
      ausgestelltMs: Date.now(),
      sub: row.klient_id,
      zugangId: row.zugang_id,
      mandantId: row.mandant_id,
    });
    return { accessToken };
  }

  async klientEinladungEinloesen(token: string, neuesPasswort: string): Promise<void> {
    const neuerHash = await bcrypt.hash(neuesPasswort, 10);
    const erfolgreich = await this.db.withoutTenant(async (client) => {
      const { rows } = await client.query<{ ok: boolean }>(
        "SELECT klient_einladung_einloesen($1, $2) AS ok",
        [resetTokenHash(token), neuerHash]
      );
      return rows[0].ok;
    });
    if (!erfolgreich) {
      throw new UnauthorizedException("Link ungültig oder abgelaufen.");
    }
  }

  /** 404 bei ungueltig/abgelaufen: die Seite zeigt dann "Link ungueltig". */
  async klientEmailAendernPruefen(token: string): Promise<{ emailMaskiert: string }> {
    const row = await this.db.withoutTenant(async (client) => {
      const { rows } = await client.query<{ email: string }>(
        "SELECT email FROM klient_email_aendern_pruefen($1)",
        [resetTokenHash(token)]
      );
      return rows[0] ?? null;
    });
    if (!row) throw new NotFoundException("Link ungültig oder abgelaufen.");
    return { emailMaskiert: maskiereEmail(row.email) };
  }

  /**
   * Falscher Token und falsches Passwort geben dieselbe Meldung, damit sich
   * mit einem erbeuteten Link nicht erkennen laesst, ob er noch lebt. Der
   * Passwort-Hash geht an die DB-Funktion zurueck (Begruendung 0054).
   */
  async klientEmailAendernEinloesen(token: string, neueEmail: string, passwort: string): Promise<void> {
    const abgelehnt = new UnauthorizedException("Link oder Passwort ungültig.");
    const tokenHash = resetTokenHash(token);
    const ergebnis = await this.db.withoutTenant(async (client) => {
      const { rows } = await client.query<{ passwort_hash: string }>(
        "SELECT passwort_hash FROM klient_email_aendern_pruefen($1)",
        [tokenHash]
      );
      const hash = rows[0]?.passwort_hash;
      if (!hash || !(await bcrypt.compare(passwort, hash))) return "ungueltig";
      const res = await client.query<{ ergebnis: string }>(
        "SELECT klient_email_aendern_einloesen($1, $2, $3) AS ergebnis",
        [tokenHash, neueEmail, hash]
      );
      return res.rows[0].ergebnis;
    });
    if (ergebnis === "vergeben") {
      throw new ConflictException("Diese E-Mail-Adresse wird bereits für einen anderen Zugang verwendet.");
    }
    if (ergebnis !== "ok") throw abgelehnt;
  }

  /**
   * Nur fuer Klient-Sitzungen sinnvoll. Ein Benutzer-Token ist an diesem
   * Endpunkt zwar authentifiziert (TeilnehmerGuard), aber ohne Klient-Bezug
   * -- 403 statt 401, weil die Identitaet feststeht und nur die Art falsch ist.
   */
  async klientIch(): Promise<{ klientId: string; anzeigename: string; mandant: { id: string; name: string; akzentfarbe: string; dunkelGrundfarbe: string } }> {
    const teilnehmer = aktuellerTeilnehmer();
    if (teilnehmer.art !== "klient") {
      throw new ForbiddenException("Dieser Endpunkt ist nur für Klient-Zugänge.");
    }
    const { mandantId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<{ vorname: string; mandant_name: string; akzentfarbe: string; dunkel_grundfarbe: string }>(
        "SELECT k.vorname, m.name AS mandant_name, m.akzentfarbe, m.dunkel_grundfarbe FROM klient k, mandant m WHERE k.id = $1 AND m.id = $2",
        [teilnehmer.id, mandantId]
      );
      if (rows.length === 0) throw new UnauthorizedException("Zugang ungültig.");
      return {
        klientId: teilnehmer.id,
        anzeigename: rows[0].vorname,
        // Nur die Hex-Werte wie beim Mandant-Endpunkt der Mitarbeitenden; Ton und Helligkeit leitet das CSS ab.
        mandant: {
          id: mandantId,
          name: rows[0].mandant_name,
          akzentfarbe: rows[0].akzentfarbe,
          dunkelGrundfarbe: rows[0].dunkel_grundfarbe,
        },
      };
    });
  }
}

function maskiereEmail(email: string): string {
  const [lokal, domain] = email.split("@");
  return `${lokal.slice(0, 1)}***@${domain}`;
}
