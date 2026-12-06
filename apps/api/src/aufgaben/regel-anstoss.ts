import { Logger } from "@nestjs/common";
import type { DatabaseService } from "../database/database.service";

const log = new Logger("Aufgabenregeln");

/**
 * Nach einem Ereignis (Konto angelegt oder deaktiviert, Formular
 * abgeschlossen, Anwaerter:in angenommen) die Regeln des eigenen Traegers
 * sofort anwenden statt erst im stuendlichen Lauf (Konzept: "Ereignisse
 * werden zusaetzlich direkt beim Speichern ausgewertet").
 *
 * Bewusst in EIGENER Transaktion nach dem Speichern und ohne Fehler nach
 * aussen: das Speichern ist das, was die Person wollte; eine Regel, die
 * dabei scheitert, darf es nicht rueckgaengig machen. Der stuendliche Lauf
 * holt es nach.
 */
export async function regelnAnstossen(db: DatabaseService): Promise<void> {
  try {
    await db.withTenant((client) => client.query("SELECT aufgabe_regeln_eigener_mandant()"));
  } catch (err) {
    log.error(`Aufgabenregeln nach Ereignis fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`);
  }
}
