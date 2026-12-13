/**
 * Einladungslink statt Initialpasswort (Migration 0105, Konzept
 * mitarbeiter-anlage Stufe 1).
 *
 * Kernaussagen:
 *   1. Ein neues Konto hat kein Passwort und kann sich nicht anmelden, bis die
 *      Person die Einladung annimmt und ihr Passwort selbst festlegt.
 *   2. Verlangt der Traeger 2FA (Standard), geht Annehmen nur mit gueltigem
 *      TOTP-Code -- durchgesetzt im Code UND in der Datenbankfunktion
 *      (Gegenprobe: Funktion direkt ohne Geheimnis aufrufen).
 *   3. Der Link ist einmalig, laeuft ab, wird beim Erneuern entwertet, und
 *      Reset- und Einladungslinks sind nicht austauschbar.
 *   4. Die E-Mail laesst sich nur korrigieren, solange die Einladung offen ist
 *      (Trigger; Gegenprobe direkt als App-Rolle in der Datenbank).
 *   5. Mandantentrennung: Einladungen und aehnliche Konten von A sind fuer B
 *      unsichtbar.
 *   6. Wieder aktivieren beginnt den Zugang neu: altes Passwort gilt nicht mehr.
 */
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as bcrypt from "bcryptjs";
import { NobleCryptoPlugin, ScureBase32Plugin, TOTP } from "otplib";
import { Client } from "pg";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { kontoMitAlterRolle, raeumeKontoMitRolleAuf } from "./support/konto-mit-rolle";

const cryptoPlugin = new NobleCryptoPlugin();
const base32Plugin = new ScureBase32Plugin();
const codeFuer = (secret: string) => new TOTP({ secret, crypto: cryptoPlugin, base32: base32Plugin }).generate();

describe("Einladung statt Initialpasswort", () => {
  let app: INestApplication;
  let admin: Client;
  let mandantAId: string;
  let mandantBId: string;
  let slugA: string;
  let tokenLeitungA: string;
  let tokenBetreuerA: string;
  let tokenLeitungB: string;

  const passwort = "correct horse battery staple";
  const neuesPasswort = "mein eigenes langes passwort";
  const suffix = randomUUID().slice(0, 8);
  const mail = (n: string) => `${n}-${suffix}@beispiel.test`;

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    slugA = `test-einladung-a-${suffix}`;
    const slugB = `test-einladung-b-${suffix}`;
    const passwortHash = await bcrypt.hash(passwort, 4);
    mandantAId = (await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [`Einladung A ${suffix}`, slugA])).rows[0].id;
    mandantBId = (await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [`Einladung B ${suffix}`, slugB])).rows[0].id;
    await kontoMitAlterRolle(admin, { mandantId: mandantAId, rolle: "bereichsleitung", email: mail("leitung-a"), name: "Leitung A", passwortHash });
    await kontoMitAlterRolle(admin, { mandantId: mandantAId, rolle: "betreuer", email: mail("betreuer-a"), name: "Betreuer A", passwortHash });
    await kontoMitAlterRolle(admin, { mandantId: mandantBId, rolle: "bereichsleitung", email: mail("leitung-b"), name: "Leitung B", passwortHash });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    const login = async (slug: string, email: string) =>
      (await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: slug, email, passwort })).body.accessToken as string;
    tokenLeitungA = await login(slugA, mail("leitung-a"));
    tokenBetreuerA = await login(slugA, mail("betreuer-a"));
    tokenLeitungB = await login(slugB, mail("leitung-b"));
  });

  afterAll(async () => {
    try {
      await raeumeKontoMitRolleAuf(admin, mandantAId);
      await raeumeKontoMitRolleAuf(admin, mandantBId);
      await admin.query("DELETE FROM audit_log WHERE mandant_id = ANY($1)", [[mandantAId, mandantBId]]);
      await admin.query("DELETE FROM aufgabe_zustaendig WHERE mandant_id = ANY($1)", [[mandantAId, mandantBId]]).catch(() => undefined);
      await admin.query("DELETE FROM benutzer_reset_token WHERE mandant_id = ANY($1)", [[mandantAId, mandantBId]]);
      await admin.query("DELETE FROM benutzer WHERE mandant_id = ANY($1)", [[mandantAId, mandantBId]]);
      await admin.query("DELETE FROM standort WHERE mandant_id = ANY($1)", [[mandantAId, mandantBId]]);
      await admin.query("DELETE FROM kassenbuchung_typ WHERE mandant_id = ANY($1)", [[mandantAId, mandantBId]]);
      await admin.query("DELETE FROM mandant WHERE id = ANY($1)", [[mandantAId, mandantBId]]);
    } finally {
      await admin.end();
      await app.close();
    }
  });

  const http = () => app.getHttpServer();
  const als = (token: string) => ({
    get: (p: string) => request(http()).get(p).set("Authorization", `Bearer ${token}`),
    post: (p: string, body?: Record<string, unknown>) => request(http()).post(p).set("Authorization", `Bearer ${token}`).send(body ?? {}),
    patch: (p: string, body: Record<string, unknown>) => request(http()).patch(p).set("Authorization", `Bearer ${token}`).send(body),
    del: (p: string) => request(http()).delete(p).set("Authorization", `Bearer ${token}`),
  });
  const oeffentlich = (p: string, body: Record<string, unknown>) => request(http()).post(p).send(body);
  const anmelden = (email: string, pw: string) => oeffentlich("/auth/login", { mandantSlug: slugA, email, passwort: pw });
  const pflichtSetzen = (an: boolean) => admin.query("UPDATE mandant SET einladung_2fa_pflicht = $1 WHERE id = $2", [an, mandantAId]);
  const zugangVon = async (email: string) =>
    ((await als(tokenLeitungA).get("/benutzer")).body as { email: string; zugang: string }[]).find((b) => b.email === email)?.zugang;

  async function anlegen(name: string, email: string, einladen = true) {
    const res = await als(tokenLeitungA).post("/benutzer", { name, email, einladen });
    expect(res.status).toBe(201);
    return res.body as { id: string; einladung: { token: string; laeuftAbAm: string } | null };
  }

  it("neues Konto: kein Passwort, kein Login, Link 7 Tage gültig; Info zeigt Name und Träger", async () => {
    const neu = await anlegen("Mira Hoffmann", mail("mira"));
    const tage = (new Date(neu.einladung!.laeuftAbAm).getTime() - Date.now()) / 86_400_000;
    expect(tage).toBeGreaterThan(6.9);
    expect(tage).toBeLessThan(7.1);
    expect(await zugangVon(mail("mira"))).toBe("eingeladen");

    const info = await oeffentlich("/auth/einladung/info", { token: neu.einladung!.token });
    expect(info.status).toBe(201);
    expect(info.body).toEqual({ name: "Mira Hoffmann", email: mail("mira"), traegerName: `Einladung A ${suffix}`, traegerKennung: slugA, zweiFaktorPflicht: true });

    expect((await oeffentlich("/auth/einladung/info", { token: "erfunden" })).status).toBe(404);
  });

  it("2FA-Pflicht (Standard): ohne Code 400, falscher Code 400, richtiger Code nimmt an; danach verlangt der Login 2FA", async () => {
    const neu = await anlegen("Mit Zwei Faktoren", mail("zweifaktor"));
    const token = neu.einladung!.token;
    expect((await oeffentlich("/auth/einladung/annehmen", { token, neuesPasswort })).status).toBe(400);

    const vorbereitet = await oeffentlich("/auth/einladung/totp", { token });
    expect(vorbereitet.status).toBe(201);
    const secret = vorbereitet.body.secret as string;
    expect(vorbereitet.body.qrCodeDataUrl).toMatch(/^data:image\/png;base64,/);
    // Vorbereiten speichert nichts am Konto.
    const vorher = await admin.query("SELECT totp_secret FROM benutzer WHERE id = $1", [neu.id]);
    expect(vorher.rows[0].totp_secret).toBeNull();

    const falsch = await oeffentlich("/auth/einladung/annehmen", { token, neuesPasswort, totp: { secret, code: "000000" } });
    expect(falsch.status).toBe(400);

    const ok = await oeffentlich("/auth/einladung/annehmen", { token, neuesPasswort, totp: { secret, code: await codeFuer(secret) } });
    expect(ok.status).toBe(201);
    expect(ok.body).toEqual({ traegerKennung: slugA, email: mail("zweifaktor") });
    expect(await zugangVon(mail("zweifaktor"))).toBe("aktiv");

    const login = await anmelden(mail("zweifaktor"), neuesPasswort);
    expect(login.body.totpErforderlich).toBe(true);
    expect(login.body.accessToken).toBeUndefined();
  });

  // Gegenprobe zur Datenbank-Schranke: auch wer den Code im Service umgeht und
  // die Funktion direkt ohne Geheimnis aufruft, kommt bei Pflicht nicht durch.
  it("Datenbankfunktion lehnt Annehmen ohne 2FA-Geheimnis bei Pflicht ab", async () => {
    const neu = await anlegen("Direkt in der DB", mail("direkt"));
    const { createHash } = await import("node:crypto");
    const hash = createHash("sha256").update(neu.einladung!.token).digest("hex");
    await expect(admin.query("SELECT einladung_annehmen($1, 'x', NULL, NULL)", [hash])).rejects.toThrow(/Zwei-Faktor/);
    const { rows } = await admin.query("SELECT passwort_hash FROM benutzer WHERE id = $1", [neu.id]);
    expect(rows[0].passwort_hash).toBeNull();
  });

  it("ohne 2FA-Pflicht: Annehmen nur mit Passwort, Link ist einmalig, Login klappt mit dem eigenen Passwort", async () => {
    await pflichtSetzen(false);
    try {
      const neu = await anlegen("Ohne Pflicht", mail("ohnepflicht"));
      const token = neu.einladung!.token;
      expect((await oeffentlich("/auth/einladung/annehmen", { token, neuesPasswort: "zu kurz" })).status).toBe(400);
      expect((await oeffentlich("/auth/einladung/annehmen", { token, neuesPasswort })).status).toBe(201);
      expect((await oeffentlich("/auth/einladung/annehmen", { token, neuesPasswort: "noch ein anderes passwort" })).status).toBe(401);
      const login = await anmelden(mail("ohnepflicht"), neuesPasswort);
      expect(typeof login.body.accessToken).toBe("string");
    } finally {
      await pflichtSetzen(true);
    }
  });

  it("abgelaufen ungültig; Erneuern entwertet den alten Link; Zurückziehen lässt das Konto stehen", async () => {
    await pflichtSetzen(false);
    try {
      const neu = await anlegen("Läuft ab", mail("ablauf"));
      await admin.query("UPDATE benutzer_reset_token SET laeuft_ab_am = now() - interval '1 minute' WHERE benutzer_id = $1", [neu.id]);
      expect(await zugangVon(mail("ablauf"))).toBe("einladung_abgelaufen");
      expect((await oeffentlich("/auth/einladung/annehmen", { token: neu.einladung!.token, neuesPasswort })).status).toBe(401);

      const erneuert1 = await als(tokenLeitungA).post(`/benutzer/${neu.id}/einladung`);
      expect(erneuert1.status).toBe(201);
      const erneuert2 = await als(tokenLeitungA).post(`/benutzer/${neu.id}/einladung`);
      expect((await oeffentlich("/auth/einladung/info", { token: erneuert1.body.token })).status).toBe(404);
      expect((await oeffentlich("/auth/einladung/info", { token: erneuert2.body.token })).status).toBe(201);

      expect((await als(tokenLeitungA).del(`/benutzer/${neu.id}/einladung`)).status).toBe(204);
      expect(await zugangVon(mail("ablauf"))).toBe("nicht_eingeladen");
      expect((await oeffentlich("/auth/einladung/info", { token: erneuert2.body.token })).status).toBe(404);

      const spaeter = await anlegen("Später einladen", mail("spaeter"), false);
      expect(spaeter.einladung).toBeNull();
      expect(await zugangVon(mail("spaeter"))).toBe("nicht_eingeladen");
    } finally {
      await pflichtSetzen(true);
    }
  });

  it("Reset- und Einladungslinks sind nicht austauschbar; Reset für ein eingeladenes Konto gibt 409", async () => {
    const neu = await anlegen("Kein Reset", mail("keinreset"));
    expect((await als(tokenLeitungA).post(`/benutzer/${neu.id}/passwort-reset`)).status).toBe(409);
    // Einladung als Reset einloesen: abgelehnt, Konto bleibt ohne Passwort.
    expect((await oeffentlich("/auth/passwort-reset/einloesen", { token: neu.einladung!.token, neuesPasswort })).status).toBe(401);
    const { rows } = await admin.query("SELECT passwort_hash FROM benutzer WHERE id = $1", [neu.id]);
    expect(rows[0].passwort_hash).toBeNull();

    // Reset-Link eines aktiven Kontos taugt nicht als Einladung.
    const leitung = await admin.query<{ id: string }>("SELECT id FROM benutzer WHERE email = $1", [mail("betreuer-a")]);
    const reset = await als(tokenLeitungA).post(`/benutzer/${leitung.rows[0].id}/passwort-reset`);
    expect(reset.status).toBe(201);
    expect((await oeffentlich("/auth/einladung/info", { token: reset.body.token })).status).toBe(404);
  });

  it("E-Mail korrigieren nur, solange die Einladung offen ist (Gegenprobe direkt in der Datenbank)", async () => {
    await pflichtSetzen(false);
    try {
      const neu = await anlegen("Tippfehler", mail("tipfehler"));
      const korr = await als(tokenLeitungA).patch(`/benutzer/${neu.id}/email`, { email: mail("tippfehler") });
      expect(korr.status).toBe(200);
      expect(await zugangVon(mail("tippfehler"))).toBe("eingeladen");
      // Doppelte E-Mail: 409
      expect((await als(tokenLeitungA).patch(`/benutzer/${neu.id}/email`, { email: mail("betreuer-a") })).status).toBe(409);

      await oeffentlich("/auth/einladung/annehmen", { token: neu.einladung!.token, neuesPasswort });
      expect((await als(tokenLeitungA).patch(`/benutzer/${neu.id}/email`, { email: mail("nochmal") })).status).toBe(409);

      const app2 = new Client({ connectionString: process.env.APP_DATABASE_URL });
      await app2.connect();
      try {
        await app2.query("BEGIN");
        await app2.query("SELECT set_config('app.mandant_id', $1, true)", [mandantAId]);
        await expect(app2.query("UPDATE benutzer SET email = $1 WHERE id = $2", [mail("direkt-sql"), neu.id])).rejects.toThrow(/Einladung/);
        await app2.query("ROLLBACK");
      } finally {
        await app2.end();
      }
    } finally {
      await pflichtSetzen(true);
    }
  });

  it("Rechte: Betreuer darf nicht einladen, korrigieren oder nach früheren Konten suchen", async () => {
    const neu = await anlegen("Rechteprobe", mail("rechte"));
    expect((await als(tokenBetreuerA).post(`/benutzer/${neu.id}/einladung`)).status).toBe(403);
    expect((await als(tokenBetreuerA).patch(`/benutzer/${neu.id}/email`, { email: mail("x") })).status).toBe(403);
    expect((await als(tokenBetreuerA).get(`/benutzer/aehnlich?name=Rechteprobe`)).status).toBe(403);
  });

  it("Mandantentrennung: B sieht keine Konten von A und kann deren Einladung nicht erneuern", async () => {
    const neu = await anlegen("Nur in A", mail("nurina"));
    expect((await als(tokenLeitungB).post(`/benutzer/${neu.id}/einladung`)).status).toBe(404);
    expect((await als(tokenLeitungB).patch(`/benutzer/${neu.id}/email`, { email: mail("b") })).status).toBe(404);
    const aehnlich = await als(tokenLeitungB).get(`/benutzer/aehnlich?name=${encodeURIComponent("Nur in A")}&email=${encodeURIComponent(mail("nurina"))}`);
    expect(aehnlich.status).toBe(200);
    expect(aehnlich.body).toEqual([]);
  });

  it("frühere Konten: gleicher Name in anderer Schreibweise oder gleiche E-Mail werden gefunden", async () => {
    await anlegen("Jörg Müller-Lüdenscheidt", mail("joerg"));
    const nachName = await als(tokenLeitungA).get(`/benutzer/aehnlich?name=${encodeURIComponent("joerg  mueller luedenscheidt")}`);
    expect(nachName.body.map((t: { email: string; grund: string }) => [t.email, t.grund])).toEqual([[mail("joerg"), "name"]]);
    const nachMail = await als(tokenLeitungA).get(`/benutzer/aehnlich?name=Jemand&email=${encodeURIComponent(mail("joerg").toUpperCase())}`);
    expect(nachMail.body.map((t: { grund: string }) => t.grund)).toEqual(["email"]);
    const nichts = await als(tokenLeitungA).get(`/benutzer/aehnlich?name=${encodeURIComponent("Jörg Meier")}`);
    expect(nichts.body).toEqual([]);
  });

  it("wieder aktivieren: altes Passwort gilt nicht mehr, neue Einladung; aktive Konten lassen sich so nicht zurücksetzen", async () => {
    await pflichtSetzen(false);
    try {
      const neu = await anlegen("Kommt zurück", mail("zurueck"));
      await oeffentlich("/auth/einladung/annehmen", { token: neu.einladung!.token, neuesPasswort });
      expect((await als(tokenLeitungA).post(`/benutzer/${neu.id}/reaktivieren`)).status).toBe(409);

      expect((await als(tokenLeitungA).patch(`/benutzer/${neu.id}/aktiv`, { aktiv: false })).status).toBe(200);
      const treffer = await als(tokenLeitungA).get(`/benutzer/aehnlich?name=${encodeURIComponent("Kommt zurück")}`);
      expect(treffer.body[0].aktiv).toBe(false);
      expect(typeof treffer.body[0].deaktiviertSeit).toBe("string");

      expect((await als(tokenBetreuerA).post(`/benutzer/${neu.id}/reaktivieren`)).status).toBe(403);
      const wieder = await als(tokenLeitungA).post(`/benutzer/${neu.id}/reaktivieren`);
      expect(wieder.status).toBe(201);
      expect(typeof wieder.body.einladung.token).toBe("string");
      expect((await anmelden(mail("zurueck"), neuesPasswort)).status).toBe(401);
      expect(await zugangVon(mail("zurueck"))).toBe("eingeladen");
    } finally {
      await pflichtSetzen(true);
    }
  });

  it("2FA-Pflicht schalten: Leitung darf, Betreuer nicht", async () => {
    const aus = await als(tokenLeitungA).patch("/mandant/me/einladung-2fa-pflicht", { aktiv: false });
    expect(aus.status).toBe(200);
    expect(aus.body.einladung2faPflicht).toBe(false);
    expect((await als(tokenBetreuerA).patch("/mandant/me/einladung-2fa-pflicht", { aktiv: true })).status).toBe(403);
    await pflichtSetzen(true);
  });
});
