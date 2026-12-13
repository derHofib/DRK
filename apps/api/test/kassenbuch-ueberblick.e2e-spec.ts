/**
 * GET /kassenbuchungen/ueberblick und GET /kassenbuchungen/:id/verlauf
 * (Kassenbuch-Umbau 03.12.2026: Ansicht „Nach Person“, Hauskasse, „Wartet
 * auf Sie“ und Buchungsdetail).
 *
 * Was halten muss:
 *  - Staende ohne stornierte Buchungen, Klient:innen ohne Buchung mit 0,
 *    archivierte gar nicht.
 *  - Dieselbe Standort-Sichtbarkeit wie Liste und Salden: wer nur S1 sieht,
 *    erfaehrt auch ueber einen Stand nichts aus S2.
 *  - darfStornoEntscheiden folgt der Vier-Augen-Regel (Migration 0045).
 *
 * Gegenproben (je einmal gemacht, Ergebnis in der Commit-Nachricht):
 *  - in ueberblick() die klientStandortBedingung fuer Konten weglassen ->
 *    "zugeordnete Person" wird rot (ZweiKlient taucht auf);
 *  - in darfStornoEntscheidenFuer() den Vergleich mit gebucht_von weglassen
 *    -> "Vier-Augen" wird rot.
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

describe("Kassenbuch: Ueberblick und Verlauf", () => {
  let app: INestApplication;
  let admin: Client;
  let mandantId: string;
  let leitungId: string;
  let s1: string;
  let s2: string;
  let tokenLeitung: string;
  let tokenS1: string;
  let tokenLeitung2: string;
  let k1: string;
  let kLeer: string;
  const passwort = "correct horse battery staple";
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    const suffix = randomUUID().slice(0, 8);
    const mandantSlug = `test-kb-ueberblick-${suffix}`;
    const passwortHash = await bcrypt.hash(passwort, 4);
    mandantId = (
      await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [
        `Testmandant KB-Ueberblick ${suffix}`,
        mandantSlug,
      ])
    ).rows[0].id;
    leitungId = await kontoMitAlterRolle(admin, {
      mandantId,
      rolle: "bereichsleitung",
      email: `leitung-${suffix}@beispiel.test`,
      name: "Leitung",
      passwortHash,
    });
    await kontoMitAlterRolle(admin, {
      mandantId,
      rolle: "bereichsleitung",
      email: `leitung2-${suffix}@beispiel.test`,
      name: "Leitung Zwei",
      passwortHash,
    });
    const s1Mitarbeiter = await kontoMitAlterRolle(admin, {
      mandantId,
      rolle: "betreuer",
      email: `ma-s1-${suffix}@beispiel.test`,
      name: "Mitarbeiter S1",
      passwortHash,
    });

    const standort = async (name: string) =>
      (
        await admin.query<{ id: string }>(
          "INSERT INTO standort (mandant_id, name, adresse) VALUES ($1, $2, 'Str. 1') RETURNING id",
          [mandantId, name]
        )
      ).rows[0].id;
    s1 = await standort("Standort Eins");
    s2 = await standort("Standort Zwei");
    await admin.query("INSERT INTO benutzer_standort (mandant_id, benutzer_id, standort_id) VALUES ($1, $2, $3)", [
      mandantId,
      s1Mitarbeiter,
      s1,
    ]);

    const klientAnStandort = async (nachname: string, standortId: string, az: string) => {
      const klient = (
        await admin.query<{ id: string }>(
          `INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt)
           VALUES ($1, 'Test', $2, '1990-01-01', $3, 'Amt') RETURNING id`,
          [mandantId, nachname, az]
        )
      ).rows[0].id;
      const zimmer = (
        await admin.query<{ id: string }>(
          "INSERT INTO zimmer (mandant_id, standort_id, nummer) VALUES ($1, $2, $3) RETURNING id",
          [mandantId, standortId, az]
        )
      ).rows[0].id;
      await admin.query("INSERT INTO belegung (mandant_id, zimmer_id, klient_id, einzug) VALUES ($1, $2, $3, '2024-01-01')", [
        mandantId,
        zimmer,
        klient,
      ]);
      return klient;
    };
    k1 = await klientAnStandort("EinsKlient", s1, `AZ1-${suffix}`);
    const k2 = await klientAnStandort("ZweiKlient", s2, `AZ2-${suffix}`);
    kLeer = await klientAnStandort("LeerKlient", s1, `AZ3-${suffix}`);
    const kArchiv = await klientAnStandort("ArchivKlient", s1, `AZ4-${suffix}`);

    // Direkt per Admin statt ueber POST: so sind beliebige Vergangenheits-
    // daten moeglich, unabhaengig von Monatsabschluss und HZL-Regeln.
    const typId = (
      await admin.query<{ id: string }>(
        "SELECT id FROM kassenbuchung_typ WHERE mandant_id = $1 AND NOT ist_hzl AND aktiv AND spartopf IS NULL AND hauskonto_art_id IS NULL ORDER BY bezeichnung LIMIT 1",
        [mandantId]
      )
    ).rows[0].id;
    const buche = async (key: string, ziel: { klientId?: string; standortId?: string }, datum: string, cent: number) => {
      ids[key] = (
        await admin.query<{ id: string }>(
          `INSERT INTO kassenbuchung (mandant_id, klient_id, standort_id, datum, betrag_cent, verwendungszweck, gebucht_von, typ_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
          [mandantId, ziel.klientId ?? null, ziel.standortId ?? null, datum, cent, key, leitungId, typId]
        )
      ).rows[0].id;
    };
    await buche("k1-juli", { klientId: k1 }, "2026-07-01", 100);
    await buche("k1-aug", { klientId: k1 }, "2026-08-01", 200);
    await buche("k1-aug-aus", { klientId: k1 }, "2026-08-15", -50);
    await buche("k1-storniert", { klientId: k1 }, "2026-07-10", 9999);
    await admin.query(
      "UPDATE kassenbuchung SET storniert = true, storno_grund = 'Test', storniert_von = $2, storniert_am = now() WHERE id = $1",
      [ids["k1-storniert"], leitungId]
    );
    await buche("k2-aug", { klientId: k2 }, "2026-08-10", 1000);
    await buche("sb1-juli", { standortId: s1 }, "2026-07-15", 30);
    await buche("sb2-aug", { standortId: s2 }, "2026-08-20", 7);
    await buche("archiv", { klientId: kArchiv }, "2026-08-02", 500);
    await admin.query("UPDATE klient SET archiviert_am = now(), archiviert_von = $2 WHERE id = $1", [kArchiv, leitungId]);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    const login = async (email: string) =>
      (await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug, email, passwort })).body.accessToken;
    tokenLeitung = await login(`leitung-${suffix}@beispiel.test`);
    tokenS1 = await login(`ma-s1-${suffix}@beispiel.test`);
    tokenLeitung2 = await login(`leitung2-${suffix}@beispiel.test`);
  });

  afterAll(async () => {
    try {
      await raeumeKontoMitRolleAuf(admin, mandantId);
      await admin.query("DELETE FROM kassenbuchung_stornoantrag WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM kassenbuchung WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM belegung WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM zimmer WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM benutzer_standort WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM standort WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM klient WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM benutzer WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM kassenbuchung_typ WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM mandant WHERE id = $1", [mandantId]);
    } finally {
      await admin.end();
      await app.close();
    }
  });

  const get = (token: string, pfad: string) =>
    request(app.getHttpServer()).get(pfad).set("Authorization", `Bearer ${token}`);
  const stand = (res: request.Response) =>
    Object.fromEntries((res.body.konten as { klientName: string; standCent: number }[]).map((k) => [k.klientName, k.standCent]));
  const haeuser = (res: request.Response) =>
    Object.fromEntries((res.body.hauskassen as { standortName: string; standCent: number }[]).map((h) => [h.standortName, h.standCent]));

  it("Leitung: Stand je Person ohne stornierte, ohne Buchung mit 0, archivierte fehlen", async () => {
    const res = await get(tokenLeitung, "/kassenbuchungen/ueberblick");
    expect(res.status).toBe(200);
    expect(stand(res)).toEqual({ "Test EinsKlient": 250, "Test ZweiKlient": 1000, "Test LeerKlient": 0 });
    const eins = res.body.konten.find((k: { klientId: string }) => k.klientId === k1);
    expect(eins).toMatchObject({ standortName: "Standort Eins", anzahlBuchungen: 3, letzteBuchung: "2026-08-15" });
    expect(res.body.konten.find((k: { klientId: string }) => k.klientId === kLeer)).toMatchObject({ anzahlBuchungen: 0, letzteBuchung: null });
    expect(haeuser(res)).toEqual({ "Standort Eins": 30, "Standort Zwei": 7 });
  });

  it("vor: Stand vor dem Stichtag je Person und Haus, Stichtag exklusiv, stornierte nicht", async () => {
    const res = await get(tokenLeitung, "/kassenbuchungen/ueberblick?vor=2026-08-01");
    const vorher = Object.fromEntries(
      (res.body.konten as { klientName: string; standVorherCent: number }[]).map((k) => [k.klientName, k.standVorherCent])
    );
    expect(vorher).toEqual({ "Test EinsKlient": 100, "Test ZweiKlient": 0, "Test LeerKlient": 0 });
    const hv = Object.fromEntries(
      (res.body.hauskassen as { standortName: string; standVorherCent: number }[]).map((h) => [h.standortName, h.standVorherCent])
    );
    expect(hv).toEqual({ "Standort Eins": 30, "Standort Zwei": 0 });
    expect((await get(tokenLeitung, "/kassenbuchungen/ueberblick?vor=2026-02-31")).status).toBe(400);
  });

  it("zugeordnete Person: Konten und Hauskassen nur des eigenen Standorts", async () => {
    const res = await get(tokenS1, "/kassenbuchungen/ueberblick");
    expect(res.status).toBe(200);
    expect(stand(res)).toEqual({ "Test EinsKlient": 250, "Test LeerKlient": 0 });
    expect(haeuser(res)).toEqual({ "Standort Eins": 30 });
  });

  it("Standortfilter: eigener Standort grenzt ein, fremder ist 404, ungueltiger 400", async () => {
    const res = await get(tokenLeitung, `/kassenbuchungen/ueberblick?standortId=${s2}`);
    expect(stand(res)).toEqual({ "Test ZweiKlient": 1000 });
    expect(haeuser(res)).toEqual({ "Standort Zwei": 7 });
    expect((await get(tokenS1, `/kassenbuchungen/ueberblick?standortId=${s2}`)).status).toBe(404);
    expect((await get(tokenS1, "/kassenbuchungen/ueberblick?standortId=kaputt")).status).toBe(400);
  });

  it("offener Storno-Antrag erscheint im Ueberblick, Vier-Augen bestimmt darfStornoEntscheiden", async () => {
    const antrag = await request(app.getHttpServer())
      .post(`/kassenbuchungen/${ids["k1-aug-aus"]}/storno-antrag`)
      .set("Authorization", `Bearer ${tokenS1}`)
      .send({ grund: "Doppelt erfasst" });
    expect(antrag.status).toBe(201);
    expect(antrag.body.darfStornoEntscheiden).toBe(false);

    const darf = async (token: string) => {
      const res = await get(token, "/kassenbuchungen/ueberblick");
      expect(res.body.offeneStornoantraege).toHaveLength(1);
      return res.body.offeneStornoantraege[0].darfStornoEntscheiden;
    };
    // Vier-Augen: Leitung hat die Buchung selbst gebucht.
    expect(await darf(tokenLeitung)).toBe(false);
    expect(await darf(tokenLeitung2)).toBe(true);
    expect(await darf(tokenS1)).toBe(false);
    // In der normalen Liste dieselbe Aussage.
    const liste = await get(tokenLeitung2, "/kassenbuchungen?von=2026-08-15&bis=2026-08-15");
    expect(liste.body[0].darfStornoEntscheiden).toBe(true);
  });

  it("Verlauf: Antrag mit Antragsteller:in, noch kein DATEV-Export; fremd = 404", async () => {
    const res = await get(tokenLeitung, `/kassenbuchungen/${ids["k1-aug-aus"]}/verlauf`);
    expect(res.status).toBe(200);
    expect(res.body.stornoantraege).toEqual([
      expect.objectContaining({ grund: "Doppelt erfasst", status: "beantragt", beantragtVonName: "Mitarbeiter S1", entschiedenAm: null }),
    ]);
    expect(res.body.datev).toEqual([]);
    expect(res.body.storniertAm).toBeNull();
    expect((await get(tokenS1, `/kassenbuchungen/${ids["k2-aug"]}/verlauf`)).status).toBe(404);
    expect((await get(tokenS1, `/kassenbuchungen/${randomUUID()}/verlauf`)).status).toBe(404);
    expect((await get(tokenS1, "/kassenbuchungen/kaputt/verlauf")).status).toBe(404);
  });

  it("Verlauf nach Storno: storniert von wem und wann", async () => {
    const storniert = await get(tokenLeitung, `/kassenbuchungen/${ids["k1-storniert"]}/verlauf`);
    expect(storniert.body.storniertVonName).toBe("Leitung");
    expect(storniert.body.storniertAm).not.toBeNull();
  });

  it("anzahl: nur die neuesten n Buchungen, gleiche Reihenfolge wie ohne Grenze, Sichtbarkeit bleibt", async () => {
    const alle = await get(tokenLeitung, "/kassenbuchungen");
    const zwei = await get(tokenLeitung, "/kassenbuchungen?anzahl=2");
    expect(zwei.status).toBe(200);
    expect(alle.body.length).toBeGreaterThan(2);
    expect(zwei.body.map((b: { id: string }) => b.id)).toEqual(alle.body.slice(0, 2).map((b: { id: string }) => b.id));
    // Die Grenze darf keine Buchung eines fremden Standorts nach vorn holen.
    const s1Alle = (await get(tokenS1, "/kassenbuchungen")).body.map((b: { id: string }) => b.id);
    const s1Grenze = (await get(tokenS1, "/kassenbuchungen?anzahl=100")).body.map((b: { id: string }) => b.id);
    expect(s1Grenze).toEqual(s1Alle);
    for (const falsch of ["0", "abc", "1001", "2.5"]) {
      expect((await get(tokenLeitung, `/kassenbuchungen?anzahl=${falsch}`)).status).toBe(400);
    }
  });
});
