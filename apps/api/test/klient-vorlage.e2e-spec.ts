/**
 * Aufnahme-Vorlagen (migrations/0103, Konzept 13.12.2026 Stufe 3).
 *
 * Geprüft wird:
 * - nur mit klienten.vorlagen-verwalten änderbar, lesen dürfen alle;
 * - eine Vorlage kann nicht auf das Amt oder die Einrichtung eines fremden
 *   Trägers zeigen (zusammengesetzte Fremdschlüssel);
 * - beim Anlegen mit Vorlage landen Zusatzfelder in den Stammdaten und die
 *   Formulare der Vorlage als Entwurf an der Akte;
 * - beim Zusammenführen von Ämtern zieht die Vorlage mit.
 *
 * Gegenprobe (von Hand, 13.12.2026): FK klient_vorlage_amt_id_mandant_id_fkey
 * entfernt und UPDATE klient_vorlage in AmtService.zusammenfuehren
 * auskommentiert -> „fremdes Amt“ und „zieht beim Zusammenführen mit“ rot
 * (dazu als Folge „löscht“, weil die fremde Vorlage dann in der Liste steht);
 * wiederhergestellt 6/6 grün.
 */
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as bcrypt from "bcryptjs";
import { Client } from "pg";
import request from "supertest";
import type { FormularDefinition } from "@zimmerakte/shared";
import { AppModule } from "../src/app.module";
import { kontoMitAlterRolle, raeumeKontoMitRolleAuf } from "./support/konto-mit-rolle";

const DEFINITION: FormularDefinition = {
  bausteine: [{ typ: "kurztext", schluessel: "anlass", beschriftung: "Anlass", pflicht: false }],
} as FormularDefinition;

describe("Aufnahme-Vorlagen", () => {
  let app: INestApplication;
  let admin: Client;
  const passwort = "correct horse battery staple";
  const suffix = randomUUID().slice(0, 8);
  const mandanten: string[] = [];
  let leitung: string;
  let betreuer: string;
  let amtA: string;
  let amtA2: string;
  let amtFremd: string;
  let standortA: string;
  let zimmerA: string;
  let formularId: string;

  const als = (token: string) => ({
    get: (url: string) => request(app.getHttpServer()).get(url).set("Authorization", `Bearer ${token}`),
    post: (url: string, body?: object) => request(app.getHttpServer()).post(url).set("Authorization", `Bearer ${token}`).send(body ?? {}),
    put: (url: string, body: object) => request(app.getHttpServer()).put(url).set("Authorization", `Bearer ${token}`).send(body),
    patch: (url: string, body: object) => request(app.getHttpServer()).patch(url).set("Authorization", `Bearer ${token}`).send(body),
    delete: (url: string) => request(app.getHttpServer()).delete(url).set("Authorization", `Bearer ${token}`),
  });

  const vorlage = (extra: object = {}) => ({
    bezeichnung: "Jugendwohngruppe",
    standortId: standortA,
    amtId: amtA,
    betreuungsstunden: "5",
    hzlRhythmus: "woechentlich",
    hzlAuszahlungsart: "bar",
    kuAbEinzug: true,
    zusatzfelder: ["sorgeberechtigt", "schule"],
    formularIds: [formularId],
    ...extra,
  });

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    const hash = await bcrypt.hash(passwort, 4);
    const neu = async (n: string) => {
      const id = (await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [n, `test-vorlage-${n}-${suffix}`])).rows[0].id;
      mandanten.push(id);
      return id;
    };
    const a = await neu("a");
    const b = await neu("b");
    await kontoMitAlterRolle(admin, { mandantId: a, rolle: "bereichsleitung", email: `l-${suffix}@beispiel.test`, name: "Lea", passwortHash: hash });
    await kontoMitAlterRolle(admin, { mandantId: a, rolle: "betreuer", email: `b-${suffix}@beispiel.test`, name: "Tom", passwortHash: hash });
    const amt = async (m: string, name: string) =>
      (await admin.query<{ id: string }>("INSERT INTO amt (mandant_id, bezeichnung, art) VALUES ($1, $2, 'jugendamt') RETURNING id", [m, name])).rows[0].id;
    amtA = await amt(a, "Jugendamt Köln");
    amtA2 = await amt(a, "JA Köln");
    amtFremd = await amt(b, "Jugendamt Bonn");
    standortA = (await admin.query<{ id: string }>("INSERT INTO standort (mandant_id, name, adresse) VALUES ($1, 'Haus am Park', 'Weg 1') RETURNING id", [a])).rows[0].id;
    zimmerA = (await admin.query<{ id: string }>("INSERT INTO zimmer (mandant_id, standort_id, nummer, kapazitaet) VALUES ($1, $2, 'P-3', 2) RETURNING id", [a, standortA])).rows[0].id;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    const login = async (email: string) =>
      (await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: `test-vorlage-a-${suffix}`, email, passwort })).body.accessToken as string;
    leitung = await login(`l-${suffix}@beispiel.test`);
    betreuer = await login(`b-${suffix}@beispiel.test`);

    const f = await als(leitung).post("/formulare", { name: "Aufnahmebogen" });
    formularId = f.body.id;
    expect((await als(leitung).put(`/formulare/${formularId}/entwurf`, { definition: DEFINITION })).status).toBe(200);
    expect((await als(leitung).post(`/formulare/${formularId}/veroeffentlichen`)).status).toBeLessThan(300);
  });

  afterAll(async () => {
    try {
      await admin.query("ALTER TABLE formular_version DISABLE TRIGGER formular_version_eingefroren");
      await admin.query("ALTER TABLE protokoll_wert DISABLE TRIGGER protokoll_wert_protokoll");
      for (const m of mandanten) {
        for (const t of [
          "aufgabe", "aufgabe_regel_fall", "protokoll_aenderung", "protokoll_wert", "protokoll", "klient_vorlage_formular", "klient_vorlage",
          "formular_version", "formular", "kostenuebernahme", "belegung", "klient_stammdaten", "klient", "zimmer", "standort",
          "amt_schreibweise",
        ]) {
          await admin.query(`DELETE FROM ${t} WHERE mandant_id = $1`, [m]);
        }
        await admin.query("UPDATE amt SET zusammengefuehrt_in = NULL, zusammengefuehrt_am = NULL, zusammengefuehrt_von = NULL WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM amt WHERE mandant_id = $1", [m]);
        await raeumeKontoMitRolleAuf(admin, m);
        await admin.query("DELETE FROM audit_log WHERE mandant_id = $1", [m]).catch(() => undefined);
        await admin.query("DELETE FROM benutzer WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM kassenbuchung_typ WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM mandant WHERE id = $1", [m]);
      }
    } finally {
      await admin.query("ALTER TABLE formular_version ENABLE TRIGGER formular_version_eingefroren");
      await admin.query("ALTER TABLE protokoll_wert ENABLE TRIGGER protokoll_wert_protokoll");
      await admin.end();
      await app.close();
    }
  });

  let vorlageId: string;

  it("lässt nur mit Recht anlegen, alle dürfen lesen", async () => {
    expect((await als(betreuer).post("/klient-vorlagen", vorlage())).status).toBe(403);
    const res = await als(leitung).post("/klient-vorlagen", vorlage());
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ bezeichnung: "Jugendwohngruppe", standortName: "Haus am Park", amtBezeichnung: "Jugendamt Köln", formulare: [{ id: formularId, name: "Aufnahmebogen" }] });
    vorlageId = res.body.id;
    const liste = await als(betreuer).get("/klient-vorlagen");
    expect(liste.status).toBe(200);
    expect(liste.body.map((v: { id: string }) => v.id)).toEqual([vorlageId]);
  });

  it("weist denselben Namen in anderer Schreibung und unbekannte Zusatzfelder ab", async () => {
    expect((await als(leitung).post("/klient-vorlagen", vorlage({ bezeichnung: " jugendwohngruppe " }))).status).toBe(409);
    expect((await als(leitung).post("/klient-vorlagen", vorlage({ bezeichnung: "X", zusatzfelder: ["diagnosen"] }))).status).toBe(400);
  });

  it("kann nicht auf das Amt eines fremden Trägers zeigen", async () => {
    const res = await als(leitung).post("/klient-vorlagen", vorlage({ bezeichnung: "Fremd", amtId: amtFremd }));
    expect(res.status).toBe(404);
  });

  it("schreibt Zusatzfelder und heftet die Formulare als Entwurf an", async () => {
    const res = await als(leitung).post("/klienten", {
      vorname: "Noah",
      nachname: "Becker",
      geburtsdatum: "2010-05-03",
      aktenzeichen: `V-${suffix}`,
      amtId: amtA,
      hzlRhythmus: "woechentlich",
      zusatz: { sorgeberechtigt: "Mutter", schule: "Gesamtschule Nord" },
      einzug: { zimmerId: zimmerA, datum: "2026-12-01", kostenuebernahme: true },
      vorlageId,
    });
    expect(res.status).toBe(201);
    expect(res.body.formulareNichtAngeheftet).toEqual([]);
    expect(res.body.stammdaten).toMatchObject({ sorgeberechtigt: "Mutter", schule: "Gesamtschule Nord" });
    const { rows } = await admin.query(
      `SELECT p.abgeschlossen_am FROM protokoll p JOIN formular_version v ON v.id = p.formular_version_id
       WHERE p.klient_id = $1 AND v.formular_id = $2`,
      [res.body.id, formularId]
    );
    expect(rows).toEqual([{ abgeschlossen_am: null }]);
  });

  it("zieht beim Zusammenführen von Ämtern mit", async () => {
    await admin.query("UPDATE klient_vorlage SET amt_id = $2 WHERE id = $1", [vorlageId, amtA2]);
    expect((await als(leitung).post("/aemter/zusammenfuehren", { quelleId: amtA2, zielId: amtA })).status).toBeLessThan(300);
    const v = (await als(leitung).get("/klient-vorlagen")).body.find((x: { id: string }) => x.id === vorlageId);
    expect(v.amtId).toBe(amtA);
  });

  it("löscht eine Vorlage, ohne die Akte zu berühren", async () => {
    expect((await als(leitung).delete(`/klient-vorlagen/${vorlageId}`)).status).toBe(200);
    expect((await als(leitung).get("/klient-vorlagen")).body).toEqual([]);
    const { rows } = await admin.query("SELECT 1 FROM klient WHERE aktenzeichen = $1", [`V-${suffix}`]);
    expect(rows).toHaveLength(1);
  });
});
