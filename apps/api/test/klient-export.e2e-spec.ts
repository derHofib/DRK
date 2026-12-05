/**
 * Akte exportieren (Konzept klienten-export, Migration 0093). Kernaussagen:
 *
 * 1. Nur mit dem Recht klienten.exportieren; ein fremder Traeger sieht die
 *    Akte nicht einmal (404).
 * 2. Der Baum zeigt nur, was im Zeitraum liegt und was die Person lesen darf;
 *    die Auswahl beim Export wird gegen genau diesen Baum geprueft.
 * 3. ZIP und PDF enthalten genau das Gewaehlte; Anhaenge im Original.
 * 4. Jeder Export steht im Verlauf und in klient_export, das sich weder
 *    aendern noch loeschen laesst.
 */
import "reflect-metadata";
import { createHash, randomUUID } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as bcrypt from "bcryptjs";
import { PDFDocument } from "pdf-lib";
import { Client } from "pg";
import sharp from "sharp";
import request from "supertest";
import type { FormularDefinition, KlientExportInhaltDto, KlientExportKnotenDto } from "@zimmerakte/shared";
import { AppModule } from "../src/app.module";
import { crc32 } from "../src/buchhaltung/zip";
import { kontoMitAlterRolle, raeumeKontoMitRolleAuf, type AlteRolle } from "./support/konto-mit-rolle";

const DEFINITION: FormularDefinition = {
  bausteine: [{ typ: "kurztext", schluessel: "anlass", beschriftung: "Anlass", pflicht: true }],
};

/** Unabhaengiger ZIP-Leser (wie im DATEV-Test): Zentralverzeichnis, entpacken, CRC. */
function entpacke(zip: Buffer): Map<string, Buffer> {
  const ende = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (ende < 0) throw new Error("kein ZIP-Ende");
  const anzahl = zip.readUInt16LE(ende + 10);
  let pos = zip.readUInt32LE(ende + 16);
  const dateien = new Map<string, Buffer>();
  for (let i = 0; i < anzahl; i++) {
    const crc = zip.readUInt32LE(pos + 16);
    const gepackt = zip.readUInt32LE(pos + 20);
    const nameLaenge = zip.readUInt16LE(pos + 28);
    const extra = zip.readUInt16LE(pos + 30);
    const kommentar = zip.readUInt16LE(pos + 32);
    const lokal = zip.readUInt32LE(pos + 42);
    const name = zip.subarray(pos + 46, pos + 46 + nameLaenge).toString("utf8");
    const start = lokal + 30 + zip.readUInt16LE(lokal + 26) + zip.readUInt16LE(lokal + 28);
    const inhalt = inflateRawSync(zip.subarray(start, start + gepackt));
    if (crc32(inhalt) !== crc) throw new Error(`CRC falsch: ${name}`);
    dateien.set(name, inhalt);
    pos += 46 + nameLaenge + extra + kommentar;
  }
  return dateien;
}

function blaetter(baum: KlientExportKnotenDto[]): KlientExportKnotenDto[] {
  return baum.flatMap((k) => (k.kinder ? blaetter(k.kinder) : [k]));
}
function finde(baum: KlientExportKnotenDto[], schluessel: string): KlientExportKnotenDto | undefined {
  for (const k of baum) {
    if (k.schluessel === schluessel) return k;
    const t = k.kinder ? finde(k.kinder, schluessel) : undefined;
    if (t) return t;
  }
  return undefined;
}

describe("Akte exportieren", () => {
  let app: INestApplication;
  let admin: Client;
  let appRolle: Client;
  const passwort = "correct horse battery staple";
  const suffix = randomUUID().slice(0, 8);
  const mandanten: string[] = [];

  let mandantA: string;
  let leitungA: string;
  let betreuerA: string;
  let leitungB: string;
  let klientId: string;
  let berichtNov2: string;
  let berichtNov24: string;
  let berichtOkt: string;
  let protokollId: string;
  let foto: Buffer;

  const NOV = { von: "2026-11-01", bis: "2026-11-30" };

  async function mandant(name: string) {
    const slug = `test-klientexport-${name}-${suffix}`;
    const { rows } = await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [`Testmandant Export ${name} ${suffix}`, slug]);
    mandanten.push(rows[0].id);
    return { id: rows[0].id, slug };
  }
  async function konto(m: { id: string; slug: string }, rolle: AlteRolle, kurz: string) {
    const email = `${kurz}-${suffix}@beispiel.test`;
    await kontoMitAlterRolle(admin, { mandantId: m.id, rolle, email, name: `Person ${kurz}`, passwortHash: await bcrypt.hash(passwort, 4) });
    const res = await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: m.slug, email, passwort });
    const { rows } = await admin.query<{ id: string }>("SELECT id FROM benutzer WHERE email = $1", [email]);
    return { token: res.body.accessToken as string, id: rows[0].id };
  }

  const http = () => request(app.getHttpServer());
  const als = (token: string) => ({
    get: (url: string) => http().get(url).set("Authorization", `Bearer ${token}`),
    post: (url: string, body: object = {}) => http().post(url).set("Authorization", `Bearer ${token}`).send(body),
    datei: (url: string, body: object) =>
      http()
        .post(url)
        .set("Authorization", `Bearer ${token}`)
        .send(body)
        .buffer(true)
        .parse((res, cb) => {
          const teile: Buffer[] = [];
          res.on("data", (t: Buffer) => teile.push(t));
          res.on("end", () => cb(null, Buffer.concat(teile)));
        }),
  });

  async function inhalt(token: string, z: { von: string; bis: string } | null = NOV) {
    return als(token).get(`/klient-export/${klientId}/inhalt${z ? `?von=${z.von}&bis=${z.bis}` : ""}`);
  }
  async function exportZaehlen() {
    const { rows } = await admin.query<{ n: number }>("SELECT count(*)::int AS n FROM klient_export WHERE klient_id = $1", [klientId]);
    return rows[0].n;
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
    const leitung = await konto(a, "einrichtungsleitung", "x-leitung-a");
    leitungA = leitung.token;
    betreuerA = (await konto(a, "betreuer", "x-betreuer-a")).token;
    leitungB = (await konto(b, "bereichsleitung", "x-leitung-b")).token;

    const s = await admin.query<{ id: string }>("INSERT INTO standort (mandant_id, name, adresse) VALUES ($1, 'Haus am Park', 'Parkweg 1') RETURNING id", [a.id]);
    const k = await admin.query<{ id: string }>(
      "INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt) VALUES ($1, 'Mara', 'Keller', '2005-03-01', 'BW-2026-010', 'Jugendamt Beispiel') RETURNING id",
      [a.id]
    );
    klientId = k.rows[0].id;
    const z = await admin.query<{ id: string }>("INSERT INTO zimmer (mandant_id, standort_id, nummer) VALUES ($1, $2, '1.01') RETURNING id", [a.id, s.rows[0].id]);
    await admin.query("INSERT INTO belegung (mandant_id, zimmer_id, klient_id, einzug) VALUES ($1, $2, $3, '2026-03-01')", [a.id, z.rows[0].id, klientId]);
    await admin.query("INSERT INTO klient_kontakt (mandant_id, klient_id, name, beziehung) VALUES ($1, $2, 'Eva Keller', 'Mutter')", [a.id, klientId]);

    const tb = async (datum: string, text: string) =>
      (
        await admin.query<{ id: string }>(
          "INSERT INTO tagesbericht (mandant_id, klient_id, autor_id, datum, text) VALUES ($1, $2, $3, $4, $5) RETURNING id",
          [a.id, klientId, leitung.id, datum, text]
        )
      ).rows[0].id;
    berichtOkt = await tb("2026-10-15", "Oktober, ausserhalb");
    berichtNov2 = await tb("2026-11-02", "Ruhiger Tag.");
    berichtNov24 = await tb("2026-11-24", "Zimmer aufgeräumt, Foto anbei.");
    foto = await sharp({ create: { width: 60, height: 40, channels: 3, background: "#3a7" } }).png().toBuffer();
    await admin.query(
      "INSERT INTO tagesbericht_dokument (mandant_id, tagesbericht_id, dateiname, mime_type, inhalt, inhalt_hash) VALUES ($1, $2, 'Zimmer: vorher.png', 'image/png', $3, $4)",
      [a.id, berichtNov24, foto, createHash("sha256").update(foto).digest("hex")]
    );

    await admin.query(
      "INSERT INTO klient_eintrag (mandant_id, klient_id, art, zeitpunkt, text, autor_id) VALUES ($1, $2, 'notiz', '2026-11-10T09:00:00Z', 'Telefonat mit Schule', $3), ($1, $2, 'notiz', '2026-09-10T09:00:00Z', 'September', $3)",
      [a.id, klientId, leitung.id]
    );
    const typ = await admin.query<{ id: string }>("SELECT id FROM kassenbuchung_typ WHERE mandant_id = $1 AND bezeichnung = 'HZL'", [a.id]);
    await admin.query(
      `INSERT INTO kassenbuchung (mandant_id, klient_id, datum, betrag_cent, verwendungszweck, typ_id, gebucht_von)
       VALUES ($1, $2, '2026-11-05', 12000, 'HZL November', $3, $4), ($1, $2, '2026-10-05', 12000, 'HZL Oktober', $3, $4)`,
      [a.id, klientId, typ.rows[0].id, leitung.id]
    );
    const t = await admin.query<{ id: string }>(
      "INSERT INTO termin (mandant_id, titel, beginn, ende, erstellt_von_benutzer_id) VALUES ($1, 'Arzttermin', '2026-11-12T08:00:00Z', '2026-11-12T09:00:00Z', $2) RETURNING id",
      [a.id, leitung.id]
    );
    await admin.query("INSERT INTO termin_teilnehmer (mandant_id, termin_id, klient_id) VALUES ($1, $2, $3)", [a.id, t.rows[0].id, klientId]);

    // Ein abgeschlossenes Protokoll ueber den normalen Weg (Formular anlegen,
    // veroeffentlichen, ausfuellen, abschliessen), Bezugsdatum im November.
    const f = await als(leitungA).post("/formulare", { name: "Gesprächsprotokoll" });
    await http().put(`/formulare/${f.body.id}/entwurf`).set("Authorization", `Bearer ${leitungA}`).send({ definition: DEFINITION });
    await als(leitungA).post(`/formulare/${f.body.id}/veroeffentlichen`);
    const p = await als(leitungA).post("/protokolle", { formularId: f.body.id, klientId });
    expect([f.status, p.status, p.body]).toEqual([201, 201, expect.anything()]);
    protokollId = p.body.id;
    const ab = await als(leitungA).post(`/protokolle/${protokollId}/abschliessen`, { werte: { anlass: "Schulgespräch" } });
    expect(ab.status).toBe(201);
    // Der Abschluss setzt das Bezugsdatum auf heute; fuer den Test in den
    // November zuruecklegen (am Trigger vorbei, nur hier).
    await admin.query("ALTER TABLE protokoll DISABLE TRIGGER protokoll_abschluss_endgueltig");
    await admin.query("UPDATE protokoll SET bezugsdatum = '2026-11-12' WHERE id = $1", [protokollId]);
    await admin.query("ALTER TABLE protokoll ENABLE TRIGGER protokoll_abschluss_endgueltig");
  });

  afterAll(async () => {
    try {
      await admin.query("ALTER TABLE formular_version DISABLE TRIGGER formular_version_eingefroren");
      await admin.query("ALTER TABLE protokoll DISABLE TRIGGER protokoll_abschluss_endgueltig");
      await admin.query("ALTER TABLE protokoll_wert DISABLE TRIGGER protokoll_wert_protokoll");
      for (const m of mandanten) {
        for (const t of [
          "klient_export",
          "pdf_export_erzeugt",
          "pdf_export_version",
          "pdf_export",
          "protokoll_aenderung",
          "protokoll_wert",
          "protokoll",
          "formular_anheftung",
          "formular_standort",
          "formular_version",
          "formular",
          "termin_teilnehmer",
          "termin",
          "kassenbuchung",
          "klient_eintrag",
          "tagesbericht_dokument",
          "tagesbericht_aenderung",
          "tagesbericht",
          "klient_kontakt",
          "belegung",
          "zimmer",
          "klient",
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
      await admin.query("ALTER TABLE protokoll ENABLE TRIGGER protokoll_abschluss_endgueltig");
      await admin.query("ALTER TABLE protokoll_wert ENABLE TRIGGER protokoll_wert_protokoll");
      await appRolle.end();
      await admin.end();
      await app.close();
    }
  });

  it("nur mit dem Recht „Akte exportieren“; Mitarbeitende haben es standardmaessig nicht", async () => {
    expect((await als(leitungA).get("/klient-export/rechte")).body).toEqual({ exportieren: true });
    expect((await als(betreuerA).get("/klient-export/rechte")).body).toEqual({ exportieren: false });
    expect((await inhalt(betreuerA)).status).toBe(403);
    const vorher = await exportZaehlen();
    const res = await als(betreuerA).post(`/klient-export/${klientId}`, { ...NOV, auswahl: ["bereich:stammdaten"], mitAnhaengen: false, format: "pdf", anlass: "Test" });
    expect(res.status).toBe(403);
    expect(await exportZaehlen()).toBe(vorher);
  });

  it("ein fremder Traeger bekommt 404, nicht einmal den Baum", async () => {
    expect((await inhalt(leitungB)).status).toBe(404);
    const res = await als(leitungB).post(`/klient-export/${klientId}`, { ...NOV, auswahl: ["bereich:stammdaten"], mitAnhaengen: false, format: "pdf", anlass: "Test" });
    expect(res.status).toBe(404);
  });

  it("der Baum zeigt nur den Zeitraum: November ohne Oktober, gruppiert nach KW, Termine abgewaehlt", async () => {
    const res = await inhalt(leitungA);
    expect(res.status).toBe(200);
    const d = res.body as KlientExportInhaltDto;
    const tb = finde(d.baum, "ordner:tagesberichte")!;
    expect(tb.anzahl).toBe(2);
    const blattSchluessel = blaetter(tb.kinder!).map((k) => k.schluessel).sort();
    expect(blattSchluessel).toEqual([`tagesbericht:${berichtNov24}`, `tagesbericht:${berichtNov2}`].sort());
    expect(tb.kinder!.map((k) => k.titel)).toEqual(["KW 45 · 02.11.–08.11.", "KW 48 · 23.11.–29.11."]);
    expect(finde(d.baum, `tagesbericht:${berichtNov24}`)!.anhaenge).toBe(1);
    expect(finde(d.baum, "bereich:verlauf")!.anzahl).toBe(1);
    expect(finde(d.baum, "bereich:kassenbuch")!.anzahl).toBe(1);
    expect(finde(d.baum, "bereich:termine")).toMatchObject({ anzahl: 1, standardAus: true });
    expect(finde(d.baum, `protokoll:${protokollId}`)).toBeDefined();
    const formular = d.baum.flatMap((k) => k.kinder ?? []).flatMap((k) => k.kinder ?? []).find((k) => k.schluessel.startsWith("formular:"))!;
    expect(formular.exporte?.[0]).toMatchObject({ name: "Akte", istStandard: true });
    expect(d.anhaenge).toEqual({ anzahl: 1, bytes: foto.length });

    // Eine Woche: Tage flach, ohne KW-Ordner.
    const woche = (await inhalt(leitungA, { von: "2026-11-23", bis: "2026-11-29" })).body as KlientExportInhaltDto;
    expect(finde(woche.baum, "ordner:tagesberichte")!.kinder!.map((k) => k.schluessel)).toEqual([`tagesbericht:${berichtNov24}`]);
    // Ganze Akte: nach Monat.
    const alles = (await inhalt(leitungA, null)).body as KlientExportInhaltDto;
    expect(finde(alles.baum, "ordner:tagesberichte")!.kinder!.map((k) => k.titel)).toEqual(["Oktober 2026", "November 2026"]);
  });

  it("ZIP: genau die Auswahl, Ordner wie im Baum, Anhang im Original, Export protokolliert", async () => {
    const d = (await inhalt(leitungA)).body as KlientExportInhaltDto;
    const auswahl = blaetter(d.baum).filter((k) => k.anzahl > 0 && !k.standardAus).map((k) => k.schluessel);
    const res = await als(leitungA).datei(`/klient-export/${klientId}`, { ...NOV, auswahl, protokollExporte: {}, mitAnhaengen: true, format: "zip", anlass: "Anfrage Jugendamt" });
    expect(res.status).toBe(201);
    expect(res.headers["content-type"]).toBe("application/zip");
    expect(res.headers["content-disposition"]).toContain("Akte_Keller_Mara_2026-11.zip");
    const zip = res.body as Buffer;
    const dateien = entpacke(zip);
    const namen = [...dateien.keys()].map((n) => n.replace(/^[^/]+\//, "")).sort();
    expect(namen).toEqual(
      [
        "00 Deckblatt.pdf",
        "01 Stammdaten und Kontakte.pdf",
        "02 Verlauf.pdf",
        "03 Dokumentation/Anhänge/2026-11-24 Zimmer- vorher.png",
        "03 Dokumentation/Protokolle/2026-11-12 Gesprächsprotokoll.pdf",
        "03 Dokumentation/Tagesberichte/2026-11-02 Tagesbericht.pdf",
        "03 Dokumentation/Tagesberichte/2026-11-24 Tagesbericht.pdf",
        "04 Finanzen/Kassenbuch.pdf",
      ].sort()
    );
    const anhang = [...dateien.entries()].find(([n]) => n.endsWith(".png"))![1];
    expect(anhang.equals(foto)).toBe(true);
    for (const [n, inh] of dateien) if (n.endsWith(".pdf")) expect((await PDFDocument.load(inh)).getPageCount()).toBeGreaterThanOrEqual(1);

    const { rows } = await admin.query(
      "SELECT von::text, bis::text, bereiche, anzahl, format, mit_anhaengen, anlass, sha256 FROM klient_export WHERE klient_id = $1 ORDER BY erstellt_am DESC LIMIT 1",
      [klientId]
    );
    expect(rows[0]).toMatchObject({
      von: "2026-11-01",
      bis: "2026-11-30",
      format: "zip",
      mit_anhaengen: true,
      anlass: "Anfrage Jugendamt",
      sha256: createHash("sha256").update(zip).digest("hex"),
    });
    // 1 Stammdaten + 1 Kontakt + 1 Belegung + 1 Verlauf + 2 Tagesberichte + 1 Protokoll + 1 Buchung
    expect(rows[0].anzahl).toBe(8);
    expect([...rows[0].bereiche].sort()).toEqual(["kassenbuch", "kontakte", "protokolle", "stammdaten", "tagesberichte", "unterbringung", "verlauf"]);
  });

  it("PDF: eine Datei; mit Anhaengen wird das Foto als eigene Seite eingebettet", async () => {
    const auswahl = [`tagesbericht:${berichtNov24}`];
    const ohne = await als(leitungA).datei(`/klient-export/${klientId}`, { ...NOV, auswahl, mitAnhaengen: false, format: "pdf", anlass: "Nur der Bericht" });
    const mit = await als(leitungA).datei(`/klient-export/${klientId}`, { ...NOV, auswahl, mitAnhaengen: true, format: "pdf", anlass: "Mit Foto" });
    expect(ohne.status).toBe(201);
    expect(ohne.headers["content-type"]).toBe("application/pdf");
    const seitenOhne = (await PDFDocument.load(ohne.body as Buffer)).getPageCount();
    const seitenMit = (await PDFDocument.load(mit.body as Buffer)).getPageCount();
    expect(seitenMit).toBe(seitenOhne + 1);
  });

  it("die Auswahl wird gegen den Baum geprueft: nichts ausserhalb des Zeitraums, nichts Leeres, nichts Fremdes", async () => {
    const vorher = await exportZaehlen();
    const basis = { ...NOV, mitAnhaengen: false, format: "zip", anlass: "Pruefung" };
    // Oktober-Bericht im November-Export
    expect((await als(leitungA).post(`/klient-export/${klientId}`, { ...basis, auswahl: [`tagesbericht:${berichtOkt}`] })).status).toBe(400);
    // Leerer Bereich (keine Rechnungen) und erfundener Schluessel
    expect((await als(leitungA).post(`/klient-export/${klientId}`, { ...basis, auswahl: [`rechnung:${randomUUID()}`] })).status).toBe(400);
    expect((await als(leitungA).post(`/klient-export/${klientId}`, { ...basis, auswahl: ["bereich:hilfeplan"] })).status).toBe(400);
    // Nichts gewaehlt, Anlass fehlt, Zeitraum verdreht
    expect((await als(leitungA).post(`/klient-export/${klientId}`, { ...basis, auswahl: [] })).status).toBe(400);
    expect((await als(leitungA).post(`/klient-export/${klientId}`, { ...basis, auswahl: ["bereich:stammdaten"], anlass: "  " })).status).toBe(400);
    expect((await als(leitungA).post(`/klient-export/${klientId}`, { ...basis, von: "2026-11-30", bis: "2026-11-01", auswahl: ["bereich:stammdaten"] })).status).toBe(400);
    expect(await exportZaehlen()).toBe(vorher);
  });

  it("ohne Leserecht fuer einen Bereich fehlt er im Baum und laesst sich nicht exportieren", async () => {
    await admin.query(
      "UPDATE account_typ_recht SET erlaubt = false WHERE mandant_id = $1 AND modul = 'kassenbuch' AND aktion = 'ansehen'",
      [mandantA]
    );
    try {
      const d = (await inhalt(leitungA)).body as KlientExportInhaltDto;
      expect(finde(d.baum, "bereich:kassenbuch")).toBeUndefined();
      const res = await als(leitungA).post(`/klient-export/${klientId}`, { ...NOV, auswahl: ["bereich:kassenbuch"], mitAnhaengen: false, format: "pdf", anlass: "Test" });
      expect(res.status).toBe(400);
    } finally {
      await admin.query(
        "UPDATE account_typ_recht SET erlaubt = true WHERE mandant_id = $1 AND modul = 'kassenbuch' AND aktion = 'ansehen'",
        [mandantA]
      );
    }
  });

  it("jeder Export steht im Verlauf der Akte", async () => {
    const res = await als(leitungA).get(`/klienten/${klientId}/verlauf`);
    expect(res.status).toBe(200);
    const exporte = res.body.zeilen.filter((z: { titel: string }) => z.titel === "Akte exportiert");
    expect(exporte.length).toBe(await exportZaehlen());
    expect(exporte.some((z: { text: string }) => z.text.includes("Anlass: Anfrage Jugendamt") && z.text.includes("01.11.2026 – 30.11.2026"))).toBe(true);
  });

  it("klient_export ist append-only: die App-Rolle kann nichts aendern oder loeschen", async () => {
    await appRolle.query("BEGIN");
    try {
      await appRolle.query("SELECT set_config('app.mandant_id', $1, true)", [mandantA]);
      await expect(appRolle.query("UPDATE klient_export SET anlass = 'geändert'")).rejects.toThrow(/permission denied/);
    } finally {
      await appRolle.query("ROLLBACK");
    }
    await appRolle.query("BEGIN");
    try {
      await appRolle.query("SELECT set_config('app.mandant_id', $1, true)", [mandantA]);
      await expect(appRolle.query("DELETE FROM klient_export")).rejects.toThrow(/permission denied/);
    } finally {
      await appRolle.query("ROLLBACK");
    }
  });
});
