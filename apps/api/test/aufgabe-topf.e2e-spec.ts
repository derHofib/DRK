/**
 * Aufgaben-Topf (Migration 0101, Konzept vom 11.12.2026):
 * - Aufgabe mit Ort ohne Person liegt im Topf, sichtbar nur im eigenen Haus,
 * - genau eine Person: zweite Uebernahme 409, auch bei gleichzeitigen
 *   Anfragen; der Trigger haelt es auch direkt als App-Rolle (Gegenprobe),
 * - Nachfassen einer Regel nimmt die Aufgabe nicht aus dem Topf,
 * - Zurueckgeben (selbst oder Leitung) mit Verlauf,
 * - Wiederholung: naechste Runde wieder frei, letzte Runden im Verlauf,
 * - Regel-Empfaenger "Topf der Einrichtung" legt Topf-Aufgaben an,
 * - Zahl am Reiter, aber nicht am Menuepunkt; Mandantentrennung.
 */
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as bcrypt from "bcryptjs";
import { Client } from "pg";
import request from "supertest";
import { AUFGABE_REGEL_VORLAGEN } from "@zimmerakte/shared";
import { AppModule } from "../src/app.module";
import { kontoMitAlterRolle, raeumeKontoMitRolleAuf } from "./support/konto-mit-rolle";

describe("Aufgaben-Topf", () => {
  let app: INestApplication;
  let admin: Client;
  let mandantId: string;
  let mandantBId: string;
  let elId: string;
  let b1Id: string;
  let b2Id: string;
  let tokenEl: string;
  let tokenB1: string;
  let tokenB2: string;
  let tokenB3: string;
  let tokenFremd: string;
  let tokenBl: string;
  let standort1Id: string;
  const passwort = "correct horse battery staple";

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    const suffix = randomUUID().slice(0, 8);
    const passwortHash = await bcrypt.hash(passwort, 4);
    const neuerMandant = async (slug: string) =>
      (await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $1) RETURNING id", [slug])).rows[0].id;
    mandantId = await neuerMandant(`test-topf-${suffix}`);
    mandantBId = await neuerMandant(`test-topf-b-${suffix}`);
    const konto = (mId: string, rolle: "bereichsleitung" | "einrichtungsleitung" | "betreuer", praefix: string) =>
      kontoMitAlterRolle(admin, { mandantId: mId, rolle, email: `${praefix}-${suffix}@beispiel.test`, name: `${praefix} Test`, passwortHash });
    elId = await konto(mandantId, "einrichtungsleitung", "el");
    b1Id = await konto(mandantId, "betreuer", "b1");
    b2Id = await konto(mandantId, "betreuer", "b2");
    const b3Id = await konto(mandantId, "betreuer", "b3");
    await konto(mandantBId, "bereichsleitung", "fremd");
    await konto(mandantId, "bereichsleitung", "bl");

    const standort = async (name: string) =>
      (await admin.query<{ id: string }>("INSERT INTO standort (mandant_id, name, adresse) VALUES ($1, $2, 'Str. 1') RETURNING id", [mandantId, name])).rows[0].id;
    standort1Id = await standort("Haus am Park");
    const standort2Id = await standort("Lindenhof");
    await admin.query(
      "INSERT INTO benutzer_standort (mandant_id, benutzer_id, standort_id) VALUES ($1, $2, $3), ($1, $4, $3), ($1, $5, $3), ($1, $6, $7)",
      [mandantId, elId, standort1Id, b1Id, b2Id, b3Id, standort2Id]
    );

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    const login = async (slug: string, email: string) =>
      (await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: slug, email, passwort })).body.accessToken as string;
    tokenEl = await login(`test-topf-${suffix}`, `el-${suffix}@beispiel.test`);
    tokenB1 = await login(`test-topf-${suffix}`, `b1-${suffix}@beispiel.test`);
    tokenB2 = await login(`test-topf-${suffix}`, `b2-${suffix}@beispiel.test`);
    tokenB3 = await login(`test-topf-${suffix}`, `b3-${suffix}@beispiel.test`);
    tokenBl = await login(`test-topf-${suffix}`, `bl-${suffix}@beispiel.test`);
    tokenFremd = await login(`test-topf-b-${suffix}`, `fremd-${suffix}@beispiel.test`);
  });

  afterAll(async () => {
    try {
      for (const m of [mandantId, mandantBId]) {
        await raeumeKontoMitRolleAuf(admin, m);
        await admin.query("DELETE FROM aufgabe WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM aufgabe_regel_fall WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM aufgabe_regel_standort WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM aufgabe_regel WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM benutzer_standort WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM standort WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM benutzer WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM kassenbuchung_typ WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM mandant WHERE id = $1", [m]);
      }
    } finally {
      await admin.end();
      await app.close();
    }
  });

  function als(token: string) {
    const http = app.getHttpServer();
    return {
      post: (pfad: string, body: Record<string, unknown> = {}) => request(http).post(pfad).set("Authorization", `Bearer ${token}`).send(body),
      patch: (pfad: string, body: Record<string, unknown> = {}) => request(http).patch(pfad).set("Authorization", `Bearer ${token}`).send(body),
      get: (pfad: string) => request(http).get(pfad).set("Authorization", `Bearer ${token}`),
    };
  }
  const ids = (liste: { id: string }[]) => liste.map((x) => x.id);
  const inDenTopf = async (titel: string, extra: Record<string, unknown> = {}) => {
    const res = await als(tokenEl).post("/aufgaben", { titel, standortId: standort1Id, ...extra });
    expect(res.status).toBe(201);
    return res.body as { id: string; topf: boolean };
  };

  /** Direkt als App-Rolle mit gesetztem Kontext -- prueft die Datenbank selbst, ohne Service. */
  async function alsAppRolle(benutzerId: string, sql: string, params: unknown[]): Promise<void> {
    const c = new Client({ connectionString: process.env.APP_DATABASE_URL });
    await c.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.mandant_id', $1, true), set_config('app.benutzer_id', $2, true)", [mandantId, benutzerId]);
      await c.query(sql, params);
      await c.query("COMMIT");
    } catch (err) {
      await c.query("ROLLBACK");
      throw err;
    } finally {
      await c.end();
    }
  }

  it("ohne Person an der Einrichtung = Topf: alle im Haus sehen sie, das andere Haus nicht, Zahl nur am Reiter", async () => {
    const a = await inDenTopf("Müll rausbringen");
    expect(a.topf).toBe(true);
    for (const t of [tokenB1, tokenB2]) {
      const liste = await als(t).get("/aufgaben?ansicht=topf");
      expect(liste.status).toBe(200);
      expect(ids(liste.body)).toContain(a.id);
    }
    expect(ids((await als(tokenB3).get("/aufgaben?ansicht=topf")).body)).not.toContain(a.id);
    const z1 = (await als(tokenB1).get("/aufgaben/zaehler")).body;
    expect(z1.topf).toBeGreaterThanOrEqual(1);
    expect(z1.aufgaben).toBe(0);
    expect((await als(tokenB3).get("/aufgaben/zaehler")).body.topf).toBe(0);
  });

  it("übernehmen: die erste Person bekommt sie, die zweite 409 mit Namen, Mitmachen per PATCH auch 409", async () => {
    const a = await inDenTopf("Küche aufräumen");
    const r1 = await als(tokenB1).post(`/aufgaben/${a.id}/uebernehmen`);
    expect(r1.status).toBe(201);
    expect(r1.body.zustaendige.map((p: { id: string }) => p.id)).toEqual([b1Id]);
    expect(r1.body.uebernommenAm).not.toBeNull();
    const r2 = await als(tokenB2).post(`/aufgaben/${a.id}/uebernehmen`);
    expect(r2.status).toBe(409);
    expect(r2.body.message).toContain("b1 Test");
    const mit = await als(tokenB2).patch(`/aufgaben/${a.id}`, { zustaendigIds: [b1Id, b2Id] });
    expect(mit.status).toBe(409);
    // Heute uebernommen: steht weiter im Reiter, aber nicht mehr in der Zahl.
    const liste = (await als(tokenB2).get("/aufgaben?ansicht=topf")).body as { id: string; uebernommenAm: string | null }[];
    expect(liste.find((x) => x.id === a.id)?.uebernommenAm).not.toBeNull();
    expect(ids((await als(tokenB1).get("/aufgaben?ansicht=meine")).body)).toContain(a.id);
  });

  it("zwei gleichzeitige Übernahmen: genau eine gewinnt", async () => {
    for (let runde = 0; runde < 5; runde++) {
      const a = await inDenTopf(`Gleichzeitig ${runde}`);
      const [x, y] = await Promise.all([
        als(tokenB1).post(`/aufgaben/${a.id}/uebernehmen`),
        als(tokenB2).post(`/aufgaben/${a.id}/uebernehmen`),
      ]);
      expect([x.status, y.status].sort()).toEqual([201, 409]);
      const { rows } = await admin.query("SELECT benutzer_id FROM aufgabe_zustaendig WHERE aufgabe_id = $1", [a.id]);
      expect(rows).toHaveLength(1);
    }
  });

  it("Datenbank: zweite Person direkt als App-Rolle scheitert (ZT001), Nachfassen der Leitung ist erlaubt", async () => {
    const a = await inDenTopf("Rauchmelder");
    await als(tokenB1).post(`/aufgaben/${a.id}/uebernehmen`).expect(201);
    await expect(
      alsAppRolle(b2Id, "INSERT INTO aufgabe_zustaendig (mandant_id, aufgabe_id, benutzer_id) VALUES ($1, $2, $3)", [mandantId, a.id, b2Id])
    ).rejects.toMatchObject({ code: "ZT001" });
    // Nachfassen (0098) kommt vom Lauf und darf nie scheitern.
    await alsAppRolle(elId, "INSERT INTO aufgabe_zustaendig (mandant_id, aufgabe_id, benutzer_id, herkunft) VALUES ($1, $2, $3, 'nachfassen')", [
      mandantId,
      a.id,
      elId,
    ]);
    // In den Topf zurueck mit zwei Personen: dieselbe Regel von der anderen Seite.
    const g = await als(tokenEl).post("/aufgaben", { titel: "Zu zweit", standortId: standort1Id, zustaendigIds: [b1Id, b2Id] });
    expect(g.body.topf).toBe(false);
    expect((await als(tokenEl).patch(`/aufgaben/${g.body.id}`, { topf: true })).status).toBe(409);
  });

  it("Nachfassen nimmt eine freie Topf-Aufgabe nicht aus dem Topf", async () => {
    const a = await inDenTopf("Flusensieb");
    await admin.query("INSERT INTO aufgabe_zustaendig (mandant_id, aufgabe_id, benutzer_id, herkunft) VALUES ($1, $2, $3, 'nachfassen')", [
      mandantId,
      a.id,
      elId,
    ]);
    expect(ids((await als(tokenB1).get("/aufgaben?ansicht=topf")).body)).toContain(a.id);
    const r = await als(tokenB1).post(`/aufgaben/${a.id}/uebernehmen`);
    expect(r.status).toBe(201);
  });

  it("zurückgeben: nur die Person selbst oder die Leitung; Verlauf hält alles fest", async () => {
    const a = await inDenTopf("Getränke einkaufen");
    await als(tokenB1).post(`/aufgaben/${a.id}/uebernehmen`).expect(201);
    expect((await als(tokenB2).post(`/aufgaben/${a.id}/zurueckgeben`)).status).toBe(403);
    const z = await als(tokenB1).post(`/aufgaben/${a.id}/zurueckgeben`);
    expect(z.status).toBe(201);
    expect(z.body.zustaendige).toEqual([]);
    expect(z.body.topf).toBe(true);
    await als(tokenB2).post(`/aufgaben/${a.id}/uebernehmen`).expect(201);
    await als(tokenEl).post(`/aufgaben/${a.id}/zurueckgeben`).expect(201);
    expect((await als(tokenEl).post(`/aufgaben/${a.id}/zurueckgeben`)).status).toBe(409);
    await als(tokenEl).patch(`/aufgaben/${a.id}`, { zustaendigIds: [b1Id] }).expect(200);
    const v = (await als(tokenB1).get(`/aufgaben/${a.id}/verlauf`)).body;
    expect(v.ereignisse.map((e: { art: string; name: string; vonName: string }) => `${e.art}:${e.name}:${e.vonName}`)).toEqual([
      "uebernommen:b1 Test:b1 Test",
      "zurueckgegeben:b1 Test:b1 Test",
      "uebernommen:b2 Test:b2 Test",
      "zurueckgegeben:b2 Test:el Test",
      "zugeteilt:b1 Test:el Test",
    ]);
    expect((await als(tokenB3).get(`/aufgaben/${a.id}/verlauf`)).status).toBe(404);
  });

  it("Wiederholung: die nächste Runde liegt wieder frei im Topf, die letzte Runde steht im Verlauf", async () => {
    const heute = new Date().toISOString().slice(0, 10);
    const a = await inDenTopf("Müll jede Woche", { faelligAm: heute, wiederholung: "woechentlich" });
    await als(tokenB2).post(`/aufgaben/${a.id}/uebernehmen`).expect(201);
    await als(tokenB2).patch(`/aufgaben/${a.id}/erledigen`).expect(200);
    const { rows } = await admin.query<{ id: string; topf: boolean }>("SELECT id, topf FROM aufgabe WHERE vorgaenger_id = $1", [a.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0].topf).toBe(true);
    const naechste = (await als(tokenB1).get("/aufgaben?ansicht=topf")).body.find((x: { id: string }) => x.id === rows[0].id);
    expect(naechste.zustaendige).toEqual([]);
    const v = (await als(tokenB1).get(`/aufgaben/${rows[0].id}/verlauf`)).body;
    expect(v.letzteRunden).toEqual([expect.objectContaining({ faelligAm: heute, erledigtVonName: "b2 Test" })]);
  });

  it("Gewöhnliche Aufgabe: letzte Person nimmt sich heraus, dann liegt sie im Topf; persönliche Aufgaben nie", async () => {
    const g = await als(tokenEl).post("/aufgaben", { titel: "Gemeinsam", standortId: standort1Id, zustaendigIds: [b1Id] });
    expect(g.body.topf).toBe(false);
    await als(tokenB1).patch(`/aufgaben/${g.body.id}`, { zustaendigIds: [] }).expect(200);
    expect((await admin.query("SELECT topf FROM aufgabe WHERE id = $1", [g.body.id])).rows[0].topf).toBe(true);
    const p = await als(tokenB1).post("/aufgaben", { titel: "Privat" });
    expect(p.body.topf).toBe(false);
    expect((await als(tokenB1).patch(`/aufgaben/${p.body.id}`, { topf: true })).status).toBe(400);
    expect((await als(tokenB1).post(`/aufgaben/${p.body.id}/uebernehmen`)).status).toBe(400);
    // Aus dem Topf nehmen braucht mindestens eine Person.
    const t = await inDenTopf("Ohne Person heraus");
    expect((await als(tokenEl).patch(`/aufgaben/${t.id}`, { topf: false })).status).toBe(400);
    const zwei = await als(tokenEl).patch(`/aufgaben/${t.id}`, { topf: false, zustaendigIds: [b1Id, b2Id] });
    expect(zwei.status).toBe(200);
    expect(zwei.body.topf).toBe(false);
  });

  it("Regel mit Empfänger „Topf der Einrichtung“ legt Topf-Aufgaben an", async () => {
    const eingabe = { ...AUFGABE_REGEL_VORLAGEN.find((v) => v.schluessel === "auszug-dauerauftraege")!.eingabe, empfaenger: ["team"] };
    // Regeln verwalten GF und Bereichsleitung (Konzept Aufgabenregeln).
    const r = await als(tokenBl).post("/aufgaben-regeln", eingabe);
    expect(r.status).toBe(201);
    const { rows } = await admin.query<{ topf: boolean }>(
      "INSERT INTO aufgabe (mandant_id, titel, standort_id, regel_id) VALUES ($1, 'Aus Regel', $2, $3) RETURNING topf",
      [mandantId, standort1Id, r.body.id]
    );
    expect(rows[0].topf).toBe(true);
  });

  it("fremder Träger: nicht gefunden", async () => {
    const a = await inDenTopf("Nur bei uns");
    expect((await als(tokenFremd).post(`/aufgaben/${a.id}/uebernehmen`)).status).toBe(404);
    expect((await als(tokenFremd).get(`/aufgaben/${a.id}/verlauf`)).status).toBe(404);
    expect(ids((await als(tokenFremd).get("/aufgaben?ansicht=topf")).body)).not.toContain(a.id);
  });
});
