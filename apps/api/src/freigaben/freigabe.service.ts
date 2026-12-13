import { ForbiddenException, Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import type { FreigabeDto } from "@zimmerakte/shared";
import { DatabaseService } from "../database/database.service";
import { requireTenantContext } from "../common/tenant-context";
import {
  ermittleErlaubteStandortIds,
  klientStandortBedingung,
  klientZugriffSql,
  standortIdBedingung,
} from "../common/standort-restriction";
import { KlientNamen } from "../common/klient-namen";
import { RechteService } from "../rechte/rechte.service";
import { ProtokollService } from "../protokolle/protokoll.service";

/** Je Quelle hoechstens so viele Eintraege; die Zahl zaehlt trotzdem alle. */
const JE_QUELLE = 100;

function euro(cent: number): string {
  return (cent / 100).toLocaleString("de-DE", { style: "currency", currency: "EUR" });
}

function leer(
  teil: Omit<Partial<FreigabeDto>, "beantragtAm"> & Pick<FreigabeDto, "art" | "id" | "titel"> & { beantragtAm?: Date | string | null },
): FreigabeDto {
  // pg liefert timestamptz als Date; die Antwort und die Sortierung brauchen Text.
  const beantragtAm = teil.beantragtAm instanceof Date ? teil.beantragtAm.toISOString() : (teil.beantragtAm ?? null);
  return {
    meta: null,
    beantragtVonName: null,
    klientId: null,
    standortId: null,
    protokollId: null,
    baustein: null,
    platz: null,
    ...teil,
    beantragtAm,
  };
}

/**
 * Freigaben an einem Ort (Konzept "Automatische Aufgaben nach Regeln",
 * 05.12.2026). Eine Freigabe ist keine Aufgabe, die jemand abhakt: sie ist
 * erledigt, sobald entschieden ist. Deshalb wird hier nichts gespeichert,
 * sondern bei jeder Anfrage direkt aus den Antraegen gelesen (CLAUDE.md
 * Regel 4) -- hat eine Leitung entschieden, verschwindet der Eintrag bei
 * allen anderen sofort.
 *
 * Je Quelle gilt GENAU die Regel, die auch beim Entscheiden geprueft wird:
 * dasselbe Recht, dieselbe Standort-Sicht und dasselbe Vier-Augen-Prinzip
 * (wer beantragt oder gebucht hat, entscheidet nicht selbst). Die
 * Entscheidung selbst faellt weiter im jeweiligen Dialog; diese Liste
 * fuehrt nur dorthin. Unterschriften kommen aus ProtokollService, weil
 * "wer muss hier unterschreiben" am Organigramm und am Formular haengt und
 * eine zweite Fassung davon auseinanderliefe.
 */
@Injectable()
export class FreigabeService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService,
    private readonly protokolle: ProtokollService,
  ) {}

  async fuerMich(): Promise<FreigabeDto[]> {
    const { benutzerId } = requireTenantContext();
    // Rechte vor withTenant: hatRecht() oeffnet eine eigene Verbindung.
    const [storno, spartopf, kapazitaet, rueckmeldung, rechnung, rang] = await Promise.all([
      this.rechte.hatRecht("kassenbuch", "storno-entscheiden"),
      this.rechte.hatRecht("kassenbuch", "spartopf-freigeben"),
      this.rechte.hatRecht("zimmer", "kapazitaet-entscheiden"),
      this.rechte.hatRecht("rueckmeldungen", "verwalten"),
      this.rechte.hatRecht("rechnungen", "status-wechseln"),
      this.rechte.hatRecht("organigramm", "manage-permissions"),
    ]);
    const ausDb = await this.db.withTenant(async (client) => {
      const erlaubte = await ermittleErlaubteStandortIds(client, benutzerId);
      const namen = new KlientNamen(client, { art: "benutzer", id: benutzerId });
      const liste: FreigabeDto[] = [];
      if (storno) liste.push(...(await this.storno(client, benutzerId, erlaubte, namen)));
      if (spartopf) liste.push(...(await this.spartopf(client, benutzerId, erlaubte, namen)));
      if (kapazitaet) liste.push(...(await this.kapazitaet(client, benutzerId, erlaubte)));
      liste.push(...(await this.vertretung(client, benutzerId)));
      if (rueckmeldung) liste.push(...(await this.rueckmeldung(client)));
      if (rechnung) liste.push(...(await this.rechnung(client, benutzerId, erlaubte, namen)));
      if (rang) liste.push(...(await this.rangFehlt(client)));
      return liste;
    });
    const unterschriften = await this.unterschriften();
    // Aeltester Antrag zuerst: was am laengsten wartet, steht oben.
    return [...ausDb, ...unterschriften].sort((a, b) => (a.beantragtAm ?? "9999").localeCompare(b.beantragtAm ?? "9999"));
  }

  async anzahl(): Promise<number> {
    return (await this.fuerMich()).length;
  }

  /** Vier-Augen wie Trigger 0045: wer gebucht hat, entscheidet nicht. */
  private async storno(client: PoolClient, ich: string, erlaubte: string[] | null, namen: KlientNamen): Promise<FreigabeDto[]> {
    const params: unknown[] = [ich];
    const klientBed = klientStandortBedingung(erlaubte, "k", params);
    const standortBed = standortIdBedingung(erlaubte, "b.standort_id", params);
    const { rows } = await client.query(
      `SELECT sa.id, sa.beantragt_am, bv.name AS beantragt_von_name, b.belegnummer, b.betrag_cent,
              b.klient_id, k.vorname, k.nachname, b.standort_id, s.name AS standort_name
       FROM kassenbuchung_stornoantrag sa
       JOIN kassenbuchung b ON b.id = sa.kassenbuchung_id
       LEFT JOIN klient k ON k.id = b.klient_id
       LEFT JOIN standort s ON s.id = b.standort_id
       LEFT JOIN benutzer bv ON bv.id = sa.beantragt_von
       WHERE sa.status = 'beantragt'
         AND (b.gebucht_von IS NULL OR b.gebucht_von <> $1)
         AND ((b.klient_id IS NOT NULL AND ${klientBed}) OR (b.standort_id IS NOT NULL AND ${standortBed}))
       ORDER BY sa.beantragt_am
       LIMIT ${JE_QUELLE}`,
      params,
    );
    const out: FreigabeDto[] = [];
    for (const r of rows) {
      const wer = r.klient_id ? await namen.name(r.klient_id, r.vorname, r.nachname) : r.standort_name;
      out.push(
        leer({
          art: "storno",
          id: r.id,
          titel: `Storno-Antrag: Beleg ${r.belegnummer}`,
          meta: [wer, euro(Number(r.betrag_cent))].filter(Boolean).join(" · "),
          beantragtAm: r.beantragt_am,
          beantragtVonName: r.beantragt_von_name,
          klientId: r.klient_id,
          standortId: r.standort_id,
        }),
      );
    }
    return out;
  }

  /** Vier-Augen wie CHECK in 0094: wer beantragt hat, gibt nicht frei. */
  private async spartopf(client: PoolClient, ich: string, erlaubte: string[] | null, namen: KlientNamen): Promise<FreigabeDto[]> {
    const params: unknown[] = [ich];
    const zugriff = erlaubte ? klientZugriffSql("sp.klient_id", `$${params.push(erlaubte)}`, "$1") : "true";
    const { rows } = await client.query(
      `SELECT sp.id, sp.beantragt_am, bv.name AS beantragt_von_name, sp.betrag_cent, sp.anschaffung,
              sp.klient_id, k.vorname, k.nachname
       FROM spartopf_antrag sp
       JOIN klient k ON k.id = sp.klient_id
       LEFT JOIN benutzer bv ON bv.id = sp.beantragt_von
       WHERE sp.status = 'beantragt' AND sp.beantragt_von <> $1 AND ${zugriff}
       ORDER BY sp.beantragt_am
       LIMIT ${JE_QUELLE}`,
      params,
    );
    const out: FreigabeDto[] = [];
    for (const r of rows) {
      out.push(
        leer({
          art: "spartopf",
          id: r.id,
          titel: `Spartopf: ${r.anschaffung}`,
          meta: `${await namen.name(r.klient_id, r.vorname, r.nachname)} · ${euro(Number(r.betrag_cent))}`,
          beantragtAm: r.beantragt_am,
          beantragtVonName: r.beantragt_von_name,
          klientId: r.klient_id,
        }),
      );
    }
    return out;
  }

  /** Wie kapazitaetEntscheiden(): keine Selbstbewilligung. */
  private async kapazitaet(client: PoolClient, ich: string, erlaubte: string[] | null): Promise<FreigabeDto[]> {
    const params: unknown[] = [ich];
    const standortBed = standortIdBedingung(erlaubte, "z.standort_id", params);
    const { rows } = await client.query(
      `SELECT ka.id, ka.beantragt_am, bv.name AS beantragt_von_name, ka.alte_kapazitaet, ka.neue_kapazitaet,
              z.nummer, z.standort_id, s.name AS standort_name
       FROM zimmer_kapazitaetsantrag ka
       JOIN zimmer z ON z.id = ka.zimmer_id
       JOIN standort s ON s.id = z.standort_id
       LEFT JOIN benutzer bv ON bv.id = ka.beantragt_von
       WHERE ka.status = 'beantragt' AND ka.beantragt_von <> $1 AND ${standortBed}
       ORDER BY ka.beantragt_am
       LIMIT ${JE_QUELLE}`,
      params,
    );
    return rows.map((r) =>
      leer({
        art: "kapazitaet",
        id: r.id,
        titel: `Kapazität Zimmer ${r.nummer}: ${r.alte_kapazitaet} → ${r.neue_kapazitaet} Plätze`,
        meta: r.standort_name,
        beantragtAm: r.beantragt_am,
        beantragtVonName: r.beantragt_von_name,
        standortId: r.standort_id,
      }),
    );
  }

  /**
   * Wie DelegationService.genehmigen(): genau die im Antrag benannte
   * Vertretung, sonst niemand -- auch keine Leitung.
   */
  private async vertretung(client: PoolClient, ich: string): Promise<FreigabeDto[]> {
    const { rows } = await client.query(
      `SELECT d.id, d.erstellt_am, d.von, d.bis, vb.name AS vertretene_name
       FROM delegation d
       JOIN benutzer vb ON vb.id = d.vertretener_benutzer_id
       WHERE d.status = 'beantragt' AND d.vertreter_benutzer_id = $1
       ORDER BY d.erstellt_am
       LIMIT ${JE_QUELLE}`,
      [ich],
    );
    return rows.map((r) =>
      leer({
        art: "vertretung",
        id: r.id,
        titel: `Vertretung für ${r.vertretene_name} übernehmen`,
        meta: `${datum(r.von)} bis ${datum(r.bis)}`,
        beantragtAm: r.erstellt_am,
        beantragtVonName: r.vertretene_name,
      }),
    );
  }

  /**
   * Konto ohne Rang (Konzept mitarbeiter-anlage, Stufe 3): eine Leitung ohne
   * Rang-Recht legt an, die Geschaeftsfuehrung vergibt den Rang. Abgeleitet
   * statt gespeichert: sobald die Person einen laufenden Rang hat, ist der
   * Eintrag weg. Nur Konten, die seit 0105 ueber „Neuer Mitarbeiter“
   * angelegt wurden (Protokolleintrag „anlegen“) -- aeltere rang-lose Konten
   * (Testkonten, Altbestand) sollen die Liste nicht auf einen Schlag fuellen.
   */
  private async rangFehlt(client: PoolClient): Promise<FreigabeDto[]> {
    const { rows } = await client.query(
      `SELECT b.id, b.name, a.erstellt_am, v.name AS von_name, a.nachher->>'vorlage' AS vorlage
       FROM benutzer b
       JOIN audit_log a ON a.objekt_typ = 'benutzer' AND a.objekt_id = b.id AND a.aktion = 'anlegen' AND a.modul = 'mitarbeitende'
       LEFT JOIN benutzer v ON v.id = a.benutzer_id
       WHERE b.aktiv
         AND NOT EXISTS (
           SELECT 1 FROM org_position_besetzung pb
           WHERE pb.benutzer_id = b.id AND (pb.gueltig_bis IS NULL OR pb.gueltig_bis >= CURRENT_DATE))
       ORDER BY a.erstellt_am
       LIMIT ${JE_QUELLE}`,
    );
    return rows.map((r) =>
      leer({
        art: "rang",
        id: r.id,
        titel: `Rang für ${r.name} vergeben`,
        meta: r.vorlage ? `Vorlage „${r.vorlage}“` : "Neues Konto ohne Rang",
        beantragtAm: r.erstellt_am,
        beantragtVonName: r.von_name,
      }),
    );
  }

  /**
   * Neue Rückmeldungen warten auf "freigeben" an den Hersteller oder eine
   * Antwort. Eigene zaehlen mit, wie bisher an "Rückmeldungen" im Menü:
   * hier gibt es kein Vier-Augen-Prinzip.
   */
  private async rueckmeldung(client: PoolClient): Promise<FreigabeDto[]> {
    const { rows } = await client.query(
      `SELECT r.id, r.erstellt_am, r.titel, r.art, b.name AS von_name
       FROM rueckmeldung r
       LEFT JOIN benutzer b ON b.id = r.erstellt_von
       WHERE r.status = 'neu'
       ORDER BY r.erstellt_am
       LIMIT ${JE_QUELLE}`,
    );
    return rows.map((r) =>
      leer({
        art: "rueckmeldung",
        id: r.id,
        titel: `Rückmeldung sichten: ${r.titel}`,
        meta: r.art === "fehler" ? "Fehler" : r.art === "idee" ? "Idee" : null,
        beantragtAm: r.erstellt_am,
        beantragtVonName: r.von_name,
      }),
    );
  }

  /** Wer eine Rechnung angelegt hat, legt ihren Status nicht selbst fest (rechnung.service.ts). */
  private async rechnung(client: PoolClient, ich: string, erlaubte: string[] | null, namen: KlientNamen): Promise<FreigabeDto[]> {
    const params: unknown[] = [ich];
    const zugriff = erlaubte ? klientZugriffSql("re.klient_id", `$${params.push(erlaubte)}`, "$1") : "true";
    const { rows } = await client.query(
      `SELECT re.id, re.erstellt_am, re.beschreibung, re.betrag_cent, re.klient_id, k.vorname, k.nachname,
              eb.name AS erstellt_von_name
       FROM rechnung re
       JOIN klient k ON k.id = re.klient_id
       LEFT JOIN benutzer eb ON eb.id = re.erstellt_von
       JOIN LATERAL (
         SELECT status FROM rechnung_statuswechsel WHERE rechnung_id = re.id ORDER BY lfd_nr DESC LIMIT 1
       ) sw ON true
       WHERE sw.status = 'beantragt' AND (re.erstellt_von IS NULL OR re.erstellt_von <> $1)
         AND k.archiviert_am IS NULL AND ${zugriff}
       ORDER BY re.erstellt_am
       LIMIT ${JE_QUELLE}`,
      params,
    );
    const out: FreigabeDto[] = [];
    for (const r of rows) {
      out.push(
        leer({
          art: "rechnung",
          id: r.id,
          titel: `Rechnung genehmigen: ${r.beschreibung}`,
          meta: `${await namen.name(r.klient_id, r.vorname, r.nachname)} · ${euro(Number(r.betrag_cent))}`,
          beantragtAm: r.erstellt_am,
          beantragtVonName: r.erstellt_von_name,
          klientId: r.klient_id,
        }),
      );
    }
    return out;
  }

  private async unterschriften(): Promise<FreigabeDto[]> {
    let offen;
    try {
      offen = await this.protokolle.zuUnterschreiben();
    } catch (err) {
      // Ohne das Recht, Protokolle zu sehen, gibt es nichts zu unterschreiben.
      if (err instanceof ForbiddenException) return [];
      throw err;
    }
    return offen.flatMap((u) =>
      u.plaetze.map((pl) =>
        leer({
          art: "unterschrift",
          id: `${u.protokollId}:${pl.baustein}:${pl.platz}`,
          titel: `${u.formularName} unterschreiben`,
          meta: [u.klientName ?? u.standortName, `als ${pl.beschriftung}`].filter(Boolean).join(" · "),
          beantragtAm: u.bezugsdatum,
          protokollId: u.protokollId,
          baustein: pl.baustein,
          platz: pl.platz,
        }),
      ),
    );
  }
}

function datum(iso: string): string {
  const [j, m, t] = iso.slice(0, 10).split("-");
  return `${t}.${m}.${j}`;
}
