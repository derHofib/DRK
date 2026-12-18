import { BadRequestException, ForbiddenException } from "@nestjs/common";
import type { Request } from "express";
import { tenantContextStorage } from "../common/tenant-context";
import { DatabaseService } from "../database/database.service";
import { RechteService } from "../rechte/rechte.service";
import type { JwtPayload } from "./auth.guard";

export const ANZEIGEN_ALS_HEADER = "x-anzeigen-als";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Lesende Methoden -- alles andere wird im Modus abgewiesen. */
const NUR_LESEN = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Modus "Anzeigen als" (Admin-Konsole, Wunsch Dennis 18.12.2026): hecaso
 * so sehen, wie ein Account-Typ es sieht. Die Web-App schickt dafuer den
 * Header X-Anzeigen-Als mit der Account-Typ-Id; ab hier gelten in
 * RechteService und in der Standort-Sicht (Migration 0114) die Rechte und
 * die Reichweite dieses Typs statt der eigenen.
 *
 * Bedingungen, alle serverseitig, weil der Header frei setzbar ist:
 *  1. Nur wer selbst Rechte vergeben darf (organigramm.manage-permissions).
 *     Wer das darf, kann sich jeden Typ ohnehin selbst zuweisen -- der
 *     Modus eroeffnet also keinen Zugriff, den diese Person nicht schon hat.
 *  2. Ein Vollzugriff-Typ nur fuer Vollzugriff-Konten. Sonst saehe eine
 *     Leitung mit Rechte-Recht ueber den Modus alle Standorte, obwohl ihr
 *     selbst (siehe benutzer.service.ts, Vollzugriff-Schutz) gerade das
 *     verwehrt ist.
 *  3. Der Typ gehoert zum eigenen Traeger (RLS auf account_typ).
 *  4. Nichts wird gespeichert: jede nicht lesende Anfrage endet mit 403.
 *     Ein Klick im Modus soll nie unter falscher Flagge Daten aendern --
 *     und ein Eintrag im Verlauf haette den echten Namen, aber die Rechte
 *     eines anderen Typs.
 *
 * Gibt die gepruefte Id zurueck oder undefined ohne Header.
 */
export async function anzeigenAlsPruefen(request: Request, payload: JwtPayload, db: DatabaseService): Promise<string | undefined> {
  const roh = request.headers[ANZEIGEN_ALS_HEADER];
  if (roh === undefined || roh === "") return undefined;
  const id = Array.isArray(roh) ? roh[0] : roh;
  if (!UUID.test(id)) throw new BadRequestException("Ungültiger Account-Typ für „Anzeigen als“.");

  // Eigene Instanz statt Injektion: AuthGuard wird in fast jedem Modul
  // benutzt, RechteService braucht aber nur die Datenbank. So muss nicht
  // jedes Modul RechteModule importieren.
  const rechte = new RechteService(db);
  const echt = { mandantId: payload.mandantId, benutzerId: payload.sub };
  const erlaubt = await tenantContextStorage.run(echt, async () => {
    if (!(await rechte.hatRecht("organigramm", "manage-permissions"))) return "kein-recht";
    return db.withTenant(async (client) => {
      const { rows } = await client.query<{ ist_vollzugriff: boolean }>("SELECT ist_vollzugriff FROM account_typ WHERE id = $1", [id]);
      if (rows.length === 0) return "unbekannt";
      if (rows[0].ist_vollzugriff && !(await rechte.istVollzugriff(client, payload.sub))) return "vollzugriff";
      return "ok";
    });
  });
  if (erlaubt === "kein-recht") throw new ForbiddenException("„Anzeigen als“ dürfen nur Konten, die Rechte vergeben dürfen.");
  if (erlaubt === "unbekannt") throw new ForbiddenException("Diesen Account-Typ gibt es bei diesem Träger nicht.");
  if (erlaubt === "vollzugriff") throw new ForbiddenException("Einen Typ mit Vollzugriff dürfen nur Konten mit Vollzugriff anzeigen.");

  if (!NUR_LESEN.has(request.method.toUpperCase())) {
    throw new ForbiddenException("Im Modus „Anzeigen als“ wird nichts gespeichert. Beende den Modus oben über das X.");
  }
  return id;
}
