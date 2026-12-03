import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import type { PoolClient } from "pg";
import type { AbwesenheitGrundAendernEingabe, AbwesenheitGrundDto, AbwesenheitGrundEingabe, AbwesenheitGrundFarbe } from "@zimmerakte/shared";
import { DatabaseService } from "../database/database.service";
import { requireTenantContext } from "../common/tenant-context";
import { isPgError } from "../common/pg-error";
import { RechteService } from "../rechte/rechte.service";

const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";
const GESPERRT = "ZA006";
const BENUTZT = "ZA007";

interface GrundZeile {
  id: string;
  schluessel: string;
  bezeichnung: string;
  farbe: AbwesenheitGrundFarbe;
  gutschrift: boolean;
  gesperrt: boolean;
  aktiv: boolean;
  reihenfolge: number;
  benutzt: boolean;
}

// benutzt: nur nicht stornierte Eintraege -- genau die Bedingung, unter der
// der Trigger (0092) die Gutschrift festhaelt.
const SPALTEN = `g.id, g.schluessel, g.bezeichnung, g.farbe, g.gutschrift, g.gesperrt, g.aktiv, g.reihenfolge,
  EXISTS (SELECT 1 FROM abwesenheit a WHERE a.art = g.schluessel AND a.storniert_am IS NULL) AS benutzt`;

function zuDto(r: GrundZeile): AbwesenheitGrundDto {
  return {
    id: r.id,
    schluessel: r.schluessel,
    bezeichnung: r.bezeichnung,
    farbe: r.farbe,
    gutschrift: r.gutschrift,
    gesperrt: r.gesperrt,
    aktiv: r.aktiv,
    reihenfolge: r.reihenfolge,
    benutzt: r.benutzt,
  };
}

/** Die Fehler, die die Datenbank als letzte Instanz wirft, in Worte fuer die Oberflaeche. */
function uebersetze(err: unknown): never {
  if (isPgError(err)) {
    if (err.code === UNIQUE_VIOLATION) throw new ConflictException("Einen Abwesenheitsgrund mit dieser Bezeichnung gibt es schon.");
    if (err.code === GESPERRT) throw new BadRequestException("Dieser Abwesenheitsgrund ist gesperrt.");
    if (err.code === BENUTZT) {
      throw new ConflictException("Dieser Grund ist schon eingetragen. Die Gutschrift bleibt, sonst änderte sich das Arbeitszeitkonto rückwirkend.");
    }
    if (err.code === FOREIGN_KEY_VIOLATION) {
      throw new ConflictException("Dieser Grund steckt schon in Abwesenheiten. Blende ihn stattdessen aus, dann behalten die Einträge ihren Grund.");
    }
  }
  throw err;
}

/**
 * Abwesenheitsgruende des Traegers (migrations/0092). Lesen darf jede:r
 * Mitarbeitende -- der Eintragen-Dialog und der Kalender brauchen die Liste.
 * Schreiben verlangt kalender.typen-verwalten, dasselbe Recht wie die
 * Termintypen: beide Listen stehen unter "Typen & Listen → Kalender".
 *
 * Wer den GRUND einer fremden Abwesenheit sieht, regelt weiter
 * AbwesenheitService zeilenweise -- das gilt fuer eigene Gruende genauso wie
 * fuer "krank", ohne dass hier etwas dafuer noetig ist.
 *
 * Die Sperren pruefen wir hier vorab fuer verstaendliche Meldungen;
 * verbindlich sind die Trigger der Migration.
 */
@Injectable()
export class AbwesenheitGrundService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService
  ) {}

  async liste(): Promise<AbwesenheitGrundDto[]> {
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<GrundZeile>(`SELECT ${SPALTEN} FROM abwesenheit_grund g ORDER BY g.reihenfolge, g.bezeichnung`);
      return rows.map(zuDto);
    });
  }

  async anlegen(eingabe: AbwesenheitGrundEingabe): Promise<AbwesenheitGrundDto> {
    const ctx = requireTenantContext();
    await this.verlangeRecht();
    try {
      return await this.db.withTenant(async (client) => {
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO abwesenheit_grund (mandant_id, schluessel, bezeichnung, farbe, gutschrift, reihenfolge)
           VALUES ($1, $2, $3, $4, $5, (SELECT COALESCE(max(reihenfolge), -1) + 1 FROM abwesenheit_grund))
           RETURNING id`,
          [ctx.mandantId, neuerSchluessel(), eingabe.bezeichnung.trim(), eingabe.farbe, eingabe.gutschrift]
        );
        return ladeGrund(client, rows[0].id);
      });
    } catch (err) {
      uebersetze(err);
    }
  }

  async aendern(id: string, eingabe: AbwesenheitGrundAendernEingabe): Promise<AbwesenheitGrundDto> {
    await this.verlangeRecht();
    try {
      return await this.db.withTenant(async (client) => {
        const alt = await ladeGrund(client, id);
        const neu = {
          bezeichnung: eingabe.bezeichnung !== undefined ? eingabe.bezeichnung.trim() : alt.bezeichnung,
          farbe: eingabe.farbe ?? alt.farbe,
          gutschrift: eingabe.gutschrift ?? alt.gutschrift,
          aktiv: eingabe.aktiv ?? alt.aktiv,
        };
        if (
          alt.gesperrt &&
          (neu.bezeichnung !== alt.bezeichnung || neu.farbe !== alt.farbe || neu.gutschrift !== alt.gutschrift || neu.aktiv !== alt.aktiv)
        ) {
          throw new BadRequestException(`„${alt.bezeichnung}“ ist gesperrt: an diesem Grund hängt Logik (Arbeitszeitkonto, Kalender).`);
        }
        await client.query(`UPDATE abwesenheit_grund SET bezeichnung = $2, farbe = $3, gutschrift = $4, aktiv = $5 WHERE id = $1`, [
          id,
          neu.bezeichnung,
          neu.farbe,
          neu.gutschrift,
          neu.aktiv,
        ]);
        return ladeGrund(client, id);
      });
    } catch (err) {
      uebersetze(err);
    }
  }

  /** Vollstaendige ID-Liste, wie bei den Termintypen -- keine halbe Sortierung. Auch gesperrte Gruende duerfen wandern. */
  async reihenfolge(ids: string[]): Promise<AbwesenheitGrundDto[]> {
    await this.verlangeRecht();
    await this.db.withTenant(async (client) => {
      const { rows } = await client.query<{ id: string }>("SELECT id FROM abwesenheit_grund");
      const vorhanden = new Set(rows.map((r) => r.id));
      if (ids.length !== vorhanden.size || new Set(ids).size !== ids.length || !ids.every((i) => vorhanden.has(i))) {
        throw new BadRequestException("Die Reihenfolge muss jeden Abwesenheitsgrund genau einmal enthalten.");
      }
      for (const [i, grundId] of ids.entries()) {
        await client.query("UPDATE abwesenheit_grund SET reihenfolge = $2 WHERE id = $1", [grundId, i]);
      }
    });
    return this.liste();
  }

  /**
   * Nur ein nie benutzter Grund verschwindet ganz; ob er benutzt ist, weiss
   * verbindlich der Fremdschluessel (auch stornierte Abwesenheiten zaehlen,
   * sie bleiben als Zeile stehen).
   */
  async loeschen(id: string): Promise<void> {
    await this.verlangeRecht();
    try {
      await this.db.withTenant(async (client) => {
        const alt = await ladeGrund(client, id);
        if (alt.gesperrt) throw new BadRequestException(`„${alt.bezeichnung}“ ist gesperrt und kann nicht gelöscht werden.`);
        await client.query("DELETE FROM abwesenheit_grund WHERE id = $1", [id]);
      });
    } catch (err) {
      uebersetze(err);
    }
  }

  private async verlangeRecht(): Promise<void> {
    if (!(await this.rechte.hatRecht("kalender", "typen-verwalten"))) {
      throw new ForbiddenException("Abwesenheitsgründe verwalten darf nur, wer das Recht dazu hat.");
    }
  }
}

async function ladeGrund(client: PoolClient, id: string): Promise<AbwesenheitGrundDto> {
  const { rows } = await client.query<GrundZeile>(`SELECT ${SPALTEN} FROM abwesenheit_grund g WHERE g.id = $1`, [id]);
  if (rows.length === 0) throw new NotFoundException("Abwesenheitsgrund nicht gefunden.");
  return zuDto(rows[0]);
}

/**
 * Schluessel eines eigenen Eintrags: zufaellig statt aus der Bezeichnung
 * abgeleitet. Sonst bekaeme ein neuer Grund "Kur" nach Loeschen und
 * Neuanlegen denselben Schluessel -- und ein Schluessel, der einmal etwas
 * anderes bedeutet hat, waere eine Falle fuer alte Exporte.
 */
export function neuerSchluessel(): string {
  return `eigen-${randomBytes(6).toString("hex")}`;
}

/**
 * Fuer AbwesenheitService: ein neu gewaehlter Grund muss eingeblendet sein.
 * Unbekannt ist "nicht gefunden" -- RLS laesst die Gruende anderer Traeger
 * gar nicht erst sehen.
 */
export async function waehlbarerGrund(client: PoolClient, schluessel: string): Promise<void> {
  const { rows } = await client.query<{ aktiv: boolean }>("SELECT aktiv FROM abwesenheit_grund WHERE schluessel = $1", [schluessel]);
  if (rows.length === 0) throw new BadRequestException("Unbekannter Abwesenheitsgrund.");
  if (!rows[0].aktiv) throw new BadRequestException("Dieser Abwesenheitsgrund ist ausgeblendet und kann nicht mehr gewählt werden.");
}
