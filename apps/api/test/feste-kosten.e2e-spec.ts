/**
 * Feste Kosten (Migration 0116): was jeden Monat vom HZL abgezogen wird,
 * zentral beim Traeger, je Haus und je Person anpassbar.
 *
 * Was halten muss:
 *  - Nur mit dem Recht kassenbuch.feste-kosten (Dennis 19.12.2026).
 *  - Ein neuer Betrag ab einem Monat wirkt bei allen, die den Standard nutzen,
 *    ohne dass eine Auszahlungsregel angefasst wird -- in der HZL-Woche und in
 *    der Monatsumbuchung (Entscheidung Dennis 19.12.2026).
 *  - Ein Haus-Betrag geht dem Traeger-Betrag vor und bleibt, wenn der Traeger
 *    spaeter erhoeht. Ein Eintrag der Person (anderer Betrag, entfaellt) geht
 *    beidem vor und braucht einen Grund.
 *  - Prozent vom Monatsbetrag der Regel, ohne Regel kein Prozent-Abzug.
 *    Ohne Regel nur, wenn die Position es erlaubt.
 *  - Aeltere Regeln mit eigenem Abzug derselben Art behalten ihren Betrag
 *    (kein doppelter Abzug); neue Regeln duerfen die Art nicht selbst tragen.
 *  - Monatsumbuchung auch ohne Regel, genau einmal.
 *  - Betraege und Eintraege sind fuer die App-Rolle unveraenderlich (REVOKE).
 *  - Fremder Traeger sieht nichts.
 *
 * Gegenproben (je einmal gemacht, 19.12.2026, danach wiederhergestellt):
 *  - verlangeRecht() in FesteKostenService auskommentiert -> "Recht" wird rot;
 *  - in standardBetrag() Haus und Traeger vertauscht -> "Haus-Betrag" wird rot;
 *  - in festeKostenImMonat() den Zweig "ausRegel" entfernt -> "aeltere Regel"
 *    wird rot (Stromgeld doppelt abgezogen).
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

function monatPlus(monat: string, n: number): string {
  const [j, m] = monat.split("-").map(Number);
  return new Date(Date.UTC(j, m - 1 + n, 1)).toISOString().slice(0, 7);
}
function isoWoche(iso: string): { jahr: number; kw: number } {
  const d = new Date(`${iso}T00:00:00Z`);
  const tag = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - tag);
  const jahresStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return { jahr: d.getUTCFullYear(), kw: Math.ceil(((d.getTime() - jahresStart.getTime()) / 86400000 + 1) / 7) };
}

describe("Feste Kosten: zentral festlegen, automatisch vom HZL abziehen", () => {
  let app: INestApplication;
  let admin: Client;
  let mandantId: string;
  let fremdMandantId: string;
  let token: string;
  let tokenBetreuer: string;
  let tokenFremd: string;
  let hausA: string;
  let hausB: string;
  /** Haus A, mit Regel. */
  let k1: string;
  /** Haus B, ohne Regel. */
  let k2: string;
  /** Haus A, Regel mit eigenem Stromgeld (vor den festen Kosten angelegt). */
  let k3: string;
  let stromgeld: string;
  let spargeld: string;
  const typ: Record<string, string> = {};
  const passwort = "correct horse battery staple";
  const M0 = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" }).slice(0, 7);
  const M1 = monatPlus(M0, 1);
  const M2 = monatPlus(M0, 2);

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    const suffix = randomUUID().slice(0, 8);
    const hash = await bcrypt.hash(passwort, 4);
    const mandant = async (slug: string) =>
      (await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [`Test ${slug}`, slug])).rows[0].id;
    mandantId = await mandant(`test-feste-${suffix}`);
    fremdMandantId = await mandant(`test-feste-fremd-${suffix}`);
    await kontoMitAlterRolle(admin, { mandantId, rolle: "bereichsleitung", email: `l-${suffix}@beispiel.test`, name: "Leitung", passwortHash: hash });
    await kontoMitAlterRolle(admin, { mandantId, rolle: "betreuer", email: `b-${suffix}@beispiel.test`, name: "Betreuer", passwortHash: hash });
    await kontoMitAlterRolle(admin, { mandantId: fremdMandantId, rolle: "bereichsleitung", email: `f-${suffix}@beispiel.test`, name: "Fremd", passwortHash: hash });
    const standort = async (name: string) =>
      (await admin.query<{ id: string }>("INSERT INTO standort (mandant_id, name, adresse) VALUES ($1, $2, 'Weg 1') RETURNING id", [mandantId, name])).rows[0].id;
    hausA = await standort("Haus Ahorn");
    hausB = await standort("Haus Birke");
    const klient = async (vorname: string, az: string, haus: string) => {
      const id = (
        await admin.query<{ id: string }>(
          "INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt) VALUES ($1, $2, 'Test', '1990-01-01', $3, 'Amt') RETURNING id",
          [mandantId, vorname, az]
        )
      ).rows[0].id;
      const zimmer = (await admin.query<{ id: string }>("INSERT INTO zimmer (mandant_id, standort_id, nummer) VALUES ($1, $2, $3) RETURNING id", [mandantId, haus, az])).rows[0].id;
      await admin.query("INSERT INTO belegung (mandant_id, zimmer_id, klient_id, einzug) VALUES ($1, $2, $3, '2025-01-01')", [mandantId, zimmer, id]);
      return id;
    };
    k1 = await klient("Lena", `AZ-F1-${suffix}`, hausA);
    k2 = await klient("Jonas", `AZ-F2-${suffix}`, hausB);
    k3 = await klient("Mia", `AZ-F3-${suffix}`, hausA);
    for (const r of (await admin.query("SELECT id, bezeichnung FROM kassenbuchung_typ WHERE mandant_id = $1", [mandantId])).rows) typ[r.bezeichnung] = r.id;
    stromgeld = typ["Stromgeld"];
    spargeld = typ["Spargeld"];

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    const login = async (slug: string, email: string) =>
      (await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: slug, email, passwort })).body.accessToken;
    token = await login(`test-feste-${suffix}`, `l-${suffix}@beispiel.test`);
    tokenBetreuer = await login(`test-feste-${suffix}`, `b-${suffix}@beispiel.test`);
    tokenFremd = await login(`test-feste-fremd-${suffix}`, `f-${suffix}@beispiel.test`);
  });

  afterAll(async () => {
    try {
      for (const m of [mandantId, fremdMandantId]) {
        for (const t of [
          "feste_kosten_person",
          "feste_kosten_betrag",
          "feste_kosten_haus",
          "feste_kosten",
          "unterschrift",
          "kassenbuchung_teilnehmer",
          "kassenbuchung",
          "kassenbuchung_sammel",
          "auszahlungsregel_abzug",
          "auszahlungsregel",
          "kassenbuch_einstellung",
          "audit_log",
          "belegung",
          "zimmer",
        ]) {
          await admin.query(`DELETE FROM ${t} WHERE mandant_id = $1`, [m]);
        }
        await raeumeKontoMitRolleAuf(admin, m);
        await admin.query("DELETE FROM klient WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM standort WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM benutzer WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM kassenbuchung_typ WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM hauskonto_art WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM mandant WHERE id = $1", [m]);
      }
    } finally {
      await admin.end();
      await app.close();
    }
  });

  const http = () => request(app.getHttpServer());
  const get = (t: string, pfad: string) => http().get(pfad).set("Authorization", `Bearer ${t}`);
  const post = (t: string, pfad: string, body: object) => http().post(pfad).set("Authorization", `Bearer ${t}`).send(body);
  const regel = (klientId: string, abzuege: { typId: string; betragCent: number }[]) =>
    post(token, `/kassenbuchungen/klient/${klientId}/auszahlungsregeln`, {
      giltAb: `${M0}-01`,
      giltBis: null,
      monatsbetragCent: 44900,
      rhythmus: "woechentlich",
      auszahlungstag: 1,
      abzugZeitpunkt: "monatsanfang",
      abzuege,
    });
  const akte = async (klientId: string, monat: string) => {
    const res = await get(token, `/kassenbuchungen/klient/${klientId}/feste-kosten?monat=${monat}`);
    expect(res.status).toBe(200);
    return res.body as { positionen: { typId: string; wirkt: boolean; abzugCent: number | null; quelle: string; hinweis: string | null }[]; regelId: string | null };
  };
  const pos = (a: Awaited<ReturnType<typeof akte>>, typId: string) => a.positionen.find((p) => p.typId === typId)!;
  let stromId = "";
  let sparId = "";

  it("Vorher: eine Regel mit eigenem Stromgeld (wie bisher) und eine ohne Abzüge", async () => {
    expect((await regel(k3, [{ typId: stromgeld, betragCent: 1500 }])).status).toBe(201);
    expect((await regel(k1, [])).status).toBe(201);
  });

  it("Recht: ohne kassenbuch.feste-kosten kein Anlegen (403); Art ohne Abzug-Regel 400; je Art nur einmal 409", async () => {
    const eingabe = {
      typId: stromgeld,
      giltFuer: "alle",
      standortIds: [],
      ohneRegel: true,
      betrag: { standortId: null, giltAb: `${M0}-01`, art: "euro", betragCent: 3000, prozentBp: null },
    };
    expect((await post(tokenBetreuer, "/kassenbuchungen/feste-kosten", eingabe)).status).toBe(403);
    expect((await post(token, "/kassenbuchungen/feste-kosten", { ...eingabe, typId: typ["Sonstiges"] })).status).toBe(400);
    // Kein vergangener Monat: der koennte schon umgebucht sein.
    expect((await post(token, "/kassenbuchungen/feste-kosten", { ...eingabe, betrag: { ...eingabe.betrag, giltAb: `${monatPlus(M0, -1)}-01` } })).status).toBe(400);
    const res = await post(token, "/kassenbuchungen/feste-kosten", eingabe);
    expect(res.status).toBe(201);
    stromId = res.body.find((f: { typId: string }) => f.typId === stromgeld).id;
    expect((await post(token, "/kassenbuchungen/feste-kosten", eingabe)).status).toBe(409);
    const spar = await post(token, "/kassenbuchungen/feste-kosten", {
      ...eingabe,
      typId: spargeld,
      betrag: { standortId: null, giltAb: `${M0}-01`, art: "prozent", betragCent: null, prozentBp: 500 },
    });
    expect(spar.status).toBe(201);
    sparId = spar.body.find((f: { typId: string }) => f.typId === spargeld).id;
  });

  it("Akte: Euro und 5 % vom Monatsbetrag mit Regel; ohne Regel nur Euro; ältere Regel behält ihr Stromgeld", async () => {
    const a1 = await akte(k1, M0);
    expect(pos(a1, stromgeld)).toMatchObject({ wirkt: true, abzugCent: 3000, quelle: "traeger" });
    expect(pos(a1, spargeld)).toMatchObject({ wirkt: true, abzugCent: 2245 });
    const a2 = await akte(k2, M0);
    expect(a2.regelId).toBeNull();
    expect(pos(a2, stromgeld)).toMatchObject({ wirkt: true, abzugCent: 3000 });
    expect(pos(a2, spargeld)).toMatchObject({ wirkt: false, abzugCent: null });
    expect(pos(a2, spargeld).hinweis).toMatch(/Auszahlungsregel/);
    const a3 = await akte(k3, M0);
    expect(pos(a3, stromgeld)).toMatchObject({ wirkt: true, abzugCent: 1500, quelle: "regel" });
  });

  it("Neue Regel darf eine feste Kostenposition nicht selbst als Abzug tragen", async () => {
    const res = await post(token, `/kassenbuchungen/klient/${k2}/auszahlungsregeln`, {
      giltAb: `${M2}-01`,
      giltBis: null,
      monatsbetragCent: 44900,
      rhythmus: "woechentlich",
      auszahlungstag: 1,
      abzugZeitpunkt: "monatsanfang",
      abzuege: [{ typId: stromgeld, betragCent: 1000 }],
    });
    expect(res.status).toBe(400);
  });

  it("Haus-Betrag geht vor, Träger-Erhöhung ab nächstem Monat wirkt bei allen mit Standard, nicht beim Haus mit eigenem Betrag", async () => {
    const haus = await post(token, `/kassenbuchungen/feste-kosten/${stromId}/betraege`, { standortId: hausB, giltAb: `${M1}-01`, art: "euro", betragCent: 2500, prozentBp: null });
    expect(haus.status).toBe(201);
    const vorschau = await post(token, `/kassenbuchungen/feste-kosten/${stromId}/betrag-vorschau`, { standortId: null, giltAb: `${M1}-01`, art: "euro", betragCent: 3250, prozentBp: null });
    expect(vorschau.status).toBe(201);
    // k1 (Haus A, Standard). k2 hat den Haus-Betrag, k3 den Betrag aus der Regel.
    expect(vorschau.body).toMatchObject({ betroffen: 1, ohneRest: [] });
    expect((await post(token, `/kassenbuchungen/feste-kosten/${stromId}/betraege`, { standortId: null, giltAb: `${M1}-01`, art: "euro", betragCent: 3250, prozentBp: null })).status).toBe(201);
    expect(pos(await akte(k1, M0), stromgeld).abzugCent).toBe(3000);
    expect(pos(await akte(k1, M1), stromgeld)).toMatchObject({ abzugCent: 3250, quelle: "traeger" });
    expect(pos(await akte(k2, M1), stromgeld)).toMatchObject({ abzugCent: 2500, quelle: "haus" });
    expect(pos(await akte(k3, M1), stromgeld)).toMatchObject({ abzugCent: 1500, quelle: "regel" });
  });

  it("HZL-Woche: der Wochenanteil rechnet mit den festen Kosten des Monats", async () => {
    // Zweiter Montag des naechsten Monats: Termin 2 von 4 im Monat M1.
    let d = new Date(`${M1}-08T00:00:00Z`);
    while (d.getUTCDay() !== 1) d = new Date(d.getTime() + 86400000);
    const { jahr, kw } = isoWoche(d.toISOString().slice(0, 10));
    const w = await get(token, `/kassenbuchungen/wochenuebersicht?jahr=${jahr}&kw=${kw}&standortId=${hausA}`);
    expect(w.status).toBe(200);
    const r = w.body.find((e: { klientId: string }) => e.klientId === k1)?.regel;
    // 449,00 − 32,50 Strom − 22,45 Spargeld (5 %) = 394,05; ¼ = 98,51
    expect(r).toMatchObject({ art: "auszahlung", monat: M1, restCent: 39405, betragCent: 9851 });
  });

  it("Person: „entfällt“ und „anderer Betrag“ brauchen einen Grund und gehen dem Standard vor; nicht rückwirkend", async () => {
    const ziel = `/kassenbuchungen/klient/${k1}/feste-kosten/${stromId}`;
    const basis = { giltAb: `${M1}-01`, art: null, betragCent: null, prozentBp: null };
    expect((await post(token, ziel, { ...basis, wirkung: "entfaellt", grund: "" })).status).toBe(400);
    expect((await post(token, ziel, { ...basis, giltAb: `${monatPlus(M0, -1)}-01`, wirkung: "entfaellt", grund: "Eigener Zähler" })).status).toBe(400);
    expect((await post(tokenBetreuer, ziel, { ...basis, wirkung: "entfaellt", grund: "Eigener Zähler" })).status).toBe(403);
    const ok = await post(token, ziel, { ...basis, wirkung: "entfaellt", grund: "Eigener Zähler" });
    expect(ok.status).toBe(201);
    expect(pos(await akte(k1, M1), stromgeld)).toMatchObject({ wirkt: false });
    expect(pos(await akte(k1, M0), stromgeld)).toMatchObject({ wirkt: true, abzugCent: 3000 });
    const anders = await post(token, `/kassenbuchungen/klient/${k1}/feste-kosten/${sparId}`, {
      giltAb: `${M1}-01`,
      wirkung: "betrag",
      art: "euro",
      betragCent: 1000,
      prozentBp: null,
      grund: "Vereinbarung mit dem Amt",
    });
    expect(anders.status).toBe(201);
    expect(pos(await akte(k1, M1), spargeld)).toMatchObject({ wirkt: true, abzugCent: 1000, quelle: "person" });
  });

  it("Zu hoch: wenn bei jemandem nichts zum Auszahlen bliebe, lehnt der Server den Betrag ab (409, mit Namen)", async () => {
    const res = await post(token, `/kassenbuchungen/feste-kosten/${sparId}/betraege`, { standortId: null, giltAb: `${M2}-01`, art: "prozent", betragCent: null, prozentBp: 9999 });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/Lena Test|Mia Test/);
  });

  it("Monatsumbuchung: auch ohne Regel (k2), mit festen Kosten und Prozent (k1), genau einmal", async () => {
    const offen = await get(token, "/kassenbuchungen/monatsumbuchungen");
    expect(offen.status).toBe(200);
    const fuer = (k: string) => offen.body.find((m: { klientId: string; monat: string }) => m.klientId === k && m.monat === M0);
    expect(fuer(k1)).toMatchObject({ summeCent: 5245, faellig: true });
    expect(fuer(k2)).toMatchObject({ summeCent: 3000, faellig: true, regelId: null });
    expect(fuer(k3)).toMatchObject({ summeCent: 1500 + 2245 });
    const auswahl = { eintraege: [k1, k2].map((klientId) => ({ klientId, monat: M0 })) };
    const erst = await post(token, "/kassenbuchungen/monatsumbuchungen", auswahl);
    expect(erst.body.every((e: { ok: boolean }) => e.ok)).toBe(true);
    const summe = async (k: string) =>
      (await admin.query("SELECT COALESCE(SUM(betrag_cent),0)::int AS s FROM kassenbuchung WHERE klient_id = $1 AND topf = 'verfuegbar' AND NOT storniert", [k])).rows[0].s;
    expect(await summe(k2)).toBe(-3000);
    const zweit = await post(token, "/kassenbuchungen/monatsumbuchungen", auswahl);
    expect(zweit.body.every((e: { ok: boolean }) => !e.ok)).toBe(true);
    expect(await summe(k2)).toBe(-3000);
    // Ein umgebuchter Monat laesst sich bei der Person nicht mehr aendern.
    const spaet = await post(token, `/kassenbuchungen/klient/${k2}/feste-kosten/${stromId}`, {
      giltAb: `${M0}-01`,
      wirkung: "entfaellt",
      art: null,
      betragCent: null,
      prozentBp: null,
      grund: "zu spät",
    });
    expect(spaet.status).toBe(409);
  });

  it("Position „nur in Häusern“ und „ohne Regel“ aus: wirkt nur, wo eingestellt", async () => {
    const res = await http()
      .patch(`/kassenbuchungen/feste-kosten/${stromId}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ giltFuer: "haeuser", standortIds: [hausA], ohneRegel: false });
    expect(res.status).toBe(200);
    expect(pos(await akte(k2, M1), stromgeld)).toMatchObject({ wirkt: false });
    expect(pos(await akte(k2, M1), stromgeld).hinweis).toMatch(/Haus Birke/);
  });

  it("Datenbank: Beträge und Personen-Einträge kann die App-Rolle nicht ändern", async () => {
    const appRolle = new Client({ connectionString: process.env.APP_DATABASE_URL });
    await appRolle.connect();
    try {
      for (const sql of ["UPDATE feste_kosten_betrag SET betrag_cent = 1", "UPDATE feste_kosten_person SET grund = 'x'", "UPDATE feste_kosten SET typ_id = typ_id"]) {
        await appRolle.query("BEGIN");
        await appRolle.query("SELECT set_config('app.mandant_id', $1, true)", [mandantId]);
        await expect(appRolle.query(sql)).rejects.toThrow(/permission denied/);
        await appRolle.query("ROLLBACK");
      }
    } finally {
      await appRolle.end();
    }
  });

  it("Mandantentrennung: ein fremder Träger sieht keine festen Kosten und keine Akte", async () => {
    const liste = await get(tokenFremd, "/kassenbuchungen/feste-kosten");
    expect(liste.status).toBe(200);
    expect(liste.body).toEqual([]);
    expect((await get(tokenFremd, `/kassenbuchungen/klient/${k1}/feste-kosten?monat=${M0}`)).status).toBe(404);
    expect((await post(tokenFremd, `/kassenbuchungen/feste-kosten/${stromId}/betraege`, { standortId: null, giltAb: `${M1}-01`, art: "euro", betragCent: 100, prozentBp: null })).status).toBe(404);
  });
});
