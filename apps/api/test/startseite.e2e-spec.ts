/**
 * Startseite "Heute" je Konto (Migration 0099, Konzept Dashboard Stufe 1).
 *
 * Sicherheitsrelevant sind drei Dinge:
 *  1. Ein Widget, fuer das das Recht fehlt, laesst sich weder speichern noch
 *     liefert es Daten.
 *  2. Eine Standort-Einstellung kann nur einengen: weder "Alle meine" noch
 *     eine feste Auswahl zeigt mehr als die Standort-Sicht des Kontos --
 *     auch nicht mit der Kennung eines fremden Traegers.
 *  3. Die Zeile einer Person ist fuer andere unsichtbar (RLS auf benutzer_id).
 */
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as bcrypt from "bcryptjs";
import { Client } from "pg";
import request from "supertest";
import { STANDARD_STARTSEITE, type StartseiteWidget } from "@zimmerakte/shared";
import { AppModule } from "../src/app.module";
import { kontoMitAlterRolle, raeumeKontoMitRolleAuf } from "./support/konto-mit-rolle";

describe("Startseite: Widgets je Konto, Rechte und Standort-Sicht", () => {
  let app: INestApplication;
  let admin: Client;
  let mandantId: string;
  let fremdMandantId: string;
  let fremderStandortId: string;
  let standort1: string;
  let standort2: string;
  let leitungId: string;
  let s1LeitungId: string;
  let tokenLeitung: string;
  let tokenS1: string;
  let tokenBetreuer: string;

  const passwort = "correct horse battery staple";

  const widget = (teil: Partial<StartseiteWidget> & Pick<StartseiteWidget, "id" | "typ">): StartseiteWidget => ({
    x: 0,
    y: 0,
    w: 4,
    h: 4,
    groesse: "M",
    handy: 0,
    einstellungen: {},
    ...teil,
  });

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    const suffix = randomUUID().slice(0, 8);
    const slug = `test-startseite-${suffix}`;
    const hash = await bcrypt.hash(passwort, 4);
    mandantId = (await admin.query("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [`Startseite ${suffix}`, slug])).rows[0].id;
    fremdMandantId = (await admin.query("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [`Fremd ${suffix}`, `fremd-${suffix}`])).rows[0].id;
    fremderStandortId = (
      await admin.query("INSERT INTO standort (mandant_id, name, adresse) VALUES ($1, 'Fremdes Haus', 'x') RETURNING id", [fremdMandantId])
    ).rows[0].id;

    leitungId = await kontoMitAlterRolle(admin, { mandantId, rolle: "bereichsleitung", email: `bl-${suffix}@beispiel.test`, name: "BL", passwortHash: hash });
    s1LeitungId = await kontoMitAlterRolle(admin, { mandantId, rolle: "einrichtungsleitung", email: `el-${suffix}@beispiel.test`, name: "EL", passwortHash: hash });
    await kontoMitAlterRolle(admin, { mandantId, rolle: "betreuer", email: `ma-${suffix}@beispiel.test`, name: "MA", passwortHash: hash });
    // Der Mitarbeiter-Kontotyp darf hier KEINE Kostenuebernahmen sehen.
    await admin.query(
      `DELETE FROM account_typ_recht WHERE mandant_id = $1 AND modul = 'kostenuebernahmen' AND aktion = 'ansehen'
         AND account_typ_id = (SELECT id FROM account_typ WHERE mandant_id = $1 AND name = 'Mitarbeiter (Testkonto)')`,
      [mandantId],
    );

    standort1 = (await admin.query("INSERT INTO standort (mandant_id, name, adresse) VALUES ($1, 'Haus 1', 'a') RETURNING id", [mandantId])).rows[0].id;
    standort2 = (await admin.query("INSERT INTO standort (mandant_id, name, adresse) VALUES ($1, 'Haus 2', 'b') RETURNING id", [mandantId])).rows[0].id;
    await admin.query("INSERT INTO benutzer_standort (mandant_id, benutzer_id, standort_id) VALUES ($1, $2, $3)", [mandantId, s1LeitungId, standort1]);

    // Je Haus ein Zimmer mit einer Person; Haus 1 hat zusaetzlich ein freies Zimmer.
    const z1 = (await admin.query("INSERT INTO zimmer (mandant_id, standort_id, nummer) VALUES ($1, $2, '101') RETURNING id", [mandantId, standort1])).rows[0].id;
    await admin.query("INSERT INTO zimmer (mandant_id, standort_id, nummer) VALUES ($1, $2, '102')", [mandantId, standort1]);
    const z2 = (await admin.query("INSERT INTO zimmer (mandant_id, standort_id, nummer) VALUES ($1, $2, '201') RETURNING id", [mandantId, standort2])).rows[0].id;
    const k1 = (
      await admin.query(
        "INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt) VALUES ($1, 'Eins', 'Haus1', '1990-01-01', $2, 'Amt') RETURNING id",
        [mandantId, `AZ-1-${suffix}`],
      )
    ).rows[0].id;
    const k2 = (
      await admin.query(
        "INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt) VALUES ($1, 'Zwei', 'Haus2', '1990-01-01', $2, 'Amt') RETURNING id",
        [mandantId, `AZ-2-${suffix}`],
      )
    ).rows[0].id;
    await admin.query("INSERT INTO belegung (mandant_id, zimmer_id, klient_id, einzug) VALUES ($1, $2, $3, '2024-01-01')", [mandantId, z1, k1]);
    await admin.query("INSERT INTO belegung (mandant_id, zimmer_id, klient_id, einzug) VALUES ($1, $2, $3, '2024-01-01')", [mandantId, z2, k2]);
    // Bericht von Eins vor 4 Tagen: faellt bei Schwelle 3 auf, bei 7 nicht. Zwei hat nie einen.
    await admin.query("INSERT INTO tagesbericht (mandant_id, klient_id, datum, text) VALUES ($1, $2, CURRENT_DATE - 4, 'x')", [mandantId, k1]);
    await admin.query(
      "INSERT INTO kostenuebernahme (mandant_id, klient_id, amt, von, bis) VALUES ($1, $2, 'Amt', '2025-01-01', CURRENT_DATE + 20)",
      [mandantId, k1],
    );

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    const login = async (email: string) =>
      (await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: slug, email, passwort })).body.accessToken as string;
    tokenLeitung = await login(`bl-${suffix}@beispiel.test`);
    tokenS1 = await login(`el-${suffix}@beispiel.test`);
    tokenBetreuer = await login(`ma-${suffix}@beispiel.test`);
  });

  afterAll(async () => {
    for (const t of ["startseite", "kostenuebernahme", "tagesbericht", "belegung", "zimmer", "benutzer_standort", "standort", "klient"]) {
      await admin.query(`DELETE FROM ${t} WHERE mandant_id = $1`, [mandantId]);
    }
    await raeumeKontoMitRolleAuf(admin, mandantId);
    await admin.query("DELETE FROM benutzer WHERE mandant_id = $1", [mandantId]);
    await admin.query("DELETE FROM kassenbuchung_typ WHERE mandant_id = ANY($1)", [[mandantId, fremdMandantId]]);
    await admin.query("DELETE FROM mandant WHERE id = $1", [mandantId]);
    await admin.query("DELETE FROM standort WHERE id = $1", [fremderStandortId]);
    await raeumeKontoMitRolleAuf(admin, fremdMandantId);
    await admin.query("DELETE FROM mandant WHERE id = $1", [fremdMandantId]);
    await admin.end();
    await app?.close();
  });

  const http = () => request(app.getHttpServer());
  const lesen = (token: string) => http().get("/startseite").set("Authorization", `Bearer ${token}`);
  const speichern = (token: string, widgets: unknown[]) => http().put("/startseite").set("Authorization", `Bearer ${token}`).send({ widgets });
  const daten = (token: string, standortId?: string) =>
    http().get(`/startseite/daten${standortId ? `?standortId=${standortId}` : ""}`).set("Authorization", `Bearer ${token}`);

  describe("Speichern und Lesen", () => {
    it("liefert ohne gespeicherte Seite die Vorgabe", async () => {
      const res = await lesen(tokenLeitung);
      expect(res.status).toBe(200);
      expect(res.body.angepasst).toBe(false);
      expect(res.body.widgets.map((w: StartseiteWidget) => w.id)).toEqual(STANDARD_STARTSEITE.map((w) => w.id));
    });

    it("speichert eine eigene Seite und liest sie wieder", async () => {
      const seite = [
        widget({ id: "a", typ: "ueberschrift", groesse: null, w: 12, h: 1.5, einstellungen: { titel: "Mein Tag" } }),
        widget({ id: "b", typ: "auslastung", groesse: "S", w: 2, y: 1.5 }),
      ];
      const res = await speichern(tokenLeitung, seite);
      expect(res.status).toBe(200);
      expect(res.body.angepasst).toBe(true);
      expect(res.body.widgets).toEqual(seite);
    });

    it("setzt auf die Vorgabe zurueck", async () => {
      const res = await http().delete("/startseite").set("Authorization", `Bearer ${tokenLeitung}`);
      expect(res.status).toBe(200);
      expect(res.body.angepasst).toBe(false);
    });

    it.each([
      ["unbekannter Typ", [widget({ id: "x", typ: "geheim" as never })]],
      ["Groesse, die es fuer den Typ nicht gibt", [widget({ id: "x", typ: "hzl", groesse: "L" })]],
      ["Einstellung, die der Typ nicht kennt", [widget({ id: "x", typ: "hzl", groesse: "S", einstellungen: { zeitraum: "woche" } })]],
      ["ragt ueber den Rand", [widget({ id: "x", typ: "auslastung", x: 10, w: 4 })]],
      ["Drittel-Zeilen", [widget({ id: "x", typ: "auslastung", y: 1.3 })]],
      ["fremdes Feld", [{ ...widget({ id: "x", typ: "auslastung" }), klientId: randomUUID() }]],
      ["Darstellung, die es nicht gibt", [widget({ id: "x", typ: "auslastung", einstellungen: { darstellung: "torte" as never } })]],
      ["Darstellung an einem anderen Widget", [widget({ id: "x", typ: "freieZimmer", einstellungen: { darstellung: "ring" } })]],
      ["zu viele Widgets", Array.from({ length: 25 }, (_, i) => widget({ id: `w${i}`, typ: "auslastung" }))],
    ])("lehnt ab: %s", async (_name, widgets) => {
      const res = await speichern(tokenLeitung, widgets);
      expect(res.status).toBe(400);
    });

    it("speichert jede Darstellung der Auslastung (Gegenprobe zu den Ablehnungen oben)", async () => {
      for (const darstellung of ["ring", "halbkreis", "balken", "plaetze", "ampel"] as const) {
        const seite = [widget({ id: "a", typ: "auslastung", einstellungen: { darstellung } })];
        const res = await speichern(tokenLeitung, seite);
        expect(res.status).toBe(200);
        expect(res.body.widgets[0].einstellungen.darstellung).toBe(darstellung);
      }
      await http().delete("/startseite").set("Authorization", `Bearer ${tokenLeitung}`);
    });

    it("lehnt doppelte Kennungen ab", async () => {
      const res = await speichern(tokenLeitung, [widget({ id: "x", typ: "auslastung" }), widget({ id: "x", typ: "auslastung", y: 4 })]);
      expect(res.status).toBe(400);
    });
  });

  describe("Rechte", () => {
    it("zeigt Kostenuebernahmen nur mit dem Recht in der Galerie", async () => {
      const mit = await lesen(tokenS1);
      const ohne = await lesen(tokenBetreuer);
      expect(mit.body.verfuegbar).toContain("kostenuebernahmen");
      expect(ohne.body.verfuegbar).not.toContain("kostenuebernahmen");
      // Aufgaben im Haus braucht "koordinieren": Einrichtungsleitung ja, Mitarbeiter nein.
      expect(mit.body.verfuegbar).toContain("aufgabenImHaus");
      expect(ohne.body.verfuegbar).not.toContain("aufgabenImHaus");
    });

    it("verweigert das Speichern eines Widgets ohne Recht (Gegenprobe: mit Recht geht es)", async () => {
      const ku = [widget({ id: "ku", typ: "kostenuebernahmen" })];
      expect((await speichern(tokenBetreuer, ku)).status).toBe(403);
      expect((await speichern(tokenS1, ku)).status).toBe(200);
    });

    it("liefert ohne Recht keine Daten, auch nicht ueber 'Zu erledigen'", async () => {
      // Direkt in die Datenbank geschrieben, als haette die Person das Widget
      // gespeichert, bevor ihr das Recht entzogen wurde.
      const betreuerId = (await admin.query("SELECT id FROM benutzer WHERE mandant_id = $1 AND name = 'MA'", [mandantId])).rows[0].id;
      await admin.query("INSERT INTO startseite (benutzer_id, mandant_id, widgets) VALUES ($1, $2, $3)", [
        betreuerId,
        mandantId,
        JSON.stringify([widget({ id: "ku", typ: "kostenuebernahmen" }), widget({ id: "ze", typ: "zuErledigen", y: 4, w: 6, h: 12 })]),
      ]);
      const res = await daten(tokenBetreuer);
      expect(res.status).toBe(200);
      expect(res.body.widgets.ku).toBeUndefined();
      expect(res.body.widgets.ze.kostenuebernahmenBaldEndend).toBeUndefined();
      // ... aber was erlaubt ist, kommt an.
      expect(res.body.widgets.ze.klientenOhneTagesbericht).toBeDefined();
      const seite = await lesen(tokenBetreuer);
      expect(seite.body.widgets.map((w: StartseiteWidget) => w.id)).toEqual(["ze"]);
    });

    it("behaelt ein verborgenes Widget beim Speichern, damit es mit dem Recht zurueckkommt", async () => {
      const res = await speichern(tokenBetreuer, [widget({ id: "neu", typ: "auslastung", groesse: "S", w: 2 })]);
      expect(res.status).toBe(200);
      const { rows } = await admin.query(
        "SELECT widgets FROM startseite WHERE benutzer_id = (SELECT id FROM benutzer WHERE mandant_id = $1 AND name = 'MA')",
        [mandantId],
      );
      expect(rows[0].widgets.map((w: StartseiteWidget) => w.id).sort()).toEqual(["ku", "neu"]);
    });

    it("Gegenprobe: mit Recht liefert dasselbe Widget Daten", async () => {
      await speichern(tokenS1, [widget({ id: "ku", typ: "kostenuebernahmen" })]);
      const res = await daten(tokenS1);
      expect(res.body.widgets.ku.kostenuebersicht).toHaveLength(1);
    });
  });

  describe("Standort-Einstellung kann nur einengen", () => {
    const auslastung = (id: string, einstellungen: StartseiteWidget["einstellungen"]) =>
      widget({ id, typ: "auslastung", groesse: "S", w: 2, einstellungen });

    it("'Alle meine' heisst fuer die Bereichsleitung beide Haeuser", async () => {
      await speichern(tokenLeitung, [auslastung("alle", { standort: { modus: "alle" } })]);
      const res = await daten(tokenLeitung, standort1);
      expect(res.body.widgets.alle.zimmer).toEqual({ frei: 1, gesamt: 3, standorte: 2 });
    });

    it("'Alle meine' heisst fuer die Leitung von Haus 1 nur Haus 1", async () => {
      await speichern(tokenS1, [auslastung("alle", { standort: { modus: "alle" } })]);
      const res = await daten(tokenS1);
      expect(res.body.widgets.alle.zimmer).toEqual({ frei: 1, gesamt: 2, standorte: 1 });
    });

    it("eine feste Auswahl ausserhalb der Sicht liefert nichts (auch nicht ueber einen fremden Traeger)", async () => {
      await speichern(tokenS1, [
        auslastung("haus2", { standort: { modus: "auswahl", ids: [standort2] } }),
        auslastung("fremd", { standort: { modus: "auswahl", ids: [fremderStandortId] } }),
        auslastung("haus1", { standort: { modus: "auswahl", ids: [standort1, standort2] } }),
      ]);
      const res = await daten(tokenS1);
      expect(res.body.widgets.haus2.zimmer.gesamt).toBe(0);
      expect(res.body.widgets.fremd.zimmer.gesamt).toBe(0);
      expect(res.body.widgets.haus1.zimmer).toEqual({ frei: 1, gesamt: 2, standorte: 1 });
    });

    it("'Wie die Seite' folgt dem Seitenfilter; ein nicht erlaubter Seitenfilter ist ein Fehler", async () => {
      await speichern(tokenLeitung, [auslastung("seite", {})]);
      const haus2 = await daten(tokenLeitung, standort2);
      expect(haus2.body.widgets.seite.zimmer).toEqual({ frei: 0, gesamt: 1, standorte: 1 });
      expect((await daten(tokenS1, standort2)).status).toBe(403);
      expect((await daten(tokenLeitung, fremderStandortId)).status).toBe(403);
    });

    it("die Schwelle fuer fehlende Tagesberichte wirkt", async () => {
      await speichern(tokenLeitung, [
        widget({ id: "drei", typ: "ohneTagesbericht", einstellungen: { schwelleTage: 3, standort: { modus: "alle" } } }),
        widget({ id: "sieben", typ: "ohneTagesbericht", y: 7, einstellungen: { schwelleTage: 7, standort: { modus: "alle" } } }),
      ]);
      const res = await daten(tokenLeitung);
      const namen = (id: string) => res.body.widgets[id].klientenOhneTagesbericht.map((k: { klientName: string }) => k.klientName).sort();
      expect(namen("drei")).toEqual(["Eins Haus1", "Zwei Haus2"]);
      expect(namen("sieben")).toEqual(["Zwei Haus2"]);
    });
  });

  describe("Diagramme (Stufe 2)", () => {
    const diagramm = (id: string, d: Record<string, unknown>, einstellungen: Record<string, unknown> = {}) =>
      widget({
        id,
        typ: "diagramm",
        groesse: "M",
        w: 4,
        h: 7,
        einstellungen: {
          diagramm: d,
          ...einstellungen,
        } as unknown as StartseiteWidget["einstellungen"],
      });

    it("Auslastung als Verlauf: zwoelf Monate, der letzte Wert ist der Stand von heute", async () => {
      const res = await speichern(tokenLeitung, [
        diagramm(
          "verlauf",
          {
            kennzahl: "auslastung",
            art: "linie",
            zeitraum: "12m",
            aufteilung: "keine",
          },
          { standort: { modus: "alle" } },
        ),
        diagramm("stand", { kennzahl: "auslastung", art: "ring", aufteilung: "keine" }, { standort: { modus: "alle" } }),
      ]);
      expect(res.status).toBe(200);
      const d = (await daten(tokenLeitung)).body.widgets;
      expect(d.verlauf.diagramm.form).toBe("verlauf");
      expect(d.verlauf.diagramm.kategorien).toHaveLength(12);
      expect(d.verlauf.diagramm.reihen).toHaveLength(1);
      // Zwei von drei Plaetzen belegt.
      expect(d.verlauf.diagramm.reihen[0].werte.at(-1)).toBe(66.7);
      expect(d.stand.diagramm.reihen.map((r: { werte: number[] }) => r.werte[0])).toEqual([2, 1]);
      expect(d.stand.diagramm.gesamt).toEqual([3]);
    });

    it("30 Tage haben 30 Schritte, der letzte endet heute", async () => {
      await speichern(tokenLeitung, [
        diagramm("t", {
          kennzahl: "tagesberichte",
          art: "saeulen",
          zeitraum: "30t",
          aufteilung: "keine",
        }),
      ]);
      const d = (await daten(tokenLeitung)).body.widgets.t.diagramm;
      expect(d.kategorien).toHaveLength(30);
      expect(d.schritt).toBe("tag");
      // Der Bericht von vor vier Tagen steht genau im viertletzten Schritt.
      expect(d.reihen[0].werte.reduce((a: number, b: number) => a + b, 0)).toBe(1);
      expect(d.reihen[0].werte.at(-5)).toBe(1);
    });

    it.each([
      ["ohne Kennzahl", { titel: "x" }],
      ["Art, die nicht zur Kennzahl passt (Ein- und Auszuege als Ring)", { diagramm: { kennzahl: "einAuszuege", art: "ring" } }],
      [
        "Aufteilung, die es nicht gibt (Kasse je Person)",
        {
          diagramm: {
            kennzahl: "kassenstand",
            art: "linie",
            aufteilung: "person",
          },
        },
      ],
      [
        "Zeitraum bei einem Stand",
        {
          diagramm: {
            kennzahl: "aufgabenOffen",
            art: "balken",
            zeitraum: "12m",
          },
        },
      ],
      [
        "Vorjahr mit Aufteilung",
        {
          diagramm: {
            kennzahl: "auslastung",
            art: "linie",
            aufteilung: "haus",
            vorjahr: true,
          },
        },
      ],
      ["unbekannte Kennzahl", { diagramm: { kennzahl: "klientenNamen", art: "tabelle" } }],
      ["Zahl je Haus (eine Auslastung je Haus ist keine Summe)", { diagramm: { kennzahl: "auslastung", art: "zahl", aufteilung: "haus" } }],
      ["fremdes Feld im Diagramm", { diagramm: { kennzahl: "auslastung", art: "linie", sql: "SELECT 1" } }],
    ])("lehnt ab: %s", async (_name, einstellungen) => {
      const res = await speichern(tokenLeitung, [
        widget({
          id: "d",
          typ: "diagramm",
          einstellungen: einstellungen as StartseiteWidget["einstellungen"],
        }),
      ]);
      expect(res.status).toBe(400);
    });

    it("eine Kennzahl ohne Recht fehlt in der Auswahl und laesst sich nicht speichern (Gegenprobe: mit Recht geht es)", async () => {
      const ku = [
        diagramm("ku", {
          kennzahl: "kostenuebernahmenAmt",
          art: "ring",
          aufteilung: "amt",
        }),
      ];
      const ohne = await lesen(tokenBetreuer);
      expect(ohne.body.kennzahlen).not.toContain("kostenuebernahmenAmt");
      expect(ohne.body.kennzahlen).toContain("auslastung");
      expect((await speichern(tokenBetreuer, ku)).status).toBe(403);
      expect((await lesen(tokenS1)).body.kennzahlen).toContain("kostenuebernahmenAmt");
      expect((await speichern(tokenS1, ku)).status).toBe(200);
      const d = (await daten(tokenS1)).body.widgets.ku.diagramm;
      expect(d.kategorien).toEqual(["Amt"]);
      expect(d.reihen[0].werte).toEqual([1]);
    });

    it("ein gespeichertes Diagramm, dessen Recht spaeter fehlt, liefert keine Daten", async () => {
      const betreuerId = (await admin.query("SELECT id FROM benutzer WHERE mandant_id = $1 AND name = 'MA'", [mandantId])).rows[0].id;
      // Unabhaengig von den Tests davor: die Zeile anlegen oder ersetzen.
      await admin.query(
        `INSERT INTO startseite (benutzer_id, mandant_id, widgets) VALUES ($1, $3, $2)
         ON CONFLICT (benutzer_id) DO UPDATE SET widgets = EXCLUDED.widgets`,
        [
          betreuerId,
          JSON.stringify([
            diagramm("ku", {
              kennzahl: "kostenuebernahmenRest",
              art: "balken",
              aufteilung: "keine",
            }),
          ]),
          mandantId,
        ],
      );
      const res = await daten(tokenBetreuer);
      expect(res.status).toBe(200);
      expect(res.body.widgets.ku).toBeUndefined();
      expect((await lesen(tokenBetreuer)).body.widgets).toEqual([]);
    });

    it("'je Person' braucht 'Aufgaben koordinieren' (Gegenprobe: die Einrichtungsleitung darf es)", async () => {
      const person = [
        diagramm("p", {
          kennzahl: "aufgabenOffen",
          art: "balken",
          aufteilung: "person",
        }),
      ];
      expect((await lesen(tokenBetreuer)).body.jePerson).toBe(false);
      expect((await speichern(tokenBetreuer, person)).status).toBe(403);
      expect((await lesen(tokenS1)).body.jePerson).toBe(true);
      expect((await speichern(tokenS1, person)).status).toBe(200);
    });

    it("je Haus zeigt nur Haeuser der Standort-Sicht, auch bei 'Alle meine'", async () => {
      const jeHaus = (id: string) => diagramm(id, { kennzahl: "auslastung", art: "anteile", aufteilung: "haus" }, { standort: { modus: "alle" } });
      await speichern(tokenS1, [jeHaus("h")]);
      await speichern(tokenLeitung, [jeHaus("h")]);
      expect((await daten(tokenS1)).body.widgets.h.diagramm.kategorien).toEqual(["Haus 1"]);
      expect((await daten(tokenLeitung)).body.widgets.h.diagramm.kategorien).toEqual(["Haus 1", "Haus 2"]);
    });

    it("die kleine Kachel rechnet ohne Aufteilung, auch wenn je Haus eingestellt ist", async () => {
      await speichern(tokenLeitung, [
        widget({
          id: "s",
          typ: "diagramm",
          groesse: "S",
          w: 3,
          h: 4,
          einstellungen: { diagramm: { kennzahl: "auslastung", art: "linie", zeitraum: "12m", aufteilung: "haus" }, standort: { modus: "alle" } },
        }),
      ]);
      const d = (await daten(tokenLeitung)).body.widgets.s.diagramm;
      expect(d.reihen).toHaveLength(1);
      expect(d.reihen[0].werte.at(-1)).toBe(66.7);
    });

    it("ein Verlauf je Haus gibt dem Haus ausserhalb der Sicht keine Reihe", async () => {
      await speichern(tokenS1, [
        diagramm(
          "v",
          {
            kennzahl: "auslastung",
            art: "linie",
            zeitraum: "3m",
            aufteilung: "haus",
          },
          { standort: { modus: "auswahl", ids: [standort1, standort2] } },
        ),
      ]);
      const d = (await daten(tokenS1)).body.widgets.v.diagramm;
      expect(d.kategorien).toHaveLength(13);
      expect(d.reihen.map((r: { name: string }) => r.name)).toEqual(["Haus 1"]);
      expect(d.reihen[0].werte.at(-1)).toBe(50);
    });
  });

  describe("Zeilenschutz", () => {
    it("eine andere Person liest die Zeile nicht, auch nicht im selben Traeger", async () => {
      const app = new Client({ connectionString: process.env.APP_DATABASE_URL });
      await app.connect();
      try {
        await app.query("BEGIN");
        await app.query("SELECT set_config('app.mandant_id', $1, true)", [mandantId]);
        await app.query("SELECT set_config('app.benutzer_id', $1, true)", [s1LeitungId]);
        const eigene = await app.query("SELECT benutzer_id FROM startseite");
        // Gegenprobe: dieselbe Abfrage als Bereichsleitung sieht nur deren Zeile.
        await app.query("SELECT set_config('app.benutzer_id', $1, true)", [leitungId]);
        const andere = await app.query("SELECT benutzer_id FROM startseite");
        await app.query("ROLLBACK");
        expect(eigene.rows.map((r) => r.benutzer_id)).toEqual([s1LeitungId]);
        expect(andere.rows.map((r) => r.benutzer_id)).toEqual([leitungId]);
      } finally {
        await app.end();
      }
    });
  });
});
