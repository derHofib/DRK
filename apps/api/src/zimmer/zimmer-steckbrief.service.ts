import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import type {
  ZimmerFotoDto,
  ZimmerInventarDto,
  ZimmerInventarEingabe,
  ZimmerMerkmalDto,
  ZimmerMieteEingabe,
  ZimmerSteckbriefDto,
  ZimmerVorlageDto,
  ZimmerVorlageEingabe,
  ZimmerZaehlerDto,
  ZimmerZaehlerEingabe,
  ZimmerZaehlerstandAnlass,
} from "@zimmerakte/shared";
import { DatabaseService } from "../database/database.service";
import { requireTenantContext } from "../common/tenant-context";
import { ermittleErlaubteStandortIds } from "../common/standort-restriction";
import { isPgError } from "../common/pg-error";
import { zimmerFotoAufbereiten } from "../common/bild";
import { RechteService } from "../rechte/rechte.service";
import { AuditService } from "../audit/audit.service";
import { legeInventarAn, legeMieteAn, legeZaehlerAn } from "./zimmer-angaben";

const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";
const ZU_VIELE_FOTOS = "ZA008";

export interface ZimmerFoto {
  inhalt: Buffer;
  version: string;
}

/**
 * Steckbrief eines Zimmers (migrations/0110, 0111): Ausstattung, Inventar,
 * Zaehler, Miete, Fotos -- und die Merkmal-Liste des Traegers.
 *
 * Lesen darf, wer das Zimmer sieht (Standort-Sicht wie die Zimmerliste);
 * Fotos sind Raeume, keine Menschen (Konzept, offene Frage 3). Schreiben
 * verlangt zimmer.bearbeiten, die Miete zusaetzlich zimmer.kosten-sehen --
 * ohne dieses Recht fehlt sie im JSON ganz.
 */
@Injectable()
export class ZimmerSteckbriefService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService,
    private readonly audit: AuditService
  ) {}

  async steckbrief(zimmerId: string): Promise<ZimmerSteckbriefDto> {
    const ctx = requireTenantContext();
    const darfKostenSehen = await this.rechte.hatRecht("zimmer", "kosten-sehen");
    return this.db.withTenant(async (client) => {
      await this.verlangeZimmer(client, ctx.benutzerId, zimmerId);
      const { rows } = await client.query(
        `SELECT id, art, bezeichnung, anschrift, flaeche_qm, barrierefreiheit, barrierefreiheit_hinweis,
                schluessel_anzahl, schluessel_kennung, hinweise
         FROM zimmer WHERE id = $1`,
        [zimmerId]
      );
      const z = rows[0];
      const { rows: merkmale } = await client.query<{ id: string; bezeichnung: string }>(
        `SELECT m.id, m.bezeichnung FROM zimmer_merkmal_zuordnung mz
         JOIN zimmer_merkmal m ON m.id = mz.merkmal_id
         WHERE mz.zimmer_id = $1 ORDER BY m.reihenfolge, m.bezeichnung`,
        [zimmerId]
      );
      const miete = darfKostenSehen && z.art === "wohnung" ? await this.ladeMiete(client, zimmerId) : null;
      return {
        id: z.id,
        art: z.art,
        bezeichnung: z.bezeichnung,
        anschrift: z.anschrift,
        flaecheQm: z.flaeche_qm === null ? null : Number(z.flaeche_qm),
        barrierefreiheit: z.barrierefreiheit,
        barrierefreiheitHinweis: z.barrierefreiheit_hinweis,
        schluesselAnzahl: z.schluessel_anzahl,
        schluesselKennung: z.schluessel_kennung,
        hinweise: z.hinweise,
        merkmale,
        inventar: await this.ladeInventar(client, zimmerId),
        zaehler: await this.ladeZaehler(client, zimmerId),
        miete,
        darfKostenSehen,
        fotos: await this.ladeFotos(client, zimmerId),
      };
    });
  }

  // -------------------------------------------------------------------------
  // Inventar
  // -------------------------------------------------------------------------

  async inventarHinzufuegen(zimmerId: string, eingabe: ZimmerInventarEingabe): Promise<ZimmerInventarDto[]> {
    const ctx = await this.verlangeBearbeiten();
    return this.db.withTenant(async (client) => {
      await this.verlangeZimmer(client, ctx.benutzerId, zimmerId);
      await legeInventarAn(client, ctx.mandantId, ctx.benutzerId, zimmerId, [eingabe]);
      await this.audit.protokollieren(client, { modul: "zimmer", aktion: "bearbeiten", objektTyp: "zimmer", objektId: zimmerId, nachher: { inventarNeu: eingabe } });
      return this.ladeInventar(client, zimmerId);
    });
  }

  /** Ausmustern statt loeschen (0111): was bei einem Einzug im Zimmer stand, bleibt nachvollziehbar. */
  async inventarAendern(
    zimmerId: string,
    inventarId: string,
    eingabe: { bezeichnung?: string; anzahl?: number; zustand?: ZimmerInventarDto["zustand"]; ausmustern?: true }
  ): Promise<ZimmerInventarDto[]> {
    const ctx = await this.verlangeBearbeiten();
    return this.db.withTenant(async (client) => {
      await this.verlangeZimmer(client, ctx.benutzerId, zimmerId);
      const { rows } = await client.query(
        "SELECT bezeichnung, anzahl, zustand FROM zimmer_inventar WHERE id = $1 AND zimmer_id = $2 AND ausgemustert_am IS NULL FOR UPDATE",
        [inventarId, zimmerId]
      );
      if (rows.length === 0) throw new NotFoundException("Gegenstand nicht gefunden.");
      const alt = rows[0];
      await client.query(
        `UPDATE zimmer_inventar SET bezeichnung = $2, anzahl = $3, zustand = $4,
           ausgemustert_am = CASE WHEN $5 THEN now() ELSE NULL END
         WHERE id = $1`,
        [inventarId, eingabe.bezeichnung ?? alt.bezeichnung, eingabe.anzahl ?? alt.anzahl, eingabe.zustand ?? alt.zustand, eingabe.ausmustern === true]
      );
      await this.audit.protokollieren(client, {
        modul: "zimmer",
        aktion: "bearbeiten",
        objektTyp: "zimmer",
        objektId: zimmerId,
        vorher: { inventar: alt },
        nachher: { inventar: eingabe.ausmustern ? "ausgemustert" : { ...alt, ...eingabe } },
      });
      return this.ladeInventar(client, zimmerId);
    });
  }

  // -------------------------------------------------------------------------
  // Zaehler
  // -------------------------------------------------------------------------

  async zaehlerHinzufuegen(zimmerId: string, eingabe: ZimmerZaehlerEingabe): Promise<ZimmerZaehlerDto[]> {
    const ctx = await this.verlangeBearbeiten();
    try {
      return await this.db.withTenant(async (client) => {
        await this.verlangeWohnung(client, ctx.benutzerId, zimmerId);
        await legeZaehlerAn(client, ctx.mandantId, ctx.benutzerId, zimmerId, [eingabe]);
        return this.ladeZaehler(client, zimmerId);
      });
    } catch (err) {
      if (isPgError(err) && err.code === UNIQUE_VIOLATION) throw new ConflictException("Diesen Zähler gibt es an der Wohnung schon.");
      throw err;
    }
  }

  async zaehlerNummerAendern(zimmerId: string, zaehlerId: string, nummer: string | null | undefined): Promise<ZimmerZaehlerDto[]> {
    const ctx = await this.verlangeBearbeiten();
    return this.db.withTenant(async (client) => {
      await this.verlangeZimmer(client, ctx.benutzerId, zimmerId);
      const { rows } = await client.query("SELECT nummer FROM zimmer_zaehler WHERE id = $1 AND zimmer_id = $2", [zaehlerId, zimmerId]);
      if (rows.length === 0) throw new NotFoundException("Zähler nicht gefunden.");
      await client.query("UPDATE zimmer_zaehler SET nummer = $2 WHERE id = $1", [zaehlerId, nummer ?? null]);
      await this.audit.protokollieren(client, {
        modul: "zimmer",
        aktion: "bearbeiten",
        objektTyp: "zimmer",
        objektId: zimmerId,
        vorher: { zaehlernummer: rows[0].nummer },
        nachher: { zaehlernummer: nummer ?? null },
      });
      return this.ladeZaehler(client, zimmerId);
    });
  }

  /** Staende kommen nur dazu, nie geaendert (0111, REVOKE UPDATE, DELETE). */
  async zaehlerstandErfassen(
    zimmerId: string,
    zaehlerId: string,
    eingabe: { stand: number; abgelesenAm: string; anlass: ZimmerZaehlerstandAnlass; bemerkung?: string | null }
  ): Promise<ZimmerZaehlerDto[]> {
    const ctx = await this.verlangeBearbeiten();
    return this.db.withTenant(async (client) => {
      await this.verlangeZimmer(client, ctx.benutzerId, zimmerId);
      const { rows } = await client.query("SELECT 1 FROM zimmer_zaehler WHERE id = $1 AND zimmer_id = $2", [zaehlerId, zimmerId]);
      if (rows.length === 0) throw new NotFoundException("Zähler nicht gefunden.");
      if (eingabe.anlass === "korrektur" && !eingabe.bemerkung) {
        throw new BadRequestException("Bei einer Korrektur bitte kurz vermerken, was falsch war.");
      }
      await client.query(
        `INSERT INTO zimmer_zaehlerstand (mandant_id, zaehler_id, stand, abgelesen_am, anlass, bemerkung, erfasst_von)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [ctx.mandantId, zaehlerId, eingabe.stand, eingabe.abgelesenAm, eingabe.anlass, eingabe.bemerkung ?? null, ctx.benutzerId]
      );
      return this.ladeZaehler(client, zimmerId);
    });
  }

  // -------------------------------------------------------------------------
  // Miete
  // -------------------------------------------------------------------------

  async mieteErfassen(zimmerId: string, eingabe: ZimmerMieteEingabe): Promise<ZimmerSteckbriefDto> {
    const ctx = await this.verlangeBearbeiten();
    if (!(await this.rechte.hatRecht("zimmer", "kosten-sehen"))) {
      throw new ForbiddenException("Die Miete erfassen darf nur, wer Kosten von Zimmern sehen darf.");
    }
    await this.db.withTenant(async (client) => {
      await this.verlangeWohnung(client, ctx.benutzerId, zimmerId);
      await legeMieteAn(client, ctx.mandantId, ctx.benutzerId, zimmerId, eingabe);
    });
    return this.steckbrief(zimmerId);
  }

  // -------------------------------------------------------------------------
  // Fotos
  // -------------------------------------------------------------------------

  async fotoHinzufuegen(zimmerId: string, rohInhalt: Buffer, beschriftung: string | null): Promise<ZimmerFotoDto[]> {
    const ctx = await this.verlangeBearbeiten();
    // Vor dem Neukodieren pruefen, ob das Zimmer sichtbar ist -- sonst
    // koennte man mit fremden IDs den Server Bilder kodieren lassen.
    await this.db.withTenant((client) => this.verlangeZimmer(client, ctx.benutzerId, zimmerId));
    const inhalt = await zimmerFotoAufbereiten(rohInhalt);
    const hash = createHash("sha256").update(inhalt).digest("hex");
    try {
      return await this.db.withTenant(async (client) => {
        await client.query(
          `INSERT INTO zimmer_foto (mandant_id, zimmer_id, inhalt, inhalt_hash, beschriftung, reihenfolge, erstellt_von)
           VALUES ($1, $2, $3, $4, $5, (SELECT COALESCE(max(reihenfolge), -1) + 1 FROM zimmer_foto WHERE zimmer_id = $2), $6)`,
          [ctx.mandantId, zimmerId, inhalt, hash, beschriftung?.trim() || null, ctx.benutzerId]
        );
        return this.ladeFotos(client, zimmerId);
      });
    } catch (err) {
      if (isPgError(err) && err.code === ZU_VIELE_FOTOS) throw new ConflictException("Höchstens acht Fotos je Zimmer. Bitte erst eins entfernen.");
      throw err;
    }
  }

  async foto(zimmerId: string, fotoId: string): Promise<ZimmerFoto | null> {
    const ctx = requireTenantContext();
    return this.db.withTenant(async (client) => {
      await this.verlangeZimmer(client, ctx.benutzerId, zimmerId);
      const { rows } = await client.query<{ inhalt: Buffer; inhalt_hash: string }>(
        "SELECT inhalt, inhalt_hash FROM zimmer_foto WHERE id = $1 AND zimmer_id = $2",
        [fotoId, zimmerId]
      );
      return rows[0] ? { inhalt: rows[0].inhalt, version: rows[0].inhalt_hash.slice(0, 12) } : null;
    });
  }

  async fotoEntfernen(zimmerId: string, fotoId: string): Promise<ZimmerFotoDto[]> {
    const ctx = await this.verlangeBearbeiten();
    return this.db.withTenant(async (client) => {
      await this.verlangeZimmer(client, ctx.benutzerId, zimmerId);
      const { rowCount } = await client.query("DELETE FROM zimmer_foto WHERE id = $1 AND zimmer_id = $2", [fotoId, zimmerId]);
      if (!rowCount) throw new NotFoundException("Foto nicht gefunden.");
      return this.ladeFotos(client, zimmerId);
    });
  }

  // -------------------------------------------------------------------------
  // Merkmal-Liste des Traegers (Typen & Listen)
  // -------------------------------------------------------------------------

  async merkmale(): Promise<ZimmerMerkmalDto[]> {
    return this.db.withTenant((client) => ladeMerkmale(client));
  }

  async merkmalAnlegen(bezeichnung: string): Promise<ZimmerMerkmalDto[]> {
    const ctx = await this.verlangeBearbeiten();
    try {
      return await this.db.withTenant(async (client) => {
        await client.query(
          `INSERT INTO zimmer_merkmal (mandant_id, bezeichnung, reihenfolge)
           VALUES ($1, $2, (SELECT COALESCE(max(reihenfolge), -1) + 1 FROM zimmer_merkmal))`,
          [ctx.mandantId, bezeichnung.trim()]
        );
        return ladeMerkmale(client);
      });
    } catch (err) {
      merkmalFehler(err);
    }
  }

  async merkmalAendern(id: string, eingabe: { bezeichnung?: string; aktiv?: boolean }): Promise<ZimmerMerkmalDto[]> {
    await this.verlangeBearbeiten();
    try {
      return await this.db.withTenant(async (client) => {
        const { rowCount } = await client.query(
          "UPDATE zimmer_merkmal SET bezeichnung = COALESCE($2, bezeichnung), aktiv = COALESCE($3, aktiv) WHERE id = $1",
          [id, eingabe.bezeichnung?.trim() ?? null, eingabe.aktiv ?? null]
        );
        if (!rowCount) throw new NotFoundException("Merkmal nicht gefunden.");
        return ladeMerkmale(client);
      });
    } catch (err) {
      merkmalFehler(err);
    }
  }

  async merkmaleReihenfolge(ids: string[]): Promise<ZimmerMerkmalDto[]> {
    await this.verlangeBearbeiten();
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<{ id: string }>("SELECT id FROM zimmer_merkmal");
      const vorhanden = new Set(rows.map((r) => r.id));
      if (ids.length !== vorhanden.size || new Set(ids).size !== ids.length || !ids.every((i) => vorhanden.has(i))) {
        throw new BadRequestException("Die Reihenfolge muss jedes Merkmal genau einmal enthalten.");
      }
      for (const [i, id] of ids.entries()) await client.query("UPDATE zimmer_merkmal SET reihenfolge = $2 WHERE id = $1", [id, i]);
      return ladeMerkmale(client);
    });
  }

  /** Nur unbenutzte; ein benutztes scheitert am Fremdschluessel und wird ausgeblendet statt geloescht. */
  async merkmalLoeschen(id: string): Promise<ZimmerMerkmalDto[]> {
    await this.verlangeBearbeiten();
    try {
      return await this.db.withTenant(async (client) => {
        const { rowCount } = await client.query("DELETE FROM zimmer_merkmal WHERE id = $1", [id]);
        if (!rowCount) throw new NotFoundException("Merkmal nicht gefunden.");
        return ladeMerkmale(client);
      });
    } catch (err) {
      merkmalFehler(err);
    }
  }

  /**
   * Vorschlaege fuer "Gegenstand hinzufuegen": was im Traeger schon
   * irgendwo als Inventar steht, haeufigstes zuerst. Abgeleitet statt einer
   * eigenen Liste -- eine gepflegte Liste liefe neben dem echten Inventar
   * auseinander (Regel 4).
   */
  async inventarVorschlaege(): Promise<string[]> {
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<{ bezeichnung: string }>(
        `SELECT min(bezeichnung) AS bezeichnung FROM zimmer_inventar
         GROUP BY lower(bezeichnung) ORDER BY count(*) DESC, min(bezeichnung) LIMIT 60`
      );
      return rows.map((r) => r.bezeichnung);
    });
  }

  // -------------------------------------------------------------------------
  // Zimmer-Vorlagen (migrations/0112)
  // -------------------------------------------------------------------------

  /** Lesen darf jede:r im Traeger -- Vorlagen enthalten nichts Personenbezogenes. */
  async vorlagen(): Promise<ZimmerVorlageDto[]> {
    return this.db.withTenant((client) => ladeVorlagen(client));
  }

  async vorlageSpeichern(id: string | null, e: ZimmerVorlageEingabe): Promise<ZimmerVorlageDto[]> {
    const ctx = await this.verlangeBearbeiten();
    try {
      return await this.db.withTenant(async (client) => {
        let vorlageId = id;
        const werte = [e.name.trim(), e.art, e.kapazitaet, e.flaecheQm, e.barrierefreiheit, e.schluesselAnzahl];
        if (vorlageId) {
          const { rowCount } = await client.query(
            `UPDATE zimmer_vorlage SET name = $2, art = $3, kapazitaet = $4, flaeche_qm = $5, barrierefreiheit = $6, schluessel_anzahl = $7 WHERE id = $1`,
            [vorlageId, ...werte]
          );
          if (!rowCount) throw new NotFoundException("Vorlage nicht gefunden.");
          // Merkmale und Inventar ganz ersetzen: die Vorlage ist kein Nachweis, ein Verlauf braeuchte niemand.
          await client.query("DELETE FROM zimmer_vorlage_merkmal WHERE vorlage_id = $1", [vorlageId]);
          await client.query("DELETE FROM zimmer_vorlage_inventar WHERE vorlage_id = $1", [vorlageId]);
        } else {
          const { rows } = await client.query<{ id: string }>(
            `INSERT INTO zimmer_vorlage (mandant_id, name, art, kapazitaet, flaeche_qm, barrierefreiheit, schluessel_anzahl, reihenfolge)
             VALUES ($1, $2, $3, $4, $5, $6, $7, (SELECT COALESCE(max(reihenfolge), -1) + 1 FROM zimmer_vorlage)) RETURNING id`,
            [ctx.mandantId, ...werte]
          );
          vorlageId = rows[0].id;
        }
        for (const merkmalId of new Set(e.merkmalIds)) {
          await client.query("INSERT INTO zimmer_vorlage_merkmal (mandant_id, vorlage_id, merkmal_id) VALUES ($1, $2, $3)", [ctx.mandantId, vorlageId, merkmalId]);
        }
        for (const [i, inv] of e.inventar.entries()) {
          await client.query(
            "INSERT INTO zimmer_vorlage_inventar (mandant_id, vorlage_id, bezeichnung, anzahl, zustand, reihenfolge) VALUES ($1, $2, $3, $4, $5, $6)",
            [ctx.mandantId, vorlageId, inv.bezeichnung.trim(), inv.anzahl, inv.zustand, i]
          );
        }
        await this.audit.protokollieren(client, { modul: "zimmer", aktion: id ? "vorlage-aendern" : "vorlage-anlegen", objektTyp: "zimmer_vorlage", objektId: vorlageId, nachher: e });
        return ladeVorlagen(client);
      });
    } catch (err) {
      if (isPgError(err)) {
        if (err.code === UNIQUE_VIOLATION) throw new ConflictException("Eine Vorlage mit diesem Namen gibt es schon.");
        // Fremdes oder geloeschtes Merkmal: der zusammengesetzte FK greift.
        if (err.code === FOREIGN_KEY_VIOLATION) throw new BadRequestException("Ein gewähltes Merkmal gibt es nicht (mehr).");
      }
      throw err;
    }
  }

  /** Loeschen geht immer: kein Zimmer zeigt auf eine Vorlage (siehe migrations/0112). */
  async vorlageLoeschen(id: string): Promise<ZimmerVorlageDto[]> {
    await this.verlangeBearbeiten();
    return this.db.withTenant(async (client) => {
      const { rowCount } = await client.query("DELETE FROM zimmer_vorlage WHERE id = $1", [id]);
      if (!rowCount) throw new NotFoundException("Vorlage nicht gefunden.");
      await this.audit.protokollieren(client, { modul: "zimmer", aktion: "vorlage-loeschen", objektTyp: "zimmer_vorlage", objektId: id });
      return ladeVorlagen(client);
    });
  }

  // -------------------------------------------------------------------------

  private async verlangeBearbeiten() {
    const ctx = requireTenantContext();
    if (!(await this.rechte.hatRecht("zimmer", "bearbeiten"))) {
      throw new ForbiddenException("Nur Bereichs- oder Einrichtungsleitung dürfen Zimmer bearbeiten.");
    }
    return ctx;
  }

  /** 404 statt 403 fuer Zimmer ausserhalb der eigenen Standort-Sicht -- wie in ZimmerService. */
  private async verlangeZimmer(client: PoolClient, benutzerId: string, zimmerId: string): Promise<{ art: string }> {
    const { rows } = await client.query<{ standort_id: string; art: string }>("SELECT standort_id, art FROM zimmer WHERE id = $1", [zimmerId]);
    if (rows.length === 0) throw new NotFoundException("Zimmer nicht gefunden.");
    const erlaubt = await ermittleErlaubteStandortIds(client, benutzerId);
    if (erlaubt && !erlaubt.includes(rows[0].standort_id)) throw new NotFoundException("Zimmer nicht gefunden.");
    return rows[0];
  }

  private async verlangeWohnung(client: PoolClient, benutzerId: string, zimmerId: string): Promise<void> {
    const z = await this.verlangeZimmer(client, benutzerId, zimmerId);
    if (z.art !== "wohnung") throw new BadRequestException("Zähler und Miete gibt es nur bei Wohnungen.");
  }

  private async ladeInventar(client: PoolClient, zimmerId: string): Promise<ZimmerInventarDto[]> {
    const { rows } = await client.query<ZimmerInventarDto>(
      `SELECT id, bezeichnung, anzahl, zustand FROM zimmer_inventar
       WHERE zimmer_id = $1 AND ausgemustert_am IS NULL ORDER BY reihenfolge, erstellt_am`,
      [zimmerId]
    );
    return rows;
  }

  private async ladeZaehler(client: PoolClient, zimmerId: string): Promise<ZimmerZaehlerDto[]> {
    const { rows } = await client.query(
      `SELECT zz.id, zz.art, zz.nummer,
         COALESCE(json_agg(json_build_object(
           'id', s.id, 'stand', s.stand, 'abgelesenAm', s.abgelesen_am, 'anlass', s.anlass,
           'bemerkung', s.bemerkung, 'erfasstVonName', b.name
         ) ORDER BY s.abgelesen_am DESC, s.erfasst_am DESC) FILTER (WHERE s.id IS NOT NULL), '[]') AS staende
       FROM zimmer_zaehler zz
       LEFT JOIN zimmer_zaehlerstand s ON s.zaehler_id = zz.id
       LEFT JOIN benutzer b ON b.id = s.erfasst_von
       WHERE zz.zimmer_id = $1
       GROUP BY zz.id
       ORDER BY array_position(ARRAY['strom','wasser_kalt','wasser_warm','heizung','gas'], zz.art)`,
      [zimmerId]
    );
    return rows.map((r) => ({
      id: r.id,
      art: r.art,
      nummer: r.nummer,
      staende: (r.staende as { stand: string | number }[]).map((s) => ({ ...s, stand: Number(s.stand) })) as ZimmerZaehlerDto["staende"],
    }));
  }

  /** Die heute gueltige Miete; liegt alles in der Zukunft, die naechste. Bei gleichem gilt_ab zaehlt die zuletzt erfasste. */
  private async ladeMiete(client: PoolClient, zimmerId: string) {
    const { rows } = await client.query(
      `SELECT kaltmiete_cent, nebenkosten_cent, gilt_ab, vermieter, vermieter_kontakt FROM zimmer_miete
       WHERE zimmer_id = $1
       ORDER BY (gilt_ab <= CURRENT_DATE) DESC,
                CASE WHEN gilt_ab <= CURRENT_DATE THEN gilt_ab END DESC,
                gilt_ab ASC, erfasst_am DESC
       LIMIT 1`,
      [zimmerId]
    );
    if (rows.length === 0) return null;
    const m = rows[0];
    return {
      kaltmieteCent: m.kaltmiete_cent,
      nebenkostenCent: m.nebenkosten_cent,
      giltAb: m.gilt_ab,
      vermieter: m.vermieter,
      vermieterKontakt: m.vermieter_kontakt,
    };
  }

  private async ladeFotos(client: PoolClient, zimmerId: string): Promise<ZimmerFotoDto[]> {
    const { rows } = await client.query<{ id: string; beschriftung: string | null; version: string }>(
      "SELECT id, beschriftung, left(inhalt_hash, 12) AS version FROM zimmer_foto WHERE zimmer_id = $1 ORDER BY reihenfolge, erstellt_am",
      [zimmerId]
    );
    return rows;
  }
}

async function ladeMerkmale(client: PoolClient): Promise<ZimmerMerkmalDto[]> {
  const { rows } = await client.query(
    `SELECT m.id, m.bezeichnung, m.aktiv, m.reihenfolge,
       (SELECT count(*)::int FROM zimmer_merkmal_zuordnung mz WHERE mz.merkmal_id = m.id) AS zimmer_anzahl
     FROM zimmer_merkmal m ORDER BY m.reihenfolge, m.bezeichnung`
  );
  return rows.map((r) => ({ id: r.id, bezeichnung: r.bezeichnung, aktiv: r.aktiv, reihenfolge: r.reihenfolge, zimmerAnzahl: r.zimmer_anzahl }));
}

function merkmalFehler(err: unknown): never {
  if (isPgError(err)) {
    if (err.code === UNIQUE_VIOLATION) throw new ConflictException("Ein Merkmal mit dieser Bezeichnung gibt es schon.");
    if (err.code === FOREIGN_KEY_VIOLATION) throw new ConflictException("Dieses Merkmal steht schon an Zimmern oder Vorlagen. Blenden Sie es aus, statt es zu löschen.");
  }
  throw err;
}

async function ladeVorlagen(client: PoolClient): Promise<ZimmerVorlageDto[]> {
  const { rows } = await client.query(
    `SELECT v.id, v.name, v.art, v.kapazitaet, v.flaeche_qm, v.barrierefreiheit, v.schluessel_anzahl,
       COALESCE((SELECT array_agg(vm.merkmal_id) FROM zimmer_vorlage_merkmal vm WHERE vm.vorlage_id = v.id), '{}') AS merkmal_ids,
       COALESCE((SELECT json_agg(json_build_object('bezeichnung', vi.bezeichnung, 'anzahl', vi.anzahl, 'zustand', vi.zustand) ORDER BY vi.reihenfolge)
                 FROM zimmer_vorlage_inventar vi WHERE vi.vorlage_id = v.id), '[]') AS inventar
     FROM zimmer_vorlage v ORDER BY v.reihenfolge, v.name`
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    art: r.art,
    kapazitaet: r.kapazitaet,
    flaecheQm: r.flaeche_qm === null ? null : Number(r.flaeche_qm),
    barrierefreiheit: r.barrierefreiheit,
    schluesselAnzahl: r.schluessel_anzahl,
    merkmalIds: r.merkmal_ids,
    inventar: r.inventar,
  }));
}
