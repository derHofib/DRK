/**
 * Ämterliste (migrations/0102): ein Amt je Träger statt Freitext.
 *
 * Geprüft wird, was die Datenbank zusichern muss, nicht nur die Oberfläche:
 * - gleiche Schreibweise (Groß/klein, Leerzeichen, ö/oe) ergibt nie ein
 *   zweites Amt, auch nicht bei zwei gleichzeitigen Anfragen,
 * - ein Amt von Träger A ist für Träger B weder sichtbar noch zuordenbar,
 * - eine Kostenübernahme wechselt ihr Amt nur beim Zusammenführen,
 * - Amt/Aktenzeichen-Änderungen landen per Trigger im Verlauf.
 *
 * Gegenproben (von Hand, wie in CLAUDE.md beschrieben): Index
 * amt_schluessel_eindeutig entfernt -> "gleichzeitig" wird rot; Trigger
 * kostenuebernahme_amt_unveraenderlich entfernt -> "nur beim
 * Zusammenführen" wird rot; zusammengesetzter FK klient_amt_fk entfernt ->
 * "fremdes Amt" wird rot.
 */
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as bcrypt from "bcryptjs";
import { Client } from "pg";
import request from "supertest";
import { amtSchluessel } from "@zimmerakte/shared";
import { AppModule } from "../src/app.module";
import { kontoMitAlterRolle, raeumeKontoMitRolleAuf } from "./support/konto-mit-rolle";

describe("Ämterliste", () => {
  let app: INestApplication;
  let admin: Client;
  const passwort = "correct horse battery staple";
  const suffix = randomUUID().slice(0, 8);
  const mandanten: { id: string; slug: string }[] = [];
  let tokenLeitung: string;
  let tokenBetreuer: string;
  let tokenFremd: string;

  async function mandant(name: string) {
    const slug = `test-aemter-${name}-${suffix}`;
    const { rows } = await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [`Ämter ${name}`, slug]);
    mandanten.push({ id: rows[0].id, slug });
    return { id: rows[0].id, slug };
  }

  async function login(slug: string, email: string) {
    const res = await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: slug, email, passwort });
    return res.body.accessToken as string;
  }

  const als = (token: string) => ({
    get: (url: string) => request(app.getHttpServer()).get(url).set("Authorization", `Bearer ${token}`),
    post: (url: string, body: object) => request(app.getHttpServer()).post(url).set("Authorization", `Bearer ${token}`).send(body),
    patch: (url: string, body: object) => request(app.getHttpServer()).patch(url).set("Authorization", `Bearer ${token}`).send(body),
  });

  let a: { id: string; slug: string };
  let b: { id: string; slug: string };

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    const passwortHash = await bcrypt.hash(passwort, 4);
    a = await mandant("a");
    b = await mandant("b");
    await kontoMitAlterRolle(admin, { mandantId: a.id, rolle: "bereichsleitung", email: `leitung-${suffix}@beispiel.test`, name: "Lea Leitung", passwortHash });
    await kontoMitAlterRolle(admin, { mandantId: a.id, rolle: "betreuer", email: `betreuer-${suffix}@beispiel.test`, name: "Tom Betreuer", passwortHash });
    await kontoMitAlterRolle(admin, { mandantId: b.id, rolle: "bereichsleitung", email: `fremd-${suffix}@beispiel.test`, name: "Fremde Leitung", passwortHash });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    tokenLeitung = await login(a.slug, `leitung-${suffix}@beispiel.test`);
    tokenBetreuer = await login(a.slug, `betreuer-${suffix}@beispiel.test`);
    tokenFremd = await login(b.slug, `fremd-${suffix}@beispiel.test`);
  });

  afterAll(async () => {
    try {
      for (const m of mandanten) {
        await admin.query("DELETE FROM aufgabe WHERE mandant_id = $1", [m.id]);
        await admin.query("DELETE FROM aufgabe_regel_fall WHERE mandant_id = $1", [m.id]);
        await admin.query("DELETE FROM klient_zuordnung_aenderung WHERE mandant_id = $1", [m.id]);
        await admin.query("DELETE FROM kostenuebernahme WHERE mandant_id = $1", [m.id]);
        await admin.query("DELETE FROM klient WHERE mandant_id = $1", [m.id]);
        await admin.query("DELETE FROM amt_paar_verschieden WHERE mandant_id = $1", [m.id]);
        await admin.query("DELETE FROM amt_schreibweise WHERE mandant_id = $1", [m.id]);
        await admin.query("UPDATE amt SET zusammengefuehrt_in = NULL, zusammengefuehrt_am = NULL WHERE mandant_id = $1", [m.id]);
        await admin.query("DELETE FROM amt WHERE mandant_id = $1", [m.id]);
        await raeumeKontoMitRolleAuf(admin, m.id);
        await admin.query("DELETE FROM benutzer WHERE mandant_id = $1", [m.id]);
        await admin.query("DELETE FROM kassenbuchung_typ WHERE mandant_id = $1", [m.id]);
        await admin.query("DELETE FROM mandant WHERE id = $1", [m.id]);
      }
    } finally {
      await admin.end();
      await app.close();
    }
  });

  it("rechnet den Vergleichsschlüssel in TypeScript genau wie die Datenbank", async () => {
    const proben = ["Jugendamt Köln", "  jugendamt   KOELN. ", "Sozialamt (Stadt) Bergheim", "LVR – Eingliederungshilfe", "Straße 1a", "ÄÖÜ äöü ß", "JA-Köln/Porz", "", "!!!"];
    for (const p of proben) {
      const { rows } = await admin.query<{ s: string }>("SELECT amt_schluessel($1) AS s", [p]);
      expect(amtSchluessel(p)).toBe(rows[0].s);
    }
  });

  let koeln: { id: string };

  it("legt ein Amt an und weist dieselbe Schreibweise in anderer Form ab", async () => {
    const res = await als(tokenLeitung).post("/aemter", { bezeichnung: "Jugendamt  Köln", art: "jugendamt", telefon: "0221 1" });
    expect(res.status).toBe(201);
    expect(res.body.bezeichnung).toBe("Jugendamt Köln");
    koeln = res.body;

    const doppelt = await als(tokenLeitung).post("/aemter", { bezeichnung: "jugendamt koeln", art: "jugendamt" });
    expect(doppelt.status).toBe(409);
    expect(doppelt.body.message).toContain("Jugendamt Köln");
  });

  it("legt bei zwei gleichzeitigen Anfragen mit gleicher Schreibweise genau ein Amt an", async () => {
    const [r1, r2] = await Promise.all([
      als(tokenLeitung).post("/aemter", { bezeichnung: "Sozialamt Neustadt", art: "sozialamt" }),
      als(tokenBetreuer).post("/aemter", { bezeichnung: "sozialamt  NEUSTADT", art: "sozialamt" }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    const { rows } = await admin.query("SELECT count(*)::int AS n FROM amt WHERE mandant_id = $1 AND schluessel = 'sozialamt neustadt'", [a.id]);
    expect(rows[0].n).toBe(1);
  });

  it("zeigt Träger B keine Ämter von Träger A und lässt keine Zuordnung über Trägergrenzen zu", async () => {
    const liste = await als(tokenFremd).get("/aemter");
    expect(liste.status).toBe(200);
    expect(liste.body.map((x: { id: string }) => x.id)).not.toContain(koeln.id);

    const klient = await als(tokenFremd).post("/klienten", { vorname: "X", nachname: "Y", geburtsdatum: "2000-01-01", aktenzeichen: `B-${suffix}`, amtId: koeln.id });
    expect(klient.status).toBe(400);

    // Unterhalb der Anwendung: der zusammengesetzte Fremdschlüssel.
    await expect(
      admin.query(
        `INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt_id) VALUES ($1, 'X', 'Y', '2000-01-01', $2, $3)`,
        [b.id, `B2-${suffix}`, koeln.id]
      )
    ).rejects.toThrow(/klient_amt_fk/);
  });

  it("findet ähnliche Ämter für die Nachfrage beim Neu-Anlegen", async () => {
    const res = await als(tokenBetreuer).get(`/aemter/aehnlich?name=${encodeURIComponent("Jugendamt Koln")}`);
    expect(res.status).toBe(200);
    expect(res.body[0]).toMatchObject({ grund: "aehnlich", amt: { id: koeln.id } });
    const kuerzel = await als(tokenBetreuer).get(`/aemter/aehnlich?name=${encodeURIComponent("JA Köln")}`);
    expect(kuerzel.body[0]).toMatchObject({ grund: "aehnlich", amt: { id: koeln.id } });
  });

  let klientId: string;
  let jaKoeln: { id: string };
  let kuId: string;

  it("ordnet eine Klient:in per amtId zu und löst alten Freitext über den Schlüssel auf", async () => {
    const res = await als(tokenLeitung).post("/klienten", { vorname: "Noah", nachname: "Becker", geburtsdatum: "2010-05-03", aktenzeichen: `A-${suffix}`, amtId: koeln.id });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ amt: "Jugendamt Köln", amtId: koeln.id });
    klientId = res.body.id;

    // Alter App-Stand (Offline-Warteschlange) schickt noch Text.
    const alt = await als(tokenLeitung).post("/klienten", { vorname: "Mira", nachname: "Arslan", geburtsdatum: "2009-01-01", aktenzeichen: `A2-${suffix}`, amt: "JUGENDAMT KOELN" });
    expect(alt.status).toBe(201);
    expect(alt.body.amtId).toBe(koeln.id);

    // Unbekannter Text legt ein Amt an -- mit vermuteter Art statt „Sonstiges“.
    const neuText = await als(tokenLeitung).post("/klienten", { vorname: "Jan", nachname: "Ost", geburtsdatum: "2009-01-01", aktenzeichen: `A4-${suffix}`, amt: "Jobcenter Musterstadt" });
    expect(neuText.status).toBe(201);
    const angelegt = (await als(tokenLeitung).get("/aemter")).body.find((a: { id: string }) => a.id === neuText.body.amtId);
    expect(angelegt).toMatchObject({ bezeichnung: "Jobcenter Musterstadt", art: "jobcenter" });

    const ohne = await als(tokenLeitung).post("/klienten", { vorname: "O", nachname: "A", geburtsdatum: "2009-01-01", aktenzeichen: `A3-${suffix}` });
    expect(ohne.status).toBe(400);
  });

  it("übernimmt bei der Kostenübernahme ohne Angabe das Amt der Klient:in", async () => {
    const res = await als(tokenLeitung).post("/kostenuebernahmen", { klientId, von: "2026-01-01" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ amt: "Jugendamt Köln", amtId: koeln.id });
    kuId = res.body.id;
  });

  it("ändert Amt und Aktenzeichen und schreibt beides in den Verlauf", async () => {
    // Eine Dublette, wie sie vor 0102 entstand (frei getippt):
    const { rows } = await admin.query<{ id: string }>("INSERT INTO amt (mandant_id, bezeichnung, art) VALUES ($1, 'JA Köln', 'jugendamt') RETURNING id", [a.id]);
    jaKoeln = rows[0];
    const res = await als(tokenLeitung).patch(`/klienten/${klientId}/zuordnung`, { amtId: jaKoeln.id, aktenzeichen: `A-${suffix}-neu` });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ amt: "JA Köln", aktenzeichen: `A-${suffix}-neu` });

    const verlauf = await als(tokenLeitung).get(`/klienten/${klientId}/verlauf?von=2000-01-01&bis=2100-01-01`);
    const titel = (verlauf.body.zeilen ?? verlauf.body).map((z: { titel: string }) => z.titel);
    expect(titel).toEqual(expect.arrayContaining(["Zuständiges Amt geändert", "Aktenzeichen geändert"]));
  });

  it("lässt das Amt einer Kostenübernahme nur beim Zusammenführen wechseln", async () => {
    const app = new Client({ connectionString: process.env.APP_DATABASE_URL });
    await app.connect();
    try {
      await app.query("BEGIN");
      await app.query("SELECT set_config('app.mandant_id', $1, true)", [a.id]);
      await expect(app.query("UPDATE kostenuebernahme SET amt_id = $1 WHERE id = $2", [jaKoeln.id, kuId])).rejects.toThrow(/nur beim Zusammenführen/);
      await app.query("ROLLBACK");
    } finally {
      await app.end();
    }
  });

  it("meldet die Dublette und führt sie zusammen", async () => {
    const dopp = await als(tokenLeitung).get("/aemter/doppelungen");
    expect(dopp.status).toBe(200);
    const paar = dopp.body.find((p: { a: { id: string }; b: { id: string } }) => [p.a.id, p.b.id].includes(jaKoeln.id));
    expect(paar).toBeDefined();

    // Betreuer darf nicht zusammenführen.
    expect((await als(tokenBetreuer).post("/aemter/zusammenfuehren", { quelleId: jaKoeln.id, zielId: koeln.id })).status).toBe(403);

    // Kostenübernahme hängt noch an Köln, die Klient:in an "JA Köln": beides landet bei Köln.
    await admin.query("UPDATE amt SET adresse = 'Kalker Str. 1' WHERE id = $1", [jaKoeln.id]);
    const res = await als(tokenLeitung).post("/aemter/zusammenfuehren", { quelleId: jaKoeln.id, zielId: koeln.id });
    expect(res.status).toBe(201);
    expect(res.body.schreibweisen).toContain("JA Köln");
    expect(res.body.adresse).toBe("Kalker Str. 1");
    expect(res.body.telefon).toBe("0221 1");

    const klient = await als(tokenLeitung).get(`/klienten/${klientId}`);
    expect(klient.body.amtId).toBe(koeln.id);
    // Zusammenführen ist eine Korrektur der Schreibweise, kein Zuständigkeitswechsel.
    const { rows } = await admin.query("SELECT count(*)::int AS n FROM klient_zuordnung_aenderung WHERE klient_id = $1 AND feld = 'amt'", [klientId]);
    expect(rows[0].n).toBe(1);

    // Die alte Schreibweise findet weiter das Ziel -- im Dialog wie im Freitext.
    const treffer = await als(tokenBetreuer).get(`/aemter/aehnlich?name=${encodeURIComponent("ja köln")}`);
    expect(treffer.body[0]).toMatchObject({ grund: "schreibweise", ueber: "JA Köln", amt: { id: koeln.id } });
    const { rows: aufgeloest } = await admin.query("SELECT amt_aufloesen($1, 'JA  Koeln') AS id", [a.id]);
    expect(aufgeloest[0].id).toBe(koeln.id);

    const liste = await als(tokenLeitung).get("/aemter");
    expect(liste.body.map((x: { id: string }) => x.id)).not.toContain(jaKoeln.id);
  });

  it("merkt sich ein Paar, das verschieden ist", async () => {
    const r1 = await als(tokenLeitung).post("/aemter", { bezeichnung: "Jugendamt Kerpen", art: "jugendamt" });
    const r2 = await als(tokenLeitung).post("/aemter", { bezeichnung: "Kreisjugendamt Kerpen", art: "jugendamt" });
    const vorher = await als(tokenLeitung).get("/aemter/doppelungen");
    const istPaar = (p: { a: { id: string }; b: { id: string } }) => [p.a.id, p.b.id].sort().join() === [r1.body.id, r2.body.id].sort().join();
    expect(vorher.body.some(istPaar)).toBe(true);
    expect((await als(tokenLeitung).post("/aemter/verschieden", { amtA: r1.body.id, amtB: r2.body.id })).status).toBe(201);
    const nachher = await als(tokenLeitung).get("/aemter/doppelungen");
    expect(nachher.body.some(istPaar)).toBe(false);
  });

  it("lässt nur mit Recht umbenennen und behält die alte Bezeichnung als Schreibweise", async () => {
    expect((await als(tokenBetreuer).patch(`/aemter/${koeln.id}`, { bezeichnung: "Jugendamt der Stadt Köln" })).status).toBe(403);
    const res = await als(tokenLeitung).patch(`/aemter/${koeln.id}`, { bezeichnung: "Jugendamt der Stadt Köln" });
    expect(res.status).toBe(200);
    expect(res.body.schreibweisen).toContain("Jugendamt Köln");

    const aus = await als(tokenLeitung).patch(`/aemter/${koeln.id}`, { ausgeblendet: true });
    expect(aus.body.ausgeblendet).toBe(true);
    const neu = await als(tokenLeitung).post("/klienten", { vorname: "Z", nachname: "Z", geburtsdatum: "2000-01-01", aktenzeichen: `A4-${suffix}`, amtId: koeln.id });
    expect(neu.status).toBe(400);
    await als(tokenLeitung).patch(`/aemter/${koeln.id}`, { ausgeblendet: false });
  });
});
