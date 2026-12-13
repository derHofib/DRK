import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import type { MitarbeiterVorlageDto, MitarbeiterVorlageEingabe } from "@zimmerakte/shared";
import { DatabaseService } from "../database/database.service";
import { requireTenantContext } from "../common/tenant-context";
import { isPgError } from "../common/pg-error";
import { RechteService } from "../rechte/rechte.service";
import { AuditService } from "../audit/audit.service";

const UNIQUE_VIOLATION = "23505";
const CHECK_VIOLATION = "23514";
const FK_VIOLATION = "23503";

const SPALTEN = `
  v.id, v.name, v.account_typ_id AS "accountTypId", a.name AS "accountTypName",
  v.arbeitet_an AS "arbeitetAn", v.einheit_id AS "einheitId", u.name AS "einheitName",
  v.wochenminuten, v.minijob, v.jugendlich, v.leitung_darf_rang AS "leitungDarfRang", v.aktiv`;
const VON = `
  FROM mitarbeiter_vorlage v
  LEFT JOIN account_typ a ON a.id = v.account_typ_id
  LEFT JOIN org_unit u ON u.id = v.einheit_id`;

/**
 * Einrichtungen, an denen eine Person laut Rang arbeitet -- dieselbe Regel
 * wie die Spalte „Arbeitet an“ in der Mitarbeitendenliste (Heimat-Einheit
 * einer Linienposition ausser Sammelrang, weitere Einheiten, Einheiten der
 * Besetzung). Bewusst NICHT sichtbare_standorte(): die ist ohne
 * eingeschaltete Standortregel „alles“, und eine Leitung soll ueber eine
 * Vorlage nicht an Einrichtungen vergeben, an denen sie selbst nicht arbeitet.
 */
export async function rangEinrichtungen(client: PoolClient, benutzerId: string): Promise<{ id: string; name: string }[]> {
  const { rows } = await client.query<{ id: string; name: string }>(
    `SELECT DISTINCT u.id, u.name
     FROM org_position_besetzung pb
     JOIN org_position p ON p.id = pb.position_id AND p.aktiv AND p.typ = 'linie'
     CROSS JOIN LATERAL (
       SELECT p.org_unit_id AS id WHERE NOT p.ist_sammelrang
       UNION
       SELECT w.org_unit_id FROM org_position_weitere_einheit w WHERE w.position_id = p.id
       UNION
       SELECT e.org_unit_id FROM org_position_besetzung_einheit e WHERE e.besetzung_id = pb.id
     ) x
     JOIN org_unit u ON u.id = x.id AND u.typ = 'einrichtung' AND u.aktiv
     WHERE pb.benutzer_id = $1
       AND pb.gueltig_ab <= CURRENT_DATE AND (pb.gueltig_bis IS NULL OR pb.gueltig_bis >= CURRENT_DATE)
     ORDER BY u.name`,
    [benutzerId]
  );
  return rows;
}

/**
 * Mitarbeiter-Vorlagen (0107). Pflegen darf nur, wer Raenge vergibt
 * (organigramm.manage-permissions): eine Vorlage mit „Leitung darf Rang
 * benutzen“ ist eine Rechtevergabe auf Vorrat. Lesen darf, wer anlegen darf.
 */
@Injectable()
export class MitarbeiterVorlageService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService,
    private readonly audit: AuditService
  ) {}

  private async nurPflege(): Promise<void> {
    if (!(await this.rechte.hatRecht("organigramm", "manage-permissions"))) {
      throw new ForbiddenException("Mitarbeiter-Vorlagen pflegt, wer Ränge vergeben darf (Geschäftsführung).");
    }
  }

  async liste(mitAusgeblendeten: boolean): Promise<MitarbeiterVorlageDto[]> {
    const [anlegen, pflege] = await Promise.all([
      this.rechte.hatRecht("mitarbeitende", "anlegen"),
      this.rechte.hatRecht("organigramm", "manage-permissions"),
    ]);
    if (!anlegen && !pflege) throw new ForbiddenException("Keine Berechtigung für Mitarbeiter-Vorlagen.");
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<MitarbeiterVorlageDto>(
        `SELECT ${SPALTEN} ${VON} WHERE ($1::boolean OR v.aktiv) ORDER BY v.aktiv DESC, lower(v.name)`,
        [mitAusgeblendeten && pflege]
      );
      return rows;
    });
  }

  async anlegen(e: MitarbeiterVorlageEingabe): Promise<MitarbeiterVorlageDto> {
    await this.nurPflege();
    const ctx = requireTenantContext();
    return this.mitFehlern(() =>
      this.db.withTenant(async (client) => {
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO mitarbeiter_vorlage
             (mandant_id, name, account_typ_id, arbeitet_an, einheit_id, wochenminuten, minijob, jugendlich, leitung_darf_rang, erstellt_von)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
          [ctx.mandantId, e.name.trim(), e.accountTypId, e.arbeitetAn, e.arbeitetAn === "fest" ? e.einheitId : null,
           e.wochenminuten, e.minijob, e.jugendlich, e.leitungDarfRang, ctx.benutzerId]
        );
        const neu = await this.laden(client, rows[0].id);
        await this.audit.protokollieren(client, {
          modul: "mitarbeitende", aktion: "vorlage.anlegen", objektTyp: "mitarbeiter_vorlage", objektId: neu.id, nachher: neu,
        });
        return neu;
      })
    );
  }

  async aendern(id: string, e: MitarbeiterVorlageEingabe): Promise<MitarbeiterVorlageDto> {
    await this.nurPflege();
    return this.mitFehlern(() =>
      this.db.withTenant(async (client) => {
        const vorher = await this.laden(client, id);
        await client.query(
          `UPDATE mitarbeiter_vorlage SET name = $2, account_typ_id = $3, arbeitet_an = $4, einheit_id = $5,
             wochenminuten = $6, minijob = $7, jugendlich = $8, leitung_darf_rang = $9, geaendert_am = now()
           WHERE id = $1`,
          [id, e.name.trim(), e.accountTypId, e.arbeitetAn, e.arbeitetAn === "fest" ? e.einheitId : null,
           e.wochenminuten, e.minijob, e.jugendlich, e.leitungDarfRang]
        );
        const nachher = await this.laden(client, id);
        await this.audit.protokollieren(client, {
          modul: "mitarbeitende", aktion: "vorlage.aendern", objektTyp: "mitarbeiter_vorlage", objektId: id, vorher, nachher,
        });
        return nachher;
      })
    );
  }

  async aktivSetzen(id: string, aktiv: boolean): Promise<MitarbeiterVorlageDto> {
    await this.nurPflege();
    return this.mitFehlern(() =>
      this.db.withTenant(async (client) => {
        await this.laden(client, id);
        await client.query("UPDATE mitarbeiter_vorlage SET aktiv = $2, geaendert_am = now() WHERE id = $1", [id, aktiv]);
        const nachher = await this.laden(client, id);
        await this.audit.protokollieren(client, {
          modul: "mitarbeitende", aktion: aktiv ? "vorlage.einblenden" : "vorlage.ausblenden",
          objektTyp: "mitarbeiter_vorlage", objektId: id, nachher: { aktiv },
        });
        return nachher;
      })
    );
  }

  async laden(client: PoolClient, id: string): Promise<MitarbeiterVorlageDto> {
    const { rows } = await client.query<MitarbeiterVorlageDto>(`SELECT ${SPALTEN} ${VON} WHERE v.id = $1`, [id]);
    if (rows.length === 0) throw new NotFoundException("Vorlage nicht gefunden.");
    return rows[0];
  }

  private async mitFehlern<T>(f: () => Promise<T>): Promise<T> {
    try {
      return await f();
    } catch (err) {
      if (isPgError(err) && err.code === UNIQUE_VIOLATION) throw new ConflictException("Eine Vorlage mit diesem Namen gibt es schon.");
      if (isPgError(err) && err.code === CHECK_VIOLATION) {
        throw new BadRequestException(
          /Vollzugriff/.test(err.message ?? "")
            ? "Eine Vorlage darf keinen Vollzugriff-Rang tragen. Die Geschäftsführung vergibt man unter „Rang ändern“."
            : /Einrichtung/.test(err.message ?? "")
              ? "Als feste Einheit geht nur eine Einrichtung."
              : "Die Angaben der Vorlage passen nicht zusammen."
        );
      }
      // Rang oder Einheit eines anderen Traegers (zusammengesetzter FK).
      if (isPgError(err) && err.code === FK_VIOLATION) throw new BadRequestException("Rang oder Einrichtung gibt es bei diesem Träger nicht.");
      throw err;
    }
  }
}
