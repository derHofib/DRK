/**
 * Kassenbuch Teil 5 (Migration 0095): Buchungsarten mit Regel, Hauskonten,
 * Auszahlungsregel mit Monatsumbuchung, Belege an Buchungen.
 *
 * Was halten muss:
 *  - Einbehaltenes Geld (Stromgeld) ist EINE Umbuchung auf der Person; das
 *    Haus der Belegung am Buchungstag bekommt es aufs Hauskonto. Keine
 *    Unterschrift, kein Bargeld, die Hauskasse bleibt unberuehrt.
 *  - Bankzahlungen eines Hauskontos sind Ueberweisungen (DB-CHECK, nicht nur
 *    der Service) und gehen nicht an DATEV.
 *  - Auszahlungsregel: 1/4 des Rests je Termin, Rundungsrest im letzten
 *    Termin, fuenfte Woche nach Einstellung verschoben oder als Vorgriff;
 *    ueberlappende Regeln lehnt die Datenbank ab, eine neue beendet die alte.
 *  - Monatsumbuchung: jeder Monat genau einmal, auch beim zweiten Klick.
 *  - Belege: Fotos ohne EXIF, PDF unveraendert, kein Loeschen (REVOKE),
 *    "ersetzt" nur mit Grund, fremde Traeger sehen nichts. DATEV-Paket
 *    enthaelt den Beleg.
 *
 * Gegenproben (je einmal gemacht, 05.12.2026):
 *  - Idempotenzschluessel der Monatsumbuchung durch randomUUID() ersetzt ->
 *    "gebucht genau einmal" wird rot;
 *  - beim Beleg .keepExif() angehaengt -> "Foto ohne EXIF" wird rot;
 *  - DATEV_RELEVANT ohne Ausschluss der Hauskonto-Bankzeilen -> "DATEV" wird rot.
 */
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as bcrypt from "bcryptjs";
import { Client } from "pg";
import sharp from "sharp";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { kontoMitAlterRolle, raeumeKontoMitRolleAuf } from "./support/konto-mit-rolle";

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

function zipNamen(zip: Buffer): string[] {
  const ende = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (ende < 0) throw new Error("kein ZIP-Ende");
  const anzahl = zip.readUInt16LE(ende + 10);
  let pos = zip.readUInt32LE(ende + 16);
  const namen: string[] = [];
  for (let i = 0; i < anzahl; i++) {
    const nameLaenge = zip.readUInt16LE(pos + 28);
    const extra = zip.readUInt16LE(pos + 30);
    const kommentar = zip.readUInt16LE(pos + 32);
    namen.push(zip.subarray(pos + 46, pos + 46 + nameLaenge).toString("utf8"));
    pos += 46 + nameLaenge + extra + kommentar;
  }
  return namen;
}

function binaer(res: request.Response, cb: (err: Error | null, body: Buffer) => void) {
  const teile: Buffer[] = [];
  res.on("data", (t: Buffer) => teile.push(t));
  res.on("end", () => cb(null, Buffer.concat(teile)));
}

describe("Kassenbuch Teil 5: Regeln, Hauskonten, Auszahlungsregel, Belege", () => {
  let app: INestApplication;
  let admin: Client;
  let mandantId: string;
  let fremdMandantId: string;
  let token: string;
  let tokenFremd: string;
  let standortId: string;
  let k1: string;
  let k2: string;
  let stromId: string;
  const typ: Record<string, string> = {};
  const passwort = "correct horse battery staple";

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    const suffix = randomUUID().slice(0, 8);
    const hash = await bcrypt.hash(passwort, 4);
    const mandant = async (slug: string) =>
      (await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [`Test ${slug}`, slug])).rows[0].id;
    mandantId = await mandant(`test-kb-regeln-${suffix}`);
    fremdMandantId = await mandant(`test-kb-regeln-fremd-${suffix}`);
    await kontoMitAlterRolle(admin, { mandantId, rolle: "bereichsleitung", email: `l-${suffix}@beispiel.test`, name: "Leitung", passwortHash: hash });
    await kontoMitAlterRolle(admin, { mandantId: fremdMandantId, rolle: "bereichsleitung", email: `f-${suffix}@beispiel.test`, name: "Fremd", passwortHash: hash });
    standortId = (
      await admin.query<{ id: string }>("INSERT INTO standort (mandant_id, name, adresse, kostenstelle) VALUES ($1, 'Haus Ahorn', 'Ahornweg 2', 'KST-7') RETURNING id", [mandantId])
    ).rows[0].id;
    const klient = async (vorname: string, az: string) => {
      const id = (
        await admin.query<{ id: string }>(
          "INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt) VALUES ($1, $2, 'Test', '1990-01-01', $3, 'Amt') RETURNING id",
          [mandantId, vorname, az]
        )
      ).rows[0].id;
      const zimmer = (await admin.query<{ id: string }>("INSERT INTO zimmer (mandant_id, standort_id, nummer) VALUES ($1, $2, $3) RETURNING id", [mandantId, standortId, az])).rows[0].id;
      await admin.query("INSERT INTO belegung (mandant_id, zimmer_id, klient_id, einzug) VALUES ($1, $2, $3, '2025-01-01')", [mandantId, zimmer, id]);
      return id;
    };
    k1 = await klient("Lena", `AZ-R1-${suffix}`);
    k2 = await klient("Jonas", `AZ-R2-${suffix}`);
    for (const r of (await admin.query("SELECT id, bezeichnung FROM kassenbuchung_typ WHERE mandant_id = $1", [mandantId])).rows) typ[r.bezeichnung] = r.id;
    stromId = (await admin.query("SELECT id FROM hauskonto_art WHERE mandant_id = $1 AND bezeichnung = 'Strom'", [mandantId])).rows[0].id;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    const login = async (slug: string, email: string) =>
      (await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: slug, email, passwort })).body.accessToken;
    token = await login(`test-kb-regeln-${suffix}`, `l-${suffix}@beispiel.test`);
    tokenFremd = await login(`test-kb-regeln-fremd-${suffix}`, `f-${suffix}@beispiel.test`);
  });

  afterAll(async () => {
    try {
      for (const m of [mandantId, fremdMandantId]) {
        for (const t of [
          "kassenbuchung_beleg",
          "datev_export_position",
          "datev_export",
          "datev_typkonto",
          "datev_kassenkonto",
          "datev_einstellung",
          "spartopf_antrag",
          "kassenbuchung_stornoantrag",
          "unterschrift",
          "kassenbuchung_teilnehmer",
          "kassenbuchung",
          "kassenbuchung_sammel",
          "auszahlungsregel_abzug",
          "auszahlungsregel",
          "hauskonto_abschlag",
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
  const haus = async () => {
    const res = await get(token, `/kassenbuchungen/haeuser/${standortId}?von=2026-11-01&bis=2026-12-31`);
    expect(res.status).toBe(200);
    return res.body;
  };
  const konto = (h: { konten: { hauskontoArtId: string | null; standCent: number; einnahmenCent: number; ausgabenCent: number; abschlagCent: number | null }[] }, id: string | null) =>
    h.konten.find((k) => k.hauskontoArtId === id);

  it("Buchungsarten: Stromgeld behält das Haus ein (Hauskonto Strom), Spargeld wird angespart", async () => {
    const res = await get(token, "/kassenbuchungstypen");
    expect(res.status).toBe(200);
    const strom = res.body.find((t: { bezeichnung: string }) => t.bezeichnung === "Stromgeld");
    expect(strom).toMatchObject({ hauskontoArtId: stromId, hauskontoBezeichnung: "Strom", alsAbzug: true });
    const spar = res.body.find((t: { bezeichnung: string }) => t.bezeichnung === "Spargeld");
    expect(spar).toMatchObject({ spartopf: "ansparen", alsAbzug: true });
  });

  let einbehaltenId = "";
  it("Einbehalten: eine Umbuchung auf der Person, ohne Unterschrift; das Haus bekommt es aufs Hauskonto, nicht in die Kasse", async () => {
    const vorher = await haus();
    const res = await post(token, "/kassenbuchungen", { klientId: k2, datum: "2026-11-04", betragCent: -1500, typId: typ["Stromgeld"], verwendungszweck: "Strom November" });
    expect(res.status).toBe(201);
    einbehaltenId = res.body.id;
    expect(res.body).toMatchObject({ zahlungsweg: "umbuchung", topf: "verfuegbar", hauskontoArtId: stromId, hauskontoStandortName: "Haus Ahorn", hatUnterschrift: false });
    const { rows } = await admin.query("SELECT hauskonto_standort_id FROM kassenbuchung WHERE id = $1", [einbehaltenId]);
    expect(rows[0].hauskonto_standort_id).toBe(standortId);
    const nachher = await haus();
    expect(konto(nachher, stromId)!.einnahmenCent - (konto(vorher, stromId)?.einnahmenCent ?? 0)).toBe(1500);
    expect(konto(nachher, null)?.standCent ?? 0).toBe(konto(vorher, null)?.standCent ?? 0);
    // Einnahme statt Ausgabe gibt es beim Einbehalten nicht.
    const falsch = await post(token, "/kassenbuchungen", { klientId: k2, datum: "2026-11-04", betragCent: 1500, typId: typ["Stromgeld"], verwendungszweck: "x" });
    expect(falsch.status).toBe(400);
  });

  it("Quittung mit einbehaltenem Teil: PDF wird erzeugt", async () => {
    const res = await post(token, "/kassenbuchungen", {
      klientId: k2,
      datum: "2026-11-05",
      betragCent: -6500,
      unterschriftBase64: PNG,
      teile: [
        { typId: typ["Sonstiges"], betragCent: -5000, verwendungszweck: "Taschengeld" },
        { typId: typ["Stromgeld"], betragCent: -1500 },
      ],
    });
    expect(res.status).toBe(201);
    const pdf = await get(token, `/kassenbuchungen/${res.body.id}/quittung`).buffer(true).parse(binaer);
    expect(pdf.status).toBe(200);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("Hauskonto-Bankzahlung: nur als Überweisung, zählt aufs Hauskonto, Abschlag wird je Monat gezählt", async () => {
    const basis = { standortId, datum: "2026-11-20", betragCent: -2800, typId: typ["Sonstiges"], verwendungszweck: "Abschlag Stadtwerke", hauskontoArtId: stromId };
    expect((await post(token, "/kassenbuchungen", basis)).status).toBe(400);
    const ok = await post(token, "/kassenbuchungen", { ...basis, zahlungsweg: "ueberweisung" });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ hauskontoArtId: stromId, zahlungsweg: "ueberweisung" });
    const ab = await post(token, "/kassenbuchungen/hauskonto-abschlaege", { standortId, hauskontoArtId: stromId, betragCent: 2800, giltAb: "2026-11-01" });
    expect(ab.status).toBe(201);
    const h = await haus();
    const strom = konto(h, stromId)!;
    expect(strom).toMatchObject({ einnahmenCent: 3000, ausgabenCent: 2800, abschlagCent: 5600 });
    expect(h.kostenstelle).toBe("KST-7");
    // Die Hauskasse (Bargeld) sieht davon nichts.
    expect(konto(h, null)?.ausgabenCent ?? 0).toBe(0);
  });

  it("Datenbank: Hauskonto-Zeile am Haus als Barzahlung lehnt der CHECK ab, auch ohne Service", async () => {
    await expect(
      admin.query(
        `INSERT INTO kassenbuchung (mandant_id, standort_id, datum, betrag_cent, verwendungszweck, typ_id, gebucht_von, zahlungsweg, hauskonto_art_id)
         SELECT $1, $2, '2026-11-21', -100, 'x', $3, id, 'bar', $4 FROM benutzer WHERE mandant_id = $1 LIMIT 1`,
        [mandantId, standortId, typ["Sonstiges"], stromId]
      )
    ).rejects.toThrow(/kassenbuchung_hauskonto_bank/);
  });

  it("Auszahlungsregel: 99,75 € je Woche, fünfte Woche verschoben auf den 1., Vorgriff per Einstellung, Woche ohne Anteil", async () => {
    const res = await post(token, `/kassenbuchungen/klient/${k1}/auszahlungsregeln`, {
      giltAb: "2026-11-01",
      giltBis: null,
      monatsbetragCent: 43400,
      rhythmus: "woechentlich",
      auszahlungstag: 1,
      abzugZeitpunkt: "monatsanfang",
      abzuege: [
        { typId: typ["Stromgeld"], betragCent: 1500 },
        { typId: typ["Spargeld"], betragCent: 2000 },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body[0]).toMatchObject({ monatsbetragCent: 43400, restCent: 39900 });

    const woche = async (jahr: number, kw: number) => {
      const w = await get(token, `/kassenbuchungen/wochenuebersicht?jahr=${jahr}&kw=${kw}&standortId=${standortId}`);
      expect(w.status).toBe(200);
      return w.body.find((e: { klientId: string }) => e.klientId === k1)?.regel;
    };
    expect(await woche(2026, 46)).toMatchObject({ art: "auszahlung", betragCent: 9975, monat: "2026-11", nr: 2, anzahl: 4 });
    // 30.11. ist der fuenfte Montag im November: deckt Dezember-Termin 1, gezahlt am 1.12.
    expect(await woche(2026, 49)).toMatchObject({ art: "auszahlung", monat: "2026-12", nr: 1, zahltag: "2026-12-01" });
    // 28.12.: Dezember hat seine vier Termine schon -> sichtbar ohne Anteil.
    expect(await woche(2026, 53)).toMatchObject({ art: "kein-anteil", betragCent: 0 });

    await admin.query(
      "INSERT INTO kassenbuch_einstellung (mandant_id, fuenfte_woche) VALUES ($1, 'vorgriff') ON CONFLICT (mandant_id) DO UPDATE SET fuenfte_woche = 'vorgriff'",
      [mandantId]
    );
    expect(await woche(2026, 49)).toMatchObject({ monat: "2026-12", nr: 1, zahltag: "2026-11-30" });
    await admin.query("UPDATE kassenbuch_einstellung SET fuenfte_woche = 'verschieben' WHERE mandant_id = $1", [mandantId]);
  });

  it("Auszahlungsregel: Abzug nur mit Art zum Einbehalten/Ansparen, Abzüge kleiner als der Monatsbetrag", async () => {
    const basis = { giltAb: "2027-03-01", giltBis: null, monatsbetragCent: 40000, rhythmus: "woechentlich", auszahlungstag: 1, abzugZeitpunkt: "monatsanfang" };
    expect((await post(token, `/kassenbuchungen/klient/${k2}/auszahlungsregeln`, { ...basis, abzuege: [{ typId: typ["Sonstiges"], betragCent: 100 }] })).status).toBe(400);
    expect((await post(token, `/kassenbuchungen/klient/${k2}/auszahlungsregeln`, { ...basis, abzuege: [{ typId: typ["Stromgeld"], betragCent: 40000 }] })).status).toBe(400);
    expect((await post(token, `/kassenbuchungen/klient/${k2}/auszahlungsregeln`, { ...basis, giltAb: "2027-03-02", abzuege: [] })).status).toBe(400);
  });

  it("Monatsumbuchung: November und Dezember fällig, gebucht genau einmal, auch beim zweiten Klick", async () => {
    const offen = await get(token, "/kassenbuchungen/monatsumbuchungen");
    expect(offen.status).toBe(200);
    const meine = offen.body.filter((m: { klientId: string }) => m.klientId === k1);
    expect(meine.map((m: { monat: string }) => m.monat).sort()).toEqual(["2026-11", "2026-12"]);
    expect(meine.every((m: { faellig: boolean; summeCent: number }) => m.faellig && m.summeCent === 3500)).toBe(true);

    const auswahl = { eintraege: meine.map((m: { monat: string }) => ({ klientId: k1, monat: m.monat })) };
    const erst = await post(token, "/kassenbuchungen/monatsumbuchungen", auswahl);
    expect(erst.status).toBe(201);
    expect(erst.body.every((e: { ok: boolean }) => e.ok)).toBe(true);
    const zaehle = async () =>
      (await admin.query("SELECT count(*)::int AS n FROM kassenbuchung WHERE klient_id = $1 AND zahlungsweg = 'umbuchung'", [k1])).rows[0].n;
    const nach1 = await zaehle();
    // je Monat: Strom (1 Zeile) + Spargeld (2 Zeilen) = 3
    expect(nach1).toBe(6);
    const zweit = await post(token, "/kassenbuchungen/monatsumbuchungen", auswahl);
    expect(zweit.body.every((e: { ok: boolean }) => !e.ok)).toBe(true);
    expect(await zaehle()).toBe(nach1);
    expect((await get(token, "/kassenbuchungen/monatsumbuchungen")).body.filter((m: { klientId: string }) => m.klientId === k1)).toHaveLength(0);
    // Keine Unterschrift, kein Bargeld: der Stand sinkt um die Abzuege, angespart steigt.
    const { rows } = await admin.query(
      "SELECT COALESCE(SUM(betrag_cent) FILTER (WHERE topf='verfuegbar'),0)::int AS v, COALESCE(SUM(betrag_cent) FILTER (WHERE topf='angespart'),0)::int AS a FROM kassenbuchung WHERE klient_id = $1",
      [k1]
    );
    expect(rows[0]).toEqual({ v: -7000, a: 4000 });
  });

  it("Auszahlungsregel: Überschneidung lehnt die Datenbank ab (409), eine spätere Regel beendet die laufende am Vortag", async () => {
    const basis = { giltBis: null, monatsbetragCent: 45000, rhythmus: "zweiwoechentlich", auszahlungstag: 3, abzugZeitpunkt: "eingang", abzuege: [] };
    const gleich = await post(token, `/kassenbuchungen/klient/${k1}/auszahlungsregeln`, { ...basis, giltAb: "2026-11-01" });
    expect(gleich.status).toBe(409);
    const neu = await post(token, `/kassenbuchungen/klient/${k1}/auszahlungsregeln`, { ...basis, giltAb: "2027-01-01" });
    expect(neu.status).toBe(201);
    const alt = neu.body.find((r: { giltAb: string }) => r.giltAb === "2026-11-01");
    expect(alt.giltBis).toBe("2026-12-31");
    // Direkt in der Datenbank: zweite Regel im selben Zeitraum -> ZA004.
    await expect(
      admin.query(
        `INSERT INTO auszahlungsregel (mandant_id, klient_id, gilt_ab, monatsbetrag_cent, rhythmus, auszahlungstag, abzug_zeitpunkt, angelegt_von)
         SELECT $1, $2, '2027-02-01', 100, 'monatlich', 1, 'monatsanfang', id FROM benutzer WHERE mandant_id = $1 LIMIT 1`,
        [mandantId, k1]
      )
    ).rejects.toMatchObject({ code: "ZA004" });
  });

  let belegId = "";
  it("Belege: Foto ohne EXIF, PDF unverändert, falsche Datei 400", async () => {
    const foto = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: { r: 240, g: 240, b: 230 } } })
      .jpeg()
      .withExif({ IFD3: { GPSLatitudeRef: "N", GPSLatitude: "52/1 31/1 0/1", GPSLongitudeRef: "E", GPSLongitude: "13/1 24/1 0/1" } })
      .toBuffer();
    expect((await sharp(foto).metadata()).exif).toBeDefined(); // Gegenprobe: das Original HAT EXIF
    const hoch = await http()
      .post(`/kassenbuchungen/${einbehaltenId}/belege?name=bon.jpg`)
      .set("Authorization", `Bearer ${token}`)
      .set("Content-Type", "image/jpeg")
      .send(foto);
    expect(hoch.status).toBe(201);
    expect(hoch.body).toHaveLength(1);
    belegId = hoch.body[0].id;
    const bild = await get(token, `/kassenbuchungen/belege/${belegId}`).buffer(true).parse(binaer);
    expect(bild.status).toBe(200);
    expect(bild.headers["cache-control"]).toContain("no-store");
    const meta = await sharp(bild.body as Buffer).metadata();
    expect(meta.exif).toBeUndefined();
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBeLessThanOrEqual(2400);

    const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
    const hochPdf = await http()
      .post(`/kassenbuchungen/${einbehaltenId}/belege?name=rechnung.pdf`)
      .set("Authorization", `Bearer ${token}`)
      .set("Content-Type", "application/pdf")
      .send(pdf);
    expect(hochPdf.status).toBe(201);
    const pdfId = hochPdf.body.find((b: { mimeType: string }) => b.mimeType === "application/pdf").id;
    const zurueck = await get(token, `/kassenbuchungen/belege/${pdfId}`).buffer(true).parse(binaer);
    expect((zurueck.body as Buffer).equals(pdf)).toBe(true);

    const text = await http()
      .post(`/kassenbuchungen/${einbehaltenId}/belege?name=a.txt`)
      .set("Authorization", `Bearer ${token}`)
      .set("Content-Type", "image/jpeg")
      .send(Buffer.from("kein Bild, nur Text"));
    expect(text.status).toBe(400);
    const liste = await get(token, `/kassenbuchungen?klientId=${k2}&anzahl=50`);
    expect(liste.body.find((b: { id: string }) => b.id === einbehaltenId).belegAnzahl).toBe(2);
  });

  it("Belege: kein Löschen und kein Überschreiben für die App-Rolle, „ersetzt“ nur mit Grund", async () => {
    const appRolle = new Client({ connectionString: process.env.APP_DATABASE_URL });
    await appRolle.connect();
    try {
      await appRolle.query("BEGIN");
      await appRolle.query("SELECT set_config('app.mandant_id', $1, true)", [mandantId]);
      await expect(appRolle.query("DELETE FROM kassenbuchung_beleg WHERE id = $1", [belegId])).rejects.toThrow(/permission denied/);
      await appRolle.query("ROLLBACK");
      await appRolle.query("BEGIN");
      await appRolle.query("SELECT set_config('app.mandant_id', $1, true)", [mandantId]);
      await expect(appRolle.query("UPDATE kassenbuchung_beleg SET inhalt = 'x' WHERE id = $1", [belegId])).rejects.toThrow(/permission denied/);
      await appRolle.query("ROLLBACK");
    } finally {
      await appRolle.end();
    }
    expect((await post(token, `/kassenbuchungen/belege/${belegId}/ersetzt`, { grund: "" })).status).toBe(400);
    const ersetzt = await post(token, `/kassenbuchungen/belege/${belegId}/ersetzt`, { grund: "Falscher Bon fotografiert" });
    expect(ersetzt.status).toBe(201);
    expect(ersetzt.body.find((b: { id: string }) => b.id === belegId)).toMatchObject({ ersetztGrund: "Falscher Bon fotografiert" });
    expect(ersetzt.body.find((b: { id: string }) => b.id === belegId).ersetztAm).not.toBeNull();
    // Der Beleg bleibt lesbar (Nachvollziehbarkeit), nur als ersetzt markiert.
    expect((await get(token, `/kassenbuchungen/belege/${belegId}`)).status).toBe(200);
  });

  it("Mandantentrennung: ein fremder Träger sieht weder Beleg noch Regel noch Haus", async () => {
    expect((await get(tokenFremd, `/kassenbuchungen/belege/${belegId}`)).status).toBe(404);
    expect((await get(tokenFremd, `/kassenbuchungen/${einbehaltenId}/belege`)).status).toBe(404);
    expect((await get(tokenFremd, `/kassenbuchungen/klient/${k1}/auszahlungsregeln`)).status).toBe(404);
    expect((await get(tokenFremd, `/kassenbuchungen/haeuser/${standortId}?von=2026-11-01&bis=2026-11-30`)).status).toBe(404);
    const fremdHochladen = await http()
      .post(`/kassenbuchungen/${einbehaltenId}/belege?name=x.pdf`)
      .set("Authorization", `Bearer ${tokenFremd}`)
      .set("Content-Type", "application/pdf")
      .send(Buffer.from("%PDF-1.4\n%%EOF\n"));
    expect(fremdHochladen.status).toBe(404);
  });

  it("DATEV: Einbehalten aufs Klientgeld-Konto, Hauskonto-Bankzahlung nicht, Beleg im Paket", async () => {
    const typen = Object.values(typ).map((typId) => ({ typId, gegenkonto: 4000, buSchluessel: null }));
    const e = await http()
      .put("/buchhaltung/datev/einstellungen")
      .set("Authorization", `Bearer ${token}`)
      .send({
        einstellung: {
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
        },
        kassen: [{ standortId, konto: 1600 }],
        typen,
      });
    expect(e.status).toBe(200);
    const v = await get(token, "/buchhaltung/datev/vorpruefung?monat=2026-11");
    expect(v.status).toBe(200);
    const zeilen = v.body.zeilen as { kassenbuchungId: string; konto: number; umsatzCent: number }[];
    expect(zeilen.find((z) => z.kassenbuchungId === einbehaltenId)).toMatchObject({ konto: 1590, umsatzCent: 1500 });
    const bank = (await admin.query("SELECT id FROM kassenbuchung WHERE standort_id = $1 AND hauskonto_art_id IS NOT NULL", [standortId])).rows[0].id;
    expect(zeilen.some((z) => z.kassenbuchungId === bank)).toBe(false);

    const exp = await post(token, "/buchhaltung/datev/exporte", { monat: "2026-11" });
    expect(exp.status).toBe(201);
    const zip = await get(token, `/buchhaltung/datev/exporte/${exp.body.id}/datei`).buffer(true).parse(binaer);
    expect(zip.status).toBe(200);
    const namen = zipNamen(zip.body as Buffer);
    // Der ersetzte Bon geht nicht mit, die Rechnung (PDF) schon.
    const originale = namen.filter((n) => n.startsWith("belege/") && n.includes("_Original-"));
    expect(originale).toHaveLength(1);
    expect(originale[0]).toMatch(/\.pdf$/);
  });
});
