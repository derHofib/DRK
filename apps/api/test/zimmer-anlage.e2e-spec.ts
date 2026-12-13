/**
 * Neues Zimmer mit Angaben (migrations/0110, 0111; Konzept "Neues Zimmer",
 * 13.12.2026).
 *
 * Sicherheitsrelevant (je mit Gegenprobe in der Commit-Nachricht):
 *   - Traeger A sieht keine Merkmale, Fotos oder Zaehler von B; ein Zimmer
 *     von A kann kein Merkmal von B tragen (zusammengesetzter FK).
 *   - Zaehlerstaende und Miete sind fuer die App-Rolle unveraenderlich.
 *   - Miete fehlt ohne zimmer.kosten-sehen im JSON und laesst sich ohne das
 *     Recht auch nicht erfassen.
 *   - Fotos werden ohne Metadaten gespeichert (GPS aus einem JPEG faellt weg).
 * Fachlich:
 *   - "Zi. 104" ist dieselbe Nummer wie "104"; ein deaktiviertes Zimmer
 *     blockiert mit eigener Meldung und laesst sich wieder aktivieren.
 *   - Anlegen ist ein Schritt: scheitert ein Teil (doppelter Zaehler), gibt
 *     es kein halbes Zimmer.
 *   - Serie 101-105 ueberspringt vorhandene Nummern.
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
import { kontoMitAlterRolle } from "./support/konto-mit-rolle";

describe("Zimmer anlegen mit Angaben", () => {
  let app: INestApplication;
  let admin: Client;
  let mandantId: string;
  let fremdMandantId: string;
  let standortId: string;
  let fremdesMerkmalId: string;
  let tokenLeitung: string;
  let tokenBetreuer: string;
  let tokenFremd: string;
  const passwort = "correct horse battery staple";
  const suffix = randomUUID().slice(0, 8);

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    const passwortHash = await bcrypt.hash(passwort, 4);
    const ins = async (sql: string, p: unknown[]) => (await admin.query<{ id: string }>(sql, p)).rows[0].id;
    mandantId = await ins("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [`Zimmer ${suffix}`, `zimmer-${suffix}`]);
    fremdMandantId = await ins("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [`Fremd ${suffix}`, `zimmer-fremd-${suffix}`]);
    standortId = await ins("INSERT INTO standort (mandant_id, name, adresse) VALUES ($1, 'Haus am Park', 'Parkweg 1') RETURNING id", [mandantId]);
    fremdesMerkmalId = (await admin.query<{ id: string }>("SELECT id FROM zimmer_merkmal WHERE mandant_id = $1 LIMIT 1", [fremdMandantId])).rows[0].id;

    await kontoMitAlterRolle(admin, { mandantId, rolle: "einrichtungsleitung", email: `el-${suffix}@beispiel.test`, name: "Lea Leitung", passwortHash });
    await kontoMitAlterRolle(admin, { mandantId, rolle: "betreuer", email: `bt-${suffix}@beispiel.test`, name: "Ben Betreuer", passwortHash });
    await kontoMitAlterRolle(admin, { mandantId: fremdMandantId, rolle: "einrichtungsleitung", email: `fr-${suffix}@beispiel.test`, name: "Fremd", passwortHash });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    const login = async (slug: string, email: string) =>
      (await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: slug, email, passwort })).body.accessToken as string;
    tokenLeitung = await login(`zimmer-${suffix}`, `el-${suffix}@beispiel.test`);
    tokenBetreuer = await login(`zimmer-${suffix}`, `bt-${suffix}@beispiel.test`);
    tokenFremd = await login(`zimmer-fremd-${suffix}`, `fr-${suffix}@beispiel.test`);
  });

  afterAll(async () => {
    await app.close();
    await admin.end();
  });

  const http = () => app.getHttpServer();
  const als = (token: string) => ({ Authorization: `Bearer ${token}` });
  const merkmale = async () => (await request(http()).get("/zimmer/merkmale").set(als(tokenLeitung))).body as { id: string; bezeichnung: string }[];

  it("neuer Traeger bekommt die sieben Start-Merkmale", async () => {
    const liste = await merkmale();
    expect(liste.map((m) => m.bezeichnung)).toEqual(["Eigenes Bad", "Küchenzeile", "Balkon", "Möbliert", "Rauchmelder", "Fernsehanschluss", "WLAN"]);
  });

  it("legt ein Zimmer mit Ausstattung, Merkmalen und Inventar in einem Schritt an", async () => {
    const [bad, , , moebliert] = await merkmale();
    const res = await request(http())
      .post("/zimmer")
      .set(als(tokenLeitung))
      .send({
        standortId,
        nummer: "206",
        etage: "2. OG",
        kapazitaet: 1,
        art: "zimmer",
        bezeichnung: "Eckzimmer Gartenseite",
        flaecheQm: 14.5,
        barrierefreiheit: "teilweise",
        schluesselAnzahl: 2,
        schluesselKennung: "Schließplan Nr. 14",
        merkmalIds: [bad.id, moebliert.id],
        inventar: [
          { bezeichnung: "Bett 90 × 200", anzahl: 1, zustand: "gut" },
          { bezeichnung: "Stuhl", anzahl: 2, zustand: "gebraucht" },
        ],
      });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ nummer: "206", art: "zimmer", flaecheQm: 14.5, barrierefreiheit: "teilweise" });
    expect(res.body.merkmalIds.sort()).toEqual([bad.id, moebliert.id].sort());

    const sb = await request(http()).get(`/zimmer/${res.body.id}/steckbrief`).set(als(tokenBetreuer));
    expect(sb.status).toBe(200);
    expect(sb.body.inventar.map((i: { bezeichnung: string }) => i.bezeichnung)).toEqual(["Bett 90 × 200", "Stuhl"]);
    expect(sb.body.schluesselKennung).toBe("Schließplan Nr. 14");
    expect(sb.body.merkmale.map((m: { bezeichnung: string }) => m.bezeichnung)).toEqual(["Eigenes Bad", "Möbliert"]);

    const { rows } = await admin.query("SELECT aktion, nachher FROM audit_log WHERE objekt_id = $1", [res.body.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0].aktion).toBe("anlegen");
  });

  it("Betreuer:in ohne zimmer.bearbeiten darf nicht anlegen", async () => {
    const res = await request(http()).post("/zimmer").set(als(tokenBetreuer)).send({ standortId, nummer: "999" });
    expect(res.status).toBe(403);
  });

  it("'Zi. 104' ist dieselbe Nummer wie '104'; ein deaktiviertes Zimmer meldet sich und laesst sich wieder aktivieren", async () => {
    const a = await request(http()).post("/zimmer").set(als(tokenLeitung)).send({ standortId, nummer: "104" });
    expect(a.status).toBe(201);
    const doppelt = await request(http()).post("/zimmer").set(als(tokenLeitung)).send({ standortId, nummer: "Zi. 104" });
    expect(doppelt.status).toBe(409);

    await request(http()).patch(`/zimmer/${a.body.id}/deaktivieren`).set(als(tokenLeitung)).expect(200);
    const nochmal = await request(http()).post("/zimmer").set(als(tokenLeitung)).send({ standortId, nummer: "zimmer 104" });
    expect(nochmal.status).toBe(409);
    expect(nochmal.body.message).toContain("deaktiviert");

    const pruefen = await request(http()).post("/zimmer/pruefen").set(als(tokenLeitung)).send({ standortId, nummern: ["104", "105"] });
    expect(pruefen.body).toEqual([{ nummer: "104", zimmerId: a.body.id, vorhandeneNummer: "104", aktiv: false }]);

    const wieder = await request(http()).patch(`/zimmer/${a.body.id}/reaktivieren`).set(als(tokenLeitung));
    expect(wieder.status).toBe(200);
    expect(wieder.body.id).toBe(a.body.id);
  });

  it("der Index haelt auch ohne die Vorpruefung (Datenbank, nicht nur Service)", async () => {
    await expect(
      admin.query("INSERT INTO zimmer (mandant_id, standort_id, nummer) VALUES ($1, $2, ' ZIMMER 206 ')", [mandantId, standortId])
    ).rejects.toThrow(/zimmer_nummer_je_standort/);
  });

  it("Serie 101 bis 105 legt an und ueberspringt die vorhandene 104", async () => {
    const res = await request(http())
      .post("/zimmer/serie")
      .set(als(tokenLeitung))
      .send({ standortId, von: 101, bis: 105, etage: "1. OG", flaecheQm: 12, inventar: [{ bezeichnung: "Bett", anzahl: 1, zustand: "neu" }] });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ angelegt: ["101", "102", "103", "105"], uebersprungen: ["104"] });
    const { rows } = await admin.query(
      "SELECT count(*)::int AS n FROM zimmer_inventar i JOIN zimmer z ON z.id = i.zimmer_id WHERE z.standort_id = $1 AND z.nummer IN ('101','102','103','105')",
      [standortId]
    );
    expect(rows[0].n).toBe(4);
    const zuViele = await request(http()).post("/zimmer/serie").set(als(tokenLeitung)).send({ standortId, von: 1, bis: 500 });
    expect(zuViele.status).toBe(400);
  });

  it("freie Beschriftung: 0.001 als einzelnes Zimmer, Serie 0.009 bis 0.012 behaelt Anfang und Stellen", async () => {
    const einzeln = await request(http()).post("/zimmer").set(als(tokenLeitung)).send({ standortId, nummer: "0.001", etage: "EG" });
    expect(einzeln.status).toBe(201);
    expect(einzeln.body.nummer).toBe("0.001");
    // "0.01" ist ein anderes Zimmer als "0.001" -- Punkte und Nullen zaehlen.
    const aehnlich = await request(http()).post("/zimmer").set(als(tokenLeitung)).send({ standortId, nummer: "0.01", etage: "EG" });
    expect(aehnlich.status).toBe(201);

    const serie = await request(http()).post("/zimmer/serie").set(als(tokenLeitung)).send({ standortId, von: "0.009", bis: "0.012" });
    expect(serie.status).toBe(201);
    expect(serie.body).toEqual({ angelegt: ["0.009", "0.010", "0.011", "0.012"], uebersprungen: [] });

    const andererAnfang = await request(http()).post("/zimmer/serie").set(als(tokenLeitung)).send({ standortId, von: "0.001", bis: "1.005" });
    expect(andererAnfang.status).toBe(400);
    const ohneZahl = await request(http()).post("/zimmer/serie").set(als(tokenLeitung)).send({ standortId, von: "A", bis: "C" });
    expect(ohneZahl.status).toBe(400);
  });

  it("Wohnung: Anschrift ist Pflicht, Zaehler mit Anfangsstand und Miete in einem Schritt", async () => {
    const ohne = await request(http()).post("/zimmer").set(als(tokenLeitung)).send({ standortId, nummer: "Wohnung Mühlenweg 4", art: "wohnung" });
    expect(ohne.status).toBe(400);

    const res = await request(http())
      .post("/zimmer")
      .set(als(tokenLeitung))
      .send({
        standortId,
        nummer: "Wohnung Mühlenweg 4",
        art: "wohnung",
        anschrift: "Mühlenweg 4, 50667 Köln",
        zaehler: [
          { art: "strom", nummer: "1ESY 1160 4471", stand: 12480, abgelesenAm: "2027-01-01" },
          { art: "wasser_kalt", nummer: "W 22 0915", stand: 341.2, abgelesenAm: "2027-01-01" },
        ],
        miete: { kaltmieteCent: 42000, nebenkostenCent: 11000, giltAb: "2027-01-01", vermieter: "Wohnbau GmbH" },
      });
    expect(res.status).toBe(201);
    const sb = (await request(http()).get(`/zimmer/${res.body.id}/steckbrief`).set(als(tokenLeitung))).body;
    expect(sb.zaehler.map((z: { art: string }) => z.art)).toEqual(["strom", "wasser_kalt"]);
    expect(sb.zaehler[1].staende[0]).toMatchObject({ stand: 341.2, anlass: "anfang", abgelesenAm: "2027-01-01" });
    expect(sb.miete).toMatchObject({ kaltmieteCent: 42000, vermieter: "Wohnbau GmbH" });
    expect(sb.darfKostenSehen).toBe(true);

    // Ohne zimmer.kosten-sehen: Miete fehlt, darfKostenSehen false.
    const sbBetreuer = (await request(http()).get(`/zimmer/${res.body.id}/steckbrief`).set(als(tokenBetreuer))).body;
    expect(sbBetreuer.miete).toBeNull();
    expect(sbBetreuer.darfKostenSehen).toBe(false);
  });

  it("Leitung ohne zimmer.kosten-sehen kann keine Miete erfassen und sieht sie nicht", async () => {
    const z = await request(http())
      .post("/zimmer")
      .set(als(tokenLeitung))
      .send({ standortId, nummer: "Wohnung Lindenweg 2", art: "wohnung", anschrift: "Lindenweg 2, 50667 Köln", miete: { kaltmieteCent: 1, nebenkostenCent: 0, giltAb: "2027-01-01" } });
    expect(z.status).toBe(201);
    const typ = (await admin.query("SELECT id FROM account_typ WHERE mandant_id = $1 AND name LIKE 'Einrichtungsleitung%'", [mandantId])).rows[0].id;
    await admin.query("DELETE FROM account_typ_recht WHERE account_typ_id = $1 AND modul = 'zimmer' AND aktion = 'kosten-sehen'", [typ]);
    try {
      const sb = (await request(http()).get(`/zimmer/${z.body.id}/steckbrief`).set(als(tokenLeitung))).body;
      expect(sb.miete).toBeNull();
      const neu = await request(http())
        .post(`/zimmer/${z.body.id}/miete`)
        .set(als(tokenLeitung))
        .send({ kaltmieteCent: 50000, nebenkostenCent: 0, giltAb: "2027-02-01" });
      expect(neu.status).toBe(403);
    } finally {
      await admin.query(
        "INSERT INTO account_typ_recht (mandant_id, account_typ_id, modul, aktion, scope, erlaubt) VALUES ($1, $2, 'zimmer', 'kosten-sehen', 'einrichtung', true)",
        [mandantId, typ]
      );
    }
  });

  it("Anlegen ist ein Schritt: ein doppelter Zaehler legt gar nichts an", async () => {
    const res = await request(http())
      .post("/zimmer")
      .set(als(tokenLeitung))
      .send({ standortId, nummer: "Wohnung Halb", art: "wohnung", anschrift: "x", zaehler: [{ art: "strom" }, { art: "strom" }] });
    expect(res.status).toBe(400);
    const { rows } = await admin.query("SELECT 1 FROM zimmer WHERE standort_id = $1 AND nummer = 'Wohnung Halb'", [standortId]);
    expect(rows).toHaveLength(0);
  });

  it("Zaehler und Miete nur bei Wohnungen", async () => {
    const res = await request(http()).post("/zimmer").set(als(tokenLeitung)).send({ standortId, nummer: "301", zaehler: [{ art: "strom" }] });
    expect(res.status).toBe(400);
  });

  it("Zaehlerstaende und Miete kann die App-Rolle weder aendern noch loeschen", async () => {
    const app_ = new Client({ connectionString: process.env.APP_DATABASE_URL });
    await app_.connect();
    try {
      await app_.query("BEGIN");
      await app_.query("SELECT set_config('app.mandant_id', $1, true)", [mandantId]);
      await expect(app_.query("UPDATE zimmer_zaehlerstand SET stand = 0")).rejects.toThrow(/permission denied/);
      await app_.query("ROLLBACK");
      await app_.query("BEGIN");
      await app_.query("SELECT set_config('app.mandant_id', $1, true)", [mandantId]);
      await expect(app_.query("DELETE FROM zimmer_zaehlerstand")).rejects.toThrow(/permission denied/);
      await app_.query("ROLLBACK");
      await app_.query("BEGIN");
      await app_.query("SELECT set_config('app.mandant_id', $1, true)", [mandantId]);
      await expect(app_.query("UPDATE zimmer_miete SET kaltmiete_cent = 0")).rejects.toThrow(/permission denied/);
      await app_.query("ROLLBACK");
      await app_.query("BEGIN");
      await app_.query("SELECT set_config('app.mandant_id', $1, true)", [mandantId]);
      await expect(app_.query("UPDATE zimmer SET nummer_doppelt_bestand = true")).rejects.toThrow(/permission denied/);
      await app_.query("ROLLBACK");
    } finally {
      await app_.end();
    }
  });

  it("ein Zimmer von A kann kein Merkmal von B tragen, auch nicht per SQL", async () => {
    const z = (await admin.query("SELECT id FROM zimmer WHERE standort_id = $1 AND nummer = '206'", [standortId])).rows[0].id;
    const res = await request(http()).patch(`/zimmer/${z}`).set(als(tokenLeitung)).send({ nummer: "206", merkmalIds: [fremdesMerkmalId] });
    expect(res.status).toBe(400);
    await expect(
      admin.query("INSERT INTO zimmer_merkmal_zuordnung (mandant_id, zimmer_id, merkmal_id) VALUES ($1, $2, $3)", [mandantId, z, fremdesMerkmalId])
    ).rejects.toThrow(/foreign key/);
  });

  it("Traeger B sieht weder Merkmale noch Steckbrief von A", async () => {
    const z = (await admin.query("SELECT id FROM zimmer WHERE standort_id = $1 AND nummer = '206'", [standortId])).rows[0].id;
    const sb = await request(http()).get(`/zimmer/${z}/steckbrief`).set(als(tokenFremd));
    expect(sb.status).toBe(404);
    const eigeneVonB = (await request(http()).get("/zimmer/merkmale").set(als(tokenFremd))).body as { id: string }[];
    const vonA = await merkmale();
    expect(eigeneVonB.some((m) => vonA.some((a) => a.id === m.id))).toBe(false);
  });

  it("Bearbeiten schreibt vorher/nachher ins audit_log", async () => {
    const z = (await admin.query("SELECT id FROM zimmer WHERE standort_id = $1 AND nummer = '206'", [standortId])).rows[0].id;
    const res = await request(http()).patch(`/zimmer/${z}`).set(als(tokenLeitung)).send({ nummer: "206", flaecheQm: 15, merkmalIds: [] });
    expect(res.status).toBe(200);
    const { rows } = await admin.query("SELECT vorher, nachher FROM audit_log WHERE objekt_id = $1 AND aktion = 'bearbeiten' ORDER BY erstellt_am DESC LIMIT 1", [z]);
    expect(rows[0].vorher.flaecheQm).toBe(14.5);
    expect(rows[0].nachher.flaecheQm).toBe(15);
    expect(rows[0].nachher.merkmalIds).toEqual([]);
  });

  it("Inventar wird ausgemustert, nicht geloescht", async () => {
    const z = (await admin.query("SELECT id FROM zimmer WHERE standort_id = $1 AND nummer = '206'", [standortId])).rows[0].id;
    const sb = (await request(http()).get(`/zimmer/${z}/steckbrief`).set(als(tokenLeitung))).body;
    const stuhl = sb.inventar.find((i: { bezeichnung: string }) => i.bezeichnung === "Stuhl");
    const res = await request(http()).patch(`/zimmer/${z}/inventar/${stuhl.id}`).set(als(tokenLeitung)).send({ ausmustern: true });
    expect(res.body.map((i: { bezeichnung: string }) => i.bezeichnung)).toEqual(["Bett 90 × 200"]);
    const { rows } = await admin.query("SELECT ausgemustert_am FROM zimmer_inventar WHERE id = $1", [stuhl.id]);
    expect(rows[0].ausgemustert_am).not.toBeNull();
  });

  it("Fotos: GPS faellt weg, hoechstens acht", async () => {
    const z = (await admin.query("SELECT id FROM zimmer WHERE standort_id = $1 AND nummer = '206'", [standortId])).rows[0].id;
    const jpeg = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#88aa99" } })
      .jpeg()
      .withExif({ IFD0: { Make: "Testkamera" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "50/1 56/1 0/1" } })
      .toBuffer();
    expect((await sharp(jpeg).metadata()).exif).toBeDefined();
    const res = await request(http()).post(`/zimmer/${z}/fotos?beschriftung=Fenster`).set(als(tokenLeitung)).set("Content-Type", "image/jpeg").send(jpeg);
    expect(res.status).toBe(201);
    expect(res.body).toHaveLength(1);
    const bild = await request(http()).get(`/zimmer/${z}/fotos/${res.body[0].id}`).set(als(tokenBetreuer)).buffer(true).parse((r, cb) => {
      const teile: Buffer[] = [];
      r.on("data", (t: Buffer) => teile.push(t));
      r.on("end", () => cb(null, Buffer.concat(teile)));
    });
    expect(bild.status).toBe(200);
    const meta = await sharp(bild.body as Buffer).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.exif).toBeUndefined();

    for (let i = 0; i < 7; i++) {
      await request(http()).post(`/zimmer/${z}/fotos`).set(als(tokenLeitung)).set("Content-Type", "image/jpeg").send(jpeg).expect(201);
    }
    const neun = await request(http()).post(`/zimmer/${z}/fotos`).set(als(tokenLeitung)).set("Content-Type", "image/jpeg").send(jpeg);
    expect(neun.status).toBe(409);

    const fremd = await request(http()).get(`/zimmer/${z}/fotos/${res.body[0].id}`).set(als(tokenFremd));
    expect(fremd.status).toBe(404);
  });

  it("Merkmale: benutztes laesst sich nicht loeschen, nur ausblenden", async () => {
    const neu = await request(http()).post("/zimmer/merkmale").set(als(tokenLeitung)).send({ bezeichnung: "Kühlschrank" });
    expect(neu.status).toBe(201);
    const kuehl = (neu.body as { id: string; bezeichnung: string }[]).find((m) => m.bezeichnung === "Kühlschrank")!;
    const doppelt = await request(http()).post("/zimmer/merkmale").set(als(tokenLeitung)).send({ bezeichnung: " kühlschrank " });
    expect(doppelt.status).toBe(409);
    const z = (await admin.query("SELECT id FROM zimmer WHERE standort_id = $1 AND nummer = '206'", [standortId])).rows[0].id;
    await request(http()).patch(`/zimmer/${z}`).set(als(tokenLeitung)).send({ nummer: "206", merkmalIds: [kuehl.id] }).expect(200);
    const loeschen = await request(http()).delete(`/zimmer/merkmale/${kuehl.id}`).set(als(tokenLeitung));
    expect(loeschen.status).toBe(409);
    const aus = await request(http()).patch(`/zimmer/merkmale/${kuehl.id}`).set(als(tokenLeitung)).send({ aktiv: false });
    expect(aus.status).toBe(200);
    // Ausgeblendet bleibt am Zimmer stehen, wenn man es nicht anfasst.
    const wieder = await request(http()).patch(`/zimmer/${z}`).set(als(tokenLeitung)).send({ nummer: "206", merkmalIds: [kuehl.id] });
    expect(wieder.body.merkmalIds).toEqual([kuehl.id]);
    const betreuer = await request(http()).post("/zimmer/merkmale").set(als(tokenBetreuer)).send({ bezeichnung: "X" });
    expect(betreuer.status).toBe(403);
  });

  describe("Zimmer-Vorlagen (migrations/0112)", () => {
    const vorlage = (merkmalIds: string[]) => ({
      name: "Standardzimmer",
      art: "zimmer",
      kapazitaet: 1,
      flaecheQm: 16,
      barrierefreiheit: null,
      schluesselAnzahl: 2,
      merkmalIds,
      inventar: [
        { bezeichnung: "Bett", anzahl: 1, zustand: "neu" },
        { bezeichnung: "Stuhl", anzahl: 2, zustand: "gut" },
      ],
    });
    let vorlageId: string;

    it("Leitung legt eine Vorlage mit Merkmalen und Inventar an und ändert sie", async () => {
      const [bad] = await merkmale();
      const neu = await request(http()).post("/zimmer/vorlagen").set(als(tokenLeitung)).send(vorlage([bad.id]));
      expect(neu.status).toBe(201);
      vorlageId = neu.body[0].id;
      expect(neu.body[0]).toMatchObject({ name: "Standardzimmer", flaecheQm: 16, schluesselAnzahl: 2, merkmalIds: [bad.id] });
      expect(neu.body[0].inventar.map((i: { bezeichnung: string }) => i.bezeichnung)).toEqual(["Bett", "Stuhl"]);
      const geaendert = await request(http()).put(`/zimmer/vorlagen/${vorlageId}`).set(als(tokenLeitung)).send({ ...vorlage([]), name: "Standardzimmer klein", inventar: [] });
      expect(geaendert.status).toBe(200);
      expect(geaendert.body[0]).toMatchObject({ name: "Standardzimmer klein", merkmalIds: [], inventar: [] });
      const doppelt = await request(http()).post("/zimmer/vorlagen").set(als(tokenLeitung)).send({ ...vorlage([]), name: "standardzimmer KLEIN" });
      expect(doppelt.status).toBe(409);
    });

    it("keine Wohnung als Vorlage, Betreuer:in darf lesen, aber nicht anlegen", async () => {
      expect((await request(http()).post("/zimmer/vorlagen").set(als(tokenLeitung)).send({ ...vorlage([]), name: "W", art: "wohnung" })).status).toBe(400);
      expect((await request(http()).post("/zimmer/vorlagen").set(als(tokenBetreuer)).send({ ...vorlage([]), name: "B" })).status).toBe(403);
      const lesen = await request(http()).get("/zimmer/vorlagen").set(als(tokenBetreuer));
      expect(lesen.status).toBe(200);
      expect(lesen.body).toHaveLength(1);
    });

    it("eine Vorlage von A kann kein Merkmal von B tragen, und B sieht die Vorlagen von A nicht", async () => {
      const res = await request(http()).post("/zimmer/vorlagen").set(als(tokenLeitung)).send({ ...vorlage([fremdesMerkmalId]), name: "Fremd" });
      expect(res.status).toBe(400);
      await expect(
        admin.query("INSERT INTO zimmer_vorlage_merkmal (mandant_id, vorlage_id, merkmal_id) VALUES ($1, $2, $3)", [mandantId, vorlageId, fremdesMerkmalId])
      ).rejects.toThrow(/foreign key/);
      const vonB = await request(http()).get("/zimmer/vorlagen").set(als(tokenFremd));
      expect(vonB.body).toEqual([]);
      expect((await request(http()).delete(`/zimmer/vorlagen/${vorlageId}`).set(als(tokenFremd))).status).toBe(404);
    });

    it("Anlegen nennt die Vorlage im audit_log; eine unbekannte Vorlage wird abgelehnt", async () => {
      const ok = await request(http()).post("/zimmer").set(als(tokenLeitung)).send({ standortId, nummer: "V1", vorlageId });
      expect(ok.status).toBe(201);
      const log = await admin.query("SELECT nachher FROM audit_log WHERE objekt_id = $1 AND aktion = 'anlegen'", [ok.body.id]);
      expect(log.rows[0].nachher.vorlageId).toBe(vorlageId);
      const fremd = await request(http()).post("/zimmer").set(als(tokenLeitung)).send({ standortId, nummer: "V2", vorlageId: randomUUID() });
      expect(fremd.status).toBe(400);
      expect((await admin.query("SELECT 1 FROM zimmer WHERE standort_id = $1 AND nummer = 'V2'", [standortId])).rowCount).toBe(0);
    });

    it("Löschen geht immer, das angelegte Zimmer bleibt", async () => {
      const weg = await request(http()).delete(`/zimmer/vorlagen/${vorlageId}`).set(als(tokenLeitung));
      expect(weg.status).toBe(200);
      expect(weg.body).toEqual([]);
      expect((await admin.query("SELECT 1 FROM zimmer WHERE standort_id = $1 AND nummer = 'V1'", [standortId])).rowCount).toBe(1);
    });
  });
});
