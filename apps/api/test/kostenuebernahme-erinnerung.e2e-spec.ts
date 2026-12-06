/**
 * Erinnerung vor Ablauf einer Kostenuebernahme -- seit 0098 eine ganz
 * normale, eingeschaltete Aufgabenregel je Traeger (vorher fester Lauf aus
 * 0071 mit drei Stufen).
 *
 * Kernaussagen:
 *   1. Jeder Traeger hat die Regel, eingeschaltet, auch ein neu angelegter.
 *   2. 90 Tage vor "bis" entsteht je Zeitraum EINE Aufgabe an der Akte,
 *      der Bezugsbetreuung zugewiesen; der Name steht nicht im gespeicherten
 *      Text (Platzhalter, beim Lesen gefuellt).
 *   3. Der Lauf ist idempotent, auch nach dem Erledigen.
 *   4. Keine Aufgabe bei Folge-Zeitraum, zu weit entfernt, anonymisierten
 *      oder archivierten Klient:innen.
 *   5. Schliesst ein Folge-Zeitraum an, entfaellt die offene Aufgabe von selbst.
 *   6. Mandanten bleiben getrennt; die App-Rolle kann keine Faelle schreiben.
 */
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as bcrypt from "bcryptjs";
import { Client } from "pg";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { AufgabeRegelLaufService } from "../src/aufgaben/aufgabe-regel-lauf.service";
import { kontoMitAlterRolle, raeumeKontoMitRolleAuf } from "./support/konto-mit-rolle";

describe("Kostenübernahme-Erinnerung als Regel", () => {
  let app: INestApplication;
  let admin: Client;
  let dienst: AufgabeRegelLaufService;

  const suffix = randomUUID().slice(0, 8);
  const passwort = "correct horse battery staple";
  let mandantAId: string;
  let mandantBId: string;
  let betreuerId: string;
  let zimmerAId: string;
  let tokenBetreuerA: string;

  let k90: string;
  let k30: string;
  let kFolge: string;
  let kFern: string;
  let kOhneZimmer: string;
  let kAnonym: string;
  let kArchiv: string;
  let kB: string;
  let kuK90: string;
  const alleKlienten: string[] = [];

  const aufgabenFuer = async (klientId: string) =>
    (
      await admin.query(
        `SELECT a.id AS aufgabe_id, a.titel, a.beschreibung, a.prioritaet, a.faellig_am, a.klient_id, a.zimmer_id,
                a.erledigt_am, a.entfallen_am, rf.stichtag,
                ARRAY(SELECT az.benutzer_id FROM aufgabe_zustaendig az WHERE az.aufgabe_id = a.id) AS zustaendig
         FROM aufgabe a JOIN aufgabe_regel_fall rf ON rf.id = a.regel_fall_id
         JOIN aufgabe_regel rg ON rg.id = a.regel_id AND rg.vorlage = 'kostenuebernahme-erinnerung'
         WHERE a.klient_id = $1 ORDER BY a.erstellt_am`,
        [klientId]
      )
    ).rows;

  async function neuerKlient(mandantId: string, vorname: string, extra = "") {
    const id = (
      await admin.query(
        `INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt)
         VALUES ($1, $2, 'Erinnerung', '1990-01-01', $3, 'Amt') RETURNING id`,
        [mandantId, vorname, `AZ-${randomUUID().slice(0, 8)}`]
      )
    ).rows[0].id as string;
    alleKlienten.push(id);
    if (extra === "anonym") await admin.query("UPDATE klient SET anonymisiert_am = now(), anonymisiert_von = (SELECT id FROM benutzer WHERE mandant_id = $2 LIMIT 1) WHERE id = $1", [id, mandantId]);
    return id;
  }
  const einziehen = (mandantId: string, klientId: string, zimmerId: string) =>
    admin.query("INSERT INTO belegung (mandant_id, zimmer_id, klient_id, einzug) VALUES ($1, $2, $3, CURRENT_DATE - 100)", [
      mandantId,
      zimmerId,
      klientId,
    ]);
  const ku = async (mandantId: string, klientId: string, von: string, bisInTagen: number) =>
    (
      await admin.query(
        "INSERT INTO kostenuebernahme (mandant_id, klient_id, amt, von, bis) VALUES ($1, $2, 'Amt Test', $3::date, CURRENT_DATE + $4::int) RETURNING id",
        [mandantId, klientId, von, bisInTagen]
      )
    ).rows[0].id as string;

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    const hash = await bcrypt.hash(passwort, 4);

    mandantAId = (await admin.query("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [`Erinnerung A ${suffix}`, `test-erinnerung-a-${suffix}`])).rows[0].id;
    mandantBId = (await admin.query("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [`Erinnerung B ${suffix}`, `test-erinnerung-b-${suffix}`])).rows[0].id;

    await kontoMitAlterRolle(admin, { mandantId: mandantAId, rolle: "einrichtungsleitung", email: `leitung-${suffix}@beispiel.test`, name: "Leitung", passwortHash: hash });
    betreuerId = await kontoMitAlterRolle(admin, { mandantId: mandantAId, rolle: "betreuer", email: `betreuer-${suffix}@beispiel.test`, name: "Betreuer", passwortHash: hash });
    await kontoMitAlterRolle(admin, { mandantId: mandantBId, rolle: "einrichtungsleitung", email: `leitung-b-${suffix}@beispiel.test`, name: "Leitung B", passwortHash: hash });

    const standortA = (await admin.query("INSERT INTO standort (mandant_id, name, adresse) VALUES ($1, 'S', 'Str') RETURNING id", [mandantAId])).rows[0].id;
    zimmerAId = (await admin.query("INSERT INTO zimmer (mandant_id, standort_id, nummer, kapazitaet) VALUES ($1, $2, '7', 10) RETURNING id", [mandantAId, standortA])).rows[0].id;
    const standortB = (await admin.query("INSERT INTO standort (mandant_id, name, adresse) VALUES ($1, 'S', 'Str') RETURNING id", [mandantBId])).rows[0].id;
    const zimmerBId = (await admin.query("INSERT INTO zimmer (mandant_id, standort_id, nummer, kapazitaet) VALUES ($1, $2, '9', 10) RETURNING id", [mandantBId, standortB])).rows[0].id;

    k90 = await neuerKlient(mandantAId, "K90");
    k30 = await neuerKlient(mandantAId, "K30");
    kFolge = await neuerKlient(mandantAId, "KFolge");
    kFern = await neuerKlient(mandantAId, "KFern");
    kOhneZimmer = await neuerKlient(mandantAId, "KOhne");
    kAnonym = await neuerKlient(mandantAId, "KAnonym", "anonym");
    kArchiv = await neuerKlient(mandantAId, "KArchiv");
    await admin.query("UPDATE klient SET archiviert_am = now(), archiviert_von = $2 WHERE id = $1", [kArchiv, betreuerId]);
    kB = await neuerKlient(mandantBId, "KB");
    for (const k of [k90, k30, kFolge, kFern, kAnonym, kArchiv]) await einziehen(mandantAId, k, zimmerAId);
    await einziehen(mandantBId, kB, zimmerBId);

    // Nur k90 hat eine Bezugsbetreuung.
    await admin.query("INSERT INTO klient_stammdaten (mandant_id, klient_id, bezugsbetreuer_id) VALUES ($1, $2, $3)", [mandantAId, k90, betreuerId]);

    kuK90 = await ku(mandantAId, k90, "2025-01-01", 80);
    await ku(mandantAId, k30, "2025-01-01", 20);
    await ku(mandantAId, kFolge, "2025-01-01", 20);
    await admin.query("INSERT INTO kostenuebernahme (mandant_id, klient_id, amt, von, bis) VALUES ($1, $2, 'Folge', CURRENT_DATE + 20, NULL)", [mandantAId, kFolge]);
    await ku(mandantAId, kFern, "2025-01-01", 120);
    await ku(mandantAId, kOhneZimmer, "2025-01-01", 20);
    await ku(mandantAId, kAnonym, "2025-01-01", 20);
    await ku(mandantAId, kArchiv, "2025-01-01", 20);
    await ku(mandantBId, kB, "2025-01-01", 20);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    dienst = app.get(AufgabeRegelLaufService);

    const res = await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: `test-erinnerung-a-${suffix}`, email: `betreuer-${suffix}@beispiel.test`, passwort });
    tokenBetreuerA = res.body.accessToken;
  });

  afterAll(async () => {
    try {
      for (const m of [mandantAId, mandantBId]) {
        await admin.query("DELETE FROM aufgabe WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM aufgabe_regel_fall WHERE mandant_id = $1", [m]);
        await raeumeKontoMitRolleAuf(admin, m);
        await admin.query("DELETE FROM kostenuebernahme WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM belegung WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM klient_stammdaten WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM klient WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM zimmer WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM standort WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM benutzer WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM kassenbuchung_typ WHERE mandant_id = $1", [m]);
        await admin.query("DELETE FROM mandant WHERE id = $1", [m]);
      }
    } finally {
      await admin.end();
      await app.close();
    }
  });

  it("jeder Träger hat die Regel eingeschaltet, auch ein neu angelegter", async () => {
    const { rows } = await admin.query(
      `SELECT mandant_id, aktiv, ausloeser, abstand_wert, nachfassen_tage, nachfassen_an
       FROM aufgabe_regel WHERE vorlage = 'kostenuebernahme-erinnerung' AND mandant_id = ANY($1::uuid[])`,
      [[mandantAId, mandantBId]]
    );
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r).toMatchObject({ aktiv: true, ausloeser: "kostenuebernahme_ende", abstand_wert: 90, nachfassen_tage: 7, nachfassen_an: "einrichtungsleitung" });
    }
  });

  it("legt je Zeitraum eine Aufgabe an der Akte an, zugewiesen an die Bezugsbetreuung, ohne Namen im gespeicherten Text", async () => {
    const ergebnis = await dienst.anwenden();
    // k90, k30 und kOhneZimmer (die Akte ist aktiv, auch ohne Zimmer)
    expect(ergebnis.find((e) => e.mandantId === mandantAId)?.aufgaben).toBe(3);
    expect(ergebnis.find((e) => e.mandantId === mandantBId)?.aufgaben).toBe(1);

    const zeilen = await aufgabenFuer(k90);
    expect(zeilen).toHaveLength(1);
    expect(zeilen[0].zustaendig).toEqual([betreuerId]);
    expect(zeilen[0].klient_id).toBe(k90);
    expect(zeilen[0].prioritaet).toBe("normal");
    expect(`${zeilen[0].titel} ${zeilen[0].beschreibung}`).not.toMatch(/K90/);
    expect(zeilen[0].titel).toContain("{klient}");

    // Die Betreuerin sieht die Aufgabe über die normale API, mit Namen und Datum.
    const liste = await request(app.getHttpServer()).get("/aufgaben").set("Authorization", `Bearer ${tokenBetreuerA}`);
    const eintrag = liste.body.find((a: { id: string }) => a.id === zeilen[0].aufgabe_id);
    expect(eintrag.titel).toMatch(/^Kostenübernahme von K90 Erinnerung endet am \d{2}\.\d{2}\.\d{4}$/);
    expect(eintrag.regelArt).toBe("frist");
  });

  it("legt bei spät erfasstem Zeitraum genau eine Aufgabe an, ohne Bezugsbetreuung für das Team", async () => {
    const zeilen = await aufgabenFuer(k30);
    expect(zeilen).toHaveLength(1);
    // Keine Bezugsbetreuung, keine Leitung im Organigramm: niemand fest, das Team übernimmt.
    expect(zeilen[0].zustaendig).toEqual([]);
  });

  it("legt nichts an bei Folge-Zeitraum, zu fern, anonymisiert oder archiviert", async () => {
    for (const k of [kFolge, kFern, kAnonym, kArchiv]) {
      expect(await aufgabenFuer(k)).toHaveLength(0);
    }
  });

  it("ist idempotent: ein zweiter Lauf legt nichts nach, auch nicht nach Erledigen der Aufgabe", async () => {
    const vorher = (await admin.query("SELECT count(*)::int AS n FROM aufgabe WHERE mandant_id = $1", [mandantAId])).rows[0].n;
    await admin.query("UPDATE aufgabe SET erledigt_am = now(), erledigt_von = $2 WHERE klient_id = $1", [k30, betreuerId]);
    const ergebnis = await dienst.anwenden();
    expect(ergebnis.find((e) => e.mandantId === mandantAId)?.aufgaben).toBe(0);
    const nachher = (await admin.query("SELECT count(*)::int AS n FROM aufgabe WHERE mandant_id = $1", [mandantAId])).rows[0].n;
    expect(nachher).toBe(vorher);
  });

  it("verschiebt die Frist mit dem Ende und lässt die Aufgabe entfallen, sobald ein Folge-Zeitraum anschließt", async () => {
    await admin.query("UPDATE kostenuebernahme SET bis = CURRENT_DATE + 40 WHERE id = $1", [kuK90]);
    await dienst.anwenden();
    let [zeile] = await aufgabenFuer(k90);
    const { rows: soll } = await admin.query("SELECT (CURRENT_DATE + 40 - 30)::text AS d");
    expect(zeile.faellig_am).toBe(soll[0].d);
    expect(zeile.erledigt_am).toBeNull();

    await admin.query("INSERT INTO kostenuebernahme (mandant_id, klient_id, amt, von, bis) VALUES ($1, $2, 'Folge', CURRENT_DATE + 40, NULL)", [mandantAId, k90]);
    await dienst.anwenden();
    [zeile] = await aufgabenFuer(k90);
    expect(zeile.entfallen_am).not.toBeNull();
  });

  it("hält Mandanten getrennt und sperrt Schreiben in die Fälle für die App-Rolle", async () => {
    const liste = await request(app.getHttpServer()).get("/aufgaben").set("Authorization", `Bearer ${tokenBetreuerA}`);
    const bAufgaben = (await admin.query("SELECT id FROM aufgabe WHERE mandant_id = $1", [mandantBId])).rows;
    expect(bAufgaben).toHaveLength(1);
    expect(JSON.stringify(liste.body)).not.toContain(bAufgaben[0].id);

    const appClient = new Client({ connectionString: process.env.APP_DATABASE_URL });
    await appClient.connect();
    try {
      await expect(
        appClient.query(
          "INSERT INTO aufgabe_regel_fall (mandant_id, regel_id, fall_schluessel, stichtag) SELECT mandant_id, id, 'x', CURRENT_DATE FROM aufgabe_regel LIMIT 1"
        )
      ).rejects.toThrow(/permission denied/);
    } finally {
      await appClient.end();
    }
  });
});
