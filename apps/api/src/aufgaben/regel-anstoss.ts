import { Logger } from "@nestjs/common";
import type { DatabaseService } from "../database/database.service";

const log = new Logger("Aufgabenregeln");

/**
 * Nach einem Ereignis (Konto angelegt oder deaktiviert, Formular
 * abgeschlossen, Anwaerter:in angenommen) die Regeln des eigenen Traegers
 * sofort anwenden statt erst im stuendlichen Lauf (Konzept: "Ereignisse
 * werden zusaetzlich direkt beim Speichern ausgewertet").
 *
 * Seit Dezember 2026 genauso fuer Frist-Stichtage und alles, was den
 * Empfaenger bestimmt: wer einen Stichtag anlegt, verschiebt oder entfernt
 * (Belegung, Kostenuebernahme, Hilfeplan und Ziele, Vereinbarung,
 * Auszahlungsregel, Vertretung) oder die Bezugsbetreuung aendert, ruft das
 * hier danach auf. Anlass: eine Regel "Einzug, 1 Monat vor", die VOR den
 * Belegungen eingeschaltet wurde, legte bis zum naechsten stuendlichen Lauf
 * nichts an -- fuer die Nutzer:innen sah die Regel kaputt aus. Auch das
 * Archivieren und Aktivieren (Klient:in, Einrichtung) stoesst an, weil die
 * Faelle daran haengen. Wer eine neue Schreibstelle fuer Daten baut, die
 * aufgabe_ausloeser_faelle() liest (Migration 0098), ruft das hier ebenfalls auf.
 * Die Ueberwachungen (kein Tagesbericht, Beleg fehlt, ...) zaehlen in Tagen;
 * fuer sie genuegt der stuendliche Lauf, der als Netz bestehen bleibt.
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
