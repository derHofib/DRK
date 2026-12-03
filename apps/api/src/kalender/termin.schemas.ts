import { z } from "zod";

/**
 * Schluessel einer Leistungsart des Traegers (migrations/0092). Ob es ihn
 * gibt und ob er eingeblendet ist, prueft der Service gegen die Liste
 * (waehlbareLeistungsart) -- hier nur die Form, damit Unsinn ein 400 wird
 * und nicht erst am Fremdschluessel scheitert.
 */
export const leistungsartSchema = z.string().regex(/^[a-z][a-z0-9-]{1,39}$/, "Unbekannte Leistungsart.");


export const terminTeilnehmerSchema = z.union([
  z.object({ benutzerId: z.uuid() }).strict(),
  z.object({ klientId: z.uuid() }).strict(),
]);

// Zeitformat (Datum bei ganztaegig, sonst Zeitpunkt mit Zeitzone) haengt von
// ganztaegig ab und wird deshalb im Service geprueft, nicht hier.
export const terminAnlegenSchema = z.object({
  titel: z.string().trim().min(1, "Titel darf nicht leer sein.").max(200, "Titel ist zu lang (höchstens 200 Zeichen)."),
  beschreibung: z.string().max(5000, "Beschreibung ist zu lang.").nullable().optional(),
  ort: z.string().max(300, "Ort ist zu lang.").nullable().optional(),
  beginn: z.string(),
  ende: z.string(),
  ganztaegig: z.boolean().optional(),
  typId: z.uuid("Unbekannter Termintyp.").optional(),
  teilnehmer: z.array(terminTeilnehmerSchema).optional(),
  // Stunden aus dem Kalender (migrations/0080); ob der Termin dafuer taugt,
  // prueft der Service (haengt an ganztaegig, Dauer und Teilnehmenden).
  stundenErfassen: z.boolean().optional(),
  stundenLeistungsart: leistungsartSchema.nullable().optional(),
});
