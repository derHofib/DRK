/**
 * Neuer Mitarbeiter mit Rang, „Arbeitet an“ und Arbeitszeit in einem Schritt
 * (Konzept mitarbeiter-anlage, Stufe 2) und Name nachträglich ändern
 * (Migration 0106).
 *
 * Kernaussagen:
 *   1. Konto, Rang, Einrichtungen und Vertrag entstehen in EINER Transaktion:
 *      scheitert ein Teil, gibt es auch kein Konto (Gegenprobe: ein
 *      unbekannter Rang hinterlässt keine Zeile in benutzer).
 *   2. Den Rang vergibt nur, wer Ränge vergeben darf; die Einrichtungsleitung
 *      bekommt 403 und es entsteht nichts. Ohne Rang darf sie anlegen.
 *   3. Eine Einrichtung eines anderen Trägers wird abgelehnt.
 *   4. Der Name ist änderbar, der alte steht im Protokoll; leer lehnt auch die
 *      Datenbank ab (Gegenprobe direkt als App-Rolle).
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

describe("Neuer Mitarbeiter mit Abschnitten", () => {
  let app: INestApplication;
  let admin: Client;
  let mandantAId: string;
  let mandantBId: string;
  let tokenGfA: string;
  let tokenEinrichtungsleitungA: string;
  let tokenBetreuerA: string;
  let tokenGfB: string;
  let mitarbeiterTypId: string;
  let einrichtungenA: string[] = [];
  let einrichtungB: string;

  const passwort = "correct horse battery staple";
  const suffix = randomUUID().slice(0, 8);
  const mail = (n: string) => `${n}-${suffix}@beispiel.test`;

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    const slugA = `test-ma-abschnitte-a-${suffix}`;
    const slugB = `test-ma-abschnitte-b-${suffix}`;
    const passwortHash = await bcrypt.hash(passwort, 4);
    mandantAId = (await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [`Abschnitte A ${suffix}`, slugA])).rows[0].id;
    mandantBId = (await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [`Abschnitte B ${suffix}`, slugB])).rows[0].id;
    await kontoMitAlterRolle(admin, { mandantId: mandantAId, rolle: "bereichsleitung", email: mail("gf-a"), name: "GF A", passwortHash });
    await kontoMitAlterRolle(admin, { mandantId: mandantAId, rolle: "einrichtungsleitung", email: mail("el-a"), name: "EL A", passwortHash });
    await kontoMitAlterRolle(admin, { mandantId: mandantAId, rolle: "betreuer", email: mail("betreuer-a"), name: "Betreuer A", passwortHash });
    await kontoMitAlterRolle(admin, { mandantId: mandantBId, rolle: "bereichsleitung", email: mail("gf-b"), name: "GF B", passwortHash });
    mitarbeiterTypId = (
      await admin.query<{ id: string }>("SELECT id FROM account_typ WHERE mandant_id = $1 AND name = 'Mitarbeiter (Testkonto)'", [mandantAId])
    ).rows[0].id;

    // Ein Standort legt per Trigger seine Einrichtung im Organigramm an.
    await admin.query("INSERT INTO standort (mandant_id, name, adresse) VALUES ($1,'Haus A','x'),($1,'Haus B','x')", [mandantAId]);
    await admin.query("INSERT INTO standort (mandant_id, name, adresse) VALUES ($1,'Haus Fremd','x')", [mandantBId]);
    einrichtungenA = (
      await admin.query<{ id: string }>("SELECT id FROM org_unit WHERE mandant_id = $1 AND typ = 'einrichtung' ORDER BY name", [mandantAId])
    ).rows.map((r) => r.id);
    einrichtungB = (await admin.query<{ id: string }>("SELECT id FROM org_unit WHERE mandant_id = $1 AND typ = 'einrichtung'", [mandantBId])).rows[0].id;
    expect(einrichtungenA).toHaveLength(2);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    const login = async (slug: string, email: string) =>
      (await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: slug, email, passwort })).body.accessToken as string;
    tokenGfA = await login(slugA, mail("gf-a"));
    tokenEinrichtungsleitungA = await login(slugA, mail("el-a"));
    tokenBetreuerA = await login(slugA, mail("betreuer-a"));
    tokenGfB = await login(slugB, mail("gf-b"));
  });

  afterAll(async () => {
    try {
      for (const m of [mandantAId, mandantBId]) {
        await admin.query("DELETE FROM mitarbeiter_vertrag WHERE mandant_id = $1", [m]);
        await admin.query("ALTER TABLE org_position_besetzung DISABLE TRIGGER org_position_besetzung_vollzugriff_schutz");
        await admin.query("DELETE FROM org_position_besetzung_einheit WHERE mandant_id = $1", [m]);
        await admin.query("ALTER TABLE org_position_besetzung ENABLE TRIGGER org_position_besetzung_vollzugriff_schutz");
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
    patch: (p: string, body: Record<string, unknown>) => request(http()).patch(p).set("Authorization", `Bearer ${token}`).send(body),
  });
  const gibtEs = async (email: string) =>
    (await admin.query("SELECT 1 FROM benutzer WHERE email = $1", [email])).rowCount === 1;

  it("legt Konto, Rang, Einrichtungen und Arbeitszeit in einem Schritt an", async () => {
    const res = await als(tokenGfA).post("/benutzer", {
      name: "Nora Vollständig",
      email: mail("nora"),
      rang: { accountTypId: mitarbeiterTypId, einheitIds: [einrichtungenA[1]] },
      vertrag: { giltAb: "2027-01-01", wochenminuten: 1170, personalnummer: "P-77", minijob: false, jugendlich: false },
    });
    expect(res.status).toBe(201);
    expect(res.body.einladung.token).toMatch(/^[0-9a-f]{64}$/);

    const liste = (await als(tokenGfA).get("/benutzer")).body as { id: string; positionen: { accountTypName: string }[]; einheitIds: string[] }[];
    const nora = liste.find((b) => b.id === res.body.id)!;
    expect(nora.positionen.map((p) => p.accountTypName)).toEqual(["Mitarbeiter (Testkonto)"]);
    expect(nora.einheitIds).toEqual([einrichtungenA[1]]);

    const vertraege = await als(tokenGfA).get(`/arbeitszeit/vertraege/${res.body.id}`);
    expect(vertraege.status).toBe(200);
    expect(vertraege.body).toEqual([
      expect.objectContaining({ giltAb: "2027-01-01", wochenminuten: 1170, personalnummer: "P-77", minijob: false }),
    ]);

    const rechte = await als(tokenGfA).get("/benutzer/anlegen-rechte");
    expect(rechte.body).toEqual({ anlegen: true, rangVergeben: true, vertrag: true, eigeneEinrichtungen: [] });
  });

  it("scheitert der Rang, entsteht auch kein Konto (eine Transaktion)", async () => {
    const res = await als(tokenGfA).post("/benutzer", {
      name: "Otto Halb",
      email: mail("otto"),
      rang: { accountTypId: randomUUID() },
      vertrag: { giltAb: "2027-01-01", wochenminuten: 600, personalnummer: null, minijob: true, jugendlich: false },
    });
    expect(res.status).toBe(404);
    expect(await gibtEs(mail("otto"))).toBe(false);
    expect((await admin.query("SELECT 1 FROM mitarbeiter_vertrag WHERE mandant_id = $1 AND wochenminuten = 600", [mandantAId])).rowCount).toBe(0);
  });

  it("lehnt eine Einrichtung eines anderen Trägers ab, ohne ein Konto anzulegen", async () => {
    const res = await als(tokenGfA).post("/benutzer", {
      name: "Paul Fremd",
      email: mail("paul"),
      rang: { accountTypId: mitarbeiterTypId, einheitIds: [einrichtungB] },
    });
    expect(res.status).toBe(400);
    expect(await gibtEs(mail("paul"))).toBe(false);
  });

  it("Einrichtungsleitung: ohne Rang ja, mit Rang oder Vertrag 403 und kein Konto", async () => {
    const el = als(tokenEinrichtungsleitungA);
    expect((await el.get("/benutzer/anlegen-rechte")).body).toEqual({ anlegen: true, rangVergeben: false, vertrag: false, eigeneEinrichtungen: [] });

    const mitRang = await el.post("/benutzer", { name: "Rita Rang", email: mail("rita"), rang: { accountTypId: mitarbeiterTypId } });
    expect(mitRang.status).toBe(403);
    expect(await gibtEs(mail("rita"))).toBe(false);

    const mitVertrag = await el.post("/benutzer", {
      name: "Vera Vertrag",
      email: mail("vera"),
      vertrag: { giltAb: "2027-01-01", wochenminuten: 600, personalnummer: null, minijob: false, jugendlich: false },
    });
    expect(mitVertrag.status).toBe(403);
    expect(await gibtEs(mail("vera"))).toBe(false);

    const ohne = await el.post("/benutzer", { name: "Olga Ohne", email: mail("olga") });
    expect(ohne.status).toBe(201);
  });

  it("prüft die Vertragsangaben mit 400 statt 500", async () => {
    const res = await als(tokenGfA).post("/benutzer", {
      name: "Zu Viel",
      email: mail("zuviel"),
      vertrag: { giltAb: "2027-01-01", wochenminuten: 9999, personalnummer: "mit leerzeichen", minijob: false, jugendlich: false },
    });
    expect(res.status).toBe(400);
    expect(await gibtEs(mail("zuviel"))).toBe(false);
  });

  it("ändert den Namen und hält den alten im Verlauf fest", async () => {
    const neu = await als(tokenGfA).post("/benutzer", { name: "Lisa Müller", email: mail("lisa") });
    const id = neu.body.id as string;

    const res = await als(tokenEinrichtungsleitungA).patch(`/benutzer/${id}/name`, { name: "  Lisa Schmidt  " });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id, name: "Lisa Schmidt" });

    const verlauf = await als(tokenGfA).get(`/benutzer/${id}/namensverlauf`);
    expect(verlauf.body).toEqual([expect.objectContaining({ vorher: "Lisa Müller", nachher: "Lisa Schmidt", geaendertVon: "EL A" })]);

    // Gleicher Name: kein zweiter Verlaufseintrag.
    await als(tokenGfA).patch(`/benutzer/${id}/name`, { name: "Lisa Schmidt" });
    expect((await als(tokenGfA).get(`/benutzer/${id}/namensverlauf`)).body).toHaveLength(1);

    expect((await als(tokenGfA).patch(`/benutzer/${id}/name`, { name: "   " })).status).toBe(400);
    expect((await als(tokenBetreuerA).patch(`/benutzer/${id}/name`, { name: "Gekapert" })).status).toBe(403);
    expect((await als(tokenBetreuerA).get(`/benutzer/${id}/namensverlauf`)).status).toBe(403);
    // Anderer Träger sieht die Person gar nicht.
    expect((await als(tokenGfB).patch(`/benutzer/${id}/name`, { name: "Gekapert" })).status).toBe(404);
    expect((await als(tokenGfB).get(`/benutzer/${id}/namensverlauf`)).body).toEqual([]);
  });

  it("Datenbank: App-Rolle darf den Namen ändern, aber nicht leeren", async () => {
    const app_ = new Client({ connectionString: process.env.APP_DATABASE_URL ?? process.env.DATABASE_URL });
    await app_.connect();
    try {
      await app_.query("BEGIN");
      await app_.query("SELECT set_config('app.mandant_id', $1, true)", [mandantAId]);
      const id = (await app_.query<{ id: string }>("SELECT id FROM benutzer WHERE email = $1", [mail("lisa")])).rows[0].id;
      await app_.query("UPDATE benutzer SET name = 'Lisa Direkt' WHERE id = $1", [id]);
      await app_.query("SAVEPOINT s");
      await expect(app_.query("UPDATE benutzer SET name = '  ' WHERE id = $1", [id])).rejects.toMatchObject({ code: "23514" });
      await app_.query("ROLLBACK TO SAVEPOINT s");
      // Andere Spalten bleiben gesperrt (0025): spaltenscharf, nicht pauschal.
      await expect(app_.query("UPDATE benutzer SET mandant_id = mandant_id WHERE id = $1", [id])).rejects.toMatchObject({ code: "42501" });
    } finally {
      await app_.query("ROLLBACK").catch(() => undefined);
      await app_.end();
    }
  });
});
