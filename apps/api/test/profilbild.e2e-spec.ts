/**
 * Profilbilder (migrations/0091_profilbild.sql). Kernaussagen:
 *
 * 1. Gespeichert wird nie das Original: jedes Bild wird zu einem 320-px-WebP
 *    neu kodiert, Metadaten (GPS!) fallen dabei weg.
 * 2. Nur echte Bilder werden angenommen (Inhalt UND Deklaration).
 * 3. Ein Klientenbild braucht die bestaetigte Einwilligung; wer hochlaedt,
 *    steht in der Zeile und im Audit-Log (dort nur der Hash).
 * 4. Archivieren und Anonymisieren LOESCHEN das Klientenbild -- per Trigger,
 *    also auch auf Wegen ohne Service-Code. Entarchivieren bringt es nicht
 *    zurueck, ein archivierter Klient bekommt kein neues.
 * 5. Ein anderer Traeger sieht kein Bild (RLS).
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

/** Ein Foto mit GPS-Position in den EXIF-Daten, wie es ein Handy liefert. */
async function fotoMitGps(breite = 800, hoehe = 1200): Promise<Buffer> {
  return sharp({ create: { width: breite, height: hoehe, channels: 3, background: { r: 200, g: 120, b: 80 } } })
    .jpeg()
    .withExif({ IFD3: { GPSLatitudeRef: "N", GPSLatitude: "52/1 31/1 0/1", GPSLongitudeRef: "E", GPSLongitude: "13/1 24/1 0/1" } })
    .toBuffer();
}

function binaer(res: request.Response, cb: (err: Error | null, body: Buffer) => void) {
  const teile: Buffer[] = [];
  res.on("data", (t: Buffer) => teile.push(t));
  res.on("end", () => cb(null, Buffer.concat(teile)));
}

describe("Profilbilder: Aufbereitung, Einwilligung, Loeschen beim Archivieren, Mandantentrennung", () => {
  let app: INestApplication;
  let admin: Client;
  let mandantId: string;
  let fremderMandantId: string;
  let tokenLeitung: string;
  let tokenBetreuer: string;
  let tokenFremd: string;
  let betreuerId: string;
  let klientId: string;
  let klientZweiId: string;

  const passwort = "correct horse battery staple";

  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATIONS_DATABASE_URL });
    await admin.connect();
    const suffix = randomUUID().slice(0, 8);
    const passwortHash = await bcrypt.hash(passwort, 4);

    const mandant = async (slug: string) =>
      (await admin.query<{ id: string }>("INSERT INTO mandant (name, slug) VALUES ($1, $1) RETURNING id", [slug])).rows[0].id;
    mandantId = await mandant(`test-profilbild-${suffix}`);
    fremderMandantId = await mandant(`test-profilbild-fremd-${suffix}`);

    await kontoMitAlterRolle(admin, {
      mandantId,
      rolle: "bereichsleitung",
      email: `leitung-${suffix}@beispiel.test`,
      name: "Leitung Bild",
      passwortHash,
    });
    betreuerId = await kontoMitAlterRolle(admin, {
      mandantId,
      rolle: "betreuer",
      email: `betreuer-${suffix}@beispiel.test`,
      name: "Betreuer Bild",
      passwortHash,
    });
    await kontoMitAlterRolle(admin, {
      mandantId: fremderMandantId,
      rolle: "bereichsleitung",
      email: `fremd-${suffix}@beispiel.test`,
      name: "Fremde Leitung",
      passwortHash,
    });

    const klient = async (nachname: string) =>
      (
        await admin.query<{ id: string }>(
          `INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt)
           VALUES ($1, 'Bild', $2, '2001-01-01', $3, 'Testamt') RETURNING id`,
          [mandantId, nachname, `AZ-${nachname}-${suffix}`]
        )
      ).rows[0].id;
    klientId = await klient("Archiv");
    klientZweiId = await klient("Anonym");

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();

    const login = async (slug: string, email: string) =>
      (await request(app.getHttpServer()).post("/auth/login").send({ mandantSlug: slug, email, passwort })).body
        .accessToken as string;
    tokenLeitung = await login(`test-profilbild-${suffix}`, `leitung-${suffix}@beispiel.test`);
    tokenBetreuer = await login(`test-profilbild-${suffix}`, `betreuer-${suffix}@beispiel.test`);
    tokenFremd = await login(`test-profilbild-fremd-${suffix}`, `fremd-${suffix}@beispiel.test`);
  });

  afterAll(async () => {
    try {
      for (const id of [mandantId, fremderMandantId]) {
        await admin.query("DELETE FROM benutzer_profilbild WHERE mandant_id = $1", [id]);
        await admin.query("DELETE FROM klient_profilbild WHERE mandant_id = $1", [id]);
        await admin.query("DELETE FROM audit_log WHERE mandant_id = $1", [id]);
        await admin.query("DELETE FROM klient_archiv_pdf WHERE mandant_id = $1", [id]);
        await raeumeKontoMitRolleAuf(admin, id);
        await admin.query("DELETE FROM klient WHERE mandant_id = $1", [id]);
        await admin.query("DELETE FROM benutzer WHERE mandant_id = $1", [id]);
        await admin.query("DELETE FROM kassenbuchung_typ WHERE mandant_id = $1", [id]);
        await admin.query("DELETE FROM mandant WHERE id = $1", [id]);
      }
    } finally {
      await admin.end();
      await app.close();
    }
  });

  const http = () => app.getHttpServer();
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const hochladen = (token: string, pfad: string, inhalt: Buffer, typ: string) =>
    request(http()).put(pfad).set(auth(token)).set("Content-Type", typ).send(inhalt);
  const laden = (token: string, pfad: string) =>
    request(http()).get(pfad).set(auth(token)).buffer(true).parse(binaer);

  it("eigenes Bild: wird als 320-px-WebP ohne Metadaten gespeichert und ist fuer Kolleg:innen sichtbar", async () => {
    const original = await fotoMitGps();
    expect((await sharp(original).metadata()).exif).toBeDefined(); // Gegenprobe: das Original HAT EXIF

    const res = await hochladen(tokenBetreuer, "/profilbild/ich", original, "image/jpeg");
    expect(res.status).toBe(200);
    expect(res.body.version).toMatch(/^[0-9a-f]{12}$/);

    const bild = await laden(tokenLeitung, `/profilbild/benutzer/${betreuerId}`);
    expect(bild.status).toBe(200);
    expect(bild.headers["content-type"]).toBe("image/webp");
    expect(bild.headers["cache-control"]).toContain("private");
    const meta = await sharp(bild.body as Buffer).metadata();
    expect(meta.format).toBe("webp");
    expect([meta.width, meta.height]).toEqual([320, 320]);
    expect(meta.exif).toBeUndefined();

    const liste = await request(http()).get("/benutzer").set(auth(tokenLeitung));
    expect(liste.body.find((b: { id: string }) => b.id === betreuerId).bildVersion).toBe(res.body.version);
  });

  it("lehnt Nicht-Bilder und falsch deklarierte Bilder mit 400 ab", async () => {
    const text = await hochladen(tokenBetreuer, "/profilbild/ich", Buffer.from("<script>alert(1)</script>"), "image/png");
    expect(text.status).toBe(400);
    const falsch = await hochladen(tokenBetreuer, "/profilbild/ich", await fotoMitGps(10, 10), "image/png");
    expect(falsch.status).toBe(400);
  });

  it("eigenes Bild entfernen: danach 404 und bildVersion null", async () => {
    expect((await request(http()).delete("/profilbild/ich").set(auth(tokenBetreuer))).status).toBe(204);
    expect((await laden(tokenLeitung, `/profilbild/benutzer/${betreuerId}`)).status).toBe(404);
    const liste = await request(http()).get("/benutzer").set(auth(tokenLeitung));
    expect(liste.body.find((b: { id: string }) => b.id === betreuerId).bildVersion).toBeNull();
  });

  it("Klientenbild nur mit bestaetigter Einwilligung; Uploader und Hash stehen im Protokoll, das Bild nicht", async () => {
    const ohne = await hochladen(tokenBetreuer, `/profilbild/klient/${klientId}`, await fotoMitGps(), "image/jpeg");
    expect(ohne.status).toBe(400);

    const mit = await hochladen(tokenBetreuer, `/profilbild/klient/${klientId}?einwilligung=ja`, await fotoMitGps(), "image/jpeg");
    expect(mit.status).toBe(200);

    const { rows } = await admin.query("SELECT einwilligung_bestaetigt_von, inhalt_hash FROM klient_profilbild WHERE klient_id = $1", [
      klientId,
    ]);
    expect(rows[0].einwilligung_bestaetigt_von).toBe(betreuerId);
    const { rows: audit } = await admin.query(
      "SELECT aktion, nachher FROM audit_log WHERE mandant_id = $1 AND objekt_id = $2 AND aktion LIKE 'profilbild-%'",
      [mandantId, klientId]
    );
    expect(audit).toHaveLength(1);
    expect(audit[0].aktion).toBe("profilbild-hinterlegen");
    expect(audit[0].nachher).toEqual({ inhaltHash: rows[0].inhalt_hash, einwilligungBestaetigt: true });

    const detail = await request(http()).get(`/klienten/${klientId}`).set(auth(tokenLeitung));
    expect(detail.body.bildVersion).toBe(mit.body.version);
    const liste = await request(http()).get("/klienten").set(auth(tokenLeitung));
    expect(liste.body.find((k: { id: string }) => k.id === klientId).bildVersion).toBe(mit.body.version);
    expect((await laden(tokenLeitung, `/profilbild/klient/${klientId}`)).status).toBe(200);
  });

  it("ein anderer Traeger sieht weder Klienten- noch Account-Bild (RLS)", async () => {
    await hochladen(tokenBetreuer, "/profilbild/ich", await fotoMitGps(50, 50), "image/jpeg");
    expect((await laden(tokenFremd, `/profilbild/klient/${klientId}`)).status).toBe(404);
    expect((await laden(tokenFremd, `/profilbild/benutzer/${betreuerId}`)).status).toBe(404);
    // ... und kann es auch nicht ueberschreiben.
    const fremd = await hochladen(tokenFremd, `/profilbild/klient/${klientId}?einwilligung=ja`, await fotoMitGps(50, 50), "image/jpeg");
    expect(fremd.status).toBe(404);
  });

  it("Archivieren loescht das Bild endgueltig; Entarchivieren bringt es nicht zurueck", async () => {
    const res = await request(http()).patch(`/klienten/${klientId}/archivieren`).set(auth(tokenLeitung));
    expect(res.status).toBe(200);

    const { rows } = await admin.query("SELECT 1 FROM klient_profilbild WHERE klient_id = $1", [klientId]);
    expect(rows).toHaveLength(0);
    expect((await laden(tokenLeitung, `/profilbild/klient/${klientId}`)).status).toBe(404);
    const archiv = await request(http()).get("/klienten?archiviert=true").set(auth(tokenLeitung));
    expect(archiv.body.find((k: { id: string }) => k.id === klientId).bildVersion).toBeNull();

    const neu = await hochladen(tokenLeitung, `/profilbild/klient/${klientId}?einwilligung=ja`, await fotoMitGps(), "image/jpeg");
    expect(neu.status).toBe(409);

    await request(http()).patch(`/klienten/${klientId}/entarchivieren`).set(auth(tokenLeitung)).expect(200);
    expect((await request(http()).get(`/klienten/${klientId}`).set(auth(tokenLeitung))).body.bildVersion).toBeNull();
  });

  it("Anonymisieren loescht das Bild ebenfalls", async () => {
    await hochladen(tokenLeitung, `/profilbild/klient/${klientZweiId}?einwilligung=ja`, await fotoMitGps(), "image/jpeg").expect(200);
    await request(http()).patch(`/klienten/${klientZweiId}/anonymisieren`).set(auth(tokenLeitung)).expect(200);
    const { rows } = await admin.query("SELECT 1 FROM klient_profilbild WHERE klient_id = $1", [klientZweiId]);
    expect(rows).toHaveLength(0);
  });

  it("auch am Service vorbei: die Datenbank nimmt fuer eine gesperrte Akte kein Bild an", async () => {
    // klientZweiId ist seit dem Test davor anonymisiert.
    await expect(
      admin.query(
        `INSERT INTO klient_profilbild (klient_id, mandant_id, inhalt, inhalt_hash, einwilligung_bestaetigt_von)
         VALUES ($1, $2, '\\x00', 'x', $3)`,
        [klientZweiId, mandantId, betreuerId]
      )
    ).rejects.toThrow(/kein Profilbild/);
  });
});
