import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { heuteBerlin } from "../common/heute";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { protokollKurzfassung, type AngeheftetesProtokollEingabe, type FeldWerte, type FormularDefinition } from "@zimmerakte/shared";
import { DatabaseService } from "../database/database.service";
import { RechteService } from "../rechte/rechte.service";
import { ProtokollService } from "../protokolle/protokoll.service";
import { requireTenantContext } from "../common/tenant-context";
import { dateiAusBase64 } from "../common/datei";
import {
  ermittleErlaubteStandortIds,
  klientIstArchiviert,
  klientIstErlaubt,
  klientStandortBedingung,
} from "../common/standort-restriction";

export interface TagDto {
  id: string;
  name: string;
}

export interface TagesberichtDokumentDto {
  id: string;
  dateiname: string;
  mimeType: string;
  erstelltAm: string;
}

export interface TagesberichtAenderungDto {
  id: string;
  art: "bearbeitet" | "tag_hinzugefuegt" | "tag_entfernt" | "dokument_hinzugefuegt";
  geaendertAm: string;
  geaendertVonName: string | null;
  textAlt: string | null;
  textNeu: string | null;
  datumAlt: string | null;
  datumNeu: string | null;
  tagName: string | null;
  dokumentName: string | null;
}

export interface TagesberichtDto {
  id: string;
  klientId: string;
  klientName: string;
  /** "Nachname, Vorname" -- Sortierschluessel fuer die Uebersicht. */
  klientSortierName: string;
  autorName: string | null;
  datum: string;
  text: string;
  tags: TagDto[];
  dokumente: TagesberichtDokumentDto[];
  /** Anzahl protokollierter nachtraeglicher Aenderungen (Details: /historie). */
  anzahlAenderungen: number;
  /** Nur der Autor darf den Text/das Datum aendern. */
  bearbeitbar: boolean;
  /** Mit dem Tagesbericht abgeschlossene, angeheftete Formulare (Migration 0076). */
  protokolle: { id: string; formularName: string; kurzfassung: string }[];
}

const AUSWAHL = `
  SELECT
    t.id, t.klient_id, k.vorname, k.nachname, b.name AS autor_name, t.datum, t.text, t.autor_id,
    (SELECT count(*)::int FROM tagesbericht_aenderung a WHERE a.tagesbericht_id = t.id) AS anzahl_aenderungen,
    COALESCE(
      json_agg(DISTINCT jsonb_build_object('id', tag.id, 'name', tag.name)) FILTER (WHERE tag.id IS NOT NULL),
      '[]'
    ) AS tags,
    COALESCE(
      json_agg(DISTINCT jsonb_build_object(
        'id', d.id, 'dateiname', d.dateiname, 'mimeType', d.mime_type, 'erstelltAm', d.erstellt_am
      )) FILTER (WHERE d.id IS NOT NULL),
      '[]'
    ) AS dokumente,
    COALESCE(
      (SELECT json_agg(json_build_object(
                'id', p.id, 'formularName', f.name, 'definition', v.definition,
                -- Datenpunkte als {schluessel: wert}; zuDto leitet daraus die
                -- Kurzfassung ab. Zeiten ohne Sekunden wie in wertAusZeile.
                'werte', (SELECT COALESCE(jsonb_object_agg(w.feld_schluessel, COALESCE(
                            to_jsonb(w.wert_text), to_jsonb(w.wert_zahl), to_jsonb(w.wert_datum::text),
                            to_jsonb(left(w.wert_zeit::text, 5)), to_jsonb(w.wert_bool), to_jsonb(w.wert_liste))), '{}')
                          FROM protokoll_wert w WHERE w.protokoll_id = p.id)
              ) ORDER BY f.name)
       FROM protokoll p JOIN formular_version v ON v.id = p.formular_version_id JOIN formular f ON f.id = v.formular_id
       WHERE p.tagesbericht_id = t.id),
      '[]'
    ) AS protokolle
  FROM tagesbericht t
  JOIN klient k ON k.id = t.klient_id
  LEFT JOIN benutzer b ON b.id = t.autor_id
  LEFT JOIN tagesbericht_tag tt ON tt.tagesbericht_id = t.id
  LEFT JOIN tag ON tag.id = tt.tag_id
  LEFT JOIN tagesbericht_dokument d ON d.tagesbericht_id = t.id
`;

@Injectable()
export class TagesberichtService {
  constructor(
    private readonly db: DatabaseService,
    private readonly protokolle: ProtokollService,
    private readonly rechte: RechteService
  ) {}

  /** Schreiben, Korrigieren und Anhaengen gehoeren alle zu tagesberichte.anlegen. */
  private darfSchreiben(): Promise<void> {
    return this.rechte.verlange("tagesberichte", "anlegen", "Tagesberichte schreiben darf nur, wer das Recht dazu hat.");
  }

  /**
   * Ohne klientId: alle Tagesberichte des Mandanten (der allgemeine
   * Menuepunkt). Mit klientId: nur die eines einzelnen Klienten (der Tab
   * in der Klientenakte) -- dieselbe Methode traegt beide Faelle, wie schon
   * bei kassenbuchungenListe(klientId?) etabliert.
   *
   * Standort-Einschraenkung greift in BEIDEN Faellen ueber
   * klientStandortBedingung: ein standortbeschraenkter Betreuer sieht
   * auch im allgemeinen Menuepunkt nur Berichte "ihrer" Klient:innen.
   */
  async findeAlle(klientId?: string, zeitraum: { von?: string; bis?: string } = {}): Promise<TagesberichtDto[]> {
    const ctx = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const erlaubteStandorte = await ermittleErlaubteStandortIds(client, ctx.benutzerId);
      const bedingungen: string[] = [];
      const params: unknown[] = [];

      if (klientId) {
        params.push(klientId);
        bedingungen.push(`t.klient_id = $${params.length}`);
      }
      if (zeitraum.von) {
        params.push(zeitraum.von);
        bedingungen.push(`t.datum >= $${params.length}`);
      }
      if (zeitraum.bis) {
        params.push(zeitraum.bis);
        bedingungen.push(`t.datum <= $${params.length}`);
      }
      bedingungen.push(klientStandortBedingung(erlaubteStandorte, "k", params));

      const { rows } = await client.query(
        `${AUSWAHL}
         WHERE ${bedingungen.join(" AND ")}
         GROUP BY t.id, k.vorname, k.nachname, b.name
         ORDER BY t.datum DESC, t.erstellt_am DESC`,
        params
      );
      return rows.map((r) => zuDto(r, ctx.benutzerId));
    });
  }

  async anlegen(input: {
    klientId: string;
    datum: string;
    text: string;
    tagNamen?: string[];
    dokumente?: { base64: string; dateiname: string; mimeType: string }[];
    protokolle?: AngeheftetesProtokollEingabe[];
  }): Promise<TagesberichtDto> {
    await this.darfSchreiben();
    const { mandantId, benutzerId } = requireTenantContext();
    // ISO-Daten sind lexikographisch vergleichbar. Hier im Service, weil jeder
    // Weg zum INSERT daran vorbei muss, nicht nur der Controller.
    if (input.datum > heuteBerlin()) {
      throw new BadRequestException("Ein Tagesbericht darf nicht in der Zukunft liegen.");
    }
    return this.db.withTenant(async (client) => {
      if (!(await klientIstErlaubt(client, benutzerId, input.klientId))) {
        throw new NotFoundException("Klient nicht gefunden.");
      }
      if (await klientIstArchiviert(client, input.klientId)) {
        throw new BadRequestException("Dieser Klient ist archiviert und kann nicht mehr bearbeitet werden.");
      }
      const { rows } = await client.query(
        `INSERT INTO tagesbericht (mandant_id, klient_id, autor_id, datum, text)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [mandantId, input.klientId, benutzerId, input.datum, input.text.trim()]
      );
      const tagesberichtId = rows[0].id as string;

      for (const name of input.tagNamen ?? []) {
        await tagZuweisen(client, mandantId, tagesberichtId, name);
      }
      for (const dokument of input.dokumente ?? []) {
        await dokumentSpeichern(client, mandantId, tagesberichtId, benutzerId, dokument);
      }
      // In derselben Transaktion: scheitert ein angeheftetes Formular (fehlt
      // ein Pflichtfeld oder ein Pflicht-Formular), gibt es auch keinen
      // halben Tagesbericht ohne sein Formular.
      const { ersetzt } = await this.protokolle.angehefteteAbschliessen(client, {
        klientId: input.klientId,
        tagesberichtId,
        datum: input.datum,
        eingaben: input.protokolle ?? [],
      });
      // Freitext darf nur fehlen, wenn ein Formular an diesem Standort den
      // Tagesbericht ersetzt. Erst NACH dem Abschliessen pruefbar, weil das
      // Angebot vom Standort der Klient:in abhaengt; die Ausnahme rollt die
      // ganze Transaktion zurueck. Die Datenbank prueft es zusaetzlich (0077).
      if (!ersetzt && input.text.trim() === "") {
        throw new BadRequestException("Bitte einen Bericht schreiben.");
      }
      return ladeEinen(client, tagesberichtId, benutzerId);
    });
  }

  /**
   * Nur der Autor darf Text und Datum aendern: die Historie nennt, wer
   * bearbeitet hat, und fremde Berichte still umzuschreiben waere genau das,
   * was die Nachvollziehbarkeit verhindern soll. Die Historie selbst schreibt
   * ein Trigger (Migration 0069), nicht dieser Code.
   */
  async bearbeiten(tagesberichtId: string, input: { text?: string; datum?: string }): Promise<TagesberichtDto> {
    await this.darfSchreiben();
    const { benutzerId } = requireTenantContext();
    if (input.datum !== undefined && input.datum > heuteBerlin()) {
      throw new BadRequestException("Ein Tagesbericht darf nicht in der Zukunft liegen.");
    }
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<{ klient_id: string; autor_id: string | null }>(
        "SELECT klient_id, autor_id FROM tagesbericht WHERE id = $1",
        [tagesberichtId]
      );
      if (!rows[0] || !(await klientIstErlaubt(client, benutzerId, rows[0].klient_id))) {
        throw new NotFoundException("Tagesbericht nicht gefunden.");
      }
      if (await klientIstArchiviert(client, rows[0].klient_id)) {
        throw new BadRequestException("Dieser Klient ist archiviert und kann nicht mehr bearbeitet werden.");
      }
      if (rows[0].autor_id !== benutzerId) {
        throw new ForbiddenException("Nur die Autorin bzw. der Autor darf diesen Tagesbericht bearbeiten.");
      }
      await client.query(
        "UPDATE tagesbericht SET text = COALESCE($2, text), datum = COALESCE($3::date, datum) WHERE id = $1",
        [tagesberichtId, input.text ?? null, input.datum ?? null]
      );
      return ladeEinen(client, tagesberichtId, benutzerId);
    });
  }

  async historie(tagesberichtId: string): Promise<TagesberichtAenderungDto[]> {
    const { benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const klientId = await klientIdDesBerichts(client, tagesberichtId);
      if (!klientId || !(await klientIstErlaubt(client, benutzerId, klientId))) {
        throw new NotFoundException("Tagesbericht nicht gefunden.");
      }
      const { rows } = await client.query(
        `SELECT a.id, a.art, a.geaendert_am, b.name AS von, a.text_alt, a.text_neu,
                a.datum_alt, a.datum_neu, a.tag_name, a.dokument_name
         FROM tagesbericht_aenderung a
         LEFT JOIN benutzer b ON b.id = a.geaendert_von
         WHERE a.tagesbericht_id = $1
         ORDER BY a.geaendert_am DESC`,
        [tagesberichtId]
      );
      return rows.map((r) => ({
        id: r.id,
        art: r.art,
        geaendertAm: r.geaendert_am instanceof Date ? r.geaendert_am.toISOString() : r.geaendert_am,
        geaendertVonName: r.von,
        textAlt: r.text_alt,
        textNeu: r.text_neu,
        datumAlt: r.datum_alt,
        datumNeu: r.datum_neu,
        tagName: r.tag_name,
        dokumentName: r.dokument_name,
      }));
    });
  }

  /**
   * "Kann auch nachtraeglich hinzugefuegt werden" -- gleiches Muster wie
   * tagHinzufuegen(): ein Foto entsteht oft erst nach dem Schreiben des
   * Berichtstextes. Bewusst NICHT vom REVOKE UPDATE auf tagesbericht selbst
   * betroffen (0024) -- eine neue Zeile in tagesbericht_dokument aendert
   * nie den Berichtstext.
   */
  async dokumentHinzufuegen(
    tagesberichtId: string,
    dokument: { base64: string; dateiname: string; mimeType: string }
  ): Promise<TagesberichtDto> {
    await this.darfSchreiben();
    const { mandantId, benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const klientId = await klientIdDesBerichts(client, tagesberichtId);
      if (!klientId || !(await klientIstErlaubt(client, benutzerId, klientId))) {
        throw new NotFoundException("Tagesbericht nicht gefunden.");
      }
      if (await klientIstArchiviert(client, klientId)) {
        throw new BadRequestException("Dieser Klient ist archiviert und kann nicht mehr bearbeitet werden.");
      }
      await dokumentSpeichern(client, mandantId, tagesberichtId, benutzerId, dokument);
      return ladeEinen(client, tagesberichtId, benutzerId);
    });
  }

  async dokumentBild(
    tagesberichtId: string,
    dokumentId: string
  ): Promise<{ inhalt: Buffer; mimeType: string; dateiname: string; hash: string } | null> {
    const { benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<{
        inhalt: Buffer;
        mime_type: string;
        dateiname: string;
        inhalt_hash: string;
        klient_id: string;
      }>(
        `SELECT d.inhalt, d.mime_type, d.dateiname, d.inhalt_hash, t.klient_id
         FROM tagesbericht_dokument d
         JOIN tagesbericht t ON t.id = d.tagesbericht_id
         WHERE d.tagesbericht_id = $1 AND d.id = $2`,
        [tagesberichtId, dokumentId]
      );
      if (rows.length === 0) return null;
      if (!(await klientIstErlaubt(client, benutzerId, rows[0].klient_id))) return null;
      return { inhalt: rows[0].inhalt, mimeType: rows[0].mime_type, dateiname: rows[0].dateiname, hash: rows[0].inhalt_hash };
    });
  }

  /**
   * "Ein Tag kann auch nachtraeglich hinzugefuegt werden" -- deshalb ein
   * eigener Endpunkt statt nur beim Anlegen. Bewusst NICHT ueber das
   * REVOKE UPDATE auf tagesbericht selbst betroffen (siehe Migration
   * 0024): das aendert nur die Zuordnungstabelle, nie den Berichtstext.
   */
  async tagHinzufuegen(tagesberichtId: string, name: string): Promise<TagesberichtDto> {
    await this.darfSchreiben();
    const { mandantId, benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const klientId = await klientIdDesBerichts(client, tagesberichtId);
      if (!klientId || !(await klientIstErlaubt(client, benutzerId, klientId))) {
        throw new NotFoundException("Tagesbericht nicht gefunden.");
      }
      if (await klientIstArchiviert(client, klientId)) {
        throw new BadRequestException("Dieser Klient ist archiviert und kann nicht mehr bearbeitet werden.");
      }
      await tagZuweisen(client, mandantId, tagesberichtId, name);
      return ladeEinen(client, tagesberichtId, benutzerId);
    });
  }

  async tagEntfernen(tagesberichtId: string, tagId: string): Promise<void> {
    await this.darfSchreiben();
    const { benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const klientId = await klientIdDesBerichts(client, tagesberichtId);
      if (!klientId || !(await klientIstErlaubt(client, benutzerId, klientId))) {
        throw new NotFoundException("Tagesbericht nicht gefunden.");
      }
      if (await klientIstArchiviert(client, klientId)) {
        throw new BadRequestException("Dieser Klient ist archiviert und kann nicht mehr bearbeitet werden.");
      }
      await client.query("DELETE FROM tagesbericht_tag WHERE tagesbericht_id = $1 AND tag_id = $2", [
        tagesberichtId,
        tagId,
      ]);
    });
  }

  /** Vorschlagsliste zum Tippen -- Tags sind mandantweit geteiltes Vokabular,
   * keine klientbezogene Information, deshalb ohne Standort-Einschraenkung. */
  async tagsListe(): Promise<TagDto[]> {
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<TagDto>("SELECT id, name FROM tag ORDER BY name");
      return rows;
    });
  }
}

async function klientIdDesBerichts(client: PoolClient, tagesberichtId: string): Promise<string | null> {
  const { rows } = await client.query<{ klient_id: string }>("SELECT klient_id FROM tagesbericht WHERE id = $1", [
    tagesberichtId,
  ]);
  return rows[0]?.klient_id ?? null;
}

/**
 * Legt den Tag an, falls es ihn im Mandanten noch nicht gibt, und
 * verknuepft ihn -- "ON CONFLICT DO UPDATE" statt "DO NOTHING", nur damit
 * RETURNING auch im Konfliktfall die vorhandene Zeile liefert (reines
 * Idiom, name aendert sich dabei nicht). Wiederholtes Hinzufuegen
 * desselben Tags ist ein no-op (ON CONFLICT DO NOTHING auf der
 * Zuordnung).
 */
async function tagZuweisen(client: PoolClient, mandantId: string, tagesberichtId: string, name: string) {
  const bereinigt = name.trim();
  if (!bereinigt) return;
  const { rows } = await client.query(
    `INSERT INTO tag (mandant_id, name) VALUES ($1, $2)
     ON CONFLICT (mandant_id, name) DO UPDATE SET name = EXCLUDED.name
     RETURNING id`,
    [mandantId, bereinigt]
  );
  await client.query(
    `INSERT INTO tagesbericht_tag (mandant_id, tagesbericht_id, tag_id) VALUES ($1, $2, $3)
     ON CONFLICT DO NOTHING`,
    [mandantId, tagesberichtId, rows[0].id]
  );
}

async function dokumentSpeichern(
  client: PoolClient,
  mandantId: string,
  tagesberichtId: string,
  benutzerId: string,
  dokument: { base64: string; dateiname: string; mimeType: string }
) {
  const inhalt = dateiAusBase64(dokument.base64);
  const inhaltHash = createHash("sha256").update(inhalt).digest("hex");
  await client.query(
    `INSERT INTO tagesbericht_dokument (mandant_id, tagesbericht_id, dateiname, mime_type, inhalt, inhalt_hash, hochgeladen_von)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [mandantId, tagesberichtId, dokument.dateiname, dokument.mimeType, inhalt, inhaltHash, benutzerId]
  );
}

async function ladeEinen(client: PoolClient, id: string, benutzerId: string): Promise<TagesberichtDto> {
  const { rows } = await client.query(
    `${AUSWAHL} WHERE t.id = $1 GROUP BY t.id, k.vorname, k.nachname, b.name`,
    [id]
  );
  return zuDto(rows[0], benutzerId);
}

function zuDto(r: any, benutzerId: string): TagesberichtDto {
  return {
    id: r.id,
    klientId: r.klient_id,
    klientName: `${r.vorname} ${r.nachname}`,
    klientSortierName: `${r.nachname}, ${r.vorname}`,
    autorName: r.autor_name,
    datum: r.datum,
    text: r.text,
    tags: r.tags,
    dokumente: r.dokumente,
    anzahlAenderungen: r.anzahl_aenderungen,
    bearbeitbar: r.autor_id !== null && r.autor_id === benutzerId,
    protokolle: (r.protokolle as { id: string; formularName: string; definition: FormularDefinition; werte: FeldWerte }[]).map((p) => ({
      id: p.id,
      formularName: p.formularName,
      kurzfassung: protokollKurzfassung(p.definition, p.werte),
    })),
  };
}
