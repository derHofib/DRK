/**
 * Dashboard: eine Antwort fasst Kennzahlen aus sechs Fachbereichen
 * zusammen. Sicherheitsrelevant ist vor allem, dass die
 * Standort-Einschraenkung fuer JEDEN Teil der Antwort greift -- eine
 * Kennzahl, die diese vergisst, waere ein stiller Informationsleck ueber
 * die Mandantengrenze eines Standorts hinweg.
 */
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as bcrypt from "bcryptjs";
import { Client } from "pg";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { isoWoche } from "../src/common/iso-woche";
import { kontoMitAlterRolle, raeumeKontoMitRolleAuf } from "./support/konto-mit-rolle";

describe("Dashboard: Kennzahlen und Standort-Einschraenkung", () => {
  let app: INestApplication;
  let admin: Client;

  let mandantId: string;
  let mandantSlug: string;
  let tokenBereichsleitung: string;
  let tokenEinrichtungsleitungS1: string;

  let klient1: string; // Standort 1, woechentlich, HZL bezahlt, alter Tagesbericht
  let klient2: string; // Standort 2, woechentlich, HZL offen, aktueller Tagesbericht
  let klient3: string; // Standort 1, monatlich, kein Tagesbericht je

  let standort1Id: string;
  let standort2Id: string;
  let fremderStandortId: string; // gehoert einem anderen Mandanten
  let fremdMandantId: string;

  const passwort = "correct horse battery staple";
  const { jahr, woche } = isoWoche(new Date());

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();

    const suffix = randomUUID().slice(0, 8);
    mandantSlug = `test-dashboard-${suffix}`;
    const passwortHash = await bcrypt.hash(passwort, 4);

    const { rows: mandantRows } = await admin.query<{ id: string }>(
      "INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id",
      [`Testmandant Dashboard ${suffix}`, mandantSlug]
    );
    mandantId = mandantRows[0].id;

    const bereichsleitungId = await kontoMitAlterRolle(admin, {
      mandantId,
      rolle: "bereichsleitung",
      email: `bereichsleitung-${suffix}@beispiel.test`,
      name: "Bereichsleitung Test",
      passwortHash,
    });
    const einrichtungsleitungS1Id = await kontoMitAlterRolle(admin, {
      mandantId,
      rolle: "einrichtungsleitung",
      email: `einrichtungsleitung-s1-${suffix}@beispiel.test`,
      name: "Einrichtungsleitung S1 Test",
      passwortHash,
    });

    const { rows: standort1Rows } = await admin.query<{ id: string }>(
      "INSERT INTO standort (mandant_id, name, adresse) VALUES ($1, 'Standort 1', 'Str. 1') RETURNING id",
      [mandantId]
    );
    standort1Id = standort1Rows[0].id;
    const standort1 = standort1Id;
    const { rows: standort2Rows } = await admin.query<{ id: string }>(
      "INSERT INTO standort (mandant_id, name, adresse) VALUES ($1, 'Standort 2', 'Str. 2') RETURNING id",
      [mandantId]
    );
    standort2Id = standort2Rows[0].id;
    const standort2 = standort2Id;

    // Standort eines fremden Mandanten -- fuer den 403-Test bei einer
    // standortId ausserhalb des eigenen Mandanten. RLS auf "standort" laesst
    // den aktuellen Mandanten diese Zeile gar nicht sehen; standortIstErlaubt()
    // muss das ueber die eigene Existenzpruefung abfangen.
    const { rows: fremdMandantRows } = await admin.query<{ id: string }>(
      "INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id",
      [`Fremdmandant Dashboard ${suffix}`, `test-dashboard-fremd-${suffix}`]
    );
    fremdMandantId = fremdMandantRows[0].id;
    const { rows: fremdStandortRows } = await admin.query<{ id: string }>(
      "INSERT INTO standort (mandant_id, name, adresse) VALUES ($1, 'Fremdstandort', 'Str. 9') RETURNING id",
      [fremdMandantId]
    );
    fremderStandortId = fremdStandortRows[0].id;

    // Vom Trigger mandant_kassenbuchung_typ_standard automatisch angelegt
    // (siehe migrations/0035_kassenbuchung_typ.sql) -- hier nur nachgeschlagen.
    const { rows: typRows } = await admin.query<{ id: string; bezeichnung: string }>(
      "SELECT id, bezeichnung FROM kassenbuchung_typ WHERE mandant_id = $1",
      [mandantId]
    );
    const typIds = Object.fromEntries(typRows.map((r) => [r.bezeichnung, r.id])) as Record<string, string>;

    await admin.query(
      "INSERT INTO benutzer_standort (mandant_id, benutzer_id, standort_id) VALUES ($1, $2, $3)",
      [mandantId, einrichtungsleitungS1Id, standort1]
    );

    const { rows: zimmer1Rows } = await admin.query<{ id: string }>(
      "INSERT INTO zimmer (mandant_id, standort_id, nummer) VALUES ($1, $2, '101') RETURNING id",
      [mandantId, standort1]
    );
    const { rows: zimmer1bRows } = await admin.query<{ id: string }>(
      "INSERT INTO zimmer (mandant_id, standort_id, nummer) VALUES ($1, $2, '102') RETURNING id",
      [mandantId, standort1]
    );
    // Bleibt in Standort 1 frei, damit "frei" dort nicht immer 0 ist.
    await admin.query("INSERT INTO zimmer (mandant_id, standort_id, nummer) VALUES ($1, $2, '103')", [
      mandantId,
      standort1,
    ]);
    const { rows: zimmer2Rows } = await admin.query<{ id: string }>(
      "INSERT INTO zimmer (mandant_id, standort_id, nummer) VALUES ($1, $2, '201') RETURNING id",
      [mandantId, standort2]
    );

    const { rows: k1 } = await admin.query<{ id: string }>(
      `INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt, hzl_rhythmus)
       VALUES ($1, 'Eins', 'S1', '1990-01-01', $2, 'Testamt', 'woechentlich') RETURNING id`,
      [mandantId, `AZ-1-${suffix}`]
    );
    klient1 = k1[0].id;
    const { rows: k2 } = await admin.query<{ id: string }>(
      `INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt, hzl_rhythmus)
       VALUES ($1, 'Zwei', 'S2', '1990-01-01', $2, 'Testamt', 'woechentlich') RETURNING id`,
      [mandantId, `AZ-2-${suffix}`]
    );
    klient2 = k2[0].id;
    const { rows: k3 } = await admin.query<{ id: string }>(
      `INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt, hzl_rhythmus)
       VALUES ($1, 'Drei', 'S1', '1990-01-01', $2, 'Testamt', 'monatlich') RETURNING id`,
      [mandantId, `AZ-3-${suffix}`]
    );
    klient3 = k3[0].id;

    // Belegungen: klient1 in Zimmer 101, klient3 in Zimmer 102 (beide Standort 1,
    // Zimmer 103 bleibt frei), klient2 in Zimmer 201 (Standort 2).
    await admin.query(
      "INSERT INTO belegung (mandant_id, zimmer_id, klient_id, einzug) VALUES ($1, $2, $3, '2024-01-01')",
      [mandantId, zimmer1Rows[0].id, klient1]
    );
    await admin.query(
      "INSERT INTO belegung (mandant_id, zimmer_id, klient_id, einzug) VALUES ($1, $2, $3, '2024-01-01')",
      [mandantId, zimmer1bRows[0].id, klient3]
    );
    await admin.query(
      "INSERT INTO belegung (mandant_id, zimmer_id, klient_id, einzug) VALUES ($1, $2, $3, '2024-01-01')",
      [mandantId, zimmer2Rows[0].id, klient2]
    );

    // HZL: klient1 diese Woche bezahlt, klient2 nicht.
    await admin.query(
      `INSERT INTO kassenbuchung (mandant_id, klient_id, datum, betrag_cent, verwendungszweck, typ_id, ist_hzl, iso_jahr, iso_woche, gebucht_von)
       VALUES ($1, $2, CURRENT_DATE, -2000, 'HZL', $3, true, $4, $5, NULL)`,
      [mandantId, klient1, typIds["HZL"], jahr, woche]
    );

    // Storno-Antraege: einer fuer klient1 (Standort 1), einer fuer klient2
    // (Standort 2) -- fuer die S1-Leitung darf nur der erste sichtbar sein.
    const { rows: stornoBuchung1 } = await admin.query<{ id: string }>(
      `INSERT INTO kassenbuchung (mandant_id, klient_id, datum, betrag_cent, verwendungszweck, typ_id, gebucht_von)
       VALUES ($1, $2, CURRENT_DATE, 1000, 'Falschbuchung S1', $3, $4) RETURNING id`,
      [mandantId, klient1, typIds["Sonstiges"], bereichsleitungId]
    );
    await admin.query(
      "INSERT INTO kassenbuchung_stornoantrag (mandant_id, kassenbuchung_id, grund, beantragt_von) VALUES ($1, $2, 'Testantrag S1', $3)",
      [mandantId, stornoBuchung1[0].id, bereichsleitungId]
    );
    const { rows: stornoBuchung2 } = await admin.query<{ id: string }>(
      `INSERT INTO kassenbuchung (mandant_id, klient_id, datum, betrag_cent, verwendungszweck, typ_id, gebucht_von)
       VALUES ($1, $2, CURRENT_DATE, 1000, 'Falschbuchung S2', $3, $4) RETURNING id`,
      [mandantId, klient2, typIds["Sonstiges"], bereichsleitungId]
    );
    await admin.query(
      "INSERT INTO kassenbuchung_stornoantrag (mandant_id, kassenbuchung_id, grund, beantragt_von) VALUES ($1, $2, 'Testantrag S2', $3)",
      [mandantId, stornoBuchung2[0].id, bereichsleitungId]
    );

    // Rechnung: eine offene ("beantragt") fuer klient1, eine bereits genehmigte fuer klient2 (zaehlt nicht mit).
    const { rows: r1 } = await admin.query<{ id: string }>(
      "INSERT INTO rechnung (mandant_id, klient_id, betrag_cent, beschreibung, erstellt_von) VALUES ($1, $2, 1500, 'Offen', NULL) RETURNING id",
      [mandantId, klient1]
    );
    await admin.query(
      "INSERT INTO rechnung_statuswechsel (mandant_id, rechnung_id, status, geaendert_von) VALUES ($1, $2, 'beantragt', NULL)",
      [mandantId, r1[0].id]
    );
    const { rows: r2 } = await admin.query<{ id: string }>(
      "INSERT INTO rechnung (mandant_id, klient_id, betrag_cent, beschreibung, erstellt_von) VALUES ($1, $2, 500, 'Genehmigt', NULL) RETURNING id",
      [mandantId, klient2]
    );
    await admin.query(
      "INSERT INTO rechnung_statuswechsel (mandant_id, rechnung_id, status, geaendert_von) VALUES ($1, $2, 'beantragt', NULL)",
      [mandantId, r2[0].id]
    );
    await admin.query(
      "INSERT INTO rechnung_statuswechsel (mandant_id, rechnung_id, status, geaendert_von) VALUES ($1, $2, 'genehmigt', NULL)",
      [mandantId, r2[0].id]
    );

    // Kostenuebernahmen: klient1 endet in 10 Tagen (im 90-Tage-Fenster),
    // klient2 in 5 Tagen (Standort 2 -- fuer S1-Leitung unsichtbar),
    // klient3 in 100 Tagen (ausserhalb des Fensters).
    await admin.query(
      "INSERT INTO kostenuebernahme (mandant_id, klient_id, amt, von, bis) VALUES ($1, $2, 'Amt Eins', '2025-01-01', CURRENT_DATE + 10)",
      [mandantId, klient1]
    );
    await admin.query(
      "INSERT INTO kostenuebernahme (mandant_id, klient_id, amt, von, bis) VALUES ($1, $2, 'Amt Zwei', '2025-01-01', CURRENT_DATE + 5)",
      [mandantId, klient2]
    );
    await admin.query(
      "INSERT INTO kostenuebernahme (mandant_id, klient_id, amt, von, bis) VALUES ($1, $2, 'Amt Drei', '2025-01-01', CURRENT_DATE + 100)",
      [mandantId, klient3]
    );

    // Tagesberichte: klient1 vor 10 Tagen (ueberfaellig), klient2 heute (aktuell), klient3 nie.
    await admin.query(
      "INSERT INTO tagesbericht (mandant_id, klient_id, datum, text) VALUES ($1, $2, CURRENT_DATE - 10, 'Alt')",
      [mandantId, klient1]
    );
    await admin.query(
      "INSERT INTO tagesbericht (mandant_id, klient_id, datum, text) VALUES ($1, $2, CURRENT_DATE, 'Heute')",
      [mandantId, klient2]
    );

    // Ein ausstehender (nicht eingeloester, nicht abgelaufener) Passwort-Reset.
    await admin.query(
      `INSERT INTO benutzer_reset_token (mandant_id, benutzer_id, token_hash, erstellt_von, laeuft_ab_am)
       VALUES ($1, $2, $3, $2, now() + interval '30 minutes')`,
      [mandantId, einrichtungsleitungS1Id, randomUUID()]
    );

    // Aufgaben: eine unzugewiesene Zimmer-Aufgabe je Standort (fuer die
    // Standort-Einschraenkung der ersten neuen Kachel), plus eine der
    // S1-Einrichtungsleitung zugewiesene Aufgabe (fuer die zweite, die sich
    // nur nach Zuweisung richtet, nicht nach Standort).
    await admin.query(
      `INSERT INTO aufgabe (mandant_id, titel, zimmer_id, erstellt_von)
       VALUES ($1, 'Unzugewiesen Standort 1', $2, $3)`,
      [mandantId, zimmer1Rows[0].id, bereichsleitungId]
    );
    await admin.query(
      `INSERT INTO aufgabe (mandant_id, titel, zimmer_id, erstellt_von)
       VALUES ($1, 'Unzugewiesen Standort 2', $2, $3)`,
      [mandantId, zimmer2Rows[0].id, bereichsleitungId]
    );
    await admin.query(
      `WITH a AS (
         INSERT INTO aufgabe (mandant_id, titel, erstellt_von)
         VALUES ($1, 'Persoenlich fuer S1-Leitung', $2) RETURNING id
       )
       INSERT INTO aufgabe_zustaendig (mandant_id, aufgabe_id, benutzer_id) SELECT $1, id, $2 FROM a`,
      [mandantId, einrichtungsleitungS1Id]
    );

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();

    async function login(email: string) {
      const res = await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug, email, passwort });
      return res.body.accessToken as string;
    }
    tokenBereichsleitung = await login(`bereichsleitung-${suffix}@beispiel.test`);
    tokenEinrichtungsleitungS1 = await login(`einrichtungsleitung-s1-${suffix}@beispiel.test`);
  });

  afterAll(async () => {
    await admin.query("DELETE FROM aufgabe WHERE mandant_id = $1", [mandantId]);
    await admin.query("DELETE FROM benutzer_reset_token WHERE mandant_id = $1", [mandantId]);
    await admin.query("DELETE FROM tagesbericht WHERE mandant_id = $1", [mandantId]);
    await admin.query("DELETE FROM kostenuebernahme WHERE mandant_id = $1", [mandantId]);
    await admin.query("DELETE FROM rechnung_statuswechsel WHERE mandant_id = $1", [mandantId]);
    await admin.query("DELETE FROM rechnung WHERE mandant_id = $1", [mandantId]);
    await admin.query("DELETE FROM kassenbuchung_stornoantrag WHERE mandant_id = $1", [mandantId]);
    await admin.query("DELETE FROM kassenbuchung WHERE mandant_id = $1", [mandantId]);
    await admin.query("DELETE FROM belegung WHERE mandant_id = $1", [mandantId]);
    await admin.query("DELETE FROM zimmer WHERE mandant_id = $1", [mandantId]);
    await admin.query("DELETE FROM benutzer_standort WHERE mandant_id = $1", [mandantId]);
    await admin.query("DELETE FROM standort WHERE mandant_id = $1", [mandantId]);
    await admin.query("DELETE FROM klient WHERE mandant_id = $1", [mandantId]);
    await raeumeKontoMitRolleAuf(admin, mandantId);
    await admin.query("DELETE FROM benutzer WHERE mandant_id = $1", [mandantId]);
    await admin.query("DELETE FROM kassenbuchung_typ WHERE mandant_id = $1", [mandantId]);
    await admin.query("DELETE FROM mandant WHERE id = $1", [mandantId]);
    await admin.query("DELETE FROM standort WHERE id = $1", [fremderStandortId]);
    await admin.query("DELETE FROM kassenbuchung_typ WHERE mandant_id = $1", [fremdMandantId]);
    // Seit Migration 0048 bekommt JEDER neu angelegte Mandant automatisch
    // einen Entwickler-Accounttyp (Seed-Trigger), auch dieser zweite --
    // muss vor dem Loeschen weg, sonst schlaegt es an der FK auf
    // account_typ fehl.
    await raeumeKontoMitRolleAuf(admin, fremdMandantId);
    await admin.query("DELETE FROM mandant WHERE id = $1", [fremdMandantId]);
    await admin.end();
    await app.close();
  });

  function get(token: string, standortId?: string) {
    return request(app.getHttpServer())
      .get(`/dashboard${standortId ? `?standortId=${standortId}` : ""}`)
      .set("Authorization", `Bearer ${token}`);
  }

  describe("bereichsleitung (unrestricted)", () => {
    it("zaehlt Zimmer korrekt: 1 von 4 frei, ueber 2 Standorte", async () => {
      const res = await get(tokenBereichsleitung);
      expect(res.status).toBe(200);
      expect(res.body.zimmer).toEqual({ frei: 1, gesamt: 4, standorte: 2 });
    });

    it("nennt das konkrete freie Zimmer (103 an Standort 1), nicht die belegten", async () => {
      const res = await get(tokenBereichsleitung);
      expect(res.body.freieZimmer).toHaveLength(1);
      expect(res.body.freieZimmer[0]).toMatchObject({ nummer: "103", standortName: "Standort 1", freiePlaetze: 1 });
    });

    it("zaehlt die HZL-Wochenuebersicht nur fuer woechentliche Klient:innen", async () => {
      const res = await get(tokenBereichsleitung);
      expect(res.body.hzlWoche).toEqual({ bezahlt: 1, gesamt: 2, isoJahr: jahr, isoWoche: woche });
    });

    it("zaehlt genau die eine offene Rechnung, nicht die bereits genehmigte", async () => {
      const res = await get(tokenBereichsleitung);
      expect(res.body.offeneRechnungen).toEqual({ anzahl: 1, summeCent: 1500 });
    });

    it("zaehlt beide offenen Storno-Antraege ueber beide Standorte hinweg", async () => {
      const res = await get(tokenBereichsleitung);
      expect(res.body.offeneStornoantraege).toEqual({ anzahl: 2 });
    });

    it("sieht alle Mitarbeitenden und den ausstehenden Passwort-Reset", async () => {
      const res = await get(tokenBereichsleitung);
      expect(res.body.mitarbeitende.gesamt).toBe(2);
      expect(res.body.mitarbeitende.aktiv).toBe(2);
      expect(res.body.mitarbeitende.ausstehendeResets).toBeGreaterThanOrEqual(1);
    });

    it("zeigt Kostenuebernahmen beider Standorte, aber nicht die ausserhalb des 90-Tage-Fensters", async () => {
      const res = await get(tokenBereichsleitung);
      const ids = res.body.kostenuebernahmenBaldEndend.map((k: { klientId: string }) => k.klientId);
      expect(ids).toContain(klient1);
      expect(ids).toContain(klient2);
      expect(ids).not.toContain(klient3);
      const eintragKlient1 = res.body.kostenuebernahmenBaldEndend.find((k: { klientId: string }) => k.klientId === klient1);
      expect(eintragKlient1.tageVerbleibend).toBe(10);
      expect(eintragKlient1.stufeTage).toBe(30);
    });

    it("zeigt beide Klienten ohne aktuellen Tagesbericht (aelter als 7 Tage oder nie), nicht den mit heutigem Bericht", async () => {
      const res = await get(tokenBereichsleitung);
      const ids = res.body.klientenOhneTagesbericht.map((k: { klientId: string }) => k.klientId);
      expect(ids).toContain(klient1);
      expect(ids).toContain(klient3);
      expect(ids).not.toContain(klient2);
      const eintragKlient3 = res.body.klientenOhneTagesbericht.find((k: { klientId: string }) => k.klientId === klient3);
      expect(eintragKlient3.tageSeitLetztem).toBeNull();
    });

    it("sieht unzugewiesene Zimmer-Aufgaben beider Standorte", async () => {
      const res = await get(tokenBereichsleitung);
      const titel = res.body.unzugewieseneZimmeraufgaben.map((a: { titel: string }) => a.titel);
      expect(titel).toContain("Unzugewiesen Standort 1");
      expect(titel).toContain("Unzugewiesen Standort 2");
    });

    it("hat keine eigenen zugewiesenen Aufgaben -- die eine existierende Aufgabe ist der S1-Leitung zugewiesen", async () => {
      const res = await get(tokenBereichsleitung);
      expect(res.body.meineOffenenAufgaben).toEqual([]);
    });
  });

  describe("einrichtungsleitung-s1 (auf Standort 1 eingeschraenkt)", () => {
    it("sieht nur die Zimmer von Standort 1", async () => {
      const res = await get(tokenEinrichtungsleitungS1);
      expect(res.body.zimmer).toEqual({ frei: 1, gesamt: 3, standorte: 1 });
    });

    it("nennt als freies Zimmer nur Zimmer des eigenen Standorts", async () => {
      // Zimmer 202 an Standort 2 wird nur hier frei angelegt: ohne ein freies
      // Zimmer ausserhalb der Zuordnung koennte der Test nie rot werden.
      const { rows } = await admin.query<{ id: string }>(
        "INSERT INTO zimmer (mandant_id, standort_id, nummer) VALUES ($1, $2, '202') RETURNING id",
        [mandantId, standort2Id]
      );
      try {
        const res = await get(tokenEinrichtungsleitungS1);
        expect(res.body.freieZimmer.map((z: { standortName: string }) => z.standortName)).toEqual(["Standort 1"]);
        const alle = await get(tokenBereichsleitung);
        expect(alle.body.freieZimmer.map((z: { nummer: string }) => z.nummer)).toEqual(["103", "202"]);
      } finally {
        await admin.query("DELETE FROM zimmer WHERE id = $1", [rows[0].id]);
      }
    });

    it("sieht nur den woechentlichen Klienten von Standort 1 in der HZL-Uebersicht", async () => {
      const res = await get(tokenEinrichtungsleitungS1);
      expect(res.body.hzlWoche).toEqual({ bezahlt: 1, gesamt: 1, isoJahr: jahr, isoWoche: woche });
    });

    it("zaehlt nur den Storno-Antrag von Standort 1, nicht den von Standort 2", async () => {
      const res = await get(tokenEinrichtungsleitungS1);
      expect(res.body.offeneStornoantraege).toEqual({ anzahl: 1 });
    });

    it("sieht nur die Kostenuebernahme von Standort 1, nicht die von Standort 2", async () => {
      const res = await get(tokenEinrichtungsleitungS1);
      const ids = res.body.kostenuebernahmenBaldEndend.map((k: { klientId: string }) => k.klientId);
      expect(ids).toContain(klient1);
      expect(ids).not.toContain(klient2);
    });

    it("sieht nur Klient:innen von Standort 1 ohne aktuellen Tagesbericht", async () => {
      const res = await get(tokenEinrichtungsleitungS1);
      const ids = res.body.klientenOhneTagesbericht.map((k: { klientId: string }) => k.klientId);
      expect(ids).toContain(klient1);
      expect(ids).toContain(klient3);
      expect(ids).not.toContain(klient2);
    });

    it("zaehlt bei Mitarbeitenden nur sich selbst -- die Bereichsleitung ist keinem Standort zugeordnet", async () => {
      const res = await get(tokenEinrichtungsleitungS1);
      expect(res.body.mitarbeitende.gesamt).toBe(1);
    });

    it("sieht nur die unzugewiesene Zimmer-Aufgabe von Standort 1, nicht die von Standort 2", async () => {
      const res = await get(tokenEinrichtungsleitungS1);
      const titel = res.body.unzugewieseneZimmeraufgaben.map((a: { titel: string }) => a.titel);
      expect(titel).toContain("Unzugewiesen Standort 1");
      expect(titel).not.toContain("Unzugewiesen Standort 2");
    });

    it("sieht die ihr zugewiesene persönliche Aufgabe -- unabhängig vom Standort-Filter", async () => {
      const res = await get(tokenEinrichtungsleitungS1);
      const titel = res.body.meineOffenenAufgaben.map((a: { titel: string }) => a.titel);
      expect(titel).toContain("Persoenlich fuer S1-Leitung");
    });
  });

  /**
   * Kachel "Kostenübernahmen" (Rückmeldung 072e7194): der ganze Bestand statt
   * nur des 90-Tage-Fensters, plus wer hier wohnt und KEINE hat. Die Zeilen
   * fuer "ohne" und "archiviert" entstehen nur in diesen Tests, damit die
   * Zaehlungen der uebrigen Tests (freie Zimmer!) unberuehrt bleiben.
   */
  describe("kostenuebersicht", () => {
    async function mitZusatzklienten(pruefen: (ids: { ohne: string; archiviert: string }) => Promise<void>) {
      const { rows: zimmer } = await admin.query<{ id: string }>(
        "SELECT id FROM zimmer WHERE mandant_id = $1 AND nummer = '103'",
        [mandantId]
      );
      const { rows: ohne } = await admin.query<{ id: string }>(
        `INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt, hzl_rhythmus)
         VALUES ($1, 'Ohne', 'Bewilligung', '1990-01-01', $2, 'Testamt', 'monatlich') RETURNING id`,
        [mandantId, `AZ-ohne-${randomUUID()}`]
      );
      const { rows: archiviert } = await admin.query<{ id: string }>(
        `INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt, hzl_rhythmus, archiviert_am, archiviert_von)
         VALUES ($1, 'Archiv', 'Akte', '1990-01-01', $2, 'Testamt', 'monatlich', now(),
                 (SELECT id FROM benutzer WHERE mandant_id = $1 LIMIT 1)) RETURNING id`,
        [mandantId, `AZ-archiv-${randomUUID()}`]
      );
      await admin.query(
        "INSERT INTO belegung (mandant_id, zimmer_id, klient_id, einzug) VALUES ($1, $2, $3, '2024-01-01')",
        [mandantId, zimmer[0].id, ohne[0].id]
      );
      await admin.query(
        "INSERT INTO kostenuebernahme (mandant_id, klient_id, amt, von, bis) VALUES ($1, $2, 'Amt Archiv', '2025-01-01', CURRENT_DATE + 30)",
        [mandantId, archiviert[0].id]
      );
      // Verlaengerung fuer klient1 schon bewilligt: die laufende (Amt Eins)
      // muss trotzdem die angezeigte bleiben.
      await admin.query(
        "INSERT INTO kostenuebernahme (mandant_id, klient_id, amt, von, bis) VALUES ($1, $2, 'Amt Verlaengert', CURRENT_DATE + 11, CURRENT_DATE + 400)",
        [mandantId, klient1]
      );
      try {
        await pruefen({ ohne: ohne[0].id, archiviert: archiviert[0].id });
      } finally {
        await admin.query("DELETE FROM kostenuebernahme WHERE mandant_id = $1 AND amt IN ('Amt Archiv', 'Amt Verlaengert')", [mandantId]);
        await admin.query("DELETE FROM belegung WHERE klient_id = $1", [ohne[0].id]);
        await admin.query("DELETE FROM klient WHERE id = ANY($1)", [[ohne[0].id, archiviert[0].id]]);
      }
    }

    it("zeigt alle laufenden Kostenuebernahmen, auch ausserhalb des 90-Tage-Fensters, nach Ende sortiert", async () => {
      const res = await get(tokenBereichsleitung);
      expect(res.status).toBe(200);
      const liste = res.body.kostenuebersicht as { klientId: string; amt: string | null; tageVerbleibend: number | null }[];
      expect(liste.map((k) => k.klientId)).toEqual([klient2, klient1, klient3]);
      expect(liste.find((k) => k.klientId === klient3)).toMatchObject({ amt: "Amt Drei", tageVerbleibend: 100 });
    });

    it("nennt Bewohner:innen ohne Kostenuebernahme zuerst, laesst archivierte Akten weg und nimmt die laufende statt der Verlaengerung", async () => {
      await mitZusatzklienten(async ({ ohne, archiviert }) => {
        const res = await get(tokenBereichsleitung);
        const liste = res.body.kostenuebersicht as { klientId: string; amt: string | null; zimmerNummer: string | null }[];
        expect(liste[0]).toMatchObject({ klientId: ohne, amt: null, zimmerNummer: "103" });
        expect(liste.map((k) => k.klientId)).not.toContain(archiviert);
        expect(liste.find((k) => k.klientId === klient1)?.amt).toBe("Amt Eins");
      });
    });

    it("Standort-Sicht: die S1-Leitung sieht nur Klient:innen von Standort 1", async () => {
      await mitZusatzklienten(async ({ ohne }) => {
        const res = await get(tokenEinrichtungsleitungS1);
        const ids = (res.body.kostenuebersicht as { klientId: string }[]).map((k) => k.klientId);
        expect(ids.sort()).toEqual([klient1, klient3, ohne].sort());
      });
    });

    it("ohne Recht \"Kostenübernahmen ansehen\" kommt null statt der Liste", async () => {
      const { rows } = await admin.query<{ id: string }>(
        `DELETE FROM account_typ_recht r USING account_typ t
         WHERE r.account_typ_id = t.id AND t.mandant_id = $1 AND t.name = 'Einrichtungsleitung (Testkonto)'
           AND r.modul = 'kostenuebernahmen' AND r.aktion = 'ansehen'
         RETURNING r.account_typ_id AS id`,
        [mandantId]
      );
      expect(rows).toHaveLength(1);
      try {
        const res = await get(tokenEinrichtungsleitungS1);
        expect(res.status).toBe(200);
        expect(res.body.kostenuebersicht).toBeNull();
      } finally {
        await admin.query(
          "INSERT INTO account_typ_recht (mandant_id, account_typ_id, modul, aktion, scope, erlaubt) VALUES ($1, $2, 'kostenuebernahmen', 'ansehen', 'einrichtung', true)",
          [mandantId, rows[0].id]
        );
      }
    });

    it("standortId engt auch diese Liste ein", async () => {
      const res = await get(tokenBereichsleitung, standort2Id);
      expect((res.body.kostenuebersicht as { klientId: string }[]).map((k) => k.klientId)).toEqual([klient2]);
    });
  });

  /**
   * Standort-Umschalter im Dashboard (Dashboard.tsx): "standortId" engt die
   * bereits erlaubte Standort-Menge weiter ein, darf sie aber nie erweitern.
   * standortIstErlaubt() deckt dabei sowohl eine ungueltige/fremde ID als
   * auch eine ausserhalb der eigenen Zuordnung liegende in einer einzigen
   * Pruefung ab (siehe DashboardService.ermitteln()).
   */
  describe("standortId-Filter", () => {
    it("ohne standortId bleibt das Verhalten unveraendert (Regressionsschutz)", async () => {
      const res = await get(tokenBereichsleitung);
      expect(res.status).toBe(200);
      expect(res.body.zimmer).toEqual({ frei: 1, gesamt: 4, standorte: 2 });
    });

    it("bereichsleitung mit standortId von Standort 1 sieht nur dessen Teilmenge, inklusive unzugewiesener Zimmer-Aufgaben", async () => {
      const res = await get(tokenBereichsleitung, standort1Id);
      expect(res.status).toBe(200);
      expect(res.body.zimmer).toEqual({ frei: 1, gesamt: 3, standorte: 1 });
      expect(res.body.hzlWoche).toEqual({ bezahlt: 1, gesamt: 1, isoJahr: jahr, isoWoche: woche });
      expect(res.body.offeneStornoantraege).toEqual({ anzahl: 1 });
      const kuIds = res.body.kostenuebernahmenBaldEndend.map((k: { klientId: string }) => k.klientId);
      expect(kuIds).toContain(klient1);
      expect(kuIds).not.toContain(klient2);
      const tbIds = res.body.klientenOhneTagesbericht.map((k: { klientId: string }) => k.klientId);
      expect(tbIds).toContain(klient1);
      expect(tbIds).toContain(klient3);
      expect(tbIds).not.toContain(klient2);
      const aufgabenTitel = res.body.unzugewieseneZimmeraufgaben.map((a: { titel: string }) => a.titel);
      expect(aufgabenTitel).toEqual(["Unzugewiesen Standort 1"]);
    });

    it("meineOffenenAufgaben bleibt bei aktivem standortId unveraendert -- die Ausnahme aus KlientDetail bleibt bestehen", async () => {
      const ungefiltert = await get(tokenBereichsleitung);
      const gefiltert = await get(tokenBereichsleitung, standort1Id);
      expect(gefiltert.body.meineOffenenAufgaben).toEqual(ungefiltert.body.meineOffenenAufgaben);
    });

    it("einrichtungsleitung-s1 mit standortId von Standort 2 (ausserhalb der eigenen Zuordnung) -- 403", async () => {
      const res = await get(tokenEinrichtungsleitungS1, standort2Id);
      expect(res.status).toBe(403);
    });

    it("standortId eines fremden Mandanten -- 403, keine stillen Nullwerte", async () => {
      const res = await get(tokenBereichsleitung, fremderStandortId);
      expect(res.status).toBe(403);
    });

    it("standortId ohne UUID-Format -- 400", async () => {
      const res = await get(tokenBereichsleitung, "nicht-uuid");
      expect(res.status).toBe(400);
    });
  });
});
