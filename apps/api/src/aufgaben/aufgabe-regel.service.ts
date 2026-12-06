import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import {
  AUFGABE_REGEL_VORLAGEN,
  type AufgabeRegelDto,
  type AufgabeRegelEingabe,
  type AufgabeRegelProbeDto,
  type AufgabeRegelPlanDto,
  type AufgabeRegelProbeFallDto,
  AUFGABE_AUSLOESER,
  aufgabeRegelAbstandText,
} from "@zimmerakte/shared";
import { DatabaseService } from "../database/database.service";
import { requireTenantContext } from "../common/tenant-context";
import { KlientNamen } from "../common/klient-namen";
import { isPgError } from "../common/pg-error";
import { klientIstErlaubt } from "../common/standort-restriction";
import { heuteBerlin } from "../common/heute";
import { RechteService } from "../rechte/rechte.service";

// Fremdschluessel verletzt: eine Regel mit Faellen laesst sich nicht loeschen
// (aufgabe_regel_fall ohne ON DELETE CASCADE, Migration 0097).
const FK_VIOLATION = "23503";

/** So viele Faelle zeigt der Probelauf; der Rest ist nur eine Zahl. */
const PROBE_MAX = 30;

/**
 * Aufgabenregeln (Migration 0097). Anlegen und Aendern ist Traegerebene
 * (Recht aufgaben/regeln-verwalten): eine Regel legt fuer viele Menschen
 * Aufgaben an und liest dafuer Daten aller Klient:innen.
 *
 * Angelegt wird hier nie selbst: das macht ausschliesslich der Lauf in der
 * Datenbank (aufgabe_regeln_mandant). Die App-Rolle darf in
 * aufgabe_regel_fall gar nicht schreiben.
 */
@Injectable()
export class AufgabeRegelService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService
  ) {}

  private async pruefeRecht(): Promise<void> {
    if (!(await this.rechte.hatRecht("aufgaben", "regeln-verwalten"))) {
      throw new ForbiddenException("Aufgabenregeln dürfen nur Geschäftsführung und Bereichsleitung verwalten.");
    }
  }

  async liste(): Promise<AufgabeRegelDto[]> {
    await this.pruefeRecht();
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query(`${REGEL_SELECT} ORDER BY r.aktiv DESC, r.name`);
      return rows.map(zuDto);
    });
  }

  async eine(id: string): Promise<AufgabeRegelDto> {
    await this.pruefeRecht();
    return this.db.withTenant((client) => this.ladeEine(client, id));
  }

  vorlagen() {
    return AUFGABE_REGEL_VORLAGEN;
  }

  async anlegen(eingabe: AufgabeRegelEingabe, vorlage: string | null): Promise<AufgabeRegelDto> {
    await this.pruefeRecht();
    pruefeEingabe(eingabe);
    const ctx = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO aufgabe_regel (mandant_id, name, ausloeser, abstand_wert, abstand_einheit, richtung, alle_standorte,
                                    titel, beschreibung, prioritaet, schritte, empfaenger, empfaenger_benutzer_id,
                                    je_person, faellig_bezug, faellig_tage, nachholen, formular_id, zeitplan_ab,
                                    nachfassen_tage, nachfassen_an, vorlage, erstellt_von, geaendert_von)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $23)
         RETURNING id`,
        [ctx.mandantId, ...eingabeWerte(eingabe), vorlage, ctx.benutzerId]
      );
      await this.standorteSetzen(client, ctx.mandantId, rows[0].id, eingabe);
      return this.ladeEine(client, rows[0].id);
    }).catch(uebersetzeFehler);
  }

  /** Eine Aenderung gilt fuer kuenftige Aufgaben; offene behalten ihren Text (Konzept). */
  async aendern(id: string, eingabe: AufgabeRegelEingabe): Promise<AufgabeRegelDto> {
    await this.pruefeRecht();
    pruefeEingabe(eingabe);
    const ctx = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const { rowCount } = await client.query(
        `UPDATE aufgabe_regel SET name = $1, ausloeser = $2, abstand_wert = $3, abstand_einheit = $4, richtung = $5,
                alle_standorte = $6, titel = $7, beschreibung = $8, prioritaet = $9, schritte = $10, empfaenger = $11,
                empfaenger_benutzer_id = $12, je_person = $13, faellig_bezug = $14, faellig_tage = $15, nachholen = $16,
                formular_id = $17, zeitplan_ab = $18, nachfassen_tage = $19, nachfassen_an = $20,
                geaendert_von = $21, geaendert_am = now()
         WHERE id = $22`,
        [...eingabeWerte(eingabe), ctx.benutzerId, id]
      );
      if (rowCount === 0) throw new NotFoundException("Regel nicht gefunden.");
      await client.query("DELETE FROM aufgabe_regel_standort WHERE regel_id = $1", [id]);
      await this.standorteSetzen(client, ctx.mandantId, id, eingabe);
      const regel = await this.ladeEine(client, id);
      if (regel.aktiv) await client.query("SELECT aufgabe_regeln_eigener_mandant()");
      return regel;
    }).catch(uebersetzeFehler);
  }

  /**
   * Einschalten setzt aktiv_seit neu: Faelle, deren Zeitpunkt in der Zeit
   * davor lag, holt die Regel nicht nach (ausser "nachholen" bei noch nicht
   * vorbeiem Stichtag). Danach laeuft sie sofort, damit der Probelauf und
   * die Wirklichkeit gleich aussehen.
   */
  async aktivSetzen(id: string, aktiv: boolean): Promise<AufgabeRegelDto> {
    await this.pruefeRecht();
    const ctx = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const { rowCount } = await client.query(
        `UPDATE aufgabe_regel
         SET aktiv = $1,
             aktiv_seit = CASE WHEN $1 AND NOT aktiv THEN now() ELSE aktiv_seit END,
             geaendert_von = $2, geaendert_am = now()
         WHERE id = $3`,
        [aktiv, ctx.benutzerId, id]
      );
      if (rowCount === 0) throw new NotFoundException("Regel nicht gefunden.");
      if (aktiv) await client.query("SELECT aufgabe_regeln_eigener_mandant()");
      return this.ladeEine(client, id);
    });
  }

  async loeschen(id: string): Promise<void> {
    await this.pruefeRecht();
    await this.db
      .withTenant(async (client) => {
        const { rowCount } = await client.query("DELETE FROM aufgabe_regel WHERE id = $1", [id]);
        if (rowCount === 0) throw new NotFoundException("Regel nicht gefunden.");
      })
      .catch((err) => {
        if (isPgError(err) && err.code === FK_VIOLATION) {
          throw new ConflictException("Diese Regel hat schon Aufgaben angelegt. Sie lässt sich ausschalten, aber nicht löschen.");
        }
        throw err;
      });
  }

  /**
   * Probelauf: dieselben Funktionen wie der Lauf (aufgabe_regel_kandidaten,
   * aufgabe_regel_entsteht, aufgabe_regel_empfaenger), nur lesend.
   * Fuer eine noch ausgeschaltete Regel rechnet er so, als wuerde sie jetzt
   * eingeschaltet.
   */
  async probelauf(eingabe: AufgabeRegelEingabe, regelId: string | null): Promise<AufgabeRegelProbeDto> {
    await this.pruefeRecht();
    pruefeEingabe(eingabe);
    const e = normalisiere(eingabe);
    const ctx = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query(
        `WITH regel AS (
           SELECT r.id, CASE WHEN r.aktiv THEN r.aktiv_seit::date END AS aktiv_seit FROM aufgabe_regel r WHERE r.id = $7::uuid
         ), kandidat AS (
           SELECT f.*,
                  EXISTS (SELECT 1 FROM aufgabe_regel_fall rf WHERE rf.regel_id = $7::uuid AND rf.fall_schluessel = f.fall_schluessel) AS angelegt,
                  aufgabe_regel_entsteht($1, f.ausloese, f.stichtag,
                    COALESCE((SELECT aktiv_seit FROM regel), CURRENT_DATE), $6, $4) AS jetzt
           FROM aufgabe_regel_kandidaten(current_setting('app.mandant_id', true)::uuid, $1, $2, $3, $4, $5::uuid[],
                                         $8::uuid, $9::date) f
         )
         SELECT k.fall_schluessel, k.klient_id, k.standort_id, k.person_id, k.stichtag, k.ausloese, k.angelegt, k.jetzt,
                kl.vorname, kl.nachname, s.name AS standort_name, z.nummer AS zimmer_nummer, pb.name AS person_name,
                CASE WHEN k.angelegt THEN 'angelegt' WHEN k.ausloese > CURRENT_DATE THEN 'spaeter'
                     WHEN k.jetzt THEN 'heute' END AS status
         FROM kandidat k
         LEFT JOIN klient kl ON kl.id = k.klient_id
         LEFT JOIN standort s ON s.id = k.standort_id
         LEFT JOIN zimmer z ON z.id = k.zimmer_id
         LEFT JOIN benutzer pb ON pb.id = k.person_id
         ORDER BY k.ausloese, k.stichtag`,
        [
          e.ausloeser,
          e.abstandWert,
          e.abstandEinheit,
          e.richtung,
          e.alleStandorte ? null : e.standortIds,
          e.nachholen,
          regelId,
          e.formularId,
          e.zeitplanAb,
        ]
      );
      const sichtbar = rows.filter((r) => r.status !== null);
      const uebersprungen = rows.length - sichtbar.length;
      // Offene und kommende zuerst; schon angelegte Faelle danach.
      const sortiert = [
        ...sichtbar.filter((r) => r.status === "heute"),
        ...sichtbar.filter((r) => r.status === "spaeter"),
        ...sichtbar.filter((r) => r.status === "angelegt"),
      ];
      const namen = new KlientNamen(client, { art: "benutzer", id: ctx.benutzerId });
      const faelle: AufgabeRegelProbeFallDto[] = [];
      for (const r of sortiert.slice(0, PROBE_MAX)) {
        faelle.push({
          klientName: r.klient_id ? await namen.name(r.klient_id, r.vorname, r.nachname) : null,
          standortName: r.standort_name,
          zimmerNummer: r.zimmer_nummer,
          personName: r.person_name,
          stichtag: r.stichtag,
          ausloese: r.ausloese,
          status: r.status,
          empfaengerNamen: await empfaengerNamen(client, e, r.klient_id, r.standort_id, r.person_id),
        });
      }
      return { faelle, weitere: Math.max(0, sortiert.length - PROBE_MAX), uebersprungen };
    });
  }

  /**
   * Fuer die Akte: was die eingeschalteten Regeln fuer diese Person tun.
   * Lesbar fuer alle, die die Akte sehen (nicht nur fuer die Traegerebene):
   * Bezugsbetreuung und Leitung sollen sehen, was von selbst kommt. Gezeigt
   * werden nur Regelname, Datum und Empfaenger, nie die Regel-Einstellungen.
   */
  async fuerKlient(klientId: string): Promise<AufgabeRegelPlanDto[]> {
    const ctx = requireTenantContext();
    return this.db.withTenant(async (client) => {
      const { rows: k } = await client.query("SELECT 1 FROM klient WHERE id = $1", [klientId]);
      if (k.length === 0 || !(await klientIstErlaubt(client, ctx.benutzerId, klientId))) {
        throw new NotFoundException("Klient:in nicht gefunden.");
      }
      const { rows } = await client.query(
        `SELECT r.id, r.name, r.ausloeser, r.abstand_wert, r.abstand_einheit, r.richtung, r.je_person,
                r.empfaenger, r.empfaenger_benutzer_id, r.zeitplan_ab, f.klient_id, f.standort_id, f.person_id, f.stichtag, f.ausloese,
                aufgabe_regel_entsteht(r.ausloeser, f.ausloese, f.stichtag, r.aktiv_seit::date, r.nachholen, r.richtung) AS jetzt,
                (SELECT CASE WHEN count(*) = 0 THEN NULL
                             WHEN bool_or(a.erledigt_am IS NULL) THEN 'offen'
                             WHEN bool_and(a.entfallen_am IS NOT NULL) THEN 'entfallen' ELSE 'erledigt' END
                 FROM aufgabe_regel_fall rf JOIN aufgabe a ON a.regel_fall_id = rf.id
                 WHERE rf.regel_id = r.id AND rf.fall_schluessel = f.fall_schluessel) AS aufgabe_status
         FROM aufgabe_regel r
         CROSS JOIN LATERAL aufgabe_regel_kandidaten(
           current_setting('app.mandant_id', true)::uuid, r.ausloeser, r.abstand_wert, r.abstand_einheit, r.richtung,
           CASE WHEN r.alle_standorte THEN NULL
                ELSE ARRAY(SELECT rs.standort_id FROM aufgabe_regel_standort rs WHERE rs.regel_id = r.id) END,
           r.formular_id, r.zeitplan_ab) f
         WHERE r.aktiv AND f.klient_id = $1
         ORDER BY f.ausloese, r.name`,
        [klientId]
      );
      const plan: AufgabeRegelPlanDto[] = [];
      for (const r of rows) {
        const status = r.aufgabe_status ?? (r.ausloese > heuteBerlin() ? "spaeter" : r.jetzt ? "heute" : null);
        // Vorbei und nie angelegt (vor dem Einschalten): nichts zu zeigen.
        if (!status) continue;
        const empf = await empfaengerNamen(
          client,
          { empfaenger: r.empfaenger, empfaengerBenutzerId: r.empfaenger_benutzer_id },
          r.klient_id,
          r.standort_id,
          r.person_id
        );
        plan.push({
          regelId: r.id,
          regelName: r.name,
          ausloeser: r.ausloeser,
          abstandText: aufgabeRegelAbstandText({
            abstandWert: r.abstand_wert,
            abstandEinheit: r.abstand_einheit,
            richtung: r.richtung,
            ausloeser: r.ausloeser,
            zeitplanAb: r.zeitplan_ab,
          }),
          stichtag: r.stichtag,
          ausloese: r.ausloese,
          status,
          empfaengerNamen: empf,
          gemeinsam: !r.je_person && empf.length > 1,
        });
      }
      return plan;
    });
  }

  private async standorteSetzen(client: PoolClient, mandantId: string, regelId: string, eingabe: AufgabeRegelEingabe) {
    if (eingabe.alleStandorte) return;
    await client.query(
      `INSERT INTO aufgabe_regel_standort (mandant_id, regel_id, standort_id)
       SELECT $1, $2, unnest($3::uuid[]) ON CONFLICT DO NOTHING`,
      [mandantId, regelId, eingabe.standortIds]
    );
  }

  private async ladeEine(client: PoolClient, id: string): Promise<AufgabeRegelDto> {
    const { rows } = await client.query(`${REGEL_SELECT} WHERE r.id = $1`, [id]);
    if (rows.length === 0) throw new NotFoundException("Regel nicht gefunden.");
    return zuDto(rows[0]);
  }
}

// Zahlen je Regel aus den Faellen und ihren Aufgaben; "erledigt" ohne die
// von selbst entfallenen.
const REGEL_SELECT = `
  SELECT r.*, pb.name AS empfaenger_benutzer_name, fo.name AS formular_name,
    COALESCE(ARRAY(SELECT rs.standort_id FROM aufgabe_regel_standort rs WHERE rs.regel_id = r.id), '{}') AS standort_ids,
    COALESCE(ARRAY(SELECT s.name FROM aufgabe_regel_standort rs JOIN standort s ON s.id = rs.standort_id
                   WHERE rs.regel_id = r.id ORDER BY s.name), '{}') AS standort_namen,
    (SELECT count(*) FROM aufgabe_regel_fall rf WHERE rf.regel_id = r.id)::int AS faelle,
    (SELECT count(*) FROM aufgabe a WHERE a.regel_id = r.id AND a.erledigt_am IS NULL)::int AS offen,
    (SELECT count(*) FROM aufgabe a WHERE a.regel_id = r.id AND a.erledigt_am IS NOT NULL AND a.entfallen_am IS NULL)::int AS erledigt
  FROM aufgabe_regel r
  LEFT JOIN benutzer pb ON pb.id = r.empfaenger_benutzer_id
  LEFT JOIN formular fo ON fo.id = r.formular_id`;

function zuDto(r: any): AufgabeRegelDto {
  return {
    id: r.id,
    name: r.name,
    aktiv: r.aktiv,
    aktivSeit: r.aktiv_seit,
    vorlage: r.vorlage,
    ausloeser: r.ausloeser,
    abstandWert: r.abstand_wert,
    abstandEinheit: r.abstand_einheit,
    richtung: r.richtung,
    alleStandorte: r.alle_standorte,
    standortIds: r.standort_ids,
    standortNamen: r.standort_namen,
    titel: r.titel,
    beschreibung: r.beschreibung,
    prioritaet: r.prioritaet,
    schritte: r.schritte,
    empfaenger: r.empfaenger,
    empfaengerBenutzerId: r.empfaenger_benutzer_id,
    empfaengerBenutzerName: r.empfaenger_benutzer_name,
    jePerson: r.je_person,
    faelligBezug: r.faellig_bezug,
    faelligTage: r.faellig_tage,
    nachholen: r.nachholen,
    formularId: r.formular_id,
    formularName: r.formular_name,
    zeitplanAb: r.zeitplan_ab,
    nachfassenTage: r.nachfassen_tage,
    nachfassenAn: r.nachfassen_an,
    faelle: r.faelle,
    offeneAufgaben: r.offen,
    erledigteAufgaben: r.erledigt,
    geaendertAm: r.geaendert_am,
  };
}

/**
 * Was nur fuer eine Art von Ausloeser Sinn ergibt, wird fuer die anderen
 * neutral gesetzt, statt den Editor mit Fehlermeldungen zu Feldern zu
 * plagen, die er gar nicht zeigt: "vor" gibt es nur bei Fristen, Nachholen
 * auch, die Faelligkeit "vor dem Stichtag" ebenso.
 */
function normalisiere(e: AufgabeRegelEingabe): AufgabeRegelEingabe {
  const info = AUFGABE_AUSLOESER[e.ausloeser];
  const frist = info.art === "frist";
  return {
    ...e,
    richtung: frist ? e.richtung : "nach",
    nachholen: frist ? e.nachholen : false,
    faelligBezug: frist ? e.faelligBezug : "anlage",
    faelligTage: frist || e.faelligBezug === "anlage" ? e.faelligTage : Math.max(0, e.faelligTage),
    formularId: info.formular ? e.formularId : null,
    zeitplanAb: info.art === "zeitplan" ? e.zeitplanAb : null,
    nachfassenTage: e.nachfassenAn ? e.nachfassenTage : null,
    nachfassenAn: e.nachfassenTage ? e.nachfassenAn : null,
  };
}

function eingabeWerte(roh: AufgabeRegelEingabe): unknown[] {
  const e = normalisiere(roh);
  return [
    e.name.trim(),
    e.ausloeser,
    e.abstandWert,
    e.abstandEinheit,
    e.richtung,
    e.alleStandorte,
    e.titel.trim(),
    e.beschreibung?.trim() || null,
    e.prioritaet,
    e.schritte.map((s) => s.trim()).filter(Boolean),
    e.empfaenger,
    e.empfaenger.includes("person") ? e.empfaengerBenutzerId : null,
    e.jePerson,
    e.faelligBezug,
    e.faelligTage,
    e.nachholen,
    e.formularId,
    e.zeitplanAb,
    e.nachfassenTage,
    e.nachfassenAn,
  ];
}

/** Namen der Empfaenger eines Falls -- dieselbe Funktion wie im Lauf. */
async function empfaengerNamen(
  client: PoolClient,
  e: Pick<AufgabeRegelEingabe, "empfaenger" | "empfaengerBenutzerId">,
  klientId: string | null,
  standortId: string | null,
  personId: string | null
): Promise<string[]> {
  const { rows } = await client.query<{ name: string }>(
    `SELECT b.name FROM aufgabe_regel_empfaenger(current_setting('app.mandant_id', true)::uuid, $1::text[], $2::uuid, $3::uuid, $4::uuid, $5::uuid) x
     JOIN benutzer b ON b.id = x.benutzer_id`,
    [e.empfaenger, e.empfaengerBenutzerId, klientId, standortId, personId]
  );
  return rows.map((r) => r.name);
}

/** Was zod nicht ausdruecken kann, weil es Felder verbindet. */
function pruefeEingabe(e: AufgabeRegelEingabe): void {
  const info = AUFGABE_AUSLOESER[e.ausloeser];
  if (e.empfaenger.includes("person") && !e.empfaengerBenutzerId) {
    throw new BadRequestException("Bitte die Person auswählen, die die Aufgabe bekommt.");
  }
  if (!e.alleStandorte && e.standortIds.length === 0) {
    throw new BadRequestException("Bitte mindestens eine Einrichtung auswählen oder „Alle Einrichtungen“.");
  }
  if (e.empfaenger.includes("team") && e.empfaenger.length > 1) {
    throw new BadRequestException("„Team der Einrichtung“ heißt: niemand fest. Das lässt sich nicht mit Personen kombinieren.");
  }
  if (e.empfaenger.includes("beteiligt") && !info.beteiligt) {
    throw new BadRequestException("Bei diesem Auslöser gibt es keine beteiligte Person.");
  }
  if (info.art === "ueberwachung" && e.abstandWert < 1) {
    throw new BadRequestException("Bei einer Überwachung bitte angeben, seit wann etwas fehlt (mindestens 1).");
  }
  if (info.art === "zeitplan") {
    if (e.abstandWert < 1) throw new BadRequestException("Bitte angeben, wie oft die Aufgabe kommen soll.");
    if (!e.zeitplanAb) throw new BadRequestException("Bitte den ersten Termin angeben.");
  }
  if ((e.nachfassenTage === null) !== (e.nachfassenAn === null)) {
    throw new BadRequestException("Nachfassen braucht beides: nach wie vielen Tagen und wen.");
  }
}

function uebersetzeFehler(err: unknown): never {
  // Fremde oder unbekannte Person/Einrichtung: zusammengesetzter FK (0097).
  if (isPgError(err) && err.code === FK_VIOLATION) {
    throw new BadRequestException("Person, Einrichtung oder Formular nicht gefunden.");
  }
  throw err;
}
