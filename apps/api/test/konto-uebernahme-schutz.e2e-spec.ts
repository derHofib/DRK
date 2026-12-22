/**
 * Schutz vor Konto-Uebernahme (Sicherheitspruefung 22.12.2026): Wer einen
 * Link zum Zuruecksetzen, eine Einladung oder eine neue E-Mail fuer ein Konto
 * ausstellt, kann sich danach selbst als diese Person anmelden. Vorher reichte
 * dafuer "Mitarbeitende anlegen" -- nachgestellt: Eine Einrichtungsleitung
 * setzte das Passwort der Geschaeftsfuehrung neu, meldete sich als sie an,
 * und das Protokoll blieb leer. Siehe benutzer.service.ts::verlangeZugangVerwaltbar.
 */
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as bcrypt from "bcryptjs";
import { Client } from "pg";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { AlteRolle, kontoMitAlterRolle, raeumeKontoMitRolleAuf } from "./support/konto-mit-rolle";

describe("Konto-Uebernahme: Reset, Einladung und E-Mail nur fuer verwaltbare Konten", () => {
  let app: INestApplication;
  let admin: Client;
  let mandantId: string;
  const suffix = randomUUID().slice(0, 8);
  const slug = `test-uebernahme-${suffix}`;
  const passwort = "correct horse battery staple";
  const mail = (k: string) => `${k}-${suffix}@beispiel.test`;
  const ids: Record<string, string> = {};
  const tokens: Record<string, string> = {};

  async function konto(k: string, rolle: AlteRolle, passwortHash: string | null = null): Promise<string> {
    ids[k] = await kontoMitAlterRolle(admin, {
      mandantId,
      rolle,
      email: mail(k),
      name: k,
      passwortHash: passwortHash ?? (await bcrypt.hash(passwort, 4)),
    });
    return ids[k];
  }

  async function login(k: string, pw = passwort): Promise<string | undefined> {
    const res = await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: slug, email: mail(k), passwort: pw });
    return res.body.accessToken;
  }

  const als = (k: string) => ({
    post: (pfad: string) => request(app.getHttpServer()).post(pfad).set("Authorization", `Bearer ${tokens[k]}`),
    patch: (pfad: string, body: object) => request(app.getHttpServer()).patch(pfad).set("Authorization", `Bearer ${tokens[k]}`).send(body),
    del: (pfad: string) => request(app.getHttpServer()).delete(pfad).set("Authorization", `Bearer ${tokens[k]}`),
  });

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    mandantId = (await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $1) RETURNING id", [slug])).rows[0].id;

    await konto("gf", "bereichsleitung");
    await konto("leitung", "einrichtungsleitung");
    await konto("leitung-a", "einrichtungsleitung");
    await konto("mitarbeiter", "betreuer");
    await konto("mitarbeiter-a", "betreuer");
    await konto("mitarbeiter-b", "betreuer");
    // Eingeladen, noch ohne Passwort, mit Vollzugriff: E-Mail aendern und
    // Einladung erneuern waeren derselbe Weg zur Uebernahme.
    await konto("gf-eingeladen", "bereichsleitung");
    await admin.query("UPDATE benutzer SET passwort_hash = NULL WHERE id = $1", [ids["gf-eingeladen"]]);

    // Verwalter: "Rechte verwalten" und "Mitarbeitende anlegen", aber kein Vollzugriff -- uebernimmt
    // man dieses Konto, gibt man sich jedes Recht.
    const { rows: ben } = await admin.query<{ id: string }>(
      "INSERT INTO benutzer (mandant_id, email, name, passwort_hash) VALUES ($1, $2, 'Verwalter', $3) RETURNING id",
      [mandantId, mail("verwalter"), await bcrypt.hash(passwort, 4)]
    );
    ids.verwalter = ben[0].id;
    const { rows: typ } = await admin.query<{ id: string }>(
      "INSERT INTO account_typ (mandant_id, name, ist_system, ist_vollzugriff) VALUES ($1, 'Typ Verwalter', false, false) RETURNING id",
      [mandantId]
    );
    await admin.query(
      "INSERT INTO account_typ_recht (mandant_id, account_typ_id, modul, aktion, scope, erlaubt) VALUES ($1, $2, 'organigramm', 'manage-permissions', 'traeger', true), ($1, $2, 'mitarbeitende', 'anlegen', 'traeger', true)",
      [mandantId, typ[0].id]
    );
    const { rows: wurzel } = await admin.query<{ id: string }>("SELECT id FROM org_unit WHERE mandant_id = $1 AND typ = 'traeger'", [mandantId]);
    const { rows: pos } = await admin.query<{ id: string }>(
      "INSERT INTO org_position (mandant_id, org_unit_id, account_typ_id, titel) VALUES ($1, $2, $3, 'Verwalter') RETURNING id",
      [mandantId, wurzel[0].id, typ[0].id]
    );
    await admin.query("INSERT INTO org_position_besetzung (mandant_id, position_id, benutzer_id) VALUES ($1, $2, $3)", [mandantId, pos[0].id, ids.verwalter]);

    // Standorte: leitung-a und mitarbeiter-a nur an A, mitarbeiter-b nur an B.
    const standort = async (name: string) =>
      (await admin.query<{ id: string }>("INSERT INTO standort (mandant_id, name, adresse) VALUES ($1, $2, 'Str. 1') RETURNING id", [mandantId, name])).rows[0].id;
    const a = await standort("A");
    const b = await standort("B");
    await admin.query(
      "INSERT INTO benutzer_standort (mandant_id, benutzer_id, standort_id) VALUES ($1, $2, $4), ($1, $3, $4), ($1, $5, $6)",
      [mandantId, ids["leitung-a"], ids["mitarbeiter-a"], a, ids["mitarbeiter-b"], b]
    );

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    for (const k of ["gf", "leitung", "leitung-a", "mitarbeiter", "verwalter"]) tokens[k] = (await login(k))!;
  });

  afterAll(async () => {
    try {
      await raeumeKontoMitRolleAuf(admin, mandantId);
      await admin.query("DELETE FROM audit_log WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM benutzer_reset_token WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM benutzer_standort WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM org_position WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM account_typ_recht WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM account_typ WHERE mandant_id = $1 AND NOT ist_system", [mandantId]);
      await admin.query("DELETE FROM benutzer WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM standort WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM kassenbuchung_typ WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM org_unit WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM mandant WHERE id = $1", [mandantId]);
    } finally {
      await admin.end();
      await app.close();
    }
  });

  const reset = (wer: string, ziel: string) => als(wer).post(`/benutzer/${ids[ziel]}/passwort-reset`);

  it("Leitung: kein Link fuer die Geschaeftsfuehrung, das alte Passwort gilt weiter", async () => {
    const res = await reset("leitung", "gf");
    expect(res.status).toBe(403);
    expect(res.body.token).toBeUndefined();
    const { rows } = await admin.query("SELECT 1 FROM benutzer_reset_token WHERE benutzer_id = $1", [ids.gf]);
    expect(rows).toHaveLength(0);
    expect(await login("gf")).toBeDefined();
  });

  it("Leitung: kein Link fuer ein Konto mit „Rechte verwalten“ ohne Vollzugriff", async () => {
    expect((await reset("leitung", "verwalter")).status).toBe(403);
  });

  it("Leitung: Link fuer eine Mitarbeiter:in, mit Protokolleintrag ohne den Link", async () => {
    const res = await reset("leitung", "mitarbeiter");
    expect(res.status).toBe(201);
    const { rows } = await admin.query<{ benutzer_id: string; nachher: Record<string, unknown> }>(
      "SELECT benutzer_id, nachher FROM audit_log WHERE objekt_id = $1 AND aktion = 'passwort-reset-link'",
      [ids.mitarbeiter]
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].benutzer_id).toBe(ids.leitung);
    expect(JSON.stringify(rows[0].nachher)).not.toContain(res.body.token);
  });

  it("Geschaeftsfuehrung und Verwalter duerfen auch maechtige Konten zuruecksetzen", async () => {
    expect((await reset("gf", "leitung")).status).toBe(201);
    expect((await reset("verwalter", "gf")).status).toBe(201);
  });

  it("Das eigene Konto geht nicht ueber einen Link", async () => {
    expect((await reset("leitung", "leitung")).status).toBe(403);
  });

  it("Standortbeschraenkte Leitung: eigener Standort ja, fremder Standort und traegerweite Konten nein", async () => {
    expect((await reset("leitung-a", "mitarbeiter-a")).status).toBe(201);
    expect((await reset("leitung-a", "mitarbeiter-b")).status).toBe(403);
    expect((await reset("leitung-a", "mitarbeiter")).status).toBe(403);
  });

  it("Mitarbeiter ohne „Mitarbeitende anlegen“ bleiben bei 403", async () => {
    expect((await reset("mitarbeiter", "mitarbeiter-a")).status).toBe(403);
  });

  it("Eingeladenes Vollzugriff-Konto: Leitung darf weder Einladung erneuern, zurueckziehen noch E-Mail aendern", async () => {
    const pfad = `/benutzer/${ids["gf-eingeladen"]}`;
    expect((await als("leitung").post(`${pfad}/einladung`)).status).toBe(403);
    expect((await als("leitung").del(`${pfad}/einladung`)).status).toBe(403);
    expect((await als("leitung").patch(`${pfad}/email`, { email: mail("angreifer") })).status).toBe(403);
    const { rows } = await admin.query<{ email: string }>("SELECT email FROM benutzer WHERE id = $1", [ids["gf-eingeladen"]]);
    expect(rows[0].email).toBe(mail("gf-eingeladen"));
    expect((await als("gf").post(`${pfad}/einladung`)).status).toBe(201);
  });

  it("Reaktivieren mit Einladung: Leitung nicht fuer den Verwalter", async () => {
    await admin.query("UPDATE benutzer SET aktiv = false WHERE id = $1", [ids.verwalter]);
    try {
      expect((await als("leitung").post(`/benutzer/${ids.verwalter}/reaktivieren`)).status).toBe(403);
      const { rows } = await admin.query<{ aktiv: boolean }>("SELECT aktiv FROM benutzer WHERE id = $1", [ids.verwalter]);
      expect(rows[0].aktiv).toBe(false);
    } finally {
      await admin.query("UPDATE benutzer SET aktiv = true WHERE id = $1", [ids.verwalter]);
    }
  });

  it("Nach einem Reset bleibt die 2FA eingeschaltet", async () => {
    await admin.query("UPDATE benutzer SET totp_secret = 'x', totp_aktiviert = true WHERE id = $1", [ids["mitarbeiter-a"]]);
    const link = await reset("leitung", "mitarbeiter-a");
    expect(link.status).toBe(201);
    const einloesen = await request(app.getHttpServer())
      .post("/auth/passwort-reset/einloesen")
      .send({ token: link.body.token, neuesPasswort: "ein ganz neues passwort" });
    expect(einloesen.status).toBe(201);
    const { rows } = await admin.query<{ totp_aktiviert: boolean }>("SELECT totp_aktiviert FROM benutzer WHERE id = $1", [ids["mitarbeiter-a"]]);
    expect(rows[0].totp_aktiviert).toBe(true);
  });
});
