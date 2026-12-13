import { BadRequestException } from "@nestjs/common";
import type { PoolClient } from "pg";
import { z } from "zod";

/**
 * Wie eine Eingabe auf ein Amt zeigt (migrations/0102): die Oberflaeche
 * schickt amtId aus der Ämterliste. Freitext "amt" bleibt erlaubt, damit
 * Offline-Warteschlangen eines alten App-Stands nicht verloren gehen -- die
 * Datenbank loest ihn ueber amt_aufloesen() auf (gleicher Schluessel oder
 * fruehere Schreibweise, sonst neu).
 */
export const amtFelder = {
  amtId: z.uuid().optional(),
  amt: z.string().trim().min(1).max(200).optional(),
};

export const AMT_FEHLT = "Bitte ein Amt auswählen.";

export function hatAmt(v: { amtId?: string; amt?: string }): boolean {
  return Boolean(v.amtId || v.amt);
}

/**
 * Liefert die amt_id fuer ein INSERT/UPDATE. Ein ausgeblendetes Amt ist fuer
 * neue Eintraege nicht waehlbar; ein zusammengefuehrtes fuehrt zum Ziel (ein
 * Dialog, der vor dem Zusammenfuehren geoeffnet wurde, soll nicht scheitern).
 * Kein WHERE mandant_id: RLS (CLAUDE.md, Regel 2) -- ein fremdes Amt ist hier
 * schlicht "nicht gefunden".
 */
export async function amtIdErmitteln(client: PoolClient, mandantId: string, v: { amtId?: string; amt?: string }): Promise<string> {
  if (v.amtId) {
    let id = v.amtId;
    for (let i = 0; i < 10; i++) {
      const { rows } = await client.query<{ zusammengefuehrt_in: string | null; ausgeblendet_am: string | null }>(
        "SELECT zusammengefuehrt_in, ausgeblendet_am FROM amt WHERE id = $1",
        [id]
      );
      if (rows.length === 0) throw new BadRequestException("Dieses Amt gibt es nicht (mehr).");
      if (rows[0].zusammengefuehrt_in) {
        id = rows[0].zusammengefuehrt_in;
        continue;
      }
      if (rows[0].ausgeblendet_am) throw new BadRequestException("Dieses Amt ist ausgeblendet und für neue Einträge nicht wählbar.");
      return id;
    }
    throw new BadRequestException("Dieses Amt gibt es nicht (mehr).");
  }
  if (v.amt) {
    const { rows } = await client.query<{ id: string }>("SELECT amt_aufloesen($1, $2) AS id", [mandantId, v.amt]);
    return rows[0].id;
  }
  throw new BadRequestException(AMT_FEHLT);
}
