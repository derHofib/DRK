/**
 * Aufgaben an Einrichtung, Gemeinschaftsraum und Zimmer; Uhrzeit und
 * Wiederholung (Migration 0089).
 *
 * Geprueft wird, was die Erweiterung tragen muss:
 * - Bezug auf genau einer Ebene, Standort bei Raum/Zimmer abgeleitet,
 * - Standort-Schranke fuer Einrichtungs- und Raum-Aufgaben wie bei Zimmern,
 *   mit der Ausnahme "mir zugewiesen" (sonst fehlt sie in "Meine Aufgaben"),
 * - Mandantentrennung ueber HTTP und ueber den zusammengesetzten FK,
 * - die Wiederholungskette: naechster Termin vom Anker aus, nach heute,
 *   kein Abrutschen beim Monatsende.
 */
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as bcrypt from "bcryptjs";
import { Client } from "pg";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { heuteBerlin } from "../src/common/heute";
import { AlteRolle, kontoMitAlterRolle, raeumeKontoMitRolleAuf } from "./support/konto-mit-rolle";

/** Monate addieren mit Kuerzung aufs Monatsende -- wie date + interval in PostgreSQL. */
function plusMonate(iso: string, monate: number): string {
  const [j, m, t] = iso.split("-").map(Number);
  const ziel = new Date(Date.UTC(j, m - 1 + monate, 1));
  const letzter = new Date(Date.UTC(ziel.getUTCFullYear(), ziel.getUTCMonth() + 1, 0)).getUTCDate();
  ziel.setUTCDate(Math.min(t, letzter));
  return ziel.toISOString().slice(0, 10);
}
function plusTage(iso: string, tage: number): string {
  return new Date(Date.parse(`${iso}T12:00:00Z`) + tage * 86_400_000).toISOString().slice(0, 10);
}

describe("Aufgaben an Einrichtung, Raum und Zimmer; Uhrzeit und Wiederholung", () => {
  let app: INestApplication;
  let admin: Client;
  let mandantId: string;
  let mandantBId: string;
  let tokenLeitung: string;
  let tokenBetreuerS1: string;
  let tokenBetreuerS2: string;
  let tokenLeitungB: string;
  let betreuerS1Id: string;
  let betreuerS2Id: string;
  let standort1Id: string;
  let standort2Id: string;
  let standortBId: string;
  let raum1Id: string;
  let zimmer1Id: string;
  const passwort = "correct horse battery staple";
  const heute = heuteBerlin();

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    const suffix = randomUUID().slice(0, 8);
    const passwortHash = await bcrypt.hash(passwort, 4);

    const neuerMandant = async (slug: string) =>
      (await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $1) RETURNING id", [slug])).rows[0].id;
    mandantId = await neuerMandant(`test-aufg-ort-${suffix}`);
    mandantBId = await neuerMandant(`test-aufg-ort-b-${suffix}`);

    const konto = (mId: string, rolle: AlteRolle, praefix: string) =>
      kontoMitAlterRolle(admin, { mandantId: mId, rolle, email: `${praefix}-${suffix}@beispiel.test`, name: `${praefix} Test`, passwortHash });
    await konto(mandantId, "bereichsleitung", "leitung");
    betreuerS1Id = await konto(mandantId, "betreuer", "betreuer-s1");
    betreuerS2Id = await konto(mandantId, "betreuer", "betreuer-s2");
    await konto(mandantBId, "bereichsleitung", "leitung-b");

    const standort = async (mId: string, name: string) =>
      (await admin.query<{ id: string }>("INSERT INTO standort (mandant_id, name, adresse) VALUES ($1, $2, 'Str. 1') RETURNING id", [mId, name])).rows[0].id;
    standort1Id = await standort(mandantId, "Haus Linde");
    standort2Id = await standort(mandantId, "Haus Eiche");
    standortBId = await standort(mandantBId, "Fremdes Haus");
    raum1Id = (
      await admin.query<{ id: string }>("INSERT INTO standort_raum (mandant_id, standort_id, name) VALUES ($1, $2, 'Küche') RETURNING id", [mandantId, standort1Id])
    ).rows[0].id;
    zimmer1Id = (
      await admin.query<{ id: string }>("INSERT INTO zimmer (mandant_id, standort_id, nummer) VALUES ($1, $2, '101') RETURNING id", [mandantId, standort1Id])
    ).rows[0].id;
    await admin.query(
      "INSERT INTO benutzer_standort (mandant_id, benutzer_id, standort_id) VALUES ($1, $2, $3), ($1, $4, $5)",
      [mandantId, betreuerS1Id, standort1Id, betreuerS2Id, standort2Id]
    );

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    const login = async (slug: string, email: string) =>
      (await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: slug, email, passwort })).body.accessToken as string;
    tokenLeitung = await login(`test-aufg-ort-${suffix}`, `leitung-${suffix}@beispiel.test`);
    tokenBetreuerS1 = await login(`test-aufg-ort-${suffix}`, `betreuer-s1-${suffix}@beispiel.test`);
    tokenBetreuerS2 = await login(`test-aufg-ort-${suffix}`, `betreuer-s2-${suffix}@beispiel.test`);
    tokenLeitungB = await login(`test-aufg-ort-b-${suffix}`, `leitung-b-${suffix}@beispiel.test`);
  });

  afterAll(async () => {
    try {
      await raeumeKontoMitRolleAuf(admin, mandantId);
      await raeumeKontoMitRolleAuf(admin, mandantBId);
      await admin.query("DELETE FROM aufgabe WHERE mandant_id IN ($1, $2)", [mandantId, mandantBId]);
      await admin.query("DELETE FROM zimmer WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM standort_raum WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM benutzer_standort WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM standort WHERE mandant_id IN ($1, $2)", [mandantId, mandantBId]);
      await admin.query("DELETE FROM benutzer WHERE mandant_id IN ($1, $2)", [mandantId, mandantBId]);
      await admin.query("DELETE FROM kassenbuchung_typ WHERE mandant_id IN ($1, $2)", [mandantId, mandantBId]);
      await admin.query("DELETE FROM mandant WHERE id IN ($1, $2)", [mandantId, mandantBId]);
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

  describe("Bezug", () => {
    it("Einrichtungs-Aufgabe: bezug 'einrichtung', Standortname gesetzt", async () => {
      const res = await als(tokenLeitung).post("/aufgaben", { titel: "Brandschutzbegehung", standortId: standort1Id });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ bezug: "einrichtung", standortId: standort1Id, standortName: "Haus Linde", zimmerId: null, raumId: null });
    });

    it("Raum-Aufgabe: Standort wird über den Raum abgeleitet", async () => {
      const res = await als(tokenBetreuerS1).post("/aufgaben", { titel: "Herd defekt", raumId: raum1Id });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ bezug: "raum", raumName: "Küche", standortId: standort1Id, standortName: "Haus Linde" });
    });

    it("zwei Bezüge zugleich -> 400", async () => {
      const res = await als(tokenLeitung).post("/aufgaben", { titel: "x", standortId: standort1Id, zimmerId: zimmer1Id });
      expect(res.status).toBe(400);
    });

    it("die Datenbank lässt auch ohne Service keine zwei Bezüge zu", async () => {
      await expect(
        admin.query(
          "INSERT INTO aufgabe (mandant_id, titel, standort_id, raum_id, erstellt_von) VALUES ($1, 'x', $2, $3, $4)",
          [mandantId, standort1Id, raum1Id, betreuerS1Id]
        )
      ).rejects.toThrow(/aufgabe_ein_bezug/);
    });

    it("der Bezug lässt sich nachträglich nicht umhängen", async () => {
      const res = await als(tokenLeitung).post("/aufgaben", { titel: "Umhängen", standortId: standort1Id });
      await expect(admin.query("UPDATE aufgabe SET standort_id = $1 WHERE id = $2", [standort2Id, res.body.id])).rejects.toThrow(
        /Bezug einer Aufgabe/
      );
    });

    it("standortId-Filter liefert alle Ebenen einer Einrichtung, nicht die der anderen", async () => {
      await als(tokenLeitung).post("/aufgaben", { titel: "Zimmer 101 streichen", zimmerId: zimmer1Id });
      await als(tokenLeitung).post("/aufgaben", { titel: "Eiche: Garten", standortId: standort2Id });
      const res = await als(tokenLeitung).get(`/aufgaben?standortId=${standort1Id}&offen=true`);
      expect(res.status).toBe(200);
      const bezuege = new Set(res.body.map((a: { bezug: string }) => a.bezug));
      expect(bezuege).toEqual(new Set(["einrichtung", "raum", "zimmer"]));
      expect(res.body.every((a: { standortId: string }) => a.standortId === standort1Id)).toBe(true);
    });

    it("ungültige standortId im Filter -> 400 statt 500", async () => {
      expect((await als(tokenLeitung).get("/aufgaben?standortId=kaputt")).status).toBe(400);
    });
  });

  describe("Standort-Schranke", () => {
    it("Betreuer:in aus Haus Eiche darf in Haus Linde nichts anlegen", async () => {
      expect((await als(tokenBetreuerS2).post("/aufgaben", { titel: "x", standortId: standort1Id })).status).toBe(404);
      expect((await als(tokenBetreuerS2).post("/aufgaben", { titel: "x", raumId: raum1Id })).status).toBe(404);
    });

    it("…und sieht die Aufgaben von Haus Linde nicht; Gegenprobe: Betreuer:in aus Haus Linde sieht sie", async () => {
      const titelS2 = (await als(tokenBetreuerS2).get("/aufgaben?offen=true")).body.map((a: { titel: string }) => a.titel);
      expect(titelS2).not.toContain("Brandschutzbegehung");
      expect(titelS2).not.toContain("Herd defekt");
      expect(titelS2).toContain("Eiche: Garten");
      const titelS1 = (await als(tokenBetreuerS1).get("/aufgaben?offen=true")).body.map((a: { titel: string }) => a.titel);
      expect(titelS1).toContain("Brandschutzbegehung");
      expect(titelS1).toContain("Herd defekt");
      expect(titelS1).not.toContain("Eiche: Garten");
    });

    it("eine mir zugewiesene Aufgabe einer fremden Einrichtung steht in 'Meine Aufgaben' und lässt sich erledigen", async () => {
      const neu = await als(tokenLeitung).post("/aufgaben", { titel: "Schlüssel abholen", standortId: standort1Id, zustaendigIds: [betreuerS2Id] });
      expect(neu.status).toBe(201);
      const meine = await als(tokenBetreuerS2).get("/aufgaben?ansicht=meine&offen=true");
      expect(meine.body.map((a: { id: string }) => a.id)).toContain(neu.body.id);
      const anzahl = await als(tokenBetreuerS2).get("/aufgaben/anzahl-offen");
      expect(anzahl.body.eigene).toBeGreaterThanOrEqual(1);
      const dashboard = await als(tokenBetreuerS2).get("/dashboard");
      expect(dashboard.body.meineOffenenAufgaben).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: neu.body.id, bezug: "einrichtung", standortName: "Haus Linde" })])
      );
      const erledigt = await als(tokenBetreuerS2).patch(`/aufgaben/${neu.body.id}/erledigen`);
      expect(erledigt.status).toBe(200);
    });

    it("unzugewiesene Einrichtungs-Aufgaben stehen auf der Heute-Ansicht der Einrichtung, nicht bei Fremden", async () => {
      const linde = (await als(tokenBetreuerS1).get("/dashboard")).body.unzugewieseneZimmeraufgaben.map((a: { titel: string }) => a.titel);
      expect(linde).toEqual(expect.arrayContaining(["Brandschutzbegehung", "Herd defekt"]));
      const eiche = (await als(tokenBetreuerS2).get("/dashboard")).body.unzugewieseneZimmeraufgaben.map((a: { titel: string }) => a.titel);
      expect(eiche).not.toContain("Brandschutzbegehung");
    });
  });

  describe("Mandantentrennung", () => {
    it("Einrichtung eines anderen Trägers -> 404, und die Liste bleibt leer", async () => {
      expect((await als(tokenLeitung).post("/aufgaben", { titel: "x", standortId: standortBId })).status).toBe(404);
      const fremd = await als(tokenLeitungB).get(`/aufgaben?standortId=${standort1Id}`);
      expect(fremd.status).toBe(200);
      expect(fremd.body).toEqual([]);
    });

    it("der zusammengesetzte FK verhindert eine Aufgabe, die auf die Einrichtung eines anderen Trägers zeigt", async () => {
      await expect(
        admin.query("INSERT INTO aufgabe (mandant_id, titel, standort_id, erstellt_von) VALUES ($1, 'x', $2, $3)", [
          mandantId,
          standortBId,
          betreuerS1Id,
        ])
      ).rejects.toThrow(/aufgabe_standort_fk/);
    });
  });

  describe("Uhrzeit und Wiederholung", () => {
    it("Uhrzeit oder Wiederholung ohne Datum -> 400", async () => {
      expect((await als(tokenLeitung).post("/aufgaben", { titel: "x", faelligUm: "09:00" })).status).toBe(400);
      expect((await als(tokenLeitung).post("/aufgaben", { titel: "x", wiederholung: "taeglich" })).status).toBe(400);
      expect((await als(tokenLeitung).post("/aufgaben", { titel: "x", faelligAm: heute, faelligUm: "25:00" })).status).toBe(400);
    });

    it("Uhrzeit wird gespeichert und fällt weg, wenn das Datum entfernt wird", async () => {
      const neu = await als(tokenLeitung).post("/aufgaben", { titel: "Medikamente stellen", faelligAm: heute, faelligUm: "08:30" });
      expect(neu.body.faelligUm).toBe("08:30");
      const ohne = await als(tokenLeitung).patch(`/aufgaben/${neu.body.id}`, { faelligAm: null });
      expect(ohne.status).toBe(200);
      expect(ohne.body).toMatchObject({ faelligAm: null, faelligUm: null });
    });

    it("wöchentlich, drei Wochen zu spät erledigt: genau EINE neue Aufgabe, nächster Termin nach heute im Wochenrhythmus", async () => {
      const start = plusTage(heute, -21);
      const neu = await als(tokenBetreuerS1).post("/aufgaben", {
        titel: "Kühlschrank reinigen",
        raumId: raum1Id,
        faelligAm: start,
        faelligUm: "10:00",
        wiederholung: "woechentlich",
        zustaendigIds: [betreuerS1Id],
      });
      expect(neu.status).toBe(201);
      expect((await als(tokenBetreuerS1).patch(`/aufgaben/${neu.body.id}/erledigen`)).status).toBe(200);

      const offen = (await als(tokenBetreuerS1).get(`/aufgaben?offen=true&standortId=${standort1Id}`)).body.filter(
        (a: { titel: string }) => a.titel === "Kühlschrank reinigen"
      );
      expect(offen).toHaveLength(1);
      expect(offen[0]).toMatchObject({
        faelligAm: plusTage(heute, 7),
        faelligUm: "10:00",
        wiederholung: "woechentlich",
        bezug: "raum",
      });
      // Die Zustaendigen wandern mit in die naechste Aufgabe der Reihe.
      expect(offen[0].zustaendige.map((p: { id: string }) => p.id)).toEqual([betreuerS1Id]);
      // Doppeltes Erledigen der alten Instanz legt keine zweite Nachfolgerin an.
      expect((await als(tokenBetreuerS1).patch(`/aufgaben/${neu.body.id}/erledigen`)).status).toBe(409);
    });

    it("monatlich ab dem 31.: kein Abrutschen über einen kurzen Monat (Anker statt Vorgänger-Datum)", async () => {
      const anker = `${Number(heute.slice(0, 4)) - 1}-01-31`;
      const neu = await als(tokenLeitung).post("/aufgaben", { titel: "Monatsabschluss Haus", standortId: standort1Id, faelligAm: anker, wiederholung: "monatlich" });
      await als(tokenLeitung).patch(`/aufgaben/${neu.body.id}/erledigen`);

      let k = 1;
      while (plusMonate(anker, k) <= heute) k++;
      const erwartet1 = plusMonate(anker, k);
      const erwartet2 = plusMonate(anker, k + 1);

      const finde = async () =>
        (await als(tokenLeitung).get(`/aufgaben?offen=true&standortId=${standort1Id}`)).body.find(
          (a: { titel: string }) => a.titel === "Monatsabschluss Haus"
        );
      const zweite = await finde();
      expect(zweite.faelligAm).toBe(erwartet1);
      // Die zweite liegt in der Zukunft: vorzeitig erledigt -> ein Schritt weiter.
      await als(tokenLeitung).patch(`/aufgaben/${zweite.id}/erledigen`);
      expect((await finde()).faelligAm).toBe(erwartet2);
    });

    it("Wiederholung entfernen beendet die Reihe", async () => {
      const neu = await als(tokenLeitung).post("/aufgaben", { titel: "Einmalig gemacht", faelligAm: heute, wiederholung: "taeglich" });
      const geaendert = await als(tokenLeitung).patch(`/aufgaben/${neu.body.id}`, { wiederholung: null });
      expect(geaendert.body.wiederholung).toBeNull();
      await als(tokenLeitung).patch(`/aufgaben/${neu.body.id}/erledigen`);
      const offen = (await als(tokenLeitung).get("/aufgaben?offen=true&ansicht=meine")).body.filter(
        (a: { titel: string }) => a.titel === "Einmalig gemacht"
      );
      expect(offen).toHaveLength(0);
    });

    it("persönliche wiederkehrende Aufgabe bleibt persönlich und für andere unsichtbar", async () => {
      const neu = await als(tokenBetreuerS1).post("/aufgaben", { titel: "Mein Wochenplan", faelligAm: heute, wiederholung: "woechentlich" });
      await als(tokenBetreuerS1).patch(`/aufgaben/${neu.body.id}/erledigen`);
      const meine = (await als(tokenBetreuerS1).get("/aufgaben?offen=true&ansicht=meine")).body.filter(
        (a: { titel: string }) => a.titel === "Mein Wochenplan"
      );
      expect(meine).toHaveLength(1);
      expect(meine[0].bezug).toBe("persoenlich");
      const leitung = (await als(tokenLeitung).get("/aufgaben?offen=true")).body.map((a: { titel: string }) => a.titel);
      expect(leitung).not.toContain("Mein Wochenplan");
    });
  });
});
