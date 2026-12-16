import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { amtIdErmitteln } from "../aemter/amt-zuordnung";
import { belegungEinfuegen, belegungFehler } from "../belegungen/belegung.service";
import { kostenuebernahmeEinfuegen, kostenuebernahmeFehler } from "../kostenuebernahmen/kostenuebernahme.service";
import { regelnAnstossen } from "../aufgaben/regel-anstoss";
import { formularEntwurfAnheften } from "../protokolle/protokoll.service";
import { KLIENT_VORLAGE_ZUSATZFELDER, type KlientVorlageZusatzfeld } from "@zimmerakte/shared";
import { isPgError } from "../common/pg-error";
import { DatabaseService } from "../database/database.service";
import { requireTenantContext } from "../common/tenant-context";
import { ermittleErlaubteStandortIds, klientIstArchiviert, klientIstErlaubt, klientStandortBedingung } from "../common/standort-restriction";
import { RechteService } from "../rechte/rechte.service";
import { AuditService } from "../audit/audit.service";
import type { KlientArchivPdfEintrag } from "./klient-archiv.service";

const ANONYM_PLATZHALTER = "Anonymisiert";

export interface KlientListEintrag {
  id: string;
  vorname: string;
  nachname: string;
  aktenzeichen: string;
  amt: string;
  amtId: string;
  hzlRhythmus: "monatlich" | "woechentlich";
  aktuellesZimmer:
    | { id: string; nummer: string; standortName: string; belegungId: string; einzug: string; auszug: string | null; auszugGeplant: string | null }
    | null;
  anonymisiertAm: string | null;
  archiviertAm: string | null;
  bildVersion: string | null;
}

export interface KlientWartelisteEintrag {
  eintragId: string;
  zimmerId: string;
  zimmerNummer: string;
  standortName: string;
  eingetragenAm: string;
}

export interface KlientStammdaten {
  geburtsort: string | null;
  nationalitaet: string | null;
  sorgeberechtigt: string | null;
  bezugsbetreuerId: string | null;
  bezugsbetreuerName: string | null;
  betreuungsstunden: string | null;
  telefon: string | null;
  sprachen: string | null;
  anmerkungen: string | null;
  personaldokumente: string | null;
  bankkonto: string | null;
  iban: string | null;
  hzlAuszahlungsart: "bar" | "ueberweisung";
  jugendamtAdresse: string | null;
  jugendamtSachbearbeiter: string | null;
  jugendamtStellenzeichen: string | null;
  jugendamtTelefon: string | null;
  jugendamtEmail: string | null;
  wjhName: string | null;
  wjhTelefon: string | null;
  wjhEmail: string | null;
  personensorgeberechtigte: string | null;
  besuchskontakte: string | null;
  krankenkasse: string | null;
  versichertennummer: string | null;
  medikamente: string | null;
  diagnosen: string | null;
  allergien: string | null;
  besonderheitenGesundheitlich: string | null;
  besonderheitenPsychisch: string | null;
  schule: string | null;
  klassenstufe: string | null;
  schulabschluesse: string | null;
  foerderbedarfe: string | null;
  vorherigeEinrichtungTraeger: string | null;
  vorherigeEinrichtungKontakt: string | null;
  vorherigeEinrichtungAnfrageAm: string | null;
  vorherigeEinrichtungEinzugAm: string | null;
  vorherigeEinrichtungAuszugAm: string | null;
  aktualisiertAm: string;
}

export interface KlientKontakt {
  id: string;
  beziehung: string | null;
  name: string;
  adresse: string | null;
  email: string | null;
  telefon: string | null;
}

export interface KlientDetail extends KlientListEintrag {
  geburtsdatum: string | null;
  aufnahmeAm: string | null;
  entlassenAm: string | null;
  stammdaten: KlientStammdaten | null;
  kontakte: KlientKontakt[];
  archiviertVonName: string | null;
  archivPdfs: KlientArchivPdfEintrag[];
  wartelisten: KlientWartelisteEintrag[];
}

@Injectable()
export class KlientService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService,
    private readonly audit: AuditService
  ) {}

  /**
   * archiviert=false (Standard): nur aktive Klient:innen -- die allgemeine
   * Liste soll nicht mit Jahren an ausgezogenen/archivierten Akten
   * zuwachsen. archiviert=true: nur archivierte, fuer den Archiv-Reiter.
   * Dieser Filter ist zugleich der zentrale Hebel gegen versehentliche
   * Aktionen auf archivierten Klient:innen -- jede Klient-Auswahl im
   * Frontend, die von dieser Liste speist, schliesst sie damit automatisch
   * aus (siehe common/standort-restriction.ts::klientIstArchiviert() fuer
   * die serverseitige zweite Verteidigungslinie).
   */
  async findeAlle(archiviert = false): Promise<KlientListEintrag[]> {
    const ctx = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const erlaubteStandorte = await ermittleErlaubteStandortIds(client, ctx.benutzerId);
      const params: unknown[] = [];
      const bedingungen = [
        klientStandortBedingung(erlaubteStandorte, "k", params),
        archiviert ? "k.archiviert_am IS NOT NULL" : "k.archiviert_am IS NULL",
      ];

      const { rows } = await client.query(
        `
        SELECT
          k.id, k.vorname, k.nachname, k.aktenzeichen, a.bezeichnung AS amt, k.amt_id, k.hzl_rhythmus, k.anonymisiert_am, k.archiviert_am,
          z.id AS zimmer_id, z.nummer AS zimmer_nummer, s.name AS standort_name, b.id AS belegung_id,
          b.einzug, b.auszug, b.auszug_geplant, left(pb.inhalt_hash, 12) AS bild_version
        FROM klient k
        JOIN amt a ON a.id = k.amt_id
        LEFT JOIN klient_profilbild pb ON pb.klient_id = k.id
        LEFT JOIN belegung b ON b.klient_id = k.id
          AND b.einzug <= CURRENT_DATE AND (b.auszug IS NULL OR b.auszug > CURRENT_DATE)
        LEFT JOIN zimmer z ON z.id = b.zimmer_id
        LEFT JOIN standort s ON s.id = z.standort_id
        WHERE ${bedingungen.join(" AND ")}
        ORDER BY k.nachname, k.vorname
        `,
        params
      );
      return rows.map(zuListEintrag);
    });
  }

  /**
   * Neue Klient:in -- auf Wunsch mit Einzug, Kostenuebernahme ab Einzug und
   * den ersten Stammdaten in EINER Transaktion (Konzept 13.12.2026, Stufe 2).
   * Ist das Zimmer inzwischen voll oder ueberschneidet sich etwas, entsteht
   * gar nichts: keine Klient:in ohne Zimmer, die danach doppelt angelegt wird.
   * Kapazitaet und Ueberlappung prueft weiter die Datenbank (belegung.service.ts).
   */
  async anlegen(input: {
    vorname: string;
    nachname: string;
    geburtsdatum: string;
    aktenzeichen: string;
    amtId?: string;
    amt?: string;
    hzlRhythmus: "monatlich" | "woechentlich";
    telefon?: string;
    jugendamtSachbearbeiter?: string;
    bezugsbetreuerId?: string;
    betreuungsstunden?: string;
    hzlAuszahlungsart?: "bar" | "ueberweisung";
    einzug?: { zimmerId: string; datum: string; kostenuebernahme: boolean; kostenuebernahmeBis?: string };
    /** Weitere Stammdaten aus einer Aufnahme-Vorlage (nur Spalten aus KLIENT_VORLAGE_ZUSATZFELDER). */
    zusatz?: Partial<Record<KlientVorlageZusatzfeld, string>>;
    /** Aufnahme-Vorlage: deren Formulare hängen danach als Entwurf an der Akte. */
    vorlageId?: string;
  }) {
    // Rechte vor withTenant: hatRecht() oeffnet eine eigene Verbindung. Einzug
    // und Kostenuebernahme im selben Schritt brauchen dieselben Rechte wie
    // einzeln (belegung.service.ts, kostenuebernahme.service.ts) -- sonst
    // waere der Dialog ein Umweg darum herum.
    await this.rechte.verlange("klienten", "anlegen", "Neue Klient:innen darf nur anlegen, wer das Recht dazu hat.");
    if (input.einzug) {
      await this.rechte.verlange("zimmer", "belegen", "Den Einzug darf nur eintragen, wer Zimmer belegen darf.");
      if (input.einzug.kostenuebernahme) {
        await this.rechte.verlange("kostenuebernahmen", "anlegen", "Die Kostenübernahme darf nur eintragen, wer Kostenübernahmen anlegen darf.");
      }
    }
    const { mandantId, benutzerId } = requireTenantContext();
    const ctx = { mandantId, benutzerId };
    let ergebnis;
    try {
      ergebnis = await this.db.withTenant(async (client) => {
        const amtId = await amtIdErmitteln(client, mandantId, input);
        const { rows } = await client.query(
          `INSERT INTO klient (mandant_id, vorname, nachname, geburtsdatum, aktenzeichen, amt_id, hzl_rhythmus)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id`,
          [mandantId, input.vorname, input.nachname, input.geburtsdatum, input.aktenzeichen, amtId, input.hzlRhythmus]
        );
        const klientId: string = rows[0].id;

        const stammdaten: [string, string | undefined][] = [
          ["telefon", input.telefon],
          ["jugendamt_sachbearbeiter", input.jugendamtSachbearbeiter],
          ["bezugsbetreuer_id", input.bezugsbetreuerId],
          ["betreuungsstunden", input.betreuungsstunden],
          ["hzl_auszahlungsart", input.hzlAuszahlungsart],
        ];
        // Spaltennamen kommen aus der festen Liste (zod im Controller, CHECK in 0103), nie aus Freitext.
        for (const [spalte, wert] of Object.entries(input.zusatz ?? {})) {
          if (spalte in KLIENT_VORLAGE_ZUSATZFELDER) stammdaten.push([spalte, wert]);
        }
        const gesetzt = stammdaten.filter(([, w]) => w !== undefined && w !== "");
        if (gesetzt.length) {
          if (input.bezugsbetreuerId) {
            const { rows: b } = await client.query("SELECT 1 FROM benutzer WHERE id = $1", [input.bezugsbetreuerId]);
            if (b.length === 0) throw new NotFoundException("Bezugsbetreuer:in nicht gefunden.");
          }
          const spalten = ["mandant_id", "klient_id", ...gesetzt.map(([sp]) => sp), "aktualisiert_von"];
          const werte = [mandantId, klientId, ...gesetzt.map(([, w]) => w), benutzerId];
          await client.query(
            `INSERT INTO klient_stammdaten (${spalten.join(", ")}) VALUES (${werte.map((_, i) => `$${i + 1}`).join(", ")})`,
            werte
          );
        }

        if (input.einzug) {
          const belegung = await belegungEinfuegen(client, ctx, { zimmerId: input.einzug.zimmerId, klientId, einzug: input.einzug.datum });
          if (input.einzug.kostenuebernahme) {
            await kostenuebernahmeEinfuegen(client, ctx, { klientId, amtId, von: belegung.einzug, bis: input.einzug.kostenuebernahmeBis ?? null });
          }
        }
        // Formulare der Vorlage als Entwurf anheften -- NACH dem Einzug, weil
        // das Angebot vom Standort der Klient:in abhängt (ladeAngebot).
        const nichtAngeheftet: string[] = [];
        if (input.vorlageId) {
          const { rows: vf } = await client.query<{ id: string; name: string }>(
            `SELECT f.id, f.name FROM klient_vorlage_formular vf JOIN formular f ON f.id = vf.formular_id
             WHERE vf.vorlage_id = $1 ORDER BY vf.position`,
            [input.vorlageId]
          );
          const darf = vf.length > 0 && (await this.rechte.hatRecht("protokolle", "ausfuellen"));
          for (const f of vf) {
            if (!darf || !(await formularEntwurfAnheften(client, ctx, klientId, f.id))) nichtAngeheftet.push(f.name);
          }
        }

        // Dieselbe Sicht wie GET /klienten/:id -- dann zeigt die Akte nach dem
        // Anlegen sofort Zimmer und Stammdaten, ohne zweiten Abruf. Wer auf
        // Einrichtungen beschraenkt ist, sieht eine Klient:in ohne Zimmer dort
        // nicht (standort-restriction.ts); dann nur die Kopfdaten wie bisher.
        const detail = await this.holeDetail(client, benutzerId, klientId);
        if (detail) return { ...detail, formulareNichtAngeheftet: nichtAngeheftet };
        return {
          id: klientId,
          vorname: input.vorname,
          nachname: input.nachname,
          geburtsdatum: input.geburtsdatum,
          aktenzeichen: input.aktenzeichen,
          amtId,
          amt: (await client.query("SELECT bezeichnung FROM amt WHERE id = $1", [amtId])).rows[0].bezeichnung,
          hzlRhythmus: input.hzlRhythmus,
          aktuellesZimmer: null,
          formulareNichtAngeheftet: nichtAngeheftet,
        };
      });
    } catch (err) {
      if (isPgError(err) && err.code === "23505") {
        throw new ConflictException("Dieses Aktenzeichen ist schon vergeben.");
      }
      throw kostenuebernahmeFehler(belegungFehler(err));
    }
    // Aufgabenregeln (Auslöser Einzug, Bezugsbetreuung) sofort, nicht erst im stuendlichen Lauf.
    if (input.einzug || input.bezugsbetreuerId) await regelnAnstossen(this.db);
    return ergebnis;
  }

  /**
   * GET /klienten/:id -- das Oeffnen der Akte. Das Recht steht hier und nicht
   * in findeEinen(), weil Aktionen wie Archivieren oder Anonymisieren danach
   * ebenfalls die Akte zurueckgeben; wer nur archivieren darf, soll nicht
   * nach erledigter Aktion ein 403 sehen.
   *
   * Aus demselben Grund steht auch der Protokolleintrag nur hier: das Audit-Log
   * soll nachweisen, wer eine Akte angesehen hat (Kopf von
   * migrations/0044_audit_log.sql), nicht jede Antwort einer Aktion doppeln.
   * Eintrag und Lesen laufen in EINER Transaktion -- scheitert der Eintrag,
   * gibt es auch keine Akte. Ein Zugriff ohne Spur waere genau die Lücke, die
   * das Protokoll schließen soll. Erst nach der Sichtbarkeitsprüfung, damit
   * ein 404 (fremder Standort, fremder Träger) keinen Eintrag erzeugt.
   * Im Eintrag stehen nur Kennungen, keine Inhalte der Akte.
   */
  async akteLesen(id: string): Promise<KlientDetail> {
    await this.rechte.verlange("klienten", "lesen-akte", "Die Akte darf nur öffnen, wer Akten lesen darf.");
    const ctx = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const detail = await this.holeDetail(client, ctx.benutzerId, id);
      if (!detail) throw new NotFoundException("Klient nicht gefunden.");
      await this.audit.protokollieren(client, {
        modul: "klienten",
        aktion: "lesen-akte",
        objektTyp: "klient",
        objektId: id,
      });
      return detail;
    });
  }

  async findeEinen(id: string): Promise<KlientDetail> {
    const ctx = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const detail = await this.holeDetail(client, ctx.benutzerId, id);
      if (!detail) throw new NotFoundException("Klient nicht gefunden.");
      return detail;
    });
  }

  /**
   * Recht auf Loeschung (Art. 17 DSGVO) -- kein Hard-Delete, siehe Kommentar
   * in migrations/0027_klient_anonymisierung.sql: Kassenbuchungen und
   * Rechnungen haengen per klient_id an dieser Zeile und muessen als Belege
   * gegenueber dem Amt erhalten bleiben. Ueberschrieben werden nur die
   * identifizierenden Felder (Name, Geburtsdatum); Aktenzeichen und Amt
   * bleiben, weil Kassenbuch/Rechnungen weiterhin darauf verweisen und beide
   * fuer sich genommen keine Person identifizieren.
   */
  /**
   * Amt und Aktenzeichen korrigieren (Zustaendigkeitswechsel, Tippfehler).
   * Bis 0102 sperrte die Datenbank beides ganz. Jede Aenderung schreibt ein
   * Trigger in klient_zuordnung_aenderung -- die Historie haengt nicht an
   * diesem Code. Kostenuebernahmen bleiben, wie sie sind: dort zaehlt, wer
   * damals gezahlt hat.
   */
  async zuordnungAendern(id: string, input: { amtId?: string; amt?: string; aktenzeichen?: string }): Promise<KlientDetail> {
    const ctx = requireTenantContext();
    if (!(await this.rechte.hatRecht("klienten", "bearbeiten"))) {
      throw new ForbiddenException("Amt und Aktenzeichen ändern darf nur, wer Klient:innen bearbeiten darf.");
    }
    try {
      await this.db.withTenant(async (client) => {
        if (!(await klientIstErlaubt(client, ctx.benutzerId, id))) throw new NotFoundException("Klient nicht gefunden.");
        if (await klientIstArchiviert(client, id)) {
          throw new BadRequestException("Dieser Klient ist archiviert und kann nicht mehr bearbeitet werden.");
        }
        const setzt: string[] = [];
        const werte: unknown[] = [id];
        if (input.amtId || input.amt) {
          werte.push(await amtIdErmitteln(client, ctx.mandantId, input));
          setzt.push(`amt_id = $${werte.length}`);
        }
        if (input.aktenzeichen !== undefined) {
          werte.push(input.aktenzeichen);
          setzt.push(`aktenzeichen = $${werte.length}`);
        }
        if (setzt.length > 0) await client.query(`UPDATE klient SET ${setzt.join(", ")} WHERE id = $1 AND anonymisiert_am IS NULL`, werte);
      });
    } catch (err) {
      if (isPgError(err) && err.code === "23505") throw new ConflictException("Dieses Aktenzeichen ist schon vergeben.");
      throw err;
    }
    return this.findeEinen(id);
  }

  async anonymisieren(id: string): Promise<KlientDetail> {
    const ctx = requireTenantContext();
    if (!(await this.rechte.hatRecht("klienten", "anonymisieren"))) {
      throw new ForbiddenException("Nur Bereichs- oder Einrichtungsleitung dürfen einen Klienten anonymisieren.");
    }
    return this.db.withTenant(async (client) => {
      const { rows: aktualisiert } = await client.query(
        `UPDATE klient
         SET vorname = $2, nachname = $3, geburtsdatum = NULL,
             anonymisiert_am = now(), anonymisiert_von = $4
         WHERE id = $1 AND anonymisiert_am IS NULL
         RETURNING id`,
        [id, ANONYM_PLATZHALTER, ANONYM_PLATZHALTER, ctx.benutzerId]
      );
      if (aktualisiert.length === 0) {
        const { rows: vorhanden } = await client.query("SELECT id FROM klient WHERE id = $1", [id]);
        if (vorhanden.length === 0) throw new NotFoundException("Klient nicht gefunden.");
        throw new ConflictException("Klient ist bereits anonymisiert.");
      }

      const detail = await this.holeDetail(client, ctx.benutzerId, id);
      if (!detail) throw new NotFoundException("Klient nicht gefunden.");
      return detail;
    });
  }

  private async holeDetail(client: import("pg").PoolClient, benutzerId: string, id: string): Promise<KlientDetail | null> {
    const erlaubteStandorte = await ermittleErlaubteStandortIds(client, benutzerId);
    const params: unknown[] = [id];
    const bedingung = klientStandortBedingung(erlaubteStandorte, "k", params);

    const { rows } = await client.query(
      `
      SELECT
        k.id, k.vorname, k.nachname, k.geburtsdatum, k.aktenzeichen, a.bezeichnung AS amt, k.amt_id, k.hzl_rhythmus, k.anonymisiert_am,
        k.archiviert_am, ab.name AS archiviert_von_name,
        z.id AS zimmer_id, z.nummer AS zimmer_nummer, s.name AS standort_name, b.id AS belegung_id,
        b.einzug, b.auszug, b.auszug_geplant, left(pb.inhalt_hash, 12) AS bild_version
      FROM klient k
      JOIN amt a ON a.id = k.amt_id
      LEFT JOIN klient_profilbild pb ON pb.klient_id = k.id
      LEFT JOIN benutzer ab ON ab.id = k.archiviert_von
      LEFT JOIN belegung b ON b.klient_id = k.id
        AND b.einzug <= CURRENT_DATE AND (b.auszug IS NULL OR b.auszug > CURRENT_DATE)
      LEFT JOIN zimmer z ON z.id = b.zimmer_id
      LEFT JOIN standort s ON s.id = z.standort_id
      WHERE k.id = $1 AND ${bedingung}
      `,
      params
    );
    if (rows.length === 0) return null;

    // Aufnahme-/Entlassungsdatum werden bewusst nicht gespeichert, sondern
    // aus den Belegungen abgeleitet (siehe migrations/0034_klient_stammdaten.sql):
    // Aufnahme = fruehester jemals erfasster Einzug (auch ein rein kuenftig
    // geplanter Einzug darf hier erscheinen), Entlassung = spaetester
    // ABGESCHLOSSENER Auszug, aber nur wenn AKTUELL kein laufender Aufenthalt
    // mehr besteht -- "laufend" heisst: Einzug schon erreicht UND (kein
    // Auszug gesetzt ODER der gesetzte Auszug liegt noch in der Zukunft).
    // Ohne den zweiten Teil wuerde ein heute schon eingetragener, aber erst
    // kuenftig faelliger Auszug den Klienten faelschlich sofort als
    // "entlassen" zeigen.
    const { rows: zeitraumRows } = await client.query(
      `
      SELECT
        MIN(einzug) AS aufnahme_am,
        CASE
          WHEN bool_or(einzug <= CURRENT_DATE AND (auszug IS NULL OR auszug > CURRENT_DATE)) THEN NULL
          ELSE MAX(auszug) FILTER (WHERE auszug <= CURRENT_DATE)
        END AS entlassen_am
      FROM belegung
      WHERE klient_id = $1
      `,
      [id]
    );

    // Wartelisten-Eintraege dieses Klienten (siehe migrations/0038) -- rein
    // informativ, Hinzufuegen/Entfernen laufen ueber die Zimmer-Route.
    const { rows: wartelisteRows } = await client.query(
      `
      SELECT w.id, w.zimmer_id, z.nummer AS zimmer_nummer, s.name AS standort_name, w.eingetragen_am
      FROM zimmer_warteliste w
      JOIN zimmer z ON z.id = w.zimmer_id
      JOIN standort s ON s.id = z.standort_id
      WHERE w.klient_id = $1
      ORDER BY w.eingetragen_am
      `,
      [id]
    );

    const { rows: stammdatenRows } = await client.query(
      `
      SELECT ks.*, b.name AS bezugsbetreuer_name
      FROM klient_stammdaten ks
      LEFT JOIN benutzer b ON b.id = ks.bezugsbetreuer_id
      WHERE ks.klient_id = $1
      `,
      [id]
    );

    const { rows: kontaktRows } = await client.query(
      `SELECT id, beziehung, name, adresse, email, telefon FROM klient_kontakt WHERE klient_id = $1 ORDER BY erstellt_am`,
      [id]
    );

    const { rows: archivRows } = await client.query(
      `SELECT a.id, a.erstellt_am, b.name AS erstellt_von_name
       FROM klient_archiv_pdf a
       LEFT JOIN benutzer b ON b.id = a.erstellt_von
       WHERE a.klient_id = $1
       ORDER BY a.erstellt_am DESC`,
      [id]
    );

    return {
      ...zuListEintrag(rows[0]),
      geburtsdatum: rows[0].geburtsdatum,
      aufnahmeAm: zeitraumRows[0].aufnahme_am,
      entlassenAm: zeitraumRows[0].entlassen_am,
      stammdaten: stammdatenRows.length > 0 ? zuStammdatenDto(stammdatenRows[0]) : null,
      kontakte: kontaktRows.map(zuKontaktDto),
      archiviertVonName: rows[0].archiviert_von_name,
      archivPdfs: archivRows.map((r) => ({ id: r.id, erstelltAm: r.erstellt_am, erstelltVonName: r.erstellt_von_name })),
      wartelisten: wartelisteRows.map((r) => ({
        eintragId: r.id,
        zimmerId: r.zimmer_id,
        zimmerNummer: r.zimmer_nummer,
        standortName: r.standort_name,
        eingetragenAm: r.eingetragen_am,
      })),
    };
  }
}

function zuListEintrag(r: any): KlientListEintrag {
  return {
    id: r.id,
    vorname: r.vorname,
    nachname: r.nachname,
    aktenzeichen: r.aktenzeichen,
    amt: r.amt,
    amtId: r.amt_id,
    hzlRhythmus: r.hzl_rhythmus,
    aktuellesZimmer: r.zimmer_id
      ? {
          id: r.zimmer_id,
          nummer: r.zimmer_nummer,
          standortName: r.standort_name,
          belegungId: r.belegung_id,
          einzug: r.einzug,
          auszug: r.auszug,
          auszugGeplant: r.auszug_geplant ?? null,
        }
      : null,
    anonymisiertAm: r.anonymisiert_am,
    archiviertAm: r.archiviert_am,
    bildVersion: r.bild_version ?? null,
  };
}

export function zuStammdatenDto(r: any): KlientStammdaten {
  return {
    geburtsort: r.geburtsort,
    nationalitaet: r.nationalitaet,
    sorgeberechtigt: r.sorgeberechtigt,
    bezugsbetreuerId: r.bezugsbetreuer_id,
    bezugsbetreuerName: r.bezugsbetreuer_name,
    betreuungsstunden: r.betreuungsstunden,
    telefon: r.telefon,
    sprachen: r.sprachen,
    anmerkungen: r.anmerkungen,
    personaldokumente: r.personaldokumente,
    bankkonto: r.bankkonto,
    iban: r.iban,
    hzlAuszahlungsart: r.hzl_auszahlungsart ?? "bar",
    jugendamtAdresse: r.jugendamt_adresse,
    jugendamtSachbearbeiter: r.jugendamt_sachbearbeiter,
    jugendamtStellenzeichen: r.jugendamt_stellenzeichen,
    jugendamtTelefon: r.jugendamt_telefon,
    jugendamtEmail: r.jugendamt_email,
    wjhName: r.wjh_name,
    wjhTelefon: r.wjh_telefon,
    wjhEmail: r.wjh_email,
    personensorgeberechtigte: r.personensorgeberechtigte,
    besuchskontakte: r.besuchskontakte,
    krankenkasse: r.krankenkasse,
    versichertennummer: r.versichertennummer,
    medikamente: r.medikamente,
    diagnosen: r.diagnosen,
    allergien: r.allergien,
    besonderheitenGesundheitlich: r.besonderheiten_gesundheitlich,
    besonderheitenPsychisch: r.besonderheiten_psychisch,
    schule: r.schule,
    klassenstufe: r.klassenstufe,
    schulabschluesse: r.schulabschluesse,
    foerderbedarfe: r.foerderbedarfe,
    vorherigeEinrichtungTraeger: r.vorherige_einrichtung_traeger,
    vorherigeEinrichtungKontakt: r.vorherige_einrichtung_kontakt,
    vorherigeEinrichtungAnfrageAm: r.vorherige_einrichtung_anfrage_am,
    vorherigeEinrichtungEinzugAm: r.vorherige_einrichtung_einzug_am,
    vorherigeEinrichtungAuszugAm: r.vorherige_einrichtung_auszug_am,
    aktualisiertAm: r.aktualisiert_am,
  };
}

export function zuKontaktDto(r: any): KlientKontakt {
  return {
    id: r.id,
    beziehung: r.beziehung,
    name: r.name,
    adresse: r.adresse,
    email: r.email,
    telefon: r.telefon,
  };
}
