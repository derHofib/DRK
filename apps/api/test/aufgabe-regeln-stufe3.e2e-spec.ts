/**
 * Aufgaben nach Regeln, Stufe 3 (Migration 0098):
 * - Eingaben je Art geprueft (Ueberwachung braucht "seit", Zeitplan einen
 *   ersten Termin, "Beteiligte Person" nur, wo es eine gibt),
 * - Ueberwachung: Aufgabe entsteht, solange etwas fehlt, und entfaellt von
 *   selbst, sobald die Ursache weg ist,
 * - Ereignis: nur Ereignisse seit dem Einschalten; ein neues Konto loest die
 *   Regel sofort aus (ohne auf den stuendlichen Lauf zu warten),
 * - Zeitplan: je Einrichtung der aktuelle Termin, nur gewaehlte Einrichtungen,
 * - Nachfassen: einmal, nur der Lauf darf es setzen (Gegenprobe App-Rolle),
 * - Konto deaktiviert: offene Aufgaben mit Bezug gehen an die Leitung,
 *   persoenliche nicht,
 * - Kachel "Aufgaben im Haus": nur mit Koordinationsrecht, ohne persoenliche
 *   Aufgaben,
 * - Probelauf kennt Zimmer und Beteiligte.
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
import { anlegenUndAnnehmen } from "./support/einladung";
import { AufgabeRegelLaufService } from "../src/aufgaben/aufgabe-regel-lauf.service";
import { kontoMitAlterRolle, raeumeKontoMitRolleAuf } from "./support/konto-mit-rolle";

describe("Aufgaben nach Regeln, Stufe 3", () => {
  let app: INestApplication;
  let admin: Client;
  let lauf: AufgabeRegelLaufService;
  let mandantId: string;
  let slug: string;
  let leitungId: string;
  let elId: string;
  let b1Id: string;
  let b2Id: string;
  let tokenLeitung: string;
  let tokenB1: string;
  let standort1Id: string;
  let standort2Id: string;
  let maraId: string;
  const suffix = randomUUID().slice(0, 8);
  const passwort = "correct horse battery staple";

  const vorlage = (schluessel: string): AufgabeRegelEingabe => ({
    ...AUFGABE_REGEL_VORLAGEN.find((v) => v.schluessel === schluessel)!.eingabe,
  });

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    const passwortHash = await bcrypt.hash(passwort, 4);
    slug = `test-aufg-st3-${suffix}`;
    mandantId = (await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $1) RETURNING id", [slug])).rows[0].id;
    const konto = (rolle: "bereichsleitung" | "einrichtungsleitung" | "betreuer", praefix: string) =>
      kontoMitAlterRolle(admin, { mandantId, rolle, email: `${praefix}-${suffix}@beispiel.test`, name: `${praefix} Test`, passwortHash });
    leitungId = await konto("bereichsleitung", "leitung");
    elId = await konto("einrichtungsleitung", "el");
    b1Id = await konto("betreuer", "b1");
    b2Id = await konto("betreuer", "b2");

    const standort = async (name: string) =>
      (await admin.query<{ id: string }>("INSERT INTO standort (mandant_id, name, adresse) VALUES ($1, $2, 'Str. 1') RETURNING id", [mandantId, name])).rows[0].id;
    standort1Id = await standort("Haus Linde");
    standort2Id = await standort("Haus Eiche");
    const zimmer = async (standortId: string, nummer: string) =>
      (await admin.query<{ id: string }>("INSERT INTO zimmer (mandant_id, standort_id, nummer, kapazitaet) VALUES ($1, $2, $3, 2) RETURNING id", [mandantId, standortId, nummer])).rows[0].id;
    const zimmer101 = await zimmer(standort1Id, "101");
    await zimmer(standort1Id, "102");
    await admin.query("INSERT INTO benutzer_standort (mandant_id, benutzer_id, standort_id) VALUES ($1, $2, $3), ($1, $4, $3), ($1, $5, $3)", [
      mandantId,
      elId,
      standort1Id,
      b1Id,
      b2Id,
    ]);

    // Einrichtungsleitung am Knoten von Haus Linde.
    const { rows: einheit } = await admin.query<{ id: string }>("SELECT id FROM org_unit WHERE standort_id = $1", [standort1Id]);
    const { rows: typ } = await admin.query<{ account_typ_id: string }>(
      "SELECT account_typ_id FROM org_position WHERE mandant_id = $1 AND titel = 'Einrichtungsleitung (Testkonto)'",
      [mandantId]
    );
    const { rows: pos } = await admin.query<{ id: string }>(
      "INSERT INTO org_position (mandant_id, org_unit_id, account_typ_id, titel) VALUES ($1, $2, $3, 'Einrichtungsleitung') RETURNING id",
      [mandantId, einheit[0].id, typ[0].account_typ_id]
    );
    await admin.query("INSERT INTO org_position_besetzung (mandant_id, position_id, benutzer_id) VALUES ($1, $2, $3)", [mandantId, pos[0].id, elId]);

    maraId = (
      await admin.query<{ id: string }>(
        "INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt) VALUES ($1, 'Mara', 'Sommer', '1990-01-01', $2, 'Amt') RETURNING id",
        [mandantId, `AZ-${suffix}`]
      )
    ).rows[0].id;
    await admin.query("INSERT INTO belegung (mandant_id, zimmer_id, klient_id, einzug) VALUES ($1, $2, $3, CURRENT_DATE - 30)", [mandantId, zimmer101, maraId]);
    await admin.query("INSERT INTO klient_stammdaten (mandant_id, klient_id, bezugsbetreuer_id) VALUES ($1, $2, $3)", [mandantId, maraId, b1Id]);
    // Konten "von gestern": ein Ereignis vor dem Einschalten zaehlt nicht.
    await admin.query("UPDATE benutzer SET erstellt_am = now() - interval '2 days' WHERE mandant_id = $1", [mandantId]);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    lauf = app.get(AufgabeRegelLaufService);
    tokenLeitung = await login(`leitung-${suffix}@beispiel.test`);
    tokenB1 = await login(`b1-${suffix}@beispiel.test`);
  });

  afterAll(async () => {
    try {
      await admin.query("DELETE FROM aufgabe WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM aufgabe_regel_fall WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM aufgabe_regel WHERE mandant_id = $1", [mandantId]);
      await raeumeKontoMitRolleAuf(admin, mandantId);
      await admin.query("DELETE FROM tagesbericht WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM klient_stammdaten WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM belegung WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM klient WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM zimmer WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM benutzer_standort WHERE mandant_id = $1", [mandantId]);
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

  async function login(email: string): Promise<string> {
    return (await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: slug, email, passwort })).body.accessToken as string;
  }

  function als(token: string) {
    const http = app.getHttpServer();
    const mit = (r: request.Test) => r.set("Authorization", `Bearer ${token}`);
    return {
      post: (pfad: string, body: object = {}) => mit(request(http).post(pfad)).send(body),
      patch: (pfad: string, body: object = {}) => mit(request(http).patch(pfad)).send(body),
      get: (pfad: string) => mit(request(http).get(pfad)),
    };
  }

  async function anlegenUndEinschalten(eingabe: AufgabeRegelEingabe): Promise<string> {
    const res = await als(tokenLeitung).post("/aufgaben-regeln", eingabe);
    expect(res.status).toBe(201);
    const an = await als(tokenLeitung).patch(`/aufgaben-regeln/${res.body.id}/aktiv`, { aktiv: true });
    expect(an.status).toBe(200);
    return res.body.id;
  }

  async function regelAufgaben(regelId: string) {
    return (
      await admin.query<{ id: string; standort_id: string | null; faellig_am: string; erledigt_am: Date | null; entfallen_am: Date | null; nachgefasst_am: Date | null }>(
        "SELECT id, standort_id, faellig_am::text, erledigt_am, entfallen_am, nachgefasst_am FROM aufgabe WHERE regel_id = $1 ORDER BY erstellt_am",
        [regelId]
      )
    ).rows;
  }

  async function zustaendige(aufgabeId: string) {
    return (await admin.query<{ benutzer_id: string; herkunft: string | null }>("SELECT benutzer_id, herkunft FROM aufgabe_zustaendig WHERE aufgabe_id = $1 ORDER BY herkunft NULLS FIRST", [aufgabeId])).rows;
  }

  it("prüft Eingaben je Art des Auslösers", async () => {
    const tb = vorlage("kein-tagesbericht");
    expect((await als(tokenLeitung).post("/aufgaben-regeln/probelauf", { regel: { ...tb, abstandWert: 0 } })).status).toBe(400);
    expect((await als(tokenLeitung).post("/aufgaben-regeln", { ...tb, empfaenger: ["beteiligt"] })).status).toBe(400);
    expect((await als(tokenLeitung).post("/aufgaben-regeln", { ...vorlage("rauchmelder"), zeitplanAb: null })).status).toBe(400);
    expect((await als(tokenLeitung).post("/aufgaben-regeln", { ...tb, nachfassenTage: 3, nachfassenAn: null })).status).toBe(400);
    // Gegenprobe: die Vorlage selbst geht durch; "vor" wird bei einer
    // Ueberwachung zu "nach", ein Formular faellt weg.
    const ok = await als(tokenLeitung).post("/aufgaben-regeln", { ...tb, richtung: "vor", formularId: randomUUID() });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ richtung: "nach", formularId: null, aktiv: false });
    expect((await admin.query("DELETE FROM aufgabe_regel WHERE id = $1", [ok.body.id])).rowCount).toBe(1);
  });

  it("Überwachung: kein Tagesbericht seit 3 Tagen -- Aufgabe entsteht und erledigt sich mit dem nächsten Bericht", async () => {
    const regelId = await anlegenUndEinschalten(vorlage("kein-tagesbericht"));
    let aufgaben = await regelAufgaben(regelId);
    expect(aufgaben).toHaveLength(1);
    expect((await zustaendige(aufgaben[0].id)).map((z) => z.benutzer_id)).toEqual([b1Id]);

    const liste = await als(tokenB1).get(`/aufgaben?klientId=${maraId}`);
    const eintrag = liste.body.find((a: { id: string }) => a.id === aufgaben[0].id);
    expect(eintrag).toMatchObject({ titel: "Tagesbericht für Mara Sommer schreiben", regelArt: "ueberwachung" });

    await admin.query("INSERT INTO tagesbericht (mandant_id, klient_id, autor_id, datum, text) VALUES ($1, $2, $3, CURRENT_DATE, 'Alles ruhig.')", [mandantId, maraId, b1Id]);
    await lauf.anwenden();
    aufgaben = await regelAufgaben(regelId);
    expect(aufgaben).toHaveLength(1);
    expect(aufgaben[0].entfallen_am).not.toBeNull();

    // Der neue Zustand ("seit heute") ist ein neuer Fall, der erst in 3 Tagen faellig wird; der alte ist kein Kandidat mehr.
    const probe = await als(tokenLeitung).post("/aufgaben-regeln/probelauf", { regel: vorlage("kein-tagesbericht"), regelId });
    expect(probe.status).toBe(200);
    expect(probe.body.faelle.map((f: { status: string }) => f.status)).toEqual(["spaeter"]);
  });

  it("Ereignis: ein neues Konto löst die Einarbeitung sofort aus, ältere Konten nicht", async () => {
    const regelId = await anlegenUndEinschalten(vorlage("einarbeitung"));
    expect(await regelAufgaben(regelId)).toHaveLength(0);

    const neu = await anlegenUndAnnehmen(app.getHttpServer(), admin, tokenLeitung, { name: "Nele Neu", email: `nele-${suffix}@beispiel.test` }, passwort);
    expect(neu.status).toBe(201);
    const aufgaben = await regelAufgaben(regelId);
    expect(aufgaben).toHaveLength(1);
    expect((await zustaendige(aufgaben[0].id)).map((z) => z.benutzer_id)).toEqual([neu.body.id]);

    // Platzhalter {person} beim Lesen, fuer die neue Person selbst.
    const tokenNele = await login(`nele-${suffix}@beispiel.test`);
    const liste = await als(tokenNele).get("/aufgaben");
    expect(liste.body.find((a: { id: string }) => a.id === aufgaben[0].id)?.titel).toBe("Einarbeitung von Nele Neu");
    expect(liste.body.find((a: { id: string }) => a.id === aufgaben[0].id)?.schritte).toHaveLength(4);
  });

  it("Zeitplan: je gewählter Einrichtung der aktuelle Termin, einmal", async () => {
    const ab = (await admin.query<{ t: string }>("SELECT (CURRENT_DATE - 10)::text AS t")).rows[0].t;
    const regelId = await anlegenUndEinschalten({ ...vorlage("rauchmelder"), zeitplanAb: ab, alleStandorte: false, standortIds: [standort1Id] });
    await lauf.anwenden();
    const aufgaben = await regelAufgaben(regelId);
    expect(aufgaben).toHaveLength(1);
    expect(aufgaben[0].standort_id).toBe(standort1Id);
    const liste = await als(tokenB1).get("/aufgaben?ansicht=team");
    expect(liste.body.find((a: { id: string }) => a.id === aufgaben[0].id)?.titel).toBe("Haus Linde: Rauchmelder prüfen");

    const probe = await als(tokenLeitung).post("/aufgaben-regeln/probelauf", {
      regel: { ...vorlage("rauchmelder"), zeitplanAb: ab, alleStandorte: false, standortIds: [standort1Id] },
      regelId,
    });
    expect(probe.body.faelle.map((f: { status: string; standortName: string }) => `${f.status} ${f.standortName}`)).toEqual([
      "spaeter Haus Linde",
      "angelegt Haus Linde",
    ]);
  });

  it("Nachfassen: n Tage überfällig holt die Einrichtungsleitung dazu, einmal; nur der Lauf darf es setzen", async () => {
    const [regel] = (await admin.query<{ id: string }>("SELECT id FROM aufgabe_regel WHERE mandant_id = $1 AND vorlage IS NULL AND ausloeser = 'zeitplan'", [mandantId])).rows;
    const [aufgabe] = await regelAufgaben(regel.id);
    expect(aufgabe.nachgefasst_am).toBeNull();
    await admin.query("UPDATE aufgabe SET faellig_am = CURRENT_DATE - 8 WHERE id = $1", [aufgabe.id]);
    await lauf.anwenden();
    await lauf.anwenden();
    const [nachher] = await regelAufgaben(regel.id);
    expect(nachher.nachgefasst_am).not.toBeNull();
    expect(await zustaendige(aufgabe.id)).toEqual([{ benutzer_id: elId, herkunft: "nachfassen" }]);

    const eintrag = (await als(tokenLeitung).get("/aufgaben?ansicht=team")).body.find((a: { id: string }) => a.id === aufgabe.id);
    expect(eintrag?.nachgefasstAm).toBeTruthy();

    const c = new Client({ connectionString: process.env.APP_DATABASE_URL });
    await c.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.mandant_id', $1, true), set_config('app.benutzer_id', $2, true)", [mandantId, leitungId]);
      await expect(c.query("UPDATE aufgabe SET nachgefasst_am = NULL WHERE id = $1", [aufgabe.id])).rejects.toMatchObject({ code: "42501" });
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      await c.end();
    }
  });

  it("Konto deaktiviert: offene Aufgaben mit Bezug gehen an die Leitung, persönliche bleiben privat", async () => {
    const klientAufgabe = (
      await admin.query<{ id: string }>("INSERT INTO aufgabe (mandant_id, titel, prioritaet, klient_id, erstellt_von) VALUES ($1, 'Arzttermin begleiten', 'normal', $2, $3) RETURNING id", [mandantId, maraId, b2Id])
    ).rows[0].id;
    const privat = (
      await admin.query<{ id: string }>("INSERT INTO aufgabe (mandant_id, titel, prioritaet, erstellt_von) VALUES ($1, 'Eigene Notiz', 'normal', $2) RETURNING id", [mandantId, b2Id])
    ).rows[0].id;
    for (const a of [klientAufgabe, privat]) {
      await admin.query("INSERT INTO aufgabe_zustaendig (mandant_id, aufgabe_id, benutzer_id) VALUES ($1, $2, $3)", [mandantId, a, b2Id]);
    }
    // Gegenprobe: solange b2 aktiv ist, aendert der Lauf nichts.
    await lauf.anwenden();
    expect((await zustaendige(klientAufgabe)).map((z) => z.benutzer_id)).toEqual([b2Id]);

    const res = await als(tokenLeitung).patch(`/benutzer/${b2Id}/aktiv`, { aktiv: false });
    expect(res.status).toBe(200);
    expect((await zustaendige(klientAufgabe)).map((z) => z.benutzer_id).sort()).toEqual([b2Id, elId].sort());
    expect((await zustaendige(privat)).map((z) => z.benutzer_id)).toEqual([b2Id]);
  });

  it("Kachel „Aufgaben im Haus“: nur mit Koordinationsrecht, persönliche Aufgaben zählen nicht", async () => {
    expect((await als(tokenB1).get("/aufgaben/im-haus")).status).toBe(403);
    const res = await als(tokenLeitung).get("/aufgaben/im-haus");
    expect(res.status).toBe(200);
    const linde = res.body.standorte.find((s: { standortName: string }) => s.standortName === "Haus Linde");
    const offen = (
      await admin.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM aufgabe WHERE mandant_id = $1 AND erledigt_am IS NULL AND (klient_id IS NOT NULL OR standort_id = $2)",
        [mandantId, standort1Id]
      )
    ).rows[0].n;
    expect(linde.offen).toBe(offen);
    expect(linde.ueberfaellig).toBeGreaterThanOrEqual(1);
    expect(linde.personen.map((p: { name: string }) => p.name)).toContain("el Test");
    expect(JSON.stringify(res.body)).not.toContain("Eigene Notiz");
    expect(res.body.standorte.find((s: { standortId: string }) => s.standortId === standort2Id)).toBeUndefined();
  });

  it("Probelauf kennt Zimmer (Zimmer steht leer) und Beteiligte (Konto neu)", async () => {
    const leer = await als(tokenLeitung).post("/aufgaben-regeln/probelauf", {
      regel: { ...vorlage("kein-tagesbericht"), ausloeser: "zimmer_leer", abstandWert: 1, titel: "Zimmer belegen" },
    });
    expect(leer.status).toBe(200);
    expect(leer.body.faelle.map((f: { zimmerNummer: string }) => f.zimmerNummer)).toEqual(["102"]);

    const neu = await als(tokenLeitung).post("/aufgaben-regeln/probelauf", { regel: vorlage("einarbeitung") });
    expect(neu.body.faelle.map((f: { personName: string; status: string }) => `${f.status} ${f.personName}`)).toEqual(["heute Nele Neu"]);
  });

  it("ein neuer Träger bringt die beiden Erinnerungen als eingeschaltete Regeln mit", async () => {
    const { rows } = await admin.query("SELECT vorlage, aktiv FROM aufgabe_regel WHERE mandant_id = $1 AND vorlage LIKE '%-erinnerung' ORDER BY vorlage", [mandantId]);
    expect(rows).toEqual([
      { vorlage: "kostenuebernahme-erinnerung", aktiv: true },
      { vorlage: "vereinbarung-erinnerung", aktiv: true },
    ]);
  });
});
