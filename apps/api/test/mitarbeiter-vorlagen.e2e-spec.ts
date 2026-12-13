/**
 * Mitarbeiter-Vorlagen (Migration 0107, Konzept mitarbeiter-anlage Stufe 3).
 *
 * Kernaussagen:
 *   1. Vorlagen pflegt nur, wer Ränge vergibt; anlegen dürfen sie alle mit
 *      mitarbeitende.anlegen benutzen.
 *   2. Eine Vorlage trägt nie Vollzugriff -- im Server UND in der Datenbank
 *      (Gegenprobe: INSERT direkt als App-Rolle scheitert am Trigger).
 *   3. Eine Leitung ohne Rang-Recht vergibt mit einer freigegebenen Vorlage
 *      genau deren Rang, nur an eigenen Einrichtungen, nie Vollzugriff
 *      (auch nicht, wenn der Typ nachträglich Vollzugriff wird). Jede
 *      Abweichung: 403 und kein Konto.
 *   4. Ein Konto ohne Rang erscheint bei der Geschäftsführung unter
 *      Freigaben, bis es einen Rang hat.
 *   5. Mandantentrennung.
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

describe("Mitarbeiter-Vorlagen", () => {
  let app: INestApplication;
  let admin: Client;
  let mandantAId: string;
  let mandantBId: string;
  let tokenGfA: string;
  let tokenElA: string;
  let tokenGfB: string;
  let mitarbeiterTypId: string;
  let elTypId: string;
  let gfTypId: string;
  let hausA: string;
  let hausB: string;

  const passwort = "correct horse battery staple";
  const suffix = randomUUID().slice(0, 8);
  const mail = (n: string) => `${n}-${suffix}@beispiel.test`;

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    const slugA = `test-ma-vorlage-a-${suffix}`;
    const slugB = `test-ma-vorlage-b-${suffix}`;
    const passwortHash = await bcrypt.hash(passwort, 4);
    mandantAId = (await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [`Vorlage A ${suffix}`, slugA])).rows[0].id;
    mandantBId = (await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [`Vorlage B ${suffix}`, slugB])).rows[0].id;
    await kontoMitAlterRolle(admin, { mandantId: mandantAId, rolle: "bereichsleitung", email: mail("gf-a"), name: "GF A", passwortHash });
    const elId = await kontoMitAlterRolle(admin, { mandantId: mandantAId, rolle: "einrichtungsleitung", email: mail("el-a"), name: "EL A", passwortHash });
    await kontoMitAlterRolle(admin, { mandantId: mandantAId, rolle: "betreuer", email: mail("betreuer-a"), name: "Betreuer A", passwortHash });
    await kontoMitAlterRolle(admin, { mandantId: mandantBId, rolle: "bereichsleitung", email: mail("gf-b"), name: "GF B", passwortHash });
    const typ = async (name: string) =>
      (await admin.query<{ id: string }>("SELECT id FROM account_typ WHERE mandant_id = $1 AND name = $2", [mandantAId, name])).rows[0].id;
    mitarbeiterTypId = await typ("Mitarbeiter (Testkonto)");
    elTypId = await typ("Einrichtungsleitung (Testkonto)");
    gfTypId = await typ("Bereichsleitung (Testkonto)");

    await admin.query("INSERT INTO standort (mandant_id, name, adresse) VALUES ($1,'Haus A','x'),($1,'Haus B','x')", [mandantAId]);
    const units = (await admin.query<{ id: string }>("SELECT id FROM org_unit WHERE mandant_id = $1 AND typ = 'einrichtung' ORDER BY name", [mandantAId])).rows;
    [hausA, hausB] = units.map((u) => u.id);
    // Die Einrichtungsleitung arbeitet laut Rang nur an Haus A.
    await admin.query(
      `INSERT INTO org_position_besetzung_einheit (mandant_id, besetzung_id, org_unit_id)
       SELECT $1, pb.id, $3 FROM org_position_besetzung pb WHERE pb.benutzer_id = $2`,
      [mandantAId, elId, hausA]
    );

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    const login = async (slug: string, email: string) =>
      (await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: slug, email, passwort })).body.accessToken as string;
    tokenGfA = await login(slugA, mail("gf-a"));
    tokenElA = await login(slugA, mail("el-a"));
    tokenGfB = await login(slugB, mail("gf-b"));
  });

  afterAll(async () => {
    try {
      for (const m of [mandantAId, mandantBId]) {
        await admin.query("DELETE FROM mitarbeiter_vorlage WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM mitarbeiter_vertrag WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM org_position_besetzung_einheit WHERE mandant_id = $1", [m]);
        await raeumeKontoMitRolleAuf(admin, m);
        await admin.query("DELETE FROM aufgabe_zustaendig WHERE mandant_id = $1", [m]).catch(() => undefined);
        await admin.query("DELETE FROM benutzer WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM org_unit WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM standort WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM kassenbuchung_typ WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM mandant WHERE id = $1", [m]);
      }
    } finally {
      await admin.end();
      await app.close();
    }
  });

  const http = () => app.getHttpServer();
  const als = (token: string) => ({
    get: (p: string) => request(http()).get(p).set("Authorization", `Bearer ${token}`),
    post: (p: string, body?: Record<string, unknown>) => request(http()).post(p).set("Authorization", `Bearer ${token}`).send(body ?? {}),
    put: (p: string, body: Record<string, unknown>) => request(http()).put(p).set("Authorization", `Bearer ${token}`).send(body),
    patch: (p: string, body: Record<string, unknown>) => request(http()).patch(p).set("Authorization", `Bearer ${token}`).send(body),
  });
  const gibtEs = async (email: string) => (await admin.query("SELECT 1 FROM benutzer WHERE email = $1", [email])).rowCount === 1;
  const vorlage = (over: Record<string, unknown> = {}) => ({
    name: `Betreuung ${randomUUID().slice(0, 4)}`,
    accountTypId: mitarbeiterTypId,
    arbeitetAn: "wie_anlegende",
    einheitId: null,
    wochenminuten: 1170,
    minijob: false,
    jugendlich: false,
    leitungDarfRang: true,
    ...over,
  });

  let freigegeben: string;
  let nichtFreigegeben: string;

  it("Geschäftsführung pflegt Vorlagen, die Leitung liest sie nur", async () => {
    const res = await als(tokenGfA).post("/mitarbeiter-vorlagen", vorlage({ name: "Betreuung Teilzeit" }));
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ name: "Betreuung Teilzeit", accountTypName: "Mitarbeiter (Testkonto)", wochenminuten: 1170, leitungDarfRang: true });
    freigegeben = res.body.id;
    nichtFreigegeben = (await als(tokenGfA).post("/mitarbeiter-vorlagen", vorlage({ name: "Nur GF", leitungDarfRang: false }))).body.id;

    expect((await als(tokenElA).get("/mitarbeiter-vorlagen")).body.map((v: { name: string }) => v.name)).toEqual(["Betreuung Teilzeit", "Nur GF"]);
    expect((await als(tokenElA).post("/mitarbeiter-vorlagen", vorlage())).status).toBe(403);
    expect((await als(tokenElA).put(`/mitarbeiter-vorlagen/${freigegeben}`, vorlage({ accountTypId: elTypId }))).status).toBe(403);
    expect((await als(tokenGfA).post("/mitarbeiter-vorlagen", vorlage({ name: " betreuung teilzeit " }))).status).toBe(409);
    expect((await als(tokenGfA).post("/mitarbeiter-vorlagen", vorlage({ arbeitetAn: "fest", einheitId: null }))).status).toBe(400);
  });

  it("eine Vorlage trägt nie Vollzugriff (Server und Datenbank)", async () => {
    const res = await als(tokenGfA).post("/mitarbeiter-vorlagen", vorlage({ accountTypId: gfTypId }));
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/Vollzugriff/);

    const appRolle = new Client({ connectionString: process.env.APP_DATABASE_URL });
    await appRolle.connect();
    try {
      await appRolle.query("BEGIN");
      await appRolle.query("SELECT set_config('app.mandant_id', $1, true)", [mandantAId]);
      const gf = (await admin.query<{ id: string }>("SELECT id FROM benutzer WHERE email = $1", [mail("gf-a")])).rows[0].id;
      await expect(
        appRolle.query("INSERT INTO mitarbeiter_vorlage (mandant_id, name, account_typ_id, erstellt_von) VALUES ($1, 'Hintertür', $2, $3)", [mandantAId, gfTypId, gf])
      ).rejects.toMatchObject({ code: "23514" });
    } finally {
      await appRolle.query("ROLLBACK").catch(() => undefined);
      await appRolle.end();
    }
  });

  it("Leitung vergibt mit freigegebener Vorlage deren Rang an der eigenen Einrichtung", async () => {
    const rechte = await als(tokenElA).get("/benutzer/anlegen-rechte");
    expect(rechte.body).toMatchObject({ rangVergeben: false, eigeneEinrichtungen: [{ id: hausA, name: "Haus A" }] });

    const res = await als(tokenElA).post("/benutzer", {
      name: "Mia Vorlage",
      email: mail("mia"),
      vorlageId: freigegeben,
      rang: { accountTypId: mitarbeiterTypId, einheitIds: [hausA] },
    });
    expect(res.status).toBe(201);
    const mia = ((await als(tokenGfA).get("/benutzer")).body as { id: string; positionen: { accountTypName: string }[]; einheitIds: string[] }[]).find((b) => b.id === res.body.id)!;
    expect(mia.positionen.map((p) => p.accountTypName)).toEqual(["Mitarbeiter (Testkonto)"]);
    expect(mia.einheitIds).toEqual([hausA]);
  });

  it("jede Abweichung von der Vorlage: 403 und kein Konto", async () => {
    const el = als(tokenElA);
    const fall = async (n: string, body: Record<string, unknown>) => {
      const res = await el.post("/benutzer", { name: n, email: mail(n), ...body });
      expect({ n, status: res.status }).toEqual({ n, status: 403 });
      expect(await gibtEs(mail(n))).toBe(false);
    };
    await fall("fremdes-haus", { vorlageId: freigegeben, rang: { accountTypId: mitarbeiterTypId, einheitIds: [hausB] } });
    await fall("anderer-rang", { vorlageId: freigegeben, rang: { accountTypId: elTypId, einheitIds: [hausA] } });
    await fall("nicht-freigegeben", { vorlageId: nichtFreigegeben, rang: { accountTypId: mitarbeiterTypId, einheitIds: [hausA] } });
    await fall("ohne-vorlage", { rang: { accountTypId: mitarbeiterTypId, einheitIds: [hausA] } });

    // Typ wird nachträglich Vollzugriff: die Vorlage darf ihn trotzdem nicht vergeben.
    await admin.query("UPDATE account_typ SET ist_vollzugriff = true WHERE id = $1", [mitarbeiterTypId]);
    try {
      await fall("spaeter-voll", { vorlageId: freigegeben, rang: { accountTypId: mitarbeiterTypId, einheitIds: [hausA] } });
    } finally {
      await admin.query("UPDATE account_typ SET ist_vollzugriff = false WHERE id = $1", [mitarbeiterTypId]);
    }

    // Ausgeblendete Vorlage gibt es für das Anlegen nicht mehr.
    expect((await als(tokenGfA).patch(`/mitarbeiter-vorlagen/${nichtFreigegeben}/aktiv`, { aktiv: false })).body.aktiv).toBe(false);
    const res = await el.post("/benutzer", { name: "Ausgeblendet", email: mail("ausgeblendet"), vorlageId: nichtFreigegeben });
    expect(res.status).toBe(404);
    expect((await el.get("/mitarbeiter-vorlagen")).body.map((v: { name: string }) => v.name)).toEqual(["Betreuung Teilzeit"]);
  });

  it("Konto ohne Rang steht bei der Geschäftsführung unter Freigaben, bis es einen hat", async () => {
    const neu = await als(tokenElA).post("/benutzer", { name: "Ole Ohnerang", email: mail("ole") });
    expect(neu.status).toBe(201);
    const rangFreigaben = async (token: string) =>
      ((await als(token).get("/freigaben")).body as { art: string; id: string; titel: string; beantragtVonName: string }[]).filter((f) => f.art === "rang");

    const vorher = await rangFreigaben(tokenGfA);
    expect(vorher).toEqual([expect.objectContaining({ id: neu.body.id, titel: "Rang für Ole Ohnerang vergeben", beantragtVonName: "EL A" })]);
    expect(await rangFreigaben(tokenElA)).toEqual([]);

    const rang = await als(tokenGfA).put(`/benutzer/${neu.body.id}/position`, { accountTypId: mitarbeiterTypId, einheitIds: [hausA] });
    expect(rang.status).toBe(200);
    expect(await rangFreigaben(tokenGfA)).toEqual([]);
  });

  it("Mandantentrennung: Träger B sieht und benutzt keine Vorlage von A", async () => {
    expect((await als(tokenGfB).get("/mitarbeiter-vorlagen")).body).toEqual([]);
    expect((await als(tokenGfB).put(`/mitarbeiter-vorlagen/${freigegeben}`, vorlage({ accountTypId: null, leitungDarfRang: false }))).status).toBe(404);
    const res = await als(tokenGfB).post("/benutzer", { name: "Fremd", email: mail("fremd-b"), vorlageId: freigegeben });
    expect(res.status).toBe(404);
    expect(await gibtEs(mail("fremd-b"))).toBe(false);
    // Rang von A in einer Vorlage von B: zusammengesetzter Fremdschlüssel.
    expect((await als(tokenGfB).post("/mitarbeiter-vorlagen", vorlage({ name: "Klau", leitungDarfRang: false }))).status).toBe(400);
  });
});
