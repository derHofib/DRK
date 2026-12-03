import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { createHash } from "node:crypto";
import { AuditService } from "../audit/audit.service";
import { profilbildAufbereiten } from "../common/bild";
import { isPgError } from "../common/pg-error";
import { klientIstErlaubt } from "../common/standort-restriction";
import { requireTenantContext } from "../common/tenant-context";
import { DatabaseService } from "../database/database.service";

export interface Profilbild {
  inhalt: Buffer;
  version: string;
}

/*
 * Die "Version" eines Profilbilds sind die ersten 12 Zeichen seines Hashs.
 * Listen liefern sie mit (bildVersion, per left(inhalt_hash, 12)), das
 * Frontend haengt sie an die Bild-URL -- so darf der Browser ein Bild
 * zwischenspeichern und holt trotzdem sofort das neue, sobald jemand es
 * austauscht. null heisst: kein Bild, Initialen zeigen.
 */

/**
 * Profilbilder fuer Benutzer-Accounts und Klient:innen.
 *
 * Wer eine Akte sehen darf, darf auch ihr Bild sehen und -- solange sie nicht
 * archiviert ist -- austauschen; das ist dieselbe Regel wie bei den
 * Stammdaten (klient-stammdaten.service.ts). Das eigene Account-Bild aendert
 * nur die Person selbst; ansehen duerfen es alle Kolleg:innen desselben
 * Traegers (RLS), wie Name und Position.
 */
@Injectable()
export class ProfilbildService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService
  ) {}

  async eigenesSetzen(roh: Buffer): Promise<{ version: string }> {
    const { mandantId, benutzerId } = requireTenantContext();
    // Aufbereiten vor der Transaktion: das dauert, und eine offene
    // Transaktion soll in der Zeit keine Verbindung belegen.
    const inhalt = await profilbildAufbereiten(roh);
    const hash = createHash("sha256").update(inhalt).digest("hex");
    await this.db.withTenant(async (client) => {
      await client.query("DELETE FROM benutzer_profilbild WHERE benutzer_id = $1", [benutzerId]);
      await client.query(
        "INSERT INTO benutzer_profilbild (benutzer_id, mandant_id, inhalt, inhalt_hash) VALUES ($1, $2, $3, $4)",
        [benutzerId, mandantId, inhalt, hash]
      );
    });
    return { version: hash.slice(0, 12) };
  }

  async eigenesEntfernen(): Promise<void> {
    const { benutzerId } = requireTenantContext();
    await this.db.withTenant(async (client) => {
      await client.query("DELETE FROM benutzer_profilbild WHERE benutzer_id = $1", [benutzerId]);
    });
  }

  async vonBenutzer(benutzerId: string): Promise<Profilbild | null> {
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query("SELECT inhalt, inhalt_hash FROM benutzer_profilbild WHERE benutzer_id = $1", [
        benutzerId,
      ]);
      return rows[0] ? { inhalt: rows[0].inhalt, version: rows[0].inhalt_hash.slice(0, 12) } : null;
    });
  }

  async vonKlient(klientId: string): Promise<Profilbild | null> {
    const { benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      if (!(await klientIstErlaubt(client, benutzerId, klientId))) return null;
      const { rows } = await client.query("SELECT inhalt, inhalt_hash FROM klient_profilbild WHERE klient_id = $1", [
        klientId,
      ]);
      return rows[0] ? { inhalt: rows[0].inhalt, version: rows[0].inhalt_hash.slice(0, 12) } : null;
    });
  }

  async klientSetzen(klientId: string, roh: Buffer): Promise<{ version: string }> {
    const { mandantId, benutzerId } = requireTenantContext();
    // Erst pruefen, dann aufbereiten: wer die Akte nicht sehen darf, soll
    // keine Bildverarbeitung anstossen koennen (wie beim Grundriss).
    await this.db.withTenant(async (client) => {
      await this.klientPruefen(client, benutzerId, klientId);
    });
    const inhalt = await profilbildAufbereiten(roh);
    const hash = createHash("sha256").update(inhalt).digest("hex");
    try {
      await this.db.withTenant(async (client) => {
        // Nochmal pruefen: zwischen den beiden Transaktionen kann jemand
        // archiviert haben. Der Trigger klient_profilbild_nur_offen (0091)
        // haelt das zwar auch auf, liefert aber nur einen rohen DB-Fehler.
        await this.klientPruefen(client, benutzerId, klientId);
        const { rowCount } = await client.query("DELETE FROM klient_profilbild WHERE klient_id = $1", [klientId]);
        await client.query(
          `INSERT INTO klient_profilbild (klient_id, mandant_id, inhalt, inhalt_hash, einwilligung_bestaetigt_von)
           VALUES ($1, $2, $3, $4, $5)`,
          [klientId, mandantId, inhalt, hash, benutzerId]
        );
        await this.audit.protokollieren(client, {
          modul: "klienten",
          aktion: rowCount ? "profilbild-ersetzen" : "profilbild-hinterlegen",
          objektTyp: "klient",
          objektId: klientId,
          // Nur der Hash, nie das Bild: das Protokoll ist append-only und
          // ueberlebt Archivierung und Anonymisierung.
          nachher: { inhaltHash: hash, einwilligungBestaetigt: true },
        });
      });
    } catch (err) {
      if (isPgError(err) && err.code === "23514") {
        throw new ConflictException("Archivierte oder anonymisierte Klient:innen bekommen kein Profilbild.");
      }
      throw err;
    }
    return { version: hash.slice(0, 12) };
  }

  async klientEntfernen(klientId: string): Promise<void> {
    const { benutzerId } = requireTenantContext();
    await this.db.withTenant(async (client) => {
      if (!(await klientIstErlaubt(client, benutzerId, klientId))) throw new NotFoundException("Klient nicht gefunden.");
      const { rowCount } = await client.query("DELETE FROM klient_profilbild WHERE klient_id = $1", [klientId]);
      if (rowCount) {
        await this.audit.protokollieren(client, {
          modul: "klienten",
          aktion: "profilbild-entfernen",
          objektTyp: "klient",
          objektId: klientId,
        });
      }
    });
  }

  private async klientPruefen(client: import("pg").PoolClient, benutzerId: string, klientId: string): Promise<void> {
    if (!(await klientIstErlaubt(client, benutzerId, klientId))) throw new NotFoundException("Klient nicht gefunden.");
    const { rows } = await client.query("SELECT archiviert_am, anonymisiert_am FROM klient WHERE id = $1", [klientId]);
    if (rows.length === 0) throw new NotFoundException("Klient nicht gefunden.");
    if (rows[0].archiviert_am || rows[0].anonymisiert_am) {
      throw new ConflictException("Archivierte oder anonymisierte Klient:innen bekommen kein Profilbild.");
    }
  }
}
