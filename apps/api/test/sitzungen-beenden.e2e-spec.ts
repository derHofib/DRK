/**
 * Anmeldungen enden mit einem neuen Passwort (Sicherheitspruefung 22.12.2026,
 * Migration 0117). Vorher blieb ein Anmelde-Token 8 Stunden gueltig, auch
 * nach Passwortwechsel oder Zuruecksetzen. Die Tests warten bewusst NICHT
 * zwischen Anmelden und Aenderung: das alte Token stammt meist aus derselben
 * Sekunde, und genau das muss enden (Millisekunden statt "iat", siehe 0117).
 */
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as bcrypt from "bcryptjs";
import { Client } from "pg";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { kontoMitAlterRolle, raeumeKontoMitRolleAuf } from "./support/konto-mit-rolle";
import { klientToken, legeKlientZugangAn } from "./support/klient-zugang";

describe("Sitzungen enden nach Passwortwechsel, Reset und Abmelden", () => {
  let app: INestApplication;
  let admin: Client;
  let mandantId: string;
  const suffix = randomUUID().slice(0, 8);
  const slug = `test-sitzung-${suffix}`;
  const passwort = "correct horse battery staple";
  const mail = (k: string) => `${k}-${suffix}@beispiel.test`;
  const ids: Record<string, string> = {};

  const login = async (k: string, pw = passwort): Promise<string> => {
    const res = await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: slug, email: mail(k), passwort: pw });
    if (!res.body.accessToken) throw new Error(`Login ${k}: ${res.status}`);
    return res.body.accessToken;
  };
  const ich = (token: string) => request(app.getHttpServer()).get("/benutzer/ich").set("Authorization", `Bearer ${token}`);
  const post = (token: string, pfad: string, body: object = {}) =>
    request(app.getHttpServer()).post(pfad).set("Authorization", `Bearer ${token}`).send(body);

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    mandantId = (await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $1) RETURNING id", [slug])).rows[0].id;
    for (const [k, r] of [["gf", "bereichsleitung"], ["leitung", "einrichtungsleitung"], ["anna", "betreuer"], ["bert", "betreuer"], ["carla", "betreuer"]] as const) {
      ids[k] = await kontoMitAlterRolle(admin, { mandantId, rolle: r, email: mail(k), name: k, passwortHash: await bcrypt.hash(passwort, 4) });
    }
    ids.klient = (
      await admin.query<{ id: string }>(
        `INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt)
         VALUES ($1, 'Kim', 'Klient', '2005-01-01', $2, 'Jugendamt') RETURNING id`,
        [mandantId, `AZ-${suffix}`]
      )
    ).rows[0].id;
    await legeKlientZugangAn(admin, { mandantId, klientId: ids.klient, email: mail("kim"), passwortHash: await bcrypt.hash(passwort, 4), eingeladenVon: ids.leitung });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    try {
      await raeumeKontoMitRolleAuf(admin, mandantId);
      await admin.query("DELETE FROM audit_log WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM benutzer_reset_token WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM klient_zugang WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM klient WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM benutzer WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM kassenbuchung_typ WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM org_unit WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM mandant WHERE id = $1", [mandantId]);
    } finally {
      await admin.end();
      await app.close();
    }
  });

  it("Passwort aendern: andere Geraete abgemeldet, dieses bekommt ein neues Token", async () => {
    const handy = await login("anna");
    const rechner = await login("anna");
    const res = await request(app.getHttpServer())
      .patch("/auth/passwort")
      .set("Authorization", `Bearer ${rechner}`)
      .send({ aktuellesPasswort: passwort, neuesPasswort: "ein neues langes passwort" });
    expect(res.status).toBe(200);
    expect((await ich(handy)).status).toBe(401);
    expect((await ich(rechner)).status).toBe(401);
    expect((await ich(res.body.accessToken)).status).toBe(200);
    expect((await ich(await login("anna", "ein neues langes passwort"))).status).toBe(200);
  });

  it("Zuruecksetzen per Link: die alte Anmeldung endet", async () => {
    const alt = await login("bert");
    const link = await post(await login("leitung"), `/benutzer/${ids.bert}/passwort-reset`);
    expect(link.status).toBe(201);
    expect((await ich(alt)).status).toBe(200); // Der Link allein aendert noch nichts.
    const einloesen = await request(app.getHttpServer())
      .post("/auth/passwort-reset/einloesen")
      .send({ token: link.body.token, neuesPasswort: "bert hat ein neues passwort" });
    expect(einloesen.status).toBe(201);
    expect((await ich(alt)).status).toBe(401);
  });

  it("„Auf allen Geraeten abmelden“: auch dieses Geraet, ohne Wartezeit", async () => {
    const eins = await login("carla");
    const zwei = await login("carla");
    expect((await post(zwei, "/auth/abmelden-ueberall")).status).toBe(204);
    expect((await ich(eins)).status).toBe(401);
    expect((await ich(zwei)).status).toBe(401);
    expect((await ich(await login("carla"))).status).toBe(200);
  });

  it("Leitung meldet eine Mitarbeiterin ab, aber nicht die Geschaeftsfuehrung; ohne Recht 403", async () => {
    const carla = await login("carla");
    const leitung = await login("leitung");
    const gf = await login("gf");
    expect((await post(leitung, `/benutzer/${ids.carla}/abmelden`)).status).toBe(204);
    expect((await ich(carla)).status).toBe(401);
    const { rows } = await admin.query("SELECT 1 FROM audit_log WHERE objekt_id = $1 AND aktion = 'abmelden'", [ids.carla]);
    expect(rows).toHaveLength(1);

    expect((await post(leitung, `/benutzer/${ids.gf}/abmelden`)).status).toBe(403);
    expect((await ich(gf)).status).toBe(200);
    expect((await post(await login("anna", "ein neues langes passwort"), `/benutzer/${ids.leitung}/abmelden`)).status).toBe(403);
    expect((await ich(leitung)).status).toBe(200);
  });

  it("2FA einschalten beendet andere Anmeldungen, dieses Geraet bleibt", async () => {
    const anderes = await login("gf");
    const dieses = await login("gf");
    const einrichten = await post(dieses, "/auth/totp/einrichten");
    expect(einrichten.status).toBe(201);
    const { NobleCryptoPlugin, ScureBase32Plugin, TOTP } = await import("otplib");
    const code = await new TOTP({ secret: einrichten.body.secret, crypto: new NobleCryptoPlugin(), base32: new ScureBase32Plugin() }).generate();
    const aktiviert = await post(dieses, "/auth/totp/aktivieren", { code });
    expect(aktiviert.status).toBe(201);
    expect((await ich(anderes)).status).toBe(401);
    expect((await ich(dieses)).status).toBe(401);
    expect((await ich(aktiviert.body.accessToken)).status).toBe(200);
  });

  it("Klient:innen-Zugang: neues Passwort beendet die alte Anmeldung", async () => {
    const token = await klientToken(app, slug, mail("kim"), passwort);
    const termine = () => request(app.getHttpServer()).get("/kalender/termine").set("Authorization", `Bearer ${token}`);
    expect((await termine()).status).not.toBe(401);
    await admin.query("UPDATE klient_zugang SET passwort_hash = $1 WHERE klient_id = $2", [await bcrypt.hash("neu", 4), ids.klient]);
    expect((await termine()).status).toBe(401);
  });

  it("Gegenprobe in der Datenbank: ohne Aenderung am Passwort keine Schwelle", async () => {
    await admin.query("UPDATE benutzer SET name = 'Bert B.' WHERE id = $1", [ids.bert]);
    const vorher = (await admin.query("SELECT sitzungen_ab FROM benutzer WHERE id = $1", [ids.bert])).rows[0].sitzungen_ab;
    await admin.query("UPDATE benutzer SET name = 'Bert' WHERE id = $1", [ids.bert]);
    const nachher = (await admin.query("SELECT sitzungen_ab FROM benutzer WHERE id = $1", [ids.bert])).rows[0].sitzungen_ab;
    expect(nachher).toEqual(vorher);
  });
});
