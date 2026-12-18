/**
 * Modus „Anzeigen als“ (Migration 0114, src/auth/anzeigen-als.ts): wer
 * Rechte vergeben darf, sieht hecaso mit den Rechten und der Reichweite
 * eines Account-Typs -- und kann dabei nichts speichern.
 *
 * Aufbau: ein Haus mit zwei Klient:innen ohne Bezugsbetreuung.
 *  - "verwalter": eigener Typ mit Rechte-Recht und Standort-Sicht, ohne Vollzugriff.
 *  - "gf": Vollzugriff (Bereichsleitung-Testkonto).
 *  - "betreuer": ohne Rechte-Recht.
 *  - Typ "Familienhilfe": nur eigene Klient:innen.
 *
 * Gegenproben beim Schreiben (je einzeln, danach zurueckgesetzt):
 *  - NUR_LESEN-Pruefung in anzeigen-als.ts entfernt -> „speichert nichts“ rot.
 *  - benutzer_anzeigen_als() liefert immer NULL -> beide Listen-Tests im
 *    Modus rot (Reichweite wirkt nicht mehr, alle Klient:innen sichtbar).
 *  - anzeigenAlsFuer() in rechte.service.ts liefert immer undefined ->
 *    „Rechte des Typs“ rot (accountTypen bleibt true).
 *  - Vollzugriff-Schutz in anzeigen-als.ts entfernt -> Vollzugriff-Test rot.
 */
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as bcrypt from "bcryptjs";
import { Client } from "pg";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { kontoMitAlterRolle, raeumeKontoMitRolleAuf, rolleZuweisen } from "./support/konto-mit-rolle";

describe("Anzeigen als Account-Typ", () => {
  let app: INestApplication;
  let admin: Client;
  let mandantId: string;
  let traegerId: string;
  let typEigene: string;
  let typVoll: string;
  const klientIds: string[] = [];
  const token: Record<string, string> = {};

  const passwort = "correct horse battery staple";
  const suffix = randomUUID().slice(0, 8);
  const AKTE = [
    ["klienten", "ansehen"],
    ["klienten", "lesen-akte"],
    ["zimmer", "ansehen"],
  ];

  async function typ(name: string, reichweite: "standort" | "eigene", extra: string[][] = []): Promise<string> {
    const { rows } = await admin.query<{ id: string }>(
      "INSERT INTO account_typ (mandant_id, name, kategorie, reichweite) VALUES ($1, $2, 'intern', $3) RETURNING id",
      [mandantId, name, reichweite]
    );
    for (const [modul, aktion] of [...AKTE, ...extra]) {
      await admin.query(
        "INSERT INTO account_typ_recht (mandant_id, account_typ_id, modul, aktion, scope, erlaubt) VALUES ($1, $2, $3, $4, 'tenant', true)",
        [mandantId, rows[0].id, modul, aktion]
      );
    }
    return rows[0].id;
  }

  async function konto(kurz: string, typId: string | null): Promise<string> {
    const { rows } = await admin.query<{ id: string }>(
      "INSERT INTO benutzer (mandant_id, email, name, passwort_hash) VALUES ($1, $2, $3, $4) RETURNING id",
      [mandantId, `${kurz}-${suffix}@anzeigen-als.test`, `Konto ${kurz}`, await bcrypt.hash(passwort, 4)]
    );
    if (typId) {
      const { rows: p } = await admin.query<{ id: string }>(
        "INSERT INTO org_position (mandant_id, org_unit_id, account_typ_id, titel) VALUES ($1, $2, $3, $4) RETURNING id",
        [mandantId, traegerId, typId, `Rang ${kurz}`]
      );
      await admin.query("INSERT INTO org_position_besetzung (mandant_id, position_id, benutzer_id) VALUES ($1, $2, $3)", [mandantId, p[0].id, rows[0].id]);
    }
    return rows[0].id;
  }

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    const slug = `test-anzeigen-als-${suffix}`;
    mandantId = (await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [`Anzeigen als ${suffix}`, slug])).rows[0].id;
    traegerId = (await admin.query<{ id: string }>("SELECT id FROM org_unit WHERE mandant_id = $1 AND typ = 'traeger'", [mandantId])).rows[0].id;

    await kontoMitAlterRolle(admin, { mandantId, rolle: "bereichsleitung", email: `gf-${suffix}@anzeigen-als.test`, name: "GF", passwortHash: await bcrypt.hash(passwort, 4) });
    typVoll = (await admin.query<{ id: string }>("SELECT id FROM account_typ WHERE mandant_id = $1 AND ist_vollzugriff LIMIT 1", [mandantId])).rows[0].id;

    typEigene = await typ("Familienhilfe", "eigene");
    const typVerwalter = await typ("Rechteverwaltung", "standort", [["organigramm", "manage-permissions"]]);
    await konto("verwalter", typVerwalter);
    const betreuerId = await konto("betreuer", null);
    await rolleZuweisen(admin, { mandantId, rolle: "betreuer", benutzerId: betreuerId });

    const standortId = (await admin.query<{ id: string }>("INSERT INTO standort (mandant_id, name, adresse) VALUES ($1, 'Haus', 'a') RETURNING id", [mandantId])).rows[0].id;
    for (const kurz of ["Eins", "Zwei"]) {
      const id = (
        await admin.query<{ id: string }>(
          `INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt, hzl_rhythmus)
           VALUES ($1, 'Test', $2, '1990-01-01', $3, 'Jugendamt Anzeigen', 'monatlich') RETURNING id`,
          [mandantId, kurz, `AZ-${kurz}-${suffix}`]
        )
      ).rows[0].id;
      const z = (await admin.query<{ id: string }>("INSERT INTO zimmer (mandant_id, standort_id, nummer) VALUES ($1, $2, $3) RETURNING id", [mandantId, standortId, kurz])).rows[0].id;
      await admin.query("INSERT INTO belegung (mandant_id, zimmer_id, klient_id, einzug) VALUES ($1, $2, $3, '2024-01-01')", [mandantId, z, id]);
      klientIds.push(id);
    }
    klientIds.sort();

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    for (const kurz of ["gf", "verwalter", "betreuer"]) {
      token[kurz] = (
        await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: slug, email: `${kurz}-${suffix}@anzeigen-als.test`, passwort })
      ).body.accessToken as string;
    }
  });

  afterAll(async () => {
    try {
      const m = [mandantId];
      await admin.query("DELETE FROM belegung WHERE mandant_id = ANY($1)", [m]);
      await admin.query("DELETE FROM zimmer WHERE mandant_id = ANY($1)", [m]);
      await admin.query("DELETE FROM klient WHERE mandant_id = ANY($1)", [m]);
      await admin.query("DELETE FROM amt_schreibweise WHERE mandant_id = ANY($1)", [m]);
      await admin.query("DELETE FROM amt WHERE mandant_id = ANY($1)", [m]);
      await admin.query("DELETE FROM standort WHERE mandant_id = ANY($1)", [m]);
      await raeumeKontoMitRolleAuf(admin, mandantId);
      await admin.query("DELETE FROM benutzer WHERE mandant_id = ANY($1)", [m]);
      await admin.query("DELETE FROM kassenbuchung_typ WHERE mandant_id = ANY($1)", [m]);
      await admin.query("DELETE FROM org_unit WHERE mandant_id = ANY($1)", [m]);
      await admin.query("DELETE FROM mandant WHERE id = ANY($1)", [m]);
    } finally {
      await admin.end();
      await app.close();
    }
  });

  const get = (t: string, pfad: string, als?: string) => {
    const r = request(app.getHttpServer()).get(pfad).set("Authorization", `Bearer ${t}`);
    return als ? r.set("X-Anzeigen-Als", als) : r;
  };
  const listenIds = async (t: string, als?: string) => ((await get(t, "/klienten", als)).body as { id: string }[]).map((k) => k.id).sort();

  it("ohne Modus: eigene Rechte und alle Klient:innen", async () => {
    expect((await get(token.verwalter, "/mandant/me/einstellungen-rechte")).body.accountTypen).toBe(true);
    expect(await listenIds(token.verwalter)).toEqual(klientIds);
  });

  it("im Modus gelten die Rechte des Typs", async () => {
    const res = await get(token.verwalter, "/mandant/me/einstellungen-rechte", typEigene);
    expect(res.status).toBe(200);
    expect(res.body.accountTypen).toBe(false);
  });

  it("im Modus gilt die Reichweite des Typs: „nur eigene“ zeigt keine fremden Klient:innen", async () => {
    expect(await listenIds(token.verwalter, typEigene)).toEqual([]);
    expect((await get(token.verwalter, `/klienten/${klientIds[0]}`, typEigene)).status).toBe(404);
  });

  it("auch Vollzugriff wird im Modus durch den Typ ersetzt", async () => {
    expect(await listenIds(token.gf)).toEqual(klientIds);
    expect(await listenIds(token.gf, typEigene)).toEqual([]);
  });

  it("im Modus wird nichts gespeichert", async () => {
    const res = await request(app.getHttpServer())
      .patch(`/organigramm/account-typen/${typEigene}`)
      .set("Authorization", `Bearer ${token.verwalter}`)
      .set("X-Anzeigen-Als", typEigene)
      .send({ name: "Umbenannt" });
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/nichts gespeichert/);
    const { rows } = await admin.query("SELECT name FROM account_typ WHERE id = $1", [typEigene]);
    expect(rows[0].name).toBe("Familienhilfe");
  });

  it("ohne Recht „Rechte vergeben“ kein Modus", async () => {
    expect((await get(token.betreuer, "/klienten", typEigene)).status).toBe(403);
  });

  it("einen Vollzugriff-Typ nur mit eigenem Vollzugriff", async () => {
    expect((await get(token.verwalter, "/klienten", typVoll)).status).toBe(403);
    expect((await get(token.gf, "/klienten", typVoll)).status).toBe(200);
  });

  it("unbekannter oder kaputter Typ wird abgewiesen", async () => {
    expect((await get(token.verwalter, "/klienten", randomUUID())).status).toBe(403);
    expect((await get(token.verwalter, "/klienten", "kein-typ")).status).toBe(400);
  });
});
