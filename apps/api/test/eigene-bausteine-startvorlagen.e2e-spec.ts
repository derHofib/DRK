/**
 * Eigene Bausteine und PDF-Startvorlagen (Konzept formular-editor-neu,
 * Stufe 4, Migration 0100, 06.12.2026).
 *
 * Geprueft wird, was die Oberflaeche nicht allein zusichern darf:
 *  - nur wer Formulare verwaltet, darf Bausteine/Startvorlagen merken, sehen, loeschen
 *  - ein fremder Traeger sieht nichts und kann nichts benutzen, auch nicht
 *    direkt in der Datenbank (RLS; Gegenprobe siehe Commit)
 *  - ein gemerkter Baustein wird wie ein Formular geprueft (400 bei Unsinn),
 *    sein Inhalt ist in der Datenbank nicht aenderbar (nur der Name)
 *  - eine Startvorlage uebernimmt Kopf, Logo, Schrift, Farbe -- NICHT die
 *    Feldauswahl, Beschriftungen, Reihenfolge und Feld-Bausteine
 *  - ein Export aus einer Startvorlage ist eine Abschrift: Loeschen der Vorlage
 *    aendert ihn nicht; ein Logo bleibt loeschbar, die Vorlage verliert es nur
 */
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as bcrypt from "bcryptjs";
import { Client } from "pg";
import sharp from "sharp";
import request from "supertest";
import { pdfFreiBaustein, pdfStartvorlageAus, pdfGestaltungVorgabe } from "@zimmerakte/shared";
import { AppModule } from "../src/app.module";
import { kontoMitAlterRolle, raeumeKontoMitRolleAuf, type AlteRolle } from "./support/konto-mit-rolle";

const ABSCHNITT = {
  typ: "abschnitt",
  schluessel: "anschrift",
  beschriftung: "Anschrift",
  kinder: [
    { typ: "kurztext", schluessel: "strasse", beschriftung: "Straße" },
    { typ: "kurztext", schluessel: "plz", beschriftung: "PLZ", breite: "drittel" },
    { typ: "kurztext", schluessel: "ort", beschriftung: "Ort", breite: "halb" },
  ],
};

describe("Eigene Bausteine und PDF-Startvorlagen", () => {
  let app: INestApplication;
  let admin: Client;
  let appRolle: Client;
  const passwort = "correct horse battery staple";
  const suffix = randomUUID().slice(0, 8);
  const mandanten: string[] = [];

  let mandantA: string;
  let mandantB: string;
  let leitungA: string;
  let betreuerA: string;
  let traegerA: string;
  let leitungB: string;

  async function mandant(name: string) {
    const slug = `test-eigen-${name}-${suffix}`;
    const { rows } = await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [`Testmandant Eigen ${name} ${suffix}`, slug]);
    mandanten.push(rows[0].id);
    return { id: rows[0].id, slug };
  }

  async function konto(m: { id: string; slug: string }, rolle: AlteRolle, kurz: string) {
    const email = `${kurz}-${suffix}@beispiel.test`;
    await kontoMitAlterRolle(admin, { mandantId: m.id, rolle, email, name: `Person ${kurz}`, passwortHash: await bcrypt.hash(passwort, 4) });
    const res = await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: m.slug, email, passwort });
    return res.body.accessToken as string;
  }

  const http = () => request(app.getHttpServer());
  const als = (token: string) => ({
    get: (url: string) => http().get(url).set("Authorization", `Bearer ${token}`),
    post: (url: string, body: object = {}) => http().post(url).set("Authorization", `Bearer ${token}`).send(body),
    put: (url: string, body: object) => http().put(url).set("Authorization", `Bearer ${token}`).send(body),
    patch: (url: string, body: object) => http().patch(url).set("Authorization", `Bearer ${token}`).send(body),
    del: (url: string) => http().delete(url).set("Authorization", `Bearer ${token}`),
  });

  async function alsApp<T>(mandantId: string, fn: (c: Client) => Promise<T>): Promise<T> {
    await appRolle.query("BEGIN");
    try {
      await appRolle.query("SELECT set_config('app.mandant_id', $1, true)", [mandantId]);
      return await fn(appRolle);
    } finally {
      await appRolle.query("ROLLBACK");
    }
  }

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    appRolle = new Client({ connectionString: process.env.APP_DATABASE_URL });
    await appRolle.connect();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();

    const a = await mandant("a");
    const b = await mandant("b");
    mandantA = a.id;
    mandantB = b.id;
    leitungA = await konto(a, "einrichtungsleitung", "e-leitung-a");
    betreuerA = await konto(a, "betreuer", "e-betreuer-a");
    traegerA = await konto(a, "bereichsleitung", "e-traeger-a");
    leitungB = await konto(b, "bereichsleitung", "e-leitung-b");
  });

  afterAll(async () => {
    try {
      await admin.query("ALTER TABLE formular_version DISABLE TRIGGER formular_version_eingefroren");
      for (const m of mandanten) {
        for (const t of [
          "formular_baustein_eigen",
          "pdf_startvorlage",
          "pdf_export_erzeugt",
          "pdf_export_version",
          "pdf_export",
          "traeger_datei",
          "formular_anheftung",
          "formular_standort",
          "formular_version",
          "formular",
          "benutzer_standort",
          "standort",
        ]) {
          await admin.query(`DELETE FROM ${t} WHERE mandant_id = $1`, [m]);
        }
        await raeumeKontoMitRolleAuf(admin, m);
        await admin.query("DELETE FROM audit_log WHERE mandant_id = $1", [m]).catch(() => undefined);
        await admin.query("DELETE FROM benutzer WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM kassenbuchung_typ WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM mandant WHERE id = $1", [m]);
      }
    } finally {
      await admin.query("ALTER TABLE formular_version ENABLE TRIGGER formular_version_eingefroren");
      await appRolle.end();
      await admin.end();
      await app.close();
    }
  });

  // -------------------------------------------------------------------------
  // Eigene Bausteine
  // -------------------------------------------------------------------------

  let bausteinId: string;

  it("Merken nur mit dem Recht, Formulare zu verwalten", async () => {
    expect((await als(betreuerA).get("/formular-bausteine")).status).toBe(403);
    expect((await als(betreuerA).post("/formular-bausteine", { name: "Anschrift", baustein: ABSCHNITT })).status).toBe(403);

    const res = await als(leitungA).post("/formular-bausteine", { name: "  Anschrift  ", baustein: ABSCHNITT });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ name: "Anschrift", baustein: ABSCHNITT, angelegtVonName: "Person e-leitung-a" });
    bausteinId = res.body.id;
    const liste = await als(leitungA).get("/formular-bausteine");
    expect(liste.status).toBe(200);
    expect(liste.body.map((b: { id: string }) => b.id)).toEqual([bausteinId]);
  });

  it("ein gemerkter Baustein wird geprueft wie ein Formular", async () => {
    const kaputt = [
      { name: "", baustein: ABSCHNITT },
      { name: "Ohne Beschriftung", baustein: { typ: "kurztext", schluessel: "x" } },
      { name: "Doppelt", baustein: { ...ABSCHNITT, kinder: [ABSCHNITT.kinder[0], ABSCHNITT.kinder[0]] } },
      { name: "Schluessel", baustein: { typ: "kurztext", schluessel: "Mit Leerzeichen", beschriftung: "x" } },
      { name: "Kein Objekt", baustein: [ABSCHNITT] },
      { name: "Zu gross", baustein: { typ: "hinweis", schluessel: "gross", beschriftung: "", text: "x".repeat(70_000) } },
    ];
    for (const k of kaputt) {
      const res = await als(leitungA).post("/formular-bausteine", k);
      expect([k.name, res.status]).toEqual([k.name, 400]);
    }
  });

  it("fremde Traeger sehen und loeschen nichts, auch nicht direkt in der Datenbank", async () => {
    expect((await als(leitungB).get("/formular-bausteine")).body).toEqual([]);
    expect((await als(leitungB).del(`/formular-bausteine/${bausteinId}`)).status).toBe(404);
    expect((await als(leitungB).patch(`/formular-bausteine/${bausteinId}`, { name: "Gekapert" })).status).toBe(404);
    const zaehle = (m: string) => alsApp(m, async (c) => (await c.query("SELECT count(*)::int AS n FROM formular_baustein_eigen WHERE id = $1", [bausteinId])).rows[0].n);
    expect(await zaehle(mandantA)).toBe(1);
    expect(await zaehle(mandantB)).toBe(0);
    // Schreiben in den fremden Traeger scheitert an der Policy (WITH CHECK = USING).
    await alsApp(mandantB, async (c) => {
      await expect(
        c.query("INSERT INTO formular_baustein_eigen (mandant_id, name, baustein) VALUES ($1, 'x', '{}'::jsonb)", [mandantA])
      ).rejects.toThrow(/row-level security/);
    });
  });

  it("Umbenennen ja, den Inhalt aendert die App nicht (nur neu merken)", async () => {
    const res = await als(leitungA).patch(`/formular-bausteine/${bausteinId}`, { name: "Anschrift (kurz)" });
    expect(res.status).toBe(200);
    expect(res.body.name).toBe("Anschrift (kurz)");
    await alsApp(mandantA, async (c) => {
      await expect(c.query("UPDATE formular_baustein_eigen SET baustein = '{}'::jsonb WHERE id = $1", [bausteinId])).rejects.toThrow(/permission denied/);
    });
  });

  it("Loeschen entfernt nur den gemerkten Baustein", async () => {
    expect((await als(leitungA).del(`/formular-bausteine/${bausteinId}`)).status).toBe(200);
    expect((await als(leitungA).get("/formular-bausteine")).body).toEqual([]);
    expect((await als(leitungA).del(`/formular-bausteine/${bausteinId}`)).status).toBe(404);
  });

  // -------------------------------------------------------------------------
  // PDF-Startvorlagen
  // -------------------------------------------------------------------------

  let formularEins: string;
  let formularZwei: string;
  let quelleId: string;
  let logoId: string;
  let vorlageId: string;

  it("„Als Startvorlage merken“ uebernimmt Kopf, Logo, Schrift, Farbe, aber nicht die Felder", async () => {
    formularEins = (await als(leitungA).post("/formulare", { name: "Hilfeplangespräch" })).body.id;
    formularZwei = (await als(leitungA).post("/formulare", { name: "Hausbesuch" })).body.id;

    const png = await sharp({ create: { width: 400, height: 120, channels: 3, background: "#c00000" } }).png().toBuffer();
    logoId = (await http().post("/traeger-dateien/logo").set("Authorization", `Bearer ${traegerA}`).set("Content-Type", "image/png").send(png)).body.id;

    const neu = await als(leitungA).post(`/formulare/${formularEins}/pdf-exporte`, { name: "Bericht", vorlage: "frei" });
    expect(neu.status).toBe(201);
    quelleId = neu.body.id;
    const g = neu.body.gestaltung;
    const frei = {
      ...g.frei,
      erste: [
        pdfFreiBaustein({ id: "kopf", art: "text", x: 20, y: 10, b: 100, h: 10, text: "**{traeger.name}**" }),
        pdfFreiBaustein({ id: "logo", art: "logo", x: 150, y: 10, b: 40, h: 15 }),
        pdfFreiBaustein({ id: "f1", art: "feld", x: 20, y: 60, b: 80, h: 10, feld: "anlass" }),
        pdfFreiBaustein({ id: "k1", art: "ankreuz", x: 20, y: 80, b: 80, h: 10, feld: "teilgenommen" }),
        pdfFreiBaustein({ id: "u1", art: "unterschrift", x: 20, y: 250, b: 80, h: 20, feld: "unterschriften", platz: "p1" }),
      ],
      folge: [pdfFreiBaustein({ id: "f2", art: "feld", x: 20, y: 20, b: 80, h: 10, feld: "anlass" })],
    };
    const gestaltung = {
      ...g,
      farbe: "#e60005",
      schrift: "liberation-serif",
      fusszeileLinks: "{traeger.name} · {traeger.iban}",
      felder: ["anlass"],
      beschriftungen: { anlass: false },
      reihenfolge: ["teil_b", "teil_a"],
      frei,
    };
    const gespeichert = await als(leitungA).put(`/pdf-exporte/${quelleId}`, { name: "Bericht", zielgruppe: "extern", logoId, gestaltung });
    expect(gespeichert.status).toBe(200);

    expect((await als(betreuerA).post(`/pdf-exporte/${quelleId}/als-startvorlage`, { name: "Briefkopf" })).status).toBe(403);
    expect((await als(leitungB).post(`/pdf-exporte/${quelleId}/als-startvorlage`, { name: "Briefkopf" })).status).toBe(404);
    expect((await als(leitungA).post(`/pdf-exporte/${quelleId}/als-startvorlage`, { name: " " })).status).toBe(400);

    const res = await als(leitungA).post(`/pdf-exporte/${quelleId}/als-startvorlage`, { name: "Briefkopf Träger" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ name: "Briefkopf Träger", vorlage: "frei", logoId, kopiertAus: "Hilfeplangespräch › Bericht" });
    vorlageId = res.body.id;

    const { rows } = await admin.query("SELECT gestaltung FROM pdf_startvorlage WHERE id = $1", [vorlageId]);
    const gemerkt = rows[0].gestaltung;
    expect(gemerkt).toMatchObject({ farbe: "#e60005", schrift: "liberation-serif", fusszeileLinks: "{traeger.name} · {traeger.iban}" });
    expect(gemerkt).toMatchObject({ felder: "alle", beschriftungen: {}, reihenfolge: [] });
    expect(gemerkt.frei.erste.map((e: { id: string }) => e.id)).toEqual(["kopf", "logo", "u1"]);
    expect(gemerkt.frei.erste[2]).toMatchObject({ art: "unterschrift", feld: "", platz: "" });
    expect(gemerkt.frei.folge).toEqual([]);
  });

  it("ein neuer Export aus der Startvorlage ist eine Abschrift; Loeschen der Vorlage aendert ihn nicht", async () => {
    expect((await als(leitungA).get("/pdf-startvorlagen")).body.map((v: { id: string }) => v.id)).toEqual([vorlageId]);
    expect((await als(betreuerA).get("/pdf-startvorlagen")).status).toBe(403);

    const res = await als(leitungA).post(`/formulare/${formularZwei}/pdf-exporte`, { name: "Bericht Hausbesuch", startvorlage: vorlageId });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ formularId: formularZwei, logoId, kopiertAus: "Startvorlage › Briefkopf Träger", versionNummer: 1 });
    expect(res.body.gestaltung).toMatchObject({ vorlage: "frei", farbe: "#e60005", felder: "alle", beschriftungen: {}, reihenfolge: [] });
    const exportId = res.body.id;

    // Nicht zugleich Kopie und Startvorlage -- was gewaenne?
    expect((await als(leitungA).post(`/formulare/${formularZwei}/pdf-exporte`, { name: "x", startvorlage: vorlageId, kopieVon: quelleId })).status).toBe(400);

    expect((await als(leitungA).patch(`/pdf-startvorlagen/${vorlageId}`, { name: "Briefkopf neu" })).body.name).toBe("Briefkopf neu");
    expect((await als(leitungA).del(`/pdf-startvorlagen/${vorlageId}`)).status).toBe(200);
    const danach = await als(leitungA).get(`/pdf-exporte/${exportId}`);
    expect(danach.body).toMatchObject({ logoId, kopiertAus: "Startvorlage › Briefkopf Träger", versionNummer: 1 });
    expect(danach.body.gestaltung.farbe).toBe("#e60005");
    expect((await als(leitungA).post(`/formulare/${formularZwei}/pdf-exporte`, { name: "x", startvorlage: vorlageId })).status).toBe(404);
  });

  it("fremde Traeger sehen und benutzen keine Startvorlage; ein Logo bleibt loeschbar", async () => {
    const v = (await als(leitungA).post(`/pdf-exporte/${quelleId}/als-startvorlage`, { name: "Nur A" })).body;
    expect((await als(leitungB).get("/pdf-startvorlagen")).body).toEqual([]);
    const formularB = (await als(leitungB).post("/formulare", { name: "Formular B" })).body.id;
    expect((await als(leitungB).post(`/formulare/${formularB}/pdf-exporte`, { name: "x", startvorlage: v.id })).status).toBe(404);
    expect((await als(leitungB).del(`/pdf-startvorlagen/${v.id}`)).status).toBe(404);
    const zaehle = (m: string) => alsApp(m, async (c) => (await c.query("SELECT count(*)::int AS n FROM pdf_startvorlage WHERE id = $1", [v.id])).rows[0].n);
    expect(await zaehle(mandantA)).toBe(1);
    expect(await zaehle(mandantB)).toBe(0);
    await alsApp(mandantA, async (c) => {
      await expect(c.query("UPDATE pdf_startvorlage SET gestaltung = '{}'::jsonb WHERE id = $1", [v.id])).rejects.toThrow(/permission denied/);
    });

    // Ein Logo, das nur noch eine Startvorlage benutzt, haelt das Loeschen
    // nicht auf: die Vorlage verliert es nur. (Exporte halten ihr Logo fest,
    // deshalb kommt die Vorlage aus einem nie veroeffentlichten Formular, das
    // samt Exporten wieder geloescht wird.)
    const png = await sharp({ create: { width: 300, height: 100, channels: 3, background: "#0050a0" } }).png().toBuffer();
    const logoZwei = (await http().post("/traeger-dateien/logo").set("Authorization", `Bearer ${traegerA}`).set("Content-Type", "image/png").send(png)).body.id;
    const formularDrei = (await als(leitungA).post("/formulare", { name: "Nur für die Vorlage" })).body.id;
    const e = (await als(leitungA).post(`/formulare/${formularDrei}/pdf-exporte`, { name: "Kopf", vorlage: "brief" })).body;
    expect((await als(leitungA).put(`/pdf-exporte/${e.id}`, { name: "Kopf", zielgruppe: "extern", logoId: logoZwei, gestaltung: e.gestaltung })).status).toBe(200);
    const mitLogo = (await als(leitungA).post(`/pdf-exporte/${e.id}/als-startvorlage`, { name: "Mit zweitem Logo" })).body;
    expect(mitLogo.logoId).toBe(logoZwei);
    expect((await als(traegerA).del(`/traeger-dateien/${logoZwei}`)).status).toBe(400);
    expect((await als(leitungA).del(`/formulare/${formularDrei}`)).status).toBe(200);
    expect((await als(traegerA).del(`/traeger-dateien/${logoZwei}`)).status).toBe(200);
    const liste = (await als(leitungA).get("/pdf-startvorlagen")).body;
    expect(liste.find((x: { id: string }) => x.id === mitLogo.id)).toMatchObject({ logoId: null });
    expect(liste.find((x: { id: string }) => x.id === v.id)).toMatchObject({ logoId });
  });

  it("pdfStartvorlageAus laesst eine gefuehrte Gestaltung bis auf die Feldbezuege unveraendert", () => {
    const g = { ...pdfGestaltungVorgabe("brief"), titel: "Bericht", felder: ["a"], beschriftungen: { a: false }, reihenfolge: ["x"] };
    expect(pdfStartvorlageAus(g)).toEqual({ ...g, felder: "alle", beschriftungen: {}, reihenfolge: [] });
  });
});
