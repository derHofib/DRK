/**
 * Kassenbuch-Erweiterung vom 05.12.2026 (Migration 0094): Zahlungsweg,
 * Quittung, Sammelbuchung, Spartopf mit Freigabe, Startwert, Import, DATEV.
 *
 * Was halten muss:
 *  - Ueberweisung ohne Unterschrift wird gebucht, Barauszahlung ohne nicht.
 *  - Sammelbuchung: alle Teile mit einer Belegnummer und einer Unterschrift;
 *    mit HZL in einer schon bezahlten Woche wird sie GANZ abgelehnt (kein
 *    halber Rest); Teile mit anderem Datum lehnt die Datenbank ab.
 *  - Spargeld ist eine Umbuchung: verfuegbar sinkt, angespart steigt, die
 *    Summe der Person bleibt gleich. Der Topf faellt nie unter null, auch
 *    nicht durch ein Storno. Auszahlen nur nach Freigabe einer ANDEREN Person.
 *  - Startwert: einer je Person, keine Buchung davor, nie an DATEV.
 *  - Import: gruen/gelb kommen an, rot nicht; ganz stornierbar.
 *  - DATEV: Ueberweisung aufs Bankkonto, Umbuchung und Startwert gar nicht.
 *
 * Gegenproben (je einmal gemacht, Ergebnis in der Commit-Nachricht):
 *  - Unterschriftspflicht in anlegenIdempotent() auskommentiert -> "Bar ohne
 *    Unterschrift" wird rot;
 *  - Trigger kassenbuchung_spartopf entfernt -> "Topf nie unter null" wird rot;
 *  - DATEV_RELEVANT ohne Umbuchungs-Bedingung -> "DATEV" wird rot.
 */
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as bcrypt from "bcryptjs";
import { Client } from "pg";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { betragLesen, datumLesen } from "../src/kassenbuch/kassenbuch-erweiterung.service";
import { betragInWorten } from "../src/kassenbuch/kassenbuch-quittung-pdf";
import { kontoMitAlterRolle, raeumeKontoMitRolleAuf } from "./support/konto-mit-rolle";

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

describe("Kassenbuch: Zahlungsweg, Sammelbuchung, Spartopf, Startwert, Import", () => {
  let app: INestApplication;
  let admin: Client;
  let mandantId: string;
  let leitungId: string;
  let tokenL1: string;
  let tokenL2: string;
  let standortId: string;
  let k1: string;
  let k2: string;
  let k3: string;
  const typ: Record<string, string> = {};
  const passwort = "correct horse battery staple";
  let suffix = "";

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    suffix = randomUUID().slice(0, 8);
    const mandantSlug = `test-kb-sammel-${suffix}`;
    const passwortHash = await bcrypt.hash(passwort, 4);
    mandantId = (
      await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [`Testmandant Sammel ${suffix}`, mandantSlug])
    ).rows[0].id;
    leitungId = await kontoMitAlterRolle(admin, { mandantId, rolle: "bereichsleitung", email: `l1-${suffix}@beispiel.test`, name: "Leitung Eins", passwortHash });
    await kontoMitAlterRolle(admin, { mandantId, rolle: "bereichsleitung", email: `l2-${suffix}@beispiel.test`, name: "Leitung Zwei", passwortHash });
    standortId = (
      await admin.query<{ id: string }>("INSERT INTO standort (mandant_id, name, adresse) VALUES ($1, 'Haus Linde', 'Lindenweg 1, 12345 Ort') RETURNING id", [mandantId])
    ).rows[0].id;
    const klient = async (vorname: string, nachname: string, az: string) => {
      const id = (
        await admin.query<{ id: string }>(
          `INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt) VALUES ($1, $2, $3, '1990-01-01', $4, 'Amt') RETURNING id`,
          [mandantId, vorname, nachname, az]
        )
      ).rows[0].id;
      const zimmer = (
        await admin.query<{ id: string }>("INSERT INTO zimmer (mandant_id, standort_id, nummer) VALUES ($1, $2, $3) RETURNING id", [mandantId, standortId, az])
      ).rows[0].id;
      await admin.query("INSERT INTO belegung (mandant_id, zimmer_id, klient_id, einzug) VALUES ($1, $2, $3, '2025-01-01')", [mandantId, zimmer, id]);
      return id;
    };
    k1 = await klient("Leon", "Becker", `AZ-1-${suffix}`);
    k2 = await klient("Mia", "Schulz", `AZ-2-${suffix}`);
    k3 = await klient("Tom", "Krause", `AZ-3-${suffix}`);
    const { rows } = await admin.query<{ id: string; bezeichnung: string }>("SELECT id, bezeichnung FROM kassenbuchung_typ WHERE mandant_id = $1", [mandantId]);
    for (const r of rows) typ[r.bezeichnung] = r.id;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    const login = async (email: string) =>
      (await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug, email, passwort })).body.accessToken;
    tokenL1 = await login(`l1-${suffix}@beispiel.test`);
    tokenL2 = await login(`l2-${suffix}@beispiel.test`);
  });

  afterAll(async () => {
    try {
      for (const t of [
        "spartopf_antrag",
        "kassenbuch_statistik_vortrag",
        "kassenbuchung_stornoantrag",
        "unterschrift",
        "kassenbuchung_teilnehmer",
        "datev_export_position",
        "kassenbuchung",
        "kassenbuchung_sammel",
        "kassenbuch_import",
        "kassenbuch_einstellung",
        "klient_auszahlungsplan",
        "datev_einstellung",
        "audit_log",
        "klient_stammdaten",
        "belegung",
        "zimmer",
      ]) {
        await admin.query(`DELETE FROM ${t} WHERE mandant_id = $1`, [mandantId]);
      }
      await raeumeKontoMitRolleAuf(admin, mandantId);
      await admin.query("DELETE FROM klient WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM standort WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM benutzer WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM kassenbuchung_typ WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM mandant WHERE id = $1", [mandantId]);
    } finally {
      await admin.end();
      await app.close();
    }
  });

  const http = () => request(app.getHttpServer());
  const get = (token: string, pfad: string) => http().get(pfad).set("Authorization", `Bearer ${token}`);
  const post = (token: string, pfad: string, body: object) => http().post(pfad).set("Authorization", `Bearer ${token}`).send(body);
  const patch = (token: string, pfad: string, body: object) => http().patch(pfad).set("Authorization", `Bearer ${token}`).send(body);
  const konto = async (klientId: string) => {
    const res = await get(tokenL1, "/kassenbuchungen/ueberblick");
    return res.body.konten.find((k: { klientId: string }) => k.klientId === klientId);
  };
  const anzahl = async () => Number((await admin.query("SELECT count(*) FROM kassenbuchung WHERE mandant_id = $1", [mandantId])).rows[0].count);

  it("Hilfsfunktionen: Betrag in Worten, Betrag und Datum aus der Datei", () => {
    expect(betragInWorten(7550)).toBe("fünfundsiebzig Euro und fünfzig Cent");
    expect(betragInWorten(-10000)).toBe("einhundert Euro");
    expect(betragInWorten(121100)).toBe("eintausendzweihundertelf Euro");
    expect(betragLesen("1.234,56 €")).toBe(123456);
    expect(betragLesen("-12,50")).toBe(-1250);
    expect(betragLesen("12.50")).toBe(1250);
    expect(betragLesen("abc")).toBeNull();
    expect(datumLesen("31.12.25")).toBe("2025-12-31");
    expect(datumLesen("2025-02-30")).toBeNull();
  });

  it("Zahlungsweg: Überweisung ohne Unterschrift ja, bar ohne Unterschrift nein, Überweisung mit Unterschrift nein", async () => {
    const basis = { klientId: k1, datum: "2026-11-02", betragCent: -2000, typId: typ["Sonstiges"], verwendungszweck: "Fahrkarte" };
    const bar = await post(tokenL1, "/kassenbuchungen", basis);
    expect(bar.status).toBe(400);
    const mitUnterschrift = await post(tokenL1, "/kassenbuchungen", { ...basis, zahlungsweg: "ueberweisung", unterschriftBase64: PNG });
    expect(mitUnterschrift.status).toBe(400);
    const ueb = await post(tokenL1, "/kassenbuchungen", { ...basis, zahlungsweg: "ueberweisung", zahlungsvermerk: "Sammelüberweisung Freitag" });
    expect(ueb.status).toBe(201);
    expect(ueb.body).toMatchObject({ zahlungsweg: "ueberweisung", zahlungsvermerk: "Sammelüberweisung Freitag", hatUnterschrift: false, topf: "verfuegbar" });
  });

  let sammelKopf = "";
  it("Sammelbuchung: HZL + Strom + Spargeld, eine Belegnummer, eine Unterschrift, Spargeld als Umbuchung", async () => {
    const vorher = await konto(k1);
    const res = await post(tokenL1, "/kassenbuchungen", {
      klientId: k1,
      datum: "2026-11-03",
      betragCent: -7500,
      unterschriftBase64: PNG,
      teile: [
        { typId: typ["HZL"], betragCent: -5000 },
        { typId: typ["Stromgeld"], betragCent: -1500 },
        { typId: typ["Spargeld"], betragCent: -1000 },
      ],
    });
    expect(res.status).toBe(201);
    sammelKopf = res.body.id;
    expect(res.body).toMatchObject({ istSammelKopf: true, sammelPos: 1, hatUnterschrift: true, istHzl: true, isoWoche: 45 });
    const { rows } = await admin.query(
      "SELECT belegnummer, sammel_pos, topf, zahlungsweg, betrag_cent FROM kassenbuchung WHERE sammel_id = $1 ORDER BY sammel_pos, topf DESC",
      [res.body.sammelId]
    );
    expect(rows.map((r) => [r.sammel_pos, r.topf, r.zahlungsweg, r.betrag_cent])).toEqual([
      [1, "verfuegbar", "bar", -5000],
      // Seit Teil 5 (Migration 0095) behaelt das Haus das Stromgeld ein:
      // Umbuchung aufs Hauskonto Strom statt Barauszahlung.
      [2, "verfuegbar", "umbuchung", -1500],
      [3, "verfuegbar", "umbuchung", -1000],
      [3, "angespart", "umbuchung", 1000],
    ]);
    expect(new Set(rows.map((r) => r.belegnummer)).size).toBe(1);
    const nachher = await konto(k1);
    expect(nachher.standCent - vorher.standCent).toBe(-7500);
    expect(nachher.angespartCent - vorher.angespartCent).toBe(1000);
    // Alle Teile zeigen die eine Unterschrift; die Liste liefert die ganze Gruppe.
    const liste = await get(tokenL1, `/kassenbuchungen?klientId=${k1}&anzahl=1`);
    expect(liste.body.filter((b: { sammelId: string }) => b.sammelId === res.body.sammelId)).toHaveLength(4);
    expect(liste.body.every((b: { hatUnterschrift: boolean; sammelId: string }) => b.sammelId !== res.body.sammelId || b.hatUnterschrift)).toBe(true);
  });

  it("Quittung: PDF der ganzen Sammelbuchung, jeder Druck im Audit-Log", async () => {
    const teil = (await admin.query("SELECT id FROM kassenbuchung WHERE sammel_id = (SELECT sammel_id FROM kassenbuchung WHERE id = $1) AND sammel_pos = 2", [sammelKopf])).rows[0].id;
    for (const id of [sammelKopf, teil]) {
      const res = await get(tokenL1, `/kassenbuchungen/${id}/quittung`).buffer(true).parse((r, cb) => {
        const teile: Buffer[] = [];
        r.on("data", (c: Buffer) => teile.push(c));
        r.on("end", () => cb(null, Buffer.concat(teile)));
      });
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toContain("application/pdf");
      expect((res.body as Buffer).subarray(0, 5).toString()).toBe("%PDF-");
    }
    const { rows } = await admin.query("SELECT count(*)::int AS n FROM audit_log WHERE aktion = 'quittung.gedruckt' AND objekt_id = $1", [sammelKopf]);
    expect(rows[0].n).toBe(2);
    const sammel = await get(tokenL1, `/kassenbuchungen/hzl-sammelquittung?jahr=2026&kw=45&standortId=${standortId}`);
    expect(sammel.status).toBe(200);
  });

  it("Sammelbuchung mit HZL in einer schon bezahlten Woche wird ganz abgelehnt", async () => {
    const vorher = await anzahl();
    const res = await post(tokenL1, "/kassenbuchungen", {
      klientId: k1,
      datum: "2026-11-04",
      betragCent: -6500,
      unterschriftBase64: PNG,
      teile: [
        { typId: typ["Stromgeld"], betragCent: -1500 },
        { typId: typ["HZL"], betragCent: -5000 },
      ],
    });
    expect(res.status).toBe(409);
    expect(await anzahl()).toBe(vorher);
  });

  it("Datenbank lehnt einen Teil mit anderem Datum ab", async () => {
    const sammelId = (await admin.query("SELECT sammel_id FROM kassenbuchung WHERE id = $1", [sammelKopf])).rows[0].sammel_id;
    await expect(
      admin.query(
        `INSERT INTO kassenbuchung (mandant_id, klient_id, datum, betrag_cent, verwendungszweck, typ_id, gebucht_von, sammel_id, sammel_pos)
         VALUES ($1, $2, '2026-11-05', -100, 'x', $3, $4, $5, 4)`,
        [mandantId, k1, typ["Stromgeld"], leitungId, sammelId]
      )
    ).rejects.toThrow(/passt nicht zur Sammelbuchung/);
  });

  let antragId = "";
  it("Spartopf: Auszahlung nur nach Freigabe einer anderen Leitung, nie mehr als angespart", async () => {
    const ohne = await post(tokenL1, "/kassenbuchungen", {
      klientId: k1, datum: "2026-11-06", betragCent: -800, typId: typ["Anschaffung aus Erspartem"], verwendungszweck: "Winterjacke", unterschriftBase64: PNG,
    });
    expect(ohne.status).toBe(400);
    const zuViel = await post(tokenL1, "/kassenbuchungen/spartopf-antraege", { klientId: k1, betragCent: 5000, anschaffung: "Fahrrad", zahlungsweg: "bar" });
    expect(zuViel.status).toBe(400);
    const antrag = await post(tokenL1, "/kassenbuchungen/spartopf-antraege", { klientId: k1, betragCent: 800, anschaffung: "Winterjacke", zahlungsweg: "bar" });
    expect(antrag.status).toBe(201);
    antragId = antrag.body.id;
    expect(antrag.body.darfEntscheiden).toBe(false);
    const selbst = await patch(tokenL1, `/kassenbuchungen/spartopf-antraege/${antragId}`, { entscheidung: "freigegeben" });
    expect(selbst.status).toBe(403);
    const ueberblick = await get(tokenL2, "/kassenbuchungen/ueberblick");
    expect(ueberblick.body.offeneSpartopfAntraege.map((a: { id: string }) => a.id)).toContain(antragId);
    const frei = await patch(tokenL2, `/kassenbuchungen/spartopf-antraege/${antragId}`, { entscheidung: "freigegeben" });
    expect(frei.status).toBe(200);
    expect(frei.body.status).toBe("freigegeben");
    const falscherBetrag = await post(tokenL1, "/kassenbuchungen", {
      klientId: k1, datum: "2026-11-06", betragCent: -900, typId: typ["Anschaffung aus Erspartem"], verwendungszweck: "Winterjacke", unterschriftBase64: PNG, spartopfAntragId: antragId,
    });
    expect(falscherBetrag.status).toBe(400);
    const aus = await post(tokenL1, "/kassenbuchungen", {
      klientId: k1, datum: "2026-11-06", betragCent: -800, typId: typ["Anschaffung aus Erspartem"], verwendungszweck: "Winterjacke", unterschriftBase64: PNG, spartopfAntragId: antragId,
    });
    expect(aus.status).toBe(201);
    expect(aus.body.topf).toBe("angespart");
    expect((await konto(k1)).angespartCent).toBe(200);
    const nochmal = await post(tokenL1, "/kassenbuchungen", {
      klientId: k1, datum: "2026-11-06", betragCent: -800, typId: typ["Anschaffung aus Erspartem"], verwendungszweck: "Winterjacke", unterschriftBase64: PNG, spartopfAntragId: antragId,
    });
    expect(nochmal.status).toBe(409);
  });

  it("Spartopf fällt nie unter null: Storno der Ansparung nach der Auszahlung wird abgelehnt", async () => {
    // Leitung 1 hat gebucht, Leitung 2 genehmigt sofort (Vier-Augen).
    const storno = await post(tokenL2, `/kassenbuchungen/${sammelKopf}/storno-antrag`, { grund: "Test" });
    expect(storno.status).toBe(409);
    const { rows } = await admin.query("SELECT bool_or(storniert) AS s FROM kassenbuchung WHERE sammel_id = (SELECT sammel_id FROM kassenbuchung WHERE id = $1)", [sammelKopf]);
    expect(rows[0].s).toBe(false);
  });

  it("Storno einer Sammelbuchung storniert alle Teile", async () => {
    const res = await post(tokenL1, "/kassenbuchungen", {
      klientId: k3, datum: "2026-11-10", betragCent: -3000, unterschriftBase64: PNG,
      teile: [
        { typId: typ["Stromgeld"], betragCent: -2000 },
        { typId: typ["Spargeld"], betragCent: -1000 },
      ],
    });
    expect(res.status).toBe(201);
    const teil = (await admin.query("SELECT id FROM kassenbuchung WHERE sammel_id = $1 AND sammel_pos = 2 AND topf = 'angespart'", [res.body.sammelId])).rows[0].id;
    const storno = await post(tokenL2, `/kassenbuchungen/${teil}/storno-antrag`, { grund: "falscher Betrag" });
    expect(storno.status).toBe(201);
    const { rows } = await admin.query("SELECT bool_and(storniert) AS s, count(*)::int AS n FROM kassenbuchung WHERE sammel_id = $1", [res.body.sammelId]);
    expect(rows[0]).toEqual({ s: true, n: 3 });
    const k = await konto(k3);
    expect([k.standCent, k.angespartCent]).toEqual([0, 0]);
  });

  it("Startwert: einer je Person, nichts davor, Vortrag nur in der Statistik", async () => {
    const sw = await post(tokenL1, "/kassenbuchungen/startwert", {
      klientId: k2, stichtag: "2026-10-01", standCent: 4200, angespartCent: 3000, herkunftText: "Excel 2025",
      vortrag: [{ typId: typ["HZL"], seit: "2025-01-06", betragCent: 200000 }],
    });
    expect(sw.status).toBe(201);
    const doppelt = await post(tokenL1, "/kassenbuchungen/startwert", { klientId: k2, stichtag: "2026-10-01", standCent: 1, herkunftText: "x" });
    expect(doppelt.status).toBe(409);
    const davor = await post(tokenL1, "/kassenbuchungen", {
      klientId: k2, datum: "2026-09-30", betragCent: 100, typId: typ["Einzahlung"], verwendungszweck: "Taschengeld zurück",
    });
    expect(davor.status).toBe(400);
    const k = await konto(k2);
    expect([k.standCent, k.angespartCent, k.hatStartwert]).toEqual([4200, 3000, true]);
    const hzl = await post(tokenL1, "/kassenbuchungen", { klientId: k2, datum: "2026-11-03", betragCent: -5000, typId: typ["HZL"], zahlungsweg: "ueberweisung" });
    expect(hzl.status).toBe(201);
    const seitAufnahme = await get(tokenL1, `/kassenbuchungen/klient/${k2}/nach-art`);
    expect(seitAufnahme.body.arten).toEqual([{ typId: typ["HZL"], bezeichnung: "HZL", ausgabenCent: 5000, vortragCent: 200000 }]);
    const jahr = await get(tokenL1, `/kassenbuchungen/klient/${k2}/nach-art?von=2026-01-01&bis=2026-12-31`);
    expect(jahr.body.arten[0]).toMatchObject({ ausgabenCent: 5000, vortragCent: 0 });
    // Teile einer Sammelbuchung zaehlen einzeln bei ihrer Art.
    const k1Art = await get(tokenL1, `/kassenbuchungen/klient/${k1}/nach-art`);
    const je = Object.fromEntries(k1Art.body.arten.map((a: { bezeichnung: string; ausgabenCent: number }) => [a.bezeichnung, a.ausgabenCent]));
    expect(je).toMatchObject({ HZL: 5000, Stromgeld: 1500, "Anschaffung aus Erspartem": 800 });
    expect(je.Spargeld).toBeUndefined();
    expect(k1Art.body.angespartCent).toBe(1000);
  });

  it("Import: grün und gelb kommen an, rot nicht; ganzer Import stornierbar", async () => {
    const eingabe = {
      dateiname: "kassenbuch-alt.csv",
      zahlungswegFest: "bar",
      positivIstAusgabe: false,
      spalten: { datum: "Datum" },
      artZuordnung: {},
      zeilen: [
        { zeile: 2, datum: "05.01.2026", person: "Krause, Tom", art: "Einzahlung", betrag: "20,00", zweck: "Oma" },
        { zeile: 3, datum: "06.01.2026", person: `AZ-3-${suffix}`, art: "Taschengeld", betrag: "-5,00" },
        { zeile: 4, datum: "07.01.2026", person: "Niemand Unbekannt", art: "Sonstiges", betrag: "-1,00" },
        { zeile: 5, datum: "03.11.2026", person: "Leon Becker", art: "HZL", betrag: "-50,00" },
        { zeile: 6, datum: "08.01.2026", person: "Haus Linde", art: "Sonstiges", betrag: "-12,00", zahlungsweg: "Überweisung" },
      ],
    };
    const pruefung = await post(tokenL1, "/kassenbuchungen/import/pruefen", eingabe);
    expect(pruefung.status).toBe(201);
    expect([pruefung.body.gruen, pruefung.body.gelb, pruefung.body.rot]).toEqual([2, 1, 2]);
    expect(pruefung.body.unbekannteArten).toEqual(["Taschengeld"]);
    const imp = await post(tokenL1, "/kassenbuchungen/import", { ...eingabe, artZuordnung: { Taschengeld: typ["Sonstiges"] } });
    expect(imp.status).toBe(201);
    expect(imp.body).toMatchObject({ zeilen: 5, importiert: 3, anDatev: false });
    const { rows } = await admin.query("SELECT zahlungsweg, herkunft, import_zeile FROM kassenbuchung WHERE import_id = $1 ORDER BY import_zeile", [imp.body.id]);
    expect(rows.map((r) => [r.import_zeile, r.zahlungsweg, r.herkunft])).toEqual([
      [2, "bar", "import"],
      [3, "bar", "import"],
      [6, "ueberweisung", "import"],
    ]);
    const storno = await post(tokenL1, `/kassenbuchungen/import/${imp.body.id}/storno`, { grund: "falsche Datei" });
    expect(storno.status).toBe(201);
    const { rows: rest } = await admin.query("SELECT count(*)::int AS n FROM kassenbuchung WHERE import_id = $1 AND NOT storniert", [imp.body.id]);
    expect(rest[0].n).toBe(0);
  });

  it("DATEV: Überweisung aufs Bankkonto, Umbuchung und Startwert gehen nicht mit, Kassenbericht nur bar", async () => {
    const ohneBank = await get(tokenL1, "/buchhaltung/datev/vorpruefung?monat=2026-11");
    expect(ohneBank.status).toBe(200);
    expect(ohneBank.body.punkte.map((p: { code: string }) => p.code)).toContain("bankkonto-fehlt");
    await admin.query("INSERT INTO datev_einstellung (mandant_id, bankkonto) VALUES ($1, 1800)", [mandantId]);
    await admin.query("INSERT INTO datev_kassenkonto (standort_id, mandant_id, konto) VALUES ($1, $2, 1600)", [standortId, mandantId]);
    const v = await get(tokenL1, "/buchhaltung/datev/vorpruefung?monat=2026-11");
    expect(v.body.punkte.map((p: { code: string }) => p.code)).not.toContain("bankkonto-fehlt");
    const zeilen = v.body.zeilen as { kassenbuchungId: string; konto: number; umsatzCent: number; belegfeld1: string }[];
    const umbuchungIds = (
      await admin.query("SELECT id FROM kassenbuchung WHERE mandant_id = $1 AND zahlungsweg = 'umbuchung' AND hauskonto_art_id IS NULL", [mandantId])
    ).rows.map((r) => r.id);
    expect(zeilen.some((z) => umbuchungIds.includes(z.kassenbuchungId))).toBe(false);
    const ueb = (await admin.query("SELECT id FROM kassenbuchung WHERE mandant_id = $1 AND zahlungsweg = 'ueberweisung' AND datum = '2026-11-02'", [mandantId])).rows[0].id;
    expect(zeilen.find((z) => z.kassenbuchungId === ueb)?.konto).toBe(1800);
    // Sammelbuchung: zwei Zeilen (HZL, Strom) mit derselben Belegnummer.
    const sammelZeilen = zeilen.filter((z) => z.belegfeld1 === zeilen.find((x) => x.kassenbuchungId === sammelKopf)?.belegfeld1);
    expect(sammelZeilen.map((z) => z.umsatzCent).sort()).toEqual([1500, 5000]);
    // Kasse: nur Barbewegungen (HZL 50 + Jacke 8; Ueberweisungen, Umbuchungen
    // -- auch das einbehaltene Stromgeld -- und die stornierte Sammelbuchung
    // nicht) -> 58,00 € Ausgaben.
    const kasse = v.body.kassen.find((k: { standortId: string }) => k.standortId === standortId);
    expect(kasse.ausgabenCent).toBe(5800);
  });
});
