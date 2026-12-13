import { ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import type { KlientVorlageDto, KlientVorlageEingabe, KlientVorlageFormularWahlDto, KlientVorlageZusatzfeld } from "@zimmerakte/shared";
import { DatabaseService } from "../database/database.service";
import { requireTenantContext } from "../common/tenant-context";
import { isPgError } from "../common/pg-error";
import { RechteService } from "../rechte/rechte.service";

const AUSWAHL = `
  SELECT v.id, v.bezeichnung, v.standort_id, s.name AS standort_name, v.amt_id, a.bezeichnung AS amt_bezeichnung,
    v.betreuungsstunden, v.hzl_rhythmus, v.hzl_auszahlungsart, v.ku_ab_einzug, v.zusatzfelder,
    COALESCE((
      SELECT json_agg(json_build_object('id', f.id, 'name', f.name) ORDER BY vf.position, f.name)
      FROM klient_vorlage_formular vf JOIN formular f ON f.id = vf.formular_id
      WHERE vf.vorlage_id = v.id AND f.archiviert_am IS NULL
    ), '[]') AS formulare
  FROM klient_vorlage v
  LEFT JOIN standort s ON s.id = v.standort_id
  LEFT JOIN amt a ON a.id = v.amt_id`;

interface Zeile {
  id: string;
  bezeichnung: string;
  standort_id: string | null;
  standort_name: string | null;
  amt_id: string | null;
  amt_bezeichnung: string | null;
  betreuungsstunden: string | null;
  hzl_rhythmus: KlientVorlageDto["hzlRhythmus"];
  hzl_auszahlungsart: KlientVorlageDto["hzlAuszahlungsart"];
  ku_ab_einzug: boolean;
  zusatzfelder: KlientVorlageZusatzfeld[];
  formulare: { id: string; name: string }[];
}

function zuDto(r: Zeile): KlientVorlageDto {
  return {
    id: r.id,
    bezeichnung: r.bezeichnung,
    standortId: r.standort_id,
    standortName: r.standort_name,
    amtId: r.amt_id,
    amtBezeichnung: r.amt_bezeichnung,
    betreuungsstunden: r.betreuungsstunden,
    hzlRhythmus: r.hzl_rhythmus,
    hzlAuszahlungsart: r.hzl_auszahlungsart,
    kuAbEinzug: r.ku_ab_einzug,
    zusatzfelder: r.zusatzfelder,
    formulare: r.formulare,
  };
}

/**
 * Aufnahme-Vorlagen (migrations/0103). Lesen darf jede:r, die/der hierher
 * kommt -- die Liste steht im Dialog „Neuer Klient“. Ändern nur mit
 * klienten.vorlagen-verwalten.
 */
@Injectable()
export class KlientVorlageService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService
  ) {}

  private async darfVerwalten() {
    if (!(await this.rechte.hatRecht("klienten", "vorlagen-verwalten"))) {
      throw new ForbiddenException("Aufnahme-Vorlagen darf nur ändern, wer das Recht dazu hat.");
    }
  }

  liste(): Promise<KlientVorlageDto[]> {
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<Zeile>(`${AUSWAHL} ORDER BY lower(v.bezeichnung)`);
      return rows.map(zuDto);
    });
  }

  /** Veröffentlichte, nicht stillgelegte Formulare mit Bezug zu einer Klient:in. */
  async formularWahl(): Promise<KlientVorlageFormularWahlDto[]> {
    await this.darfVerwalten();
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<KlientVorlageFormularWahlDto>(
        `SELECT f.id, f.name FROM formular f
         WHERE f.archiviert_am IS NULL
           AND EXISTS (SELECT 1 FROM formular_version v WHERE v.formular_id = f.id AND v.veroeffentlicht_am IS NOT NULL
                       AND v.zuordnung IN ('klient', 'klient_wahlweise'))
         ORDER BY f.name`
      );
      return rows;
    });
  }

  async anlegen(e: KlientVorlageEingabe): Promise<KlientVorlageDto> {
    await this.darfVerwalten();
    const { mandantId, benutzerId } = requireTenantContext();
    return this.schreiben(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO klient_vorlage (mandant_id, bezeichnung, standort_id, amt_id, betreuungsstunden, hzl_rhythmus, hzl_auszahlungsart, ku_ab_einzug, zusatzfelder, erstellt_von)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [mandantId, e.bezeichnung, e.standortId, e.amtId, e.betreuungsstunden, e.hzlRhythmus, e.hzlAuszahlungsart, e.kuAbEinzug, e.zusatzfelder, benutzerId]
      );
      await this.formulareSetzen(client, mandantId, rows[0].id, e.formularIds);
      return rows[0].id;
    });
  }

  async aendern(id: string, e: KlientVorlageEingabe): Promise<KlientVorlageDto> {
    await this.darfVerwalten();
    const { mandantId } = requireTenantContext();
    return this.schreiben(async (client) => {
      const { rowCount } = await client.query(
        `UPDATE klient_vorlage SET bezeichnung = $2, standort_id = $3, amt_id = $4, betreuungsstunden = $5, hzl_rhythmus = $6,
           hzl_auszahlungsart = $7, ku_ab_einzug = $8, zusatzfelder = $9
         WHERE id = $1`,
        [id, e.bezeichnung, e.standortId, e.amtId, e.betreuungsstunden, e.hzlRhythmus, e.hzlAuszahlungsart, e.kuAbEinzug, e.zusatzfelder]
      );
      if (!rowCount) throw new NotFoundException("Vorlage nicht gefunden.");
      await client.query("DELETE FROM klient_vorlage_formular WHERE vorlage_id = $1", [id]);
      await this.formulareSetzen(client, mandantId, id, e.formularIds);
      return id;
    });
  }

  /** Löschen ist harmlos: keine Akte zeigt auf eine Vorlage (siehe 0103). */
  async loeschen(id: string): Promise<{ ok: true }> {
    await this.darfVerwalten();
    return this.db.withTenant(async (client) => {
      const { rowCount } = await client.query("DELETE FROM klient_vorlage WHERE id = $1", [id]);
      if (!rowCount) throw new NotFoundException("Vorlage nicht gefunden.");
      return { ok: true as const };
    });
  }

  private async formulareSetzen(client: PoolClient, mandantId: string, vorlageId: string, formularIds: string[]) {
    for (const [i, fid] of [...new Set(formularIds)].entries()) {
      await client.query("INSERT INTO klient_vorlage_formular (mandant_id, vorlage_id, formular_id, position) VALUES ($1, $2, $3, $4)", [
        mandantId,
        vorlageId,
        fid,
        i + 1,
      ]);
    }
  }

  private async schreiben(f: (client: PoolClient) => Promise<string>): Promise<KlientVorlageDto> {
    try {
      return await this.db.withTenant(async (client) => {
        const id = await f(client);
        const { rows } = await client.query<Zeile>(`${AUSWAHL} WHERE v.id = $1`, [id]);
        return zuDto(rows[0]);
      });
    } catch (err) {
      if (isPgError(err) && err.code === "23505") throw new ConflictException("Eine Vorlage mit diesem Namen gibt es schon.");
      // Fremdschlüssel: Einrichtung, Amt oder Formular gehört nicht zu diesem Träger (oder gibt es nicht).
      if (isPgError(err) && err.code === "23503") throw new NotFoundException("Einrichtung, Amt oder Formular nicht gefunden.");
      throw err;
    }
  }
}
