/**
 * Aufgaben nach Regeln, Stufe 2 (Migration 0097):
 * - nur Traegerebene verwaltet Regeln (Recht aufgaben/regeln-verwalten),
 * - "Auszug geplant am" loest die Regel sofort aus; ein zweiter Lauf legt
 *   nichts doppelt an,
 * - verschobener Stichtag: die Frist wandert mit, keine neue Aufgabe,
 * - neue Bezugsbetreuung: die Aufgabe wandert mit (gehoert der Rolle),
 * - zurueckgenommen: offene Aufgabe entfaellt von selbst,
 * - gemeinsam vs. je Person, Schritte abhaken, Platzhalter mit Initialen,
 * - Probelauf zeigt dasselbe wie der Lauf,
 * - Regel mit Faellen laesst sich nicht loeschen,
 * - App-Rolle darf keine Faelle schreiben und keinen fremden Traeger
 *   anstossen (je mit Gegenprobe), Mandantentrennung ueber HTTP und FK.
 */
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as bcrypt from "bcryptjs";
import { Client } from "pg";
import request from "supertest";
import { AUFGABE_REGEL_VORLAGEN, type AufgabeRegelEingabe } from "@zimmerakte/shared";
import { AppModule } from "../src/app.module";
import { AufgabeRegelLaufService } from "../src/aufgaben/aufgabe-regel-lauf.service";
import { kontoMitAlterRolle, raeumeKontoMitRolleAuf } from "./support/konto-mit-rolle";

describe("Aufgaben nach Regeln", () => {
  let app: INestApplication;
  let admin: Client;
  let lauf: AufgabeRegelLaufService;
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
  let tokenFremd: string;
  let standort1Id: string;
  let zimmer1Id: string;
  let maraId: string;
  let maraBelegungId: string;
  let jonasBelegungId: string;
  let regelId: string;
  const passwort = "correct horse battery staple";

  const dauerauftraege = (): AufgabeRegelEingabe => ({
    ...AUFGABE_REGEL_VORLAGEN.find((v) => v.schluessel === "auszug-dauerauftraege")!.eingabe,
  });

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    const suffix = randomUUID().slice(0, 8);
    const passwortHash = await bcrypt.hash(passwort, 4);
    const neuerMandant = async (slug: string) =>
      (await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $1) RETURNING id", [slug])).rows[0].id;
    mandantId = await neuerMandant(`test-aufg-regel-${suffix}`);
    mandantBId = await neuerMandant(`test-aufg-regel-b-${suffix}`);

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
      await admin.query<{ id: string }>("INSERT INTO zimmer (mandant_id, standort_id, nummer, kapazitaet) VALUES ($1, $2, '101', 3) RETURNING id", [mandantId, standort1Id])
    ).rows[0].id;
    await admin.query(
      "INSERT INTO benutzer_standort (mandant_id, benutzer_id, standort_id) VALUES ($1, $2, $3), ($1, $4, $3), ($1, $5, $6)",
      [mandantId, elS1Id, standort1Id, b1Id, b2Id, standort2Id]
    );

    // Einrichtungsleitung am Einrichtungsknoten -- so findet sie die Regel
    // (aufgabe_leitung, wie leitungFuerStandort()).
    const { rows: einheit } = await admin.query<{ id: string }>("SELECT id FROM org_unit WHERE standort_id = $1", [standort1Id]);
    const { rows: elTyp } = await admin.query<{ account_typ_id: string }>(
      "SELECT account_typ_id FROM org_position WHERE mandant_id = $1 AND titel = 'Einrichtungsleitung (Testkonto)'",
      [mandantId]
    );
    const { rows: elPos } = await admin.query<{ id: string }>(
      "INSERT INTO org_position (mandant_id, org_unit_id, account_typ_id, titel) VALUES ($1, $2, $3, 'Einrichtungsleitung') RETURNING id",
      [mandantId, einheit[0].id, elTyp[0].account_typ_id]
    );
    await admin.query("INSERT INTO org_position_besetzung (mandant_id, position_id, benutzer_id) VALUES ($1, $2, $3)", [mandantId, elPos[0].id, elS1Id]);

    const klient = async (vorname: string, nachname: string) =>
      (
        await admin.query<{ id: string }>(
          `INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt) VALUES ($1, $2, $3, '1990-01-01', $4, 'Amt') RETURNING id`,
          [mandantId, vorname, nachname, `AZ-${randomUUID().slice(0, 6)}`]
        )
      ).rows[0].id;
    maraId = await klient("Mara", "Sommer");
    const jonasId = await klient("Jonas", "Weber");
    const belegung = async (klientId: string) =>
      (
        await admin.query<{ id: string }>(
          "INSERT INTO belegung (mandant_id, zimmer_id, klient_id, einzug) VALUES ($1, $2, $3, '2025-01-01') RETURNING id",
          [mandantId, zimmer1Id, klientId]
        )
      ).rows[0].id;
    maraBelegungId = await belegung(maraId);
    jonasBelegungId = await belegung(jonasId);
    await admin.query("INSERT INTO klient_stammdaten (mandant_id, klient_id, bezugsbetreuer_id) VALUES ($1, $2, $3)", [mandantId, maraId, b1Id]);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    lauf = app.get(AufgabeRegelLaufService);
    const login = async (slug: string, email: string) =>
      (await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: slug, email, passwort })).body.accessToken as string;
    tokenLeitung = await login(`test-aufg-regel-${suffix}`, `leitung-${suffix}@beispiel.test`);
    tokenElS1 = await login(`test-aufg-regel-${suffix}`, `el-s1-${suffix}@beispiel.test`);
    tokenB1 = await login(`test-aufg-regel-${suffix}`, `b1-${suffix}@beispiel.test`);
    tokenB2 = await login(`test-aufg-regel-${suffix}`, `b2-${suffix}@beispiel.test`);
    tokenFremd = await login(`test-aufg-regel-b-${suffix}`, `fremd-${suffix}@beispiel.test`);
  });

  afterAll(async () => {
    try {
      for (const m of [mandantId, mandantBId]) {
        await admin.query("DELETE FROM aufgabe WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM aufgabe_regel_fall WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM aufgabe_regel WHERE mandant_id = $1", [m]);
        await raeumeKontoMitRolleAuf(admin, m);
        await admin.query("DELETE FROM klient_stammdaten WHERE mandant_id = $1", [m]);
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
    const mit = (r: request.Test) => r.set("Authorization", `Bearer ${token}`);
    return {
      post: (pfad: string, body: object = {}) => mit(request(http).post(pfad)).send(body),
      put: (pfad: string, body: object = {}) => mit(request(http).put(pfad)).send(body),
      patch: (pfad: string, body: object = {}) => mit(request(http).patch(pfad)).send(body),
      get: (pfad: string) => mit(request(http).get(pfad)),
      delete: (pfad: string) => mit(request(http).delete(pfad)),
    };
  }

  /** Tag relativ zu heute, wie die Datenbank ihn rechnet (CURRENT_DATE). */
  async function tag(n: number): Promise<string> {
    return (await admin.query<{ t: string }>("SELECT (CURRENT_DATE + $1::int)::text AS t", [n])).rows[0].t;
  }
  async function regelAufgaben(id: string) {
    return (
      await admin.query<{ id: string; faellig_am: string; erledigt_am: Date | null; entfallen_am: Date | null }>(
        "SELECT id, faellig_am::text, erledigt_am, entfallen_am FROM aufgabe WHERE regel_id = $1 ORDER BY erstellt_am",
        [id]
      )
    ).rows;
  }
  async function zustaendige(aufgabeId: string) {
    return (
      await admin.query<{ benutzer_id: string }>("SELECT benutzer_id FROM aufgabe_zustaendig WHERE aufgabe_id = $1", [aufgabeId])
    ).rows
      .map((r) => r.benutzer_id)
      .sort();
  }

  /** Direkt als App-Rolle mit gesetztem Kontext -- prueft Rechte und Policy selbst. */
  async function alsAppRolle(mId: string, benutzerId: string, sql: string, params: unknown[] = []) {
    const c = new Client({ connectionString: process.env.APP_DATABASE_URL });
    await c.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.mandant_id', $1, true), set_config('app.benutzer_id', $2, true)", [mId, benutzerId]);
      return (await c.query(sql, params)).rows;
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      await c.end();
    }
  }

  it("nur Geschäftsführung und Bereichsleitung verwalten Regeln", async () => {
    expect((await als(tokenB1).get("/aufgaben-regeln")).status).toBe(403);
    expect((await als(tokenElS1).get("/aufgaben-regeln")).status).toBe(403);
    expect((await als(tokenElS1).post("/aufgaben-regeln", dauerauftraege())).status).toBe(403);
    // Gegenprobe: dieselbe Anfrage mit Leitung geht durch.
    const res = await als(tokenLeitung).get("/aufgaben-regeln");
    expect(res.status).toBe(200);
    // Seit Migration 0098 hat jeder Träger die beiden festen Erinnerungen als Regeln.
    expect(res.body.map((r: { vorlage: string }) => r.vorlage).sort()).toEqual(["kostenuebernahme-erinnerung", "vereinbarung-erinnerung"]);
  });

  it("Vorlagen starten ausgeschaltet; Eingaben werden geprüft", async () => {
    const vorlagen = await als(tokenLeitung).get("/aufgaben-regeln/vorlagen");
    expect(vorlagen.body.length).toBeGreaterThanOrEqual(5);

    const ohnePerson = await als(tokenLeitung).post("/aufgaben-regeln", { ...dauerauftraege(), empfaenger: ["person"], empfaengerBenutzerId: null });
    expect(ohnePerson.status).toBe(400);
    const keineEinrichtung = await als(tokenLeitung).post("/aufgaben-regeln", { ...dauerauftraege(), alleStandorte: false, standortIds: [] });
    expect(keineEinrichtung.status).toBe(400);
    const unbekannt = await als(tokenLeitung).post("/aufgaben-regeln", { ...dauerauftraege(), ausloeser: "mondphase" });
    expect(unbekannt.status).toBe(400);

    const res = await als(tokenLeitung).post("/aufgaben-regeln", { ...dauerauftraege(), vorlage: "auszug-dauerauftraege" });
    expect(res.status).toBe(201);
    expect(res.body.aktiv).toBe(false);
    expect(res.body.vorlage).toBe("auszug-dauerauftraege");
    expect(res.body.schritte).toHaveLength(3);
    regelId = res.body.id;
  });

  it("ausgeschaltet legt nichts an; eingeschaltet entsteht die Aufgabe sofort beim Eintragen des Auszugs", async () => {
    const auszug = await tag(20);
    expect((await als(tokenB1).patch(`/belegungen/${maraBelegungId}/auszug-geplant`, { auszugGeplant: auszug })).status).toBe(200);
    await lauf.anwenden();
    expect(await regelAufgaben(regelId)).toHaveLength(0);

    const an = await als(tokenLeitung).patch(`/aufgaben-regeln/${regelId}/aktiv`, { aktiv: true });
    expect(an.status).toBe(200);
    expect(an.body.aktiv).toBe(true);
    // Einschalten laeuft sofort: Auszug in 20 Tagen, Regel "1 Monat vor" ist
    // schon faellig -> nachgeholt.
    const aufgaben = await regelAufgaben(regelId);
    expect(aufgaben).toHaveLength(1);
    expect(aufgaben[0].faellig_am).toBe(await tag(20 - 14));
    expect(await zustaendige(aufgaben[0].id)).toEqual([b1Id, elS1Id].sort());

    // Zweiter und dritter Lauf: keine zweite Aufgabe (ein Fall je Regel).
    await lauf.anwenden();
    await lauf.anwenden();
    expect(await regelAufgaben(regelId)).toHaveLength(1);

    const liste = await als(tokenLeitung).get("/aufgaben-regeln");
    expect(liste.body.find((r: { id: string }) => r.id === regelId)).toMatchObject({ id: regelId, faelle: 1, offeneAufgaben: 1, erledigteAufgaben: 0 });
  });

  it("Platzhalter beim Lesen: Name, Datum und Einrichtung, gespeichert bleibt der Platzhalter", async () => {
    const [aufgabe] = await regelAufgaben(regelId);
    const leitung = await als(tokenLeitung).get(`/aufgaben?klientId=${maraId}`);
    const eintrag = leitung.body.find((a: { id: string }) => a.id === aufgabe.id);
    expect(eintrag.titel).toBe("Daueraufträge stoppen: Mara Sommer");
    expect(eintrag.beschreibung).toContain(`zieht am ${(await tag(20)).split("-").reverse().join(".")} aus (Haus Linde)`);
    expect(eintrag.regelName).toBe("Auszug: Daueraufträge stoppen");
    expect(eintrag.erstelltVon).toBeNull();
    expect(eintrag.schritte.map((s: { text: string }) => s.text)).toEqual(dauerauftraege().schritte);
    // Gespeichert bleibt der Platzhalter (CLAUDE.md Regel 6).
    const { rows } = await admin.query("SELECT titel FROM aufgabe WHERE id = $1", [aufgabe.id]);
    expect(rows[0].titel).toBe("Daueraufträge stoppen: {klient}");
  });

  it("verschobener Auszug: Frist wandert mit, keine neue Aufgabe", async () => {
    const neu = await tag(25);
    await als(tokenB1).patch(`/belegungen/${maraBelegungId}/auszug-geplant`, { auszugGeplant: neu });
    const aufgaben = await regelAufgaben(regelId);
    expect(aufgaben).toHaveLength(1);
    expect(aufgaben[0].faellig_am).toBe(await tag(25 - 14));
  });

  it("geplanter Auszug vor dem Einzug wird abgelehnt", async () => {
    const res = await als(tokenB1).patch(`/belegungen/${maraBelegungId}/auszug-geplant`, { auszugGeplant: "2024-01-01" });
    expect(res.status).toBe(400);
  });

  it("neue Bezugsbetreuung: die offene Aufgabe wandert mit, wer sich selbst dazunimmt, bleibt", async () => {
    const [aufgabe] = await regelAufgaben(regelId);
    // Leitung nimmt sich selbst dazu (ohne Herkunft) -- bleibt beim Wechsel.
    await admin.query("INSERT INTO aufgabe_zustaendig (mandant_id, aufgabe_id, benutzer_id) VALUES ($1, $2, $3)", [mandantId, aufgabe.id, leitungId]);
    await admin.query("UPDATE klient_stammdaten SET bezugsbetreuer_id = $1 WHERE klient_id = $2", [b2Id, maraId]);
    await lauf.anwenden();
    expect(await zustaendige(aufgabe.id)).toEqual([b2Id, elS1Id, leitungId].sort());
  });

  it("Schritte abhaken: zuständige Person ja, frühere Bezugsbetreuung nicht mehr", async () => {
    const [aufgabe] = await regelAufgaben(regelId);
    const vorher = await als(tokenB2).get(`/aufgaben?ansicht=meine`);
    const eintrag = vorher.body.find((a: { id: string }) => a.id === aufgabe.id);
    // b2 arbeitet in Haus Eiche, ist aber jetzt Bezugsbetreuerin: die Akte
    // ist erlaubt, also der volle Name (Initialen nur ohne Aktenzugriff).
    expect(eintrag.titel).toBe("Daueraufträge stoppen: Mara Sommer");
    const schrittId = eintrag.schritte[0].id;

    // b1 sieht die Aufgabe (Haus Linde), ist aber nicht mehr zustaendig.
    expect((await als(tokenB1).patch(`/aufgaben/${aufgabe.id}/schritte/${schrittId}`, { erledigt: true })).status).toBe(403);
    const res = await als(tokenB2).patch(`/aufgaben/${aufgabe.id}/schritte/${schrittId}`, { erledigt: true });
    expect(res.status).toBe(200);
    expect(res.body.schritte[0]).toMatchObject({ erledigtVonName: "b2 Test" });
    expect(res.body.schritte[0].erledigtAm).toBeTruthy();
    expect(res.body.schritte[1].erledigtAm).toBeNull();
    expect((await als(tokenB2).patch(`/aufgaben/${aufgabe.id}/schritte/${randomUUID()}`, { erledigt: true })).status).toBe(404);
    expect((await als(tokenB2).patch(`/aufgaben/${aufgabe.id}/schritte/${schrittId}`, { erledigt: "ja" })).status).toBe(400);
  });

  it("Probelauf: angelegt, später und heute -- dieselbe Rechnung wie der Lauf", async () => {
    await als(tokenB1).patch(`/belegungen/${jonasBelegungId}/auszug-geplant`, { auszugGeplant: await tag(90) });
    const mitRegel = await als(tokenLeitung).post("/aufgaben-regeln/probelauf", { regel: dauerauftraege(), regelId });
    expect(mitRegel.status).toBe(200);
    const status = Object.fromEntries(mitRegel.body.faelle.map((f: { klientName: string; status: string }) => [f.klientName, f.status]));
    expect(status).toEqual({ "Mara Sommer": "angelegt", "Jonas Weber": "spaeter" });
    const jonas = mitRegel.body.faelle.find((f: { klientName: string }) => f.klientName === "Jonas Weber");
    expect(jonas.ausloese).toBe((await admin.query("SELECT ((CURRENT_DATE + 90) - interval '1 month')::date::text AS t")).rows[0].t);
    // Jonas hat keine Bezugsbetreuung: Rueckfall auf die Einrichtungsleitung.
    expect(jonas.empfaengerNamen).toEqual(["el-s1 Test"]);

    // Ohne gespeicherte Regel: Mara waere heute dran.
    const ohne = await als(tokenLeitung).post("/aufgaben-regeln/probelauf", { regel: dauerauftraege() });
    expect(ohne.body.faelle.find((f: { klientName: string }) => f.klientName === "Mara Sommer").status).toBe("heute");
    expect((await als(tokenB1).post("/aufgaben-regeln/probelauf", { regel: dauerauftraege() })).status).toBe(403);

    // Der Lauf legt fuer Jonas noch nichts an.
    await lauf.anwenden();
    expect(await regelAufgaben(regelId)).toHaveLength(1);
  });

  it("Akte zeigt, was von selbst kommt -- nur wer die Akte sehen darf", async () => {
    const jonasId = (await admin.query("SELECT klient_id FROM belegung WHERE id = $1", [jonasBelegungId])).rows[0].klient_id;
    const res = await als(tokenB1).get(`/aufgaben-regeln/fuer-klient/${jonasId}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([
      expect.objectContaining({ regelId, status: "spaeter", abstandText: "1 Monat vor dem geplanten Auszug", stichtag: await tag(90), empfaengerNamen: ["el-s1 Test"] }),
    ]);
    const mara = await als(tokenB1).get(`/aufgaben-regeln/fuer-klient/${maraId}`);
    expect(mara.body[0]).toMatchObject({ status: "offen", gemeinsam: true });
    // b2 arbeitet in Haus Eiche und betreut Jonas nicht: keine Auskunft.
    expect((await als(tokenB2).get(`/aufgaben-regeln/fuer-klient/${jonasId}`)).status).toBe(404);
    expect((await als(tokenFremd).get(`/aufgaben-regeln/fuer-klient/${jonasId}`)).status).toBe(404);
  });

  it("Auszug zurückgenommen: offene Aufgabe entfällt von selbst", async () => {
    await als(tokenB1).patch(`/belegungen/${maraBelegungId}/auszug-geplant`, { auszugGeplant: null });
    const [aufgabe] = await regelAufgaben(regelId);
    expect(aufgabe.entfallen_am).not.toBeNull();
    expect(aufgabe.erledigt_am).not.toBeNull();
    const eintrag = (await als(tokenLeitung).get(`/aufgaben?klientId=${maraId}&offen=false`)).body.find((a: { id: string }) => a.id === aufgabe.id);
    expect(eintrag.entfallenAm).toBeTruthy();
    expect(eintrag.erledigtVonName).toBeNull();
    // Schritte einer erledigten Aufgabe sind zu.
    expect((await als(tokenLeitung).patch(`/aufgaben/${aufgabe.id}/schritte/${eintrag.schritte[1].id}`, { erledigt: true })).status).toBe(409);
  });

  it("je Person: zwei eigene Aufgaben; Einzüge vor dem Einschalten werden nicht nachgeholt", async () => {
    const einzug = AUFGABE_REGEL_VORLAGEN.find((v) => v.schluessel === "einzug")!.eingabe;
    const res = await als(tokenLeitung).post("/aufgaben-regeln", { ...einzug, empfaenger: ["bezugsbetreuung", "einrichtungsleitung"], jePerson: true });
    const einzugRegelId = res.body.id;
    await als(tokenLeitung).patch(`/aufgaben-regeln/${einzugRegelId}/aktiv`, { aktiv: true });
    // Mara und Jonas sind 2025 eingezogen: nichts.
    expect(await regelAufgaben(einzugRegelId)).toHaveLength(0);

    const lenaId = (
      await admin.query<{ id: string }>(
        "INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt) VALUES ($1, 'Lena', 'Hof', '1995-05-05', $2, 'Amt') RETURNING id",
        [mandantId, `AZ-${randomUUID().slice(0, 6)}`]
      )
    ).rows[0].id;
    await admin.query("INSERT INTO klient_stammdaten (mandant_id, klient_id, bezugsbetreuer_id) VALUES ($1, $2, $3)", [mandantId, lenaId, b1Id]);
    await admin.query("INSERT INTO belegung (mandant_id, zimmer_id, klient_id, einzug) VALUES ($1, $2, $3, CURRENT_DATE)", [mandantId, zimmer1Id, lenaId]);
    await lauf.anwenden();
    const aufgaben = await regelAufgaben(einzugRegelId);
    expect(aufgaben).toHaveLength(2);
    const je = await Promise.all(aufgaben.map((a) => zustaendige(a.id)));
    expect(je.sort()).toEqual([[b1Id], [elS1Id]].sort());
    const { rows } = await admin.query("SELECT count(*)::int AS n FROM aufgabe_schritt WHERE aufgabe_id = ANY($1)", [aufgaben.map((a) => a.id)]);
    expect(rows[0].n).toBe(einzug.schritte.length * 2);
  });

  it("Regel mit angelegten Aufgaben lässt sich nicht löschen, eine ohne schon", async () => {
    expect((await als(tokenLeitung).delete(`/aufgaben-regeln/${regelId}`)).status).toBe(409);
    const leer = await als(tokenLeitung).post("/aufgaben-regeln", dauerauftraege());
    expect((await als(tokenLeitung).delete(`/aufgaben-regeln/${leer.body.id}`)).status).toBe(204);
    // Ausschalten geht immer.
    expect((await als(tokenLeitung).patch(`/aufgaben-regeln/${regelId}/aktiv`, { aktiv: false })).body.aktiv).toBe(false);
  });

  it("App-Rolle darf keine Fälle schreiben und nur den eigenen Träger anstoßen", async () => {
    const fall = (await admin.query("SELECT id FROM aufgabe_regel_fall WHERE regel_id = $1", [regelId])).rows[0].id;
    // Gegenprobe: lesen darf sie.
    expect(await alsAppRolle(mandantId, leitungId, "SELECT id FROM aufgabe_regel_fall WHERE id = $1", [fall])).toHaveLength(1);
    await expect(alsAppRolle(mandantId, leitungId, "DELETE FROM aufgabe_regel_fall WHERE id = $1", [fall])).rejects.toMatchObject({ code: "42501" });
    await expect(
      alsAppRolle(mandantId, leitungId, "INSERT INTO aufgabe_regel_fall (mandant_id, regel_id, fall_schluessel, stichtag) VALUES ($1, $2, 'x', CURRENT_DATE)", [mandantId, regelId])
    ).rejects.toMatchObject({ code: "42501" });
    // Herkunft einer Aufgabe ist nicht aenderbar; der Titel schon (Gegenprobe).
    const [aufgabe] = await regelAufgaben(regelId);
    await expect(alsAppRolle(mandantId, leitungId, "UPDATE aufgabe SET regel_id = NULL WHERE id = $1", [aufgabe.id])).rejects.toMatchObject({ code: "42501" });
    expect(await alsAppRolle(mandantId, leitungId, "UPDATE aufgabe SET titel = 'x' WHERE id = $1 RETURNING id", [aufgabe.id])).toHaveLength(1);

    await expect(alsAppRolle(mandantId, leitungId, "SELECT aufgabe_regeln_mandant($1)", [mandantBId])).rejects.toMatchObject({ code: "42501" });
    expect(await alsAppRolle(mandantId, leitungId, "SELECT aufgabe_regeln_eigener_mandant() AS n")).toEqual([{ n: "0" }]);
  });

  it("Mandantentrennung: fremder Träger sieht keine Regel, fremde Person oder Einrichtung wird abgelehnt", async () => {
    const fremd = await als(tokenFremd).get("/aufgaben-regeln");
    expect(fremd.status).toBe(200);
    // Nur die eigenen beiden Standardregeln, keine Regel aus Träger A.
    expect(fremd.body).toHaveLength(2);
    expect(fremd.body.some((r: { id: string }) => r.id === regelId)).toBe(false);
    expect((await als(tokenFremd).get(`/aufgaben-regeln/${regelId}`)).status).toBe(404);
    expect((await als(tokenFremd).patch(`/aufgaben-regeln/${regelId}/aktiv`, { aktiv: true })).status).toBe(404);
    // Gegenprobe: im eigenen Traeger gibt es die Regel.
    expect((await als(tokenLeitung).get(`/aufgaben-regeln/${regelId}`)).status).toBe(200);

    const mitFremderPerson = await als(tokenLeitung).post("/aufgaben-regeln", { ...dauerauftraege(), empfaenger: ["person"], empfaengerBenutzerId: fremdId });
    expect(mitFremderPerson.status).toBe(400);
    const fremderStandort = (await admin.query("INSERT INTO standort (mandant_id, name, adresse) VALUES ($1, 'Fremd', 'x') RETURNING id", [mandantBId])).rows[0].id;
    const mitFremdemStandort = await als(tokenLeitung).post("/aufgaben-regeln", { ...dauerauftraege(), alleStandorte: false, standortIds: [fremderStandort] });
    expect(mitFremdemStandort.status).toBe(400);
    // Zusammengesetzter FK direkt: Regel aus A an Einrichtung aus B geht nicht.
    await expect(
      admin.query("INSERT INTO aufgabe_regel_standort (mandant_id, regel_id, standort_id) VALUES ($1, $2, $3)", [mandantId, regelId, fremderStandort])
    ).rejects.toMatchObject({ code: "23503" });
    // Gegenprobe: mit eigener Einrichtung geht es.
    const eigen = await als(tokenLeitung).post("/aufgaben-regeln", { ...dauerauftraege(), alleStandorte: false, standortIds: [standort1Id] });
    expect(eigen.status).toBe(201);
    expect(eigen.body.standortNamen).toEqual(["Haus Linde"]);
  });
});

/**
 * Frist-Stichtage loesen die Regeln sofort beim Speichern aus, nicht erst im
 * stuendlichen Lauf (regel-anstoss.ts). Nachgestellt nach einer Meldung auf
 * Hecaso: Regel "Einzug, 1 Monat vor" eingeschaltet, DANACH zwei Belegungen
 * eingetragen -- ohne Anstoss beim Speichern entstand bis zum naechsten Lauf
 * keine Aufgabe, und die Regel sah kaputt aus.
 *
 * Kein Test ruft hier lauf.anwenden() vor der Pruefung auf: genau das ist
 * der Punkt. Der Timer ist in Tests aus.
 */
describe("Aufgabenregeln sofort beim Speichern", () => {
  let app: INestApplication;
  let admin: Client;
  let lauf: AufgabeRegelLaufService;
  let mandantId: string;
  let b1Id: string;
  let b2Id: string;
  let tokenLeitung: string;
  let zimmerId: string;
  let einzugRegelId: string;
  const passwort = "correct horse battery staple";

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    const suffix = randomUUID().slice(0, 8);
    const slug = `test-aufg-sofort-${suffix}`;
    const passwortHash = await bcrypt.hash(passwort, 4);
    mandantId = (await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $1) RETURNING id", [slug])).rows[0].id;
    const konto = (rolle: "bereichsleitung" | "betreuer", praefix: string) =>
      kontoMitAlterRolle(admin, { mandantId, rolle, email: `${praefix}-${suffix}@beispiel.test`, name: `${praefix} Test`, passwortHash });
    await konto("bereichsleitung", "leitung");
    b1Id = await konto("betreuer", "b1");
    b2Id = await konto("betreuer", "b2");
    const standortId = (
      await admin.query<{ id: string }>("INSERT INTO standort (mandant_id, name, adresse) VALUES ($1, 'Haus Ahorn', 'Str. 1') RETURNING id", [mandantId])
    ).rows[0].id;
    zimmerId = (
      await admin.query<{ id: string }>("INSERT INTO zimmer (mandant_id, standort_id, nummer, kapazitaet) VALUES ($1, $2, '201', 10) RETURNING id", [mandantId, standortId])
    ).rows[0].id;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    lauf = app.get(AufgabeRegelLaufService);
    tokenLeitung = (
      await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: slug, email: `leitung-${suffix}@beispiel.test`, passwort })
    ).body.accessToken as string;

    // Wie auf Hecaso: die Regel ist eingeschaltet, BEVOR es die Belegung gibt.
    einzugRegelId = await regelEinschalten({
      ...AUFGABE_REGEL_VORLAGEN.find((v) => v.schluessel === "einzug")!.eingabe,
      name: "Einzug vorbereiten",
      titel: "Einzug von {klient} vorbereiten",
      schritte: [],
      abstandWert: 1,
      abstandEinheit: "monate",
      richtung: "vor",
      faelligBezug: "stichtag",
      faelligTage: 7,
    });
  });

  afterAll(async () => {
    try {
      await admin.query("DELETE FROM aufgabe WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM aufgabe_regel_fall WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM aufgabe_regel WHERE mandant_id = $1", [mandantId]);
      await raeumeKontoMitRolleAuf(admin, mandantId);
      await admin.query("DELETE FROM hilfeplan WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM kostenuebernahme WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM klient_stammdaten WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM belegung WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM klient WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM zimmer WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM audit_log WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM standort WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM benutzer WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM kassenbuchung_typ WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM mandant WHERE id = $1", [mandantId]);
    } finally {
      await admin.end();
      await app.close();
    }
  });

  function als(token: string) {
    const http = app.getHttpServer();
    const mit = (r: request.Test) => r.set("Authorization", `Bearer ${token}`);
    return {
      post: (pfad: string, body: object = {}) => mit(request(http).post(pfad)).send(body),
      patch: (pfad: string, body: object = {}) => mit(request(http).patch(pfad)).send(body),
    };
  }

  async function regelEinschalten(eingabe: AufgabeRegelEingabe): Promise<string> {
    const res = await als(tokenLeitung).post("/aufgaben-regeln", eingabe);
    expect(res.status).toBe(201);
    expect((await als(tokenLeitung).patch(`/aufgaben-regeln/${res.body.id}/aktiv`, { aktiv: true })).status).toBe(200);
    return res.body.id;
  }

  async function tag(n: number): Promise<string> {
    return (await admin.query<{ t: string }>("SELECT (CURRENT_DATE + $1::int)::text AS t", [n])).rows[0].t;
  }

  /** Klient:in mit Bezugsbetreuung b1, noch ohne Belegung. */
  async function klientMitBezug(nachname: string): Promise<string> {
    const id = (
      await admin.query<{ id: string }>(
        `INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt) VALUES ($1, 'Test', $2, '1990-01-01', $3, 'Amt') RETURNING id`,
        [mandantId, nachname, `AZ-${randomUUID().slice(0, 6)}`]
      )
    ).rows[0].id;
    await admin.query("INSERT INTO klient_stammdaten (mandant_id, klient_id, bezugsbetreuer_id) VALUES ($1, $2, $3)", [mandantId, id, b1Id]);
    return id;
  }

  async function aufgabenFuer(regelId: string, klientId: string) {
    return (
      await admin.query<{ id: string; faellig_am: string; erledigt_am: Date | null }>(
        "SELECT id, faellig_am::text, erledigt_am FROM aufgabe WHERE regel_id = $1 AND klient_id = $2 ORDER BY erstellt_am",
        [regelId, klientId]
      )
    ).rows;
  }
  async function zustaendige(aufgabeId: string) {
    return (await admin.query<{ benutzer_id: string }>("SELECT benutzer_id FROM aufgabe_zustaendig WHERE aufgabe_id = $1", [aufgabeId])).rows
      .map((r) => r.benutzer_id)
      .sort();
  }

  it("neue Belegung: die Einzugsaufgabe entsteht sofort, bei der Bezugsbetreuung", async () => {
    const klientId = await klientMitBezug("Einzug");
    const einzug = await tag(21);
    const res = await als(tokenLeitung).post("/belegungen", { zimmerId, klientId, einzug });
    expect(res.status).toBe(201);

    const aufgaben = await aufgabenFuer(einzugRegelId, klientId);
    expect(aufgaben).toHaveLength(1);
    expect(aufgaben[0].faellig_am).toBe(await tag(14));
    expect(await zustaendige(aufgaben[0].id)).toEqual([b1Id]);
  });

  it("Einzug verschoben: die Frist der offenen Aufgabe wandert sofort mit, keine zweite Aufgabe", async () => {
    const klientId = await klientMitBezug("Verschoben");
    const belegungId = (await als(tokenLeitung).post("/belegungen", { zimmerId, klientId, einzug: await tag(21) })).body.id;
    expect(await aufgabenFuer(einzugRegelId, klientId)).toHaveLength(1);

    const res = await als(tokenLeitung).patch(`/belegungen/${belegungId}/bearbeiten`, { einzug: await tag(25), auszug: null });
    expect(res.status).toBe(200);
    const aufgaben = await aufgabenFuer(einzugRegelId, klientId);
    expect(aufgaben).toHaveLength(1);
    expect(aufgaben[0].faellig_am).toBe(await tag(18));
    expect(aufgaben[0].erledigt_am).toBeNull();
  });

  it("neue Bezugsbetreuung in den Stammdaten: die offene Aufgabe wechselt sofort", async () => {
    const klientId = await klientMitBezug("Wechsel");
    await als(tokenLeitung).post("/belegungen", { zimmerId, klientId, einzug: await tag(21) });
    const [aufgabe] = await aufgabenFuer(einzugRegelId, klientId);
    expect(await zustaendige(aufgabe.id)).toEqual([b1Id]);

    const res = await als(tokenLeitung).patch(`/klienten/${klientId}/stammdaten`, { bezugsbetreuerId: b2Id });
    expect(res.status).toBe(200);
    expect(await zustaendige(aufgabe.id)).toEqual([b2Id]);
  });

  it("Kostenübernahme mit Ende: die Standardregel legt die Aufgabe sofort an", async () => {
    const klientId = await klientMitBezug("Kosten");
    const { rows } = await admin.query<{ id: string }>(
      "SELECT id FROM aufgabe_regel WHERE mandant_id = $1 AND vorlage = 'kostenuebernahme-erinnerung' AND aktiv",
      [mandantId]
    );
    expect(rows).toHaveLength(1);
    const res = await als(tokenLeitung).post("/kostenuebernahmen", { klientId, amt: "Sozialamt", von: await tag(-100), bis: await tag(30) });
    expect(res.status).toBe(201);

    const aufgaben = await aufgabenFuer(rows[0].id, klientId);
    expect(aufgaben).toHaveLength(1);
    expect(await zustaendige(aufgaben[0].id)).toEqual([b1Id]);
  });

  it("Hilfeplan mit nächstem Gespräch: die Aufgabe entsteht sofort, auch beim späteren Eintragen des Gesprächs", async () => {
    const regelId = await regelEinschalten({ ...AUFGABE_REGEL_VORLAGEN.find((v) => v.schluessel === "hilfeplangespraech")!.eingabe });

    const klientA = await klientMitBezug("HilfeplanA");
    const anlegen = await als(tokenLeitung).post("/hilfeplaene", { klientId: klientA, von: await tag(-30), naechstesGespraech: await tag(10) });
    expect(anlegen.status).toBe(201);
    const aufgabenA = await aufgabenFuer(regelId, klientA);
    expect(aufgabenA).toHaveLength(1);
    expect(await zustaendige(aufgabenA[0].id)).toEqual([b1Id]);

    // Plan erst ohne Gespraech, dann ergaenzt (planAendern).
    const klientB = await klientMitBezug("HilfeplanB");
    const plan = await als(tokenLeitung).post("/hilfeplaene", { klientId: klientB, von: await tag(-30) });
    expect(plan.status).toBe(201);
    expect(await aufgabenFuer(regelId, klientB)).toHaveLength(0);
    const aendern = await als(tokenLeitung).patch(`/hilfeplaene/${plan.body.id}`, { naechstesGespraech: await tag(10) });
    expect(aendern.status).toBe(200);
    expect(await aufgabenFuer(regelId, klientB)).toHaveLength(1);
  });

  it("eine scheiternde Regel nimmt das Speichern nicht zurück; der Lauf holt die Aufgabe nach", async () => {
    const klientId = await klientMitBezug("Fehler");
    // Jede neue Aufgabe dieses Traegers scheitert -- simuliert eine kaputte
    // Regel, ohne den Code anzufassen. Nur fuer diesen Traeger, und im
    // finally wieder weg (die Testdatenbank teilen sich die Dateien eines Workers).
    let belegungId: string;
    try {
      await admin.query(`
        CREATE FUNCTION test_aufgabe_scheitert() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.mandant_id = '${mandantId}' THEN RAISE EXCEPTION 'Testfehler: Regel scheitert'; END IF;
          RETURN NEW;
        END $$`);
      await admin.query("CREATE TRIGGER test_aufgabe_scheitert BEFORE INSERT ON aufgabe FOR EACH ROW EXECUTE FUNCTION test_aufgabe_scheitert()");
      const res = await als(tokenLeitung).post("/belegungen", { zimmerId, klientId, einzug: await tag(21) });
      expect(res.status).toBe(201);
      belegungId = res.body.id;
      expect(await aufgabenFuer(einzugRegelId, klientId)).toHaveLength(0);
    } finally {
      await admin.query("DROP TRIGGER IF EXISTS test_aufgabe_scheitert ON aufgabe");
      await admin.query("DROP FUNCTION IF EXISTS test_aufgabe_scheitert()");
    }
    // Gespeichert ist die Belegung trotzdem.
    const { rows } = await admin.query("SELECT einzug::text FROM belegung WHERE id = $1", [belegungId!]);
    expect(rows).toEqual([{ einzug: await tag(21) }]);
    // Der stuendliche Lauf bleibt das Netz.
    await lauf.anwenden();
    expect(await aufgabenFuer(einzugRegelId, klientId)).toHaveLength(1);
  });
});
