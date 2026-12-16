/**
 * Aktenzugriff im Audit-Log (HECA-8, Befund 1 aus HECA-6): Der Kopf von
 * migrations/0044_audit_log.sql verspricht "jeden Klientenakte-Zugriff" im
 * Protokoll -- geschrieben wurde bis hierher keiner.
 *
 * Kernaussagen:
 *   1. GET /klienten/:id schreibt genau einen Eintrag "lesen-akte" mit
 *      Person, Akte und ohne Inhalte der Akte.
 *   2. Kein Eintrag, wenn nichts zu sehen war: fehlendes Recht (403),
 *      unbekannte Akte (404), fremder Träger (404).
 *   3. Aktionen, die die Akte nur als Antwort zurückgeben (hier:
 *      Archivieren), zählen nicht als Öffnen.
 *   4. Der Aktenauszug als PDF schreibt "lesen-aktenauszug".
 *
 * Gegenprobe: die beiden protokollieren()-Aufrufe in klient.service.ts und
 * klient-archiv.service.ts auskommentieren -- dann müssen die Tests zu 1.
 * und 4. rot werden. Die Tests zu 2. und 3. werden rot, wenn der Eintrag
 * vor die Sichtbarkeitsprüfung bzw. in findeEinen() wandert.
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

describe("Klientenakte: Öffnen und Aktenauszug stehen im Audit-Log", () => {
  let app: INestApplication;
  let admin: Client;

  const suffix = randomUUID().slice(0, 8);
  const passwort = "correct horse battery staple";

  let mandantId: string;
  let fremdMandantId: string;
  let leitungId: string;
  let ohneRechtId: string;
  let fremdId: string;
  let tokenLeitung: string;
  let tokenOhneRecht: string;
  let tokenFremd: string;
  let klientId: string;

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    const passwortHash = await bcrypt.hash(passwort, 4);

    const slug = `test-akteaudit-${suffix}`;
    const fremdSlug = `test-akteaudit-fremd-${suffix}`;
    mandantId = (
      await admin.query("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [`Akte Audit ${suffix}`, slug])
    ).rows[0].id;
    fremdMandantId = (
      await admin.query("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [
        `Akte Audit fremd ${suffix}`,
        fremdSlug,
      ])
    ).rows[0].id;

    leitungId = await kontoMitAlterRolle(admin, {
      mandantId, rolle: "bereichsleitung", email: `leitung-${suffix}@beispiel.test`, name: "Leitung Test", passwortHash,
    });
    ohneRechtId = await kontoMitAlterRolle(admin, {
      mandantId, rolle: "betreuer", email: `betreuer-${suffix}@beispiel.test`, name: "Betreuer Test", passwortHash,
    });
    fremdId = await kontoMitAlterRolle(admin, {
      mandantId: fremdMandantId, rolle: "bereichsleitung", email: `fremd-${suffix}@beispiel.test`, name: "Fremde Leitung", passwortHash,
    });
    // Dem Account-Typ der Betreuung das Aktenrecht nehmen -- sonst haben
    // alle Testrollen lesen-akte (siehe MITARBEITER_RECHTE in konto-mit-rolle.ts).
    await admin.query(
      `DELETE FROM account_typ_recht
       WHERE mandant_id = $1 AND modul = 'klienten' AND aktion = 'lesen-akte'
         AND account_typ_id = (
           SELECT p.account_typ_id FROM org_position p
           JOIN org_position_besetzung b ON b.position_id = p.id
           WHERE b.benutzer_id = $2)`,
      [mandantId, ohneRechtId]
    );

    // Erfundene Testperson.
    klientId = (
      await admin.query(
        `INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt)
         VALUES ($1, 'Erika', 'Beispiel', '1990-01-01', $2, 'Testamt') RETURNING id`,
        [mandantId, `AZ-AUDIT-${suffix}`]
      )
    ).rows[0].id;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();

    async function login(mandantSlug: string, email: string) {
      const res = await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug, email, passwort });
      return res.body.accessToken as string;
    }
    tokenLeitung = await login(slug, `leitung-${suffix}@beispiel.test`);
    tokenOhneRecht = await login(slug, `betreuer-${suffix}@beispiel.test`);
    tokenFremd = await login(fremdSlug, `fremd-${suffix}@beispiel.test`);
  });

  afterAll(async () => {
    try {
      for (const m of [mandantId, fremdMandantId]) {
        await raeumeKontoMitRolleAuf(admin, m);
        await admin.query("DELETE FROM klient_eintrag WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM klient_stammdaten WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM klient_archiv_pdf WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM klient WHERE mandant_id = $1", [m]);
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
      get: (path: string) => request(http).get(path).set("Authorization", `Bearer ${token}`),
      patch: (path: string) => request(http).patch(path).set("Authorization", `Bearer ${token}`).send({}),
    };
  }

  /** Alle Aktenzugriffe auf die Testperson, über beide Träger hinweg. */
  async function zugriffe(aktion?: string) {
    const { rows } = await admin.query(
      `SELECT mandant_id, benutzer_id, modul, aktion, objekt_typ, objekt_id, vorher, nachher
       FROM audit_log
       WHERE objekt_typ = 'klient' AND objekt_id = $1 AND ($2::text IS NULL OR aktion = $2)
       ORDER BY erstellt_am`,
      [klientId, aktion ?? null]
    );
    return rows;
  }

  it("protokolliert das Öffnen der Akte mit Person und Akte, ohne Akteninhalt", async () => {
    const vorher = (await zugriffe("lesen-akte")).length;
    const res = await als(tokenLeitung).get(`/klienten/${klientId}`);
    expect(res.status).toBe(200);
    expect(res.body.nachname).toBe("Beispiel");

    const danach = await zugriffe("lesen-akte");
    expect(danach).toHaveLength(vorher + 1);
    expect(danach[danach.length - 1]).toEqual({
      mandant_id: mandantId,
      benutzer_id: leitungId,
      modul: "klienten",
      aktion: "lesen-akte",
      objekt_typ: "klient",
      objekt_id: klientId,
      vorher: null,
      nachher: null,
    });
  });

  it("jedes Öffnen ist ein eigener Eintrag", async () => {
    const vorher = (await zugriffe("lesen-akte")).length;
    await als(tokenLeitung).get(`/klienten/${klientId}`).expect(200);
    await als(tokenLeitung).get(`/klienten/${klientId}`).expect(200);
    expect(await zugriffe("lesen-akte")).toHaveLength(vorher + 2);
  });

  it("ohne Recht lesen-akte: 403 und kein Eintrag", async () => {
    const vorher = await zugriffe();
    const res = await als(tokenOhneRecht).get(`/klienten/${klientId}`);
    expect(res.status).toBe(403);
    expect(await zugriffe()).toEqual(vorher);
    const { rows } = await admin.query("SELECT 1 FROM audit_log WHERE benutzer_id = $1 AND aktion = 'lesen-akte'", [
      ohneRechtId,
    ]);
    expect(rows).toHaveLength(0);
  });

  it("unbekannte Akte: 404 und kein Eintrag", async () => {
    const unbekannt = randomUUID();
    const res = await als(tokenLeitung).get(`/klienten/${unbekannt}`);
    expect(res.status).toBe(404);
    const { rows } = await admin.query("SELECT 1 FROM audit_log WHERE objekt_id = $1", [unbekannt]);
    expect(rows).toHaveLength(0);
  });

  it("fremder Träger: 404 und kein Eintrag, in keinem der beiden Träger", async () => {
    const vorher = await zugriffe();
    const res = await als(tokenFremd).get(`/klienten/${klientId}`);
    expect(res.status).toBe(404);
    expect(await zugriffe()).toEqual(vorher);
    const { rows } = await admin.query("SELECT 1 FROM audit_log WHERE benutzer_id = $1 AND modul = 'klienten'", [
      fremdId,
    ]);
    expect(rows).toHaveLength(0);
  });

  it("Archivieren gibt die Akte zurück, zählt aber nicht als Öffnen; der Aktenauszug schon", async () => {
    const vorher = (await zugriffe("lesen-akte")).length;
    const archiv = await als(tokenLeitung).patch(`/klienten/${klientId}/archivieren`);
    expect(archiv.status).toBe(200);
    expect(archiv.body.archivPdfs).toHaveLength(1);
    expect(await zugriffe("lesen-akte")).toHaveLength(vorher);

    const archivId = archiv.body.archivPdfs[0].id as string;
    const download = await als(tokenLeitung).get(`/klienten/${klientId}/archiv/${archivId}/pdf`);
    expect(download.status).toBe(200);

    const auszug = await zugriffe("lesen-aktenauszug");
    expect(auszug).toHaveLength(1);
    expect(auszug[0]).toEqual({
      mandant_id: mandantId,
      benutzer_id: leitungId,
      modul: "klienten",
      aktion: "lesen-aktenauszug",
      objekt_typ: "klient",
      objekt_id: klientId,
      vorher: null,
      nachher: { archivId },
    });
  });

  it("Aktenauszug ohne Recht: 403 und kein Eintrag", async () => {
    const { rows: pdfs } = await admin.query("SELECT id FROM klient_archiv_pdf WHERE klient_id = $1", [klientId]);
    const vorher = await zugriffe();
    const res = await als(tokenOhneRecht).get(`/klienten/${klientId}/archiv/${pdfs[0].id}/pdf`);
    expect(res.status).toBe(403);
    expect(await zugriffe()).toEqual(vorher);
  });
});
