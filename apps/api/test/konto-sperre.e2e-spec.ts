/**
 * Sperre je Konto und Raten-Schranke je echter Adresse (Sicherheitspruefung
 * 22.12.2026). Vorher zaehlte die Schranke fuer alle Besucher gemeinsam
 * (req.ip = nginx-Container): zehn falsche Logins sperrten das Login fuer
 * alle Traeger. Dennis' Vorgabe: gesperrt wird nur das betroffene Konto.
 */
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as bcrypt from "bcryptjs";
import { Client } from "pg";
import { NobleCryptoPlugin, ScureBase32Plugin, TOTP } from "otplib";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { KontoSperre } from "../src/auth/konto-sperre";
import { proxyVertrauenSetzen } from "../src/common/proxy-vertrauen";
import { verschluesseln } from "../src/common/geheimnis";
import { kontoMitAlterRolle, raeumeKontoMitRolleAuf } from "./support/konto-mit-rolle";

describe("Login-Sperre je Konto und Schranke je Adresse", () => {
  let admin: Client;
  let mandantId: string;
  const suffix = randomUUID().slice(0, 8);
  const slug = `test-sperre-${suffix}`;
  const passwort = "correct horse battery staple";
  const mail = (k: string) => `${k}-${suffix}@beispiel.test`;
  const totpSecret = new TOTP({ crypto: new NobleCryptoPlugin(), base32: new ScureBase32Plugin() }).generateSecret();

  async function neueApp(hops?: string): Promise<INestApplication> {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const app = moduleRef.createNestApplication();
    if (hops !== undefined) proxyVertrauenSetzen(app, hops);
    await app.init();
    return app;
  }

  const login = (app: INestApplication, k: string, pw: string, xff?: string) => {
    const r = request(app.getHttpServer()).post("/auth/login");
    if (xff) r.set("X-Forwarded-For", xff);
    return r.send({ mandantSlug: slug, email: mail(k), passwort: pw });
  };

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    mandantId = (await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $1) RETURNING id", [slug])).rows[0].id;
    for (const k of ["anna", "bert", "zwei-faktor", "frei"]) {
      await kontoMitAlterRolle(admin, { mandantId, rolle: "betreuer", email: mail(k), name: k, passwortHash: await bcrypt.hash(passwort, 4) });
    }
    await admin.query("UPDATE benutzer SET totp_secret = $1, totp_aktiviert = true WHERE email = $2", [verschluesseln(totpSecret), mail("zwei-faktor")]);
  });

  afterAll(async () => {
    delete process.env.RATE_LIMIT_TESTEN;
    await raeumeKontoMitRolleAuf(admin, mandantId);
    await admin.query("DELETE FROM benutzer WHERE mandant_id = $1", [mandantId]);
    await admin.query("DELETE FROM kassenbuchung_typ WHERE mandant_id = $1", [mandantId]);
    await admin.query("DELETE FROM org_unit WHERE mandant_id = $1", [mandantId]);
    await admin.query("DELETE FROM mandant WHERE id = $1", [mandantId]);
    await admin.end();
  });

  describe("Sperre je Konto", () => {
    let app: INestApplication;
    beforeAll(async () => {
      app = await neueApp();
    });
    afterAll(async () => {
      app.get(KontoSperre).vergessen();
      await app.close();
    });

    it("10 falsche Passwoerter sperren nur dieses Konto, auch fuer das richtige Passwort", async () => {
      for (let i = 0; i < 10; i++) expect((await login(app, "anna", "falsch")).status).toBe(401);
      const gesperrt = await login(app, "anna", passwort);
      expect(gesperrt.status).toBe(429);
      expect(gesperrt.body.accessToken).toBeUndefined();
      // Andere Konten melden sich weiter an.
      expect((await login(app, "bert", passwort)).body.accessToken).toBeDefined();
      // Andere Schreibweise derselben E-Mail ist dasselbe Konto.
      const gross = await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: slug.toUpperCase(), email: mail("anna").toUpperCase(), passwort });
      expect(gross.status).toBe(429);
    });

    it("nach Ablauf (hier: vergessen) geht es wieder", async () => {
      app.get(KontoSperre).vergessen();
      expect((await login(app, "anna", passwort)).body.accessToken).toBeDefined();
    });

    it("ein Erfolg setzt die Zaehlung zurueck", async () => {
      for (let i = 0; i < 9; i++) await login(app, "frei", "falsch");
      expect((await login(app, "frei", passwort)).body.accessToken).toBeDefined();
      for (let i = 0; i < 9; i++) await login(app, "frei", "falsch");
      expect((await login(app, "frei", passwort)).body.accessToken).toBeDefined();
    });

    it("unbekannte E-Mails werden genauso gesperrt (verraet nicht, ob es das Konto gibt)", async () => {
      for (let i = 0; i < 10; i++) expect((await login(app, "gibt-es-nicht", "falsch")).status).toBe(401);
      expect((await login(app, "gibt-es-nicht", "falsch")).status).toBe(429);
    });

    it("falsche 2FA-Codes zaehlen auf dasselbe Konto", async () => {
      const code = async (pendingToken: string, c: string) =>
        request(app.getHttpServer()).post("/auth/login/totp").send({ pendingToken, code: c });
      const erst = await login(app, "zwei-faktor", passwort);
      expect(erst.body.pendingToken).toBeDefined();
      for (let i = 0; i < 10; i++) expect((await code(erst.body.pendingToken, "000000")).status).toBe(401);
      const richtig = await new TOTP({ secret: totpSecret, crypto: new NobleCryptoPlugin(), base32: new ScureBase32Plugin() }).generate();
      expect((await code(erst.body.pendingToken, richtig)).status).toBe(429);
      expect((await login(app, "zwei-faktor", passwort)).status).toBe(429);
    });
  });

  describe("Raten-Schranke je echter Adresse hinter Caddy und nginx", () => {
    beforeAll(() => {
      process.env.RATE_LIMIT_TESTEN = "1";
    });

    it("mit TRUST_PROXY_HOPS=2: eine Adresse erreicht die Grenze, eine andere nicht", async () => {
      const app = await neueApp("2");
      try {
        for (let i = 0; i < 10; i++) expect((await login(app, "bert", passwort, "198.51.100.1, 172.18.0.5")).status).toBe(201);
        expect((await login(app, "bert", passwort, "198.51.100.1, 172.18.0.5")).status).toBe(429);
        expect((await login(app, "bert", passwort, "198.51.100.2, 172.18.0.5")).status).toBe(201);
      } finally {
        await app.close();
      }
    });

    it("Gegenprobe ohne Einstellung: alle Besucher teilen sich die Grenze (der alte Fehler)", async () => {
      const app = await neueApp();
      try {
        for (let i = 0; i < 10; i++) await login(app, "bert", passwort, "198.51.100.1, 172.18.0.5");
        expect((await login(app, "bert", passwort, "198.51.100.2, 172.18.0.5")).status).toBe(429);
      } finally {
        await app.close();
      }
    });

    it("ungueltige Einstellung bricht ab", async () => {
      const app = await neueApp();
      try {
        expect(() => proxyVertrauenSetzen(app, "ja")).toThrow(/TRUST_PROXY_HOPS/);
      } finally {
        await app.close();
      }
    });
  });
});
