/**
 * Arbeitszeiterfassung (Migration 0088): Rechnung nach ArbZG, Stempeln,
 * Nachtrag und Korrektur mit Rechten und Fristen, Unveraenderlichkeit und
 * Pruefkette in der Datenbank, Monatsabschluss, Lohnexport, Mandantentrennung.
 *
 * Die Unveraenderlichkeits-Tests verbinden sich als zimmerakte_app: nur diese
 * Rolle zeigt, ob REVOKE und Trigger wirklich greifen. Die Pruefkette hat eine
 * Gegenprobe: erst gruen, dann eine Zeile per Superuser veraendern, dann muss
 * sie die Stelle melden.
 */
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as bcrypt from "bcryptjs";
import { Client } from "pg";
import request from "supertest";
import { ARBEITSZEIT_REGELWERK_STANDARD, type ArbeitszeitRegelwerkWerte } from "@zimmerakte/shared";
import { AppModule } from "../src/app.module";
import { berechneDienst, ruhezeitHinweis, teileNachBereitschaft } from "../src/arbeitszeit/berechnung";
import { berlinDatum, berlinZuUtc, feiertagName, tagePlus } from "../src/arbeitszeit/zeit";
import { kontoMitAlterRolle, raeumeKontoMitRolleAuf } from "./support/konto-mit-rolle";

const at = (datum: string, uhr: string) => new Date(berlinZuUtc(datum, uhr)).toISOString();
const ms = (datum: string, uhr: string) => berlinZuUtc(datum, uhr);
const regel = (w: Partial<ArbeitszeitRegelwerkWerte> = {}): ArbeitszeitRegelwerkWerte => ({ ...ARBEITSZEIT_REGELWERK_STANDARD, ...w });

describe("Arbeitszeit: Rechnung", () => {
  it("rechnet die Nacht der Zeitumstellung mit 11 statt 10 Stunden", () => {
    // 24.10.2026 21:00 bis 25.10.2026 07:00 Ortszeit: Uhren gehen um 3 Uhr auf 2 Uhr zurueck.
    const e = berechneDienst([{ zeitart: "arbeit", beginn: ms("2026-10-24", "21:00"), ende: ms("2026-10-25", "07:00") }], {
      regel: regel(), dienstart: null, jugendlich: false, jetzt: Date.now(),
    });
    expect(e.minuten.arbzg).toBe(11 * 60);
    expect(e.minuten.nacht).toBe(8 * 60); // 23-6 Uhr Ortszeit, mit der doppelten Stunde
    expect(e.hinweise.map((h) => h.regel)).toEqual(expect.arrayContaining(["hoechstarbeitszeit", "pause"]));
  });

  it("teilt einen Nachtdienst nach dem Bereitschaftsfenster und zaehlt die Pause in der Bereitschaft", () => {
    const teile = teileNachBereitschaft(ms("2026-11-20", "21:00"), ms("2026-11-21", "07:00"), "23:00", "06:00");
    expect(teile.map((t) => t.zeitart)).toEqual(["arbeit", "bereitschaft", "arbeit"]);
    const e = berechneDienst(
      [
        ...teile,
        { zeitart: "bereitschaft_einsatz", beginn: ms("2026-11-21", "00:40"), ende: ms("2026-11-21", "01:00") },
        { zeitart: "pause", beginn: ms("2026-11-21", "01:30"), ende: ms("2026-11-21", "02:15") },
      ],
      { regel: regel({ bereitschaftBewertungProzent: 50, ueber10StundenMitBereitschaft: true, tarifGrundlage: "TV § 9" }), dienstart: null, jugendlich: false, jetzt: Date.now() }
    );
    // 10 Std. Dienst, davon 45 Min. Pause; Bereitschaft 7 Std. minus 20 Min. Einsatz minus 45 Min. Pause.
    // Bereitschaft ist ArbZG-Arbeitszeit: 9:15 Std., also 45 Min. Pause noetig (§ 4).
    expect(e.minuten.pause).toBe(45);
    expect(e.minuten.bereitschaft).toBe(7 * 60 - 65);
    expect(e.minuten.vollarbeit).toBe(3 * 60 + 20);
    expect(e.minuten.arbzg).toBe(9 * 60 + 15);
    expect(e.minuten.bereitschaftBewertet).toBe(Math.round((7 * 60 - 65) / 2));
    // 4:30 Std. am Stueck bis zur Pause um 1:30, danach 4:45 Std.: keine Pausenmeldung.
    expect(e.hinweise).toEqual([]);
  });

  it("meldet ueber 10 Stunden nur, wenn kein Tarif die Bereitschaft regelt", () => {
    const abschnitte = [
      { zeitart: "arbeit" as const, beginn: ms("2026-11-20", "21:00"), ende: ms("2026-11-20", "23:00") },
      { zeitart: "bereitschaft" as const, beginn: ms("2026-11-20", "23:00"), ende: ms("2026-11-21", "06:00") },
      { zeitart: "pause" as const, beginn: ms("2026-11-21", "01:00"), ende: ms("2026-11-21", "01:45") },
      { zeitart: "arbeit" as const, beginn: ms("2026-11-21", "06:00"), ende: ms("2026-11-21", "09:00") },
    ];
    const ohne = berechneDienst(abschnitte, { regel: regel(), dienstart: null, jugendlich: false, jetzt: Date.now() });
    expect(ohne.hinweise.map((h) => h.regel)).toContain("hoechstarbeitszeit");
    // Gegenprobe: Schalter an, aber ohne Fundstelle -- wirkt nicht.
    const ohneGrundlage = berechneDienst(abschnitte, { regel: regel({ ueber10StundenMitBereitschaft: true }), dienstart: null, jugendlich: false, jetzt: Date.now() });
    expect(ohneGrundlage.hinweise.map((h) => h.regel)).toContain("hoechstarbeitszeit");
    const mit = berechneDienst(abschnitte, { regel: regel({ ueber10StundenMitBereitschaft: true, tarifGrundlage: "TV § 9" }), dienstart: null, jugendlich: false, jetzt: Date.now() });
    expect(mit.hinweise.map((h) => h.regel)).not.toContain("hoechstarbeitszeit");
  });

  it("prueft Pausen: kurze Unterbrechungen zaehlen nicht, 6 Stunden am Stueck sind zu viel", () => {
    const e = berechneDienst(
      [
        { zeitart: "arbeit", beginn: ms("2026-11-18", "06:00"), ende: ms("2026-11-18", "14:00") },
        { zeitart: "pause", beginn: ms("2026-11-18", "13:00"), ende: ms("2026-11-18", "13:10") },
        { zeitart: "pause", beginn: ms("2026-11-18", "13:20"), ende: ms("2026-11-18", "13:30") },
      ],
      { regel: regel(), dienstart: null, jugendlich: false, jetzt: Date.now() }
    );
    expect(e.minuten.pause).toBe(20);
    expect(e.hinweise.map((h) => h.regel).sort()).toEqual(["pause", "pause_strecke"]);
  });

  it("Ruhezeit: 10 Std. sind mit § 5 Abs. 2 ein Hinweis, ohne ein Verstoss", () => {
    const a = ms("2026-11-18", "21:00");
    const b = ms("2026-11-19", "07:30");
    expect(ruhezeitHinweis(a, b, regel(), false)?.stufe).toBe("verstoss");
    expect(ruhezeitHinweis(a, b, regel({ ruhezeitVerkuerzung: true }), false)?.stufe).toBe("hinweis");
    expect(ruhezeitHinweis(a, ms("2026-11-19", "08:00"), regel(), false)).toBeNull();
    expect(ruhezeitHinweis(a, ms("2026-11-19", "08:00"), regel(), true)?.grundlage).toBe("§ 13 JArbSchG");
  });

  it("kennt Feiertage je Bundesland", () => {
    expect(feiertagName("2026-04-06", "NI")).toBe("Ostermontag");
    expect(feiertagName("2026-06-04", "BY")).toBe("Fronleichnam");
    expect(feiertagName("2026-06-04", "NI")).toBeNull();
    expect(feiertagName("2026-11-18", "SN")).toBe("Buß- und Bettag");
    expect(feiertagName("2026-10-31", "HH")).toBe("Reformationstag");
  });

  it("zaehlt Zuschlaege nur auf Vollarbeit, nicht auf Bereitschaft", () => {
    const e = berechneDienst(
      [
        { zeitart: "arbeit", beginn: ms("2026-11-21", "20:00"), ende: ms("2026-11-21", "23:00") },
        { zeitart: "bereitschaft", beginn: ms("2026-11-21", "23:00"), ende: ms("2026-11-22", "02:00") },
      ],
      {
        regel: regel({ zuschlaege: [{ art: "nacht", von: "21:00", bis: "06:00", prozent: 20, lohnart: "1300" }, { art: "sonntag", von: "00:00", bis: "00:00", prozent: 25, lohnart: "1310" }] }),
        dienstart: null, jugendlich: false, jetzt: Date.now(),
      }
    );
    expect(e.zuschlaege.get("nacht")).toBe(120);
    expect(e.zuschlaege.get("sonntag") ?? 0).toBe(0); // Sonntag ab 0 Uhr ist nur Bereitschaft
    expect(e.minuten.sonnFeiertag).toBe(120); // ArbZG zaehlt Bereitschaft am Sonntag mit
  });
});

describe("Arbeitszeit: API und Datenbank", () => {
  let app: INestApplication;
  let admin: Client;
  const passwort = "correct horse battery staple";
  const suffix = randomUUID().slice(0, 8);
  const heute = berlinDatum(Date.now());
  const gestern = tagePlus(heute, -1);
  const vorMonat = (() => {
    const [j, m] = heute.slice(0, 7).split("-").map(Number);
    return m === 1 ? `${j - 1}-12` : `${j}-${String(m - 1).padStart(2, "0")}`;
  })();
  const vmTag = (t: number) => `${vorMonat}-${String(t).padStart(2, "0")}`;

  interface Mandant { id: string; slug: string }
  let a: Mandant;
  let b: Mandant;
  let tokenLeitung: string;
  let tokenVoll: string;
  let tokenMa1: string;
  let tokenMa2: string;
  let tokenB: string;
  let ma1Id: string;
  let ma2Id: string;
  let leitungId: string;

  const email = (k: string) => `az-${k}-${suffix}@beispiel.test`;
  const srv = () => request(app.getHttpServer());
  const get = (t: string, p: string) => srv().get(p).set("Authorization", `Bearer ${t}`);
  const post = (t: string, p: string, body: object = {}) => srv().post(p).set("Authorization", `Bearer ${t}`).send(body);
  const put = (t: string, p: string, body: object) => srv().put(p).set("Authorization", `Bearer ${t}`).send(body);
  const tagdienst = (datum: string, von: string, bis: string, extra: object[] = []) => [{ zeitart: "arbeit", beginn: at(datum, von), ende: at(datum, bis) }, ...extra];

  async function alsApp<T>(mandantId: string, benutzerId: string, f: (c: Client) => Promise<T>): Promise<T> {
    const c = new Client({ connectionString: process.env.APP_DATABASE_URL });
    await c.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.mandant_id', $1, true)", [mandantId]);
      await c.query("SELECT set_config('app.benutzer_id', $1, true)", [benutzerId]);
      return await f(c);
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      await c.end();
    }
  }

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    const mandant = async (k: string) => {
      const slug = `test-az-${k}-${suffix}`;
      const id = (await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [`AZ ${k} ${suffix}`, slug])).rows[0].id;
      return { id, slug };
    };
    a = await mandant("a");
    b = await mandant("b");
    const hash = await bcrypt.hash(passwort, 4);
    leitungId = await kontoMitAlterRolle(admin, { mandantId: a.id, rolle: "einrichtungsleitung", email: email("leitung"), name: "Leitung", passwortHash: hash });
    await kontoMitAlterRolle(admin, { mandantId: a.id, rolle: "bereichsleitung", email: email("voll"), name: "Vollzugriff", passwortHash: hash });
    ma1Id = await kontoMitAlterRolle(admin, { mandantId: a.id, rolle: "betreuer", email: email("ma1"), name: "Mitarbeiterin Eins", passwortHash: hash });
    ma2Id = await kontoMitAlterRolle(admin, { mandantId: a.id, rolle: "betreuer", email: email("ma2"), name: "Mitarbeiter Zwei", passwortHash: hash });
    await kontoMitAlterRolle(admin, { mandantId: b.id, rolle: "einrichtungsleitung", email: email("b"), name: "Leitung B", passwortHash: hash });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    const login = async (m: Mandant, k: string) => (await srv().post("/auth/login").send({ mandantSlug: m.slug, email: email(k), passwort })).body.accessToken;
    tokenLeitung = await login(a, "leitung");
    tokenVoll = await login(a, "voll");
    tokenMa1 = await login(a, "ma1");
    tokenMa2 = await login(a, "ma2");
    tokenB = await login(b, "b");
  });

  afterAll(async () => {
    try {
      for (const m of [a, b]) {
        await raeumeKontoMitRolleAuf(admin, m.id);
        for (const t of ["arbeitszeit_lohnexport", "arbeitszeit_einstellung", "arbeitszeit_begruendung", "arbeitszeit_monat", "mitarbeiter_vertrag", "arbeitszeit_regelwerk"]) {
          await admin.query(`DELETE FROM ${t} WHERE mandant_id = $1`, [m.id]);
        }
        // Ersetzende Zeilen zeigen auf ihre Vorgaenger: von hinten loeschen.
        await admin.query("DELETE FROM arbeitszeit_eintrag WHERE mandant_id = $1 AND ersetzt_id IS NOT NULL", [m.id]);
        await admin.query("DELETE FROM arbeitszeit_eintrag WHERE mandant_id = $1", [m.id]);
        await admin.query("DELETE FROM dienstart WHERE mandant_id = $1", [m.id]);
        await admin.query("DELETE FROM benutzer WHERE mandant_id = $1", [m.id]);
        await admin.query("DELETE FROM kassenbuchung_typ WHERE mandant_id = $1", [m.id]);
        await admin.query("DELETE FROM org_unit WHERE mandant_id = $1", [m.id]);
        await admin.query("DELETE FROM mandant WHERE id = $1", [m.id]);
      }
    } finally {
      await admin.end();
      await app.close();
    }
  });

  it("vergibt die Rechte wie die Migration: Mitarbeitende erfassen, Leitung sieht das Team", async () => {
    const ma = await get(tokenMa1, "/arbeitszeit/rechte");
    expect(ma.body).toMatchObject({ erfassen: true, teamSehen: false, korrigieren: false, lohnexport: false });
    const l = await get(tokenLeitung, "/arbeitszeit/rechte");
    expect(l.body).toMatchObject({ erfassen: true, teamSehen: true, korrigieren: true, abzeichnen: true });
    expect((await get(tokenMa1, `/arbeitszeit/team?monat=${vorMonat}`)).status).toBe(403);
  });

  it("stempelt einen Dienst: Beginn, Pause, Ende -- mit Idempotenz und ohne doppelten Beginn", async () => {
    const schluessel = randomUUID();
    const r1 = await post(tokenMa2, "/arbeitszeit/stempeln", { aktion: "beginn" }).set("Idempotency-Key", schluessel);
    expect(r1.status).toBe(200);
    expect(r1.body.laufend).not.toBeNull();
    const r1b = await post(tokenMa2, "/arbeitszeit/stempeln", { aktion: "beginn" }).set("Idempotency-Key", schluessel);
    expect(r1b.status).toBe(200);
    expect(r1b.headers["idempotency-replayed"]).toBe("true");
    expect((await post(tokenMa2, "/arbeitszeit/stempeln", { aktion: "beginn" })).status).toBe(409);
    const r2 = await post(tokenMa2, "/arbeitszeit/stempeln", { aktion: "wechsel", zeitart: "pause" });
    expect(r2.body.laufend.aktuelleZeitart).toBe("pause");
    const r3 = await post(tokenMa2, "/arbeitszeit/stempeln", { aktion: "ende" });
    expect(r3.status).toBe(200);
    expect(r3.body.laufend).toBeNull();
    const { rows } = await admin.query("SELECT count(*)::int AS n FROM arbeitszeit_eintrag WHERE benutzer_id = $1", [ma2Id]);
    // Beginn, ersetzt durch beendete Arbeit; Pause, ersetzt durch beendete Pause.
    expect(rows[0].n).toBe(4);
    expect((await post(tokenMa2, "/arbeitszeit/stempeln", { aktion: "ende" })).status).toBe(409);
  });

  it("weist Offline-Zeiten in der Zukunft und ueber 72 Stunden zurueck", async () => {
    expect((await post(tokenMa2, "/arbeitszeit/stempeln", { aktion: "beginn", geraetezeit: new Date(Date.now() + 3_600_000).toISOString() })).status).toBe(400);
    expect((await post(tokenMa2, "/arbeitszeit/stempeln", { aktion: "beginn", geraetezeit: new Date(Date.now() - 80 * 3_600_000).toISOString() })).status).toBe(400);
  });

  it("Nachtrag: selbst innerhalb der Frist, danach nur ueber die Leitung", async () => {
    const r = await post(tokenMa1, "/arbeitszeit/dienste", { abschnitte: tagdienst(gestern, "07:00", "08:00"), grund: "Vergessen zu stempeln" });
    expect(r.status).toBe(201);
    expect(r.body.kennzeichen.nachtrag).toBe(true);
    const alt = tagePlus(heute, -5);
    const zuSpaet = await post(tokenMa1, "/arbeitszeit/dienste", { abschnitte: tagdienst(alt, "07:00", "08:00"), grund: "Vergessen" });
    expect(zuSpaet.status).toBe(403);
    // Fuer andere ohne Recht: verboten. Mit Recht (Leitung): als Korrektur.
    expect((await post(tokenMa2, "/arbeitszeit/dienste", { benutzerId: ma1Id, abschnitte: tagdienst(alt, "07:00", "08:00"), grund: "x" })).status).toBe(403);
    const l = await post(tokenLeitung, "/arbeitszeit/dienste", { benutzerId: ma1Id, abschnitte: tagdienst(alt, "07:00", "08:00"), grund: "Laut Übergabebuch" });
    expect(l.status).toBe(201);
    expect(l.body.kennzeichen).toMatchObject({ korrigiert: true, vonAnderen: true });
    // Ueberschneidung wird abgelehnt.
    expect((await post(tokenLeitung, "/arbeitszeit/dienste", { benutzerId: ma1Id, abschnitte: tagdienst(alt, "07:30", "09:00"), grund: "doppelt" })).status).toBe(400);
    // Ohne Grund kein Nachtrag.
    expect((await post(tokenMa1, "/arbeitszeit/dienste", { abschnitte: tagdienst(gestern, "10:00", "11:00"), grund: " " })).status).toBe(400);
  });

  it("die Datenbank laesst keine Aenderung zu und setzt die Erfassungszeit selbst", async () => {
    const { rows } = await admin.query("SELECT id, dienst_id FROM arbeitszeit_eintrag WHERE benutzer_id = $1 LIMIT 1", [ma1Id]);
    const id = rows[0].id;
    await alsApp(a.id, ma1Id, async (c) => {
      await expect(c.query("UPDATE arbeitszeit_eintrag SET grund = 'still' WHERE id = $1", [id])).rejects.toThrow(/permission denied/);
    });
    await alsApp(a.id, ma1Id, async (c) => {
      await expect(c.query("DELETE FROM arbeitszeit_eintrag WHERE id = $1", [id])).rejects.toThrow(/permission denied/);
    });
    await alsApp(a.id, ma1Id, async (c) => {
      const { rows: r } = await c.query(
        `INSERT INTO arbeitszeit_eintrag (mandant_id, benutzer_id, dienst_id, zeitart, beginn, ende, quelle, grund, erfasst_von, erfasst_am)
         VALUES ($1, $2, $3, 'arbeit', now() - interval '3 hours', now() - interval '2 hours', 'nachtrag', 'Test', $2, '2020-01-01') RETURNING erfasst_am`,
        [a.id, ma1Id, randomUUID()]
      );
      expect(new Date(r[0].erfasst_am).getFullYear()).toBeGreaterThan(2020);
    });
    // Zweimal dieselbe Zeile ersetzen: der zweite scheitert am UNIQUE -- keine Gabelung.
    await alsApp(a.id, ma1Id, async (c) => {
      const ins = (grund: string) =>
        c.query(
          `INSERT INTO arbeitszeit_eintrag (mandant_id, benutzer_id, dienst_id, zeitart, beginn, ende, quelle, grund, erfasst_von, ersetzt_id)
           SELECT mandant_id, benutzer_id, dienst_id, zeitart, beginn, ende, 'korrektur', $2, erfasst_von, id FROM arbeitszeit_eintrag WHERE id = $1`,
          [id, grund]
        );
      await ins("eins");
      await expect(ins("zwei")).rejects.toThrow(/duplicate key/);
    });
    // Eine fremde Person kann nicht ueber ersetzt_id "uebernommen" werden.
    await alsApp(a.id, ma2Id, async (c) => {
      await expect(
        c.query(
          `INSERT INTO arbeitszeit_eintrag (mandant_id, benutzer_id, dienst_id, zeitart, beginn, ende, quelle, grund, erfasst_von, ersetzt_id)
           VALUES ($1, $2, $3, 'arbeit', now() - interval '3 hours', now() - interval '2 hours', 'korrektur', 'x', $2, $4)`,
          [a.id, ma2Id, rows[0].dienst_id, id]
        )
      ).rejects.toThrow(/derselben Person/);
    });
  });

  it("Pruefkette: lueckenlos, und eine Superuser-Aenderung faellt auf (Gegenprobe)", async () => {
    const dienst = (await admin.query("SELECT dienst_id FROM arbeitszeit_eintrag WHERE benutzer_id = $1 ORDER BY laufnummer LIMIT 1", [ma1Id])).rows[0].dienst_id;
    const ok = await get(tokenMa1, `/arbeitszeit/dienste/${dienst}/verlauf`);
    expect(ok.status).toBe(200);
    expect(ok.body.kette).toEqual({ ok: true, fehler: null });
    const { rows } = await admin.query("SELECT id, beginn FROM arbeitszeit_eintrag WHERE benutzer_id = $1 ORDER BY laufnummer LIMIT 1", [ma1Id]);
    await admin.query("ALTER TABLE arbeitszeit_eintrag DISABLE TRIGGER USER");
    try {
      await admin.query("UPDATE arbeitszeit_eintrag SET beginn = beginn - interval '1 hour' WHERE id = $1", [rows[0].id]);
      const kaputt = await get(tokenMa1, `/arbeitszeit/dienste/${dienst}/verlauf`);
      expect(kaputt.body.kette).toEqual({ ok: false, fehler: "inhalt" });
    } finally {
      await admin.query("UPDATE arbeitszeit_eintrag SET beginn = $2 WHERE id = $1", [rows[0].id, rows[0].beginn]);
      await admin.query("ALTER TABLE arbeitszeit_eintrag ENABLE TRIGGER USER");
    }
    expect((await get(tokenMa1, `/arbeitszeit/dienste/${dienst}/verlauf`)).body.kette.ok).toBe(true);
  });

  it("Korrektur durch die Leitung: Original bleibt im Verlauf, Person sieht es als korrigiert", async () => {
    const r = await post(tokenLeitung, "/arbeitszeit/dienste", {
      benutzerId: ma1Id,
      abschnitte: tagdienst(vmTag(10), "06:00", "17:30"),
      grund: "Nachtrag aus Dienstbuch",
    });
    expect(r.status).toBe(201);
    expect(r.body.hinweise.map((h: { regel: string }) => h.regel)).toEqual(expect.arrayContaining(["hoechstarbeitszeit", "pause"]));
    const k = await put(tokenLeitung, `/arbeitszeit/dienste/${r.body.dienstId}`, {
      abschnitte: tagdienst(vmTag(10), "06:00", "15:00", [{ zeitart: "pause", beginn: at(vmTag(10), "11:00"), ende: at(vmTag(10), "11:45") }]),
      grund: "Ende laut Übergabe 15 Uhr, Pause ergänzt",
    });
    expect(k.status).toBe(200);
    expect(k.body.hinweise).toEqual([]);
    expect(k.body.minuten.arbzg).toBe(9 * 60 - 45);
    const v = await get(tokenMa1, `/arbeitszeit/dienste/${r.body.dienstId}/verlauf`);
    expect(v.body.eintraege.length).toBe(3);
    expect(v.body.eintraege.filter((e: { gueltig: boolean }) => e.gueltig).length).toBe(2);
    // Mitarbeitende duerfen fremde Dienste nicht korrigieren, auch nicht den eigenen nach Frist.
    expect((await put(tokenMa1, `/arbeitszeit/dienste/${r.body.dienstId}`, { abschnitte: tagdienst(vmTag(10), "06:00", "14:00"), grund: "x" })).status).toBe(403);
    expect((await get(tokenMa2, `/arbeitszeit/dienste/${r.body.dienstId}/verlauf`)).status).toBe(404);
  });

  it("meldet Ruhezeit zwischen zwei Diensten", async () => {
    await post(tokenLeitung, "/arbeitszeit/dienste", { benutzerId: ma1Id, abschnitte: tagdienst(vmTag(12), "13:00", "21:30", [{ zeitart: "pause", beginn: at(vmTag(12), "17:00"), ende: at(vmTag(12), "17:30") }]), grund: "Spät" });
    await post(tokenLeitung, "/arbeitszeit/dienste", { benutzerId: ma1Id, abschnitte: tagdienst(vmTag(13), "06:00", "12:00"), grund: "Früh" });
    const m = await get(tokenMa1, `/arbeitszeit/monat?monat=${vorMonat}`);
    expect(m.status).toBe(200);
    const tag13 = m.body.tage.find((t: { datum: string }) => t.datum === vmTag(13));
    expect(tag13.dienste[0].hinweise.map((h: { regel: string }) => h.regel)).toContain("ruhezeit");
  });

  it("Monatsabschluss: Person bestaetigt, Leitung zeichnet ab; spaetere Korrektur macht ihn ueberholt", async () => {
    // Vertrag und Regelwerk fuer Soll und Lohnarten. Erste Fassung darf zurueckreichen.
    expect((await post(tokenMa1, `/arbeitszeit/vertraege/${ma1Id}`, { giltAb: vmTag(1), wochenminuten: 1800, personalnummer: "00042", minijob: false, jugendlich: false, kontoUebertragMinuten: 60 })).status).toBe(403);
    const v = await post(tokenVoll, `/arbeitszeit/vertraege/${ma1Id}`, { giltAb: vmTag(1), wochenminuten: 1800, personalnummer: "00042", minijob: false, jugendlich: false, kontoUebertragMinuten: 60 });
    expect(v.status).toBe(201);
    const werte = { ...ARBEITSZEIT_REGELWERK_STANDARD, name: "Testtarif", lohnarten: { arbeit: "100", bereitschaft: "", rufbereitschaft: "", abwesenheit: "" } };
    expect((await post(tokenVoll, "/arbeitszeit/regelwerk", { giltAb: vmTag(1), werte: { ...werte, ueber10StundenMitBereitschaft: true } })).status).toBe(400);
    expect((await post(tokenVoll, "/arbeitszeit/regelwerk", { giltAb: vmTag(1), werte })).status).toBe(201);
    // Zweite Fassung darf nicht zurueckreichen.
    expect((await post(tokenVoll, "/arbeitszeit/regelwerk", { giltAb: vmTag(1), werte })).status).toBe(400);

    const vorher = await get(tokenMa1, `/arbeitszeit/monat?monat=${vorMonat}`);
    expect(vorher.body.summen.soll).toBeGreaterThan(0);
    expect(vorher.body.darf.bestaetigen).toBe(true);
    // Abzeichnen geht erst nach der Bestaetigung, und nie fuer sich selbst.
    expect((await post(tokenLeitung, `/arbeitszeit/monat/${vorMonat}/abzeichnen`, { benutzerId: ma1Id })).status).toBe(409);
    const best = await post(tokenMa1, `/arbeitszeit/monat/${vorMonat}/bestaetigen`);
    expect(best.status).toBe(200);
    expect(best.body.abschluss.status).toBe("bestaetigt");
    // Bestaetigt heisst: selbst nichts mehr aendern.
    expect((await post(tokenMa1, `/arbeitszeit/monat/${vorMonat}/bestaetigen`)).status).toBe(409);
    const ab = await post(tokenLeitung, `/arbeitszeit/monat/${vorMonat}/abzeichnen`, { benutzerId: ma1Id });
    expect(ab.status).toBe(200);
    expect(ab.body.abschluss.status).toBe("abgezeichnet");
    expect((await post(tokenLeitung, `/arbeitszeit/monat/${vorMonat}/abzeichnen`, { benutzerId: leitungId })).status).toBe(403);

    // Lohnexport: Ma1 ist bereit, die CSV hat die Arbeitsstunden.
    await put(tokenVoll, "/arbeitszeit/einstellung", { beraternummer: "1234567", mandantennummer: "10482" });
    const vorschau = await get(tokenVoll, `/arbeitszeit/lohnexport?monat=${vorMonat}`);
    expect(vorschau.status).toBe(200);
    const p = vorschau.body.personen.find((x: { benutzerId: string }) => x.benutzerId === ma1Id);
    expect(p.probleme).toEqual([]);
    expect(p.zeilen[0]).toMatchObject({ lohnart: "100" });
    const csv = await post(tokenVoll, "/arbeitszeit/lohnexport", { monat: vorMonat, format: "csv" });
    expect(csv.status).toBe(201);
    expect(csv.text).toContain("00042;Mitarbeiterin Eins;");
    const lodas = await post(tokenVoll, "/arbeitszeit/lohnexport", { monat: vorMonat, format: "lodas" });
    expect(lodas.text).toContain("BeraterNr=1234567");
    expect(lodas.text).toMatch(new RegExp(`10;01${vorMonat.slice(5)}${vorMonat.slice(0, 4)};00042;100;1;\\d+,\\d\\d;`));
    expect((await post(tokenLeitung, "/arbeitszeit/lohnexport", { monat: vorMonat, format: "csv" })).status).toBe(403);
    const { rows } = await admin.query("SELECT count(*)::int AS n FROM arbeitszeit_lohnexport WHERE mandant_id = $1", [a.id]);
    expect(rows[0].n).toBe(2);

    // Korrektur nach dem Abzeichnen: Monat ist ueberholt und faellt aus dem Export.
    const dienst = vorher.body.tage.find((t: { datum: string }) => t.datum === vmTag(13)).dienste[0].dienstId;
    expect((await put(tokenLeitung, `/arbeitszeit/dienste/${dienst}`, { abschnitte: tagdienst(vmTag(13), "08:00", "12:00"), grund: "Beginn war 8 Uhr" })).status).toBe(200);
    const danach = await get(tokenMa1, `/arbeitszeit/monat?monat=${vorMonat}`);
    expect(danach.body.abschluss.status).toBe("ueberholt");
    expect(danach.body.darf.bestaetigen).toBe(true);
    const v2 = await get(tokenVoll, `/arbeitszeit/lohnexport?monat=${vorMonat}`);
    expect(v2.body.personen.find((x: { benutzerId: string }) => x.benutzerId === ma1Id).probleme.length).toBeGreaterThan(0);
  });

  it("Team: Leitung sieht Personen und Hinweise", async () => {
    const t = await get(tokenLeitung, `/arbeitszeit/team?monat=${vorMonat}`);
    expect(t.status).toBe(200);
    const z = t.body.zeilen.find((x: { benutzerId: string }) => x.benutzerId === ma1Id);
    expect(z).toBeDefined();
    expect(t.body.hinweise.some((h: { regel: string; benutzerId: string }) => h.benutzerId === ma1Id && h.regel === "ruhezeit")).toBe(true);
  });

  it("trennt Mandanten: B sieht weder Monat noch Verlauf von A", async () => {
    const dienst = (await admin.query("SELECT dienst_id FROM arbeitszeit_eintrag WHERE benutzer_id = $1 LIMIT 1", [ma1Id])).rows[0].dienst_id;
    expect((await get(tokenB, `/arbeitszeit/dienste/${dienst}/verlauf`)).status).toBe(404);
    expect((await get(tokenB, `/arbeitszeit/monat?monat=${vorMonat}&benutzerId=${ma1Id}`)).status).toBe(404);
    const team = await get(tokenB, `/arbeitszeit/team?monat=${vorMonat}`);
    expect(team.body.zeilen.find((x: { benutzerId: string }) => x.benutzerId === ma1Id)).toBeUndefined();
    await alsApp(b.id, randomUUID(), async (c) => {
      const { rows } = await c.query("SELECT count(*)::int AS n FROM arbeitszeit_eintrag WHERE benutzer_id = $1", [ma1Id]);
      expect(rows[0].n).toBe(0);
    });
  });
});
