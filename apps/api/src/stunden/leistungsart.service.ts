import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import type { LeistungsartAendernEingabe, LeistungsartDto, LeistungsartEingabe } from "@zimmerakte/shared";
import { DatabaseService } from "../database/database.service";
import { requireTenantContext } from "../common/tenant-context";
import { isPgError } from "../common/pg-error";
import { RechteService } from "../rechte/rechte.service";
import { neuerSchluessel } from "../kalender/abwesenheit-grund.service";

const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";
const GESPERRT = "ZA006";
const BENUTZT = "ZA007";

interface ArtZeile {
  id: string;
  schluessel: string;
  bezeichnung: string;
  gesperrt: boolean;
  aktiv: boolean;
  reihenfolge: number;
  benutzt: boolean;
}

// benutzt = Stunden darauf gebucht, auch stornierte: die stornierte Zeile
// steht weiter im Nachweis und traegt dieselbe Bezeichnung. Gleiche
// Bedingung wie im Trigger (0092).
const SPALTEN = `l.id, l.schluessel, l.bezeichnung, l.gesperrt, l.aktiv, l.reihenfolge,
  EXISTS (SELECT 1 FROM stundenbuchung s WHERE s.leistungsart = l.schluessel) AS benutzt`;

function uebersetze(err: unknown): never {
  if (isPgError(err)) {
    if (err.code === UNIQUE_VIOLATION) throw new ConflictException("Eine Leistungsart mit dieser Bezeichnung gibt es schon.");
    if (err.code === GESPERRT) throw new BadRequestException("Diese Leistungsart ist gesperrt.");
    if (err.code === BENUTZT) {
      throw new ConflictException(
        "Auf diese Leistungsart sind schon Stunden gebucht. Die Bezeichnung bleibt, weil sie auf den Leistungsnachweisen steht. Blende sie aus und lege eine neue an."
      );
    }
    if (err.code === FOREIGN_KEY_VIOLATION) {
      throw new ConflictException("Diese Leistungsart steckt schon in Buchungen, Terminen oder Termintypen. Blende sie stattdessen aus.");
    }
  }
  throw err;
}

/**
 * Leistungsarten des Traegers (migrations/0092). Lesen darf jede:r
 * Mitarbeitende (Buchungsformular, Termin-Dialog). Schreiben verlangt
 * stunden.einstellungen-verwalten -- wer festlegt, wie Kalenderstunden
 * gebucht werden, legt auch fest, unter welchen Arten.
 */
@Injectable()
export class LeistungsartService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService
  ) {}

  async liste(): Promise<LeistungsartDto[]> {
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<ArtZeile>(`SELECT ${SPALTEN} FROM leistungsart l ORDER BY l.reihenfolge, l.bezeichnung`);
      return rows;
    });
  }

  async anlegen(eingabe: LeistungsartEingabe): Promise<LeistungsartDto> {
    const ctx = requireTenantContext();
    await this.verlangeRecht();
    try {
      return await this.db.withTenant(async (client) => {
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO leistungsart (mandant_id, schluessel, bezeichnung, reihenfolge)
           VALUES ($1, $2, $3, (SELECT COALESCE(max(reihenfolge), -1) + 1 FROM leistungsart))
           RETURNING id`,
          [ctx.mandantId, neuerSchluessel(), eingabe.bezeichnung.trim()]
        );
        return ladeArt(client, rows[0].id);
      });
    } catch (err) {
      uebersetze(err);
    }
  }

  async aendern(id: string, eingabe: LeistungsartAendernEingabe): Promise<LeistungsartDto> {
    await this.verlangeRecht();
    try {
      return await this.db.withTenant(async (client) => {
        const alt = await ladeArt(client, id);
        const bezeichnung = eingabe.bezeichnung !== undefined ? eingabe.bezeichnung.trim() : alt.bezeichnung;
        const aktiv = eingabe.aktiv ?? alt.aktiv;
        if (alt.gesperrt && (bezeichnung !== alt.bezeichnung || aktiv !== alt.aktiv)) {
          throw new BadRequestException(`„${alt.bezeichnung}“ ist gesperrt: die automatische Leistungsart der Kalenderbuchungen zeigt darauf.`);
        }
        await client.query("UPDATE leistungsart SET bezeichnung = $2, aktiv = $3 WHERE id = $1", [id, bezeichnung, aktiv]);
        return ladeArt(client, id);
      });
    } catch (err) {
      uebersetze(err);
    }
  }

  async reihenfolge(ids: string[]): Promise<LeistungsartDto[]> {
    await this.verlangeRecht();
    await this.db.withTenant(async (client) => {
      const { rows } = await client.query<{ id: string }>("SELECT id FROM leistungsart");
      const vorhanden = new Set(rows.map((r) => r.id));
      if (ids.length !== vorhanden.size || new Set(ids).size !== ids.length || !ids.every((i) => vorhanden.has(i))) {
        throw new BadRequestException("Die Reihenfolge muss jede Leistungsart genau einmal enthalten.");
      }
      for (const [i, artId] of ids.entries()) {
        await client.query("UPDATE leistungsart SET reihenfolge = $2 WHERE id = $1", [artId, i]);
      }
    });
    return this.liste();
  }

  async loeschen(id: string): Promise<void> {
    await this.verlangeRecht();
    try {
      await this.db.withTenant(async (client) => {
        const alt = await ladeArt(client, id);
        if (alt.gesperrt) throw new BadRequestException(`„${alt.bezeichnung}“ ist gesperrt und kann nicht gelöscht werden.`);
        await client.query("DELETE FROM leistungsart WHERE id = $1", [id]);
      });
    } catch (err) {
      uebersetze(err);
    }
  }

  private async verlangeRecht(): Promise<void> {
    if (!(await this.rechte.hatRecht("stunden", "einstellungen-verwalten"))) {
      throw new ForbiddenException("Leistungsarten verwalten darf nur, wer das Recht dazu hat.");
    }
  }
}

async function ladeArt(client: PoolClient, id: string): Promise<LeistungsartDto> {
  const { rows } = await client.query<ArtZeile>(`SELECT ${SPALTEN} FROM leistungsart l WHERE l.id = $1`, [id]);
  if (rows.length === 0) throw new NotFoundException("Leistungsart nicht gefunden.");
  return rows[0];
}

/**
 * Fuer Buchung, Termin und Termintyp: eine NEU gewaehlte Leistungsart muss
 * eingeblendet sein. Wer eine schon gesetzte behaelt, wird nicht geprueft
 * (der Aufrufer ruft das nur bei Wechsel) -- Ausblenden soll nichts
 * Bestehendes kaputt machen.
 */
export async function waehlbareLeistungsart(client: PoolClient, schluessel: string): Promise<void> {
  const { rows } = await client.query<{ aktiv: boolean }>("SELECT aktiv FROM leistungsart WHERE schluessel = $1", [schluessel]);
  if (rows.length === 0) throw new BadRequestException("Unbekannte Leistungsart.");
  if (!rows[0].aktiv) throw new BadRequestException("Diese Leistungsart ist ausgeblendet und kann nicht mehr gewählt werden.");
}
