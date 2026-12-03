/**
 * Leistungsarten und Abwesenheitsgruende als Listen je Traeger
 * (migrations/0092). Kernaussagen:
 *
 * 1. Jeder Traeger startet mit der bisherigen festen Liste; gesperrt sind
 *    nur einzelbetreuung/gruppenangebot bzw. urlaub/krank/frei.
 * 2. Gesperrte Eintraege lassen sich weder umbenennen noch ausblenden noch
 *    loeschen -- im Service UND in der Datenbank (Trigger, auch am Service
 *    vorbei).
 * 3. Eigene Eintraege: anlegen, benutzen, ausblenden (dann nicht mehr
 *    waehlbar), loeschen nur solange unbenutzt. Eine benutzte Leistungsart
 *    behaelt ihre Bezeichnung (Leistungsnachweis), ein benutzter
 *    Abwesenheitsgrund seine Gutschrift (Arbeitszeitkonto).
 * 4. Gesundheitsschutz: der Grund einer Abwesenheit mit EIGENEM Grund ist
 *    fuer Kolleg:innen genauso unsichtbar wie "krank".
 * 5. Die Gutschrift des Grundes steuert das Arbeitszeitkonto.
 * 6. Traegertrennung: kein Eintrag eines anderen Traegers ist waehl- oder
 *    aenderbar; der zusammengesetzte Fremdschluessel haelt auch am Service
 *    vorbei.
 */
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as bcrypt from "bcryptjs";
import { Client } from "pg";
import request from "supertest";
import { ARBEITSZEIT_REGELWERK_STANDARD } from "@zimmerakte/shared";
import { AppModule } from "../src/app.module";
import { kontoMitAlterRolle, raeumeKontoMitRolleAuf } from "./support/konto-mit-rolle";

interface Mandant {
  id: string;
  slug: string;
  klientId: string;
}

type Zeile = Record<string, any>;

describe("Leistungsarten und Abwesenheitsgründe", () => {
  let app: INestApplication;
  let admin: Client;
  const passwort = "correct horse battery staple";
  const suffix = randomUUID().slice(0, 8);
  let a: Mandant;
  let b: Mandant;
  let ma1Id: string;
  let tokenLeitung: string;
  let tokenVoll: string;
  let tokenMa1: string;
  let tokenMa2: string;
  let tokenB: string;

  const gestern = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const vorMonat = (() => {
    const d = new Date();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() - 1);
    return d.toISOString().slice(0, 7);
  })();
  /** Erster Werktag (Mo-Fr) ab dem 5. des Vormonats -- kein Feiertag in den Testmonaten, die wir je treffen. */
  const werktag = (abTag: number) => {
    for (let t = abTag; t < 28; t++) {
      const datum = `${vorMonat}-${String(t).padStart(2, "0")}`;
      const w = new Date(`${datum}T12:00:00Z`).getUTCDay();
      if (w >= 1 && w <= 5) return datum;
    }
    throw new Error("kein Werktag");
  };

  const http = () => app.getHttpServer();
  const als = (token: string) => ({
    get: (p: string) => request(http()).get(p).set("Authorization", `Bearer ${token}`),
    post: (p: string, body: object = {}) => request(http()).post(p).set("Authorization", `Bearer ${token}`).send(body),
    patch: (p: string, body: object = {}) => request(http()).patch(p).set("Authorization", `Bearer ${token}`).send(body),
    put: (p: string, body: object = {}) => request(http()).put(p).set("Authorization", `Bearer ${token}`).send(body),
    delete: (p: string) => request(http()).delete(p).set("Authorization", `Bearer ${token}`),
  });
  const arten = async (token: string) => (await als(token).get("/leistungsarten")).body as Zeile[];
  const gruende = async (token: string) => (await als(token).get("/kalender/abwesenheitsgruende")).body as Zeile[];
  const buchen = (token: string, leistungsart: string, klientId = a.klientId) =>
    als(token).post("/stundenbuchungen", { klientId, datum: gestern, minuten: 30, leistungsart });

  async function legeMandantAn(kurz: string): Promise<Mandant> {
    const slug = `test-liste-${kurz}-${suffix}`;
    const id = (await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [`Listen ${kurz} ${suffix}`, slug])).rows[0].id;
    const klientId = (
      await admin.query<{ id: string }>(
        `INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt)
         VALUES ($1, 'Liste', 'Beispiel', '1990-01-01', $2, 'Amt') RETURNING id`,
        [id, `AZ-LISTE-${kurz}-${suffix}`]
      )
    ).rows[0].id;
    return { id, slug, klientId };
  }

  /** Eine Transaktion als zimmerakte_app mit Traeger- und Benutzerkontext -- nur so zeigt sich, ob Trigger und FK auch am Service vorbei halten. */
  async function alsApp<T>(mandantId: string, f: (c: Client) => Promise<T>): Promise<T> {
    const c = new Client({ connectionString: process.env.APP_DATABASE_URL });
    await c.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.mandant_id', $1, true), set_config('app.benutzer_id', $2, true)", [mandantId, ma1Id]);
      return await f(c);
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      await c.end();
    }
  }
  const fehlercode = async (p: Promise<unknown>) => {
    try {
      await p;
      return null;
    } catch (err) {
      return (err as { code?: string }).code ?? "unbekannt";
    }
  };

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    a = await legeMandantAn("a");
    b = await legeMandantAn("b");
    const hash = await bcrypt.hash(passwort, 4);
    const email = (k: string) => `${k}-${suffix}@beispiel.test`;
    await kontoMitAlterRolle(admin, { mandantId: a.id, rolle: "einrichtungsleitung", email: email("leitung"), name: "Leitung", passwortHash: hash });
    await kontoMitAlterRolle(admin, { mandantId: a.id, rolle: "bereichsleitung", email: email("voll"), name: "Vollzugriff", passwortHash: hash });
    ma1Id = await kontoMitAlterRolle(admin, { mandantId: a.id, rolle: "betreuer", email: email("ma1"), name: "Mitarbeiterin Eins", passwortHash: hash });
    await kontoMitAlterRolle(admin, { mandantId: a.id, rolle: "betreuer", email: email("ma2"), name: "Mitarbeiter Zwei", passwortHash: hash });
    await kontoMitAlterRolle(admin, { mandantId: b.id, rolle: "einrichtungsleitung", email: email("b"), name: "Leitung B", passwortHash: hash });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    const login = async (m: Mandant, k: string) => (await request(http()).post("/auth/login").send({ mandantSlug: m.slug, email: email(k), passwort })).body.accessToken;
    tokenLeitung = await login(a, "leitung");
    tokenVoll = await login(a, "voll");
    tokenMa1 = await login(a, "ma1");
    tokenMa2 = await login(a, "ma2");
    tokenB = await login(b, "b");
  });

  afterAll(async () => {
    try {
      for (const m of [a, b]) {
        await raeumeKontoMitRolleAuf(admin, m.id);
        for (const t of ["stundenbuchung", "abwesenheit", "arbeitszeit_monat", "mitarbeiter_vertrag", "arbeitszeit_regelwerk"]) {
          await admin.query(`DELETE FROM ${t} WHERE mandant_id = $1`, [m.id]);
        }
        await admin.query("DELETE FROM klient WHERE mandant_id = $1", [m.id]);
        await admin.query("DELETE FROM benutzer WHERE mandant_id = $1", [m.id]);
        await admin.query("DELETE FROM kassenbuchung_typ WHERE mandant_id = $1", [m.id]);
        await admin.query("DELETE FROM org_unit WHERE mandant_id = $1", [m.id]);
        // Listen verschwinden per CASCADE mit dem Traeger -- auch die
        // gesperrten Eintraege (der Trigger laesst das nur in diesem Fall zu).
        await admin.query("DELETE FROM mandant WHERE id = $1", [m.id]);
      }
      const rest = await admin.query(
        "SELECT (SELECT count(*) FROM leistungsart WHERE mandant_id = ANY($1)) + (SELECT count(*) FROM abwesenheit_grund WHERE mandant_id = ANY($1)) AS n",
        [[a.id, b.id]]
      );
      expect(Number(rest.rows[0].n)).toBe(0);
    } finally {
      await admin.end();
      await app.close();
    }
  });

  describe("Startbestand und Rechte", () => {
    it("neuer Traeger hat die bisherigen Eintraege, gesperrt sind genau die mit Logik", async () => {
      const l = await arten(tokenMa1);
      expect(l.map((x) => x.schluessel)).toEqual(["einzelbetreuung", "gruppenangebot", "begleitung", "beratung", "sonstiges"]);
      expect(l.filter((x) => x.gesperrt).map((x) => x.schluessel)).toEqual(["einzelbetreuung", "gruppenangebot"]);
      const g = await gruende(tokenMa1);
      expect(g.map((x) => x.schluessel)).toEqual(["urlaub", "krank", "frei", "fortbildung"]);
      expect(g.filter((x) => x.gesperrt).map((x) => x.schluessel)).toEqual(["urlaub", "krank", "frei"]);
      expect(g.find((x) => x.schluessel === "frei")!.gutschrift).toBe(false);
    });

    it("lesen darf jede:r, aendern nur mit Recht", async () => {
      expect((await als(tokenMa1).post("/leistungsarten", { bezeichnung: "Heimlich" })).status).toBe(403);
      expect((await als(tokenMa1).post("/kalender/abwesenheitsgruende", { bezeichnung: "Heimlich", farbe: "lila", gutschrift: true })).status).toBe(403);
      const beratung = (await arten(tokenMa1)).find((x) => x.schluessel === "beratung")!;
      expect((await als(tokenMa1).patch(`/leistungsarten/${beratung.id}`, { aktiv: false })).status).toBe(403);
    });
  });

  describe("gesperrte Eintraege", () => {
    it("Service: weder umbenennen noch ausblenden noch loeschen", async () => {
      const einzel = (await arten(tokenLeitung)).find((x) => x.schluessel === "einzelbetreuung")!;
      expect((await als(tokenLeitung).patch(`/leistungsarten/${einzel.id}`, { bezeichnung: "Einzelfallhilfe" })).status).toBe(400);
      expect((await als(tokenLeitung).patch(`/leistungsarten/${einzel.id}`, { aktiv: false })).status).toBe(400);
      expect((await als(tokenLeitung).delete(`/leistungsarten/${einzel.id}`)).status).toBe(400);

      const krank = (await gruende(tokenLeitung)).find((x) => x.schluessel === "krank")!;
      expect((await als(tokenLeitung).patch(`/kalender/abwesenheitsgruende/${krank.id}`, { bezeichnung: "AU" })).status).toBe(400);
      expect((await als(tokenLeitung).patch(`/kalender/abwesenheitsgruende/${krank.id}`, { farbe: "lila" })).status).toBe(400);
      expect((await als(tokenLeitung).patch(`/kalender/abwesenheitsgruende/${krank.id}`, { aktiv: false })).status).toBe(400);
      expect((await als(tokenLeitung).delete(`/kalender/abwesenheitsgruende/${krank.id}`)).status).toBe(400);

      const frei = (await gruende(tokenLeitung)).find((x) => x.schluessel === "frei")!;
      expect((await als(tokenLeitung).patch(`/kalender/abwesenheitsgruende/${frei.id}`, { gutschrift: true })).status).toBe(400);

      expect((await arten(tokenLeitung)).find((x) => x.id === einzel.id)).toMatchObject({ bezeichnung: "Einzelbetreuung", aktiv: true });
      expect((await gruende(tokenLeitung)).find((x) => x.id === frei.id)).toMatchObject({ gutschrift: false, aktiv: true });
    });

    it("die Reihenfolge darf sich trotzdem aendern", async () => {
      const ids = (await gruende(tokenLeitung)).map((x) => x.id).reverse();
      const r = await als(tokenLeitung).put("/kalender/abwesenheitsgruende/reihenfolge", { ids });
      expect(r.status).toBe(200);
      expect(r.body.map((x: Zeile) => x.id)).toEqual(ids);
    });

    it("Datenbank: auch am Service vorbei (Trigger, als App-Rolle)", async () => {
      const code = (sql: string) => alsApp(a.id, (c) => fehlercode(c.query(sql)));
      expect(await code("UPDATE leistungsart SET aktiv = false WHERE schluessel = 'einzelbetreuung'")).toBe("ZA006");
      expect(await code("UPDATE leistungsart SET bezeichnung = 'x' WHERE schluessel = 'gruppenangebot'")).toBe("ZA006");
      expect(await code("DELETE FROM leistungsart WHERE schluessel = 'einzelbetreuung'")).toBe("ZA006");
      expect(await code("UPDATE abwesenheit_grund SET gutschrift = true WHERE schluessel = 'frei'")).toBe("ZA006");
      expect(await code("DELETE FROM abwesenheit_grund WHERE schluessel = 'krank'")).toBe("ZA006");
      // Den Schutz selbst abschalten geht nicht: gesperrt und schluessel haben kein UPDATE-Recht.
      expect(await code("UPDATE abwesenheit_grund SET gesperrt = false WHERE schluessel = 'krank'")).toBe("42501");
      expect(await code("UPDATE leistungsart SET schluessel = 'neu' WHERE schluessel = 'beratung'")).toBe("42501");
    });
  });

  describe("eigene Leistungsart", () => {
    let eigen: Zeile;

    it("anlegen, darauf buchen, danach bleibt die Bezeichnung", async () => {
      const r = await als(tokenLeitung).post("/leistungsarten", { bezeichnung: "Hausaufgabenhilfe" });
      expect(r.status).toBe(201);
      eigen = r.body;
      expect(eigen.schluessel).toMatch(/^eigen-[0-9a-f]{12}$/);
      expect(eigen).toMatchObject({ gesperrt: false, aktiv: true, benutzt: false });
      // Doppelte Bezeichnung, gross/klein egal.
      expect((await als(tokenLeitung).post("/leistungsarten", { bezeichnung: "hausaufgabenhilfe" })).status).toBe(409);

      // Vor der ersten Buchung ist Umbenennen frei (Tippfehler).
      expect((await als(tokenLeitung).patch(`/leistungsarten/${eigen.id}`, { bezeichnung: "Hausaufgaben-Hilfe" })).status).toBe(200);

      const b1 = await buchen(tokenLeitung, eigen.schluessel);
      expect(b1.status).toBe(201);
      expect(b1.body.leistungsart).toBe(eigen.schluessel);
      expect((await arten(tokenLeitung)).find((x) => x.id === eigen.id)!.benutzt).toBe(true);

      const umbenennen = await als(tokenLeitung).patch(`/leistungsarten/${eigen.id}`, { bezeichnung: "Lernförderung" });
      expect(umbenennen.status).toBe(409);
      expect(umbenennen.body.message).toContain("Leistungsnachweis");
      // Auch am Service vorbei.
      expect(await alsApp(a.id, (c) => fehlercode(c.query("UPDATE leistungsart SET bezeichnung = 'x' WHERE id = $1", [eigen.id])))).toBe("ZA007");
    });

    it("ausgeblendet nicht mehr waehlbar, benutzt nicht loeschbar", async () => {
      expect((await als(tokenLeitung).patch(`/leistungsarten/${eigen.id}`, { aktiv: false })).status).toBe(200);
      expect((await buchen(tokenLeitung, eigen.schluessel)).status).toBe(400);
      expect((await als(tokenLeitung).delete(`/leistungsarten/${eigen.id}`)).status).toBe(409);
      // Unbekannter Schluessel: 400, nicht 500 am Fremdschluessel.
      expect((await buchen(tokenLeitung, "eigen-000000000000")).status).toBe(400);
    });

    it("unbenutzt laesst sie sich loeschen", async () => {
      const r = await als(tokenLeitung).post("/leistungsarten", { bezeichnung: "Probeart" });
      expect((await als(tokenLeitung).delete(`/leistungsarten/${r.body.id}`)).status).toBe(204);
      expect((await arten(tokenLeitung)).some((x) => x.id === r.body.id)).toBe(false);
    });

    it("Termintyp und Termin nehmen eigene Arten an, ausgeblendete nicht", async () => {
      const neu = (await als(tokenLeitung).post("/leistungsarten", { bezeichnung: "Freizeit" })).body;
      const typ = await als(tokenLeitung).post("/kalender/typen", { bezeichnung: `Ausflug ${suffix}`, farbe: "oliv", betreuungszeit: "voreinstellung", leistungsart: neu.schluessel });
      expect(typ.status).toBe(201);
      expect(typ.body.leistungsart).toBe(neu.schluessel);
      const ausgeblendet = await als(tokenLeitung).post("/kalender/typen", {
        bezeichnung: `Alt ${suffix}`,
        farbe: "oliv",
        betreuungszeit: "voreinstellung",
        leistungsart: eigen.schluessel,
      });
      expect(ausgeblendet.status).toBe(400);
    });
  });

  describe("eigener Abwesenheitsgrund", () => {
    let kur: Zeile;

    it("anlegen; Kolleg:innen sehen den Grund so wenig wie bei krank", async () => {
      const r = await als(tokenLeitung).post("/kalender/abwesenheitsgruende", { bezeichnung: "Kur", farbe: "lila", gutschrift: false });
      expect(r.status).toBe(201);
      kur = r.body;
      expect(kur).toMatchObject({ farbe: "lila", gutschrift: false, gesperrt: false, benutzt: false });
      // Farben der Termintypen sind fuer Gruende nicht waehlbar.
      expect((await als(tokenLeitung).post("/kalender/abwesenheitsgruende", { bezeichnung: "Grün", farbe: "gruen", gutschrift: true })).status).toBe(400);

      const tag = werktag(5);
      const e = await als(tokenMa1).post("/kalender/abwesenheiten", { art: kur.schluessel, von: tag, bis: tag, notiz: "Reha" });
      expect(e.status).toBe(201);
      expect(e.body.art).toBe(kur.schluessel);

      const liste = (token: string) => als(token).get(`/kalender/abwesenheiten?von=${tag}&bis=${tag}`);
      const beiKollege = (await liste(tokenMa2)).body.find((x: Zeile) => x.id === e.body.id);
      expect(beiKollege).toMatchObject({ art: null, notiz: null });
      const beiLeitung = (await liste(tokenLeitung)).body.find((x: Zeile) => x.id === e.body.id);
      expect(beiLeitung).toMatchObject({ art: kur.schluessel, notiz: "Reha" });
      const selbst = (await liste(tokenMa1)).body.find((x: Zeile) => x.id === e.body.id);
      expect(selbst.art).toBe(kur.schluessel);
    });

    it("benutzt: Gutschrift bleibt, Bezeichnung und Farbe sind frei", async () => {
      const g = await als(tokenLeitung).patch(`/kalender/abwesenheitsgruende/${kur.id}`, { gutschrift: true });
      expect(g.status).toBe(409);
      expect(await alsApp(a.id, (c) => fehlercode(c.query("UPDATE abwesenheit_grund SET gutschrift = true WHERE id = $1", [kur.id])))).toBe("ZA007");
      const n = await als(tokenLeitung).patch(`/kalender/abwesenheitsgruende/${kur.id}`, { bezeichnung: "Kur / Reha", farbe: "hellblau" });
      expect(n.status).toBe(200);
      expect(n.body).toMatchObject({ bezeichnung: "Kur / Reha", farbe: "hellblau", gutschrift: false, benutzt: true });
    });

    it("Gutschrift des Grundes steuert das Arbeitszeitkonto", async () => {
      expect(
        (
          await als(tokenVoll).post(`/arbeitszeit/vertraege/${ma1Id}`, {
            giltAb: `${vorMonat}-01`,
            wochenminuten: 2000,
            personalnummer: "00077",
            minijob: false,
            jugendlich: false,
            kontoUebertragMinuten: 0,
          })
        ).status
      ).toBe(201);
      const werte = { ...ARBEITSZEIT_REGELWERK_STANDARD, name: "Testtarif", lohnarten: { arbeit: "100", bereitschaft: "", rufbereitschaft: "", abwesenheit: "" } };
      expect((await als(tokenVoll).post("/arbeitszeit/regelwerk", { giltAb: `${vorMonat}-01`, werte })).status).toBe(201);

      const urlaubTag = werktag(12);
      expect((await als(tokenMa1).post("/kalender/abwesenheiten", { art: "urlaub", von: urlaubTag, bis: urlaubTag })).status).toBe(201);
      const monat = await als(tokenMa1).get(`/arbeitszeit/monat?monat=${vorMonat}`);
      expect(monat.status).toBe(200);
      const tag = (d: string) => monat.body.tage.find((t: Zeile) => t.datum === d);
      expect(tag(werktag(5))).toMatchObject({ abwesenheit: kur.schluessel, sollMinuten: 400, gutschriftMinuten: 0 });
      expect(tag(urlaubTag)).toMatchObject({ abwesenheit: "urlaub", sollMinuten: 400, gutschriftMinuten: 400 });
    });

    it("ausgeblendet nicht mehr waehlbar, benutzt nicht loeschbar, unbenutzt schon", async () => {
      expect((await als(tokenLeitung).patch(`/kalender/abwesenheitsgruende/${kur.id}`, { aktiv: false })).status).toBe(200);
      const tag = werktag(19);
      expect((await als(tokenMa1).post("/kalender/abwesenheiten", { art: kur.schluessel, von: tag, bis: tag })).status).toBe(400);
      expect((await als(tokenLeitung).delete(`/kalender/abwesenheitsgruende/${kur.id}`)).status).toBe(409);
      expect((await als(tokenMa1).post("/kalender/abwesenheiten", { art: "eigen-000000000000", von: tag, bis: tag })).status).toBe(400);

      const probe = (await als(tokenLeitung).post("/kalender/abwesenheitsgruende", { bezeichnung: "Probe", farbe: "gelb", gutschrift: true })).body;
      expect((await als(tokenLeitung).delete(`/kalender/abwesenheitsgruende/${probe.id}`)).status).toBe(204);
    });
  });

  describe("Traegertrennung", () => {
    it("Eintraege eines anderen Traegers sind weder sichtbar noch waehl- noch aenderbar", async () => {
      const eigenA = (await als(tokenLeitung).post("/leistungsarten", { bezeichnung: "Nur A" })).body;
      const grundA = (await als(tokenLeitung).post("/kalender/abwesenheitsgruende", { bezeichnung: "Nur A", farbe: "rot", gutschrift: true })).body;

      expect((await arten(tokenB)).some((x) => x.id === eigenA.id)).toBe(false);
      expect((await gruende(tokenB)).some((x) => x.id === grundA.id)).toBe(false);
      expect((await als(tokenB).patch(`/leistungsarten/${eigenA.id}`, { aktiv: false })).status).toBe(404);
      expect((await als(tokenB).delete(`/kalender/abwesenheitsgruende/${grundA.id}`)).status).toBe(404);
      expect((await buchen(tokenB, eigenA.schluessel, b.klientId)).status).toBe(400);
      expect((await als(tokenB).post("/kalender/abwesenheiten", { art: grundA.schluessel, von: gestern, bis: gestern })).status).toBe(400);

      // Am Service vorbei: der zusammengesetzte Fremdschluessel laesst keinen
      // Bezug auf den Eintrag eines anderen Traegers zu (auch nicht als Admin).
      const bLeitung = (await admin.query("SELECT id FROM benutzer WHERE mandant_id = $1 LIMIT 1", [b.id])).rows[0].id;
      expect(
        await fehlercode(
          admin.query("INSERT INTO abwesenheit (mandant_id, benutzer_id, art, von, bis, eingetragen_von) VALUES ($1, $2, $3, $4, $4, $2)", [
            b.id,
            bLeitung,
            grundA.schluessel,
            gestern,
          ])
        )
      ).toBe("23503");
      expect(
        await fehlercode(
          admin.query(
            "INSERT INTO stundenbuchung (mandant_id, klient_id, mitarbeiter_id, datum, minuten, leistungsart, gebucht_von) VALUES ($1, $2, $3, $4, 30, $5, $3)",
            [b.id, b.klientId, bLeitung, gestern, eigenA.schluessel]
          )
        )
      ).toBe("23503");
    });
  });
});
