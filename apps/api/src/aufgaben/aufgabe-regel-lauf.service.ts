import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { DatabaseService } from "../database/database.service";

// Stuendlich wie die Kostenuebernahme-Erinnerung: der Lauf ist idempotent
// (ein Fall je Regel, UNIQUE), ein Lauf zu viel legt nichts doppelt an.
const INTERVALL_MS = 60 * 60 * 1000;
const ERSTER_LAUF_MS = 2 * 60 * 1000;

export interface RegelLaufErgebnis {
  mandantId: string;
  aufgaben: number;
}

/**
 * Wendet die Aufgabenregeln aller Traeger an (migrations/0097). Hintergrund-
 * lauf ohne anfragende Person: er ruft nur die parameterlose SECURITY-
 * DEFINER-Funktion auf; was angelegt wird, entscheidet die Datenbank.
 */
@Injectable()
export class AufgabeRegelLaufService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(AufgabeRegelLaufService.name);
  private timer: NodeJS.Timeout[] = [];

  constructor(private readonly db: DatabaseService) {}

  onApplicationBootstrap() {
    // In Tests nicht: die Specs rufen anwenden() gezielt selbst auf.
    if (process.env.NODE_ENV === "test" || process.env.AUFGABE_REGELN_AUTOMATISCH === "aus") return;
    this.timer.push(setTimeout(() => void this.sicherAnwenden(), ERSTER_LAUF_MS));
    this.timer.push(setInterval(() => void this.sicherAnwenden(), INTERVALL_MS));
  }

  onModuleDestroy() {
    for (const t of this.timer) clearTimeout(t);
    this.timer = [];
  }

  async anwenden(): Promise<RegelLaufErgebnis[]> {
    return this.db.withoutTenant(async (client) => {
      const { rows } = await client.query<{ mandant_id: string; aufgaben: string }>(
        "SELECT mandant_id, aufgaben FROM aufgabe_regeln_anwenden()"
      );
      return rows.map((r) => ({ mandantId: r.mandant_id, aufgaben: Number(r.aufgaben) }));
    });
  }

  private async sicherAnwenden() {
    try {
      // Nur Anzahlen ins Log, nie Personen.
      for (const e of await this.anwenden()) {
        if (e.aufgaben > 0) this.log.log(`Aufgabenregeln: Mandant ${e.mandantId}: ${e.aufgaben} Aufgaben angelegt.`);
      }
    } catch (err) {
      this.log.error(`Lauf der Aufgabenregeln fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
