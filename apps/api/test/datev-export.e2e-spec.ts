/**
 * DATEV-Export des Kassenbuchs (migrations/0088): Format, Vorpruefung,
 * Export, Nachtrag, Storno nach Export, Download, Rechte, Mandantentrennung
 * und die Datenbank-Garantien darunter.
 *
 * Die Buchungen werden direkt per Admin-Verbindung angelegt (inkl. Storno),
 * weil hier der Export geprueft wird, nicht das Buchen -- das hat eigene Specs.
 */
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as bcrypt from "bcryptjs";
import { Client } from "pg";
import request from "supertest";
import type { DatevEinstellungDto } from "@zimmerakte/shared";
import { AppModule } from "../src/app.module";
import {
  buchungstext,
  DATEV_SPALTEN,
  datevStapel,
  datevStapelText,
  personImText,
  SPALTE,
  wjBeginn,
} from "../src/buchhaltung/datev-format";
import { ausWindows1252, nachWindows1252 } from "../src/buchhaltung/windows-1252";
import { crc32, erzeugeZip } from "../src/buchhaltung/zip";
import { kontoMitAlterRolle, raeumeKontoMitRolleAuf } from "./support/konto-mit-rolle";

/** Unabhaengiger ZIP-Leser fuer den Test: Zentralverzeichnis lesen, entpacken, CRC pruefen. */
function entpacke(zip: Buffer): Map<string, Buffer> {
  const ende = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (ende < 0) throw new Error("kein ZIP-Ende");
  const anzahl = zip.readUInt16LE(ende + 10);
  let pos = zip.readUInt32LE(ende + 16);
  const dateien = new Map<string, Buffer>();
  for (let i = 0; i < anzahl; i++) {
    if (zip.readUInt32LE(pos) !== 0x02014b50) throw new Error("Zentralverzeichnis kaputt");
    const crc = zip.readUInt32LE(pos + 16);
    const gepackt = zip.readUInt32LE(pos + 20);
    const nameLaenge = zip.readUInt16LE(pos + 28);
    const extra = zip.readUInt16LE(pos + 30);
    const kommentar = zip.readUInt16LE(pos + 32);
    const lokal = zip.readUInt32LE(pos + 42);
    const name = zip.subarray(pos + 46, pos + 46 + nameLaenge).toString("utf8");
    const lokalName = zip.readUInt16LE(lokal + 26);
    const lokalExtra = zip.readUInt16LE(lokal + 28);
    const start = lokal + 30 + lokalName + lokalExtra;
    const inhalt = inflateRawSync(zip.subarray(start, start + gepackt));
    if (crc32(inhalt) !== crc) throw new Error(`CRC falsch: ${name}`);
    dateien.set(name, inhalt);
    pos += 46 + nameLaenge + extra + kommentar;
  }
  return dateien;
}

const EINSTELLUNG: DatevEinstellungDto = {
  beraternummer: 1234567,
  mandantennummer: 10482,
  wjBeginnMonat: 1,
  kontenrahmen: "skr04",
  sachkontenlaenge: 4,
  diktatkuerzel: "HC",
  namensregel: "aktenzeichen",
  kost2Aktenzeichen: true,
  festschreiben: true,
  bankkonto: 1800,
  datevAb: null,
  klientgeldKonto: 1590,
};

// 1x1 PNG (transparent), als Unterschriftenbild.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

describe("DATEV-Format (rein)", () => {
  const zeile = {
    umsatzCent: 8500,
    sollHaben: "H" as const,
    konto: 1600,
    gegenkonto: 3500,
    buSchluessel: null,
    datum: "2026-10-03",
    belegfeld1: "KB-01151",
    belegfeld2: "",
    buchungstext: "HZL KW 40 · BW-2026-014",
    kost1: "100",
    kost2: "BW-2026-014",
  };
  const text = datevStapelText({ einstellung: EINSTELLUNG, monat: "2026-10", bezeichnung: "hecaso DX-0001", erzeugtAm: new Date("2026-11-02T09:15:12.000Z"), zeilen: [zeile] });
  const zeilen = text.split("\r\n");

  it("Kopf: EXTF 700/21/Buchungsstapel/13, 31 Felder, Zeitraum und WJ", () => {
    const kopf = zeilen[0].split(";");
    expect(kopf).toHaveLength(31);
    expect(kopf.slice(0, 6)).toEqual(['"EXTF"', "700", "21", '"Buchungsstapel"', "13", "20261102091512000"]);
    expect(kopf[10]).toBe("1234567");
    expect(kopf[11]).toBe("10482");
    expect(kopf[12]).toBe("20260101");
    expect(kopf[13]).toBe("4");
    expect(kopf[14]).toBe("20261001");
    expect(kopf[15]).toBe("20261031");
    expect(kopf[20]).toBe("1"); // Festschreibung
    expect(kopf[21]).toBe('"EUR"');
    expect(kopf[26]).toBe('"04"');
  });

  it("Spaltenzeile und Buchungszeile haben gleich viele Felder, an den richtigen Stellen", () => {
    expect(zeilen[1].split(";")).toEqual([...DATEV_SPALTEN]);
    const f = zeilen[2].split(";");
    // Ein Formattest, der weniger prueft als erwartet, beweist nichts.
    expect(f).toHaveLength(38);
    expect(DATEV_SPALTEN[SPALTE.konto]).toBe("Konto");
    expect(DATEV_SPALTEN[SPALTE.kost2]).toBe("KOST2 - Kostenstelle");
    expect(f[SPALTE.umsatz]).toBe("85,00");
    expect(f[SPALTE.sollHaben]).toBe('"H"');
    expect(f[SPALTE.konto]).toBe("1600");
    expect(f[SPALTE.gegenkonto]).toBe("3500");
    expect(f[SPALTE.belegdatum]).toBe("0310");
    expect(f[SPALTE.belegfeld1]).toBe('"KB-01151"');
    expect(f[SPALTE.buchungstext]).toBe('"HZL KW 40 · BW-2026-014"');
    expect(f[SPALTE.kost1]).toBe('"100"');
    expect(f[SPALTE.kost2]).toBe('"BW-2026-014"');
    expect(text.endsWith("\r\n")).toBe(true);
    expect(text.split("\n").every((z, i, a) => i === a.length - 1 || z.endsWith("\r"))).toBe(true);
  });

  it("Windows-1252: Umlaute und Euro als Einzelbytes, Fremdzeichen auf den Grundbuchstaben", () => {
    expect([...nachWindows1252("ä€·")]).toEqual([0xe4, 0x80, 0xb7]);
    expect(ausWindows1252(nachWindows1252("Łukasz Dvořák"))).toBe("Lukasz Dvorák");
    expect(ausWindows1252(nachWindows1252("A😀B"))).toBe("A?B");
    const bytes = datevStapel({ einstellung: EINSTELLUNG, monat: "2026-10", bezeichnung: "x", erzeugtAm: new Date(), zeilen: [zeile] });
    expect(bytes.includes(Buffer.from("Schlüssel", "latin1"))).toBe(true);
    expect(bytes.includes(Buffer.from("Schlüssel", "utf8"))).toBe(false);
  });

  it("Buchungstext: hoechstens 60 Zeichen, die Personenangabe bleibt", () => {
    const t = buchungstext({ typ: "Sonstiges", zweck: "x".repeat(100), isoWoche: null, person: "BW-2026-014", storno: false });
    expect(t.length).toBeLessThanOrEqual(60);
    expect(t.endsWith("· BW-2026-014")).toBe(true);
    expect(buchungstext({ typ: "HZL", zweck: "", isoWoche: 48, person: "AZ-1", storno: true })).toBe("Storno HZL KW 48 · AZ-1");
    expect(buchungstext({ typ: "Kino", zweck: 'mit "Anführung"; und\nUmbruch', isoWoche: null, person: null, storno: false })).toBe("Kino mit 'Anführung', und Umbruch");
  });

  it("Namensregel", () => {
    const p = { vorname: "Maria", nachname: "Keller", aktenzeichen: "BW-1" };
    expect(personImText(p, "aktenzeichen")).toBe("BW-1");
    expect(personImText(p, "initialen")).toBe("M. K. · BW-1");
    expect(personImText(p, "name")).toBe("Maria Keller");
  });

  it("WJ-Beginn bei abweichendem Wirtschaftsjahr", () => {
    expect(wjBeginn("2026-03", 7)).toBe("2025-07-01");
    expect(wjBeginn("2026-07", 7)).toBe("2026-07-01");
  });

  it("ZIP ist lesbar und bei gleichem Inhalt byteidentisch", () => {
    const z = (d: Date) => erzeugeZip([{ name: "a.csv", inhalt: Buffer.from("x;y\r\n") }, { name: "belege/ä.pdf", inhalt: Buffer.alloc(5000, 7) }], d);
    const d = new Date("2026-11-02T09:15:12Z");
    expect(z(d).equals(z(d))).toBe(true);
    const inhalt = entpacke(z(d));
    expect([...inhalt.keys()]).toEqual(["a.csv", "belege/ä.pdf"]);
    expect(inhalt.get("belege/ä.pdf")!.equals(Buffer.alloc(5000, 7))).toBe(true);
  });
});

describe("DATEV-Export (API, echte Datenbank)", () => {
  let app: INestApplication;
  let admin: Client;
  const passwort = "correct horse battery staple";
  const suffix = randomUUID().slice(0, 8);
  let mandantId: string;
  let fremdMandantId: string;
  let tokenLeitung: string;
  let tokenBetreuer: string;
  let tokenFremd: string;
  let leitungId: string;
  let standortA: string;
  let standortB: string;
  let typHzl: string;
  let typSonst: string;
  let klient: string;
  const buchungen: Record<string, string> = {};

  const api = () => request(app.getHttpServer());
  const holeZip = (token: string, id: string) =>
    api()
      .get(`/buchhaltung/datev/exporte/${id}/datei`)
      .set("Authorization", `Bearer ${token}`)
      .buffer(true)
      .parse((res, cb) => {
        const teile: Buffer[] = [];
        res.on("data", (c: Buffer) => teile.push(c));
        res.on("end", () => cb(null, Buffer.concat(teile)));
      });

  const buche = async (name: string, datum: string, betragCent: number, typId: string, zweck: string, opts: { standortId?: string; hzlWoche?: number } = {}) => {
    const { rows } = await admin.query<{ id: string }>(
      `INSERT INTO kassenbuchung (mandant_id, klient_id, standort_id, datum, betrag_cent, verwendungszweck, typ_id, ist_hzl, iso_jahr, iso_woche, gebucht_von)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [mandantId, opts.standortId ? null : klient, opts.standortId ?? null, datum, betragCent, zweck, typId, typId === typHzl,
        opts.hzlWoche ? 2026 : null, opts.hzlWoche ?? null, leitungId]
    );
    buchungen[name] = rows[0].id;
    return rows[0].id;
  };
  const storniere = (name: string, grund: string) =>
    admin.query("UPDATE kassenbuchung SET storniert = true, storno_grund = $2, storniert_von = $3, storniert_am = now() WHERE id = $1", [buchungen[name], grund, leitungId]);

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    const hash = await bcrypt.hash(passwort, 4);
    const mandant = async (slug: string) =>
      (await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $1) RETURNING id", [slug])).rows[0].id;
    mandantId = await mandant(`test-datev-${suffix}`);
    fremdMandantId = await mandant(`test-datev-fremd-${suffix}`);
    leitungId = await kontoMitAlterRolle(admin, { mandantId, rolle: "bereichsleitung", email: `l-${suffix}@beispiel.test`, name: "Leitung", passwortHash: hash });
    await kontoMitAlterRolle(admin, { mandantId, rolle: "betreuer", email: `b-${suffix}@beispiel.test`, name: "Betreuer", passwortHash: hash });
    await kontoMitAlterRolle(admin, { mandantId: fremdMandantId, rolle: "bereichsleitung", email: `f-${suffix}@beispiel.test`, name: "Fremd", passwortHash: hash });

    const standort = async (name: string, kostenstelle: string | null) =>
      (await admin.query<{ id: string }>("INSERT INTO standort (mandant_id, name, adresse, kostenstelle) VALUES ($1, $2, 'Str. 1', $3) RETURNING id", [mandantId, name, kostenstelle])).rows[0].id;
    standortA = await standort("Haus Linde", "100");
    standortB = await standort("Haus Birke", null);
    klient = (
      await admin.query<{ id: string }>(
        `INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt)
         VALUES ($1, 'Maria', 'Kellermannsdorf', '1990-01-01', 'BW-2026-014', 'Amt') RETURNING id`,
        [mandantId]
      )
    ).rows[0].id;
    // Umzug am 15.10.: vorher Haus Linde, danach Haus Birke.
    const zimmer = async (s: string) =>
      (await admin.query<{ id: string }>("INSERT INTO zimmer (mandant_id, standort_id, nummer) VALUES ($1, $2, '1') RETURNING id", [mandantId, s])).rows[0].id;
    await admin.query("INSERT INTO belegung (mandant_id, zimmer_id, klient_id, einzug, auszug) VALUES ($1, $2, $3, '2026-01-01', '2026-10-15')", [mandantId, await zimmer(standortA), klient]);
    await admin.query("INSERT INTO belegung (mandant_id, zimmer_id, klient_id, einzug) VALUES ($1, $2, $3, '2026-10-15')", [mandantId, await zimmer(standortB), klient]);

    const typ = async (hzl: boolean, name?: string) =>
      (await admin.query<{ id: string }>(`SELECT id FROM kassenbuchung_typ WHERE mandant_id = $1 AND ${hzl ? "ist_hzl" : "bezeichnung = $2"}`, hzl ? [mandantId] : [mandantId, name])).rows[0].id;
    typHzl = await typ(true);
    typSonst = await typ(false, "Einzahlung");

    await buche("einzahlungA", "2026-10-01", 50000, typSonst, "Bank", { standortId: standortA });
    await buche("hzlVorUmzug", "2026-10-05", -8500, typHzl, "", { hzlWoche: 41 });
    await admin.query("INSERT INTO unterschrift (mandant_id, kassenbuchung_id, bild, bild_hash) VALUES ($1, $2, $3, 'x')", [mandantId, buchungen.hzlVorUmzug, PNG]);
    await buche("hzlNachUmzug", "2026-10-20", -8500, typHzl, "", { hzlWoche: 43 });
    await buche("einzahlungB", "2026-10-02", 30000, typSonst, "Bank", { standortId: standortB });
    await buche("vorherStorniert", "2026-10-13", -1200, typHzl, "", { hzlWoche: 42 });
    await storniere("vorherStorniert", "Doppelt erfasst");

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    const login = async (slug: string, email: string) => (await api().post("/auth/login").send({ mandantSlug: slug, email, passwort })).body.accessToken;
    tokenLeitung = await login(`test-datev-${suffix}`, `l-${suffix}@beispiel.test`);
    tokenBetreuer = await login(`test-datev-${suffix}`, `b-${suffix}@beispiel.test`);
    tokenFremd = await login(`test-datev-fremd-${suffix}`, `f-${suffix}@beispiel.test`);
  });

  afterAll(async () => {
    try {
      for (const m of [mandantId, fremdMandantId]) {
        await raeumeKontoMitRolleAuf(admin, m);
        for (const t of ["datev_export_position", "datev_export", "datev_typkonto", "datev_kassenkonto", "datev_einstellung", "audit_log", "unterschrift", "kassenbuchung_stornoantrag", "kassenbuchung", "belegung", "zimmer", "standort", "klient", "benutzer", "kassenbuchung_typ"]) {
          await admin.query(`DELETE FROM ${t} WHERE mandant_id = $1`, [m]);
        }
        await admin.query("DELETE FROM kassenbuch_nummernkreis WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM mandant WHERE id = $1", [m]);
      }
    } finally {
      await admin.end();
      await app.close();
    }
  });

  const einstellungenSenden = (token: string, e: DatevEinstellungDto, kassen: { standortId: string; konto: number | null }[], typen: { typId: string; gegenkonto: number | null; buSchluessel: string | null }[]) =>
    api().put("/buchhaltung/datev/einstellungen").set("Authorization", `Bearer ${token}`).send({ einstellung: e, kassen, typen });

  const vorpruefung = (monat = "2026-10", token = tokenLeitung) =>
    api().get(`/buchhaltung/datev/vorpruefung?monat=${monat}`).set("Authorization", `Bearer ${token}`);

  it("Betreuer:in ohne Recht: weder Einstellungen noch Export (403)", async () => {
    expect((await api().get("/buchhaltung/datev/einstellungen").set("Authorization", `Bearer ${tokenBetreuer}`)).status).toBe(403);
    expect((await einstellungenSenden(tokenBetreuer, EINSTELLUNG, [], [])).status).toBe(403);
    expect((await vorpruefung("2026-10", tokenBetreuer)).status).toBe(403);
    expect((await api().post("/buchhaltung/datev/exporte").set("Authorization", `Bearer ${tokenBetreuer}`).send({ monat: "2026-10" })).status).toBe(403);
  });

  it("ohne Einstellungen sperrt die Vorpruefung, mit Gruenden", async () => {
    const res = await vorpruefung();
    expect(res.status).toBe(200);
    expect(res.body.exportierbar).toBe(false);
    const codes = res.body.punkte.map((p: { code: string }) => p.code);
    expect(codes).toEqual(expect.arrayContaining(["nummern-fehlen", "kassenkonto-fehlt", "gegenkonto-fehlt", "storniert-ausgelassen"]));
    expect((await api().post("/buchhaltung/datev/exporte").set("Authorization", `Bearer ${tokenLeitung}`).send({ monat: "2026-10" })).status).toBe(400);
  });

  it("Eingabepruefung: kaputte Werte sind 400, nicht 500", async () => {
    expect((await einstellungenSenden(tokenLeitung, { ...EINSTELLUNG, beraternummer: 12 }, [], [])).status).toBe(400);
    expect((await einstellungenSenden(tokenLeitung, EINSTELLUNG, [{ standortId: randomUUID(), konto: 1600 }], [])).status).toBe(400);
    expect((await vorpruefung("2026-13")).status).toBe(400);
  });

  it("nach dem Einstellen: Standort am Buchungstag, Konten, S/H, kein Name", async () => {
    const res = await einstellungenSenden(
      tokenLeitung,
      EINSTELLUNG,
      [{ standortId: standortA, konto: 1600 }, { standortId: standortB, konto: 1610 }],
      [{ typId: typHzl, gegenkonto: 3500, buSchluessel: null }, { typId: typSonst, gegenkonto: 1460, buSchluessel: null }]
    );
    expect(res.status).toBe(200);
    const v = (await vorpruefung()).body;
    expect(v.exportierbar).toBe(true);
    expect(v.art).toBe("monat");
    expect(v.ausgelassen).toBe(1);
    const zeile = (id: string) => v.zeilen.find((z: { kassenbuchungId: string }) => z.kassenbuchungId === id);
    // Gegenprobe zur Zuordnung "aktuelle Belegung": dann laege auch die
    // Buchung vom 05.10. in Haus Birke (1610).
    expect(zeile(buchungen.hzlVorUmzug)).toMatchObject({ konto: 1600, gegenkonto: 3500, sollHaben: "H", standortName: "Haus Linde", kost1: "100", kost2: "BW-2026-014" });
    expect(zeile(buchungen.hzlNachUmzug)).toMatchObject({ konto: 1610, standortName: "Haus Birke", kost1: "" });
    expect(zeile(buchungen.einzahlungA)).toMatchObject({ konto: 1600, gegenkonto: 1460, sollHaben: "S" });
    expect(zeile(buchungen.vorherStorniert)).toBeUndefined();
    expect(JSON.stringify(v.zeilen)).not.toContain("Kellermannsdorf");
    expect(v.punkte.map((p: { code: string }) => p.code)).toContain("kostenstelle-fehlt");
    // Haus Linde: +500,00 -85,00; Haus Birke: +300,00 -85,00
    expect(v.kassen).toEqual([
      expect.objectContaining({ standortName: "Haus Birke", anfangCent: 0, einnahmenCent: 30000, ausgabenCent: 8500, endeCent: 21500 }),
      expect.objectContaining({ standortName: "Haus Linde", anfangCent: 0, einnahmenCent: 50000, ausgabenCent: 8500, endeCent: 41500 }),
    ]);
  });

  let exportId: string;
  let zipBytes: Buffer;

  it("Export: Paket mit Stapel, Belegen, Kassenberichten, Protokoll", async () => {
    const res = await api().post("/buchhaltung/datev/exporte").set("Authorization", `Bearer ${tokenLeitung}`).send({ monat: "2026-10" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ nummer: "DX-0001", monat: "2026-10", art: "monat", nachtragNr: null, anzahlBuchungen: 4, umsatzCent: 50000 + 30000 + 8500 + 8500 });
    exportId = res.body.id;

    const dl = await holeZip(tokenLeitung, exportId);
    expect(dl.status).toBe(200);
    expect(dl.headers["content-type"]).toContain("application/zip");
    zipBytes = dl.body as Buffer;
    const dateien = entpacke(zipBytes);
    expect([...dateien.keys()].sort()).toEqual(
      [
        "EXTF_Buchungsstapel_2026-10.csv",
        "belege/KB-00001.pdf",
        "belege/KB-00002.pdf",
        "belege/KB-00003.pdf",
        "belege/KB-00004.pdf",
        "exportprotokoll_DX-0001.pdf",
        "kassenbericht/Haus-Birke_2026-10.pdf",
        "kassenbericht/Haus-Linde_2026-10.pdf",
      ].sort()
    );
    const csv = ausWindows1252(dateien.get("EXTF_Buchungsstapel_2026-10.csv")!);
    const zeilen = csv.trimEnd().split("\r\n");
    expect(zeilen).toHaveLength(2 + 4);
    expect(zeilen[0]).toContain('"hecaso DX-0001"');
    // Kein Klientenname im Stapel bei Namensregel "aktenzeichen" ...
    expect(csv).not.toContain("Kellermannsdorf");
    expect(csv).toContain("HZL KW 41 · BW-2026-014");
    for (const pdf of [...dateien.entries()].filter(([n]) => n.endsWith(".pdf"))) {
      expect(pdf[1].subarray(0, 5).toString()).toBe("%PDF-");
    }
  });

  it("... Gegenprobe: mit Namensregel \"name\" stuende der Name im Stapel", async () => {
    await einstellungenSenden(tokenLeitung, { ...EINSTELLUNG, namensregel: "name" }, [], []);
    await buche("nachtragName", "2026-10-25", 2000, typSonst, "Rückzahlung");
    try {
      const v = (await vorpruefung()).body;
      expect(v.art).toBe("nachtrag");
      expect(JSON.stringify(v.zeilen)).toContain("Maria Kellermannsdorf");
    } finally {
      await einstellungenSenden(tokenLeitung, EINSTELLUNG, [], []);
    }
  });

  it("Download ist byteidentisch und protokolliert; fremder Traeger bekommt 404", async () => {
    const zweiter = await holeZip(tokenLeitung, exportId);
    expect((zweiter.body as Buffer).equals(zipBytes)).toBe(true);
    const { rows } = await admin.query("SELECT count(*)::int AS n FROM audit_log WHERE mandant_id = $1 AND aktion = 'datev-export-herunterladen'", [mandantId]);
    expect(rows[0].n).toBe(2);
    expect((await holeZip(tokenFremd, exportId)).status).toBe(404);
    const fremdVerlauf = await api().get("/buchhaltung/datev/exporte").set("Authorization", `Bearer ${tokenFremd}`);
    expect(fremdVerlauf.body.exporte).toEqual([]);
  });

  it("Nachtrag: nur Neues und Stornos nach Export, Gegenbuchung mit alten Konten", async () => {
    // Nach dem Export: HZL vom 05.10. storniert, Kassenkonto Haus Linde geaendert.
    await storniere("hzlVorUmzug", "Falscher Betrag");
    await einstellungenSenden(tokenLeitung, EINSTELLUNG, [{ standortId: standortA, konto: 1601 }], []);

    const verlauf = (await api().get("/buchhaltung/datev/exporte").set("Authorization", `Bearer ${tokenLeitung}`)).body;
    expect(verlauf.offeneNachtraege).toEqual([{ monat: "2026-10", neueBuchungen: 1, stornos: 1 }]);
    expect(verlauf.naechsterMonat).toBeNull();

    const v = (await vorpruefung()).body;
    expect(v.art).toBe("nachtrag");
    expect(v.zeilen).toHaveLength(2);
    const storno = v.zeilen.find((z: { art: string }) => z.art === "storno");
    // Original war "H" auf 1600 -> Gegenbuchung "S" auf 1600, nicht auf das neue 1601.
    expect(storno).toMatchObject({ kassenbuchungId: buchungen.hzlVorUmzug, sollHaben: "S", konto: 1600, gegenkonto: 3500, belegfeld2: "KB-00002" });
    expect(storno.buchungstext.startsWith("Storno HZL")).toBe(true);

    const res = await api().post("/buchhaltung/datev/exporte").set("Authorization", `Bearer ${tokenLeitung}`).send({ monat: "2026-10" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ nummer: "DX-0002", art: "nachtrag", nachtragNr: 1, anzahlBuchungen: 2 });
    const dateien = entpacke((await holeZip(tokenLeitung, res.body.id)).body as Buffer);
    expect([...dateien.keys()].sort()).toEqual(
      ["EXTF_Buchungsstapel_2026-10_Nachtrag-1.csv", "belege/KB-00002_Storno.pdf", "belege/KB-00006.pdf", "exportprotokoll_DX-0002.pdf"].sort()
    );
  });

  it("danach ist nichts mehr offen; ein weiterer Export ist 400", async () => {
    const v = (await vorpruefung()).body;
    expect(v.exportierbar).toBe(false);
    expect(v.punkte.map((p: { code: string }) => p.code)).toContain("nichts-zu-tun");
    expect((await api().post("/buchhaltung/datev/exporte").set("Authorization", `Bearer ${tokenLeitung}`).send({ monat: "2026-10" })).status).toBe(400);
    const verlauf = (await api().get("/buchhaltung/datev/exporte").set("Authorization", `Bearer ${tokenLeitung}`)).body;
    expect(verlauf.offeneNachtraege).toEqual([]);
    expect(verlauf.exporte.map((e: { nummer: string }) => e.nummer)).toEqual(["DX-0002", "DX-0001"]);
  });

  describe("Garantien in der Datenbank (als App-Rolle)", () => {
    let app_: Client;
    beforeAll(async () => {
      app_ = new Client({ connectionString: process.env.APP_DATABASE_URL });
      await app_.connect();
    });
    afterAll(() => app_.end());
    const alsTraeger = async <T>(fn: () => Promise<T>) => {
      await app_.query("BEGIN");
      await app_.query("SELECT set_config('app.mandant_id', $1, true)", [mandantId]);
      try {
        return await fn();
      } finally {
        await app_.query("ROLLBACK");
      }
    };

    it("eine Buchung geht nie zweimal als Buchung an DATEV", async () => {
      await expect(
        alsTraeger(() =>
          app_.query(
            `INSERT INTO datev_export_position (mandant_id, export_id, kassenbuchung_id, art, standort_id, konto, gegenkonto, betrag_cent)
             VALUES ($1, $2, $3, 'buchung', $4, 1600, 1460, 50000)`,
            [mandantId, exportId, buchungen.einzahlungA, standortA]
          )
        )
      ).rejects.toThrow(/datev_export_position_einmal/);
    });

    it("kein Storno ohne vorher uebertragene Buchung", async () => {
      const neu = await buche("nieUebertragen", "2026-11-03", 100, typSonst, "x", { standortId: standortA });
      await expect(
        alsTraeger(() =>
          app_.query(
            `INSERT INTO datev_export_position (mandant_id, export_id, kassenbuchung_id, art, standort_id, konto, gegenkonto, betrag_cent)
             VALUES ($1, $2, $3, 'storno', $4, 1600, 1460, 100)`,
            [mandantId, exportId, neu, standortA]
          )
        )
      ).rejects.toThrow(/ohne vorher uebertragene Buchung/);
    });

    it("Exporte sind unveraenderlich, Nummern lueckenlos", async () => {
      await expect(alsTraeger(() => app_.query("UPDATE datev_export SET dateiname = 'x' WHERE id = $1", [exportId]))).rejects.toThrow(/permission denied/);
      await expect(alsTraeger(() => app_.query("DELETE FROM datev_export WHERE id = $1", [exportId]))).rejects.toThrow(/permission denied/);
      await expect(
        alsTraeger(() =>
          app_.query(
            `INSERT INTO datev_export (mandant_id, nummer, monat, art, anzahl_buchungen, umsatz_cent, datei, datei_hash, dateiname, einstellungen, erstellt_von)
             VALUES ($1, 7, '2026-09-01', 'monat', 0, 0, '\\x00', 'x', 'x', '{}', $2)`,
            [mandantId, leitungId]
          )
        )
      ).rejects.toThrow(/nicht die naechste/);
    });

    it("RLS: ein anderer Traeger sieht keine Exporte", async () => {
      const { rows } = await (async () => {
        await app_.query("BEGIN");
        await app_.query("SELECT set_config('app.mandant_id', $1, true)", [fremdMandantId]);
        try {
          return await app_.query("SELECT count(*)::int AS n FROM datev_export_position");
        } finally {
          await app_.query("ROLLBACK");
        }
      })();
      expect(rows[0].n).toBe(0);
    });
  });
});
