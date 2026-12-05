import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import { DatabaseService } from "../database/database.service";
import { requireTenantContext } from "../common/tenant-context";
import { isPgError } from "../common/pg-error";
import { RechteService } from "../rechte/rechte.service";
import type { KassenbuchungTypDto, KassenbuchVerwendung } from "@zimmerakte/shared";

// SQLSTATE fuer eine verletzte UNIQUE-Constraint (kassenbuchung_typ_mandant_id_bezeichnung_key,
// siehe migrations/0035_kassenbuchung_typ.sql) -- kein geratener String,
// siehe https://www.postgresql.org/docs/current/errcodes-appendix.html
const UNIQUE_VIOLATION = "23505";

export type { KassenbuchungTypDto };

function zuDto(r: {
  id: string;
  bezeichnung: string;
  kommentar_pflicht: boolean;
  ist_hzl: boolean;
  aktiv: boolean;
  spartopf?: "ansparen" | "auszahlen" | null;
  hauskonto_art_id?: string | null;
  hauskonto_bezeichnung?: string | null;
  als_abzug?: boolean;
  beleg_noetig?: boolean;
}): KassenbuchungTypDto {
  return {
    id: r.id,
    bezeichnung: r.bezeichnung,
    kommentarPflicht: r.kommentar_pflicht,
    spartopf: r.spartopf ?? null,
    istHzl: r.ist_hzl,
    aktiv: r.aktiv,
    hauskontoArtId: r.hauskonto_art_id ?? null,
    hauskontoBezeichnung: r.hauskonto_bezeichnung ?? null,
    alsAbzug: r.als_abzug ?? false,
    belegNoetig: r.beleg_noetig ?? false,
  };
}

const TYP_SELECT = `SELECT t.id, t.bezeichnung, t.kommentar_pflicht, t.ist_hzl, t.aktiv, t.spartopf, t.hauskonto_art_id,
       h.bezeichnung AS hauskonto_bezeichnung, t.als_abzug, t.beleg_noetig
  FROM kassenbuchung_typ t LEFT JOIN hauskonto_art h ON h.id = t.hauskonto_art_id`;

/** Die Regel einer Art (Konzept Teil 5) als Spalten: spartopf und hauskonto_art_id schliessen sich aus. */
export interface TypRegelEingabe {
  verwendung?: KassenbuchVerwendung;
  hauskontoArtId?: string | null;
  alsAbzug?: boolean;
  belegNoetig?: boolean;
}

function regelSpalten(e: TypRegelEingabe): { spartopf: "ansparen" | "auszahlen" | null; hauskonto: string | null } | null {
  if (!e.verwendung) return null;
  switch (e.verwendung) {
    case "ansparen":
      return { spartopf: "ansparen", hauskonto: null };
    case "spartopf_auszahlen":
      return { spartopf: "auszahlen", hauskonto: null };
    case "einbehalten":
      if (!e.hauskontoArtId) throw new BadRequestException("Beim Einbehalten bitte das Hauskonto wählen.");
      return { spartopf: null, hauskonto: e.hauskontoArtId };
    default:
      return { spartopf: null, hauskonto: null };
  }
}

@Injectable()
export class KassenbuchungTypService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService
  ) {}

  /**
   * Liefert bewusst auch deaktivierte Typen mit -- die Verwaltungsseite
   * (Einstellungen) muss sie zeigen koennen, um sie wieder zu aktivieren.
   * Wer nur die aktiven fuer die Typ-Auswahl beim Buchen braucht, filtert
   * das im Frontend auf "aktiv" (gleiches Muster wie bei Standorten).
   */
  async findeAlle(): Promise<KassenbuchungTypDto[]> {
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query(`${TYP_SELECT} ORDER BY t.ist_hzl DESC, t.bezeichnung`);
      return rows.map(zuDto);
    });
  }

  // Anders als eine neue Einrichtung ist ein neuer Kassenbuch-Typ keine
  // traegerweite Grundsatzentscheidung, deshalb hier (anders als
  // standorte.anlegen) keine Sonderrolle nur fuer die Bereichsleitung.
  async anlegen(input: { bezeichnung: string; kommentarPflicht: boolean } & TypRegelEingabe): Promise<KassenbuchungTypDto> {
    const ctx = requireTenantContext();
    if (!(await this.rechte.hatRecht("kassenbuch", "typen-verwalten"))) {
      throw new ForbiddenException("Nur Bereichs- oder Einrichtungsleitung dürfen Kassenbuch-Typen anlegen.");
    }
    try {
      return await this.db.withTenant(async (client) => {
        const regel = regelSpalten(input) ?? { spartopf: null, hauskonto: null };
        await this.hauskontoPruefen(client, regel.hauskonto);
        const { rows } = await client.query(
          `INSERT INTO kassenbuchung_typ (mandant_id, bezeichnung, kommentar_pflicht, spartopf, hauskonto_art_id, als_abzug, beleg_noetig)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
          [ctx.mandantId, input.bezeichnung, input.kommentarPflicht, regel.spartopf, regel.hauskonto, input.alsAbzug ?? false, input.belegNoetig ?? false]
        );
        return this.einen(client, rows[0].id);
      });
    } catch (err) {
      throw this.konflikt(err);
    }
  }

  /**
   * "aktiv" faellt bewusst nicht weg, wenn der Typ bereits an bestehenden
   * Buchungen haengt -- Deaktivieren bedeutet nur "in der Auswahl beim
   * Anlegen einer neuen Buchung nicht mehr anbieten", bestehende Buchungen
   * mit diesem Typ bleiben unangetastet (kassenbuchung ist ohnehin
   * Append-only, siehe 0011_kassenbuchung.sql).
   *
   * Der HZL-Systemtyp (ist_hzl) ist ueber diesen Endpunkt weder umbenennbar
   * noch deaktivierbar -- daran haengt die Wochenuebersicht und die Sperre
   * gegen doppelte HZL-Auszahlung je Klient/Kalenderwoche (siehe
   * hzl_einmal_je_woche in migrations/0035_kassenbuchung_typ.sql).
   */
  async aktualisieren(
    id: string,
    input: { bezeichnung?: string; kommentarPflicht?: boolean; aktiv?: boolean } & TypRegelEingabe
  ): Promise<KassenbuchungTypDto> {
    if (!(await this.rechte.hatRecht("kassenbuch", "typen-verwalten"))) {
      throw new ForbiddenException("Nur Bereichs- oder Einrichtungsleitung dürfen Kassenbuch-Typen bearbeiten.");
    }
    return this.db.withTenant(async (client) => {
      const { rows: bestehend } = await client.query<{ ist_hzl: boolean }>(
        "SELECT ist_hzl FROM kassenbuchung_typ WHERE id = $1",
        [id]
      );
      if (bestehend.length === 0) throw new NotFoundException("Kassenbuch-Typ nicht gefunden.");
      if (bestehend[0].ist_hzl) {
        throw new BadRequestException("Der Systemtyp „HZL“ kann nicht bearbeitet oder deaktiviert werden.");
      }

      // Eine geaenderte Regel gilt nur fuer neue Buchungen: die alten Zeilen
      // tragen Topf, Zahlungsweg und Hauskonto selbst (Regel 5).
      const regel = regelSpalten(input);
      if (regel) await this.hauskontoPruefen(client, regel.hauskonto);
      try {
        await client.query(
          `UPDATE kassenbuchung_typ
           SET bezeichnung = COALESCE($1, bezeichnung),
               kommentar_pflicht = COALESCE($2, kommentar_pflicht),
               aktiv = COALESCE($3, aktiv),
               spartopf = CASE WHEN $5::boolean THEN $6 ELSE spartopf END,
               hauskonto_art_id = CASE WHEN $5::boolean THEN $7::uuid ELSE hauskonto_art_id END,
               als_abzug = COALESCE($8, als_abzug),
               beleg_noetig = COALESCE($9, beleg_noetig)
           WHERE id = $4`,
          [
            input.bezeichnung ?? null,
            input.kommentarPflicht ?? null,
            input.aktiv ?? null,
            id,
            regel !== null,
            regel?.spartopf ?? null,
            regel?.hauskonto ?? null,
            input.alsAbzug ?? null,
            input.belegNoetig ?? null,
          ]
        );
        return this.einen(client, id);
      } catch (err) {
        throw this.konflikt(err);
      }
    });
  }

  private async einen(client: PoolClient, id: string): Promise<KassenbuchungTypDto> {
    const { rows } = await client.query(`${TYP_SELECT} WHERE t.id = $1`, [id]);
    return zuDto(rows[0]);
  }

  private async hauskontoPruefen(client: PoolClient, hauskontoId: string | null): Promise<void> {
    if (!hauskontoId) return;
    const { rows } = await client.query("SELECT aktiv FROM hauskonto_art WHERE id = $1", [hauskontoId]);
    if (!rows[0]) throw new NotFoundException("Hauskonto nicht gefunden.");
    if (!rows[0].aktiv) throw new BadRequestException("Dieses Hauskonto ist gesperrt.");
  }

  private konflikt(err: unknown): unknown {
    if (isPgError(err) && err.code === UNIQUE_VIOLATION) {
      if ((err as { constraint?: string }).constraint === "kassenbuchung_typ_spartopf_einmal") {
        return new ConflictException("Diese Spartopf-Regel hat schon eine andere Art. Bitte dort zuerst ändern.");
      }
      return new ConflictException("Ein Kassenbuch-Typ mit dieser Bezeichnung existiert bereits.");
    }
    return err;
  }
}
