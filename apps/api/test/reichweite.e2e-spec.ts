/**
 * Reichweite je Account-Typ (Migration 0113). Zwei Klient:innen im selben
 * Haus, eine mit Bezugsbetreuung durch die geprueften Konten, eine ohne:
 *  - extern (immer "eigene") und intern mit "eigene": sehen nur die eigene,
 *    in der Liste wie in der Akte, und keine Zimmerliste.
 *  - intern mit "standort" (Mitarbeiter-Umfang): beide, wie bisher.
 *  - "eigene" plus ein zweiter Rang mit "standort": beide -- Raenge addieren.
 * Dazu die Datenbank-Regeln: extern laesst sich nicht auf "standort" stellen,
 * weder per SQL noch per API.
 *
 * Gegenprobe beim Schreiben: benutzer_nur_eigene() auf "immer false" gesetzt
 * -> 7 der 10 Tests rot (alle Sicht-Tests fuer extern und "eigene"); die
 * Bezugsbetreuungs-Bedingung in klientStandortBedingung() abgeschaltet -> 5
 * rot (eigene Klient:in fehlt in Liste und Akte).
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

describe("Reichweite je Account-Typ", () => {
  let app: INestApplication;
  let admin: Client;
  let mandantId: string;
  let traegerId: string;
  let eigeneKlientId: string;
  let fremdeKlientId: string;
  const token: Record<string, string> = {};
  let typExtern: string;
  let typEigene: string;
  let tokenGf: string;

  const passwort = "correct horse battery staple";
  const suffix = randomUUID().slice(0, 8);
  // Genug, um Akte und Liste zu oeffnen -- mehr braucht die Sicht-Frage nicht.
  const AKTE = [
    ["klienten", "ansehen"],
    ["klienten", "lesen-akte"],
    ["zimmer", "ansehen"],
  ];

  async function typ(name: string, kategorie: "intern" | "extern", reichweite: "standort" | "eigene"): Promise<string> {
    const { rows } = await admin.query<{ id: string }>(
      "INSERT INTO account_typ (mandant_id, name, kategorie, reichweite) VALUES ($1, $2, $3, $4) RETURNING id",
      [mandantId, name, kategorie, reichweite]
    );
    for (const [modul, aktion] of AKTE) {
      await admin.query(
        "INSERT INTO account_typ_recht (mandant_id, account_typ_id, modul, aktion, scope, erlaubt) VALUES ($1, $2, $3, $4, $5, true)",
        [mandantId, rows[0].id, modul, aktion, kategorie === "extern" ? "assigned" : "tenant"]
      );
    }
    return rows[0].id;
  }

  async function konto(kurz: string, typId: string | null): Promise<string> {
    const { rows } = await admin.query<{ id: string }>(
      "INSERT INTO benutzer (mandant_id, email, name, passwort_hash) VALUES ($1, $2, $3, $4) RETURNING id",
      [mandantId, `${kurz}-${suffix}@reichweite.test`, `Konto ${kurz}`, await bcrypt.hash(passwort, 4)]
    );
    if (typId) {
      const { rows: p } = await admin.query<{ id: string }>(
        "INSERT INTO org_position (mandant_id, org_unit_id, account_typ_id, titel) VALUES ($1, $2, $3, $4) RETURNING id",
        [mandantId, traegerId, typId, `Rang ${kurz}`]
      );
      await admin.query("INSERT INTO org_position_besetzung (mandant_id, position_id, benutzer_id) VALUES ($1, $2, $3)", [
        mandantId,
        p[0].id,
        rows[0].id,
      ]);
    }
    return rows[0].id;
  }

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    const slug = `test-reichweite-${suffix}`;
    mandantId = (await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [`Reichweite ${suffix}`, slug]))
      .rows[0].id;
    traegerId = (await admin.query<{ id: string }>("SELECT id FROM org_unit WHERE mandant_id = $1 AND typ = 'traeger'", [mandantId])).rows[0].id;

    await kontoMitAlterRolle(admin, { mandantId, rolle: "bereichsleitung", email: `gf-${suffix}@reichweite.test`, name: "GF", passwortHash: await bcrypt.hash(passwort, 4) });

    // Bewusst "standort" angefragt: der Trigger aus 0113 muss es auf "eigene" setzen.
    typExtern = await typ("Externe Fachkraft", "extern", "standort");
    typEigene = await typ("Familienhilfe", "intern", "eigene");

    const ids: Record<string, string> = {
      extern: await konto("extern", typExtern),
      eigene: await konto("eigene", typEigene),
      standort: await konto("standort", null),
      beides: await konto("beides", typEigene),
    };
    await rolleZuweisen(admin, { mandantId, rolle: "betreuer", benutzerId: ids.standort });
    await rolleZuweisen(admin, { mandantId, rolle: "betreuer", benutzerId: ids.beides });

    const standortId = (await admin.query<{ id: string }>("INSERT INTO standort (mandant_id, name, adresse) VALUES ($1, 'Haus', 'a') RETURNING id", [mandantId]))
      .rows[0].id;
    async function klient(kurz: string, bezug: string | null): Promise<string> {
      const id = (
        await admin.query<{ id: string }>(
          `INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt, hzl_rhythmus)
           VALUES ($1, 'Test', $2, '1990-01-01', $3, 'Jugendamt Reichweite', 'monatlich') RETURNING id`,
          [mandantId, kurz, `AZ-${kurz}-${suffix}`]
        )
      ).rows[0].id;
      const z = (await admin.query<{ id: string }>("INSERT INTO zimmer (mandant_id, standort_id, nummer) VALUES ($1, $2, $3) RETURNING id", [mandantId, standortId, kurz]))
        .rows[0].id;
      await admin.query("INSERT INTO belegung (mandant_id, zimmer_id, klient_id, einzug) VALUES ($1, $2, $3, '2024-01-01')", [mandantId, z, id]);
      if (bezug) {
        await admin.query("INSERT INTO klient_stammdaten (mandant_id, klient_id, bezugsbetreuer_id) VALUES ($1, $2, $3)", [mandantId, id, bezug]);
      }
      return id;
    }
    // Bezugsbetreuung ist eine Person je Klient:in -- deshalb hat jede
    // gepruefte Person ihre eigene, dazu eine ohne Bezugsbetreuung.
    eigeneKlientId = await klient("Eigen", ids.extern);
    fremdeKlientId = await klient("Fremd", null);
    eigeneFuer.eigene = await klient("EigenZwei", ids.eigene);
    eigeneFuer.beides = await klient("EigenDrei", ids.beides);
    eigeneFuer.extern = eigeneKlientId;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    const login = async (kurz: string) =>
      (await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: slug, email: `${kurz}-${suffix}@reichweite.test`, passwort })).body
        .accessToken as string;
    for (const k of Object.keys(ids)) token[k] = await login(k);
    tokenGf = await login("gf");
  });

  const eigeneFuer: Record<string, string> = {};

  afterAll(async () => {
    try {
      const m = [mandantId];
      await admin.query("DELETE FROM klient_stammdaten WHERE mandant_id = ANY($1)", [m]);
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

  const get = (t: string, pfad: string) => request(app.getHttpServer()).get(pfad).set("Authorization", `Bearer ${t}`);
  const listenIds = async (t: string) => ((await get(t, "/klienten")).body as { id: string }[]).map((k) => k.id).sort();

  it("der Trigger macht einen externen Typ immer zu „nur eigene“", async () => {
    const { rows } = await admin.query("SELECT reichweite FROM account_typ WHERE id = $1", [typExtern]);
    expect(rows[0].reichweite).toBe("eigene");
    await expect(admin.query("UPDATE account_typ SET reichweite = 'standort' WHERE id = $1", [typExtern])).rejects.toThrow(
      /account_typ_extern_nur_eigene/
    );
  });

  it.each(["extern", "eigene"])("%s: Liste zeigt nur die eigene Klient:in", async (k) => {
    expect(await listenIds(token[k])).toEqual([eigeneFuer[k]]);
  });

  it.each(["extern", "eigene"])("%s: die eigene Akte geht auf, eine fremde nicht", async (k) => {
    expect((await get(token[k], `/klienten/${eigeneFuer[k]}`)).status).toBe(200);
    expect((await get(token[k], `/klienten/${fremdeKlientId}`)).status).toBe(404);
  });

  it.each(["extern", "eigene"])("%s: keine Zimmerliste", async (k) => {
    const res = await get(token[k], "/zimmer");
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it("„wie die Standort-Sicht“ sieht alle wie bisher", async () => {
    const ids = await listenIds(token.standort);
    expect(ids).toEqual(expect.arrayContaining([eigeneKlientId, fremdeKlientId, eigeneFuer.eigene, eigeneFuer.beides]));
  });

  it("ein zweiter Rang mit Standort-Sicht erweitert „nur eigene“", async () => {
    const ids = await listenIds(token.beides);
    expect(ids).toEqual(expect.arrayContaining([fremdeKlientId, eigeneFuer.beides]));
  });

  it("API: extern laesst sich nicht oeffnen, intern schon -- und es wirkt sofort", async () => {
    const ext = await request(app.getHttpServer())
      .patch(`/organigramm/account-typen/${typExtern}`)
      .set("Authorization", `Bearer ${tokenGf}`)
      .send({ reichweite: "standort" });
    expect(ext.status).toBe(400);

    const intern = await request(app.getHttpServer())
      .patch(`/organigramm/account-typen/${typEigene}`)
      .set("Authorization", `Bearer ${tokenGf}`)
      .send({ reichweite: "standort" });
    expect(intern.status).toBe(200);
    expect(intern.body.reichweite).toBe("standort");
    expect(await listenIds(token.eigene)).toEqual(expect.arrayContaining([fremdeKlientId, eigeneFuer.eigene]));

    await request(app.getHttpServer())
      .patch(`/organigramm/account-typen/${typEigene}`)
      .set("Authorization", `Bearer ${tokenGf}`)
      .send({ reichweite: "eigene" });
    expect(await listenIds(token.eigene)).toEqual([eigeneFuer.eigene]);
  });
});
