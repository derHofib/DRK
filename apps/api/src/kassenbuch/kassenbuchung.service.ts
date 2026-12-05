import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import * as bcrypt from "bcryptjs";
import { createHash } from "node:crypto";
import { PoolClient } from "pg";
import { DatabaseService } from "../database/database.service";
import { requireTenantContext } from "../common/tenant-context";
import { dateiAusBase64 } from "../common/datei";
import {
  ermittleErlaubteStandortIds,
  klientIstArchiviert,
  klientIstErlaubt,
  klientStandortBedingung,
  standortIdBedingung,
  standortIstErlaubt,
} from "../common/standort-restriction";
import { isPgError } from "../common/pg-error";
import { RechteService } from "../rechte/rechte.service";
import { AuditService } from "../audit/audit.service";
import { erzeugeMonatsabschlussPdf } from "./kassenbuch-monatsabschluss-pdf";
import type {
  KassenbuchSaldenDto,
  KassenbuchSpartopfRolle,
  KassenbuchTeilEingabe,
  KassenbuchUeberblickDto,
  KassenbuchungDto,
  KassenbuchungTeilnehmerDto,
  KassenbuchungVerlaufDto,
  WochenuebersichtEintragDto,
} from "@zimmerakte/shared";
import { isoWoche } from "../common/iso-woche";
import { type BuchungsFilter, sichtbarkeitsBedingungen } from "./kassenbuch-sichtbarkeit";
import { auszahlungsplaeneLesen, spartopfAntraegeLesen } from "./kassenbuch-lesen";
import {
  faelligeMonatsumbuchungen,
  hausAmTagLesen,
  heuteIso,
  montagDerWoche,
  ohneBelegZaehlen,
  regelnLaufenAus,
  wochenVorschlaege,
} from "./kassenbuch-regeln-lesen";

// SQLSTATE-Codes, kein geratener String -- siehe
// https://www.postgresql.org/docs/current/errcodes-appendix.html
const UNIQUE_VIOLATION = "23505";

// Custom-SQLSTATE aus kassenbuchung_stornoantrag_vier_augen_pruefen()
// (migrations/0045) -- kein Standard-Code, siehe dort. Greift in der Praxis
// vor allem als Gegenprobe/Fallback: der Normalfall (buchende Person stellt
// selbst den Antrag) wird in stornoBeantragen() schon vorher abgefangen,
// damit es dort eine verstaendliche Meldung statt einen rohen DB-Fehler gibt.
const STORNO_VIER_AUGEN_VERLETZT = "ZA002";

// Custom-SQLSTATE aus kassenbuchung_spartopf_pruefen() (Migration 0094): der
// Topf angespart faellt unter null.
export const SPARTOPF_REICHT_NICHT = "ZA003";

export function datumDeutsch(iso: string): string {
  const [j, m, t] = iso.slice(0, 10).split("-");
  return `${t}.${m}.${j}`;
}

/** Freigabe fuer Auszahlungen aus dem Spartopf -- ohne Zeile gilt die Vorgabe (an). */
export async function spartopfFreigabeAn(client: PoolClient): Promise<boolean> {
  const { rows } = await client.query<{ spartopf_freigabe: boolean }>("SELECT spartopf_freigabe FROM kassenbuch_einstellung");
  return rows[0]?.spartopf_freigabe ?? true;
}

export interface KassenbuchungAnlegenEingabe {
  klientId?: string;
  standortId?: string;
  datum: string;
  betragCent: number;
  verwendungszweck?: string;
  /** Bei einer Sammelbuchung (teile) nicht noetig. */
  typId?: string;
  isoJahr?: number;
  isoWoche?: number;
  unterschriftBase64?: string;
  teilnehmerKlientIds?: string[];
  teilnehmerBenutzerIds?: string[];
  /** Vorgabe bar. Gilt fuer alle Teile einer Sammelbuchung. */
  zahlungsweg?: "bar" | "ueberweisung";
  zahlungsvermerk?: string;
  /** Sammelbuchung: 1..10 Teile, Summe = betragCent. */
  teile?: KassenbuchTeilEingabe[];
  /** Auszahlung aus dem Spartopf nach Freigabe (spartopf_antrag). */
  spartopfAntragId?: string;
  /** Nur bei einer Buchung am Haus: auf dieses Hauskonto statt in die Hauskasse (immer Überweisung). */
  hauskontoArtId?: string;
}

/**
 * Inhalt der Anfrage als Hash, damit ein wiederverwendeter Idempotenzschluessel
 * mit ANDEREM Inhalt auffaellt (Migration 0062). Normalisiert wie anlegen()
 * selbst normalisiert -- getrimmter Zweck, Teilnehmer ohne Duplikate und
 * sortiert --, sonst wuerde ein Client, der beim zweiten Versuch die Liste
 * anders ordnet, faelschlich als Fehler abgewiesen. Die Unterschrift geht als
 * eigener Hash ein statt als Bild, damit der Fingerabdruck klein bleibt.
 */
export function fingerabdruck(input: KassenbuchungAnlegenEingabe): string {
  const sortiert = (ids?: string[]) => [...new Set(ids ?? [])].sort();
  const normalisiert = [
    input.klientId ?? null,
    input.standortId ?? null,
    input.datum,
    input.betragCent,
    input.verwendungszweck?.trim() ?? "",
    input.typId ?? null,
    input.isoJahr ?? null,
    input.isoWoche ?? null,
    input.unterschriftBase64 ? createHash("sha256").update(input.unterschriftBase64).digest("hex") : null,
    sortiert(input.teilnehmerKlientIds),
    sortiert(input.teilnehmerBenutzerIds),
  ];
  // Neue Felder nur anhaengen, wenn gesetzt: ein Schluessel aus einer
  // Warteschlange von vor dieser Aenderung muss denselben Abdruck behalten.
  const zusatz = [
    input.zahlungsweg && input.zahlungsweg !== "bar" ? input.zahlungsweg : null,
    input.zahlungsvermerk?.trim() || null,
    input.teile?.map((t) => [t.typId, t.betragCent, t.verwendungszweck?.trim() ?? ""]) ?? null,
    input.spartopfAntragId ?? null,
    input.hauskontoArtId ?? null,
  ];
  if (zusatz.some((z) => z !== null)) (normalisiert as unknown[]).push(zusatz);
  return createHash("sha256").update(JSON.stringify(normalisiert)).digest("hex");
}

// Wiederkehrender Teil der SELECT-Liste/JOINs fuer eine Buchung -- klient_id
// UND standort_id sind seit Migration 0030 beide nullable (siehe
// kassenbuchung_klient_xor_standort), daher LEFT statt INNER JOIN.
// Neueste zuerst; Teile einer Sammelbuchung (gleiche Zeit, gleiche Nummer)
// nach Position, verfuegbar vor angespart.
const REIHENFOLGE = "b.datum DESC, b.erstellt_am DESC, b.belegnummer DESC, b.sammel_pos, b.topf DESC";

// kassenbuchung_typ ist seit 0094 ein LEFT JOIN: ein Startwert hat keinen Typ.
// Unterschrift und Storno-Antrag haengen bei einer Sammelbuchung am Kopf
// (Teil 1, Topf verfuegbar) -- jeder Teil zeigt sie deshalb ueber den Kopf.
export const BUCHUNG_SELECT = `
  SELECT b.id, b.belegnummer, b.klient_id, k.vorname, k.nachname, b.standort_id, s.name AS standort_name,
         b.datum, b.betrag_cent, b.verwendungszweck, b.typ_id, COALESCE(t.bezeichnung, 'Startwert') AS typ_bezeichnung,
         t.spartopf AS spartopf_rolle,
         b.hauskonto_art_id, ha.bezeichnung AS hauskonto_bezeichnung, hs.name AS hauskonto_standort_name,
         COALESCE(t.beleg_noetig, false) AS beleg_noetig,
         (SELECT count(*) FROM kassenbuchung_beleg bb
           WHERE bb.kassenbuchung_id = COALESCE(kopf.id, b.id) AND bb.ersetzt_am IS NULL)::int AS beleg_anzahl,
         b.ist_hzl, b.iso_jahr, b.iso_woche,
         b.storniert, b.storno_grund, b.gebucht_von,
         b.zahlungsweg, b.zahlungsvermerk, b.topf, b.herkunft, imp.dateiname AS import_datei, b.import_zeile,
         b.sammel_id, b.sammel_pos, (b.sammel_id IS NULL OR (b.sammel_pos = 1 AND b.topf = 'verfuegbar')) AS ist_kopf,
         (u.id IS NOT NULL) AS hat_unterschrift, mb.name AS gebucht_von_name,
         sa.id AS storno_antrag_id, sa.grund AS storno_antrag_grund,
         sab.name AS storno_beantragt_von_name, sa.beantragt_am AS storno_beantragt_am
  FROM kassenbuchung b
  LEFT JOIN klient k ON k.id = b.klient_id
  LEFT JOIN standort s ON s.id = b.standort_id
  LEFT JOIN kassenbuchung_typ t ON t.id = b.typ_id
  LEFT JOIN kassenbuch_import imp ON imp.id = b.import_id
  LEFT JOIN hauskonto_art ha ON ha.id = b.hauskonto_art_id
  LEFT JOIN standort hs ON hs.id = b.hauskonto_standort_id
  LEFT JOIN LATERAL (
    SELECT kk.id FROM kassenbuchung kk
    WHERE b.sammel_id IS NOT NULL AND kk.sammel_id = b.sammel_id AND kk.sammel_pos = 1 AND kk.topf = 'verfuegbar'
  ) kopf ON true
  LEFT JOIN unterschrift u ON u.kassenbuchung_id = COALESCE(kopf.id, b.id)
  LEFT JOIN benutzer mb ON mb.id = b.gebucht_von
  LEFT JOIN kassenbuchung_stornoantrag sa ON sa.kassenbuchung_id = COALESCE(kopf.id, b.id) AND sa.status = 'beantragt'
  LEFT JOIN benutzer sab ON sab.id = sa.beantragt_von
`;

@Injectable()
export class KassenbuchungService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService,
    private readonly audit: AuditService
  ) {}

  /**
   * Die Unterschriftspflicht fuer Auszahlungen ist eine
   * Mehrzeilen-Transaktions-Invariante (Buchung + Unterschrift zusammen
   * oder gar nicht) -- das laesst sich nicht als Constraint auf einer
   * einzelnen Tabelle ausdruecken, deshalb hier im Service, nicht in der
   * Datenbank. Alles, was sich als Ein-Tabellen-Constraint ausdruecken
   * liess (Ueberlappung, Eindeutigkeit, Aenderungsschutz), sitzt bewusst
   * in der Migration, nicht hier.
   *
   * Genau EINS von klientId/standortId muss gesetzt sein -- eine
   * Standort-Buchung (Spassgeld/Freizeitveranstaltung) gehoert dem ganzen
   * Haus, nicht einem einzelnen Klienten (siehe Migration 0030). Die
   * optionalen Teilnehmer (Klienten UND Mitarbeitende) sind rein
   * dokumentarisch -- wer teilgenommen hat, aendert nichts am Betrag.
   */
  async anlegen(input: KassenbuchungAnlegenEingabe): Promise<KassenbuchungDto> {
    return (await this.anlegenIdempotent(input)).buchung;
  }

  /**
   * anlegen() mit optionalem Idempotenzschluessel (Migration 0062): kommt
   * derselbe Schluessel von derselben Person mit demselben Inhalt noch einmal,
   * entsteht keine zweite Buchung -- die vorhandene wird zurueckgegeben,
   * wiederholt = true.
   */
  async anlegenIdempotent(
    input: KassenbuchungAnlegenEingabe,
    idempotenzSchluessel?: string
  ): Promise<{ buchung: KassenbuchungDto; wiederholt: boolean }> {
    const { mandantId, benutzerId } = requireTenantContext();
    // Das Recht stand in der Registry, wurde aber nirgends erzwungen: wer
    // eingeloggt war, konnte buchen. Die Vorab-Pruefung des Uebergabemodus
    // (darfBuchen) ist nur ehrlich, wenn dieselbe Frage hier verbindlich ist.
    if (!(await this.rechte.hatRecht("kassenbuch", "buchen"))) {
      throw new ForbiddenException("Für Kassenbuchungen fehlt die Berechtigung.");
    }
    const istAuszahlung = input.betragCent < 0;
    const verwendungszweck = input.verwendungszweck?.trim() ?? "";
    const zahlungsweg = input.zahlungsweg ?? "bar";
    const zahlungsvermerk = input.zahlungsvermerk?.trim() || null;

    if (Boolean(input.klientId) === Boolean(input.standortId)) {
      throw new BadRequestException("Entweder klientId oder standortId angeben, nicht beides und nicht keins.");
    }
    // Eine Unterschrift bei einer Ueberweisung saehe aus wie eine Barübergabe.
    if (zahlungsweg === "ueberweisung" && input.unterschriftBase64) {
      throw new BadRequestException("Bei einer Überweisung wird nicht unterschrieben.");
    }
    if (zahlungsweg === "bar" && zahlungsvermerk) {
      throw new BadRequestException("Ein Zahlungsvermerk gehört nur zu einer Überweisung.");
    }
    const teileRoh: KassenbuchTeilEingabe[] = input.teile?.length
      ? input.teile
      : input.typId
        ? [{ typId: input.typId, betragCent: input.betragCent, verwendungszweck }]
        : [];
    if (teileRoh.length === 0) throw new BadRequestException("Buchungstyp fehlt.");
    if (teileRoh.length > 10) throw new BadRequestException("Höchstens 10 Teile je Sammelbuchung.");
    if (teileRoh.some((t) => t.betragCent === 0 || (t.betragCent < 0) !== istAuszahlung)) {
      throw new BadRequestException("Alle Teile einer Sammelbuchung sind entweder Ausgabe oder Einnahme, keiner 0 €.");
    }
    if (teileRoh.reduce((s, t) => s + t.betragCent, 0) !== input.betragCent) {
      throw new BadRequestException("Die Summe der Teile stimmt nicht mit dem Betrag überein.");
    }

    const teilnehmerKlientIds = [...new Set(input.teilnehmerKlientIds ?? [])];
    const teilnehmerBenutzerIds = [...new Set(input.teilnehmerBenutzerIds ?? [])];
    const abdruck = idempotenzSchluessel ? fingerabdruck(input) : null;

    try {
      return await this.db.withTenant(async (client) => {
        // Vor allen fachlichen Pruefungen: ist die Buchung schon angekommen,
        // gilt sie -- auch wenn der Klient inzwischen archiviert oder der Typ
        // deaktiviert wurde. Die Warteschlange auf dem Geraet soll eine
        // laengst gebuchte Auszahlung nicht als "abgelehnt" anzeigen.
        if (idempotenzSchluessel) {
          const vorhanden = await this.wiederholung(client, idempotenzSchluessel, abdruck!, benutzerId);
          if (vorhanden) return { buchung: vorhanden, wiederholt: true };
        }

        // Ob "Verwendungszweck" Pflicht ist (und wie das Feld heisst) haengt
        // seit Migration 0035 am gewaehlten Typ, nicht mehr an einer festen
        // Zod-Regel -- deshalb hier statt im Controller geprueft. RLS
        // sorgt nebenbei dafuer, dass eine typId aus einem fremden
        // Mandanten hier schlicht nicht gefunden wird.
        const { rows: typRows } = await client.query<{
          id: string;
          kommentar_pflicht: boolean;
          ist_hzl: boolean;
          aktiv: boolean;
          spartopf: KassenbuchSpartopfRolle | null;
          hauskonto_art_id: string | null;
        }>("SELECT id, kommentar_pflicht, ist_hzl, aktiv, spartopf, hauskonto_art_id FROM kassenbuchung_typ WHERE id = ANY($1)", [
          [...new Set(teileRoh.map((t) => t.typId))],
        ]);
        const typen = new Map(typRows.map((t) => [t.id, t]));
        const teile = teileRoh.map((t) => {
          const typ = typen.get(t.typId);
          if (!typ) throw new NotFoundException("Kassenbuch-Typ nicht gefunden.");
          return { ...t, zweck: t.verwendungszweck?.trim() || (teileRoh.length === 1 ? verwendungszweck : ""), typ };
        });
        for (const t of teile) {
          if (!t.typ.aktiv) throw new BadRequestException("Dieser Kassenbuch-Typ ist deaktiviert.");
          if (t.typ.kommentar_pflicht && !t.zweck) throw new BadRequestException("Verwendungszweck darf nicht leer sein.");
          if (t.typ.ist_hzl && !input.klientId) {
            throw new BadRequestException("HZL ist ausschließlich für einen einzelnen Klienten möglich.");
          }
          if (t.typ.spartopf && !input.klientId) {
            throw new BadRequestException("Einen Spartopf gibt es nur für Klient:innen, nicht für die Hauskasse.");
          }
          if (t.typ.spartopf === "ansparen" && !istAuszahlung) {
            throw new BadRequestException("Spargeld wird beim Auszahlen angespart, nicht als Einnahme gebucht.");
          }
          // Einbehalten (Teil 5): Geld der Person geht auf ein Hauskonto. Nur
          // von einer Person, nur als Ausgabe -- eine Hausbuchung nimmt das
          // Hauskonto direkt (hauskontoArtId).
          if (t.typ.hauskonto_art_id && (!input.klientId || !istAuszahlung)) {
            throw new BadRequestException("Einbehalten wird nur vom Konto einer Person, als Ausgabe.");
          }
        }
        if (input.hauskontoArtId) {
          if (!input.standortId) throw new BadRequestException("Ein Hauskonto gibt es nur bei einer Buchung am Haus.");
          if (zahlungsweg !== "ueberweisung") {
            throw new BadRequestException("Ein Hauskonto hat keine eigene Kasse: Buchungen darauf laufen per Überweisung über das Trägerkonto. Bargeld bitte in der Hauskasse buchen.");
          }
          const { rows: hk } = await client.query("SELECT aktiv FROM hauskonto_art WHERE id = $1", [input.hauskontoArtId]);
          if (!hk[0]) throw new NotFoundException("Hauskonto nicht gefunden.");
          if (!hk[0].aktiv) throw new BadRequestException("Dieses Hauskonto ist gesperrt.");
        }
        if (teile.filter((t) => t.typ.ist_hzl).length > 1) {
          throw new BadRequestException("Eine Sammelbuchung kann höchstens einen HZL-Teil haben.");
        }
        if (input.teile?.length && teile.length < 2 && !teile.some((t) => t.typ.spartopf === "ansparen")) {
          throw new BadRequestException("Eine Sammelbuchung braucht mindestens zwei Teile.");
        }
        const auszahlenTeil = teile.find((t) => t.typ.spartopf === "auszahlen");
        if (auszahlenTeil && (teile.length > 1 || !istAuszahlung)) {
          throw new BadRequestException("Eine Auszahlung aus dem Spartopf ist immer eine eigene Ausgabe.");
        }
        // Echtes Geld bewegt sich nur bei Teilen, die keine Umbuchung sind --
        // nur dann braucht eine Barauszahlung die Unterschrift der Person.
        const bewegtGeld = teile.some((t) => t.typ.spartopf !== "ansparen" && !t.typ.hauskonto_art_id);
        if (istAuszahlung && zahlungsweg === "bar" && bewegtGeld && !input.unterschriftBase64) {
          throw new BadRequestException("Auszahlungen müssen mit einer Unterschrift bestätigt werden.");
        }

        if (input.klientId) {
          if (!(await klientIstErlaubt(client, benutzerId, input.klientId))) {
            throw new NotFoundException("Klient nicht gefunden.");
          }
          if (await klientIstArchiviert(client, input.klientId)) {
            throw new BadRequestException("Dieser Klient ist archiviert und kann nicht mehr bearbeitet werden.");
          }
        } else {
          if (!(await standortIstErlaubt(client, benutzerId, input.standortId!))) {
            throw new NotFoundException("Standort nicht gefunden.");
          }
        }
        // Vor dem Stichtag eines Startwerts gibt es keine erfassten Buchungen:
        // der Startwert enthaelt sie schon (sonst zaehlten sie doppelt).
        const { rows: sw } = await client.query<{ datum: string }>(
          `SELECT max(datum)::text AS datum FROM kassenbuchung
           WHERE herkunft = 'startwert' AND NOT storniert AND (klient_id = $1 OR standort_id = $2)`,
          [input.klientId ?? null, input.standortId ?? null]
        );
        if (sw[0]?.datum && input.datum < sw[0].datum) {
          throw new BadRequestException(`Vor dem Stichtag des Startwerts (${datumDeutsch(sw[0].datum)}) kann nicht gebucht werden.`);
        }

        // Auszahlung aus dem Spartopf: mit eingeschalteter Freigabe nur auf
        // einen freigegebenen Antrag, der genau zu dieser Buchung passt.
        let antragId: string | null = null;
        if (auszahlenTeil) {
          const freigabe = await spartopfFreigabeAn(client);
          if (input.spartopfAntragId) {
            const { rows: a } = await client.query(
              "SELECT klient_id, betrag_cent, zahlungsweg, status FROM spartopf_antrag WHERE id = $1 FOR UPDATE",
              [input.spartopfAntragId]
            );
            if (!a[0] || a[0].klient_id !== input.klientId) throw new NotFoundException("Antrag nicht gefunden.");
            if (a[0].status !== "freigegeben") throw new ConflictException("Dieser Antrag ist nicht (mehr) freigegeben.");
            if (a[0].betrag_cent !== -input.betragCent || a[0].zahlungsweg !== zahlungsweg) {
              throw new BadRequestException("Betrag und Zahlungsweg müssen dem freigegebenen Antrag entsprechen.");
            }
            antragId = input.spartopfAntragId;
          } else if (freigabe) {
            throw new BadRequestException("Eine Auszahlung aus dem Spartopf braucht die Freigabe einer Leitung.");
          }
        } else if (input.spartopfAntragId) {
          throw new BadRequestException("Ein Spartopf-Antrag gehört nur zu einer Auszahlung aus dem Spartopf.");
        }

        if (teilnehmerKlientIds.length > 0) {
          const { rows } = await client.query("SELECT id FROM klient WHERE id = ANY($1)", [teilnehmerKlientIds]);
          if (rows.length !== teilnehmerKlientIds.length) {
            throw new NotFoundException("Mindestens ein ausgewählter Teilnehmer (Klient) wurde nicht gefunden.");
          }
        }
        if (teilnehmerBenutzerIds.length > 0) {
          const { rows } = await client.query("SELECT id FROM benutzer WHERE id = ANY($1)", [teilnehmerBenutzerIds]);
          if (rows.length !== teilnehmerBenutzerIds.length) {
            throw new NotFoundException("Mindestens ein ausgewählter Teilnehmer (Mitarbeiter) wurde nicht gefunden.");
          }
        }

        // Zeilen bauen: Spargeld wird zur Umbuchung (zwei Zeilen, eine
        // Position), die Anschaffung aus Erspartem eine Ausgabe aus dem Topf
        // angespart, alles andere eine normale Zeile im Topf verfuegbar.
        let iso = { jahr: input.isoJahr ?? null, woche: input.isoWoche ?? null } as { jahr: number | null; woche: number | null };
        if (teile.some((t) => t.typ.ist_hzl) && (iso.jahr === null || iso.woche === null)) {
          const w = isoWoche(new Date(`${input.datum}T12:00:00`));
          iso = { jahr: w.jahr, woche: w.woche };
        }
        // Einbehaltenes Geld geht an das Haus, in dem die Person am Buchungstag
        // wohnt (wie der DATEV-Export den Standort bestimmt). Ohne Belegung
        // gibt es kein Haus -- dann lieber ablehnen als raten.
        let hausAmTag: string | null = null;
        if (teile.some((t) => t.typ.hauskonto_art_id)) {
          hausAmTag = await hausAmTagLesen(client, input.klientId!, input.datum);
          if (!hausAmTag) throw new BadRequestException("Für einbehaltenes Geld braucht die Person am Buchungstag eine Belegung (Haus).");
        }
        type Zeile = {
          pos: number;
          topf: "verfuegbar" | "angespart";
          betrag: number;
          weg: string;
          zweck: string;
          typId: string;
          hzl: boolean;
          hauskonto: string | null;
          haus: string | null;
        };
        const zeilen: Zeile[] = [];
        teile.forEach((t, i) => {
          const pos = i + 1;
          if (t.typ.spartopf === "ansparen") {
            zeilen.push({ pos, topf: "verfuegbar", betrag: t.betragCent, weg: "umbuchung", zweck: t.zweck, typId: t.typId, hzl: false, hauskonto: null, haus: null });
            zeilen.push({ pos, topf: "angespart", betrag: -t.betragCent, weg: "umbuchung", zweck: t.zweck, typId: t.typId, hzl: false, hauskonto: null, haus: null });
          } else if (t.typ.hauskonto_art_id) {
            zeilen.push({ pos, topf: "verfuegbar", betrag: t.betragCent, weg: "umbuchung", zweck: t.zweck, typId: t.typId, hzl: false, hauskonto: t.typ.hauskonto_art_id, haus: hausAmTag });
          } else {
            const topf = t.typ.spartopf === "auszahlen" ? "angespart" : "verfuegbar";
            zeilen.push({
              pos,
              topf,
              betrag: t.betragCent,
              weg: zahlungsweg,
              zweck: t.zweck,
              typId: t.typId,
              hzl: t.typ.ist_hzl,
              hauskonto: input.hauskontoArtId ?? null,
              haus: null,
            });
          }
        });
        const istSammel = zeilen.length > 1;
        let sammelId: string | null = null;
        if (istSammel) {
          const { rows: s } = await client.query<{ id: string }>(
            `INSERT INTO kassenbuchung_sammel (mandant_id, klient_id, standort_id, datum, zahlungsweg, richtung, gebucht_von)
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
            [mandantId, input.klientId ?? null, input.standortId ?? null, input.datum, zahlungsweg, istAuszahlung ? "ausgabe" : "einnahme", benutzerId]
          );
          sammelId = s[0].id;
        }

        let buchungId = "";
        for (const [i, z] of zeilen.entries()) {
          const kopf = i === 0;
          const { rows } = await client.query(
            `INSERT INTO kassenbuchung (mandant_id, klient_id, standort_id, datum, betrag_cent, verwendungszweck, typ_id, ist_hzl, iso_jahr, iso_woche, gebucht_von,
                                        idempotenz_schluessel, idempotenz_fingerabdruck, zahlungsweg, zahlungsvermerk, topf, sammel_id, sammel_pos,
                                        hauskonto_art_id, hauskonto_standort_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)
             RETURNING id`,
            [
              mandantId,
              input.klientId ?? null,
              input.standortId ?? null,
              input.datum,
              z.betrag,
              z.zweck,
              z.typId,
              z.hzl,
              z.hzl ? iso.jahr : (input.isoJahr ?? null),
              z.hzl ? iso.woche : (input.isoWoche ?? null),
              benutzerId,
              kopf ? (idempotenzSchluessel ?? null) : null,
              kopf ? abdruck : null,
              z.weg,
              z.weg === "ueberweisung" ? zahlungsvermerk : null,
              z.topf,
              sammelId,
              sammelId ? z.pos : null,
              z.hauskonto,
              z.haus,
            ]
          );
          if (kopf) buchungId = rows[0].id;
        }

        for (const teilnehmerKlientId of teilnehmerKlientIds) {
          await client.query(
            "INSERT INTO kassenbuchung_teilnehmer (mandant_id, kassenbuchung_id, klient_id) VALUES ($1, $2, $3)",
            [mandantId, buchungId, teilnehmerKlientId]
          );
        }
        for (const teilnehmerBenutzerId of teilnehmerBenutzerIds) {
          await client.query(
            "INSERT INTO kassenbuchung_teilnehmer (mandant_id, kassenbuchung_id, benutzer_id) VALUES ($1, $2, $3)",
            [mandantId, buchungId, teilnehmerBenutzerId]
          );
        }

        // Eine Unterschrift fuer die ganze Sammelbuchung -- am Kopf.
        if (input.unterschriftBase64) {
          const bild = dateiAusBase64(input.unterschriftBase64);
          const bildHash = createHash("sha256").update(bild).digest("hex");
          await client.query(
            "INSERT INTO unterschrift (mandant_id, kassenbuchung_id, bild, bild_hash) VALUES ($1, $2, $3, $4)",
            [mandantId, buchungId, bild, bildHash]
          );
        }
        if (antragId) {
          await client.query(
            "UPDATE spartopf_antrag SET status = 'ausgezahlt', kassenbuchung_id = $1 WHERE id = $2 AND status = 'freigegeben'",
            [buchungId, antragId]
          );
        }

        return { buchung: await this.findeEineIntern(client, buchungId), wiederholt: false };
      });
    } catch (err) {
      if (isPgError(err) && err.code === SPARTOPF_REICHT_NICHT) {
        throw new BadRequestException("Der Spartopf reicht für diese Auszahlung nicht.");
      }
      if (isPgError(err) && err.code === UNIQUE_VIOLATION) {
        // Zwei Versuche mit demselben Schluessel gleichzeitig: beide haben
        // oben nichts gefunden, der zweite wartet am Index, bis der erste
        // committet, und scheitert dann. Welcher Index dabei zuerst anschlaegt
        // (Idempotenz oder HZL-Woche), legt Postgres fest, nicht wir --
        // deshalb hier nicht am Constraint-Namen unterscheiden, sondern
        // nachsehen, ob unter dem Schluessel inzwischen eine Buchung steht.
        if (idempotenzSchluessel) {
          const vorhanden = await this.db.withTenant((client) =>
            this.wiederholung(client, idempotenzSchluessel, abdruck!, benutzerId)
          );
          if (vorhanden) return { buchung: vorhanden, wiederholt: true };
        }
        throw new ConflictException("Für diese Kalenderwoche wurde für diesen Klienten bereits eine HZL-Zahlung erfasst.");
      }
      throw err;
    }
  }

  /**
   * Die Buchung, die unter diesem Schluessel schon angelegt wurde -- oder null.
   * Nur fuer dieselbe Person und denselben Inhalt: sonst ist es kein
   * Wiederholungsversuch, und die Antwort wuerde einer anderen Person eine
   * Buchung zeigen, die sie vielleicht gar nicht sehen darf (Standort).
   */
  private async wiederholung(
    client: PoolClient,
    schluessel: string,
    abdruck: string,
    benutzerId: string
  ): Promise<KassenbuchungDto | null> {
    const { rows } = await client.query<{ id: string; idempotenz_fingerabdruck: string; gebucht_von: string | null }>(
      "SELECT id, idempotenz_fingerabdruck, gebucht_von FROM kassenbuchung WHERE idempotenz_schluessel = $1",
      [schluessel]
    );
    if (rows.length === 0) return null;
    if (rows[0].gebucht_von !== benutzerId || rows[0].idempotenz_fingerabdruck !== abdruck) {
      throw new ConflictException(
        "Dieser Idempotenzschlüssel wurde bereits für eine andere Buchung verwendet."
      );
    }
    return this.findeEineIntern(client, rows[0].id);
  }

  /**
   * Stellt einen Storno-Antrag. Jede Rolle darf das (auch ein Betreuer, der
   * die Buchung nicht mehr selbst rueckgaengig machen kann) -- ob er sofort
   * wirksam wird, haengt von ZWEI Bedingungen ab: die antragstellende
   * Person braucht das Recht kassenbuch.storno-entscheiden, UND sie darf
   * nicht selbst die buchende Person sein (Vier-Augen-Prinzip, siehe
   * Migration 0045 -- dort als Trigger hart erzwungen, auch fuer
   * Geschaeftsfuehrung, hier zusaetzlich mit einer verstaendlichen Meldung
   * vorab abgefangen). Ist beides erfuellt, wird im selben Zug bewilligt
   * (kein Sinn, auf die eigene Bewilligung zu warten); sonst bleibt der
   * Antrag offen, bis eine ANDERE berechtigte Person ueber stornoEntscheiden()
   * entscheidet -- das gilt jetzt auch fuer eine Leitung, die ihre eigene
   * Buchung stornieren will.
   */
  async stornoBeantragen(kassenbuchungId: string, grund: string): Promise<KassenbuchungDto> {
    const ctx = requireTenantContext();
    const { benutzerId } = ctx;
    return this.db.withTenant(async (client) => {
      // Sammelbuchung: Storno nur als Ganzes, der Antrag haengt am Kopf
      // (die Unterschrift gilt fuer die Summe).
      const { rows: buchungRows } = await client.query(
        `SELECT COALESCE(kopf.id, b.id) AS id, b.klient_id, b.standort_id, b.storniert, b.gebucht_von
         FROM kassenbuchung b
         LEFT JOIN kassenbuchung kopf ON b.sammel_id IS NOT NULL AND kopf.sammel_id = b.sammel_id
                                     AND kopf.sammel_pos = 1 AND kopf.topf = 'verfuegbar'
         WHERE b.id = $1`,
        [kassenbuchungId]
      );
      if (buchungRows.length === 0) {
        throw new NotFoundException("Buchung nicht gefunden.");
      }
      kassenbuchungId = buchungRows[0].id;
      const { klient_id, standort_id, storniert, gebucht_von } = buchungRows[0];
      if (storniert) {
        throw new ConflictException("Diese Buchung ist bereits storniert.");
      }
      const erlaubt = klient_id
        ? await klientIstErlaubt(client, benutzerId, klient_id)
        : await standortIstErlaubt(client, benutzerId, standort_id);
      if (!erlaubt) {
        throw new NotFoundException("Buchung nicht gefunden.");
      }
      if (klient_id && (await klientIstArchiviert(client, klient_id))) {
        throw new BadRequestException("Dieser Klient ist archiviert und kann nicht mehr bearbeitet werden.");
      }

      let antragQuery;
      try {
        antragQuery = await client.query<{ id: string }>(
          `INSERT INTO kassenbuchung_stornoantrag (mandant_id, kassenbuchung_id, grund, beantragt_von)
           VALUES ($1, $2, $3, $4) RETURNING id`,
          [ctx.mandantId, kassenbuchungId, grund, benutzerId]
        );
      } catch (err) {
        if (isPgError(err) && err.code === UNIQUE_VIOLATION) {
          throw new ConflictException("Für diese Buchung liegt bereits ein offener Storno-Antrag vor.");
        }
        throw err;
      }

      const istBuchendePerson = gebucht_von === benutzerId;
      if (!istBuchendePerson && (await this.rechte.hatRecht("kassenbuch", "storno-entscheiden"))) {
        await this.bewilligeAntrag(client, antragQuery.rows[0].id, kassenbuchungId, grund, benutzerId);
      }
      return this.findeEineIntern(client, kassenbuchungId);
    });
  }

  /**
   * Bewilligt oder lehnt einen fremden (typischerweise: von einem Betreuer
   * gestellten) Storno-Antrag ab. Die Standort-Sichtbarkeitspruefung ist
   * dieselbe wie beim frueheren Direkt-Storno: eine Einrichtungsleitung
   * darf nur ueber Antraege ihres eigenen Standorts entscheiden, die
   * Bereichsleitung standortuebergreifend (weil ermittleErlaubteStandortIds
   * fuer sie null liefert, siehe common/standort-restriction.ts).
   */
  async stornoEntscheiden(antragId: string, entscheidung: "genehmigt" | "abgelehnt", ablehnungGrund?: string): Promise<KassenbuchungDto> {
    const ctx = requireTenantContext();
    if (!(await this.rechte.hatRecht("kassenbuch", "storno-entscheiden"))) {
      throw new ForbiddenException("Nur Bereichs- oder Einrichtungsleitung dürfen über Storno-Anträge entscheiden.");
    }
    if (entscheidung === "abgelehnt" && !ablehnungGrund) {
      throw new BadRequestException("Für eine Ablehnung ist ein Grund erforderlich.");
    }
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query(
        `SELECT sa.grund, b.id AS kassenbuchung_id, b.klient_id, b.standort_id
         FROM kassenbuchung_stornoantrag sa
         JOIN kassenbuchung b ON b.id = sa.kassenbuchung_id
         WHERE sa.id = $1 AND sa.status = 'beantragt'`,
        [antragId]
      );
      if (rows.length === 0) {
        throw new NotFoundException("Storno-Antrag nicht gefunden oder bereits entschieden.");
      }
      const { grund, kassenbuchung_id, klient_id, standort_id } = rows[0];
      const erlaubt = klient_id
        ? await klientIstErlaubt(client, ctx.benutzerId, klient_id)
        : await standortIstErlaubt(client, ctx.benutzerId, standort_id);
      if (!erlaubt) {
        throw new NotFoundException("Storno-Antrag nicht gefunden oder bereits entschieden.");
      }

      try {
        if (entscheidung === "genehmigt") {
          await this.bewilligeAntrag(client, antragId, kassenbuchung_id, grund, ctx.benutzerId);
        } else {
          const { rowCount } = await client.query(
            `UPDATE kassenbuchung_stornoantrag
             SET status = 'abgelehnt', ablehnung_grund = $1, entschieden_von = $2, entschieden_am = now()
             WHERE id = $3 AND status = 'beantragt'`,
            [ablehnungGrund, ctx.benutzerId, antragId]
          );
          if (rowCount === 0) {
            throw new NotFoundException("Storno-Antrag nicht gefunden oder bereits entschieden.");
          }
        }
      } catch (err) {
        // Normalfall faengt schon stornoBeantragen() ab (dort bleibt der
        // Antrag einfach offen statt automatisch bewilligt zu werden) --
        // dieser Fall greift nur, wenn jemand trotzdem ueber diesen Pfad
        // (z.B. unter geliehenem Recht per Delegation) ueber den eigenen
        // Antrag zu entscheiden versucht. Der Trigger
        // kassenbuchung_stornoantrag_vier_augen_pruefen() (Migration 0045)
        // kennt dabei keine Ausnahme fuer den Rechte-Herkunftsweg -- die
        // Regel ist strukturell, nicht nur Konvention.
        if (isPgError(err) && err.code === STORNO_VIER_AUGEN_VERLETZT) {
          throw new ForbiddenException("Wer eine Buchung selbst gebucht hat, darf nicht über deren Storno entscheiden.");
        }
        throw err;
      }
      return this.findeEineIntern(client, kassenbuchung_id);
    });
  }

  /**
   * Gemeinsamer Kern von Sofort-Bewilligung (stornoBeantragen() bei
   * Leitung) und Fremd-Bewilligung (stornoEntscheiden()): markiert den
   * Antrag als genehmigt und fuehrt den eigentlichen Storno aus (dieselbe
   * Spalten-UPDATE wie das frueheren Direkt-Storno). "WHERE status =
   * 'beantragt'"/"WHERE NOT storniert" schuetzen beide gegen ein doppeltes
   * Ausfuehren, falls zwei Anfragen sich ueberschneiden.
   */
  private async bewilligeAntrag(
    client: PoolClient,
    antragId: string,
    kassenbuchungId: string,
    grund: string,
    entschiedenVon: string
  ): Promise<void> {
    await client.query(
      `UPDATE kassenbuchung_stornoantrag
       SET status = 'genehmigt', entschieden_von = $1, entschieden_am = now()
       WHERE id = $2 AND status = 'beantragt'`,
      [entschiedenVon, antragId]
    );
    // Alle Teile einer Sammelbuchung in EINER Anweisung: der Spartopf-Trigger
    // (0094) sieht so das Gesamtergebnis, nicht einen halben Zwischenstand.
    try {
      await client.query(
        `UPDATE kassenbuchung
         SET storniert = true, storno_grund = $1, storniert_von = $2, storniert_am = now()
         WHERE NOT storniert
           AND (id = $3 OR sammel_id = (SELECT sammel_id FROM kassenbuchung WHERE id = $3 AND sammel_id IS NOT NULL))`,
        [grund, entschiedenVon, kassenbuchungId]
      );
    } catch (err) {
      if (isPgError(err) && err.code === SPARTOPF_REICHT_NICHT) {
        throw new ConflictException(
          "Das Angesparte aus dieser Buchung ist schon ausgegeben. Erst die Auszahlung aus dem Spartopf stornieren."
        );
      }
      throw err;
    }
  }

  /**
   * `standortId` filtert auf einen Standort: Standort-Buchungen dieses
   * Standorts PLUS Buchungen von Klient:innen, die aktuell dort wohnen. Die
   * Sichtbarkeitsregel unten bleibt unabhaengig davon bestehen (AND) -- und
   * ein Standort ausserhalb der eigenen Zuordnung ist ein 404 (wie beim
   * Buchen auf einen fremden Standort), kein stilles "keine Treffer".
   */
  async findeAlle(filter?: BuchungsFilter): Promise<KassenbuchungDto[]> {
    const { benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const params: unknown[] = [];
      const bedingungen = await sichtbarkeitsBedingungen(client, benutzerId, filter, params);
      // Zeitraum serverseitig (Messung 24.11.2026): ohne ihn holte die
      // Kassenbuch-Seite jede Buchung seit Beginn -- bei 50.000 Buchungen
      // 25 MB und 0,4 s pro Aufruf. Kassenstand und laufenden Saldo ueber
      // ALLE Buchungen liefert salden().
      if (filter?.von) {
        params.push(filter.von);
        bedingungen.push(`b.datum >= $${params.length}::date`);
      }
      if (filter?.bis) {
        params.push(filter.bis);
        bedingungen.push(`b.datum <= $${params.length}::date`);
      }
      // „Letzte Buchungen“ statt Monat (Wunsch 03.12.2026: im Dezember stand
      // sonst eine leere Seite da). Die Grenze ersetzt den Zeitraum als
      // Schutz vor 50.000 Zeilen auf einmal.
      let limit = "";
      if (filter?.anzahl) {
        params.push(filter.anzahl);
        limit = ` LIMIT $${params.length}`;
      }
      const { rows } = await client.query(
        `${BUCHUNG_SELECT}
         WHERE ${bedingungen.join(" AND ")}
         ORDER BY ${REIHENFOLGE}${limit}`,
        params
      );
      // Die Grenze kann eine Sammelbuchung durchschneiden -- fehlende Teile
      // nachladen, damit eine Gruppe nie halb angezeigt wird.
      if (limit) {
        const sammelIds = [...new Set(rows.filter((r) => r.sammel_id).map((r) => r.sammel_id))];
        if (sammelIds.length > 0) {
          const { rows: rest } = await client.query(
            `${BUCHUNG_SELECT} WHERE b.sammel_id = ANY($1) AND NOT (b.id = ANY($2)) ORDER BY ${REIHENFOLGE}`,
            [sammelIds, rows.map((r) => r.id)]
          );
          rows.push(...rest);
        }
      }
      const teilnehmerNachBuchung = await holeTeilnehmer(client, rows.map((r) => r.id));
      const darf = await this.darfStornoEntscheidenFuer(benutzerId);
      return rows.map((r) => zuDto(r, teilnehmerNachBuchung.get(r.id) ?? [], darf(r)));
    });
  }

  /**
   * Summen der nicht stornierten Buchungen, getrennt nach Klient- und
   * Standort-Buchungen: gesamt und vor einem Stichtag. Gegenstueck zu
   * findeAlle() mit Zeitraum -- Kassenstand und laufender Saldo im Journal
   * muessen ueber ALLE Buchungen stimmen, auch wenn nur ein Zeitraum geladen
   * ist. Dieselben Sichtbarkeitsbedingungen wie findeAlle(), damit eine
   * Summe nie Buchungen enthaelt, die die Liste nicht zeigen duerfte.
   */
  async salden(filter: { standortId?: string; vor?: string }): Promise<KassenbuchSaldenDto> {
    const { benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const params: unknown[] = [];
      const bedingungen = await sichtbarkeitsBedingungen(client, benutzerId, { standortId: filter.standortId }, params);
      params.push(filter.vor ?? null);
      const vor = `$${params.length}::date`;
      const { rows } = await client.query<{ kg: string; kv: string; sg: string; sv: string; ka: number; sa: number }>(
        `SELECT
           COALESCE(SUM(b.betrag_cent) FILTER (WHERE b.klient_id IS NOT NULL), 0) AS kg,
           COALESCE(SUM(b.betrag_cent) FILTER (WHERE b.klient_id IS NOT NULL AND b.datum < ${vor}), 0) AS kv,
           COALESCE(SUM(b.betrag_cent) FILTER (WHERE b.standort_id IS NOT NULL AND b.hauskonto_art_id IS NULL), 0) AS sg,
           COALESCE(SUM(b.betrag_cent) FILTER (WHERE b.standort_id IS NOT NULL AND b.hauskonto_art_id IS NULL AND b.datum < ${vor}), 0) AS sv,
           (count(*) FILTER (WHERE b.klient_id IS NOT NULL))::int AS ka,
           (count(*) FILTER (WHERE b.standort_id IS NOT NULL))::int AS sa
         FROM kassenbuchung b
         LEFT JOIN klient k ON k.id = b.klient_id
         WHERE NOT b.storniert AND b.topf = 'verfuegbar' AND ${bedingungen.join(" AND ")}`,
        params
      );
      const r = rows[0];
      return {
        klientGesamtCent: Number(r.kg),
        klientVorherCent: Number(r.kv),
        standortGesamtCent: Number(r.sg),
        standortVorherCent: Number(r.sv),
        klientAnzahl: r.ka,
        standortAnzahl: r.sa,
      };
    });
  }

  /**
   * Kopf des Kassenbuchs in einer Anfrage: Stand je Klient:in, Stand je
   * Hauskasse und die offenen Storno-Antraege (ohne Monatsgrenze -- ein
   * Antrag aus dem Vormonat soll nicht unsichtbar werden, nur weil der Monat
   * gewechselt hat). Alle Staende sind Summen ueber nicht stornierte
   * Buchungen, beim Lesen berechnet (Regel 4).
   *
   * Konten: alle nicht archivierten Klient:innen, die die Person sehen darf,
   * auch ohne Buchung (Stand 0) -- „Nach Person“ soll niemanden verschweigen.
   * Die Buchungs-Sichtbarkeit haengt fuer Klient-Buchungen genau an dieser
   * Klient-Sichtbarkeit (sichtbarkeitsBedingungen), also kann ein Stand keine
   * Buchung enthalten, die die Liste nicht zeigen duerfte.
   *
   * `vor` liefert zusaetzlich den Stand vor diesem Tag (exklusiv) -- der
   * Anfangsbestand eines Monats je Person und je Haus, ohne dafuer alle
   * aelteren Buchungen zu laden.
   */
  async ueberblick(filter: { standortId?: string; vor?: string }): Promise<KassenbuchUeberblickDto> {
    const { benutzerId } = requireTenantContext();
    const offene = await this.db.withTenant(async (client) => {
      const params: unknown[] = [];
      const bedingungen = await sichtbarkeitsBedingungen(client, benutzerId, { standortId: filter.standortId }, params);
      const { rows } = await client.query(
        `${BUCHUNG_SELECT}
         WHERE sa.id IS NOT NULL AND NOT b.storniert AND ${bedingungen.join(" AND ")}
         ORDER BY sa.beantragt_am`,
        params
      );
      const teilnehmer = await holeTeilnehmer(client, rows.map((r) => r.id));
      const darf = await this.darfStornoEntscheidenFuer(benutzerId);
      return rows.map((r) => zuDto(r, teilnehmer.get(r.id) ?? [], darf(r)));
    });
    return this.db.withTenant(async (client) => {
      const erlaubte = await ermittleErlaubteStandortIds(client, benutzerId);
      const kParams: unknown[] = [filter.vor ?? null];
      const sParams: unknown[] = [filter.vor ?? null];
      const kBedingungen = ["k.archiviert_am IS NULL", klientStandortBedingung(erlaubte, "k", kParams)];
      if (filter.standortId) {
        kBedingungen.push(klientStandortBedingung([filter.standortId], "k", kParams));
      }
      const { rows: konten } = await client.query(
        `SELECT k.id, k.vorname, k.nachname, st.name AS standort_name, auf.aufnahme,
                COALESCE(su.angespart, 0) AS angespart, COALESCE(su.hat_startwert, false) AS hat_startwert,
                COALESCE(su.stand, 0) AS stand, COALESCE(su.vorher, 0) AS vorher, COALESCE(su.anzahl, 0)::int AS anzahl, su.letzte
         FROM klient k
         LEFT JOIN LATERAL (
           SELECT s.name FROM belegung bl
           JOIN zimmer z ON z.id = bl.zimmer_id
           JOIN standort s ON s.id = z.standort_id
           WHERE bl.klient_id = k.id AND bl.auszug IS NULL AND bl.einzug <= CURRENT_DATE
           ORDER BY bl.einzug DESC LIMIT 1
         ) st ON true
         LEFT JOIN LATERAL (
           SELECT SUM(b.betrag_cent) FILTER (WHERE b.topf = 'verfuegbar') AS stand,
                  SUM(b.betrag_cent) FILTER (WHERE b.topf = 'verfuegbar' AND b.datum < $1::date) AS vorher,
                  SUM(b.betrag_cent) FILTER (WHERE b.topf = 'angespart') AS angespart,
                  count(DISTINCT COALESCE(b.sammel_id, b.id)) AS anzahl, max(b.datum)::text AS letzte,
                  bool_or(b.herkunft IN ('startwert', 'import')) AS hat_startwert
           FROM kassenbuchung b WHERE b.klient_id = k.id AND NOT b.storniert
         ) su ON true
         LEFT JOIN LATERAL (SELECT min(einzug)::text AS aufnahme FROM belegung WHERE klient_id = k.id) auf ON true
         WHERE ${kBedingungen.join(" AND ")}
         ORDER BY k.nachname, k.vorname`,
        kParams
      );
      const sBedingungen = ["s.aktiv", standortIdBedingung(erlaubte, "s.id", sParams)];
      if (filter.standortId) {
        sParams.push(filter.standortId);
        sBedingungen.push(`s.id = $${sParams.length}`);
      }
      const { rows: haeuser } = await client.query(
        `SELECT s.id, s.name,
                COALESCE(SUM(b.betrag_cent) FILTER (WHERE NOT b.storniert), 0) AS stand,
                COALESCE(SUM(b.betrag_cent) FILTER (WHERE NOT b.storniert AND b.datum < $1::date), 0) AS vorher,
                (count(DISTINCT COALESCE(b.sammel_id, b.id)) FILTER (WHERE NOT b.storniert))::int AS anzahl,
                COALESCE(bool_or(b.herkunft IN ('startwert', 'import') AND NOT b.storniert), false) AS hat_startwert
         FROM standort s
         -- Nur die Hauskasse (Bargeld). Hauskonten (Strom ...) zeigt die Sicht „Häuser“.
         LEFT JOIN kassenbuchung b ON b.standort_id = s.id AND b.hauskonto_art_id IS NULL
         WHERE ${sBedingungen.join(" AND ")}
         GROUP BY s.id, s.name
         ORDER BY s.name`,
        sParams
      );
      return {
        // SUM liefert bigint, pg gibt das als String zurueck.
        konten: konten.map((r) => ({
          klientId: r.id,
          klientName: `${r.vorname} ${r.nachname}`,
          standortName: r.standort_name,
          standCent: Number(r.stand),
          standVorherCent: Number(r.vorher),
          anzahlBuchungen: r.anzahl,
          letzteBuchung: r.letzte,
          angespartCent: Number(r.angespart),
          hatStartwert: r.hat_startwert,
          aufnahme: r.aufnahme,
        })),
        hauskassen: haeuser.map((r) => ({
          standortId: r.id,
          standortName: r.name,
          standCent: Number(r.stand),
          standVorherCent: Number(r.vorher),
          anzahlBuchungen: r.anzahl,
          hatStartwert: r.hat_startwert,
        })),
        offeneStornoantraege: offene,
        offeneSpartopfAntraege: await spartopfAntraegeLesen(client, benutzerId, this.rechte, { nurOffene: true }),
        spartoepfeCent: konten.reduce((summe, r) => summe + Number(r.angespart), 0),
        ohneBeleg: await ohneBelegZaehlen(client, benutzerId, filter.standortId),
        monatsumbuchungenFaellig: (await faelligeMonatsumbuchungen(client, konten.map((r) => r.id), heuteIso())).filter((m) => m.faellig).length,
        regelnLaufenAus: await regelnLaufenAus(client, konten.map((r) => r.id), heuteIso()),
      };
    });
  }

  /**
   * Weg einer Buchung fuer die Detailansicht: Storno-Antraege samt
   * Entscheidung und ob/wann sie (oder ihr Storno) an DATEV ging. Liest das
   * Exportjournal nur (datev_export_position, Migration 0088) -- der Export
   * selbst bleibt unberuehrt. Sichtbarkeit wie bei der Buchung: fremd = 404.
   */
  async verlauf(kassenbuchungId: string): Promise<KassenbuchungVerlaufDto> {
    const { benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query(
        `SELECT b.klient_id, b.standort_id, b.erstellt_am, b.storniert_am, sv.name AS storniert_von_name
         FROM kassenbuchung b LEFT JOIN benutzer sv ON sv.id = b.storniert_von
         WHERE b.id = $1`,
        [kassenbuchungId]
      );
      if (rows.length === 0) throw new NotFoundException("Buchung nicht gefunden.");
      const b = rows[0];
      const erlaubt = b.klient_id
        ? await klientIstErlaubt(client, benutzerId, b.klient_id)
        : await standortIstErlaubt(client, benutzerId, b.standort_id);
      if (!erlaubt) throw new NotFoundException("Buchung nicht gefunden.");
      const { rows: antraege } = await client.query(
        `SELECT sa.id, sa.grund, sa.status, bv.name AS beantragt_von_name, sa.beantragt_am,
                ev.name AS entschieden_von_name, sa.entschieden_am, sa.ablehnung_grund
         FROM kassenbuchung_stornoantrag sa
         LEFT JOIN benutzer bv ON bv.id = sa.beantragt_von
         LEFT JOIN benutzer ev ON ev.id = sa.entschieden_von
         WHERE sa.kassenbuchung_id = $1
         ORDER BY sa.beantragt_am`,
        [kassenbuchungId]
      );
      const { rows: datev } = await client.query(
        `SELECT p.art, e.art AS export_art, to_char(e.monat, 'YYYY-MM') AS monat, e.nachtrag_nr, e.erstellt_am
         FROM datev_export_position p JOIN datev_export e ON e.id = p.export_id
         WHERE p.kassenbuchung_id = $1
         ORDER BY e.erstellt_am`,
        [kassenbuchungId]
      );
      return {
        erstelltAm: b.erstellt_am,
        storniertAm: b.storniert_am,
        storniertVonName: b.storniert_von_name,
        stornoantraege: antraege.map((a) => ({
          id: a.id,
          grund: a.grund,
          status: a.status,
          beantragtVonName: a.beantragt_von_name,
          beantragtAm: a.beantragt_am,
          entschiedenVonName: a.entschieden_von_name,
          entschiedenAm: a.entschieden_am,
          ablehnungGrund: a.ablehnung_grund,
        })),
        datev: datev.map((d) => ({ art: d.art, exportArt: d.export_art, monat: d.monat, nachtragNr: d.nachtrag_nr, erstelltAm: d.erstellt_am })),
      };
    });
  }

  /**
   * `standortId` schraenkt auf Klient:innen ein, die aktuell an diesem
   * Standort wohnen -- gleiche Regel und gleiches Verhalten wie bei
   * findeAlle() (fremder Standort = 404, Zuordnungs-Einschraenkung gilt
   * zusaetzlich).
   */
  async wochenuebersicht(isoJahr: number, isoWoche: number, standortId?: string): Promise<WochenuebersichtEintragDto[]> {
    const { benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      if (standortId && !(await standortIstErlaubt(client, benutzerId, standortId))) {
        throw new NotFoundException("Standort nicht gefunden.");
      }
      const erlaubteStandorte = await ermittleErlaubteStandortIds(client, benutzerId);
      const params: unknown[] = [isoJahr, isoWoche];
      let standortBedingung = klientStandortBedingung(erlaubteStandorte, "k", params);
      if (standortId) {
        standortBedingung += ` AND ${klientStandortBedingung([standortId], "k", params)}`;
      }

      const { rows } = await client.query(
        `
        SELECT k.id AS klient_id, k.vorname, k.nachname,
               b.id AS buchung_id, b.betrag_cent, b.datum,
               (SELECT abs(h.betrag_cent) FROM kassenbuchung h
                 WHERE h.klient_id = k.id AND h.ist_hzl AND NOT h.storniert
                 ORDER BY h.datum DESC, h.erstellt_am DESC LIMIT 1) AS letzter_hzl_betrag_cent,
               (SELECT COALESCE(SUM(s.betrag_cent), 0) FROM kassenbuchung s
                 WHERE s.klient_id = k.id AND NOT s.storniert AND s.topf = 'verfuegbar') AS saldo_cent,
               COALESCE(sd.hzl_auszahlungsart, 'bar') AS hzl_auszahlungsart, sd.iban, sd.bankkonto,
               b.zahlungsweg, b.sammel_id,
               (SELECT -SUM(t.betrag_cent) FROM kassenbuchung t
                 WHERE t.sammel_id = b.sammel_id AND t.topf = 'verfuegbar') AS summe_cent
        FROM klient k
        LEFT JOIN klient_stammdaten sd ON sd.klient_id = k.id
        LEFT JOIN kassenbuchung b
          ON b.klient_id = k.id AND b.ist_hzl AND b.iso_jahr = $1 AND b.iso_woche = $2 AND NOT b.storniert
        WHERE (k.hzl_rhythmus = 'woechentlich' OR EXISTS (
                SELECT 1 FROM auszahlungsregel ar WHERE ar.klient_id = k.id AND ar.aufgehoben_am IS NULL
                  AND ar.gilt_ab <= $${params.length + 1}::date + 13 AND (ar.gilt_bis IS NULL OR ar.gilt_bis >= $${params.length + 1}::date - 7)))
          AND ${standortBedingung}
        ORDER BY k.nachname, k.vorname
        `,
        [...params, montagDerWoche(isoJahr, isoWoche)]
      );
      const plaene = await auszahlungsplaeneLesen(client, rows.map((r) => r.klient_id));
      const vorschlaege = await wochenVorschlaege(client, rows.map((r) => r.klient_id), isoJahr, isoWoche);
      return rows.map((r) => ({
        klientId: r.klient_id,
        klientName: `${r.vorname} ${r.nachname}`,
        vorname: r.vorname,
        nachname: r.nachname,
        bezahlt: r.buchung_id !== null,
        buchungId: r.buchung_id,
        betragCent: r.betrag_cent,
        datum: r.datum,
        // SUM liefert bigint, pg gibt das als String zurueck.
        letzterHzlBetragCent: r.letzter_hzl_betrag_cent === null ? null : Number(r.letzter_hzl_betrag_cent),
        saldoCent: Number(r.saldo_cent),
        hzlAuszahlungsart: r.hzl_auszahlungsart,
        ibanKurz: ibanKurz(r.iban),
        kontoinhaber: r.bankkonto,
        plan: plaene.get(r.klient_id) ?? [],
        zahlungsweg: r.zahlungsweg,
        sammelId: r.sammel_id,
        summeCent: r.summe_cent === null ? (r.betrag_cent === null ? null : -r.betrag_cent) : Number(r.summe_cent),
        regel: vorschlaege.get(r.klient_id) ?? null,
      }));
    });
  }

  /**
   * Vorab-Pruefung fuer den Uebergabemodus: ob die Person ueberhaupt buchen
   * darf, soll sich zeigen, BEVOR das Geraet an die Klient:in geht -- sonst
   * faellt ein 403 erst nach der Unterschrift auf. Die eigentliche Pruefung
   * beim Buchen (anlegen) bleibt unveraendert die Autoritaet.
   */
  async darfBuchen(): Promise<{ darf: boolean }> {
    return { darf: await this.rechte.hatRecht("kassenbuch", "buchen") };
  }

  /**
   * Entsperren des HZL-Uebergabemodus: die Mitarbeiter:in bestaetigt mit dem
   * Passwort IHRES eigenen Kontos. Das Passwort wird vor der Klient:in
   * getippt -- der Preis dafuer, dass kein zweites Geheimnis verwaltet werden
   * muss. Jeder Versuch geht ins Audit-Log, auch ein fehlgeschlagener: wird
   * das Geraet in der Uebergabe durchprobiert, soll das nachvollziehbar sein.
   * Falsches Passwort ist bewusst 403 und nicht 401: der Web-Client beendet
   * bei einem 401 mit Token die Sitzung (api/client.ts).
   */
  async hzlUebergabeEntsperren(passwort: string): Promise<void> {
    const { benutzerId } = requireTenantContext();
    const ok = await this.db.withTenant(async (client) => {
      const { rows } = await client.query<{ passwort_hash: string }>("SELECT passwort_hash FROM benutzer WHERE id = $1", [benutzerId]);
      const richtig = rows.length > 0 && (await bcrypt.compare(passwort, rows[0].passwort_hash));
      await this.audit.protokollieren(client, {
        modul: "kassenbuch",
        aktion: richtig ? "hzl-uebergabe.entsperrt" : "hzl-uebergabe.entsperren-fehlgeschlagen",
        objektTyp: "benutzer",
        objektId: benutzerId,
      });
      return richtig;
    });
    if (!ok) throw new ForbiddenException("Das Passwort ist falsch.");
  }

  /**
   * Monatsabschluss als PDF fuer EINE Klient:in und EINEN Monat ("YYYY-MM"):
   * Anfangssaldo, alle Buchungen, Summen, Endsaldo, Unterschriftenfelder.
   * Der Anfangssaldo ist die Summe aller nicht stornierten Buchungen VOR dem
   * Monat -- abgeleitet, nicht gespeichert (CLAUDE.md Regel 4), damit ein
   * spaeteres Storno den Abschluss nicht stillschweigend widerspricht, sondern
   * beim naechsten Erzeugen sichtbar wird. Sichtbarkeit wie findeAlle():
   * fremde Klient:in = 404.
   */
  async monatsabschluss(klientId: string, monat: string): Promise<{ pdf: Buffer; dateiname: string }> {
    const { benutzerId } = requireTenantContext();
    const monatsbeginn = `${monat}-01`;
    return this.db.withTenant(async (client) => {
      const { rows: klientRows } = await client.query(
        "SELECT vorname, nachname, aktenzeichen FROM klient WHERE id = $1",
        [klientId]
      );
      if (klientRows.length === 0 || !(await klientIstErlaubt(client, benutzerId, klientId))) {
        throw new NotFoundException("Klient:in nicht gefunden.");
      }
      const { rows: saldoRows } = await client.query(
        "SELECT COALESCE(SUM(betrag_cent), 0) AS saldo FROM kassenbuchung WHERE klient_id = $1 AND NOT storniert AND topf = 'verfuegbar' AND datum < $2::date",
        [klientId, monatsbeginn]
      );
      const { rows } = await client.query(
        `SELECT b.belegnummer, b.datum, COALESCE(t.bezeichnung, 'Startwert') AS typ_bezeichnung, b.verwendungszweck,
                b.betrag_cent, b.storniert,
                EXISTS (SELECT 1 FROM unterschrift u JOIN kassenbuchung kb ON kb.id = u.kassenbuchung_id
                        WHERE kb.id = b.id OR (b.sammel_id IS NOT NULL AND kb.sammel_id = b.sammel_id)) AS hat_unterschrift
         FROM kassenbuchung b
         LEFT JOIN kassenbuchung_typ t ON t.id = b.typ_id
         WHERE b.klient_id = $1 AND b.topf = 'verfuegbar' AND b.datum >= $2::date AND b.datum < ($2::date + interval '1 month')
         ORDER BY b.datum, b.belegnummer`,
        [klientId, monatsbeginn]
      );
      const { rows: ich } = await client.query("SELECT name, CURRENT_DATE::text AS heute FROM benutzer WHERE id = $1", [benutzerId]);
      const k = klientRows[0];
      const pdf = await erzeugeMonatsabschlussPdf({
        klient: { vorname: k.vorname, nachname: k.nachname, aktenzeichen: k.aktenzeichen },
        monat,
        anfangssaldoCent: Number(saldoRows[0].saldo),
        buchungen: rows.map((r) => ({
          belegnummer: r.belegnummer,
          datum: r.datum,
          typBezeichnung: r.typ_bezeichnung,
          verwendungszweck: r.verwendungszweck,
          betragCent: r.betrag_cent,
          storniert: r.storniert,
          hatUnterschrift: r.hat_unterschrift,
        })),
        erstelltAm: ich[0]?.heute ?? monatsbeginn,
        erstelltVonName: ich[0]?.name ?? null,
      });
      const aktenzeichen = String(k.aktenzeichen).replace(/[^A-Za-z0-9_-]+/g, "_");
      return { pdf, dateiname: `kassenbuch-${aktenzeichen}-${monat}.pdf` };
    });
  }

  async unterschriftBild(kassenbuchungId: string): Promise<{ bild: Buffer; hash: string } | null> {
    const { benutzerId } = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<{ bild: Buffer; bild_hash: string; klient_id: string | null; standort_id: string | null }>(
        `SELECT u.bild, u.bild_hash, b.klient_id, b.standort_id
         FROM unterschrift u
         JOIN kassenbuchung b ON b.id = u.kassenbuchung_id
         WHERE u.kassenbuchung_id = $1
            OR b.sammel_id = (SELECT sammel_id FROM kassenbuchung WHERE id = $1 AND sammel_id IS NOT NULL)`,
        [kassenbuchungId]
      );
      if (rows.length === 0) return null;
      const { klient_id, standort_id } = rows[0];
      const erlaubt = klient_id
        ? await klientIstErlaubt(client, benutzerId, klient_id)
        : await standortIstErlaubt(client, benutzerId, standort_id!);
      if (!erlaubt) return null;
      return { bild: rows[0].bild, hash: rows[0].bild_hash };
    });
  }

  private async findeEineIntern(client: PoolClient, id: string): Promise<KassenbuchungDto> {
    const { rows } = await client.query(`${BUCHUNG_SELECT} WHERE b.id = $1`, [id]);
    const teilnehmer = await holeTeilnehmer(client, [id]);
    const darf = await this.darfStornoEntscheidenFuer(requireTenantContext().benutzerId);
    return zuDto(rows[0], teilnehmer.get(id) ?? [], darf(rows[0]));
  }

  /**
   * Dieselbe Regel wie stornoEntscheiden() und der Trigger aus Migration 0045,
   * nur vorab fuer die Anzeige: Recht vorhanden UND nicht selbst gebucht. Das
   * Recht wird einmal je Anfrage geprueft, nicht je Zeile.
   */
  private async darfStornoEntscheidenFuer(benutzerId: string): Promise<(r: { gebucht_von: string | null; storno_antrag_id: string | null }) => boolean> {
    const recht = await this.rechte.hatRecht("kassenbuch", "storno-entscheiden");
    return (r) => recht && r.storno_antrag_id !== null && r.gebucht_von !== benutzerId;
  }
}

export function ibanKurz(iban: string | null): string | null {
  const roh = (iban ?? "").replace(/\s+/g, "");
  return roh.length >= 4 ? roh.slice(-4) : null;
}

export async function holeTeilnehmer(client: PoolClient, buchungIds: string[]): Promise<Map<string, KassenbuchungTeilnehmerDto[]>> {
  const map = new Map<string, KassenbuchungTeilnehmerDto[]>();
  if (buchungIds.length === 0) return map;
  const { rows } = await client.query(
    `SELECT t.kassenbuchung_id, t.klient_id, t.benutzer_id,
            COALESCE(k.vorname || ' ' || k.nachname, mb.name) AS name
     FROM kassenbuchung_teilnehmer t
     LEFT JOIN klient k ON k.id = t.klient_id
     LEFT JOIN benutzer mb ON mb.id = t.benutzer_id
     WHERE t.kassenbuchung_id = ANY($1)
     ORDER BY name`,
    [buchungIds]
  );
  for (const r of rows) {
    const liste = map.get(r.kassenbuchung_id) ?? [];
    liste.push({ klientId: r.klient_id, benutzerId: r.benutzer_id, name: r.name });
    map.set(r.kassenbuchung_id, liste);
  }
  return map;
}

export function zuDto(r: any, teilnehmer: KassenbuchungTeilnehmerDto[], darfStornoEntscheiden: boolean): KassenbuchungDto {
  return {
    id: r.id,
    belegnummer: r.belegnummer,
    klientId: r.klient_id,
    klientName: r.klient_id ? `${r.vorname} ${r.nachname}` : null,
    standortId: r.standort_id,
    standortName: r.standort_name,
    datum: r.datum,
    betragCent: r.betrag_cent,
    verwendungszweck: r.verwendungszweck,
    typId: r.typ_id,
    typBezeichnung: r.typ_bezeichnung,
    istHzl: r.ist_hzl,
    isoJahr: r.iso_jahr,
    isoWoche: r.iso_woche,
    storniert: r.storniert,
    stornoGrund: r.storno_grund,
    hatUnterschrift: r.hat_unterschrift,
    gebuchtVonName: r.gebucht_von_name,
    teilnehmer,
    offenerStornoantrag: r.storno_antrag_id
      ? {
          id: r.storno_antrag_id,
          grund: r.storno_antrag_grund,
          beantragtVonName: r.storno_beantragt_von_name,
          beantragtAm: r.storno_beantragt_am,
        }
      : null,
    darfStornoEntscheiden,
    zahlungsweg: r.zahlungsweg,
    zahlungsvermerk: r.zahlungsvermerk,
    topf: r.topf,
    herkunft: r.herkunft,
    importDatei: r.import_datei ?? null,
    importZeile: r.import_zeile ?? null,
    sammelId: r.sammel_id,
    sammelPos: r.sammel_pos,
    istSammelKopf: r.ist_kopf,
    spartopfRolle: r.spartopf_rolle ?? null,
    hauskontoArtId: r.hauskonto_art_id ?? null,
    hauskontoBezeichnung: r.hauskonto_bezeichnung ?? null,
    hauskontoStandortName: r.hauskonto_standort_name ?? null,
    belegAnzahl: r.beleg_anzahl ?? 0,
    belegNoetig: r.beleg_noetig ?? false,
  };
}
