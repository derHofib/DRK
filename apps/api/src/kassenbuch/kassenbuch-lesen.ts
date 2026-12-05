import { PoolClient } from "pg";
import type { AuszahlungsplanTeilDto, SpartopfAntragDto } from "@zimmerakte/shared";
import { requireTenantContext } from "../common/tenant-context";
import { ermittleErlaubteStandortIds, klientStandortBedingung } from "../common/standort-restriction";
import type { RechteService } from "../rechte/rechte.service";

/**
 * Lesehelfer, die Kassenbuch-Service und Erweiterungs-Service beide brauchen
 * (Ueberblick, HZL-Woche, Konto der Person). Eigene Datei, damit es keinen
 * Kreis zwischen den beiden Services gibt.
 */

/** Auszahlungsplaene je Klient:in, in Positionsreihenfolge. */
export async function auszahlungsplaeneLesen(client: PoolClient, klientIds: string[]): Promise<Map<string, AuszahlungsplanTeilDto[]>> {
  const map = new Map<string, AuszahlungsplanTeilDto[]>();
  if (klientIds.length === 0) return map;
  const { rows } = await client.query(
    `SELECT p.klient_id, p.typ_id, t.bezeichnung, p.zweck, p.betrag_cent, t.spartopf, t.ist_hzl
     FROM klient_auszahlungsplan p JOIN kassenbuchung_typ t ON t.id = p.typ_id
     WHERE p.klient_id = ANY($1) AND t.aktiv
     ORDER BY p.klient_id, p.position`,
    [klientIds]
  );
  for (const r of rows) {
    const liste = map.get(r.klient_id) ?? [];
    liste.push({
      typId: r.typ_id,
      typBezeichnung: r.bezeichnung,
      zweck: r.zweck,
      betragCent: r.betrag_cent,
      spartopfRolle: r.spartopf,
      istHzl: r.ist_hzl,
    });
    map.set(r.klient_id, liste);
  }
  return map;
}

/**
 * Spartopf-Antraege, die die Person sehen darf (Klient:in sichtbar).
 * `nurOffene`: nur die, ueber die sie selbst entscheiden darf ("Wartet auf Sie").
 */
export async function spartopfAntraegeLesen(
  client: PoolClient,
  benutzerId: string,
  rechte: RechteService,
  opt: { nurOffene?: boolean; klientId?: string; id?: string }
): Promise<SpartopfAntragDto[]> {
  const darfFreigeben = await rechte.hatRecht("kassenbuch", "spartopf-freigeben");
  if (opt.nurOffene && !darfFreigeben) return [];
  const params: unknown[] = [];
  const erlaubte = await ermittleErlaubteStandortIds(client, benutzerId);
  const bed = [klientStandortBedingung(erlaubte, "k", params)];
  if (opt.nurOffene) {
    params.push(benutzerId);
    bed.push(`a.status = 'beantragt' AND a.beantragt_von <> $${params.length}`);
  }
  if (opt.klientId) {
    params.push(opt.klientId);
    bed.push(`a.klient_id = $${params.length}`);
  }
  if (opt.id) {
    params.push(opt.id);
    bed.push(`a.id = $${params.length}`);
  }
  const { rows } = await client.query(
    `SELECT a.*, k.vorname, k.nachname, bv.name AS beantragt_von_name, ev.name AS entschieden_von_name
     FROM spartopf_antrag a
     JOIN klient k ON k.id = a.klient_id
     LEFT JOIN benutzer bv ON bv.id = a.beantragt_von
     LEFT JOIN benutzer ev ON ev.id = a.entschieden_von
     WHERE ${bed.join(" AND ")}
     ORDER BY a.beantragt_am DESC`,
    params
  );
  const { benutzerId: ich } = requireTenantContext();
  return rows.map((r) => ({
    id: r.id,
    klientId: r.klient_id,
    klientName: `${r.vorname} ${r.nachname}`,
    betragCent: r.betrag_cent,
    anschaffung: r.anschaffung,
    zahlungsweg: r.zahlungsweg,
    status: r.status,
    beantragtVonName: r.beantragt_von_name,
    beantragtAm: r.beantragt_am,
    entschiedenVonName: r.entschieden_von_name,
    entschiedenAm: r.entschieden_am,
    ablehnungGrund: r.ablehnung_grund,
    kassenbuchungId: r.kassenbuchung_id,
    darfEntscheiden: darfFreigeben && r.status === "beantragt" && r.beantragt_von !== ich,
  }));
}
