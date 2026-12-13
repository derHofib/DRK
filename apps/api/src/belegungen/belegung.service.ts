import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import { DatabaseService } from "../database/database.service";
import { requireTenantContext } from "../common/tenant-context";
import { ermittleErlaubteStandortIds, klientIstArchiviert } from "../common/standort-restriction";
import { isPgError } from "../common/pg-error";
import { regelnAnstossen } from "../aufgaben/regel-anstoss";
import { RechteService } from "../rechte/rechte.service";

// Postgres-Fehlercode fuer eine verletzte EXCLUDE-Constraint. Kein String,
// der irgendwo geraten ist -- offizieller SQLSTATE-Code, siehe
// https://www.postgresql.org/docs/current/errcodes-appendix.html
// Nach Migration 0032 nur noch fuer belegung_klient_ohne_ueberlappung
// zustaendig -- die Zimmer-Ueberlappung ist kein EXCLUDE-Constraint mehr,
// sondern der Trigger belegung_kapazitaet_pruefen() (naechste Konstante).
const EXCLUSION_VIOLATION = "23P01";

// Custom-SQLSTATE aus belegung_kapazitaet_pruefen() (migrations/0032),
// kein Standard-Code -- siehe dort.
const KAPAZITAET_UEBERSCHRITTEN = "ZA001";

// CHECK-Constraint "auszug IS NULL OR auszug > einzug" (migrations/0010).
// Ohne diese Uebersetzung liefe ein Auszug vor/am Einzugsdatum als
// unbehandelter 500 durch, wie ein realer Systemtest gezeigt hat.
const CHECK_VIOLATION = "23514";

export interface BelegungDto {
  id: string;
  zimmerId: string;
  klientId: string;
  einzug: string;
  auszug: string | null;
  auszugGeplant: string | null;
}

/**
 * Einzug innerhalb einer laufenden Transaktion -- geteilt zwischen
 * einziehen() und dem Anlegen einer Klient:in mit Einzug (klient.service.ts),
 * damit dort Klient:in, Belegung und Kostenuebernahme gemeinsam gelingen
 * oder gemeinsam scheitern. Fehler der Datenbank uebersetzt belegungFehler().
 */
export async function belegungEinfuegen(
  client: PoolClient,
  ctx: { mandantId: string; benutzerId: string },
  input: { zimmerId: string; klientId: string; einzug: string }
): Promise<BelegungDto> {
  const erlaubteStandorte = await ermittleErlaubteStandortIds(client, ctx.benutzerId);
  if (erlaubteStandorte) {
    const { rows: zimmerRows } = await client.query("SELECT standort_id FROM zimmer WHERE id = $1", [input.zimmerId]);
    if (zimmerRows.length === 0 || !erlaubteStandorte.includes(zimmerRows[0].standort_id)) {
      throw new NotFoundException("Zimmer nicht gefunden.");
    }
  }
  const { rows } = await client.query(
    `INSERT INTO belegung (mandant_id, zimmer_id, klient_id, einzug, gebucht_von)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, zimmer_id, klient_id, einzug, auszug, auszug_geplant`,
    [ctx.mandantId, input.zimmerId, input.klientId, input.einzug, ctx.benutzerId]
  );
  return zuDto(rows[0]);
}

/** Die zwei erwarteten Ablehnungen der Datenbank als 409, alles andere unveraendert. */
export function belegungFehler(err: unknown): unknown {
  if (isPgError(err) && err.code === KAPAZITAET_UEBERSCHRITTEN) {
    return new ConflictException("Dieses Zimmer hat im gewählten Zeitraum keine freien Plätze mehr.");
  }
  if (isPgError(err) && err.code === EXCLUSION_VIOLATION) {
    return new ConflictException("Dieser Klient ist im gewählten Zeitraum bereits einem anderen Zimmer zugeordnet.");
  }
  return err;
}

@Injectable()
export class BelegungService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService
  ) {}

  /** Ein-, Auszug und ihre Korrekturen haengen alle an zimmer.belegen. */
  private darfBelegen(): Promise<void> {
    return this.rechte.verlange("zimmer", "belegen", "Ein- und Auszüge darf nur eintragen, wer Zimmer belegen darf.");
  }

  /**
   * Kein Kapazitaets-/Ueberlappungs-Check im Anwendungscode -- der waere
   * unter gleichzeitigen Anfragen eine Race Condition (zwei Requests lesen
   * "noch ein Platz frei", bevor einer schreibt). Die Datenbank lehnt
   * stattdessen ab: der Trigger belegung_kapazitaet_pruefen() fuer die
   * Zimmerkapazitaet, der EXCLUDE-Constraint belegung_klient_ohne_
   * ueberlappung fuer die zweite Garantie (siehe migrations/0010 und
   * 0032). Dieser Code uebersetzt genau diese zwei Fehlercodes in ein 409
   * -- alles andere laeuft als 500 durch, wie es sich fuer einen
   * unerwarteten Fehler gehoert.
   */
  async einziehen(input: { zimmerId: string; klientId: string; einzug: string }): Promise<BelegungDto> {
    await this.darfBelegen();
    const { mandantId, benutzerId } = requireTenantContext();
    try {
      const ergebnis = await this.db.withTenant(async (client) => {
        if (await klientIstArchiviert(client, input.klientId)) {
          throw new BadRequestException("Dieser Klient ist archiviert und kann nicht mehr bearbeitet werden.");
        }
        return belegungEinfuegen(client, { mandantId, benutzerId }, input);
      });
      // Aufgabenregeln sofort, nicht erst im stuendlichen Lauf (regel-anstoss.ts).
      await regelnAnstossen(this.db);
      return ergebnis;
    } catch (err) {
      throw belegungFehler(err);
    }
  }

  async ausziehen(id: string, auszug: string): Promise<BelegungDto> {
    await this.darfBelegen();
    const { benutzerId } = requireTenantContext();
    try {
      const ergebnis = await this.db.withTenant(async (client) => {
        const erlaubteStandorte = await ermittleErlaubteStandortIds(client, benutzerId);
        const { rows: belegungRows } = await client.query(
          "SELECT z.standort_id, b.klient_id FROM belegung b JOIN zimmer z ON z.id = b.zimmer_id WHERE b.id = $1",
          [id]
        );
        if (belegungRows.length === 0) {
          throw new NotFoundException("Keine offene Belegung mit dieser ID gefunden.");
        }
        if (erlaubteStandorte && !erlaubteStandorte.includes(belegungRows[0].standort_id)) {
          throw new NotFoundException("Keine offene Belegung mit dieser ID gefunden.");
        }
        if (await klientIstArchiviert(client, belegungRows[0].klient_id)) {
          throw new BadRequestException("Dieser Klient ist archiviert und kann nicht mehr bearbeitet werden.");
        }

        const { rows } = await client.query(
          `UPDATE belegung SET auszug = $1
           WHERE id = $2 AND auszug IS NULL
           RETURNING id, zimmer_id, klient_id, einzug, auszug, auszug_geplant`,
          [auszug, id]
        );
        if (rows.length === 0) {
          throw new NotFoundException("Keine offene Belegung mit dieser ID gefunden.");
        }
        return zuDto(rows[0]);
      });
      // Aufgabenregeln sofort, nicht erst im stuendlichen Lauf (regel-anstoss.ts).
      await regelnAnstossen(this.db);
      return ergebnis;
    } catch (err) {
      if (isPgError(err) && err.code === CHECK_VIOLATION) {
        throw new BadRequestException("Das Auszugsdatum muss nach dem Einzugsdatum liegen.");
      }
      throw err;
    }
  }

  /**
   * Nachtraegliche Korrektur, falls sich ein Einzug oder Auszug verzoegert
   * -- anders als ausziehen() (einmaliger Weg fuer den haeufigen Fall "jetzt
   * ausziehen") immer BEIDE Felder, damit nie unklar ist, ob ein fehlendes
   * Feld "unveraendert lassen" oder "auf null setzen" bedeutet. Offen fuer
   * alle Rollen -- wie einziehen()/ausziehen() schon heute (operatives
   * Tagesgeschaeft, siehe Kommentar in zimmer.service.ts).
   */
  async bearbeiten(id: string, input: { einzug: string; auszug: string | null }): Promise<BelegungDto> {
    await this.darfBelegen();
    const { benutzerId } = requireTenantContext();
    try {
      const ergebnis = await this.db.withTenant(async (client) => {
        const erlaubteStandorte = await ermittleErlaubteStandortIds(client, benutzerId);
        const { rows: belegungRows } = await client.query(
          "SELECT z.standort_id, b.klient_id FROM belegung b JOIN zimmer z ON z.id = b.zimmer_id WHERE b.id = $1",
          [id]
        );
        if (belegungRows.length === 0) {
          throw new NotFoundException("Belegung nicht gefunden.");
        }
        if (erlaubteStandorte && !erlaubteStandorte.includes(belegungRows[0].standort_id)) {
          throw new NotFoundException("Belegung nicht gefunden.");
        }
        if (await klientIstArchiviert(client, belegungRows[0].klient_id)) {
          throw new BadRequestException("Dieser Klient ist archiviert und kann nicht mehr bearbeitet werden.");
        }

        const { rows } = await client.query(
          `UPDATE belegung SET einzug = $1, auszug = $2
           WHERE id = $3
           RETURNING id, zimmer_id, klient_id, einzug, auszug, auszug_geplant`,
          [input.einzug, input.auszug, id]
        );
        return zuDto(rows[0]);
      });
      // Aufgabenregeln sofort, nicht erst im stuendlichen Lauf (regel-anstoss.ts).
      await regelnAnstossen(this.db);
      return ergebnis;
    } catch (err) {
      if (isPgError(err) && err.code === KAPAZITAET_UEBERSCHRITTEN) {
        throw new ConflictException("Dieses Zimmer hat im gewählten Zeitraum keine freien Plätze mehr.");
      }
      if (isPgError(err) && err.code === EXCLUSION_VIOLATION) {
        throw new ConflictException("Dieser Klient ist im gewählten Zeitraum bereits einem anderen Zimmer zugeordnet.");
      }
      if (isPgError(err) && err.code === CHECK_VIOLATION) {
        throw new BadRequestException("Das Auszugsdatum muss nach dem Einzugsdatum liegen.");
      }
      throw err;
    }
  }

  /**
   * "Auszug geplant am" (0097): nur eine Planung, kein Auszug -- belegung.auszug
   * bleibt unberuehrt, die Person wohnt bis dahin ganz normal. Offen fuer
   * dieselben Personen wie ausziehen() (operatives Tagesgeschaeft).
   *
   * Danach laufen die Aufgabenregeln des eigenen Traegers sofort: wer den
   * Auszug kurzfristig eintraegt, soll die Aufgabe jetzt sehen, nicht erst
   * beim naechsten stuendlichen Lauf. Zurueckgenommen (null) laesst offene
   * Aufgaben dazu entfallen. Seit dem Sofort-Anstoss fuer alle Stichtage in
   * eigener Transaktion nach dem Speichern (vorher darin: eine scheiternde
   * Regel haette die Planung zurueckgenommen).
   */
  async auszugPlanen(id: string, auszugGeplant: string | null): Promise<BelegungDto> {
    await this.darfBelegen();
    const { benutzerId } = requireTenantContext();
    try {
      const ergebnis = await this.db.withTenant(async (client) => {
        const erlaubteStandorte = await ermittleErlaubteStandortIds(client, benutzerId);
        const { rows: belegungRows } = await client.query(
          "SELECT z.standort_id, b.klient_id FROM belegung b JOIN zimmer z ON z.id = b.zimmer_id WHERE b.id = $1",
          [id]
        );
        if (belegungRows.length === 0 || (erlaubteStandorte && !erlaubteStandorte.includes(belegungRows[0].standort_id))) {
          throw new NotFoundException("Belegung nicht gefunden.");
        }
        if (await klientIstArchiviert(client, belegungRows[0].klient_id)) {
          throw new BadRequestException("Dieser Klient ist archiviert und kann nicht mehr bearbeitet werden.");
        }
        // Nur fuer eine laufende oder kuenftige Belegung: nach dem echten
        // Auszug gibt es nichts mehr zu planen.
        const { rows } = await client.query(
          `UPDATE belegung SET auszug_geplant = $1
           WHERE id = $2 AND (auszug IS NULL OR auszug > CURRENT_DATE)
           RETURNING id, zimmer_id, klient_id, einzug, auszug, auszug_geplant`,
          [auszugGeplant, id]
        );
        if (rows.length === 0) throw new ConflictException("Diese Belegung ist schon beendet.");
        return zuDto(rows[0]);
      });
      // Aufgabenregeln sofort, nicht erst im stuendlichen Lauf (regel-anstoss.ts).
      await regelnAnstossen(this.db);
      return ergebnis;
    } catch (err) {
      if (isPgError(err) && err.code === CHECK_VIOLATION) {
        throw new BadRequestException("Der geplante Auszug muss nach dem Einzug liegen.");
      }
      throw err;
    }
  }
}

function zuDto(r: any): BelegungDto {
  return {
    id: r.id,
    zimmerId: r.zimmer_id,
    klientId: r.klient_id,
    einzug: r.einzug,
    auszug: r.auszug,
    auszugGeplant: r.auszug_geplant ?? null,
  };
}
