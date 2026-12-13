/**
 * Neue Klient:in in einem Schritt (Konzept 13.12.2026, Stufe 2): Klient:in,
 * erste Stammdaten, Einzug und Kostenübernahme ab Einzug in EINER Transaktion.
 *
 * Die wichtigste Zusicherung: schlägt der Einzug fehl (Zimmer voll), entsteht
 * auch keine Klient:in. Sonst stünde sie ohne Zimmer da und würde beim
 * nächsten Versuch doppelt angelegt.
 *
 * Gegenprobe (von Hand, wie in CLAUDE.md beschrieben): den Fehler von
 * belegungEinfuegen() in klient.service.ts per SAVEPOINT verschluckt (Klient:in
 * bleibt, Einzug fehlt) -> "legt nichts an, wenn das Zimmer voll ist" wird
 * rot (13.12.2026), zurückgesetzt wieder 5/5 grün.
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

describe("Neue Klient:in mit Einzug", () => {
  let app: INestApplication;
  let admin: Client;
  const passwort = "correct horse battery staple";
  const suffix = randomUUID().slice(0, 8);
  let mandantId: string;
  let slug: string;
  let token: string;
  let betreuerId: string;
  let amtId: string;
  let zimmerId: string;

  const post = (body: object) => request(app.getHttpServer()).post("/klienten").set("Authorization", `Bearer ${token}`).send(body);
  const basis = (az: string) => ({ vorname: "Ida", nachname: "Probe", geburtsdatum: "2008-02-01", aktenzeichen: `${az}-${suffix}`, amtId });

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    slug = `test-klient-anlage-${suffix}`;
    mandantId = (await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ('Anlage', $1) RETURNING id", [slug])).rows[0].id;
    const passwortHash = await bcrypt.hash(passwort, 4);
    await kontoMitAlterRolle(admin, { mandantId, rolle: "bereichsleitung", email: `leitung-${suffix}@beispiel.test`, name: "Lea Leitung", passwortHash });
    betreuerId = await kontoMitAlterRolle(admin, { mandantId, rolle: "betreuer", email: `b-${suffix}@beispiel.test`, name: "Tom Betreuer", passwortHash });
    amtId = (await admin.query<{ id: string }>("INSERT INTO amt (mandant_id, bezeichnung, art) VALUES ($1, 'Jugendamt Köln', 'jugendamt') RETURNING id", [mandantId])).rows[0].id;
    const standortId = (await admin.query<{ id: string }>("INSERT INTO standort (mandant_id, name, adresse) VALUES ($1, 'Haus', 'Weg 1') RETURNING id", [mandantId])).rows[0].id;
    zimmerId = (await admin.query<{ id: string }>("INSERT INTO zimmer (mandant_id, standort_id, nummer, kapazitaet) VALUES ($1, $2, '1.01', 1) RETURNING id", [mandantId, standortId])).rows[0].id;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    token = (await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: slug, email: `leitung-${suffix}@beispiel.test`, passwort })).body.accessToken;
  });

  afterAll(async () => {
    try {
      for (const t of ["aufgabe", "aufgabe_regel_fall", "kostenuebernahme", "belegung", "klient_stammdaten", "klient"]) {
        await admin.query(`DELETE FROM ${t} WHERE mandant_id = $1`, [mandantId]);
      }
      await admin.query("DELETE FROM zimmer WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM standort WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM amt WHERE mandant_id = $1", [mandantId]);
      await raeumeKontoMitRolleAuf(admin, mandantId);
      await admin.query("DELETE FROM benutzer WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM kassenbuchung_typ WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM mandant WHERE id = $1", [mandantId]);
    } finally {
      await admin.end();
      await app.close();
    }
  });

  it("legt Klient:in, Stammdaten, Einzug und Kostenübernahme ab Einzug zusammen an", async () => {
    const res = await post({
      ...basis("E1"),
      telefon: "0221 1234",
      jugendamtSachbearbeiter: "Frau Berg",
      bezugsbetreuerId: betreuerId,
      betreuungsstunden: "6",
      hzlAuszahlungsart: "ueberweisung",
      einzug: { zimmerId, datum: "2026-12-01", kostenuebernahme: true, kostenuebernahmeBis: "2027-06-30" },
    });
    expect(res.status).toBe(201);
    expect(res.body.aktuellesZimmer).toMatchObject({ id: zimmerId, einzug: "2026-12-01" });
    expect(res.body.stammdaten).toMatchObject({ telefon: "0221 1234", jugendamtSachbearbeiter: "Frau Berg", bezugsbetreuerId: betreuerId, betreuungsstunden: "6", hzlAuszahlungsart: "ueberweisung" });

    const { rows: ku } = await admin.query("SELECT amt_id, von, bis FROM kostenuebernahme WHERE klient_id = $1", [res.body.id]);
    expect(ku).toEqual([{ amt_id: amtId, von: "2026-12-01", bis: "2027-06-30" }]);
  });

  it("legt nichts an, wenn das Zimmer voll ist", async () => {
    const res = await post({ ...basis("E2"), einzug: { zimmerId, datum: "2027-01-10", kostenuebernahme: true } });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/keine freien Plätze/);
    const { rows } = await admin.query("SELECT 1 FROM klient WHERE mandant_id = $1 AND aktenzeichen = $2", [mandantId, `E2-${suffix}`]);
    expect(rows).toHaveLength(0);
  });

  it("weist eine Kostenübernahme ab, die nicht nach dem Einzug endet", async () => {
    const res = await post({ ...basis("E3"), einzug: { zimmerId, datum: "2027-08-01", kostenuebernahme: true, kostenuebernahmeBis: "2027-08-01" } });
    expect(res.status).toBe(400);
  });

  it("meldet ein doppeltes Aktenzeichen als 409 statt 500", async () => {
    expect((await post(basis("E4"))).status).toBe(201);
    const zweit = await post(basis("E4"));
    expect(zweit.status).toBe(409);
    expect(zweit.body.message).toMatch(/Aktenzeichen/);
  });

  it("legt ohne Zusatzangaben wie bisher nur die Klient:in an", async () => {
    const res = await post(basis("E5"));
    expect(res.status).toBe(201);
    expect(res.body.aktuellesZimmer).toBeNull();
    const { rows } = await admin.query("SELECT 1 FROM klient_stammdaten WHERE klient_id = $1", [res.body.id]);
    expect(rows).toHaveLength(0);
  });
});
