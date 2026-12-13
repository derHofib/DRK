import type { Client } from "pg";
import request from "supertest";

/**
 * Konto ueber POST /benutzer anlegen und die Einladung gleich annehmen (seit
 * Migration 0105 gibt es kein Initialpasswort mehr). Fuer Specs, die danach
 * mit dem Konto einloggen wollen. Laeuft ueber den echten Annehmen-Endpunkt,
 * nicht ueber ein SQL-Update am Passwort; die 2FA-Pflicht des Testtraegers
 * wird dafuer abgeschaltet, sonst muesste jedes spaetere Login einen Code
 * liefern (die Pflicht selbst prueft benutzer-einladung.e2e-spec.ts).
 */
export async function anlegenUndAnnehmen(
  http: Parameters<typeof request>[0],
  admin: Client,
  token: string,
  daten: Record<string, unknown>,
  passwort?: string
): Promise<{ status: number; body: { id: string; [k: string]: unknown } }> {
  const res = await request(http).post("/benutzer").set("Authorization", `Bearer ${token}`).send(daten);
  if (res.status !== 201) return { status: res.status, body: res.body };
  await admin.query(
    "UPDATE mandant SET einladung_2fa_pflicht = false WHERE id = (SELECT mandant_id FROM benutzer WHERE id = $1)",
    [res.body.id]
  );
  const angenommen = await request(http)
    .post("/auth/einladung/annehmen")
    .send({ token: res.body.einladung.token, neuesPasswort: passwort ?? daten.passwort });
  if (angenommen.status !== 201) throw new Error(`Einladung annehmen: ${angenommen.status} ${JSON.stringify(angenommen.body)}`);
  return { status: res.status, body: res.body };
}
