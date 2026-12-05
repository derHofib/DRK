/**
 * Aufgaben Stufe 1 (Migration 0096, Konzept "Automatische Aufgaben nach
 * Regeln" vom 05.12.2026):
 * - gemeinsame Aufgaben: mehrere Zustaendige, ein Haken fuer alle,
 * - Selbst uebernehmen/abgeben als einzige Ausnahme der Schreibsperre,
 * - persoenliche gemeinsame Aufgabe bleibt fuer Dritte unsichtbar (RLS,
 *   mit Gegenprobe direkt als App-Rolle),
 * - Klient:in als Bezug: Sichtbarkeit wie die Akte, Name beim Lesen
 *   (Initialen fuer Fremde), weg mit der Anonymisierung,
 * - Reiter "Im Team",
 * - Freigaben aus den Antraegen gelesen, mit Vier-Augen-Prinzip,
 * - Zahl am Menuepunkt = eigene offene Aufgaben + Freigaben,
 * - Mandantentrennung ueber HTTP und ueber den zusammengesetzten FK.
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

describe("Aufgaben: gemeinsam, Klient:in, Team, Freigaben, Zähler", () => {
  let app: INestApplication;
  let admin: Client;
  let mandantId: string;
  let mandantBId: string;
  let leitungId: string;
  let elS1Id: string;
  let b1Id: string;
  let b2Id: string;
  let fremdId: string;
  let tokenLeitung: string;
  let tokenElS1: string;
  let tokenB1: string;
  let tokenB2: string;
  let standort1Id: string;
  let zimmer1Id: string;
  let klientId: string;
  let klientArchivId: string;
  const passwort = "correct horse battery staple";

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    const suffix = randomUUID().slice(0, 8);
    const passwortHash = await bcrypt.hash(passwort, 4);
    const neuerMandant = async (slug: string) =>
      (await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $1) RETURNING id", [slug])).rows[0].id;
    mandantId = await neuerMandant(`test-aufg-gem-${suffix}`);
    mandantBId = await neuerMandant(`test-aufg-gem-b-${suffix}`);

    const konto = (mId: string, rolle: "bereichsleitung" | "einrichtungsleitung" | "betreuer", praefix: string) =>
      kontoMitAlterRolle(admin, { mandantId: mId, rolle, email: `${praefix}-${suffix}@beispiel.test`, name: `${praefix} Test`, passwortHash });
    leitungId = await konto(mandantId, "bereichsleitung", "leitung");
    elS1Id = await konto(mandantId, "einrichtungsleitung", "el-s1");
    b1Id = await konto(mandantId, "betreuer", "b1");
    b2Id = await konto(mandantId, "betreuer", "b2");
    fremdId = await konto(mandantBId, "bereichsleitung", "fremd");

    const standort = async (mId: string, name: string) =>
      (await admin.query<{ id: string }>("INSERT INTO standort (mandant_id, name, adresse) VALUES ($1, $2, 'Str. 1') RETURNING id", [mId, name])).rows[0].id;
    standort1Id = await standort(mandantId, "Haus Linde");
    const standort2Id = await standort(mandantId, "Haus Eiche");
    zimmer1Id = (
      await admin.query<{ id: string }>("INSERT INTO zimmer (mandant_id, standort_id, nummer, kapazitaet) VALUES ($1, $2, '101', 1) RETURNING id", [mandantId, standort1Id])
    ).rows[0].id;
    await admin.query(
      "INSERT INTO benutzer_standort (mandant_id, benutzer_id, standort_id) VALUES ($1, $2, $3), ($1, $4, $3), ($1, $5, $6)",
      [mandantId, elS1Id, standort1Id, b1Id, b2Id, standort2Id]
    );
    const klient = async (vorname: string, nachname: string) =>
      (
        await admin.query<{ id: string }>(
          `INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt) VALUES ($1, $2, $3, '1990-01-01', $4, 'Amt') RETURNING id`,
          [mandantId, vorname, nachname, `AZ-${randomUUID().slice(0, 6)}`]
        )
      ).rows[0].id;
    klientId = await klient("Mara", "Sommer");
    await admin.query("INSERT INTO belegung (mandant_id, zimmer_id, klient_id, einzug) VALUES ($1, $2, $3, '2025-01-01')", [mandantId, zimmer1Id, klientId]);
    klientArchivId = await klient("Alt", "Archiv");
    await admin.query("UPDATE klient SET archiviert_am = now(), archiviert_von = $2 WHERE id = $1", [klientArchivId, leitungId]);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    const login = async (email: string) =>
      (await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: `test-aufg-gem-${suffix}`, email, passwort })).body.accessToken as string;
    tokenLeitung = await login(`leitung-${suffix}@beispiel.test`);
    tokenElS1 = await login(`el-s1-${suffix}@beispiel.test`);
    tokenB1 = await login(`b1-${suffix}@beispiel.test`);
    tokenB2 = await login(`b2-${suffix}@beispiel.test`);
  });

  afterAll(async () => {
    try {
      for (const m of [mandantId, mandantBId]) {
        await raeumeKontoMitRolleAuf(admin, m);
        await admin.query("DELETE FROM aufgabe WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM spartopf_antrag WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM kassenbuchung_stornoantrag WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM kassenbuchung WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM zimmer_kapazitaetsantrag WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM delegation WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM belegung WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM klient WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM zimmer WHERE mandant_id = $1", [m]);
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

  /** Direkt als App-Rolle mit gesetztem Kontext -- prueft die Policy selbst, ohne Service. */
  async function alsAppRolle<T>(benutzerId: string, sql: string, params: unknown[]): Promise<T[]> {
    const app = new Client({ connectionString: process.env.APP_DATABASE_URL });
    await app.connect();
    try {
      await app.query("BEGIN");
      await app.query("SELECT set_config('app.mandant_id', $1, true), set_config('app.benutzer_id', $2, true)", [mandantId, benutzerId]);
      const { rows } = await app.query(sql, params);
      await app.query("ROLLBACK");
      return rows as T[];
    } finally {
      await app.end();
    }
  }

  describe("Gemeinsame Aufgabe", () => {
    it("zwei Zuständige sehen sie unter 'Meine', ein Haken erledigt sie für beide, der zweite bekommt 409", async () => {
      const neu = await als(tokenLeitung).post("/aufgaben", { titel: "Daueraufträge stoppen", zustaendigIds: [b1Id, b2Id] });
      expect(neu.status).toBe(201);
      expect(ids(neu.body.zustaendige).sort()).toEqual([b1Id, b2Id].sort());

      for (const t of [tokenB1, tokenB2]) {
        expect(ids((await als(t).get("/aufgaben?ansicht=meine&offen=true")).body)).toContain(neu.body.id);
      }
      const vorher = (await als(tokenB2).get("/aufgaben/zaehler")).body.aufgaben;

      const erledigt = await als(tokenB1).patch(`/aufgaben/${neu.body.id}/erledigen`);
      expect(erledigt.status).toBe(200);
      expect(erledigt.body.erledigtVonName).toBe("b1 Test");

      expect((await als(tokenB2).get("/aufgaben/zaehler")).body.aufgaben).toBe(vorher - 1);
      const beiB2 = (await als(tokenB2).get("/aufgaben?ansicht=erledigt")).body.find((a: { id: string }) => a.id === neu.body.id);
      expect(beiB2.erledigtVonName).toBe("b1 Test");
      expect((await als(tokenB2).patch(`/aufgaben/${neu.body.id}/erledigen`)).status).toBe(409);
    });

    it("persönliche Aufgabe ohne Angabe gehört der anlegenden Person und zählt am Menüpunkt; mit Ort bleibt sie offen fürs Team", async () => {
      const vorher = (await als(tokenB1).get("/aufgaben/zaehler")).body.aufgaben;
      const persoenlich = await als(tokenB1).post("/aufgaben", { titel: "Nur für mich" });
      expect(persoenlich.status).toBe(201);
      expect(ids(persoenlich.body.zustaendige)).toEqual([b1Id]);
      expect((await als(tokenB1).get("/aufgaben/zaehler")).body.aufgaben).toBe(vorher + 1);

      // Gegenprobe: mit Ort wird niemand still eingetragen -- sonst landete
      // jede Zimmer-Aufgabe bei der anlegenden Person statt unter "Im Team".
      const mitOrt = await als(tokenB1).post("/aufgaben", { titel: "Fenster klemmt", zimmerId: zimmer1Id });
      expect(mitOrt.status).toBe(201);
      expect(mitOrt.body.zustaendige).toEqual([]);
      expect((await als(tokenB1).get("/aufgaben/zaehler")).body.aufgaben).toBe(vorher + 1);
    });

    it("persönliche gemeinsame Aufgabe: Dritte sehen sie nicht -- auch direkt als App-Rolle; Gegenprobe: Zuständige schon", async () => {
      const neu = await als(tokenB1).post("/aufgaben", { titel: "Privat zu zweit", zustaendigIds: [b2Id] });
      expect(neu.status).toBe(201);
      expect(ids((await als(tokenElS1).get("/aufgaben")).body)).not.toContain(neu.body.id);
      expect(ids((await als(tokenLeitung).get("/aufgaben")).body)).not.toContain(neu.body.id);

      const sql = "SELECT id FROM aufgabe WHERE id = $1";
      expect(await alsAppRolle(elS1Id, sql, [neu.body.id])).toHaveLength(0);
      expect(await alsAppRolle(b2Id, sql, [neu.body.id])).toHaveLength(1);
      expect(await alsAppRolle(b1Id, sql, [neu.body.id])).toHaveLength(1);
    });

    it("sich selbst dazunehmen und herausnehmen darf jede:r, andere hinzufügen nur Berechtigte", async () => {
      const neu = await als(tokenLeitung).post("/aufgaben", { titel: "Herd prüfen", zimmerId: zimmer1Id, zustaendigIds: [elS1Id] });
      // b1 (Standort 1, ohne Koordinationsrecht, nicht zustaendig) darf
      // niemand anderen hinzufuegen oder entfernen ...
      expect((await als(tokenB1).patch(`/aufgaben/${neu.body.id}`, { zustaendigIds: [elS1Id, b1Id, b2Id] })).status).toBe(403);
      expect((await als(tokenB1).patch(`/aufgaben/${neu.body.id}`, { zustaendigIds: [b1Id] })).status).toBe(403);
      // ... sich aber selbst dazunehmen ...
      const dazu = await als(tokenB1).patch(`/aufgaben/${neu.body.id}`, { zustaendigIds: [elS1Id, b1Id] });
      expect(dazu.status).toBe(200);
      expect(ids(dazu.body.zustaendige).sort()).toEqual([elS1Id, b1Id].sort());
      // ... und wieder herausnehmen. (Wer zustaendig ist, darf die Aufgabe
      // wie bisher die zugewiesene Person ganz bearbeiten.)
      const weg = await als(tokenB1).patch(`/aufgaben/${neu.body.id}`, { zustaendigIds: [elS1Id] });
      expect(weg.status).toBe(200);
      expect(ids(weg.body.zustaendige)).toEqual([elS1Id]);
      // Danach ist b1 wieder aussen vor.
      expect((await als(tokenB1).patch(`/aufgaben/${neu.body.id}`, { titel: "Anders" })).status).toBe(403);
    });

    it("wer sich aus einer fremden persönlichen Aufgabe herausnimmt, bekommt 204 und sieht sie nicht mehr", async () => {
      const neu = await als(tokenB1).post("/aufgaben", { titel: "Bitte du", zustaendigIds: [b2Id] });
      const raus = await als(tokenB2).patch(`/aufgaben/${neu.body.id}`, { zustaendigIds: [] });
      expect(raus.status).toBe(204);
      expect(ids((await als(tokenB2).get("/aufgaben")).body)).not.toContain(neu.body.id);
      // Gegenprobe: die Erstellerin sieht sie weiter, jetzt ohne Zustaendige.
      const beiB1 = (await als(tokenB1).get("/aufgaben")).body.find((a: { id: string }) => a.id === neu.body.id);
      expect(beiB1.zustaendige).toEqual([]);
    });

    it("Personen eines anderen Trägers lassen sich nicht eintragen -- weder über HTTP noch direkt in der Datenbank", async () => {
      const res = await als(tokenLeitung).post("/aufgaben", { titel: "x", zustaendigIds: [fremdId] });
      expect(res.status).toBe(404);
      const a = (await als(tokenLeitung).post("/aufgaben", { titel: "y" })).body.id;
      await expect(
        admin.query("INSERT INTO aufgabe_zustaendig (mandant_id, aufgabe_id, benutzer_id) VALUES ($1, $2, $3)", [mandantId, a, fremdId])
      ).rejects.toThrow(/foreign key/i);
      // Gegenprobe: dieselbe Zeile mit einer Person des eigenen Traegers geht.
      await admin.query("INSERT INTO aufgabe_zustaendig (mandant_id, aufgabe_id, benutzer_id) VALUES ($1, $2, $3)", [mandantId, a, b1Id]);
    });
  });

  describe("Klient:in als Bezug", () => {
    it("ist sichtbar für alle, die die Akte sehen, nicht für andere Häuser; Name beim Lesen", async () => {
      const neu = await als(tokenB1).post("/aufgaben", { titel: "Auszug vorbereiten", klientId });
      expect(neu.status).toBe(201);
      expect(neu.body).toMatchObject({ bezug: "klient", klientId, klientName: "Mara Sommer", standortId: standort1Id });
      // Name steht nicht im Text, sondern kommt aus der Akte.
      const { rows } = await admin.query("SELECT titel FROM aufgabe WHERE id = $1", [neu.body.id]);
      expect(rows[0].titel).not.toContain("Sommer");

      expect(ids((await als(tokenElS1).get(`/aufgaben?klientId=${klientId}`)).body)).toContain(neu.body.id);
      expect(ids((await als(tokenB2).get(`/aufgaben?klientId=${klientId}`)).body)).not.toContain(neu.body.id);
    });

    it("wer zuständig ist, aber die Akte nicht sehen darf, sieht die Aufgabe mit Initialen", async () => {
      const neu = await als(tokenLeitung).post("/aufgaben", { titel: "Unterlagen abholen", klientId, zustaendigIds: [b2Id] });
      const beiB2 = (await als(tokenB2).get("/aufgaben?ansicht=meine")).body.find((a: { id: string }) => a.id === neu.body.id);
      expect(beiB2.klientName).toBe("M. S.");
      // Gegenprobe: im eigenen Haus der volle Name.
      const beiB1 = (await als(tokenB1).get(`/aufgaben?klientId=${klientId}`)).body.find((a: { id: string }) => a.id === neu.body.id);
      expect(beiB1.klientName).toBe("Mara Sommer");
    });

    it("eine archivierte Akte bekommt keine neuen Aufgaben", async () => {
      expect((await als(tokenLeitung).post("/aufgaben", { titel: "x", klientId: klientArchivId })).status).toBe(400);
    });

    it("Bezug zur Klient:in ist fest", async () => {
      const neu = await als(tokenLeitung).post("/aufgaben", { titel: "Fest", klientId });
      await expect(admin.query("UPDATE aufgabe SET klient_id = NULL WHERE id = $1", [neu.body.id])).rejects.toThrow(/Bezug/);
    });

    it("mit der Anonymisierung der Akte verschwinden ihre Aufgaben", async () => {
      const k = (
        await admin.query<{ id: string }>(
          `INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt) VALUES ($1, 'Weg', 'Damit', '1990-01-01', $2, 'Amt') RETURNING id`,
          [mandantId, `AZ-${randomUUID().slice(0, 6)}`]
        )
      ).rows[0].id;
      const a = (await als(tokenLeitung).post("/aufgaben", { titel: "Gesundheitsdaten im Freitext", klientId: k })).body.id;
      const andere = (await als(tokenLeitung).post("/aufgaben", { titel: "Bleibt", klientId })).body.id;
      await admin.query(
        "UPDATE klient SET vorname = 'Anonymisiert', nachname = 'Anonymisiert', anonymisiert_am = now(), anonymisiert_von = $2 WHERE id = $1",
        [k, leitungId]
      );
      const { rows } = await admin.query("SELECT id FROM aufgabe WHERE id = ANY($1)", [[a, andere]]);
      expect(ids(rows)).toEqual([andere]);
    });
  });

  describe("Reiter 'Im Team'", () => {
    it("ohne Koordinationsrecht: nur Aufgaben mit Bezug ohne Zuständige; mit Recht auch die der anderen; nie persönliche", async () => {
      const offen = (await als(tokenLeitung).post("/aufgaben", { titel: "Niemand kümmert sich", zimmerId: zimmer1Id })).body.id;
      const vergeben = (await als(tokenLeitung).post("/aufgaben", { titel: "Liegt bei EL", zimmerId: zimmer1Id, zustaendigIds: [elS1Id] })).body.id;
      const privat = (await als(tokenLeitung).post("/aufgaben", { titel: "Privat" })).body.id;

      const b1 = ids((await als(tokenB1).get("/aufgaben?ansicht=team&offen=true")).body);
      expect(b1).toContain(offen);
      expect(b1).not.toContain(vergeben);
      expect(b1).not.toContain(privat);
      // b2 sitzt in einem anderen Haus.
      expect(ids((await als(tokenB2).get("/aufgaben?ansicht=team&offen=true")).body)).not.toContain(offen);

      const leitung = ids((await als(tokenLeitung).get("/aufgaben?ansicht=team&offen=true")).body);
      expect(leitung).toContain(offen);
      expect(leitung).toContain(vergeben);
      expect(leitung).not.toContain(privat);
    });

    it("ohne Zuständige zählt eine Aufgabe bei niemandem", async () => {
      const vorher = (await als(tokenB1).get("/aufgaben/zaehler")).body.aufgaben;
      await als(tokenLeitung).post("/aufgaben", { titel: "Offen fürs Team", zimmerId: zimmer1Id });
      expect((await als(tokenB1).get("/aufgaben/zaehler")).body.aufgaben).toBe(vorher);
    });
  });

  describe("Freigaben", () => {
    async function freigaben(token: string) {
      const res = await als(token).get("/freigaben");
      expect(res.status).toBe(200);
      return res.body as { art: string; id: string; titel: string; meta: string | null }[];
    }

    it("Storno-Antrag: die Leitung sieht ihn, wer gebucht hat nicht; nach der Entscheidung ist er weg", async () => {
      const typ = (await admin.query<{ id: string }>("SELECT id FROM kassenbuchung_typ WHERE mandant_id = $1 LIMIT 1", [mandantId])).rows[0].id;
      const buchung = (
        await admin.query<{ id: string }>(
          `INSERT INTO kassenbuchung (mandant_id, klient_id, datum, betrag_cent, verwendungszweck, typ_id, gebucht_von)
           VALUES ($1, $2, CURRENT_DATE, 1250, 'Falsch', $3, $4) RETURNING id`,
          [mandantId, klientId, typ, elS1Id]
        )
      ).rows[0].id;
      const antrag = (
        await admin.query<{ id: string }>(
          "INSERT INTO kassenbuchung_stornoantrag (mandant_id, kassenbuchung_id, grund, beantragt_von) VALUES ($1, $2, 'Tippfehler', $3) RETURNING id",
          [mandantId, buchung, elS1Id]
        )
      ).rows[0].id;

      const beiLeitung = (await freigaben(tokenLeitung)).find((f) => f.id === antrag);
      expect(beiLeitung).toMatchObject({ art: "storno" });
      expect(beiLeitung!.meta).toContain("Mara Sommer");
      // Vier-Augen: die buchende Leitung entscheidet nicht selbst.
      expect(ids(await freigaben(tokenElS1))).not.toContain(antrag);
      // Ohne Recht keine Freigabe.
      expect(ids(await freigaben(tokenB1))).not.toContain(antrag);

      await admin.query("UPDATE kassenbuchung_stornoantrag SET status = 'abgelehnt', ablehnung_grund = 'nein', entschieden_von = $2, entschieden_am = now() WHERE id = $1", [antrag, leitungId]);
      expect(ids(await freigaben(tokenLeitung))).not.toContain(antrag);
    });

    it("Spartopf und Kapazität: wer beantragt hat, sieht den eigenen Antrag nicht als Freigabe", async () => {
      const sp = (
        await admin.query<{ id: string }>(
          "INSERT INTO spartopf_antrag (mandant_id, klient_id, betrag_cent, anschaffung, zahlungsweg, beantragt_von) VALUES ($1, $2, 5000, 'Winterjacke', 'bar', $3) RETURNING id",
          [mandantId, klientId, elS1Id]
        )
      ).rows[0].id;
      const ka = (
        await admin.query<{ id: string }>(
          "INSERT INTO zimmer_kapazitaetsantrag (mandant_id, zimmer_id, alte_kapazitaet, neue_kapazitaet, beantragt_von) VALUES ($1, $2, 1, 2, $3) RETURNING id",
          [mandantId, zimmer1Id, elS1Id]
        )
      ).rows[0].id;
      const leitung = await freigaben(tokenLeitung);
      expect(leitung.find((f) => f.id === sp)).toMatchObject({ art: "spartopf", titel: "Spartopf: Winterjacke" });
      expect(leitung.find((f) => f.id === ka)).toMatchObject({ art: "kapazitaet" });
      const el = ids(await freigaben(tokenElS1));
      expect(el).not.toContain(sp);
      expect(el).not.toContain(ka);
    });

    it("Vertretung: nur die benannte Vertretung, keine Leitung", async () => {
      const d = (
        await admin.query<{ id: string }>(
          `INSERT INTO delegation (mandant_id, vertretener_benutzer_id, vertreter_benutzer_id, von, bis, status, erstellt_von)
           VALUES ($1, $2, $3, CURRENT_DATE, CURRENT_DATE + 7, 'beantragt', $2) RETURNING id`,
          [mandantId, b2Id, b1Id]
        )
      ).rows[0].id;
      expect((await freigaben(tokenB1)).find((f) => f.id === d)).toMatchObject({ art: "vertretung", titel: "Vertretung für b2 Test übernehmen" });
      expect(ids(await freigaben(tokenLeitung))).not.toContain(d);
    });

    it("die Zahl am Menüpunkt ist eigene offene Aufgaben plus Freigaben -- gegen die Listen gezählt", async () => {
      const zaehler = (await als(tokenLeitung).get("/aufgaben/zaehler")).body;
      const meine = (await als(tokenLeitung).get("/aufgaben?ansicht=meine&offen=true")).body.filter((a: { zustaendige: { id: string }[] }) =>
        a.zustaendige.some((p) => p.id === leitungId)
      );
      expect(zaehler.aufgaben).toBe(meine.length);
      expect(zaehler.freigaben).toBe((await freigaben(tokenLeitung)).length);
      expect(zaehler.freigaben).toBeGreaterThanOrEqual(2);
    });
  });
});
