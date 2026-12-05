import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import {
  ARBEITSZEIT_LOHNART_LABEL,
  ARBEITSZEIT_REGELWERK_STANDARD,
  ARBEITSZEIT_ZUSCHLAG_LABEL,
  type AbwesenheitArt,
  type ArbeitszeitAbschlussStatus,
  type ArbeitszeitAbschnittDto,
  type ArbeitszeitDienstDto,
  type ArbeitszeitEinstellungDto,
  type ArbeitszeitHinweisDto,
  type ArbeitszeitLohnPersonDto,
  type ArbeitszeitLohnVorschauDto,
  type ArbeitszeitLohnZeileDto,
  type ArbeitszeitMinutenDto,
  type ArbeitszeitMonatDto,
  type ArbeitszeitQuelle,
  type ArbeitszeitRechteDto,
  type ArbeitszeitRegelwerkDto,
  type ArbeitszeitRegelwerkWerte,
  type ArbeitszeitStatusDto,
  type ArbeitszeitSummenDto,
  type ArbeitszeitTagDto,
  type ArbeitszeitTeamDto,
  type ArbeitszeitVerlaufDto,
  type ArbeitszeitZeitart,
  type ArbeitszeitZuschlagArt,
  type DienstartDto,
  type MitarbeiterVertragDto,
} from "@zimmerakte/shared";
import { createHash, randomUUID } from "node:crypto";
import { DatabaseService } from "../database/database.service";
import { isPgError } from "../common/pg-error";
import { requireTenantContext } from "../common/tenant-context";
import { RechteService } from "../rechte/rechte.service";
import { berechneDienst, ruhezeitHinweis, teileNachBereitschaft, wochenMontag, type DienstErgebnis, type LokalerHinweis, type RohAbschnitt } from "./berechnung";
import { berlinDatum, berlinZuUtc, feiertagName, monatsTage, tagePlus, wochentagVon } from "./zeit";
import { lodasDatei, csvDatei } from "./lohnexport";

const UNIQUE_VIOLATION = "23505";
const MIN = 60_000;
const STUNDE = 3_600_000;

/** Grundabschnitte duerfen sich innerhalb eines Dienstes nicht ueberlappen; Pause und Einsaetze liegen in ihnen. */
const GRUNDARTEN = new Set<ArbeitszeitZeitart>(["arbeit", "bereitschaft", "rufbereitschaft"]);

export interface AbschnittEingabe {
  zeitart: ArbeitszeitZeitart;
  beginn: string;
  ende: string;
}

export interface DienstEingabe {
  benutzerId?: string;
  dienstartId?: string | null;
  standortId?: string | null;
  abschnitte: AbschnittEingabe[];
  grund: string;
}

export interface StempelEingabe {
  aktion: "beginn" | "wechsel" | "ende";
  zeitart?: ArbeitszeitZeitart;
  dienstartId?: string | null;
  standortId?: string | null;
  /** Nur offline: Uhrzeit des Geraets. */
  geraetezeit?: string;
  /** Beim Dienstende: Pause, die in der Bereitschaft genommen wurde. */
  pause?: { beginn: string; ende: string } | null;
  /** Beim Dienstende: "keine Pause moeglich" -- wird Begruendung zum Pausenhinweis. */
  keinePauseMoeglich?: boolean;
}

interface EintragZeile {
  id: string;
  laufnummer: string;
  benutzer_id: string;
  dienst_id: string;
  zeitart: ArbeitszeitZeitart;
  beginn: Date;
  ende: Date | null;
  dienstart_id: string | null;
  standort_id: string | null;
  quelle: ArbeitszeitQuelle;
  grund: string | null;
  geraetezeit: Date | null;
  ersetzt_id: string | null;
  entfernt: boolean;
  erfasst_von: string;
  erfasst_von_name: string;
  erfasst_am: Date;
  hash: string;
}

interface DienstRoh {
  dienstId: string;
  benutzerId: string;
  alle: EintragZeile[];
  gueltig: EintragZeile[];
  ergebnis: DienstErgebnis;
  regel: ArbeitszeitRegelwerkWerte;
  hinweise: LokalerHinweis[];
}

interface Fassung {
  id: string | null;
  giltAb: string | null;
  werte: ArbeitszeitRegelwerkWerte;
}

interface Vertrag {
  id: string;
  giltAb: string;
  wochenminuten: number | null;
  personalnummer: string | null;
  minijob: boolean;
  jugendlich: boolean;
  kontoUebertrag: number;
  erstelltVonName: string;
  erstelltAm: Date;
}

/** Fehlende Schluessel einer alten Fassung aus dem Standard auffuellen -- neue Regeln brechen so keine alte Fassung. */
function vervollstaendige(werte: Partial<ArbeitszeitRegelwerkWerte>): ArbeitszeitRegelwerkWerte {
  return {
    ...ARBEITSZEIT_REGELWERK_STANDARD,
    ...werte,
    lohnarten: { ...ARBEITSZEIT_REGELWERK_STANDARD.lohnarten, ...(werte.lohnarten ?? {}) },
    zuschlaege: werte.zuschlaege ?? [],
  };
}

function monatsAnfang(monat: string): string {
  return `${monat}-01`;
}

function heuteBerlin(): string {
  return berlinDatum(Date.now());
}

function iso(d: Date | null): string | null {
  return d ? d.toISOString() : null;
}

@Injectable()
export class ArbeitszeitService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService
  ) {}

  async meineRechte(): Promise<ArbeitszeitRechteDto> {
    const r = (a: string) => this.rechte.hatRecht("arbeitszeit", a);
    const [erfassen, teamSehen, korrigieren, abzeichnen, regelwerk, vertrag, lohnexport] = await Promise.all([
      r("erfassen"), r("team-sehen"), r("korrigieren"), r("abzeichnen"), r("regelwerk"), r("vertrag"), r("lohnexport"),
    ]);
    return { erfassen, teamSehen, korrigieren, abzeichnen, regelwerk, vertrag, lohnexport };
  }

  private async verlange(aktion: string, was: string): Promise<void> {
    if (!(await this.rechte.hatRecht("arbeitszeit", aktion))) throw new ForbiddenException(`Für ${was} fehlt die Berechtigung.`);
  }

  // =========================================================================
  // Sichtbarkeit
  // =========================================================================

  /**
   * Wessen Arbeitszeit darf die angemeldete Person sehen? Die eigene immer.
   * Fremde nur mit arbeitszeit.team-sehen, und dann nur Personen, deren
   * Einrichtungen sich mit den eigenen ueberschneiden (sichtbare_standorte(),
   * dieselbe Regel wie ueberall, 0084) oder die in einer der eigenen
   * Einrichtungen Dienst hatten. Wer selbst alle Einrichtungen sieht, sieht alle.
   */
  private async sichtbarePersonen(client: PoolClient, betrachter: string): Promise<{ id: string; name: string }[]> {
    const teamSehen = await this.rechte.hatRecht("arbeitszeit", "team-sehen");
    if (!teamSehen) {
      const { rows } = await client.query("SELECT id, name FROM benutzer WHERE id = $1", [betrachter]);
      return rows;
    }
    const { rows } = await client.query<{ id: string; name: string }>(
      `WITH meine AS (SELECT sichtbare_standorte($1) AS ids)
       SELECT b.id, b.name FROM benutzer b, meine
       WHERE b.id = $1
          OR (b.aktiv AND (
               meine.ids IS NULL
               OR sichtbare_standorte(b.id) && meine.ids
               OR EXISTS (SELECT 1 FROM arbeitszeit_eintrag e WHERE e.benutzer_id = b.id AND e.standort_id = ANY(meine.ids))))
       ORDER BY b.name`,
      [betrachter]
    );
    return rows;
  }

  private async darfSehen(client: PoolClient, benutzerId: string): Promise<{ id: string; name: string }> {
    const ctx = requireTenantContext();
    const personen = await this.sichtbarePersonen(client, ctx.benutzerId);
    const p = personen.find((x) => x.id === benutzerId);
    // Auch "darf nicht sehen" ist ein 404: ob es die Person gibt, bleibt verborgen.
    if (!p) throw new NotFoundException("Person nicht gefunden.");
    return p;
  }

  // =========================================================================
  // Regelwerk, Vertrag, Dienstarten
  // =========================================================================

  private async ladeFassungen(client: PoolClient): Promise<Fassung[]> {
    const { rows } = await client.query(
      "SELECT id, gilt_ab, werte FROM arbeitszeit_regelwerk ORDER BY gilt_ab DESC, erstellt_am DESC"
    );
    return rows.map((r) => ({ id: r.id, giltAb: r.gilt_ab, werte: vervollstaendige(r.werte) }));
  }

  private fassungAm(fassungen: Fassung[], datum: string): Fassung {
    return fassungen.find((f) => f.giltAb! <= datum) ?? { id: null, giltAb: null, werte: ARBEITSZEIT_REGELWERK_STANDARD };
  }

  private async ladeVertraege(client: PoolClient, benutzerId: string): Promise<Vertrag[]> {
    const { rows } = await client.query(
      `SELECT v.*, b.name AS erstellt_von_name FROM mitarbeiter_vertrag v JOIN benutzer b ON b.id = v.erstellt_von
       WHERE v.benutzer_id = $1 ORDER BY v.gilt_ab DESC, v.erstellt_am DESC`,
      [benutzerId]
    );
    // Je gilt_ab zaehlt nur die zuletzt angelegte Fassung (Korrektur ohne UPDATE).
    const gesehen = new Set<string>();
    const ergebnis: Vertrag[] = [];
    for (const r of rows) {
      if (gesehen.has(r.gilt_ab)) continue;
      gesehen.add(r.gilt_ab);
      ergebnis.push({
        id: r.id,
        giltAb: r.gilt_ab,
        wochenminuten: r.wochenminuten,
        personalnummer: r.personalnummer,
        minijob: r.minijob,
        jugendlich: r.jugendlich,
        kontoUebertrag: r.konto_uebertrag_minuten,
        erstelltVonName: r.erstellt_von_name,
        erstelltAm: r.erstellt_am,
      });
    }
    return ergebnis;
  }

  private vertragAm(vertraege: Vertrag[], datum: string): Vertrag | null {
    return vertraege.find((v) => v.giltAb <= datum) ?? null;
  }

  private vertragDto(v: Vertrag, benutzerId: string): MitarbeiterVertragDto {
    return {
      id: v.id,
      benutzerId,
      giltAb: v.giltAb,
      wochenminuten: v.wochenminuten,
      personalnummer: v.personalnummer,
      minijob: v.minijob,
      jugendlich: v.jugendlich,
      kontoUebertragMinuten: v.kontoUebertrag,
      erstelltVonName: v.erstelltVonName,
      erstelltAm: v.erstelltAm.toISOString(),
    };
  }

  private async ladeDienstarten(client: PoolClient, nurAktive: boolean): Promise<DienstartDto[]> {
    const { rows } = await client.query(
      `SELECT id, name, to_char(bereitschaft_von, 'HH24:MI') AS von, to_char(bereitschaft_bis, 'HH24:MI') AS bis,
              rufbereitschaft_ist_arbeitszeit, reihenfolge, aktiv
       FROM dienstart ${nurAktive ? "WHERE aktiv" : ""} ORDER BY reihenfolge, name`
    );
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      bereitschaftVon: r.von,
      bereitschaftBis: r.bis,
      rufbereitschaftIstArbeitszeit: r.rufbereitschaft_ist_arbeitszeit,
      reihenfolge: r.reihenfolge,
      aktiv: r.aktiv,
    }));
  }

  async regelwerk(): Promise<{ aktuell: ArbeitszeitRegelwerkDto; fassungen: ArbeitszeitRegelwerkDto[] }> {
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query(
        `SELECT r.id, r.gilt_ab, r.werte, r.notiz, r.erstellt_am, b.name AS von_name
         FROM arbeitszeit_regelwerk r JOIN benutzer b ON b.id = r.erstellt_von
         ORDER BY r.gilt_ab DESC, r.erstellt_am DESC`
      );
      const fassungen: ArbeitszeitRegelwerkDto[] = rows.map((r) => ({
        id: r.id,
        giltAb: r.gilt_ab,
        werte: vervollstaendige(r.werte),
        notiz: r.notiz,
        erstelltVonName: r.von_name,
        erstelltAm: r.erstellt_am.toISOString(),
      }));
      const heute = heuteBerlin();
      const aktuell = fassungen.find((f) => f.giltAb! <= heute) ?? {
        id: null, giltAb: null, werte: ARBEITSZEIT_REGELWERK_STANDARD, notiz: null, erstelltVonName: null, erstelltAm: null,
      };
      return { aktuell, fassungen };
    });
  }

  /**
   * Neue Fassung. "gilt ab" darf nicht vor dem laufenden Monat liegen, sobald
   * es eine Fassung gibt: sonst rechnet ein abgeschlossener Monat nachtraeglich
   * anders, als er abgezeichnet wurde. Die allererste Fassung darf zurueck-
   * reichen, damit ein Traeger zum Start seine Regeln fuer die Zeit vor hecaso
   * eintragen kann.
   */
  async regelwerkAnlegen(giltAb: string, werte: ArbeitszeitRegelwerkWerte, notiz: string | null): Promise<ArbeitszeitRegelwerkDto> {
    const ctx = requireTenantContext();
    await this.verlange("regelwerk", "das Regelwerk");
    if (werte.ueber10StundenMitBereitschaft && !werte.tarifGrundlage) {
      throw new BadRequestException("Mehr als 10 Stunden mit Bereitschaft gehen nur mit Tarif- oder Betriebsvereinbarung (§ 7 ArbZG). Bitte die Fundstelle angeben.");
    }
    return this.db.withTenant(async (client) => {
      const { rows: vorhanden } = await client.query("SELECT 1 FROM arbeitszeit_regelwerk LIMIT 1");
      const monatsbeginn = `${heuteBerlin().slice(0, 7)}-01`;
      if (vorhanden.length > 0 && giltAb < monatsbeginn) {
        throw new BadRequestException(`Eine neue Fassung kann frühestens ab ${monatsbeginn.split("-").reverse().join(".")} gelten. Vergangene Monate rechnen mit der damals gültigen Fassung.`);
      }
      const { rows } = await client.query(
        `INSERT INTO arbeitszeit_regelwerk (mandant_id, gilt_ab, werte, notiz, erstellt_von)
         VALUES ($1, $2, $3, $4, $5) RETURNING id, erstellt_am`,
        [ctx.mandantId, giltAb, JSON.stringify(werte), notiz, ctx.benutzerId]
      );
      const { rows: n } = await client.query("SELECT name FROM benutzer WHERE id = $1", [ctx.benutzerId]);
      return { id: rows[0].id, giltAb, werte, notiz, erstelltVonName: n[0].name, erstelltAm: rows[0].erstellt_am.toISOString() };
    });
  }

  async dienstarten(): Promise<DienstartDto[]> {
    const alle = await this.rechte.hatRecht("arbeitszeit", "regelwerk");
    return this.db.withTenant((client) => this.ladeDienstarten(client, !alle));
  }

  async dienstartSpeichern(id: string | null, e: Omit<DienstartDto, "id">): Promise<DienstartDto> {
    const ctx = requireTenantContext();
    await this.verlange("regelwerk", "Dienstarten");
    return this.db.withTenant(async (client) => {
      try {
        if (id) {
          const { rowCount } = await client.query(
            `UPDATE dienstart SET name = $2, bereitschaft_von = $3, bereitschaft_bis = $4, rufbereitschaft_ist_arbeitszeit = $5,
                    reihenfolge = $6, aktiv = $7 WHERE id = $1`,
            [id, e.name.trim(), e.bereitschaftVon, e.bereitschaftBis, e.rufbereitschaftIstArbeitszeit, e.reihenfolge, e.aktiv]
          );
          if (!rowCount) throw new NotFoundException("Dienstart nicht gefunden.");
        } else {
          const { rows } = await client.query(
            `INSERT INTO dienstart (mandant_id, name, bereitschaft_von, bereitschaft_bis, rufbereitschaft_ist_arbeitszeit, reihenfolge, aktiv)
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
            [ctx.mandantId, e.name.trim(), e.bereitschaftVon, e.bereitschaftBis, e.rufbereitschaftIstArbeitszeit, e.reihenfolge, e.aktiv]
          );
          id = rows[0].id;
        }
      } catch (err) {
        if (isPgError(err) && err.code === UNIQUE_VIOLATION) throw new ConflictException("Eine Dienstart mit diesem Namen gibt es schon.");
        throw err;
      }
      return (await this.ladeDienstarten(client, false)).find((d) => d.id === id)!;
    });
  }

  async vertraege(benutzerId: string): Promise<MitarbeiterVertragDto[]> {
    const ctx = requireTenantContext();
    if (benutzerId !== ctx.benutzerId) await this.verlange("vertrag", "Vertragsdaten anderer");
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query("SELECT 1 FROM benutzer WHERE id = $1", [benutzerId]);
      if (!rows.length) throw new NotFoundException("Person nicht gefunden.");
      return (await this.ladeVertraege(client, benutzerId)).map((v) => this.vertragDto(v, benutzerId));
    });
  }

  async vertragAnlegen(
    benutzerId: string,
    e: { giltAb: string; wochenminuten: number | null; personalnummer: string | null; minijob: boolean; jugendlich: boolean; kontoUebertragMinuten: number }
  ): Promise<MitarbeiterVertragDto> {
    const ctx = requireTenantContext();
    await this.verlange("vertrag", "Vertragsdaten");
    return this.db.withTenant(async (client) => {
      const { rows: b } = await client.query("SELECT 1 FROM benutzer WHERE id = $1", [benutzerId]);
      if (!b.length) throw new NotFoundException("Person nicht gefunden.");
      await client.query(
        `INSERT INTO mitarbeiter_vertrag (mandant_id, benutzer_id, gilt_ab, wochenminuten, personalnummer, minijob, jugendlich, konto_uebertrag_minuten, erstellt_von)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [ctx.mandantId, benutzerId, e.giltAb, e.wochenminuten, e.personalnummer, e.minijob, e.jugendlich, e.kontoUebertragMinuten, ctx.benutzerId]
      );
      return this.vertragDto((await this.ladeVertraege(client, benutzerId)).find((v) => v.giltAb === e.giltAb)!, benutzerId);
    });
  }

  async einstellung(): Promise<ArbeitszeitEinstellungDto> {
    if (!(await this.rechte.hatRecht("arbeitszeit", "lohnexport")) && !(await this.rechte.hatRecht("arbeitszeit", "regelwerk"))) {
      throw new ForbiddenException("Für die Lohnexport-Einstellungen fehlt die Berechtigung.");
    }
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query("SELECT beraternummer, mandantennummer FROM arbeitszeit_einstellung");
      return { beraternummer: rows[0]?.beraternummer ?? null, mandantennummer: rows[0]?.mandantennummer ?? null };
    });
  }

  async einstellungSpeichern(e: ArbeitszeitEinstellungDto): Promise<ArbeitszeitEinstellungDto> {
    const ctx = requireTenantContext();
    await this.verlange("lohnexport", "die Lohnexport-Einstellungen");
    return this.db.withTenant(async (client) => {
      await client.query(
        `INSERT INTO arbeitszeit_einstellung (mandant_id, beraternummer, mandantennummer, geaendert_von)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (mandant_id) DO UPDATE SET beraternummer = $2, mandantennummer = $3, geaendert_von = $4, geaendert_am = now()`,
        [ctx.mandantId, e.beraternummer, e.mandantennummer, ctx.benutzerId]
      );
      return e;
    });
  }

  // =========================================================================
  // Laden und Rechnen
  // =========================================================================

  private async ladeZeilen(client: PoolClient, benutzerId: string, vonMs: number, bisMs: number): Promise<EintragZeile[]> {
    // Ganze Dienste laden: ein Nachtdienst, der am Vortag beginnt, gehoert mit
    // allen Abschnitten (auch ersetzten) dazu.
    const { rows } = await client.query(
      `SELECT e.*, b.name AS erfasst_von_name FROM arbeitszeit_eintrag e JOIN benutzer b ON b.id = e.erfasst_von
       WHERE e.dienst_id IN (
         SELECT dienst_id FROM arbeitszeit_eintrag WHERE benutzer_id = $1 AND beginn >= $2 AND beginn < $3)
       ORDER BY e.laufnummer`,
      [benutzerId, new Date(vonMs), new Date(bisMs)]
    );
    return rows;
  }

  private gueltige(zeilen: EintragZeile[]): EintragZeile[] {
    const ersetzt = new Set(zeilen.filter((z) => z.ersetzt_id).map((z) => z.ersetzt_id));
    return zeilen.filter((z) => !ersetzt.has(z.id) && !z.entfernt);
  }

  private dienstartRegel(dienstarten: Map<string, DienstartDto>, id: string | null) {
    const d = id ? dienstarten.get(id) : undefined;
    return d ? { bereitschaftVon: d.bereitschaftVon, bereitschaftBis: d.bereitschaftBis, rufbereitschaftIstArbeitszeit: d.rufbereitschaftIstArbeitszeit } : null;
  }

  private baueDienste(
    zeilen: EintragZeile[],
    fassungen: Fassung[],
    vertraege: Vertrag[],
    dienstarten: Map<string, DienstartDto>,
    jetzt: number
  ): DienstRoh[] {
    const jeDienst = new Map<string, EintragZeile[]>();
    for (const z of zeilen) {
      const l = jeDienst.get(z.dienst_id) ?? [];
      l.push(z);
      jeDienst.set(z.dienst_id, l);
    }
    const dienste: DienstRoh[] = [];
    for (const [dienstId, alle] of jeDienst) {
      const gueltig = this.gueltige(alle).sort((a, b) => a.beginn.getTime() - b.beginn.getTime());
      if (gueltig.length === 0) continue;
      const datum = berlinDatum(gueltig[0].beginn.getTime());
      const regel = this.fassungAm(fassungen, datum).werte;
      const vertrag = this.vertragAm(vertraege, datum);
      const roh: RohAbschnitt[] = gueltig.map((g) => ({ zeitart: g.zeitart, beginn: g.beginn.getTime(), ende: g.ende?.getTime() ?? null }));
      const ergebnis = berechneDienst(roh, {
        regel,
        dienstart: this.dienstartRegel(dienstarten, gueltig[0].dienstart_id),
        jugendlich: vertrag?.jugendlich ?? false,
        jetzt,
      });
      dienste.push({ dienstId, benutzerId: gueltig[0].benutzer_id, alle, gueltig, ergebnis, regel, hinweise: [...ergebnis.hinweise] });
    }
    dienste.sort((a, b) => a.ergebnis.beginn - b.ergebnis.beginn);
    // Ruhezeit und Ueberschneidung brauchen den Nachbarn.
    for (let i = 1; i < dienste.length; i++) {
      const vorher = dienste[i - 1];
      const jetztD = dienste[i];
      if (jetztD.ergebnis.beginn < vorher.ergebnis.ende) {
        jetztD.hinweise.push({ regel: "ueberschneidung", stufe: "verstoss", text: "Überschneidet sich mit dem vorherigen Dienst", grundlage: "Erfassung" });
      }
      if (vorher.ergebnis.arbzgEnde !== null && jetztD.ergebnis.arbzgBeginn !== null) {
        const v = this.vertragAm(vertraege, jetztD.ergebnis.datum);
        const h = ruhezeitHinweis(vorher.ergebnis.arbzgEnde, jetztD.ergebnis.arbzgBeginn, jetztD.regel, v?.jugendlich ?? false);
        if (h) jetztD.hinweise.push(h);
      }
    }
    return dienste;
  }

  private abschnittDto(z: EintragZeile): ArbeitszeitAbschnittDto {
    return {
      id: z.id,
      zeitart: z.zeitart,
      beginn: z.beginn.toISOString(),
      ende: iso(z.ende),
      quelle: z.quelle,
      grund: z.grund,
      geraetezeit: iso(z.geraetezeit),
      erfasstAm: z.erfasst_am.toISOString(),
      erfasstVonName: z.erfasst_von_name,
    };
  }

  private dienstDto(
    d: DienstRoh,
    dienstarten: Map<string, DienstartDto>,
    standorte: Map<string, string>,
    begruendungen: Map<string, { regel: string; text: string; vonName: string; am: string }[]>
  ): ArbeitszeitDienstDto {
    const erste = d.gueltig[0];
    const laeuft = d.gueltig.some((g) => g.ende === null);
    const b = begruendungen.get(d.dienstId) ?? [];
    return {
      dienstId: d.dienstId,
      benutzerId: d.benutzerId,
      datum: d.ergebnis.datum,
      dienstartId: erste.dienstart_id,
      dienstartName: erste.dienstart_id ? dienstarten.get(erste.dienstart_id)?.name ?? null : null,
      standortId: erste.standort_id,
      standortName: erste.standort_id ? standorte.get(erste.standort_id) ?? null : null,
      beginn: new Date(d.ergebnis.beginn).toISOString(),
      ende: laeuft ? null : new Date(d.ergebnis.ende).toISOString(),
      laeuft,
      aktuelleZeitart: d.ergebnis.aktuelleZeitart,
      abschnitte: d.gueltig.map((g) => this.abschnittDto(g)),
      minuten: d.ergebnis.minuten,
      zuschlaege: [...d.ergebnis.zuschlaege].map(([art, minuten]) => ({ art, minuten })),
      hinweise: d.hinweise.map((h) => ({
        ...h,
        begruendungen: b.filter((x) => x.regel === h.regel).map(({ text, vonName, am }) => ({ text, vonName, am })),
      })),
      kennzeichen: {
        nachtrag: d.alle.some((z) => z.quelle === "nachtrag"),
        korrigiert: d.alle.some((z) => z.quelle === "korrektur"),
        offline: d.alle.some((z) => z.quelle === "offline"),
        vonAnderen: d.alle.some((z) => z.erfasst_von !== z.benutzer_id),
      },
    };
  }

  private async nachschlagen(client: PoolClient) {
    const dienstarten = new Map((await this.ladeDienstarten(client, false)).map((d) => [d.id, d]));
    const { rows } = await client.query("SELECT id, name FROM standort");
    const standorte = new Map<string, string>(rows.map((r) => [r.id, r.name]));
    return { dienstarten, standorte };
  }

  private async ladeBegruendungen(client: PoolClient, benutzerId: string) {
    const { rows } = await client.query(
      `SELECT g.dienst_id, g.regel, g.text, g.am, b.name FROM arbeitszeit_begruendung g JOIN benutzer b ON b.id = g.von
       WHERE g.benutzer_id = $1 ORDER BY g.am`,
      [benutzerId]
    );
    const m = new Map<string, { regel: string; text: string; vonName: string; am: string }[]>();
    for (const r of rows) {
      const l = m.get(r.dienst_id) ?? [];
      l.push({ regel: r.regel, text: r.text, vonName: r.name, am: r.am.toISOString() });
      m.set(r.dienst_id, l);
    }
    return m;
  }

  /**
   * Der Monat einer Person, vollstaendig berechnet. Laedt mehr als den Monat:
   * fuer das Konto alles seit dem ersten Vertrag, fuer freie Sonntage das
   * Kalenderjahr, fuer den 48-Stunden-Schnitt den Ausgleichszeitraum davor.
   */
  private async berechneMonat(client: PoolClient, benutzerId: string, monat: string) {
    const ctx = requireTenantContext();
    const jetzt = Date.now();
    const heute = berlinDatum(jetzt);
    const fassungen = await this.ladeFassungen(client);
    const vertraege = await this.ladeVertraege(client, benutzerId);
    const { dienstarten, standorte } = await this.nachschlagen(client);
    const tage = monatsTage(monat);
    const erster = tage[0];
    const letzter = tage[tage.length - 1];
    const regelMonat = this.fassungAm(fassungen, letzter);
    const wochen = Math.max(1, Math.min(52, regelMonat.werte.ausgleichszeitraumWochen));
    const ersterVertrag = vertraege.length ? vertraege[vertraege.length - 1].giltAb : null;
    const ladeAb = [tagePlus(erster, -(wochen * 7 + 7)), `${monat.slice(0, 4)}-01-01`, ...(ersterVertrag && ersterVertrag < erster ? [ersterVertrag] : [])].sort()[0];
    const zeilen = await this.ladeZeilen(client, benutzerId, berlinZuUtc(tagePlus(ladeAb, -1)), berlinZuUtc(tagePlus(letzter, 1)));
    const dienste = this.baueDienste(zeilen, fassungen, vertraege, dienstarten, jetzt);
    const begruendungen = await this.ladeBegruendungen(client, benutzerId);

    const darfArt = benutzerId === ctx.benutzerId || (await this.rechte.hatRecht("abwesenheiten", "art-sehen"));
    // gutschrift kommt seit migrations/0092 vom Grund (vorher hart "alles
    // ausser frei"); fuer frei ist sie gesperrt false, fuer urlaub/krank true.
    const { rows: abw } = await client.query<{ art: AbwesenheitArt; von: string; bis: string; gutschrift: boolean }>(
      `SELECT a.art, a.von, a.bis, g.gutschrift
       FROM abwesenheit a JOIN abwesenheit_grund g ON g.schluessel = a.art
       WHERE a.benutzer_id = $1 AND a.storniert_am IS NULL AND a.bis >= $2 AND a.von <= $3`,
      [benutzerId, ladeAb, letzter]
    );
    const abwesenheitAn = (datum: string) => abw.find((a) => a.von <= datum && a.bis >= datum) ?? null;
    const abwesenheitAm = (datum: string) => abwesenheitAn(datum)?.art ?? null;

    // Soll je Tag: Wochenstunden / 5 an jedem Werktag Mo-Fr, der kein Feiertag
    // ist. Damit faellt ein Feiertag nicht ins Minus, und Urlaub, Krankheit und
    // Fortbildung an einem solchen Tag werden mit demselben Wert gutgeschrieben.
    // "frei" (Freizeitausgleich) bekommt keine Gutschrift: genau dafuer baut man
    // das Konto ab. Eigene Gruende legen das beim Anlegen fest (gutschrift).
    const sollAm = (datum: string): number => {
      const v = this.vertragAm(vertraege, datum);
      if (!v || v.wochenminuten === null) return 0;
      const w = wochentagVon(datum);
      if (w === 0 || w === 6) return 0;
      if (feiertagName(datum, this.fassungAm(fassungen, datum).werte.bundesland)) return 0;
      return v.wochenminuten / 5;
    };
    const gutschriftAm = (datum: string): number => (abwesenheitAn(datum)?.gutschrift ? sollAm(datum) : 0);

    const dienstJeDatum = new Map<string, DienstRoh[]>();
    for (const d of dienste) {
      const l = dienstJeDatum.get(d.ergebnis.datum) ?? [];
      l.push(d);
      dienstJeDatum.set(d.ergebnis.datum, l);
    }

    // Konto: Uebertrag des ersten Vertrags + (Ist - Soll) je Tag seit Vertragsbeginn.
    let konto = vertraege.length ? vertraege[vertraege.length - 1].kontoUebertrag : 0;
    if (ersterVertrag) {
      for (let t = ersterVertrag; t < erster; t = tagePlus(t, 1)) {
        const ist = (dienstJeDatum.get(t) ?? []).reduce((s, d) => s + d.ergebnis.minuten.bewertet, 0) + gutschriftAm(t);
        konto += ist - sollAm(t);
      }
    }

    const leer = (): ArbeitszeitMinutenDto => ({
      arbzg: 0, vollarbeit: 0, pause: 0, bereitschaft: 0, bereitschaftBewertet: 0, rufbereitschaft: 0, rufbereitschaftBewertet: 0, bewertet: 0, nacht: 0, sonnFeiertag: 0,
    });
    const summe = leer();
    const zuschlaege = new Map<ArbeitszeitZuschlagArt, number>();
    let soll = 0;
    let gutschrift = 0;
    const tagDtos: ArbeitszeitTagDto[] = [];
    const monatsDienste: DienstRoh[] = [];
    for (const t of tage) {
      const ds = dienstJeDatum.get(t) ?? [];
      monatsDienste.push(...ds);
      const s = sollAm(t);
      const g = gutschriftAm(t);
      soll += s;
      gutschrift += g;
      for (const d of ds) {
        for (const k of Object.keys(summe) as (keyof ArbeitszeitMinutenDto)[]) summe[k] += d.ergebnis.minuten[k];
        for (const [art, min] of d.ergebnis.zuschlaege) zuschlaege.set(art, (zuschlaege.get(art) ?? 0) + min);
      }
      const art = abwesenheitAm(t);
      tagDtos.push({
        datum: t,
        feiertag: feiertagName(t, this.fassungAm(fassungen, t).werte.bundesland),
        abwesenheit: art ? (darfArt ? art : "abwesend") : null,
        sollMinuten: Math.round(s),
        gutschriftMinuten: Math.round(g),
        dienste: ds.map((d) => this.dienstDto(d, dienstarten, standorte, begruendungen)),
      });
    }
    const ist = summe.bewertet + gutschrift;
    konto += ist - soll;

    // Monatsweite Hinweise.
    const hinweise: ArbeitszeitHinweisDto[] = [];
    const regel = regelMonat.werte;
    // 48-Stunden-Schnitt ueber den Ausgleichszeitraum bis zum Ende des Monats
    // (oder bis heute, im laufenden Monat). Volle Wochen Mo-So.
    const bis = letzter < heute ? letzter : heute;
    const schnittEnde = tagePlus(wochenMontag(tagePlus(bis, 1)), -1);
    const schnittStart = tagePlus(wochenMontag(schnittEnde), -(wochen - 1) * 7);
    let schnittSumme = 0;
    const jahr = Number(monat.slice(0, 4));
    let sonntageGearbeitet = 0;
    let sonntageBisher = 0;
    const gearbeitetAm = new Set<string>();
    for (const d of dienste) {
      for (const [datum, min] of d.ergebnis.arbzgJeDatum) {
        if (datum >= schnittStart && datum <= schnittEnde) schnittSumme += min;
        if (min > 0) gearbeitetAm.add(datum);
      }
    }
    for (let t = `${jahr}-01-01`; t <= bis && t.startsWith(String(jahr)); t = tagePlus(t, 1)) {
      if (wochentagVon(t) !== 0) continue;
      sonntageBisher++;
      if (gearbeitetAm.has(t)) sonntageGearbeitet++;
    }
    const sonntageImJahr = (() => {
      let n = 0;
      for (let t = `${jahr}-01-01`; t.startsWith(String(jahr)); t = tagePlus(t, 1)) if (wochentagVon(t) === 0) n++;
      return n;
    })();
    const minutenProWoche = Math.round(schnittSumme / wochen);
    if (minutenProWoche > 48 * 60) {
      hinweise.push({ regel: "schnitt48", stufe: "verstoss", text: `Im Schnitt ${Math.floor(minutenProWoche / 60)}:${String(minutenProWoche % 60).padStart(2, "0")} Std. je Woche über ${wochen} Wochen`, grundlage: "§ 3, § 7 Abs. 8 ArbZG", begruendungen: [] });
    } else if (minutenProWoche > 46 * 60) {
      hinweise.push({ regel: "schnitt48", stufe: "hinweis", text: `Schnitt nähert sich 48 Std. je Woche`, grundlage: "§ 3 ArbZG", begruendungen: [] });
    }
    if (sonntageGearbeitet > sonntageImJahr - 15) {
      hinweise.push({ regel: "sonntage", stufe: "verstoss", text: `${sonntageGearbeitet} Sonntage gearbeitet, mindestens 15 im Jahr müssen frei bleiben`, grundlage: "§ 11 Abs. 1 ArbZG", begruendungen: [] });
    }
    if (regel.kontoObergrenzeMinuten !== null && konto > regel.kontoObergrenzeMinuten) {
      hinweise.push({ regel: "konto", stufe: "hinweis", text: "Arbeitszeitkonto über der Obergrenze", grundlage: regel.tarifGrundlage ?? "Regelwerk", begruendungen: [] });
    }
    if (regel.kontoUntergrenzeMinuten !== null && konto < regel.kontoUntergrenzeMinuten) {
      hinweise.push({ regel: "konto", stufe: "hinweis", text: "Arbeitszeitkonto unter der Untergrenze", grundlage: regel.tarifGrundlage ?? "Regelwerk", begruendungen: [] });
    }

    const summen: ArbeitszeitSummenDto = {
      ...summe,
      soll: Math.round(soll),
      ist: Math.round(ist),
      saldo: Math.round(ist - soll),
      kontoStand: Math.round(konto),
      gutschrift: Math.round(gutschrift),
      zuschlaege: [...zuschlaege].map(([art, minuten]) => ({ art, minuten })),
    };

    const abschluss = await this.abschlussStand(client, benutzerId, monat, monatsDienste);
    const vertrag = this.vertragAm(vertraege, letzter);
    return {
      fassung: regelMonat,
      vertrag,
      tage: tagDtos,
      summen,
      hinweise,
      monatsDienste,
      freieSonntage: { jahr, frei: sonntageBisher - sonntageGearbeitet, gearbeitet: sonntageGearbeitet, mindestens: 15 },
      schnitt: { wochen, minutenProWoche },
      abschluss,
      dienstarten,
      standorte,
      begruendungen,
    };
  }

  private async abschlussStand(client: PoolClient, benutzerId: string, monat: string, monatsDienste: DienstRoh[]) {
    const { rows } = await client.query(
      `SELECT m.schritt, m.stand_laufnummer, m.notiz, m.am, m.summen, b.name FROM arbeitszeit_monat m JOIN benutzer b ON b.id = m.von
       WHERE m.benutzer_id = $1 AND m.monat = $2 ORDER BY m.am`,
      [benutzerId, monatsAnfang(monat)]
    );
    const verlauf = rows.map((r) => ({ schritt: r.schritt, vonName: r.name, am: r.am.toISOString(), notiz: r.notiz }));
    const letzte = rows[rows.length - 1];
    let status: ArbeitszeitAbschlussStatus = "offen";
    if (letzte) {
      status = letzte.schritt;
      if (letzte.schritt !== "zurueckgegeben") {
        const maxLauf = Math.max(0, ...monatsDienste.flatMap((d) => d.alle.map((z) => Number(z.laufnummer))));
        if (maxLauf > Number(letzte.stand_laufnummer ?? 0)) status = "ueberholt";
      }
    }
    return { status, verlauf, letzte };
  }

  // =========================================================================
  // Lesen
  // =========================================================================

  async monat(monat: string, benutzerId?: string): Promise<ArbeitszeitMonatDto> {
    const ctx = requireTenantContext();
    const ziel = benutzerId ?? ctx.benutzerId;
    const rechte = await this.meineRechte();
    if (ziel === ctx.benutzerId && !rechte.erfassen && !rechte.teamSehen) {
      throw new ForbiddenException("Für die Arbeitszeit fehlt die Berechtigung.");
    }
    return this.db.withTenant(async (client) => {
      const person = await this.darfSehen(client, ziel);
      const m = await this.berechneMonat(client, ziel, monat);
      const eigen = ziel === ctx.benutzerId;
      const status = m.abschluss.status;
      const gesperrt = status === "bestaetigt" || status === "abgezeichnet";
      const vorbei = monat < heuteBerlin().slice(0, 7);
      return {
        benutzerId: ziel,
        benutzerName: person.name,
        monat,
        vertrag: m.vertrag ? this.vertragDto(m.vertrag, ziel) : null,
        regelwerk: { id: m.fassung.id, name: m.fassung.werte.name, giltAb: m.fassung.giltAb },
        tage: m.tage,
        summen: m.summen,
        hinweise: m.hinweise,
        freieSonntage: m.freieSonntage,
        schnitt: m.schnitt,
        abschluss: { status, verlauf: m.abschluss.verlauf },
        darf: {
          nachtragen: (eigen && rechte.erfassen && !gesperrt) || (!eigen && rechte.korrigieren),
          korrigieren: !eigen && rechte.korrigieren,
          bestaetigen: eigen && vorbei && (status === "offen" || status === "zurueckgegeben" || status === "ueberholt") && !m.monatsDienste.some((d) => d.gueltig.some((g) => !g.ende)),
          abzeichnen: !eigen && rechte.abzeichnen && status === "bestaetigt",
          zurueckgeben: !eigen && rechte.abzeichnen && (status === "bestaetigt" || status === "abgezeichnet" || status === "ueberholt"),
          begruenden: eigen || rechte.teamSehen,
        },
      };
    });
  }

  async team(monat: string): Promise<ArbeitszeitTeamDto> {
    const ctx = requireTenantContext();
    await this.verlange("team-sehen", "die Arbeitszeit des Teams");
    return this.db.withTenant(async (client) => {
      const personen = await this.sichtbarePersonen(client, ctx.benutzerId);
      const zeilen: ArbeitszeitTeamDto["zeilen"] = [];
      const hinweise: ArbeitszeitTeamDto["hinweise"] = [];
      for (const p of personen) {
        const m = await this.berechneMonat(client, p.id, monat);
        const hatEtwas = m.monatsDienste.length > 0 || (m.vertrag && m.vertrag.wochenminuten !== null);
        if (!hatEtwas) continue;
        let verstoesse = 0;
        let anzahlHinweise = 0;
        for (const t of m.tage) {
          for (const d of t.dienste) {
            for (const h of d.hinweise) {
              if (h.stufe === "verstoss") verstoesse++;
              else anzahlHinweise++;
              hinweise.push({ ...h, benutzerId: p.id, name: p.name, datum: d.datum, dienstId: d.dienstId });
            }
          }
        }
        for (const h of m.hinweise) {
          if (h.stufe === "verstoss") verstoesse++;
          else anzahlHinweise++;
          hinweise.push({ ...h, benutzerId: p.id, name: p.name, datum: monatsTage(monat).slice(-1)[0], dienstId: null });
        }
        zeilen.push({
          benutzerId: p.id,
          name: p.name,
          summen: m.summen,
          verstoesse,
          hinweise: anzahlHinweise,
          status: m.abschluss.status,
          laeuft: m.monatsDienste.some((d) => d.gueltig.some((g) => !g.ende)),
          minijob: m.vertrag?.minijob ?? false,
        });
      }
      hinweise.sort((a, b) => (a.datum < b.datum ? 1 : a.datum > b.datum ? -1 : 0));
      return { monat, zeilen, hinweise };
    });
  }

  async status(): Promise<ArbeitszeitStatusDto> {
    const ctx = requireTenantContext();
    await this.verlange("erfassen", "die Arbeitszeiterfassung");
    return this.db.withTenant(async (client) => {
      const jetzt = Date.now();
      const heute = berlinDatum(jetzt);
      const fassungen = await this.ladeFassungen(client);
      const vertraege = await this.ladeVertraege(client, ctx.benutzerId);
      const { dienstarten, standorte } = await this.nachschlagen(client);
      const zeilen = await this.ladeZeilen(client, ctx.benutzerId, jetzt - 3 * 24 * STUNDE, jetzt + STUNDE);
      // Ein offener Dienst kann aelter sein als drei Tage (vergessen) -- extra holen.
      const offen = await this.offenerAbschnitt(client, ctx.benutzerId);
      if (offen && !zeilen.some((z) => z.dienst_id === offen.dienst_id)) {
        zeilen.push(...(await this.ladeZeilen(client, ctx.benutzerId, offen.beginn.getTime() - STUNDE, offen.beginn.getTime() + STUNDE)));
      }
      const dienste = this.baueDienste(zeilen, fassungen, vertraege, dienstarten, jetzt);
      const begruendungen = await this.ladeBegruendungen(client, ctx.benutzerId);
      const laufend = dienste.find((d) => d.gueltig.some((g) => !g.ende)) ?? null;
      const beendet = dienste.filter((d) => !d.gueltig.some((g) => !g.ende) && d.ergebnis.arbzgEnde !== null);
      const letzter = beendet[beendet.length - 1];
      const regel = this.fassungAm(fassungen, heute).werte;
      const jugendlich = this.vertragAm(vertraege, heute)?.jugendlich ?? false;
      const ruhe = jugendlich ? 12 : regel.ruhezeitVerkuerzung ? 10 : 11;
      const { rows: so } = await client.query(
        "SELECT id, name FROM standort WHERE aktiv AND (sichtbare_standorte($1) IS NULL OR id = ANY(sichtbare_standorte($1))) ORDER BY name",
        [ctx.benutzerId]
      );
      return {
        laufend: laufend ? this.dienstDto(laufend, dienstarten, standorte, begruendungen) : null,
        dienstarten: [...dienstarten.values()].filter((d) => d.aktiv),
        standorte: so,
        naechsterBeginnFruehestens: letzter ? new Date(letzter.ergebnis.arbzgEnde! + ruhe * STUNDE).toISOString() : null,
        pauseInBereitschaftAbfragen: regel.pauseInBereitschaftAbfragen,
        heute: dienste.filter((d) => d.ergebnis.datum === heute).map((d) => this.dienstDto(d, dienstarten, standorte, begruendungen)),
      };
    });
  }

  async verlauf(dienstId: string): Promise<ArbeitszeitVerlaufDto> {
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query(
        `SELECT e.*, b.name AS erfasst_von_name FROM arbeitszeit_eintrag e JOIN benutzer b ON b.id = e.erfasst_von
         WHERE e.dienst_id = $1 ORDER BY e.laufnummer`,
        [dienstId]
      );
      if (!rows.length) throw new NotFoundException("Dienst nicht gefunden.");
      await this.darfSehen(client, rows[0].benutzer_id);
      const gueltig = new Set(this.gueltige(rows).map((z) => z.id));
      const { rows: k } = await client.query("SELECT fehler FROM arbeitszeit_pruefkette($1)", [rows[0].benutzer_id]);
      return {
        dienstId,
        eintraege: rows.map((z: EintragZeile) => ({ ...this.abschnittDto(z), ersetztId: z.ersetzt_id, entfernt: z.entfernt, gueltig: gueltig.has(z.id), hash: z.hash })),
        kette: { ok: k.length === 0, fehler: k[0]?.fehler ?? null },
      };
    });
  }

  // =========================================================================
  // Schreiben
  // =========================================================================

  /** Alle schreibenden Wege einer Person nacheinander -- derselbe Schluessel wie der Ketten-Trigger. */
  private async sperre(client: PoolClient, benutzerId: string) {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('arbeitszeit:' || $1::text, 0))", [benutzerId]);
  }

  private async offenerAbschnitt(client: PoolClient, benutzerId: string): Promise<EintragZeile | null> {
    const { rows } = await client.query(
      `SELECT e.*, '' AS erfasst_von_name FROM arbeitszeit_eintrag e
       WHERE e.benutzer_id = $1 AND e.ende IS NULL AND NOT e.entfernt
         AND NOT EXISTS (SELECT 1 FROM arbeitszeit_eintrag n WHERE n.ersetzt_id = e.id)
       ORDER BY e.beginn DESC LIMIT 1`,
      [benutzerId]
    );
    return rows[0] ?? null;
  }

  private async einfuegen(
    client: PoolClient,
    e: {
      benutzerId: string;
      dienstId: string;
      zeitart: ArbeitszeitZeitart;
      beginn: number;
      ende: number | null;
      dienstartId: string | null;
      standortId: string | null;
      quelle: ArbeitszeitQuelle;
      grund?: string | null;
      geraetezeit?: number | null;
      ersetztId?: string | null;
      entfernt?: boolean;
      idempotenz?: string | null;
    }
  ): Promise<void> {
    const ctx = requireTenantContext();
    try {
      await client.query(
        `INSERT INTO arbeitszeit_eintrag (mandant_id, benutzer_id, dienst_id, zeitart, beginn, ende, dienstart_id, standort_id, quelle,
                                          grund, geraetezeit, ersetzt_id, entfernt, erfasst_von, idempotenz_schluessel)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          ctx.mandantId, e.benutzerId, e.dienstId, e.zeitart, new Date(e.beginn), e.ende === null ? null : new Date(e.ende),
          e.dienstartId, e.standortId, e.quelle, e.grund ?? null, e.geraetezeit ? new Date(e.geraetezeit) : null,
          e.ersetztId ?? null, e.entfernt ?? false, ctx.benutzerId, e.idempotenz ?? null,
        ]
      );
    } catch (err) {
      if (isPgError(err) && err.code === UNIQUE_VIOLATION && (err as { constraint?: string }).constraint?.includes("ersetzt")) {
        throw new ConflictException("Dieser Abschnitt wurde gerade von jemand anderem geändert. Bitte neu laden.");
      }
      throw err;
    }
  }

  /**
   * Beendet einen laufenden Abschnitt zum Zeitpunkt t. Ein Arbeitsabschnitt in
   * einem Dienst mit Bereitschaftsfenster wird dabei geteilt; der erste Teil
   * ersetzt die offene Zeile, die weiteren sind neue Zeilen mit Quelle
   * "automatik" -- so bleibt sichtbar, was die Dienstart entschieden hat.
   */
  private async schliesse(client: PoolClient, offen: EintragZeile, t: number, quelle: ArbeitszeitQuelle, geraetezeit: number | null, idempotenz: string | null) {
    const dienstart = offen.dienstart_id
      ? (await client.query("SELECT to_char(bereitschaft_von,'HH24:MI') AS von, to_char(bereitschaft_bis,'HH24:MI') AS bis FROM dienstart WHERE id = $1", [offen.dienstart_id])).rows[0]
      : null;
    const beginn = offen.beginn.getTime();
    const teile: RohAbschnitt[] =
      offen.zeitart === "arbeit" && dienstart?.von && t > beginn ? teileNachBereitschaft(beginn, t, dienstart.von, dienstart.bis) : [{ zeitart: offen.zeitart, beginn, ende: t }];
    const basis = { benutzerId: offen.benutzer_id, dienstId: offen.dienst_id, dienstartId: offen.dienstart_id, standortId: offen.standort_id };
    // Der erste Teil ersetzt die offene Zeile. Hat er eine andere Art (Dienst
    // begann im Fenster), ist schon er "automatik".
    for (let i = 0; i < teile.length; i++) {
      const teil = teile[i];
      const automatisch = teil.zeitart !== offen.zeitart;
      await this.einfuegen(client, {
        ...basis,
        zeitart: teil.zeitart,
        beginn: teil.beginn,
        ende: teil.ende,
        quelle: automatisch ? "automatik" : quelle,
        geraetezeit: i === teile.length - 1 ? geraetezeit : null,
        ersetztId: i === 0 ? offen.id : null,
        idempotenz: i === teile.length - 1 ? idempotenz : null,
      });
    }
  }

  async stempeln(e: StempelEingabe, idempotenz?: string): Promise<{ status: ArbeitszeitStatusDto; wiederholt: boolean }> {
    const ctx = requireTenantContext();
    await this.verlange("erfassen", "die Arbeitszeiterfassung");
    const wiederholt = await this.db.withTenant(async (client) => {
      await this.sperre(client, ctx.benutzerId);
      if (idempotenz) {
        const { rows } = await client.query("SELECT erfasst_von FROM arbeitszeit_eintrag WHERE idempotenz_schluessel = $1", [idempotenz]);
        if (rows.length) {
          if (rows[0].erfasst_von !== ctx.benutzerId) throw new ConflictException("Dieser Idempotenzschlüssel wurde schon verwendet.");
          return true;
        }
      }
      const { rows: z } = await client.query<{ jetzt: Date }>("SELECT now() AS jetzt");
      const serverJetzt = z[0].jetzt.getTime();
      let t = serverJetzt;
      let quelle: ArbeitszeitQuelle = "live";
      let geraet: number | null = null;
      // Offline: das Geraet sagt, wann gedrueckt wurde. Nicht in der Zukunft
      // und nicht aelter als 72 Stunden -- laengere Funkloecher sind Nachtraege.
      if (e.geraetezeit) {
        geraet = Date.parse(e.geraetezeit);
        if (geraet > serverJetzt + 2 * MIN) throw new BadRequestException("Die Gerätezeit liegt in der Zukunft. Bitte die Uhr des Geräts prüfen.");
        if (geraet < serverJetzt - 72 * STUNDE) throw new BadRequestException("Offline-Erfassungen älter als 72 Stunden bitte als Nachtrag eintragen.");
        t = Math.floor(geraet / 1000) * 1000;
        quelle = "offline";
      }
      const offen = await this.offenerAbschnitt(client, ctx.benutzerId);

      if (e.aktion === "beginn") {
        if (offen) throw new ConflictException("Es läuft schon ein Dienst. Bitte zuerst beenden.");
        if (e.dienstartId) {
          const { rows } = await client.query("SELECT aktiv FROM dienstart WHERE id = $1", [e.dienstartId]);
          if (!rows.length || !rows[0].aktiv) throw new BadRequestException("Diese Dienstart gibt es nicht (mehr).");
        }
        if (e.standortId) await this.pruefeStandort(client, ctx.benutzerId, e.standortId);
        await this.pruefeKeineUeberschneidung(client, ctx.benutzerId, null, t, t + MIN);
        await this.einfuegen(client, {
          benutzerId: ctx.benutzerId,
          dienstId: randomUUID(),
          zeitart: e.zeitart ?? "arbeit",
          beginn: t,
          ende: null,
          dienstartId: e.dienstartId ?? null,
          standortId: e.standortId ?? null,
          quelle,
          geraetezeit: geraet,
          idempotenz: idempotenz ?? null,
        });
        return false;
      }

      if (!offen) throw new ConflictException("Es läuft kein Dienst.");
      if (t <= offen.beginn.getTime()) throw new BadRequestException("Der Zeitpunkt liegt vor dem Beginn des laufenden Abschnitts.");

      if (e.aktion === "wechsel") {
        if (!e.zeitart) throw new BadRequestException("Zeitart fehlt.");
        await this.schliesse(client, offen, t, quelle, null, null);
        await this.einfuegen(client, {
          benutzerId: ctx.benutzerId,
          dienstId: offen.dienst_id,
          zeitart: e.zeitart,
          beginn: t,
          ende: null,
          dienstartId: offen.dienstart_id,
          standortId: offen.standort_id,
          quelle,
          geraetezeit: geraet,
          idempotenz: idempotenz ?? null,
        });
        return false;
      }

      // Ende
      await this.schliesse(client, offen, t, quelle, geraet, idempotenz ?? null);
      if (e.pause) {
        const b = Date.parse(e.pause.beginn);
        const en = Date.parse(e.pause.ende);
        const { rows: start } = await client.query("SELECT min(beginn) AS b FROM arbeitszeit_eintrag WHERE dienst_id = $1", [offen.dienst_id]);
        if (!(en > b) || b < start[0].b.getTime() || en > t) throw new BadRequestException("Die Pause muss innerhalb des Dienstes liegen.");
        await this.einfuegen(client, {
          benutzerId: ctx.benutzerId,
          dienstId: offen.dienst_id,
          zeitart: "pause",
          beginn: b,
          ende: en,
          dienstartId: offen.dienstart_id,
          standortId: offen.standort_id,
          quelle: "nachtrag",
          grund: "Pause in der Bereitschaft (Angabe beim Dienstende)",
        });
      }
      if (e.keinePauseMoeglich) {
        await client.query(
          `INSERT INTO arbeitszeit_begruendung (mandant_id, benutzer_id, dienst_id, regel, text, von) VALUES ($1, $2, $3, 'pause', $4, $2)`,
          [ctx.mandantId, ctx.benutzerId, offen.dienst_id, "Keine Pause möglich (Angabe beim Dienstende)"]
        );
      }
      return false;
    });
    return { status: await this.status(), wiederholt };
  }

  private async pruefeStandort(client: PoolClient, benutzerId: string, standortId: string) {
    const { rows } = await client.query(
      "SELECT 1 FROM standort WHERE id = $1 AND (sichtbare_standorte($2) IS NULL OR id = ANY(sichtbare_standorte($2)))",
      [standortId, benutzerId]
    );
    if (!rows.length) throw new BadRequestException("Diese Einrichtung ist nicht auswählbar.");
  }

  private async pruefeKeineUeberschneidung(client: PoolClient, benutzerId: string, ausserDienst: string | null, beginn: number, ende: number) {
    const { rows } = await client.query(
      `SELECT e.dienst_id, min(e.beginn) AS b FROM arbeitszeit_eintrag e
       WHERE e.benutzer_id = $1 AND NOT e.entfernt
         AND NOT EXISTS (SELECT 1 FROM arbeitszeit_eintrag n WHERE n.ersetzt_id = e.id)
         AND ($2::uuid IS NULL OR e.dienst_id <> $2)
         AND e.beginn < $4 AND COALESCE(e.ende, now()) > $3
       GROUP BY e.dienst_id LIMIT 1`,
      [benutzerId, ausserDienst, new Date(beginn), new Date(ende)]
    );
    if (rows.length) {
      const d = berlinDatum(rows[0].b.getTime()).split("-").reverse().join(".");
      throw new BadRequestException(`Überschneidet sich mit dem Dienst vom ${d}.`);
    }
  }

  private pruefeAbschnitte(abschnitte: AbschnittEingabe[], jetzt: number): { zeitart: ArbeitszeitZeitart; beginn: number; ende: number }[] {
    if (!abschnitte.length) throw new BadRequestException("Mindestens ein Abschnitt ist nötig.");
    const liste = abschnitte
      .map((a) => ({ zeitart: a.zeitart, beginn: Date.parse(a.beginn), ende: Date.parse(a.ende) }))
      .sort((a, b) => a.beginn - b.beginn);
    for (const a of liste) {
      if (!(a.ende > a.beginn)) throw new BadRequestException("Jeder Abschnitt muss nach seinem Beginn enden.");
      if (a.ende > jetzt + 5 * MIN) throw new BadRequestException("Arbeitszeit in der Zukunft kann nicht nachgetragen werden.");
    }
    const start = liste[0].beginn;
    const ende = Math.max(...liste.map((a) => a.ende));
    if (ende - start > 26 * STUNDE) throw new BadRequestException("Ein Dienst kann nicht länger als 24 Stunden dauern.");
    const grund = liste.filter((a) => GRUNDARTEN.has(a.zeitart));
    if (!grund.length) throw new BadRequestException("Ein Dienst braucht Arbeit, Bereitschaft oder Rufbereitschaft.");
    for (let i = 1; i < grund.length; i++) {
      if (grund[i].beginn < grund[i - 1].ende) throw new BadRequestException("Arbeit, Bereitschaft und Rufbereitschaft dürfen sich nicht überschneiden.");
    }
    for (const a of liste) {
      if (GRUNDARTEN.has(a.zeitart)) continue;
      const drin = grund.some((g) => a.beginn >= g.beginn && a.ende <= g.ende) || (a.beginn >= start && a.ende <= ende);
      if (!drin) throw new BadRequestException("Pausen und Einsätze müssen innerhalb des Dienstes liegen.");
    }
    return liste;
  }

  /**
   * Wer darf einen Dienst dieser Person an diesem Datum nachtragen, aendern
   * oder entfernen?
   *  - die Person selbst innerhalb der Nachtragsfrist, solange der Monat nicht
   *    bestaetigt oder abgezeichnet ist;
   *  - sonst nur jemand anderes mit arbeitszeit.korrigieren, der die Person
   *    sehen darf. Nicht man selbst nach Fristablauf: die eigene Zeit
   *    nachtraeglich ohne zweite Person zu aendern, ist genau die Luecke, die
   *    eine manipulationssichere Erfassung schliessen soll.
   */
  private async pruefeSchreibrecht(client: PoolClient, benutzerId: string, daten: string[]): Promise<void> {
    const ctx = requireTenantContext();
    if (benutzerId !== ctx.benutzerId) {
      if (!(await this.rechte.hatRecht("arbeitszeit", "korrigieren"))) throw new ForbiddenException("Die Arbeitszeit anderer darf nur mit der Berechtigung „Arbeitszeit korrigieren“ geändert werden.");
      await this.darfSehen(client, benutzerId);
      return;
    }
    if (!(await this.rechte.hatRecht("arbeitszeit", "erfassen"))) throw new ForbiddenException("Für die Arbeitszeiterfassung fehlt die Berechtigung.");
    const fassungen = await this.ladeFassungen(client);
    const heute = heuteBerlin();
    for (const datum of daten) {
      const frist = this.fassungAm(fassungen, datum).werte.nachtragFristTage;
      if (datum < tagePlus(heute, -frist)) {
        throw new ForbiddenException(`Selbst nachtragen geht bis ${frist === 0 ? "zum selben Tag" : `${frist} Tag${frist === 1 ? "" : "e"} danach`}. Bitte die Leitung um eine Korrektur.`);
      }
      const { rows } = await client.query(
        `SELECT schritt FROM arbeitszeit_monat WHERE benutzer_id = $1 AND monat = $2 ORDER BY am DESC LIMIT 1`,
        [benutzerId, `${datum.slice(0, 7)}-01`]
      );
      if (rows[0] && (rows[0].schritt === "bestaetigt" || rows[0].schritt === "abgezeichnet")) {
        // Ob die Bestaetigung inzwischen ueberholt ist, aendert nichts: die
        // Person hat den Monat bestaetigt, aendern kann sie ihn nur ueber die Leitung.
        throw new ForbiddenException("Dieser Monat ist bestätigt. Änderungen bitte über die Leitung.");
      }
    }
  }

  async dienstNachtragen(e: DienstEingabe): Promise<ArbeitszeitDienstDto> {
    const ctx = requireTenantContext();
    const benutzerId = e.benutzerId ?? ctx.benutzerId;
    const quelle: ArbeitszeitQuelle = benutzerId === ctx.benutzerId ? "nachtrag" : "korrektur";
    const dienstId = randomUUID();
    await this.db.withTenant(async (client) => {
      await this.sperre(client, benutzerId);
      const liste = this.pruefeAbschnitte(e.abschnitte, Date.now());
      await this.pruefeSchreibrecht(client, benutzerId, [berlinDatum(liste[0].beginn)]);
      if (e.dienstartId) {
        const { rows } = await client.query("SELECT 1 FROM dienstart WHERE id = $1", [e.dienstartId]);
        if (!rows.length) throw new BadRequestException("Diese Dienstart gibt es nicht.");
      }
      if (e.standortId) await this.pruefeStandort(client, benutzerId === ctx.benutzerId ? benutzerId : ctx.benutzerId, e.standortId);
      await this.pruefeKeineUeberschneidung(client, benutzerId, null, liste[0].beginn, Math.max(...liste.map((a) => a.ende)));
      for (const a of liste) {
        await this.einfuegen(client, {
          benutzerId, dienstId, zeitart: a.zeitart, beginn: a.beginn, ende: a.ende,
          dienstartId: e.dienstartId ?? null, standortId: e.standortId ?? null, quelle, grund: e.grund.trim(),
        });
      }
    });
    return this.dienstLesen(dienstId);
  }

  /**
   * Korrektur: die neue Abschnittsliste ersetzt die gueltige. Unveraenderte
   * Abschnitte bleiben unberuehrt; geaenderte werden paarweise ersetzt,
   * ueberzaehlige alte entfernt (ersetzende Zeile mit entfernt = true),
   * ueberzaehlige neue angehaengt. Alles mit Grund, nichts geht verloren.
   */
  async dienstKorrigieren(dienstId: string, e: DienstEingabe): Promise<ArbeitszeitDienstDto> {
    const ctx = requireTenantContext();
    await this.db.withTenant(async (client) => {
      const { rows: alle } = await client.query<EintragZeile>(
        "SELECT e.*, '' AS erfasst_von_name FROM arbeitszeit_eintrag e WHERE dienst_id = $1 ORDER BY laufnummer",
        [dienstId]
      );
      if (!alle.length) throw new NotFoundException("Dienst nicht gefunden.");
      const benutzerId = alle[0].benutzer_id;
      await this.sperre(client, benutzerId);
      const gueltig = this.gueltige(alle).sort((a, b) => a.beginn.getTime() - b.beginn.getTime());
      if (!gueltig.length) throw new NotFoundException("Dienst nicht gefunden.");
      if (gueltig.some((g) => !g.ende)) throw new ConflictException("Ein laufender Dienst kann nicht korrigiert werden. Bitte zuerst beenden.");
      const liste = this.pruefeAbschnitte(e.abschnitte, Date.now());
      const altDatum = berlinDatum(gueltig[0].beginn.getTime());
      const neuDatum = berlinDatum(liste[0].beginn);
      await this.pruefeSchreibrecht(client, benutzerId, [...new Set([altDatum, neuDatum])]);
      await this.pruefeKeineUeberschneidung(client, benutzerId, dienstId, liste[0].beginn, Math.max(...liste.map((a) => a.ende)));
      const quelle: ArbeitszeitQuelle = benutzerId === ctx.benutzerId ? "nachtrag" : "korrektur";
      const dienstartId = e.dienstartId === undefined ? gueltig[0].dienstart_id : e.dienstartId;
      const standortId = e.standortId === undefined ? gueltig[0].standort_id : e.standortId;
      const gleich = (g: EintragZeile, a: (typeof liste)[number]) =>
        g.zeitart === a.zeitart && g.beginn.getTime() === a.beginn && g.ende!.getTime() === a.ende && g.dienstart_id === dienstartId && g.standort_id === standortId;
      const uebrigAlt = gueltig.filter((g) => !liste.some((a) => gleich(g, a)));
      const uebrigNeu = liste.filter((a) => !gueltig.some((g) => gleich(g, a)));
      if (!uebrigAlt.length && !uebrigNeu.length) return;
      const basis = { benutzerId, dienstId, dienstartId, standortId, quelle, grund: e.grund.trim() };
      for (let i = 0; i < Math.max(uebrigAlt.length, uebrigNeu.length); i++) {
        const alt = uebrigAlt[i];
        const neu = uebrigNeu[i];
        if (neu) {
          await this.einfuegen(client, { ...basis, zeitart: neu.zeitart, beginn: neu.beginn, ende: neu.ende, ersetztId: alt?.id ?? null });
        } else {
          await this.einfuegen(client, { ...basis, zeitart: alt.zeitart, beginn: alt.beginn.getTime(), ende: alt.ende!.getTime(), ersetztId: alt.id, entfernt: true });
        }
      }
    });
    return this.dienstLesen(dienstId);
  }

  async dienstEntfernen(dienstId: string, grund: string): Promise<void> {
    const ctx = requireTenantContext();
    await this.db.withTenant(async (client) => {
      const { rows: alle } = await client.query<EintragZeile>(
        "SELECT e.*, '' AS erfasst_von_name FROM arbeitszeit_eintrag e WHERE dienst_id = $1 ORDER BY laufnummer",
        [dienstId]
      );
      if (!alle.length) throw new NotFoundException("Dienst nicht gefunden.");
      const benutzerId = alle[0].benutzer_id;
      await this.sperre(client, benutzerId);
      const gueltig = this.gueltige(alle);
      if (!gueltig.length) throw new NotFoundException("Dienst nicht gefunden.");
      if (gueltig.some((g) => !g.ende)) throw new ConflictException("Ein laufender Dienst kann nicht entfernt werden. Bitte zuerst beenden.");
      await this.pruefeSchreibrecht(client, benutzerId, [berlinDatum(Math.min(...gueltig.map((g) => g.beginn.getTime())))]);
      for (const g of gueltig) {
        await this.einfuegen(client, {
          benutzerId, dienstId, zeitart: g.zeitart, beginn: g.beginn.getTime(), ende: g.ende!.getTime(),
          dienstartId: g.dienstart_id, standortId: g.standort_id,
          quelle: benutzerId === ctx.benutzerId ? "nachtrag" : "korrektur", grund: grund.trim(), ersetztId: g.id, entfernt: true,
        });
      }
    });
  }

  private async dienstLesen(dienstId: string): Promise<ArbeitszeitDienstDto> {
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query("SELECT benutzer_id, min(beginn) AS b FROM arbeitszeit_eintrag WHERE dienst_id = $1 GROUP BY benutzer_id", [dienstId]);
      const benutzerId = rows[0].benutzer_id;
      const monat = berlinDatum(rows[0].b.getTime()).slice(0, 7);
      const m = await this.berechneMonat(client, benutzerId, monat);
      for (const t of m.tage) for (const d of t.dienste) if (d.dienstId === dienstId) return d;
      // Dienst wurde in einen anderen Monat verschoben.
      const fassungen = await this.ladeFassungen(client);
      const vertraege = await this.ladeVertraege(client, benutzerId);
      const zeilen = await this.ladeZeilen(client, benutzerId, rows[0].b.getTime() - 30 * 24 * STUNDE, Date.now() + STUNDE);
      const d = this.baueDienste(zeilen, fassungen, vertraege, m.dienstarten, Date.now()).find((x) => x.dienstId === dienstId)!;
      return this.dienstDto(d, m.dienstarten, m.standorte, m.begruendungen);
    });
  }

  async begruenden(e: { benutzerId: string; dienstId: string; regel: string; text: string }): Promise<void> {
    const ctx = requireTenantContext();
    await this.db.withTenant(async (client) => {
      if (e.benutzerId !== ctx.benutzerId) {
        await this.verlange("team-sehen", "Begründungen zur Arbeitszeit anderer");
        await this.darfSehen(client, e.benutzerId);
      }
      const { rows } = await client.query("SELECT 1 FROM arbeitszeit_eintrag WHERE dienst_id = $1 AND benutzer_id = $2 LIMIT 1", [e.dienstId, e.benutzerId]);
      if (!rows.length) throw new NotFoundException("Dienst nicht gefunden.");
      await client.query(
        "INSERT INTO arbeitszeit_begruendung (mandant_id, benutzer_id, dienst_id, regel, text, von) VALUES ($1, $2, $3, $4, $5, $6)",
        [ctx.mandantId, e.benutzerId, e.dienstId, e.regel, e.text.trim(), ctx.benutzerId]
      );
    });
  }

  // =========================================================================
  // Monatsabschluss
  // =========================================================================

  private lohnZeilen(regel: ArbeitszeitRegelwerkWerte, s: ArbeitszeitSummenDto): ArbeitszeitLohnZeileDto[] {
    const zeilen: ArbeitszeitLohnZeileDto[] = [
      { lohnart: regel.lohnarten.arbeit, bezeichnung: ARBEITSZEIT_LOHNART_LABEL.arbeit, minuten: s.vollarbeit },
      { lohnart: regel.lohnarten.bereitschaft, bezeichnung: ARBEITSZEIT_LOHNART_LABEL.bereitschaft, minuten: s.bereitschaftBewertet },
      { lohnart: regel.lohnarten.rufbereitschaft, bezeichnung: ARBEITSZEIT_LOHNART_LABEL.rufbereitschaft, minuten: s.rufbereitschaftBewertet },
      { lohnart: regel.lohnarten.abwesenheit, bezeichnung: ARBEITSZEIT_LOHNART_LABEL.abwesenheit, minuten: s.gutschrift },
    ];
    for (const z of regel.zuschlaege) {
      const min = s.zuschlaege.find((x) => x.art === z.art)?.minuten ?? 0;
      zeilen.push({ lohnart: z.lohnart, bezeichnung: `${ARBEITSZEIT_ZUSCHLAG_LABEL[z.art]} ${z.prozent} %`, minuten: min });
    }
    return zeilen.filter((z) => z.minuten > 0);
  }

  async bestaetigen(monat: string): Promise<ArbeitszeitMonatDto> {
    const ctx = requireTenantContext();
    await this.verlange("erfassen", "die Arbeitszeiterfassung");
    await this.db.withTenant(async (client) => {
      await this.sperre(client, ctx.benutzerId);
      if (monat >= heuteBerlin().slice(0, 7)) throw new BadRequestException("Ein Monat kann erst nach seinem Ende bestätigt werden.");
      const m = await this.berechneMonat(client, ctx.benutzerId, monat);
      if (!["offen", "zurueckgegeben", "ueberholt"].includes(m.abschluss.status)) throw new ConflictException("Dieser Monat ist schon bestätigt.");
      if (m.monatsDienste.some((d) => d.gueltig.some((g) => !g.ende))) throw new ConflictException("Ein Dienst in diesem Monat läuft noch.");
      await this.abschlussEintragen(client, ctx.benutzerId, monat, "bestaetigt", m, null);
    });
    return this.monat(monat);
  }

  async abzeichnen(monat: string, benutzerId: string): Promise<ArbeitszeitMonatDto> {
    const ctx = requireTenantContext();
    await this.verlange("abzeichnen", "das Abzeichnen von Monaten");
    if (benutzerId === ctx.benutzerId) throw new ForbiddenException("Den eigenen Monat zeichnet jemand anderes ab.");
    await this.db.withTenant(async (client) => {
      await this.darfSehen(client, benutzerId);
      await this.sperre(client, benutzerId);
      const m = await this.berechneMonat(client, benutzerId, monat);
      if (m.abschluss.status !== "bestaetigt") {
        throw new ConflictException(m.abschluss.status === "ueberholt" ? "Der Monat wurde nach der Bestätigung geändert und muss neu bestätigt werden." : "Der Monat ist nicht bestätigt.");
      }
      await this.abschlussEintragen(client, benutzerId, monat, "abgezeichnet", m, null);
    });
    return this.monat(monat, benutzerId);
  }

  async zurueckgeben(monat: string, benutzerId: string, notiz: string): Promise<ArbeitszeitMonatDto> {
    const ctx = requireTenantContext();
    await this.verlange("abzeichnen", "das Zurückgeben von Monaten");
    if (benutzerId === ctx.benutzerId) throw new ForbiddenException("Den eigenen Monat gibt jemand anderes zurück.");
    await this.db.withTenant(async (client) => {
      await this.darfSehen(client, benutzerId);
      await this.sperre(client, benutzerId);
      const m = await this.berechneMonat(client, benutzerId, monat);
      if (!["bestaetigt", "abgezeichnet", "ueberholt"].includes(m.abschluss.status)) throw new ConflictException("Der Monat ist nicht bestätigt.");
      await this.abschlussEintragen(client, benutzerId, monat, "zurueckgegeben", m, notiz.trim());
    });
    return this.monat(monat, benutzerId);
  }

  /**
   * Die Summen und Lohnzeilen werden mit dem Abschluss eingefroren: der
   * Lohnexport liest genau das, was abgezeichnet wurde -- nicht eine spaetere
   * Neuberechnung, die durch einen nachgetragenen Vertrag anders ausfallen kann.
   */
  private async abschlussEintragen(
    client: PoolClient,
    benutzerId: string,
    monat: string,
    schritt: "bestaetigt" | "abgezeichnet" | "zurueckgegeben",
    m: Awaited<ReturnType<ArbeitszeitService["berechneMonat"]>>,
    notiz: string | null
  ) {
    const ctx = requireTenantContext();
    const { rows } = await client.query("SELECT max(laufnummer) AS l FROM arbeitszeit_eintrag WHERE benutzer_id = $1", [benutzerId]);
    const summen = {
      summen: m.summen,
      lohn: this.lohnZeilen(m.fassung.werte, m.summen),
      personalnummer: m.vertrag?.personalnummer ?? null,
    };
    await client.query(
      `INSERT INTO arbeitszeit_monat (mandant_id, benutzer_id, monat, schritt, stand_laufnummer, summen, regelwerk_id, notiz, von)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [ctx.mandantId, benutzerId, monatsAnfang(monat), schritt, rows[0].l, JSON.stringify(summen), m.fassung.id, notiz, ctx.benutzerId]
    );
  }

  // =========================================================================
  // Lohnexport
  // =========================================================================

  async lohnVorschau(monat: string): Promise<ArbeitszeitLohnVorschauDto> {
    await this.verlange("lohnexport", "den Lohnexport");
    return this.db.withTenant((client) => this.lohnVorschauIntern(client, monat));
  }

  private async lohnVorschauIntern(client: PoolClient, monat: string): Promise<ArbeitszeitLohnVorschauDto> {
    const erster = monatsAnfang(monat);
    const letzter = monatsTage(monat).slice(-1)[0];
    // Alle mit Vertrag im Monat oder mit Arbeitszeit im Monat -- traegerweit,
    // nicht nach Team: das Lohnbuero rechnet fuer alle ab.
    const { rows: personen } = await client.query<{ id: string; name: string }>(
      `SELECT b.id, b.name FROM benutzer b
       WHERE EXISTS (SELECT 1 FROM mitarbeiter_vertrag v WHERE v.benutzer_id = b.id AND v.gilt_ab <= $1)
          OR EXISTS (SELECT 1 FROM arbeitszeit_eintrag e WHERE e.benutzer_id = b.id AND e.beginn >= $2 AND e.beginn < $3)
       ORDER BY b.name`,
      [letzter, new Date(berlinZuUtc(erster)), new Date(berlinZuUtc(tagePlus(letzter, 1)))]
    );
    const fassung = this.fassungAm(await this.ladeFassungen(client), letzter);
    const ergebnis: ArbeitszeitLohnPersonDto[] = [];
    for (const p of personen) {
      const m = await this.berechneMonat(client, p.id, monat);
      if (!m.monatsDienste.length && !(m.vertrag && m.vertrag.wochenminuten !== null)) continue;
      const probleme: string[] = [];
      const status = m.abschluss.status;
      let zeilen: ArbeitszeitLohnZeileDto[] = [];
      let personalnummer = m.vertrag?.personalnummer ?? null;
      if (status === "abgezeichnet") {
        const s = m.abschluss.letzte.summen;
        zeilen = s.lohn ?? [];
        personalnummer = s.personalnummer ?? personalnummer;
      } else {
        zeilen = this.lohnZeilen(m.fassung.werte, m.summen);
        probleme.push(status === "ueberholt" ? "nach der Bestätigung geändert, neu bestätigen und abzeichnen" : "noch nicht abgezeichnet");
      }
      if (!personalnummer) probleme.push("keine Personalnummer im Vertrag");
      for (const z of zeilen) if (!z.lohnart) probleme.push(`keine Lohnart für „${z.bezeichnung}“`);
      ergebnis.push({ benutzerId: p.id, name: p.name, personalnummer, status, zeilen, probleme });
    }
    const allgemein: string[] = [];
    const { rows: e } = await client.query("SELECT beraternummer, mandantennummer FROM arbeitszeit_einstellung");
    if (!e[0]?.beraternummer || !e[0]?.mandantennummer) allgemein.push("Berater- und Mandantennummer fehlen (nur für DATEV LODAS nötig).");
    if (!fassung.id) allgemein.push("Es gibt noch kein Regelwerk des Trägers, Lohnarten fehlen.");
    const { rows: frueher } = await client.query(
      `SELECT l.format, l.am, l.personen, b.name FROM arbeitszeit_lohnexport l JOIN benutzer b ON b.id = l.von WHERE l.monat = $1 ORDER BY l.am DESC`,
      [erster]
    );
    return {
      monat,
      personen: ergebnis,
      probleme: allgemein,
      frueher: frueher.map((r) => ({ format: r.format, vonName: r.name, am: r.am.toISOString(), personen: r.personen })),
    };
  }

  /**
   * Erzeugt die Datei. Exportiert werden nur Personen ohne Probleme
   * (abgezeichnet, Personalnummer, Lohnart je Zeile) -- lieber eine Person
   * fehlt sichtbar in der Vorschau, als dass das Lohnbuero falsche oder
   * unfertige Stunden abrechnet.
   */
  async lohnExport(monat: string, format: "lodas" | "csv"): Promise<{ dateiname: string; inhalt: Buffer; mime: string }> {
    const ctx = requireTenantContext();
    await this.verlange("lohnexport", "den Lohnexport");
    return this.db.withTenant(async (client) => {
      const v = await this.lohnVorschauIntern(client, monat);
      const bereit = v.personen.filter((p) => p.probleme.length === 0);
      if (!bereit.length) throw new BadRequestException("Kein Monat ist vollständig abgezeichnet und exportbereit.");
      const { rows: e } = await client.query("SELECT beraternummer, mandantennummer FROM arbeitszeit_einstellung");
      let inhalt: Buffer;
      if (format === "lodas") {
        if (!e[0]?.beraternummer || !e[0]?.mandantennummer) throw new BadRequestException("Für DATEV LODAS fehlen Berater- und Mandantennummer.");
        inhalt = lodasDatei(monat, e[0].beraternummer, e[0].mandantennummer, bereit);
      } else {
        inhalt = csvDatei(monat, bereit);
      }
      const hash = createHash("sha256").update(inhalt).digest("hex");
      await client.query(
        "INSERT INTO arbeitszeit_lohnexport (mandant_id, monat, format, personen, datei_hash, von) VALUES ($1, $2, $3, $4, $5, $6)",
        [ctx.mandantId, monatsAnfang(monat), format, bereit.length, hash, ctx.benutzerId]
      );
      return {
        dateiname: `arbeitszeit-${monat}-${format === "lodas" ? "lodas.txt" : "lohn.csv"}`,
        inhalt,
        mime: format === "lodas" ? "text/plain; charset=windows-1252" : "text/csv; charset=utf-8",
      };
    });
  }
}
