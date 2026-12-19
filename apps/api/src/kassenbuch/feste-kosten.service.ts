import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import type {
  FesteKostenBetragEingabe,
  FesteKostenDto,
  FesteKostenEingabe,
  FesteKostenPersonEingabe,
  FesteKostenVorschauDto,
  KlientFesteKostenDto,
} from "@zimmerakte/shared";
import { DatabaseService } from "../database/database.service";
import { requireTenantContext } from "../common/tenant-context";
import { isPgError } from "../common/pg-error";
import { ermittleErlaubteStandortIds, klientIstErlaubt, klientStandortBedingung } from "../common/standort-restriction";
import { RechteService } from "../rechte/rechte.service";
import { AuditService } from "../audit/audit.service";
import { heuteIso, monatName, regelnLesen, umbuchungSchluessel } from "./kassenbuch-regeln-lesen";
import { festeKostenStammLesen, monatsAbzuegeLesen, personEintraegeLesen, type FesteKostenStamm } from "./feste-kosten-lesen";

const UNIQUE_VIOLATION = "23505";

function monatPlus(monat: string, n: number): string {
  const [j, m] = monat.split("-").map(Number);
  const d = new Date(Date.UTC(j, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

/**
 * Feste Kosten (Migration 0116): was jeden Monat vom HZL abgezogen wird,
 * zentral beim Traeger, je Haus und je Person anpassbar. Schreiben nur mit
 * kassenbuch.feste-kosten (Dennis 19.12.2026: "jeder, der das Recht dafuer
 * zugewiesen bekommen hat"). Gebucht wird hier nichts -- die Abzuege laufen
 * ueber die bestehende Monatsumbuchung (kassenbuch-regeln.service).
 */
@Injectable()
export class FesteKostenService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService,
    private readonly audit: AuditService
  ) {}

  private async darfAendern(): Promise<boolean> {
    return this.rechte.hatRecht("kassenbuch", "feste-kosten");
  }

  private async verlangeRecht() {
    if (!(await this.darfAendern())) throw new ForbiddenException("Für feste Kosten fehlt die Berechtigung.");
  }

  private async sichtbareKlienten(client: PoolClient, benutzerId: string): Promise<string[]> {
    const erlaubt = await ermittleErlaubteStandortIds(client, benutzerId);
    const params: unknown[] = [];
    const { rows } = await client.query(
      `SELECT k.id FROM klient k WHERE k.archiviert_am IS NULL AND ${klientStandortBedingung(erlaubt, "k", params)}`,
      params
    );
    return rows.map((r) => r.id);
  }

  async liste(): Promise<FesteKostenDto[]> {
    const { benutzerId } = requireTenantContext();
    if (!(await this.rechte.hatRecht("kassenbuch", "ansehen")) && !(await this.darfAendern())) {
      throw new ForbiddenException("Für das Kassenbuch fehlt die Berechtigung.");
    }
    return this.db.withTenant(async (client) => {
      const stamm = await festeKostenStammLesen(client, true);
      if (stamm.positionen.length === 0) return [];
      const { rows: betraege } = await client.query(
        `SELECT fb.id, fb.feste_kosten_id, fb.standort_id, s.name AS standort_name, fb.gilt_ab::text AS ab, fb.art, fb.betrag_cent, fb.prozent_bp,
                b.name AS von, fb.angelegt_am
         FROM feste_kosten_betrag fb
         LEFT JOIN standort s ON s.id = fb.standort_id
         LEFT JOIN benutzer b ON b.id = fb.angelegt_von
         ORDER BY fb.standort_id NULLS FIRST, s.name, fb.gilt_ab DESC`
      );
      const monat = heuteIso().slice(0, 7);
      const klienten = await this.sichtbareKlienten(client, benutzerId);
      const regeln = await regelnLesen(client, { klientIds: klienten });
      const wirkung = await monatsAbzuegeLesen(client, klienten, monat, regeln, stamm);
      return stamm.positionen.map((p) => ({
        id: p.id,
        typId: p.typId,
        typBezeichnung: p.typBezeichnung,
        verwendung: p.verwendung,
        hauskontoBezeichnung: p.hauskontoBezeichnung,
        giltFuer: p.giltFuer,
        standortIds: [...p.standortIds],
        ohneRegel: p.ohneRegel,
        aktiv: p.aktiv,
        betraege: betraege
          .filter((b) => b.feste_kosten_id === p.id)
          .map((b) => ({
            id: b.id,
            standortId: b.standort_id,
            standortName: b.standort_name,
            giltAb: b.ab,
            art: b.art,
            betragCent: b.betrag_cent,
            prozentBp: b.prozent_bp,
            angelegtVonName: b.von,
            angelegtAm: b.angelegt_am,
          })),
        betroffen: [...wirkung.values()].filter((w) => w.positionen.some((x) => x.festeKostenId === p.id && x.wirkt)).length,
      }));
    });
  }

  private async typPruefen(client: PoolClient, typId: string) {
    const { rows } = await client.query("SELECT bezeichnung, aktiv, als_abzug, spartopf, hauskonto_art_id FROM kassenbuchung_typ WHERE id = $1", [typId]);
    const t = rows[0];
    if (!t) throw new NotFoundException("Buchungsart nicht gefunden.");
    // Wie in der Auszahlungsregel: nur Umbuchungen (einbehalten, ansparen) --
    // nur die lassen sich einmal im Monat ohne Bargeld und Unterschrift buchen.
    if (!t.aktiv || !t.als_abzug || !(t.spartopf === "ansparen" || t.hauskonto_art_id)) {
      throw new BadRequestException(`„${t.bezeichnung}“ ist nicht als Abzug wählbar (nur Arten zum Einbehalten oder Ansparen mit „In der Auszahlungsregel als Abzug wählbar“).`);
    }
  }

  private async haeuserSetzen(client: PoolClient, mandantId: string, id: string, e: Pick<FesteKostenEingabe, "giltFuer" | "standortIds">) {
    if (e.giltFuer === "haeuser" && e.standortIds.length === 0) throw new BadRequestException("Bitte mindestens ein Haus wählen.");
    await client.query("DELETE FROM feste_kosten_haus WHERE feste_kosten_id = $1", [id]);
    if (e.giltFuer !== "haeuser") return;
    const { rowCount } = await client.query("SELECT 1 FROM standort WHERE id = ANY($1)", [e.standortIds]);
    if (rowCount !== new Set(e.standortIds).size) throw new NotFoundException("Haus nicht gefunden.");
    await client.query(
      `INSERT INTO feste_kosten_haus (mandant_id, feste_kosten_id, standort_id) SELECT $1, $2, unnest($3::uuid[]) ON CONFLICT DO NOTHING`,
      [mandantId, id, e.standortIds]
    );
  }

  async anlegen(e: FesteKostenEingabe & { betrag: FesteKostenBetragEingabe }): Promise<FesteKostenDto[]> {
    const { mandantId, benutzerId } = requireTenantContext();
    await this.verlangeRecht();
    if (e.betrag.standortId !== null) throw new BadRequestException("Der erste Betrag gilt für den ganzen Träger. Abweichende Beträge je Haus kommen danach.");
    try {
      await this.db.withTenant(async (client) => {
        await this.typPruefen(client, e.typId);
        const { rows } = await client.query(
          `INSERT INTO feste_kosten (mandant_id, typ_id, gilt_fuer, ohne_regel, angelegt_von) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [mandantId, e.typId, e.giltFuer, e.ohneRegel, benutzerId]
        );
        await this.haeuserSetzen(client, mandantId, rows[0].id, e);
        await this.betragEinfuegen(client, mandantId, benutzerId, rows[0].id, e.betrag);
        await this.audit.protokollieren(client, { modul: "kassenbuch", aktion: "feste-kosten.angelegt", objektTyp: "feste_kosten", objektId: rows[0].id, nachher: e });
      });
    } catch (err) {
      if (isPgError(err) && err.code === UNIQUE_VIOLATION) throw new ConflictException("Für diese Buchungsart gibt es schon feste Kosten.");
      throw err;
    }
    return this.liste();
  }

  async aendern(id: string, e: Partial<Omit<FesteKostenEingabe, "typId">> & { aktiv?: boolean }): Promise<FesteKostenDto[]> {
    const { mandantId } = requireTenantContext();
    await this.verlangeRecht();
    await this.db.withTenant(async (client) => {
      const { rows } = await client.query("SELECT gilt_fuer FROM feste_kosten WHERE id = $1", [id]);
      if (!rows[0]) throw new NotFoundException("Feste Kosten nicht gefunden.");
      await client.query(
        "UPDATE feste_kosten SET gilt_fuer = COALESCE($2, gilt_fuer), ohne_regel = COALESCE($3, ohne_regel), aktiv = COALESCE($4, aktiv) WHERE id = $1",
        [id, e.giltFuer ?? null, e.ohneRegel ?? null, e.aktiv ?? null]
      );
      if (e.giltFuer !== undefined || e.standortIds !== undefined) {
        const { rows: h } = await client.query("SELECT standort_id FROM feste_kosten_haus WHERE feste_kosten_id = $1", [id]);
        await this.haeuserSetzen(client, mandantId, id, {
          giltFuer: e.giltFuer ?? rows[0].gilt_fuer,
          standortIds: e.standortIds ?? h.map((x) => x.standort_id),
        });
      }
      await this.audit.protokollieren(client, { modul: "kassenbuch", aktion: "feste-kosten.geaendert", objektTyp: "feste_kosten", objektId: id, nachher: e });
    });
    return this.liste();
  }

  private betragPruefen(e: { art: string; betragCent: number | null; prozentBp: number | null; giltAb: string }) {
    if (!e.giltAb.endsWith("-01")) throw new BadRequestException("Ein Betrag gilt immer ab dem Ersten eines Monats.");
    if (e.art === "euro" && (e.betragCent === null || e.prozentBp !== null)) throw new BadRequestException("Bitte einen Betrag in Euro angeben.");
    if (e.art === "prozent" && (e.prozentBp === null || e.betragCent !== null)) throw new BadRequestException("Bitte einen Prozentsatz angeben.");
  }

  /**
   * Nur ab dem laufenden Monat oder spaeter: ein vergangener Monat ist
   * womoeglich schon umgebucht, und das Kassenbuch aendert nichts rueckwirkend.
   */
  private abLaufendemMonat(giltAb: string) {
    if (giltAb.slice(0, 7) < heuteIso().slice(0, 7)) throw new BadRequestException("Ein neuer Betrag gilt frühestens ab dem laufenden Monat.");
  }

  private async betragEinfuegen(client: PoolClient, mandantId: string, benutzerId: string, id: string, e: FesteKostenBetragEingabe) {
    this.betragPruefen(e);
    this.abLaufendemMonat(e.giltAb);
    if (e.standortId) {
      const { rowCount } = await client.query("SELECT 1 FROM standort WHERE id = $1", [e.standortId]);
      if (!rowCount) throw new NotFoundException("Haus nicht gefunden.");
    }
    try {
      await client.query("SAVEPOINT betrag");
      await client.query(
        `INSERT INTO feste_kosten_betrag (mandant_id, feste_kosten_id, standort_id, gilt_ab, art, betrag_cent, prozent_bp, angelegt_von)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [mandantId, id, e.standortId, e.giltAb, e.art, e.betragCent, e.prozentBp, benutzerId]
      );
      await client.query("RELEASE SAVEPOINT betrag");
    } catch (err) {
      if (isPgError(err) && err.code === UNIQUE_VIOLATION) {
        await client.query("ROLLBACK TO SAVEPOINT betrag");
        throw new ConflictException("Ab diesem Monat gibt es schon einen Betrag. Bitte den späteren zuerst zurücknehmen.");
      }
      throw err;
    }
  }

  /** Was ein neuer Betrag bewirken wuerde -- gerechnet mit genau der Ableitung, die spaeter bucht. */
  private async wirkungMitBetrag(client: PoolClient, benutzerId: string, id: string, e: FesteKostenBetragEingabe): Promise<FesteKostenVorschauDto> {
    const stamm = await festeKostenStammLesen(client);
    const monat = e.giltAb.slice(0, 7);
    const neu: FesteKostenStamm = {
      positionen: stamm.positionen,
      betraege: [{ festeKostenId: id, standortId: e.standortId, giltAb: e.giltAb, art: e.art, betragCent: e.betragCent, prozentBp: e.prozentBp }, ...stamm.betraege],
    };
    const klienten = await this.sichtbareKlienten(client, benutzerId);
    const regeln = await regelnLesen(client, { klientIds: klienten });
    const wirkung = await monatsAbzuegeLesen(client, klienten, monat, regeln, neu);
    const { rows: namen } = await client.query("SELECT id, vorname, nachname FROM klient WHERE id = ANY($1)", [klienten]);
    const name = new Map(namen.map((n) => [n.id, `${n.vorname} ${n.nachname}`]));
    let betroffen = 0;
    let mitAbweichung = 0;
    const ohneRest: string[] = [];
    for (const [klientId, w] of wirkung) {
      const pos = w.positionen.find((x) => x.festeKostenId === id);
      if (!pos) continue;
      if (pos.person && pos.person.wirkung !== "standard") mitAbweichung++;
      // Ein Haus-Betrag betrifft nur dieses Haus; ein Traeger-Betrag nur
      // Personen ohne eigenen Haus-Betrag (standardBetrag waehlt das schon).
      const trifft = e.standortId === null ? pos.quelle === "traeger" : pos.quelle === "haus" && w.haus.standortId === e.standortId;
      if (pos.wirkt && trifft) {
        betroffen++;
        if (w.restCent !== null && w.restCent <= 0) ohneRest.push(name.get(klientId) ?? "?");
      }
    }
    return { monat, betroffen, ohneRest, mitAbweichung };
  }

  async betragVorschau(id: string, e: FesteKostenBetragEingabe): Promise<FesteKostenVorschauDto> {
    const { benutzerId } = requireTenantContext();
    await this.verlangeRecht();
    this.betragPruefen(e);
    return this.db.withTenant(async (client) => {
      const { rowCount } = await client.query("SELECT 1 FROM feste_kosten WHERE id = $1", [id]);
      if (!rowCount) throw new NotFoundException("Feste Kosten nicht gefunden.");
      return this.wirkungMitBetrag(client, benutzerId, id, e);
    });
  }

  async betragSetzen(id: string, e: FesteKostenBetragEingabe): Promise<FesteKostenDto[]> {
    const { mandantId, benutzerId } = requireTenantContext();
    await this.verlangeRecht();
    await this.db.withTenant(async (client) => {
      const { rowCount } = await client.query("SELECT 1 FROM feste_kosten WHERE id = $1", [id]);
      if (!rowCount) throw new NotFoundException("Feste Kosten nicht gefunden.");
      this.betragPruefen(e);
      const v = await this.wirkungMitBetrag(client, benutzerId, id, e);
      if (v.ohneRest.length) {
        throw new ConflictException(
          `Bei ${v.ohneRest.slice(0, 5).join(", ")}${v.ohneRest.length > 5 ? ` und ${v.ohneRest.length - 5} weiteren` : ""} bliebe ab ${monatName(v.monat)} nichts zum Auszahlen. Bitte dort zuerst die Auszahlungsregel anpassen.`
        );
      }
      await this.betragEinfuegen(client, mandantId, benutzerId, id, e);
      await this.audit.protokollieren(client, { modul: "kassenbuch", aktion: "feste-kosten.betrag", objektTyp: "feste_kosten", objektId: id, nachher: e });
    });
    return this.liste();
  }

  /** Nur ein Betrag, der noch nicht begonnen hat -- danach ist er womoeglich gebucht. */
  async betragZuruecknehmen(betragId: string): Promise<FesteKostenDto[]> {
    await this.verlangeRecht();
    await this.db.withTenant(async (client) => {
      const { rows } = await client.query("SELECT feste_kosten_id, gilt_ab::text AS ab FROM feste_kosten_betrag WHERE id = $1", [betragId]);
      if (!rows[0]) throw new NotFoundException("Betrag nicht gefunden.");
      if (rows[0].ab.slice(0, 7) <= heuteIso().slice(0, 7)) throw new BadRequestException("Ein Betrag, der schon gilt, bleibt. Für die Zukunft bitte einen neuen Betrag ab einem Monat setzen.");
      await client.query("DELETE FROM feste_kosten_betrag WHERE id = $1", [betragId]);
      await this.audit.protokollieren(client, { modul: "kassenbuch", aktion: "feste-kosten.betrag-zurueckgenommen", objektTyp: "feste_kosten", objektId: rows[0].feste_kosten_id, vorher: rows[0] });
    });
    return this.liste();
  }

  // -------------------------------------------------------------------------
  // Je Person
  // -------------------------------------------------------------------------

  private async klientSichtbar(client: PoolClient, benutzerId: string, klientId: string): Promise<boolean> {
    const { rowCount } = await client.query("SELECT 1 FROM klient WHERE id = $1", [klientId]);
    return !!rowCount && (await klientIstErlaubt(client, benutzerId, klientId));
  }

  /**
   * probeMonatsbetragCent: so rechnen, als gaelte in diesem Monat eine neue
   * Regel mit diesem Monatsbetrag (ohne eigene Abzuege) -- fuer die Rechnung
   * im Regel-Formular, mit genau der Ableitung, die spaeter bucht.
   */
  async klient(klientId: string, monat: string, probeMonatsbetragCent?: number): Promise<KlientFesteKostenDto> {
    const { benutzerId } = requireTenantContext();
    const darfAendern = await this.darfAendern();
    return this.db.withTenant(async (client) => {
      if (!(await this.klientSichtbar(client, benutzerId, klientId))) throw new NotFoundException("Klient nicht gefunden.");
      let regeln = await regelnLesen(client, { klientIds: [klientId] });
      if (probeMonatsbetragCent !== undefined) {
        regeln = [
          {
            id: "00000000-0000-0000-0000-000000000000",
            klientId,
            giltAb: `${monat}-01`,
            giltBis: null,
            monatsbetragCent: probeMonatsbetragCent,
            rhythmus: "monatlich",
            auszahlungstag: 1,
            abzugZeitpunkt: "monatsanfang",
            abzuege: [],
            restCent: probeMonatsbetragCent,
            angelegtVonName: null,
            angelegtAm: new Date().toISOString(),
            aufgehobenAm: null,
          },
        ];
      }
      const w = (await monatsAbzuegeLesen(client, [klientId], monat, regeln)).get(klientId)!;
      return {
        monat,
        standortName: w.haus.standortName,
        regelId: w.regel?.id ?? null,
        monatsbetragCent: w.regel?.monatsbetragCent ?? null,
        positionen: w.positionen,
        eintraege: (await personEintraegeLesen(client, [klientId])).get(klientId) ?? [],
        darfAendern,
      };
    });
  }

  async personEintragen(klientId: string, festeKostenId: string, e: FesteKostenPersonEingabe): Promise<KlientFesteKostenDto> {
    const { mandantId, benutzerId } = requireTenantContext();
    await this.verlangeRecht();
    if (!e.giltAb.endsWith("-01")) throw new BadRequestException("Eine Änderung gilt immer ab dem Ersten eines Monats.");
    this.abLaufendemMonat(e.giltAb);
    if (e.wirkung === "betrag") this.betragPruefen({ ...e, art: e.art ?? "" });
    else if (e.art !== null || e.betragCent !== null || e.prozentBp !== null) throw new BadRequestException("Ein Betrag gehört nur zu „anderer Betrag“.");
    const grund = e.grund?.trim() || null;
    if (e.wirkung !== "standard" && (!grund || grund.length < 3)) throw new BadRequestException("Bitte kurz begründen, warum es bei dieser Person anders ist.");
    await this.db.withTenant(async (client) => {
      if (!(await this.klientSichtbar(client, benutzerId, klientId))) throw new NotFoundException("Klient nicht gefunden.");
      const { rowCount } = await client.query("SELECT 1 FROM feste_kosten WHERE id = $1 AND aktiv", [festeKostenId]);
      if (!rowCount) throw new NotFoundException("Feste Kosten nicht gefunden.");
      // Ein Eintrag fuer denselben Monat ersetzt den vorigen. Das geht, solange
      // der Monat nicht umgebucht ist -- gebucht wird erst auf Klick, und was
      // gebucht ist, bleibt.
      const monat = e.giltAb.slice(0, 7);
      const { rows: gebucht } = await client.query("SELECT 1 FROM kassenbuchung WHERE idempotenz_schluessel = $1", [umbuchungSchluessel(klientId, monat)]);
      if (gebucht.length) {
        throw new ConflictException(`${monatName(monat)} ist schon umgebucht. Die Änderung kann frühestens ab ${monatName(monatPlus(monat, 1))} gelten.`);
      }
      await client.query("DELETE FROM feste_kosten_person WHERE feste_kosten_id = $1 AND klient_id = $2 AND gilt_ab = $3", [festeKostenId, klientId, e.giltAb]);
      await client.query(
        `INSERT INTO feste_kosten_person (mandant_id, feste_kosten_id, klient_id, gilt_ab, wirkung, art, betrag_cent, prozent_bp, grund, angelegt_von)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [mandantId, festeKostenId, klientId, e.giltAb, e.wirkung, e.art, e.betragCent, e.prozentBp, grund, benutzerId]
      );
      const regeln = await regelnLesen(client, { klientIds: [klientId] });
      const w = (await monatsAbzuegeLesen(client, [klientId], monat, regeln)).get(klientId)!;
      if (w.restCent !== null && w.restCent <= 0) {
        throw new ConflictException(`Ab ${monatName(monat)} bliebe nichts zum Auszahlen. Bitte den Betrag prüfen.`);
      }
      await this.audit.protokollieren(client, { modul: "kassenbuch", aktion: "feste-kosten.person", objektTyp: "klient", objektId: klientId, nachher: { festeKostenId, ...e } });
    });
    return this.klient(klientId, e.giltAb.slice(0, 7));
  }

  async personEintragZuruecknehmen(eintragId: string): Promise<KlientFesteKostenDto> {
    const { benutzerId } = requireTenantContext();
    await this.verlangeRecht();
    const klientId = await this.db.withTenant(async (client) => {
      const { rows } = await client.query("SELECT klient_id, gilt_ab::text AS ab FROM feste_kosten_person WHERE id = $1", [eintragId]);
      if (!rows[0] || !(await klientIstErlaubt(client, benutzerId, rows[0].klient_id))) throw new NotFoundException("Eintrag nicht gefunden.");
      if (rows[0].ab.slice(0, 7) <= heuteIso().slice(0, 7)) throw new BadRequestException("Ein Eintrag, der schon gilt, bleibt. Bitte einen neuen ab einem Monat anlegen.");
      await client.query("DELETE FROM feste_kosten_person WHERE id = $1", [eintragId]);
      await this.audit.protokollieren(client, { modul: "kassenbuch", aktion: "feste-kosten.person-zurueckgenommen", objektTyp: "klient", objektId: rows[0].klient_id });
      return rows[0].klient_id as string;
    });
    return this.klient(klientId, heuteIso().slice(0, 7));
  }
}
