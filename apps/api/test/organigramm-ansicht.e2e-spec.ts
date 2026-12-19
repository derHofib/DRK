/**
 * Organigramm anpassen (Migration 0115): Kachel-Angaben je Person,
 * Anordnung im Raster je Traeger.
 *
 * Sicherheitsrelevant:
 *  1. Die Anordnung gilt fuer alle -- aendern darf sie nur, wer
 *     organigramm.bearbeiten hat (Decorator UND Service).
 *  2. Die Kachel-Auswahl ist persoenlich: eine andere Person sieht sie nicht
 *     (RLS auf benutzer_id), ein anderer Traeger die Anordnung nicht.
 *  3. Was gespeichert wird, ist nur Kennung und Zahl: unbekannte Felder,
 *     fremde Schluessel und uebereinanderliegende Kacheln lehnt der Server ab.
 */
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as bcrypt from "bcryptjs";
import { Client } from "pg";
import request from "supertest";
import { ORGANIGRAMM_STANDARD_FELDER } from "@zimmerakte/shared";
import { AppModule } from "../src/app.module";
import { kontoMitAlterRolle, raeumeKontoMitRolleAuf } from "./support/konto-mit-rolle";

describe("Organigramm: Kachel-Angaben und Anordnung", () => {
  let app: INestApplication;
  let admin: Client;
  let mandantId: string;
  let fremdMandantId: string;
  let tokenLeitung: string;
  let tokenMa: string;
  let tokenEl: string;
  let tokenFremd: string;

  const passwort = "correct horse battery staple";
  const p1 = `p:${randomUUID()}`;
  const p2 = `p:${randomUUID()}`;
  const p3 = `${p1}:besetzung:${randomUUID()}`;

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    const suffix = randomUUID().slice(0, 8);
    const slug = `test-org-ansicht-${suffix}`;
    const fremdSlug = `test-org-ansicht-fremd-${suffix}`;
    const hash = await bcrypt.hash(passwort, 4);
    mandantId = (await admin.query("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [`Ansicht ${suffix}`, slug])).rows[0].id;
    fremdMandantId = (await admin.query("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [`Fremd ${suffix}`, fremdSlug])).rows[0].id;

    await kontoMitAlterRolle(admin, { mandantId, rolle: "bereichsleitung", email: `bl-${suffix}@beispiel.test`, name: "BL", passwortHash: hash });
    await kontoMitAlterRolle(admin, { mandantId, rolle: "betreuer", email: `ma-${suffix}@beispiel.test`, name: "MA", passwortHash: hash });
    await kontoMitAlterRolle(admin, { mandantId, rolle: "einrichtungsleitung", email: `el-${suffix}@beispiel.test`, name: "EL", passwortHash: hash });
    await kontoMitAlterRolle(admin, { mandantId: fremdMandantId, rolle: "bereichsleitung", email: `f-${suffix}@beispiel.test`, name: "F", passwortHash: hash });
    // Mitarbeitende und Einrichtungsleitung sehen das Organigramm, aendern es aber nicht.
    await admin.query(
      `INSERT INTO account_typ_recht (mandant_id, account_typ_id, modul, aktion, scope, erlaubt)
       SELECT $1, id, 'organigramm', 'ansehen', 'tenant', true FROM account_typ
        WHERE mandant_id = $1 AND name IN ('Mitarbeiter (Testkonto)', 'Einrichtungsleitung (Testkonto)')`,
      [mandantId],
    );

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    const login = async (s: string, email: string) =>
      (await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: s, email, passwort })).body.accessToken as string;
    tokenLeitung = await login(slug, `bl-${suffix}@beispiel.test`);
    tokenMa = await login(slug, `ma-${suffix}@beispiel.test`);
    tokenEl = await login(slug, `el-${suffix}@beispiel.test`);
    tokenFremd = await login(fremdSlug, `f-${suffix}@beispiel.test`);
  });

  afterAll(async () => {
    for (const m of [mandantId, fremdMandantId]) {
      await admin.query("DELETE FROM organigramm_kachel_felder WHERE mandant_id = $1", [m]);
      await admin.query("DELETE FROM organigramm_anordnung WHERE mandant_id = $1", [m]);
      await admin.query("DELETE FROM audit_log WHERE mandant_id = $1", [m]);
      await raeumeKontoMitRolleAuf(admin, m);
      await admin.query("DELETE FROM benutzer WHERE mandant_id = $1", [m]);
      await admin.query("DELETE FROM kassenbuchung_typ WHERE mandant_id = $1", [m]);
      await admin.query("DELETE FROM mandant WHERE id = $1", [m]);
    }
    await admin.end();
    await app?.close();
  });

  const http = () => request(app.getHttpServer());
  const lesen = (token: string) => http().get("/organigramm/ansicht").set("Authorization", `Bearer ${token}`);
  const felder = (token: string, f: unknown) => http().put("/organigramm/ansicht/felder").set("Authorization", `Bearer ${token}`).send({ felder: f });
  const anordnen = (token: string, plaetze: unknown) =>
    http().put("/organigramm/ansicht/anordnung").set("Authorization", `Bearer ${token}`).send({ plaetze });

  it("ohne eigene Auswahl gilt die Vorgabe, ohne Anordnung das automatische Layout", async () => {
    const res = await lesen(tokenMa);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ felder: ORGANIGRAMM_STANDARD_FELDER, anordnung: null, darfBearbeiten: false });
    expect((await lesen(tokenLeitung)).body.darfBearbeiten).toBe(true);
  });

  it("die Kachel-Auswahl ist persönlich", async () => {
    const res = await felder(tokenMa, ["name", "bild", "email"]);
    expect(res.status).toBe(200);
    expect(res.body.felder).toEqual(["name", "bild", "email"]);
    expect((await lesen(tokenMa)).body.felder).toEqual(["name", "bild", "email"]);
    // Gegenprobe: dieselbe Zeile ist fuer eine andere Person desselben Traegers unsichtbar.
    expect((await lesen(tokenEl)).body.felder).toEqual(ORGANIGRAMM_STANDARD_FELDER);
    // Auch eine leere Auswahl ist eine Auswahl (nur der Titel).
    expect((await felder(tokenEl, [])).body.felder).toEqual([]);
    expect((await lesen(tokenMa)).body.felder).toEqual(["name", "bild", "email"]);
  });

  it("die Kachel-Auswahl kann die RLS nicht umgehen", async () => {
    // Direkt als App-Rolle mit dem Kontext einer anderen Person: die Zeile von MA ist nicht da.
    const app_ = new Client({ connectionString: process.env.APP_DATABASE_URL });
    await app_.connect();
    try {
      const el = (await admin.query("SELECT id FROM benutzer WHERE mandant_id = $1 AND name = 'EL'", [mandantId])).rows[0].id;
      await app_.query("BEGIN");
      await app_.query("SELECT set_config('app.mandant_id', $1, true), set_config('app.benutzer_id', $2, true)", [mandantId, el]);
      const { rows } = await app_.query("SELECT benutzer_id FROM organigramm_kachel_felder");
      expect(rows).toHaveLength(1);
      expect(rows[0].benutzer_id).toBe(el);
      await app_.query("ROLLBACK");
    } finally {
      await app_.end();
    }
  });

  it("lehnt unbekannte und doppelte Angaben ab", async () => {
    expect((await felder(tokenMa, ["name", "gehalt"])).status).toBe(400);
    expect((await felder(tokenMa, ["name", "name"])).status).toBe(400);
    expect((await felder(tokenMa, "name")).status).toBe(400);
  });

  it("die Anordnung ändert nur, wer das Organigramm bearbeiten darf", async () => {
    const plaetze = { [p1]: { spalte: 0, zeile: 0 }, [p2]: { spalte: 2, zeile: 0 }, [p3]: { spalte: 1, zeile: 1 } };
    expect((await anordnen(tokenMa, plaetze)).status).toBe(403);
    expect((await http().delete("/organigramm/ansicht/anordnung").set("Authorization", `Bearer ${tokenMa}`)).status).toBe(403);
    expect((await lesen(tokenMa)).body.anordnung).toBeNull();

    const res = await anordnen(tokenLeitung, plaetze);
    expect(res.status).toBe(200);
    expect(res.body.anordnung).toEqual(plaetze);
    // Gilt fuer alle im Traeger ...
    expect((await lesen(tokenMa)).body.anordnung).toEqual(plaetze);
    // ... und fuer niemanden sonst.
    expect((await lesen(tokenFremd)).body.anordnung).toBeNull();

    const audit = await admin.query("SELECT aktion FROM audit_log WHERE mandant_id = $1 AND modul = 'organigramm'", [mandantId]);
    expect(audit.rows.map((r) => r.aktion)).toContain("anordnung.speichern");
  });

  it("lehnt übereinanderliegende Kacheln und fremde Schlüssel ab", async () => {
    expect((await anordnen(tokenLeitung, { [p1]: { spalte: 0, zeile: 3 }, [p2]: { spalte: 1, zeile: 3 } })).status).toBe(400);
    // Zwei halbe Spalten Abstand ist genau eine Kachelbreite: erlaubt.
    expect((await anordnen(tokenLeitung, { [p1]: { spalte: 0, zeile: 3 }, [p2]: { spalte: 2, zeile: 3 } })).status).toBe(200);
    expect((await anordnen(tokenLeitung, { "u:etwas": { spalte: 0, zeile: 0 } })).status).toBe(400);
    expect((await anordnen(tokenLeitung, { [p1]: { spalte: -1, zeile: 0 } })).status).toBe(400);
    expect((await anordnen(tokenLeitung, { [p1]: { spalte: 0.5, zeile: 0 } })).status).toBe(400);
  });

  it("„Automatisch anordnen“ löscht die Anordnung", async () => {
    const res = await http().delete("/organigramm/ansicht/anordnung").set("Authorization", `Bearer ${tokenLeitung}`);
    expect(res.status).toBe(200);
    expect(res.body.anordnung).toBeNull();
    expect((await lesen(tokenMa)).body.anordnung).toBeNull();
  });
});
