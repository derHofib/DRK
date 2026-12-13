/**
 * Rechte, die bis Migration 0109 nichts schalteten (der Rechte-Editor zeigte
 * sie mit "wirkt noch nicht"). Je Endpunkt zwei Konten:
 *  - "ohne": ein Account-Typ ganz ohne Rechte-Zeilen -> 403, und zwar VOR jeder
 *    Datenpruefung (deshalb reichen erfundene IDs).
 *  - "mit": der Mitarbeiter-Umfang aus konto-mit-rolle.ts -> kein 403. Mit
 *    erfundenen IDs endet das spaeter in einem Fehler -- genau das zeigt, dass
 *    die Anfrage am Recht vorbei bis zur Datenpruefung kam.
 *
 * Dazu Klient-Sitzungen im Chat: sie haben keinen Account-Typ, der Chat muss
 * fuer sie trotzdem gehen (chat-zugang.guard.ts).
 *
 * Gegenprobe beim Schreiben: jede einzelne Pruefung im Service
 * auskommentiert -> genau die zugehoerige Zeile hier wurde rot.
 */
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as bcrypt from "bcryptjs";
import { Client } from "pg";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { kontoMitAlterRolle, raeumeKontoMitRolleAuf } from "./support/konto-mit-rolle";

describe("Rechte, die seit 0109 wirken", () => {
  let app: INestApplication;
  let admin: Client;
  let mandantId: string;
  let tokenMit: string;
  let tokenOhne: string;

  const passwort = "correct horse battery staple";
  const x = () => randomUUID();

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();

    const suffix = randomUUID().slice(0, 8);
    const mandantSlug = `test-rechte-wirksam-${suffix}`;
    const passwortHash = await bcrypt.hash(passwort, 4);
    const { rows: m } = await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $2) RETURNING id", [
      `Rechte wirksam ${suffix}`,
      mandantSlug,
    ]);
    mandantId = m[0].id;

    const mitEmail = `mit-${suffix}@rechte-wirksam.test`;
    await kontoMitAlterRolle(admin, { mandantId, rolle: "betreuer", email: mitEmail, name: "Mit Rechten", passwortHash });

    // "ohne": Benutzer auf einer Position, deren Account-Typ keine einzige Zeile hat.
    const ohneEmail = `ohne-${suffix}@rechte-wirksam.test`;
    const { rows: b } = await admin.query<{ id: string }>(
      "INSERT INTO benutzer (mandant_id, email, name, passwort_hash) VALUES ($1, $2, 'Ohne Rechte', $3) RETURNING id",
      [mandantId, ohneEmail, passwortHash]
    );
    const { rows: t } = await admin.query<{ id: string }>(
      "INSERT INTO account_typ (mandant_id, name) VALUES ($1, 'Leerer Typ') RETURNING id",
      [mandantId]
    );
    const { rows: traeger } = await admin.query<{ id: string }>(
      "SELECT id FROM org_unit WHERE mandant_id = $1 AND typ = 'traeger'",
      [mandantId]
    );
    const { rows: p } = await admin.query<{ id: string }>(
      "INSERT INTO org_position (mandant_id, org_unit_id, account_typ_id, titel) VALUES ($1, $2, $3, 'Leer') RETURNING id",
      [mandantId, traeger[0].id, t[0].id]
    );
    await admin.query("INSERT INTO org_position_besetzung (mandant_id, position_id, benutzer_id) VALUES ($1, $2, $3)", [
      mandantId,
      p[0].id,
      b[0].id,
    ]);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();

    const login = async (email: string) =>
      (await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug, email, passwort })).body.accessToken as string;
    tokenMit = await login(mitEmail);
    tokenOhne = await login(ohneEmail);
  });

  afterAll(async () => {
    try {
      await admin.query("DELETE FROM amt_schreibweise WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM amt WHERE mandant_id = $1", [mandantId]);
      await raeumeKontoMitRolleAuf(admin, mandantId);
      await admin.query("DELETE FROM benutzer WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM org_unit WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM kassenbuchung_typ WHERE mandant_id = $1", [mandantId]);
      await admin.query("DELETE FROM mandant WHERE id = $1", [mandantId]);
    } finally {
      await admin.end();
      await app.close();
    }
  });

  type Aufruf = [recht: string, methode: "get" | "post" | "patch", pfad: () => string, body?: () => object];
  const heute = "2026-12-13";
  const aufrufe: Aufruf[] = [
    ["klienten.lesen-akte", "get", () => `/klienten/${x()}`],
    ["klienten.lesen-akte (Aktenauszug)", "get", () => `/klienten/${x()}/archiv/${x()}/pdf`],
    [
      "klienten.anlegen",
      "post",
      () => "/klienten",
      () => ({ vorname: "A", nachname: "B", geburtsdatum: "2008-01-01", aktenzeichen: `AZ-${x()}`, amtId: x() }),
    ],
    ["klienten.bearbeiten (Stammdaten)", "patch", () => `/klienten/${x()}/stammdaten`, () => ({ telefon: "1" })],
    ["klienten.bearbeiten (Kontakt)", "post", () => `/klienten/${x()}/kontakte`, () => ({ name: "Kontakt" })],
    ["anwaerter.ansehen", "get", () => "/anwaerter"],
    ["tagesberichte.anlegen", "post", () => "/tagesberichte", () => ({ klientId: x(), datum: heute, text: "Bericht" })],
    ["zimmer.belegen (Einzug)", "post", () => "/belegungen", () => ({ zimmerId: x(), klientId: x(), einzug: heute })],
    ["zimmer.belegen (Auszug)", "patch", () => `/belegungen/${x()}`, () => ({ auszug: heute })],
    ["standorte.ansehen (Steckbrief)", "get", () => `/standorte/${x()}/steckbrief`],
    ["standorte.ansehen (Übersicht)", "get", () => `/standorte/${x()}/uebersicht`],
    ["kostenuebernahmen.anlegen", "post", () => "/kostenuebernahmen", () => ({ klientId: x(), von: heute })],
    ["aufgaben.bearbeiten (anlegen)", "post", () => "/aufgaben", () => ({ titel: "Test", zimmerId: x() })],
    ["aufgaben.bearbeiten (erledigen)", "patch", () => `/aufgaben/${x()}/erledigen`],
    ["chat.kanal-zugriff", "get", () => "/chat"],
    ["chat.kanal-zugriff (Zähler)", "get", () => "/chat/ungelesen"],
  ];

  function rufe(token: string, [, methode, pfad, body]: Aufruf) {
    const r = request(app.getHttpServer())[methode](pfad()).set("Authorization", `Bearer ${token}`);
    return body ? r.send(body()) : r;
  }

  it.each(aufrufe)("%s: ohne Recht 403", async (...aufruf) => {
    const res = await rufe(tokenOhne, aufruf);
    expect(res.status).toBe(403);
  });

  it.each(aufrufe)("%s: mit Recht kein 403", async (...aufruf) => {
    const res = await rufe(tokenMit, aufruf);
    // Nur "nicht 403": was danach mit erfundenen IDs passiert (404, 400, bei
    // einigen Pfaden ein Fremdschluessel-Fehler), ist nicht Thema dieses Tests.
    expect(res.status).not.toBe(403);
  });

  it("die zwei Rechte ohne Funktion sind aus der Registry verschwunden", async () => {
    const { istGueltigesRecht } = await import("../src/rechte/registry");
    expect(istGueltigesRecht("kassenbuch", "freigeben")).toBe(false);
    expect(istGueltigesRecht("kostenuebernahmen", "genehmigen")).toBe(false);
  });
});
