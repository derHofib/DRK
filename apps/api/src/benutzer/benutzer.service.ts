import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import { DatabaseService } from "../database/database.service";
import { requireTenantContext } from "../common/tenant-context";
import { neuerResetToken, resetTokenHash } from "../common/reset-token";
import { isPgError } from "../common/pg-error";
import { ermittleErlaubteStandortIds } from "../common/standort-restriction";
import { ladeStandortSicht, siehtWeniger } from "../common/standort-sicht";
import type { BenutzerAehnlichDto, BenutzerAngelegtDto, BenutzerNamensaenderungDto, MitarbeiterAnlegenRechteDto, BenutzerZugang, EinladungDto, MitarbeiterZustaendigKurzDto, MitarbeiterZustaendigkeitDto, StandortSichtDto, StandortSichtVorschauDto } from "@zimmerakte/shared";
import { ladeZustaendigKurz, ladeZustaendigkeit } from "./zustaendigkeit";
import { RechteService } from "../rechte/rechte.service";
import { AuditService } from "../audit/audit.service";
import { regelnAnstossen } from "../aufgaben/regel-anstoss";
import { rangEinrichtungen } from "./mitarbeiter-vorlage.service";

// 30 Minuten: lang genug, um den Link auf einem beliebigen Weg (Teams,
// muendlich, ...) weiterzugeben, kurz genug, dass ein liegengelassener,
// nicht eingeloester Link kein dauerhaftes Risiko bleibt.
const RESET_GUELTIGKEIT_MINUTEN = 30;

// Einladung (Konzept mitarbeiter-anlage, 13.12.2026): 7 Tage. 30 Minuten wie
// beim Reset reichen nicht, wenn zwischen Vertrag und erstem Arbeitstag ein
// Wochenende liegt; laenger bliebe ein ungenutzter Link zu lange gueltig.
const EINLADUNG_GUELTIGKEIT_TAGE = 7;

/**
 * Vergleichsschluessel fuer Namen (gleiche Regel wie bei den Aemtern):
 * Gross/klein, Leerzeichen, Satzzeichen und ae/oe/ue/ss zaehlen nicht. So
 * findet "mira  hoffmann" auch "Mira Hoffmann".
 */
export interface BenutzerAnlegenEingabe {
  name: string;
  email: string;
  einladen: boolean;
  vorlageId?: string;
  rang?: { accountTypId: string; einheitIds?: string[] };
  vertrag?: { giltAb: string; wochenminuten: number | null; personalnummer: string | null; minijob: boolean; jugendlich: boolean };
}

export function nameSchluessel(name: string): string {
  return name
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

export interface BenutzerListEintrag {
  id: string;
  email: string;
  name: string;
  // Ersetzt die frueher feste "rolle" -- Rechte haengen seit der
  // Entwickler-Accounttyp-Umstellung ausschliesslich an Organigramm-
  // Positionen. Leer = (noch) keine Position zugewiesen, also keine Rechte.
  positionen: { positionId: string; titel: string; accountTypName: string }[];
  aktiv: boolean;
  farbIndex: number;
  standortIds: string[];
  einheitIds: string[];
  sicht: StandortSichtDto;
  zustaendig: MitarbeiterZustaendigKurzDto;
  bildVersion: string | null;
  zugang: BenutzerZugang;
  einladungBis: string | null;
}

function zugangAus(hatPasswort: boolean, bis: Date | null): { zugang: BenutzerZugang; einladungBis: string | null } {
  if (hatPasswort) return { zugang: "aktiv", einladungBis: null };
  if (!bis) return { zugang: "nicht_eingeladen", einladungBis: null };
  if (bis.getTime() > Date.now()) return { zugang: "eingeladen", einladungBis: bis.toISOString() };
  return { zugang: "einladung_abgelaufen", einladungBis: null };
}

// SQLSTATE fuer eine verletzte UNIQUE-Constraint (benutzer_mandant_id_email_key,
// siehe migrations/0004_benutzer.sql) -- kein geratener String, siehe
// https://www.postgresql.org/docs/current/errcodes-appendix.html
const UNIQUE_VIOLATION = "23505";
// RAISE EXCEPTION ohne eigenen SQLSTATE (benutzer_vollzugriff_schutz, 0050).
const RAISE_EXCEPTION = "P0001";
// benutzer_email_nur_eingeladen (0105) meldet sich mit check_violation.
const CHECK_VIOLATION = "23514";

// Dieselbe Position (z. B. "Mitarbeiter") gibt es je Organisationseinheit,
// und wer in mehreren Einheiten sitzt, hat mehrere Besetzungen davon. Fuer
// die Anzeige zaehlt der Rang, nicht die Einheit -- die Rechte haengen am
// Accounttyp, die Einheiten-/Standortzuordnung steht in der Standortspalte.
function eindeutigePositionen<T extends { titel: string; accountTypName: string }>(liste: T[]): T[] {
  const gesehen = new Set<string>();
  return liste.filter((p) => {
    const schluessel = `${p.accountTypName}\u0000${p.titel}`;
    if (gesehen.has(schluessel)) return false;
    gesehen.add(schluessel);
    return true;
  });
}

@Injectable()
export class BenutzerService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService,
    private readonly audit: AuditService
  ) {}

  /**
   * Absichtlich ohne "WHERE mandant_id = ..." -- das ist der ganze Punkt
   * von RLS. Der Mandanten-Trennungstest (test/mandanten-trennung.e2e-spec.ts)
   * prueft genau das: ruft diese Methode unter zwei verschiedenen
   * Tenant-Kontexten auf und erwartet zwei disjunkte Ergebnismengen.
   */
  async findeAlleImEigenenMandanten(): Promise<BenutzerListEintrag[]> {
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<{
        id: string;
        email: string;
        name: string;
        aktiv: boolean;
        farb_index: string;
        bild_version: string | null;
        standort_ids: string[];
        positionen: { positionId: string; titel: string; accountTypName: string }[];
        hat_passwort: boolean;
        einladung_bis: Date | null;
      }>(
        // farb_index: Position in der Anlagereihenfolge ALLER Konten des
        // Traegers -- daraus leitet die Oberflaeche die Personenfarbe ab
        // (apps/web/src/personFarbe.ts). Abgeleitet statt gespeichert, und
        // nach Anlage sortiert, damit ein neues Konto hinten anhaengt und
        // niemandes Farbe verschiebt. Deaktivierte Konten bleiben in der
        // Zaehlung (sie werden nie geloescht), also bleibt die Folge stabil.
        `SELECT b.id, b.email, b.name, b.aktiv,
                b.passwort_hash IS NOT NULL AS hat_passwort,
                ein.bis AS einladung_bis,
                (row_number() OVER (ORDER BY b.erstellt_am, b.id) - 1) AS farb_index,
                left(bp.inhalt_hash, 12) AS bild_version,
                COALESCE(array_agg(DISTINCT bs.standort_id) FILTER (WHERE bs.standort_id IS NOT NULL), '{}') AS standort_ids,
                COALESCE(
                  json_agg(DISTINCT jsonb_build_object('positionId', p.id, 'titel', p.titel, 'accountTypName', a.name))
                    FILTER (WHERE p.id IS NOT NULL),
                  '[]'
                ) AS positionen
         FROM benutzer b
         -- Offene Einladung (0105): der juengste nicht entwertete Link. Ob er
         -- noch gilt, entscheidet unten der Vergleich mit jetzt -- abgeleitet,
         -- nicht gespeichert.
         LEFT JOIN LATERAL (
           SELECT max(t.laeuft_ab_am) AS bis FROM benutzer_reset_token t
           WHERE t.benutzer_id = b.id AND t.zweck = 'einladung' AND t.eingeloest_am IS NULL
         ) ein ON b.passwort_hash IS NULL
         LEFT JOIN benutzer_profilbild bp ON bp.benutzer_id = b.id
         LEFT JOIN benutzer_standort bs ON bs.benutzer_id = b.id
         LEFT JOIN org_position_besetzung pb ON pb.benutzer_id = b.id
                AND pb.gueltig_ab <= CURRENT_DATE
                AND (pb.gueltig_bis IS NULL OR pb.gueltig_bis >= CURRENT_DATE)
         LEFT JOIN org_position p ON p.id = pb.position_id AND p.aktiv
         LEFT JOIN account_typ a ON a.id = p.account_typ_id
         GROUP BY b.id, b.email, b.name, b.aktiv, b.erstellt_am, bp.inhalt_hash, ein.bis
         ORDER BY b.name`
      );
      // Wo die Person laut Rang arbeitet: Heimat-Einheit, weitere Einheiten und
      // Einheiten der Besetzung ihrer aktuellen Linienpositionen (ein
      // Sammelrang zaehlt seine Heimat-Einheit nicht, Migration 0067).
      const { rows: einheiten } = await client.query<{ benutzer_id: string; einheit_ids: string[] }>(
        `SELECT pb.benutzer_id, array_agg(DISTINCT u.id) AS einheit_ids
         FROM org_position_besetzung pb
         JOIN org_position p ON p.id = pb.position_id AND p.aktiv AND p.typ = 'linie'
         CROSS JOIN LATERAL (
           SELECT p.org_unit_id AS id WHERE NOT p.ist_sammelrang
           UNION
           SELECT w.org_unit_id FROM org_position_weitere_einheit w WHERE w.position_id = p.id
           UNION
           SELECT e.org_unit_id FROM org_position_besetzung_einheit e WHERE e.besetzung_id = pb.id
         ) x
         JOIN org_unit u ON u.id = x.id AND u.typ = 'einrichtung'
         WHERE pb.gueltig_ab <= CURRENT_DATE AND (pb.gueltig_bis IS NULL OR pb.gueltig_bis >= CURRENT_DATE)
         GROUP BY pb.benutzer_id`
      );
      const einheitenJeBenutzer = new Map(einheiten.map((e) => [e.benutzer_id, e.einheit_ids]));
      const sichtJeBenutzer = await ladeStandortSicht(client, rows.map((r) => r.id));
      const zustaendigJeBenutzer = await ladeZustaendigKurz(client, rows.map((r) => r.id));
      return rows.map((r) => ({
        id: r.id,
        email: r.email,
        name: r.name,
        aktiv: r.aktiv,
        farbIndex: Number(r.farb_index),
        standortIds: r.standort_ids,
        einheitIds: einheitenJeBenutzer.get(r.id) ?? [],
        sicht: sichtJeBenutzer.get(r.id) ?? { alle: false, eintraege: [] },
        positionen: eindeutigePositionen(r.positionen),
        zustaendig: zustaendigJeBenutzer.get(r.id) ?? { bezugsklienten: 0, vertritt: [], wirdVertretenVon: [] },
        bildVersion: r.bild_version,
        ...zugangAus(r.hat_passwort, r.einladung_bis),
      }));
    });
  }

  /**
   * Das eigene Konto, im Format der Liste. Filtert die Liste statt eine
   * zweite Abfrage zu pflegen: so koennen Name und Positionen hier nie
   * anders aussehen als in der Mitarbeitendenliste.
   */
  async findeEigenes(): Promise<BenutzerListEintrag> {
    const ctx = requireTenantContext();
    const eigenes = (await this.findeAlleImEigenenMandanten()).find((b) => b.id === ctx.benutzerId);
    if (!eigenes) throw new NotFoundException("Konto nicht gefunden.");
    return eigenes;
  }

  // Das Anlegen selbst vergibt keine Rechte mehr (siehe Entwickler-
  // Accounttyp-Umstellung) -- ein frischer Benutzer hat null Rechte, bis
  // jemand mit organigramm.manage-permissions ihn auf eine Position setzt
  // (siehe organigramm.service.ts::besetzen(), dort sitzt der eigentliche
  // Eskalationsschutz). Hier reicht deshalb das breite mitarbeitende.anlegen.
  /**
   * Detail „Wofür ist die Person zuständig“ (Rueckmeldung 29e0f19d). Ohne
   * eigene Rechtepruefung, wie die Liste selbst -- Begruendung und die
   * Filter (Standort-Sicht je Klient:in) in zustaendigkeit.ts.
   */
  async zustaendigkeit(benutzerId: string): Promise<MitarbeiterZustaendigkeitDto> {
    const ctx = requireTenantContext();
    const ergebnis = await this.db.withTenant((client) => ladeZustaendigkeit(client, ctx.benutzerId, benutzerId));
    if (!ergebnis) throw new NotFoundException("Person nicht gefunden.");
    return ergebnis;
  }

  /**
   * Neues Konto OHNE Passwort (Migration 0105): die Person legt es ueber den
   * Einladungslink selbst fest. Die anlegende Leitung kennt es damit zu keinem
   * Zeitpunkt -- frueher dachte sie sich ein Initialpasswort aus und gab es
   * weiter. Der Link kommt genau einmal als Rueckgabewert zurueck (nur der
   * Hash wird gespeichert); "einladen: false" legt das Konto ohne Link an,
   * z. B. Wochen vor dem ersten Arbeitstag.
   */
  async anlegen(input: BenutzerAnlegenEingabe): Promise<BenutzerAngelegtDto> {
    const ctx = requireTenantContext();
    if (!(await this.rechte.hatRecht("mitarbeitende", "anlegen"))) {
      throw new ForbiddenException("Keine Berechtigung, neue Mitarbeitende anzulegen.");
    }
    // Vorab pruefen statt mitten in der Transaktion: ohne das Recht soll
    // nicht erst ein Konto entstehen und dann alles zurueckrollen.
    const darfRang = await this.rechte.hatRecht("organigramm", "manage-permissions");
    // Ohne Rang-Recht geht ein Rang nur ueber eine freigegebene Vorlage
    // (Stufe 3); die Pruefung dafuer steht unten in der Transaktion.
    if (input.rang && !darfRang && !input.vorlageId) {
      throw new ForbiddenException("Den Rang vergibt die Geschäftsführung. Legen Sie das Konto ohne Rang an.");
    }
    if (input.vertrag && !(await this.rechte.hatRecht("arbeitszeit", "vertrag"))) {
      throw new ForbiddenException("Für Vertragsdaten fehlt die Berechtigung. Legen Sie das Konto ohne Arbeitszeit an.");
    }

    try {
      const neu = await this.db.withTenant(async (client) => {
        const vorlage = input.vorlageId ? await this.vorlageFuerAnlegen(client, input.vorlageId) : null;
        if (input.rang && !darfRang) await this.rangAusVorlagePruefen(client, vorlage!, input.rang);
        const { rows } = await client.query<{ id: string; email: string; name: string; aktiv: boolean }>(
          `INSERT INTO benutzer (mandant_id, email, name, passwort_hash)
           VALUES ($1, $2, $3, NULL)
           RETURNING id, email, name, aktiv`,
          [ctx.mandantId, input.email, input.name.trim()]
        );
        const b = rows[0];
        await this.audit.protokollieren(client, {
          modul: "mitarbeitende",
          aktion: "anlegen",
          objektTyp: "benutzer",
          objektId: b.id,
          nachher: { name: b.name, email: b.email, eingeladen: input.einladen, ...(vorlage ? { vorlage: vorlage.name } : {}) },
        });
        // Alles in derselben Transaktion (Konzept Stufe 2): scheitert der
        // Rang oder der Vertrag, gibt es auch kein halbes Konto ohne Rechte.
        if (input.rang) {
          // Ohne Rang-Recht immer mit (ggf. leerer) Einrichtungsliste: sonst
          // nimmt rangSetzenIn eine vorhandene Linienposition, und deren
          // Einheit koennte eine fremde Einrichtung sein.
          await this.rangSetzenIn(client, b.id, null, input.rang.accountTypId, darfRang ? input.rang.einheitIds : (input.rang.einheitIds ?? []));
        }
        if (input.vertrag) {
          await client.query(
            `INSERT INTO mitarbeiter_vertrag (mandant_id, benutzer_id, gilt_ab, wochenminuten, personalnummer, minijob, jugendlich, erstellt_von)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [ctx.mandantId, b.id, input.vertrag.giltAb, input.vertrag.wochenminuten, input.vertrag.personalnummer,
             input.vertrag.minijob, input.vertrag.jugendlich, ctx.benutzerId]
          );
        }
        const einladung = input.einladen ? await this.einladungAusstellen(client, b.id) : null;
        return { ...b, einladung };
      });
      await regelnAnstossen(this.db);
      return neu;
    } catch (err) {
      if (isPgError(err) && err.code === UNIQUE_VIOLATION) {
        throw new ConflictException("Diese E-Mail-Adresse ist in diesem Mandanten bereits vergeben.");
      }
      throw err;
    }
  }

  /** Was der Dialog „Neuer Mitarbeiter“ anbieten darf (die Pruefung bleibt im Anlegen). */
  async anlegenRechte(): Promise<MitarbeiterAnlegenRechteDto> {
    const ctx = requireTenantContext();
    const [anlegen, rangVergeben, vertrag] = await Promise.all([
      this.rechte.hatRecht("mitarbeitende", "anlegen"),
      this.rechte.hatRecht("organigramm", "manage-permissions"),
      this.rechte.hatRecht("arbeitszeit", "vertrag"),
    ]);
    const eigeneEinrichtungen = await this.db.withTenant((client) => rangEinrichtungen(client, ctx.benutzerId));
    return { anlegen, rangVergeben, vertrag, eigeneEinrichtungen };
  }

  private async vorlageFuerAnlegen(client: PoolClient, id: string) {
    const { rows } = await client.query<{
      name: string; account_typ_id: string | null; leitung_darf_rang: boolean; ist_vollzugriff: boolean | null;
    }>(
      `SELECT v.name, v.account_typ_id, v.leitung_darf_rang, a.ist_vollzugriff
       FROM mitarbeiter_vorlage v LEFT JOIN account_typ a ON a.id = v.account_typ_id
       WHERE v.id = $1 AND v.aktiv`,
      [id]
    );
    if (rows.length === 0) throw new NotFoundException("Diese Vorlage gibt es nicht (mehr).");
    return rows[0];
  }

  /**
   * Leitung ohne Rang-Recht vergibt den Rang einer Vorlage (Konzept Stufe 3).
   * Alles muss passen, sonst 403: die Vorlage erlaubt es, der Rang ist genau
   * der der Vorlage, nie Vollzugriff (auch wenn der Typ erst nach dem
   * Anlegen der Vorlage dazu wurde), und nur an Einrichtungen, an denen die
   * Leitung selbst laut Rang arbeitet. Laeuft in der Anlege-Transaktion.
   */
  private async rangAusVorlagePruefen(
    client: PoolClient,
    vorlage: { account_typ_id: string | null; leitung_darf_rang: boolean; ist_vollzugriff: boolean | null },
    rang: { accountTypId: string; einheitIds?: string[] }
  ): Promise<void> {
    const ctx = requireTenantContext();
    if (!vorlage.leitung_darf_rang || vorlage.account_typ_id !== rang.accountTypId) {
      throw new ForbiddenException("Diesen Rang vergibt die Geschäftsführung. Mit dieser Vorlage geht er nicht.");
    }
    if (vorlage.ist_vollzugriff) {
      throw new ForbiddenException("Vollzugriff vergibt nur die Geschäftsführung unter „Rang ändern“.");
    }
    const eigene = new Set((await rangEinrichtungen(client, ctx.benutzerId)).map((e) => e.id));
    if ((rang.einheitIds ?? []).some((id) => !eigene.has(id))) {
      throw new ForbiddenException("Sie können nur Einrichtungen vergeben, an denen Sie selbst arbeiten.");
    }
  }

  /**
   * Name aendern (Heirat, Tippfehler). Der alte Name bleibt im Protokoll und
   * ist ueber namensverlauf() lesbar; Tagesberichte usw. zeigen den Namen
   * ueber den Bezug, also ab sofort den neuen.
   */
  async nameAendern(benutzerId: string, name: string): Promise<{ id: string; name: string }> {
    if (!(await this.rechte.hatRecht("mitarbeitende", "anlegen"))) {
      throw new ForbiddenException("Keine Berechtigung, Namen von Mitarbeitenden zu ändern.");
    }
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<{ name: string }>("SELECT name FROM benutzer WHERE id = $1 FOR UPDATE", [benutzerId]);
      if (rows.length === 0) throw new NotFoundException("Mitarbeiter:in nicht gefunden.");
      const neu = name.trim();
      if (rows[0].name === neu) return { id: benutzerId, name: neu };
      await client.query("UPDATE benutzer SET name = $2 WHERE id = $1", [benutzerId, neu]);
      await this.audit.protokollieren(client, {
        modul: "mitarbeitende",
        aktion: "name-aendern",
        objektTyp: "benutzer",
        objektId: benutzerId,
        vorher: { name: rows[0].name },
        nachher: { name: neu },
      });
      return { id: benutzerId, name: neu };
    });
  }

  async namensverlauf(benutzerId: string): Promise<BenutzerNamensaenderungDto[]> {
    if (!(await this.rechte.hatRecht("mitarbeitende", "anlegen"))) {
      throw new ForbiddenException("Keine Berechtigung, den Namensverlauf zu sehen.");
    }
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<BenutzerNamensaenderungDto>(
        `SELECT a.vorher->>'name' AS "vorher", a.nachher->>'name' AS "nachher",
                to_char(a.erstellt_am AT TIME ZONE 'Europe/Berlin', 'YYYY-MM-DD"T"HH24:MI:SS') AS "am",
                COALESCE(g.name, '') AS "geaendertVon"
         FROM audit_log a LEFT JOIN benutzer g ON g.id = a.benutzer_id
         WHERE a.objekt_typ = 'benutzer' AND a.objekt_id = $1 AND a.aktion = 'name-aendern'
         ORDER BY a.erstellt_am DESC`,
        [benutzerId]
      );
      return rows;
    });
  }

  /**
   * Entwertet offene Einladungen derselben Person und stellt eine neue aus
   * -- es soll nie zwei gueltige Links geben (gleiche Ueberlegung wie beim
   * Passwort-Reset). Laeuft in der Transaktion des Aufrufers.
   */
  private async einladungAusstellen(client: PoolClient, benutzerId: string): Promise<EinladungDto> {
    const ctx = requireTenantContext();
    const token = neuerResetToken();
    await client.query(
      "UPDATE benutzer_reset_token SET eingeloest_am = now() WHERE benutzer_id = $1 AND zweck = 'einladung' AND eingeloest_am IS NULL",
      [benutzerId]
    );
    const { rows } = await client.query<{ laeuft_ab_am: Date }>(
      `INSERT INTO benutzer_reset_token (mandant_id, benutzer_id, token_hash, erstellt_von, laeuft_ab_am, zweck)
       VALUES ($1, $2, $3, $4, now() + make_interval(days => $5), 'einladung')
       RETURNING laeuft_ab_am`,
      [ctx.mandantId, benutzerId, resetTokenHash(token), ctx.benutzerId, EINLADUNG_GUELTIGKEIT_TAGE]
    );
    return { token, laeuftAbAm: new Date(rows[0].laeuft_ab_am).toISOString() };
  }

  /**
   * Schutz vor Konto-Uebernahme (Sicherheitspruefung 22.12.2026): Wer einen
   * Link zum Zuruecksetzen, eine Einladung oder eine neue E-Mail fuer ein
   * Konto ausstellt, kann sich danach selbst als diese Person anmelden. Das
   * Recht "Mitarbeitende anlegen" allein reichte dafuer bis hierher -- auch
   * fuer die Geschaeftsfuehrung. Deshalb zwei Regeln, beide am Zielkonto:
   *
   *  1. Hat das Ziel Vollzugriff oder "Rechte verwalten", braucht die
   *     handelnde Person selbst "Rechte verwalten" (wie aktivSetzen()).
   *     Mit "Rechte verwalten" gibt man sich jedes Recht; ein solches Konto
   *     zu uebernehmen ist immer der Weg zum Vollzugriff.
   *  2. Ist die handelnde Person auf Standorte beschraenkt, muss das Ziel es
   *     auch sein, und nur auf ihre eigenen (wie standorteSetzen()). Ein
   *     traegerweites Konto (null) liegt nie "innerhalb" einer Beschraenkung.
   *
   * Laeuft in der Transaktion des Aufrufers, NACH dessen "nicht gefunden"-
   * Pruefung -- ein fremdes Konto bleibt so ein 404, kein 403.
   */
  private async verlangeZugangVerwaltbar(client: PoolClient, zielBenutzerId: string): Promise<void> {
    const ctx = requireTenantContext();
    const zielIstMaechtig =
      (await this.rechte.istVollzugriff(client, zielBenutzerId)) ||
      (await this.rechte.hatRechtFuer(client, zielBenutzerId, "organigramm", "manage-permissions"));
    if (zielIstMaechtig && !(await this.rechte.hatRecht("organigramm", "manage-permissions"))) {
      throw new ForbiddenException(
        "Den Zugang dieses Kontos verwaltet nur, wer selbst „Rechte verwalten“ darf – in der Regel die Geschäftsführung."
      );
    }
    const eigene = await ermittleErlaubteStandortIds(client, ctx.benutzerId);
    if (eigene) {
      const ziel = await ermittleErlaubteStandortIds(client, zielBenutzerId);
      if (!ziel || ziel.some((id) => !eigene.includes(id))) {
        throw new ForbiddenException("Dieses Konto arbeitet auch außerhalb Ihrer Standorte. Den Zugang verwaltet eine Leitung, die dort zuständig ist.");
      }
    }
  }

  /**
   * Eine Person auf allen Geraeten abmelden (Sicherheitspruefung 22.12.2026,
   * Entscheidung Dennis: ja, z. B. bei einem verlorenen Diensthandy). Mit
   * "Mitarbeitende anlegen" (stellt ohnehin Reset-Links aus, die dieselbe
   * Wirkung haben) oder "Konto sperren" (staerker). Dazu dieselben Regeln wie beim
   * Zuruecksetzen (verlangeZugangVerwaltbar): sonst koennte eine Leitung die
   * Geschaeftsfuehrung immer wieder hinauswerfen.
   */
  async ueberallAbmelden(zielBenutzerId: string): Promise<void> {
    if (!(await this.rechte.hatRecht("mitarbeitende", "anlegen")) && !(await this.rechte.hatRecht("mitarbeitende", "deaktivieren"))) {
      throw new ForbiddenException("Keine Berechtigung, Mitarbeitende abzumelden.");
    }
    await this.db.withTenant(async (client) => {
      const { rows } = await client.query("SELECT 1 FROM benutzer WHERE id = $1", [zielBenutzerId]);
      if (rows.length === 0) throw new NotFoundException("Mitarbeiter:in nicht gefunden.");
      await this.verlangeZugangVerwaltbar(client, zielBenutzerId);
      // now() statt auf Sekunden abgeschnitten: auch ein Token aus dieser Sekunde endet.
      await client.query("UPDATE benutzer SET sitzungen_ab = clock_timestamp() WHERE id = $1", [zielBenutzerId]);
      await this.audit.protokollieren(client, { modul: "mitarbeitende", aktion: "abmelden", objektTyp: "benutzer", objektId: zielBenutzerId });
    });
  }

  /** Laedt ein Konto fuer die Einladungs-Aktionen; RLS macht fremde Konten zu "nicht gefunden". */
  private async kontoFuerEinladung(client: PoolClient, benutzerId: string) {
    const { rows } = await client.query<{ aktiv: boolean; hat_passwort: boolean; email: string }>(
      "SELECT aktiv, passwort_hash IS NOT NULL AS hat_passwort, email FROM benutzer WHERE id = $1",
      [benutzerId]
    );
    if (rows.length === 0) throw new NotFoundException("Mitarbeiter:in nicht gefunden.");
    return rows[0];
  }

  /** "Einladung erneuern": neuer Link, der alte gilt ab sofort nicht mehr. */
  async einladungErneuern(benutzerId: string): Promise<EinladungDto> {
    if (!(await this.rechte.hatRecht("mitarbeitende", "anlegen"))) {
      throw new ForbiddenException("Keine Berechtigung, Einladungen auszustellen.");
    }
    return this.db.withTenant(async (client) => {
      const konto = await this.kontoFuerEinladung(client, benutzerId);
      if (konto.hat_passwort) {
        throw new ConflictException("Die Einladung ist schon angenommen. Für ein vergessenes Passwort gibt es „Passwort zurücksetzen“.");
      }
      await this.verlangeZugangVerwaltbar(client, benutzerId);
      if (!konto.aktiv) throw new ConflictException("Das Konto ist deaktiviert.");
      const einladung = await this.einladungAusstellen(client, benutzerId);
      await this.audit.protokollieren(client, { modul: "mitarbeitende", aktion: "einladung-erneuern", objektTyp: "benutzer", objektId: benutzerId });
      return einladung;
    });
  }

  /** "Einladung zurueckziehen": der offene Link gilt nicht mehr, das Konto bleibt. */
  async einladungZurueckziehen(benutzerId: string): Promise<void> {
    if (!(await this.rechte.hatRecht("mitarbeitende", "anlegen"))) {
      throw new ForbiddenException("Keine Berechtigung, Einladungen zurückzuziehen.");
    }
    await this.db.withTenant(async (client) => {
      const konto = await this.kontoFuerEinladung(client, benutzerId);
      if (konto.hat_passwort) throw new ConflictException("Die Einladung ist schon angenommen.");
      await this.verlangeZugangVerwaltbar(client, benutzerId);
      await client.query(
        "UPDATE benutzer_reset_token SET eingeloest_am = now() WHERE benutzer_id = $1 AND zweck = 'einladung' AND eingeloest_am IS NULL",
        [benutzerId]
      );
      await this.audit.protokollieren(client, { modul: "mitarbeitende", aktion: "einladung-zurueckziehen", objektTyp: "benutzer", objektId: benutzerId });
    });
  }

  /**
   * Tippfehler in der E-Mail korrigieren -- nur solange die Einladung nicht
   * angenommen ist. Die Schranke steht im Trigger benutzer_email_nur_eingeladen
   * (0105); hier wird sie nur in eine verstaendliche Meldung uebersetzt.
   */
  async emailKorrigieren(benutzerId: string, email: string): Promise<{ id: string; email: string }> {
    if (!(await this.rechte.hatRecht("mitarbeitende", "anlegen"))) {
      throw new ForbiddenException("Keine Berechtigung, die E-Mail zu ändern.");
    }
    try {
      return await this.db.withTenant(async (client) => {
        const konto = await this.kontoFuerEinladung(client, benutzerId);
        await this.verlangeZugangVerwaltbar(client, benutzerId);
        await client.query("UPDATE benutzer SET email = $1 WHERE id = $2", [email, benutzerId]);
        await this.audit.protokollieren(client, {
          modul: "mitarbeitende",
          aktion: "email-korrigieren",
          objektTyp: "benutzer",
          objektId: benutzerId,
          vorher: { email: konto.email },
          nachher: { email },
        });
        return { id: benutzerId, email };
      });
    } catch (err) {
      if (isPgError(err) && err.code === UNIQUE_VIOLATION) {
        throw new ConflictException("Diese E-Mail-Adresse ist in diesem Mandanten bereits vergeben.");
      }
      if (isPgError(err) && err.code === CHECK_VIOLATION) {
        throw new ConflictException("Die E-Mail lässt sich nur ändern, solange die Einladung noch nicht angenommen ist.");
      }
      throw err;
    }
  }

  /**
   * Fruehere Konten, die zur Eingabe im Dialog passen (Konzept Abschnitt 3):
   * gleiche E-Mail oder gleicher Name nach dem Vergleichsschluessel. Bei
   * Mitarbeitenden ist die typische Doppelung die Rueckkehr -- dann soll das
   * alte Konto wieder aktiv werden, damit Verlauf und Arbeitszeitkonto an
   * einer Person bleiben. Ein Hinweis, keine Sperre: zwei Menschen koennen
   * gleich heissen.
   */
  async aehnliche(name: string, email: string): Promise<BenutzerAehnlichDto[]> {
    if (!(await this.rechte.hatRecht("mitarbeitende", "anlegen"))) {
      throw new ForbiddenException("Keine Berechtigung, neue Mitarbeitende anzulegen.");
    }
    const schluessel = nameSchluessel(name);
    const mail = email.trim().toLowerCase();
    if (schluessel.length < 3 && !mail) return [];
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<{
        id: string;
        name: string;
        email: string;
        aktiv: boolean;
        deaktiviert_seit: Date | null;
        rang: string | null;
      }>(
        `SELECT b.id, b.name, b.email, b.aktiv,
                (SELECT max(l.erstellt_am) FROM audit_log l
                  WHERE l.objekt_typ = 'benutzer' AND l.objekt_id = b.id AND l.aktion = 'deaktivieren') AS deaktiviert_seit,
                (SELECT a.name FROM org_position_besetzung pb
                   JOIN org_position p ON p.id = pb.position_id
                   JOIN account_typ a ON a.id = p.account_typ_id
                  WHERE pb.benutzer_id = b.id
                  ORDER BY pb.gueltig_ab DESC LIMIT 1) AS rang
         FROM benutzer b`
      );
      const treffer: BenutzerAehnlichDto[] = [];
      for (const r of rows) {
        const grund = mail && r.email.toLowerCase() === mail ? "email" : schluessel.length >= 3 && nameSchluessel(r.name) === schluessel ? "name" : null;
        if (!grund) continue;
        treffer.push({
          id: r.id,
          name: r.name,
          email: r.email,
          aktiv: r.aktiv,
          grund,
          deaktiviertSeit: r.aktiv || !r.deaktiviert_seit ? null : new Date(r.deaktiviert_seit).toISOString(),
          rang: r.rang,
        });
      }
      return treffer;
    });
  }

  /**
   * "Altes Konto wieder aktivieren" aus dem Anlegen-Dialog. Anders als der
   * schlichte Reaktivieren-Knopf beginnt der Zugang neu: altes Passwort und
   * 2FA werden geloescht, die Person bekommt eine Einladung. Wer Monate weg
   * war, soll nicht mit einem alten (vielleicht weitergegebenen) Passwort
   * wieder hineinkommen. Verlauf, Tagesberichte und Arbeitszeitkonto bleiben
   * an derselben Person -- deshalb ueberhaupt wieder aktivieren statt neu.
   * Rechte wie beim Reaktivieren (aktivSetzen) plus Anlegen.
   */
  async reaktivierenMitEinladung(benutzerId: string): Promise<BenutzerAngelegtDto> {
    const ctx = requireTenantContext();
    if (!(await this.rechte.hatRecht("mitarbeitende", "anlegen")) || !(await this.rechte.hatRecht("mitarbeitende", "deaktivieren"))) {
      throw new ForbiddenException("Keine Berechtigung, Mitarbeitende wieder zu aktivieren.");
    }
    if (benutzerId === ctx.benutzerId) throw new ForbiddenException("Das eigene Konto ist schon aktiv.");
    const ergebnis = await this.db.withTenant(async (client) => {
      const { rows } = await client.query<{ id: string; name: string; email: string; aktiv: boolean }>(
        "SELECT id, name, email, aktiv FROM benutzer WHERE id = $1",
        [benutzerId]
      );
      if (rows.length === 0) throw new NotFoundException("Mitarbeiter:in nicht gefunden.");
      if (rows[0].aktiv) throw new ConflictException("Dieses Konto ist schon aktiv.");
      if ((await this.rechte.istVollzugriff(client, benutzerId)) && !(await this.rechte.hatRecht("organigramm", "manage-permissions"))) {
        throw new ForbiddenException("Ein Vollzugriff-Account lässt sich nur mit dem Recht „Rechte verwalten“ reaktivieren.");
      }
      // Das Reaktivieren loescht Passwort und 2FA und stellt eine Einladung
      // aus -- derselbe Weg zur Uebernahme wie ein Reset-Link.
      await this.verlangeZugangVerwaltbar(client, benutzerId);
      await client.query(
        `UPDATE benutzer SET aktiv = true, passwort_hash = NULL, totp_secret = NULL, totp_aktiviert = false, totp_letzter_schritt = NULL
         WHERE id = $1`,
        [benutzerId]
      );
      await this.audit.protokollieren(client, {
        modul: "mitarbeitende",
        aktion: "reaktivieren",
        objektTyp: "benutzer",
        objektId: benutzerId,
        vorher: { aktiv: false },
        nachher: { aktiv: true, zugangNeu: true },
      });
      const einladung = await this.einladungAusstellen(client, benutzerId);
      return { ...rows[0], aktiv: true, einladung };
    });
    await regelnAnstossen(this.db);
    return ergebnis;
  }

  /**
   * "Passwort vergessen" ohne E-Mail-Versand: eine berechtigte Person stoesst
   * das hier an, bekommt aber nur den ROHEN, einmaligen Link zurueck -- der
   * wird nirgends gespeichert oder geloggt, nur dieser eine Rueckgabewert
   * traegt ihn. Die betroffene Person oeffnet den Link und vergibt ihr
   * Passwort SELBST (siehe auth.service.ts::passwortZuruecksetzenEinloesen);
   * die Leitung erfaehrt es zu keinem Zeitpunkt.
   */
  async passwortResetErstellen(zielBenutzerId: string): Promise<{ token: string; laeuftAbAm: string }> {
    const ctx = requireTenantContext();
    if (!(await this.rechte.hatRecht("mitarbeitende", "anlegen"))) {
      throw new ForbiddenException("Keine Berechtigung, Passwort-Reset-Links zu erzeugen.");
    }
    if (zielBenutzerId === ctx.benutzerId) {
      throw new ForbiddenException("Das eigene Passwort ändern Sie unter Einstellungen → Mein Konto.");
    }

    const token = neuerResetToken();
    return this.db.withTenant(async (client) => {
      const { rows: zielRows } = await client.query<{ hat_passwort: boolean }>(
        "SELECT passwort_hash IS NOT NULL AS hat_passwort FROM benutzer WHERE id = $1",
        [zielBenutzerId]
      );
      if (zielRows.length > 0 && !zielRows[0].hat_passwort) {
        // Ein eingeladenes Konto hat noch kein Passwort; ein Reset-Link
        // waere ein Weg an der 2FA-Pflicht beim Annehmen vorbei (0105).
        throw new ConflictException("Die Einladung ist noch nicht angenommen. Bitte „Einladung erneuern“ verwenden.");
      }
      if (zielRows.length === 0) {
        // RLS liefert hier bereits null Zeilen fuer einen fremden Mandanten
        // -- "nicht gefunden" ist in beiden Faellen (existiert nicht /
        // gehoert zu einem anderen Mandanten) die richtige, nichts
        // preisgebende Antwort.
        throw new NotFoundException("Mitarbeiter:in nicht gefunden.");
      }
      await this.verlangeZugangVerwaltbar(client, zielBenutzerId);

      // Ein vorheriger, noch offener Link fuer dieselbe Person wird
      // entwertet -- sonst koennten mehrere gleichzeitig gueltige Links im
      // Umlauf sein, und niemand wüsste mehr, welcher der aktuelle ist.
      await client.query(
        "UPDATE benutzer_reset_token SET eingeloest_am = now() WHERE benutzer_id = $1 AND zweck = 'reset' AND eingeloest_am IS NULL",
        [zielBenutzerId]
      );

      const { rows } = await client.query<{ laeuft_ab_am: string }>(
        `INSERT INTO benutzer_reset_token (mandant_id, benutzer_id, token_hash, erstellt_von, laeuft_ab_am)
         VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5))
         RETURNING laeuft_ab_am`,
        [ctx.mandantId, zielBenutzerId, resetTokenHash(token), ctx.benutzerId, RESET_GUELTIGKEIT_MINUTEN]
      );
      // Nie den Link selbst: wer das Protokoll lesen darf, soll damit kein
      // Konto uebernehmen koennen.
      await this.audit.protokollieren(client, {
        modul: "mitarbeitende",
        aktion: "passwort-reset-link",
        objektTyp: "benutzer",
        objektId: zielBenutzerId,
        nachher: { laeuftAbAm: rows[0].laeuft_ab_am },
      });

      return { token, laeuftAbAm: rows[0].laeuft_ab_am };
    });
  }

  /**
   * Vorschau der Standortregel (Konzept standort-sichtbarkeit, Abschnitt 5):
   * wer sieht mit "Sicht aus dem Rang" weniger als heute? Vor dem Umschalten
   * ist das die Liste der Ueberraschungen, nach dem Umschalten der Vergleich
   * mit vorher. Gerechnet von derselben Datenbankfunktion, die die Schranke
   * durchsetzt -- zweimal, je einmal mit jeder Regel.
   *
   * Recht wie "Sicht festlegen": wer die Sicht anderer aendern darf, soll
   * vorher sehen koennen, wen die Regel trifft. Eine standortbeschraenkte
   * Leitung sieht nur Personen, die an ihren Standorten arbeiten -- sonst
   * wuerde die Vorschau die Zuordnung fremder Haeuser offenlegen.
   */
  async standortSichtVorschau(): Promise<StandortSichtVorschauDto> {
    const ctx = requireTenantContext();
    if (!(await this.rechte.hatRecht("mitarbeitende", "standort-zuweisen"))) {
      throw new ForbiddenException("Keine Berechtigung, die Standort-Sicht zu verwalten.");
    }
    return this.db.withTenant(async (client) => {
      const { rows: m } = await client.query<{ an: boolean }>(
        "SELECT standort_sicht_aus_rang AS an FROM mandant WHERE id = $1",
        [ctx.mandantId]
      );
      const ausRang = m[0]?.an ?? false;
      const { rows: personen } = await client.query<{ id: string; name: string }>(
        "SELECT id, name FROM benutzer WHERE aktiv ORDER BY name"
      );
      const ids = personen.map((p) => p.id);
      const ohne = await ladeStandortSicht(client, ids, false);
      const mit = await ladeStandortSicht(client, ids, true);
      const eigene = await ermittleErlaubteStandortIds(client, ctx.benutzerId);
      const leer: StandortSichtDto = { alle: false, eintraege: [] };
      const ergebnis = personen
        .map((p) => {
          const vorher = ohne.get(p.id) ?? leer;
          const nachher = mit.get(p.id) ?? leer;
          return {
            benutzerId: p.id,
            name: p.name,
            heute: ausRang ? nachher : vorher,
            andereRegel: ausRang ? vorher : nachher,
            weniger: siehtWeniger(vorher, nachher),
          };
        })
        .filter((p) => p.weniger || JSON.stringify(p.heute) !== JSON.stringify(p.andereRegel))
        .filter(
          (p) =>
            !eigene ||
            [...p.heute.eintraege, ...p.andereRegel.eintraege].some((e) => eigene.includes(e.standortId))
        );
      return {
        ausRang,
        darfUmschalten: await this.rechte.istVollzugriff(client, ctx.benutzerId),
        personen: ergebnis,
      };
    });
  }

  /**
   * Schaltet die Standortregel des Traegers um. Nur Vollzugriff: die Wirkung
   * ist traegerweit und kann vielen Menschen gleichzeitig Sicht nehmen.
   * Umkehrbar, und jeder Wechsel steht im audit_log.
   */
  async standortRegelSetzen(ausRang: boolean): Promise<StandortSichtVorschauDto> {
    const ctx = requireTenantContext();
    await this.db.withTenant(async (client) => {
      if (!(await this.rechte.istVollzugriff(client, ctx.benutzerId))) {
        throw new ForbiddenException("Nur die Geschäftsführung kann die Standortregel umschalten.");
      }
      const { rows } = await client.query<{ an: boolean }>(
        "SELECT standort_sicht_aus_rang AS an FROM mandant WHERE id = $1",
        [ctx.mandantId]
      );
      const vorher = rows[0]?.an ?? false;
      if (vorher === ausRang) return;
      await client.query("UPDATE mandant SET standort_sicht_aus_rang = $1 WHERE id = $2", [ausRang, ctx.mandantId]);
      await this.audit.protokollieren(client, {
        modul: "mitarbeitende",
        aktion: "standort-regel",
        objektTyp: "mandant",
        objektId: ctx.mandantId,
        vorher: { standortSichtAusRang: vorher },
        nachher: { standortSichtAusRang: ausRang },
      });
    });
    return this.standortSichtVorschau();
  }

  /**
   * Ersetzt die komplette Standort-Zuordnung einer Person (siehe
   * benutzer_standort, migrations/0007). Bewusst als "setzen", nicht
   * "hinzufuegen/entfernen" -- das Frontend zeigt eine Checkbox-Liste, ein
   * voller Ersatz ist da einfacher richtig zu bekommen als ein Diff.
   *
   * Eine leere Liste ist grundsaetzlich erlaubt: sie hebt jede Einschraenkung
   * wieder auf (siehe common/standort-restriction.ts, "keine Zeile = keine
   * Einschraenkung"). Fuer eine selbst UNbeschraenkte Person ist das gewollt
   * (traegerweite Sicht ist ihr Normalfall). Fuer eine selbst
   * standortbeschraenkte Person waere es dagegen eine stille Eskalation --
   * sie duerfte jemanden damit ausserhalb ihrer eigenen Standorte
   * befoerdern, siehe die eigene Pruefung weiter unten. Seit der Entwickler-
   * Accounttyp-Umstellung gibt es keine feste "Einrichtungsleitung" mehr,
   * die das abgrenzt -- stattdessen entscheidet, ob die AGIERENDE Person
   * selbst ueber benutzer_standort eingeschraenkt ist.
   */
  async standorteSetzen(zielBenutzerId: string, standortIds: string[]): Promise<string[]> {
    const ctx = requireTenantContext();
    if (!(await this.rechte.hatRecht("mitarbeitende", "standort-zuweisen"))) {
      throw new ForbiddenException("Keine Berechtigung, Standorte zuzuweisen.");
    }
    const eindeutigeIds = [...new Set(standortIds)];

    return this.db.withTenant(async (client) => {
      const { rows: zielRows } = await client.query("SELECT id FROM benutzer WHERE id = $1", [zielBenutzerId]);
      if (zielRows.length === 0) {
        throw new NotFoundException("Mitarbeiter:in nicht gefunden.");
      }

      // Eine standortbeschraenkte Person verwaltet nie einen Vollzugriff-
      // Account (sonst koennte sie sich selbst oder eine Vollzugriff-Person
      // standortmaessig einschraenken oder befreien) und nur innerhalb ihrer
      // eigenen Standorte, nie darueber hinaus -- direkte Entsprechung zum
      // Vollzugriff-Schutz in organigramm.service.ts::besetzen().
      const eigeneBeschraenkung = await ermittleErlaubteStandortIds(client, ctx.benutzerId);
      if (eigeneBeschraenkung) {
        if (await this.rechte.istVollzugriff(client, zielBenutzerId)) {
          throw new ForbiddenException("Eine standortbeschränkte Person darf keinem Vollzugriff-Account Standorte zuweisen.");
        }
        // Eine leere Liste hebt laut Klassenkommentar oben JEDE Einschraenkung
        // auf ("keine Zeile = keine Einschraenkung") -- fuer eine selbst
        // unbeschraenkte Person ist das gewollt, fuer eine standortbeschraenkte
        // Person waere es eine stille Eskalation: sie koennte jemanden, den
        // sie nur innerhalb der eigenen Standorte verwalten darf, zum
        // traegerweiten Springer machen. Die Pruefung unten
        // (eindeutigeIds.some(...)) greift bei einem LEEREN Array nicht --
        // deshalb ein eigener, vorgezogener Check.
        if (eindeutigeIds.length === 0) {
          throw new ForbiddenException(
            "Eine standortbeschränkte Person darf die Standort-Einschränkung nicht vollständig aufheben."
          );
        }
        if (eindeutigeIds.some((id) => !eigeneBeschraenkung.includes(id))) {
          throw new ForbiddenException("Eine standortbeschränkte Person darf nur die eigenen Standorte zuweisen.");
        }
      }

      if (eindeutigeIds.length > 0) {
        const { rows: standortRows } = await client.query("SELECT id FROM standort WHERE id = ANY($1)", [
          eindeutigeIds,
        ]);
        if (standortRows.length !== eindeutigeIds.length) {
          throw new NotFoundException("Mindestens ein Standort wurde nicht gefunden.");
        }
      }

      await client.query("DELETE FROM benutzer_standort WHERE benutzer_id = $1", [zielBenutzerId]);
      for (const standortId of eindeutigeIds) {
        await client.query(
          "INSERT INTO benutzer_standort (mandant_id, benutzer_id, standort_id) VALUES ($1, $2, $3)",
          [ctx.mandantId, zielBenutzerId, standortId]
        );
      }
      return eindeutigeIds;
    });
  }

  /**
   * "Entfernen" einer Person = Deaktivieren (siehe
   * migrations/0050_benutzer_deaktivieren.sql), und genauso rueckgaengig
   * machbar. Drei Schutzregeln, alle serverseitig:
   *  - nicht sich selbst (sonst sperrt sich die einzige berechtigte Person
   *    versehentlich aus),
   *  - ein Vollzugriff-Account nur mit organigramm.manage-permissions -- das
   *    breite mitarbeitende.deaktivieren allein reicht nicht, sonst waere es
   *    ein Weg, die hoechsten Konten auszuschalten (Entsprechung zu
   *    organigramm.service.ts::besetzen()),
   *  - der letzte aktive Vollzugriff bleibt bestehen -- das erzwingt der
   *    Datenbank-Trigger benutzer_vollzugriff_schutz, nicht dieser Code.
   */
  async aktivSetzen(zielBenutzerId: string, aktiv: boolean): Promise<{ id: string; aktiv: boolean }> {
    const ctx = requireTenantContext();
    if (!(await this.rechte.hatRecht("mitarbeitende", "deaktivieren"))) {
      throw new ForbiddenException("Keine Berechtigung, Mitarbeitende zu deaktivieren oder zu reaktivieren.");
    }
    if (zielBenutzerId === ctx.benutzerId) {
      throw new ForbiddenException("Das eigene Konto kann nicht selbst deaktiviert werden.");
    }

    try {
      const ergebnis = await this.db.withTenant(async (client) => {
        const { rows } = await client.query<{ aktiv: boolean }>("SELECT aktiv FROM benutzer WHERE id = $1", [
          zielBenutzerId,
        ]);
        if (rows.length === 0) {
          throw new NotFoundException("Mitarbeiter:in nicht gefunden.");
        }
        const vorher = rows[0].aktiv;

        if (await this.rechte.istVollzugriff(client, zielBenutzerId)) {
          if (!(await this.rechte.hatRecht("organigramm", "manage-permissions"))) {
            throw new ForbiddenException(
              "Ein Vollzugriff-Account lässt sich nur mit dem Recht „Rechte verwalten“ deaktivieren oder reaktivieren."
            );
          }
        }

        if (vorher !== aktiv) {
          await client.query("UPDATE benutzer SET aktiv = $1 WHERE id = $2", [aktiv, zielBenutzerId]);
          await this.audit.protokollieren(client, {
            modul: "mitarbeitende",
            aktion: aktiv ? "reaktivieren" : "deaktivieren",
            objektTyp: "benutzer",
            objektId: zielBenutzerId,
            vorher: { aktiv: vorher },
            nachher: { aktiv },
          });
        }
        return { id: zielBenutzerId, aktiv };
      });
      // Deaktiviert: offene Aufgaben mit Bezug gehen sofort an die Leitung
      // (0098), nicht erst beim naechsten stuendlichen Lauf.
      await regelnAnstossen(this.db);
      return ergebnis;
    } catch (err) {
      if (isPgError(err) && err.code === RAISE_EXCEPTION) {
        throw new ConflictException(
          "Mindestens ein aktiver Account mit Vollzugriff muss bestehen bleiben — dieser hier ist der letzte."
        );
      }
      throw err;
    }
  }

  /**
   * "Rang aendern": ersetzt alle laufenden und geplanten Besetzungen einer
   * Person durch genau eine Position (oder durch keine, positionId = null).
   * Rechte haengen ausschliesslich an Besetzungen, ein Rangwechsel ist also
   * Rechteverwaltung und braucht deshalb dasselbe enge
   * organigramm.manage-permissions wie das Setzen auf eine Vollzugriff-
   * Position in organigramm.service.ts::besetzen() -- das breite
   * organigramm.bearbeiten waere ein Weg, sich selbst Vollzugriff zu geben.
   * Praktisch hat es nur die Geschaeftsfuehrung (Vollzugriff-Wildcard).
   *
   * Schutzregeln:
   *  - nicht der eigene Rang: sonst stuft sich die Geschaeftsfuehrung
   *    versehentlich selbst herab und kommt nicht mehr zurueck,
   *  - die letzte aktive Geschaeftsfuehrung bleibt -- erzwingt der Trigger
   *    org_position_besetzung_vollzugriff_schutz (0042/0050), nicht dieser
   *    Code. Deshalb wird ERST die neue Besetzung angelegt und DANN die alte
   *    beendet: andersherum wuerde der Trigger schon einen Wechsel von einer
   *    Vollzugriff-Position auf eine andere als "letzter weg" ablehnen.
   *
   * Beendet wird mit gueltig_bis = gestern (bzw. dem Tag vor einem spaeteren
   * Beginn), damit der Wechsel sofort gilt -- siehe Migration 0065.
   */
  async positionWechseln(
    zielBenutzerId: string,
    positionIdEingabe: string | null,
    accountTypId?: string,
    einheitIdsEingabe?: string[]
  ): Promise<{ id: string; positionen: BenutzerListEintrag["positionen"] }> {
    const ctx = requireTenantContext();
    if (!(await this.rechte.hatRecht("organigramm", "manage-permissions"))) {
      throw new ForbiddenException("Den Rang anderer Mitarbeitender darf nur die Geschäftsführung ändern.");
    }
    if (zielBenutzerId === ctx.benutzerId) {
      throw new ForbiddenException("Der eigene Rang kann nicht selbst geändert werden.");
    }

    try {
      return await this.db.withTenant((client) =>
        this.rangSetzenIn(client, zielBenutzerId, positionIdEingabe, accountTypId, einheitIdsEingabe)
      );
    } catch (err) {
      if (isPgError(err) && err.code === RAISE_EXCEPTION) {
        throw new ConflictException(
          "Mindestens eine aktive Geschäftsführung (Vollzugriff) muss bestehen bleiben — das ist die letzte."
        );
      }
      throw err;
    }
  }

  /**
   * Rang (und "Arbeitet an") in der Transaktion des Aufrufers setzen. Die
   * Rechtepruefung macht der Aufrufer: Rang aendern (positionWechseln) und
   * Anlegen mit Rang pruefen sie verschieden, das SQL ist dasselbe.
   */
  private async rangSetzenIn(
    client: PoolClient,
    zielBenutzerId: string,
    positionIdEingabe: string | null,
    accountTypId?: string,
    einheitIdsEingabe?: string[]
  ): Promise<{ id: string; positionen: BenutzerListEintrag["positionen"] }> {
    const ctx = requireTenantContext();
    const { rows: zielRows } = await client.query("SELECT id FROM benutzer WHERE id = $1", [zielBenutzerId]);
    if (zielRows.length === 0) throw new NotFoundException("Mitarbeiter:in nicht gefunden.");

    // Ein Rang ist der Account-Typ, nicht eine schon vorhandene Position:
    // sonst waeren selbst angelegte Typen ohne Position nicht waehlbar.
    let positionId = positionIdEingabe;
    // Standorte nur mit gewaehltem Typ und nicht fuer Vollzugriff: dessen
    // Rechte gelten ohnehin fuer den ganzen Mandanten.
    let einheitIds = einheitIdsEingabe === undefined ? undefined : [...new Set(einheitIdsEingabe)];
    if (accountTypId !== undefined) {
      const ziel = await this.positionFuerAccountTyp(client, accountTypId, ctx.mandantId, ctx.benutzerId, einheitIds !== undefined);
      positionId = ziel.id;
      if (ziel.istVollzugriff) einheitIds = undefined;
    } else {
      einheitIds = undefined;
    }
    if (einheitIds !== undefined && einheitIds.length > 0) {
      const { rows: gueltig } = await client.query(
        "SELECT 1 FROM org_unit WHERE id = ANY($1) AND typ = 'einrichtung'",
        [einheitIds]
      );
      if (gueltig.length !== einheitIds.length) {
        throw new BadRequestException("Mindestens ein gewählter Standort ist keine Einrichtung dieses Mandanten.");
      }
    }

    if (positionId !== null) {
      const { rows: posRows } = await client.query<{ aktiv: boolean }>(
        "SELECT aktiv FROM org_position WHERE id = $1",
        [positionId]
      );
      if (posRows.length === 0) throw new NotFoundException("Position nicht gefunden.");
      if (!posRows[0].aktiv) throw new ConflictException("Diese Position ist deaktiviert.");
    }

    const vorher = await this.ladePositionen(client, zielBenutzerId);

    // Offen = laeuft heute oder beginnt spaeter. Eine schon in der
    // Zukunft geplante Besetzung zaehlt mit -- sonst kaeme der alte Rang
    // an ihrem Startdatum still zurueck.
    // "laeuft" kommt aus SQL statt aus einem JS-Datum: CURRENT_DATE der
    // Datenbank ist dieselbe Uhr, die auch die Rechte-Engine benutzt.
    const { rows: offen } = await client.query<{ id: string; position_id: string; laeuft: boolean; rang: string }>(
      `SELECT pb.id, pb.position_id, pb.gueltig_ab <= CURRENT_DATE AS laeuft,
              p.account_typ_id::text || ':' || p.titel AS rang
       FROM org_position_besetzung pb JOIN org_position p ON p.id = pb.position_id
       WHERE pb.benutzer_id = $1 AND (pb.gueltig_bis IS NULL OR pb.gueltig_bis >= CURRENT_DATE)`,
      [zielBenutzerId]
    );
    // Derselbe Rang in einer anderen Einheit ist kein Wechsel: das
    // Dropdown zeigt jeden Rang nur einmal, die gewaehlte ID ist nur der
    // Vertreter -- sonst wuerde eine Person mit "Mitarbeiter" in sechs
    // Einheiten beim Speichern auf eine einzige zusammenschrumpfen.
    const zielRang = positionId === null ? null : await this.rangVon(client, positionId);
    // Mit Standorten zaehlt nur die EXAKTE Position: ein gleichnamiger Rang
    // in einer Einrichtung wird dann durch die Sammelposition ersetzt.
    const mitStandorten = einheitIds !== undefined;
    const behalten = offen.find(
      (b) => b.laeuft && (b.position_id === positionId || (!mitStandorten && b.rang === zielRang))
    );

    const beenden = offen
      .filter((b) => b !== behalten && (mitStandorten || !(zielRang !== null && b.rang === zielRang && b.laeuft)))
      .map((b) => b.id);
    let besetzungId = behalten?.id ?? null;
    if (positionId !== null && !behalten) {
      const { rows: neu } = await client.query<{ id: string }>(
        `INSERT INTO org_position_besetzung (mandant_id, position_id, benutzer_id, erstellt_von)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [ctx.mandantId, positionId, zielBenutzerId, ctx.benutzerId]
      );
      besetzungId = neu[0].id;
      // Die Standorte der Person ziehen mit um: ihre bisherigen Positionen
      // waren ihr Standortzugang (je Einheit eine Position). Ohne
      // Uebernahme haette sie nach dem Rangwechsel nur noch den Anker der
      // neuen Position und still fuenf Standorte verloren.
      if (beenden.length > 0 && !mitStandorten) {
        await client.query(
          `INSERT INTO org_position_besetzung_einheit (mandant_id, besetzung_id, org_unit_id)
           SELECT $1, $2, u.id
           FROM (
             SELECT p.org_unit_id AS id
               FROM org_position_besetzung b JOIN org_position p ON p.id = b.position_id
              WHERE b.id = ANY($3) AND p.typ = 'linie'
             UNION
             SELECT w.org_unit_id
               FROM org_position_besetzung b JOIN org_position_weitere_einheit w ON w.position_id = b.position_id
              WHERE b.id = ANY($3)
             UNION
             SELECT e.org_unit_id FROM org_position_besetzung_einheit e WHERE e.besetzung_id = ANY($3)
           ) u
           WHERE u.id <> (SELECT org_unit_id FROM org_position WHERE id = $4)
             AND (SELECT typ FROM org_position WHERE id = $4) = 'linie'`,
          [ctx.mandantId, neu[0].id, beenden, positionId]
        );
      }
    }
    if (beenden.length > 0) {
      await client.query(
        `UPDATE org_position_besetzung SET gueltig_bis = GREATEST(gueltig_ab, CURRENT_DATE) - 1
         WHERE id = ANY($1)`,
        [beenden]
      );
    }
    if (mitStandorten && besetzungId !== null) {
      // Ersetzen statt ergaenzen: der Dialog zeigt den vollen Stand, was
      // dort abgewaehlt wurde, soll auch wirklich weg sein.
      await client.query("DELETE FROM org_position_besetzung_einheit WHERE besetzung_id = $1", [besetzungId]);
      if (einheitIds!.length > 0) {
        await client.query(
          `INSERT INTO org_position_besetzung_einheit (mandant_id, besetzung_id, org_unit_id)
           SELECT $1, $2, unnest($3::uuid[])`,
          [ctx.mandantId, besetzungId, einheitIds]
        );
      }
    }

    const nachher = await this.ladePositionen(client, zielBenutzerId);
    if ((positionId !== null && !behalten) || beenden.length > 0 || mitStandorten) {
      await this.audit.protokollieren(client, {
        modul: "mitarbeitende",
        aktion: "rang-aendern",
        objektTyp: "benutzer",
        objektId: zielBenutzerId,
        vorher: { positionen: vorher },
        nachher: { positionen: nachher, ...(mitStandorten ? { standortIds: einheitIds } : {}) },
      });
    }
    return { id: zielBenutzerId, positionen: nachher };
  }

  /**
   * Die Position fuer einen Rang (Account-Typ). Bevorzugt den Sammelrang
   * (Migration 0067: eine Position fuer alle, Standorte an der Besetzung),
   * dann eine vorhandene aktive Linienposition; mitStandorten verlangt
   * zwingend einen Sammelrang. Fehlt er, wird er an der Traeger-Wurzel
   * angelegt, ohne feste Sollzahl. Die Wurzel ist als Heimat-Einheit nur
   * Platzhalter und zaehlt bei einem Sammelrang nicht als Rechte-Anker
   * (fail closed: ohne Standort kein einheitsbezogener Zugriff).
   */
  private async positionFuerAccountTyp(
    client: PoolClient,
    accountTypId: string,
    mandantId: string,
    benutzerId: string,
    mitStandorten: boolean
  ): Promise<{ id: string; istVollzugriff: boolean }> {
    const { rows: typRows } = await client.query<{ name: string; ist_vollzugriff: boolean }>(
      "SELECT name, ist_vollzugriff FROM account_typ WHERE id = $1",
      [accountTypId]
    );
    if (typRows.length === 0) throw new NotFoundException("Account-Typ nicht gefunden.");
    const istVollzugriff = typRows[0].ist_vollzugriff;

    const { rows: vorhanden } = await client.query<{ id: string }>(
      `SELECT id FROM org_position
       WHERE account_typ_id = $1 AND aktiv AND typ = 'linie' AND NOT ist_geplant
         AND ($3::boolean = false OR ist_sammelrang)
       ORDER BY ist_sammelrang DESC, (titel = $2) DESC, erstellt_am
       LIMIT 1`,
      [accountTypId, typRows[0].name, mitStandorten && !istVollzugriff]
    );
    if (vorhanden.length > 0) return { id: vorhanden[0].id, istVollzugriff };

    const { rows: neu } = await client.query<{ id: string }>(
      `INSERT INTO org_position (mandant_id, org_unit_id, titel, account_typ_id, soll_besetzung, ist_sammelrang, erstellt_von)
       SELECT $1, ou.id, $2, $3, NULL, true, $4 FROM org_unit ou WHERE ou.typ = 'traeger'
       RETURNING id`,
      [mandantId, typRows[0].name, accountTypId, benutzerId]
    );
    if (neu.length === 0) throw new ConflictException("Keine Trägerwurzel im Organigramm gefunden.");
    await this.audit.protokollieren(client, {
      modul: "organigramm",
      aktion: "position.anlegen",
      objektTyp: "org_position",
      objektId: neu[0].id,
      vorher: null,
      nachher: { titel: typRows[0].name, accountTypId },
    });
    return { id: neu[0].id, istVollzugriff };
  }

  private async rangVon(client: PoolClient, positionId: string): Promise<string | null> {
    const { rows } = await client.query<{ rang: string }>(
      "SELECT account_typ_id::text || ':' || titel AS rang FROM org_position WHERE id = $1",
      [positionId]
    );
    return rows[0]?.rang ?? null;
  }

  private async ladePositionen(client: PoolClient, benutzerId: string): Promise<BenutzerListEintrag["positionen"]> {
    const { rows } = await client.query<{ position_id: string; titel: string; account_typ_name: string; einheit_name: string }>(
      `SELECT p.id AS position_id, p.titel, a.name AS account_typ_name
       FROM org_position_besetzung pb
       JOIN org_position p ON p.id = pb.position_id AND p.aktiv
       JOIN account_typ a ON a.id = p.account_typ_id
       WHERE pb.benutzer_id = $1
         AND pb.gueltig_ab <= CURRENT_DATE
         AND (pb.gueltig_bis IS NULL OR pb.gueltig_bis >= CURRENT_DATE)
       ORDER BY p.titel`,
      [benutzerId]
    );
    return eindeutigePositionen(
      rows.map((r) => ({ positionId: r.position_id, titel: r.titel, accountTypName: r.account_typ_name }))
    );
  }

}
