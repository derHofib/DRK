import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import { DatabaseService } from "../database/database.service";
import { RechteService } from "../rechte/rechte.service";
import { amtIdErmitteln, hatAmt } from "../aemter/amt-zuordnung";
import { requireTenantContext } from "../common/tenant-context";
import { klientIstArchiviert, klientIstErlaubt } from "../common/standort-restriction";
import { isPgError } from "../common/pg-error";
import { regelnAnstossen } from "../aufgaben/regel-anstoss";

// SQLSTATE-Codes, siehe
// https://www.postgresql.org/docs/current/errcodes-appendix.html
const EXCLUSION_VIOLATION = "23P01";
// CHECK-Constraint "bis IS NULL OR bis > von" (migrations/0013). Das
// Anlegen prueft dasselbe schon per zod (kostenuebernahme.controller.ts),
// aber beenden() kennt "von" erst nach einem Datenbank-Lookup -- ohne diese
// Uebersetzung liefe ein zu fruehes Enddatum hier als unbehandelter 500
// durch, wie ein realer Systemtest gezeigt hat.
const CHECK_VIOLATION = "23514";

export interface KostenuebernahmeDto {
  id: string;
  klientId: string;
  amt: string;
  amtId: string;
  von: string;
  bis: string | null;
}

/** Kostenuebernahme in einer laufenden Transaktion (geteilt mit dem Anlegen einer Klient:in). */
export async function kostenuebernahmeEinfuegen(
  client: PoolClient,
  ctx: { mandantId: string; benutzerId: string },
  input: { klientId: string; amtId: string; von: string; bis: string | null }
): Promise<string> {
  const { rows } = await client.query(
    `INSERT INTO kostenuebernahme (mandant_id, klient_id, amt_id, von, bis, erstellt_von)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [ctx.mandantId, input.klientId, input.amtId, input.von, input.bis, ctx.benutzerId]
  );
  return rows[0].id;
}

/** Ueberschneidung (EXCLUDE) und bis <= von (CHECK) als lesbare Meldung. */
export function kostenuebernahmeFehler(err: unknown): unknown {
  if (isPgError(err) && err.code === EXCLUSION_VIOLATION) {
    return new ConflictException("Dieser Zeitraum überschneidet sich mit einer bestehenden Kostenübernahme desselben Klienten.");
  }
  return err;
}

@Injectable()
export class KostenuebernahmeService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService
  ) {}

  /** Anlegen und Beenden sind dieselbe Arbeit: die Bewilligung des Amts eintragen. */
  private darfAnlegen(): Promise<void> {
    return this.rechte.verlange("kostenuebernahmen", "anlegen", "Kostenübernahmen darf nur eintragen, wer sie anlegen darf.");
  }

  async findeAlleFuerKlient(klientId: string): Promise<KostenuebernahmeDto[]> {
    const { benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      if (!(await klientIstErlaubt(client, benutzerId, klientId))) return [];
      const { rows } = await client.query(
        `SELECT ${SPALTEN} FROM kostenuebernahme ko JOIN amt a ON a.id = ko.amt_id WHERE ko.klient_id = $1 ORDER BY ko.von DESC`,
        [klientId]
      );
      return rows.map(zuDto);
    });
  }

  /**
   * "bis" ist optional: eine Kostenuebernahme wird ueblicherweise vom Amt
   * von vornherein fuer einen festen Zeitraum bewilligt, nicht nur
   * unbefristet ab "von" -- deshalb laesst sich das Enddatum schon beim
   * Anlegen mitgeben, statt zwingend erst spaeter per beenden() gesetzt zu
   * werden. Offen bleibt weiterhin moeglich (bis = undefined), fuer Faelle,
   * in denen die Bewilligungsdauer noch nicht feststeht.
   *
   * Kein Ueberlappungs-Check im Anwendungscode -- gleiches Prinzip wie bei
   * belegung.service.ts: die EXCLUDE-Constraint auf kostenuebernahme
   * (migrations/0013) ist race-condition-sicher, eine Pruefung hier vorher
   * waere es nicht.
   */
  async anlegen(input: { klientId: string; amtId?: string; amt?: string; von: string; bis?: string }): Promise<KostenuebernahmeDto> {
    await this.darfAnlegen();
    const { mandantId, benutzerId } = requireTenantContext();
    try {
      const ergebnis = await this.db.withTenant(async (client) => {
        if (!(await klientIstErlaubt(client, benutzerId, input.klientId))) {
          throw new NotFoundException("Klient nicht gefunden.");
        }
        if (await klientIstArchiviert(client, input.klientId)) {
          throw new BadRequestException("Dieser Klient ist archiviert und kann nicht mehr bearbeitet werden.");
        }
        // Ohne Angabe gilt das Amt der Klient:in -- der haeufigste Fall.
        const amtId = hatAmt(input)
          ? await amtIdErmitteln(client, mandantId, input)
          : (await client.query("SELECT amt_id FROM klient WHERE id = $1", [input.klientId])).rows[0].amt_id;
        const id = await kostenuebernahmeEinfuegen(client, { mandantId, benutzerId }, { klientId: input.klientId, amtId, von: input.von, bis: input.bis ?? null });
        return einer(client, id);
      });
      // Aufgabenregeln sofort, nicht erst im stuendlichen Lauf (regel-anstoss.ts).
      await regelnAnstossen(this.db);
      return ergebnis;
    } catch (err) {
      throw kostenuebernahmeFehler(err);
    }
  }

  async beenden(id: string, bis: string): Promise<KostenuebernahmeDto> {
    await this.darfAnlegen();
    const { benutzerId } = requireTenantContext();
    try {
      const ergebnis = await this.db.withTenant(async (client) => {
        const { rows: bestehend } = await client.query("SELECT klient_id, von FROM kostenuebernahme WHERE id = $1", [
          id,
        ]);
        if (bestehend.length === 0 || !(await klientIstErlaubt(client, benutzerId, bestehend[0].klient_id))) {
          throw new NotFoundException("Keine offene Kostenübernahme mit dieser ID gefunden.");
        }
        if (await klientIstArchiviert(client, bestehend[0].klient_id)) {
          throw new BadRequestException("Dieser Klient ist archiviert und kann nicht mehr bearbeitet werden.");
        }
        // Derselbe Vergleich wie beim Anlegen (kostenuebernahme.controller.ts),
        // hier aber erst nach diesem Lookup moeglich, weil "von" vorher nicht
        // bekannt ist -- ohne diese Pruefung wuerde die CHECK-Constraint
        // weiter unten den Fehler erst nach dem UPDATE-Versuch melden.
        if (bis <= bestehend[0].von) {
          throw new BadRequestException("Das Enddatum muss nach dem Startdatum liegen.");
        }

        const { rows } = await client.query(
          `UPDATE kostenuebernahme SET bis = $1 WHERE id = $2 AND bis IS NULL
           RETURNING id`,
          [bis, id]
        );
        if (rows.length === 0) {
          throw new NotFoundException("Keine offene Kostenübernahme mit dieser ID gefunden.");
        }
        return einer(client, id);
      });
      // Aufgabenregeln sofort, nicht erst im stuendlichen Lauf (regel-anstoss.ts).
      await regelnAnstossen(this.db);
      return ergebnis;
    } catch (err) {
      if (isPgError(err) && err.code === CHECK_VIOLATION) {
        throw new BadRequestException("Das Enddatum muss nach dem Startdatum liegen.");
      }
      throw err;
    }
  }
}

const SPALTEN = "ko.id, ko.klient_id, a.bezeichnung AS amt, ko.amt_id, ko.von, ko.bis";

async function einer(client: PoolClient, id: string): Promise<KostenuebernahmeDto> {
  const { rows } = await client.query(`SELECT ${SPALTEN} FROM kostenuebernahme ko JOIN amt a ON a.id = ko.amt_id WHERE ko.id = $1`, [id]);
  return zuDto(rows[0]);
}

function zuDto(r: any): KostenuebernahmeDto {
  return { id: r.id, klientId: r.klient_id, amt: r.amt, amtId: r.amt_id, von: r.von, bis: r.bis };
}
