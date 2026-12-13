import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import {
  aemterAehnlich,
  amtSchluessel,
  amtTreffer as trefferFuer,
  type AmtAendernEingabe,
  type AmtArt,
  type AmtDoppelungDto,
  type AmtDto,
  type AmtEingabe,
  type AmtTrefferDto,
  type AmtZusammenfuehrenEingabe,
} from "@zimmerakte/shared";
import { DatabaseService } from "../database/database.service";
import { requireTenantContext } from "../common/tenant-context";
import { isPgError } from "../common/pg-error";
import { RechteService } from "../rechte/rechte.service";

const UNIQUE_VIOLATION = "23505";

interface AmtZeile {
  id: string;
  bezeichnung: string;
  art: AmtArt;
  adresse: string | null;
  telefon: string | null;
  email: string | null;
  ausgeblendet_am: string | null;
  schreibweisen: string[] | null;
  anzahl_klienten: number;
  anzahl_ku: number;
}

// Zaehlt ueber ALLE Klient:innen, auch archivierte: auch an ihnen haengt das
// Amt (Amtsnachfragen), und genau deshalb laesst es sich nicht loeschen.
const AUSWAHL = `
  SELECT a.id, a.bezeichnung, a.art, a.adresse, a.telefon, a.email, a.ausgeblendet_am,
    (SELECT array_agg(sw.schreibweise ORDER BY sw.schreibweise) FROM amt_schreibweise sw WHERE sw.amt_id = a.id) AS schreibweisen,
    (SELECT count(*)::int FROM klient k WHERE k.amt_id = a.id) AS anzahl_klienten,
    (SELECT count(*)::int FROM kostenuebernahme ko WHERE ko.amt_id = a.id) AS anzahl_ku
  FROM amt a
  WHERE a.zusammengefuehrt_in IS NULL`;

function zuDto(r: AmtZeile): AmtDto {
  return {
    id: r.id,
    bezeichnung: r.bezeichnung,
    art: r.art,
    adresse: r.adresse,
    telefon: r.telefon,
    email: r.email,
    ausgeblendet: r.ausgeblendet_am !== null,
    schreibweisen: r.schreibweisen ?? [],
    anzahlKlienten: r.anzahl_klienten,
    anzahlKostenuebernahmen: r.anzahl_ku,
  };
}

const leer = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

/**
 * Ämterliste (migrations/0102). Lesen darf jede:r -- der Dialog "Neue
 * Klient:in" braucht die Liste. Ein neues Amt anlegen darf, wer Klient:innen
 * anlegen darf (ein fehlendes Amt darf das Anlegen nicht blockieren); alles
 * andere verlangt klienten.aemter-verwalten. Die Pruefung steht hier neben
 * dem SQL (CLAUDE.md, Rollenpruefungen).
 */
@Injectable()
export class AmtService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService
  ) {}

  async liste(): Promise<AmtDto[]> {
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<AmtZeile>(`${AUSWAHL} ORDER BY lower(a.bezeichnung)`);
      return rows.map(zuDto);
    });
  }

  /**
   * Fuer die Nachfrage beim "Neu": gleiche Schreibweise, fruehere
   * Schreibweise oder vermutlich dasselbe Amt. Ausgeblendete zaehlen mit --
   * sonst entstuende genau die Dublette, die die Liste verhindern soll.
   */
  async aehnlich(name: string): Promise<AmtTrefferDto[]> {
    const alle = await this.liste();
    return trefferFuer(alle, name);
  }

  async anlegen(eingabe: AmtEingabe): Promise<AmtDto> {
    const ctx = requireTenantContext();
    const [anlegen, verwalten] = await Promise.all([
      this.rechte.hatRecht("klienten", "anlegen"),
      this.rechte.hatRecht("klienten", "aemter-verwalten"),
    ]);
    if (!anlegen && !verwalten) throw new ForbiddenException("Ämter anlegen darf, wer Klient:innen anlegen darf.");
    const bezeichnung = eingabe.bezeichnung.replace(/\s+/g, " ").trim();
    if (!amtSchluessel(bezeichnung)) throw new BadRequestException("Bitte eine Bezeichnung angeben.");
    try {
      return await this.db.withTenant(async (client) => {
        // Gleiche Schreibweise oder fruehere Schreibweise eines vorhandenen
        // Amts: kein zweites anlegen, sondern sagen, welches es schon gibt.
        // Der eindeutige Index faengt denselben Fall bei Gleichzeitigkeit ab.
        const vorhanden = trefferFuer(await this.alleIn(client), bezeichnung).find((t) => t.grund !== "aehnlich");
        if (vorhanden) throw new ConflictException(`Dieses Amt gibt es schon: „${vorhanden.amt.bezeichnung}“.`);
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO amt (mandant_id, bezeichnung, art, adresse, telefon, email, erstellt_von)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
          [ctx.mandantId, bezeichnung, eingabe.art, leer(eingabe.adresse), leer(eingabe.telefon), leer(eingabe.email), ctx.benutzerId]
        );
        return this.eines(client, rows[0].id);
      });
    } catch (err) {
      if (isPgError(err) && err.code === UNIQUE_VIOLATION) throw new ConflictException("Dieses Amt gibt es schon.");
      throw err;
    }
  }

  async aendern(id: string, patch: AmtAendernEingabe): Promise<AmtDto> {
    await this.verlangeVerwalten();
    try {
      return await this.db.withTenant(async (client) => {
        const { rows: alt } = await client.query<{ bezeichnung: string; mandant_id: string }>(
          "SELECT bezeichnung, mandant_id FROM amt WHERE id = $1 AND zusammengefuehrt_in IS NULL FOR UPDATE",
          [id]
        );
        if (alt.length === 0) throw new NotFoundException("Amt nicht gefunden.");
        const setzt: string[] = [];
        const werte: unknown[] = [id];
        const setze = (spalte: string, wert: unknown) => {
          werte.push(wert);
          setzt.push(`${spalte} = $${werte.length}`);
        };
        if (patch.bezeichnung !== undefined) {
          const neu = patch.bezeichnung.replace(/\s+/g, " ").trim();
          if (!amtSchluessel(neu)) throw new BadRequestException("Bitte eine Bezeichnung angeben.");
          if (neu !== alt[0].bezeichnung) {
            const anderes = trefferFuer(await this.alleIn(client), neu).find((t) => t.grund !== "aehnlich" && t.amt.id !== id);
            if (anderes) throw new ConflictException(`So heißt schon „${anderes.amt.bezeichnung}“. Bitte zusammenführen statt umbenennen.`);
            setze("bezeichnung", neu);
            // Die alte Bezeichnung bleibt suchbar (PDFs und Gedaechtnis der
            // Mitarbeitenden kennen sie noch).
            await client.query(
              "INSERT INTO amt_schreibweise (mandant_id, amt_id, schreibweise) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
              [alt[0].mandant_id, id, alt[0].bezeichnung]
            );
          }
        }
        if (patch.art !== undefined) setze("art", patch.art);
        if (patch.adresse !== undefined) setze("adresse", leer(patch.adresse));
        if (patch.telefon !== undefined) setze("telefon", leer(patch.telefon));
        if (patch.email !== undefined) setze("email", leer(patch.email));
        if (patch.ausgeblendet !== undefined) setzt.push(`ausgeblendet_am = ${patch.ausgeblendet ? "COALESCE(ausgeblendet_am, now())" : "NULL"}`);
        if (setzt.length > 0) await client.query(`UPDATE amt SET ${setzt.join(", ")} WHERE id = $1`, werte);
        return this.eines(client, id);
      });
    } catch (err) {
      if (isPgError(err) && err.code === UNIQUE_VIOLATION) throw new ConflictException("So heißt schon ein anderes Amt.");
      throw err;
    }
  }

  /** Paare, die vermutlich dasselbe Amt sind -- ohne die als "verschieden" vermerkten. */
  async doppelungen(): Promise<AmtDoppelungDto[]> {
    return this.db.withTenant(async (client) => {
      const alle = await this.alleIn(client);
      const { rows: verschieden } = await client.query<{ amt_a: string; amt_b: string }>("SELECT amt_a, amt_b FROM amt_paar_verschieden");
      const aus = new Set(verschieden.map((v) => `${v.amt_a}|${v.amt_b}`));
      const paare: AmtDoppelungDto[] = [];
      for (let i = 0; i < alle.length; i++) {
        for (let j = i + 1; j < alle.length; j++) {
          const [a, b] = alle[i].id < alle[j].id ? [alle[i], alle[j]] : [alle[j], alle[i]];
          if (aus.has(`${a.id}|${b.id}`)) continue;
          const namenA = [a.bezeichnung, ...a.schreibweisen];
          const namenB = [b.bezeichnung, ...b.schreibweisen];
          if (namenA.some((x) => namenB.some((y) => aemterAehnlich(x, y)))) {
            // Das meistbenutzte zuerst: es ist der naheliegende Kandidat zum Behalten.
            paare.push(a.anzahlKlienten + a.anzahlKostenuebernahmen >= b.anzahlKlienten + b.anzahlKostenuebernahmen ? { a, b } : { a: b, b: a });
          }
        }
      }
      return paare;
    });
  }

  async alsVerschiedenMerken(amtA: string, amtB: string): Promise<void> {
    const ctx = requireTenantContext();
    await this.verlangeVerwalten();
    if (amtA === amtB) throw new BadRequestException("Zwei verschiedene Ämter angeben.");
    const [a, b] = amtA < amtB ? [amtA, amtB] : [amtB, amtA];
    await this.db.withTenant(async (client) => {
      await client.query(
        `INSERT INTO amt_paar_verschieden (mandant_id, amt_a, amt_b, markiert_von) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
        [ctx.mandantId, a, b, ctx.benutzerId]
      );
    });
  }

  /**
   * Quelle geht im Ziel auf: Klient:innen und Kostenuebernahmen wechseln,
   * die Quelle bleibt als stillgelegte Zeile stehen und ihre Bezeichnung
   * wird fruehere Schreibweise des Ziels. Eine Transaktion -- halb
   * zusammengefuehrt waere schlimmer als gar nicht. Die Reihenfolge ist
   * wichtig: erst zusammengefuehrt_in setzen, denn die Trigger aus 0102
   * erlauben das Umhaengen einer Kostenuebernahme nur auf genau dieses Ziel
   * und vermerken es bei Klient:innen nicht als Zustaendigkeitswechsel.
   */
  async zusammenfuehren(eingabe: AmtZusammenfuehrenEingabe): Promise<AmtDto> {
    const ctx = requireTenantContext();
    await this.verlangeVerwalten();
    if (eingabe.quelleId === eingabe.zielId) throw new BadRequestException("Ein Amt lässt sich nicht mit sich selbst zusammenführen.");
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<{ id: string; mandant_id: string; bezeichnung: string; adresse: string | null; telefon: string | null; email: string | null }>(
        `SELECT id, mandant_id, bezeichnung, adresse, telefon, email FROM amt
         WHERE id = ANY($1::uuid[]) AND zusammengefuehrt_in IS NULL ORDER BY id FOR UPDATE`,
        [[eingabe.quelleId, eingabe.zielId]]
      );
      const quelle = rows.find((r) => r.id === eingabe.quelleId);
      const ziel = rows.find((r) => r.id === eingabe.zielId);
      if (!quelle || !ziel) throw new NotFoundException("Eines der beiden Ämter gibt es nicht (mehr).");

      await client.query(
        `UPDATE amt SET zusammengefuehrt_in = $2, zusammengefuehrt_am = now(), zusammengefuehrt_von = $3 WHERE id = $1`,
        [quelle.id, ziel.id, ctx.benutzerId]
      );
      await client.query("UPDATE klient SET amt_id = $2 WHERE amt_id = $1", [quelle.id, ziel.id]);
      await client.query("UPDATE kostenuebernahme SET amt_id = $2 WHERE amt_id = $1", [quelle.id, ziel.id]);
      // Aufnahme-Vorlagen (0103) zeigen sonst auf ein stillgelegtes Amt, das die Auswahl nicht mehr anbietet.
      await client.query("UPDATE klient_vorlage SET amt_id = $2 WHERE amt_id = $1", [quelle.id, ziel.id]);
      await client.query(
        `UPDATE amt_schreibweise SET amt_id = $2
         WHERE amt_id = $1 AND schreibweise NOT IN (SELECT schreibweise FROM amt_schreibweise WHERE amt_id = $2)`,
        [quelle.id, ziel.id]
      );
      if (quelle.bezeichnung !== ziel.bezeichnung) {
        await client.query(
          "INSERT INTO amt_schreibweise (mandant_id, amt_id, schreibweise) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
          [ziel.mandant_id, ziel.id, quelle.bezeichnung]
        );
      }
      // Kontakt: wo nur eines eine Angabe hat, wird sie uebernommen; wo
      // beide eine haben, gilt die Wahl (Standard: Ziel).
      const setzt: string[] = [];
      const werte: unknown[] = [ziel.id];
      for (const feld of ["adresse", "telefon", "email"] as const) {
        const nimmQuelle = quelle[feld] && (!ziel[feld] || eingabe.kontakt?.[feld] === "quelle");
        if (nimmQuelle) {
          werte.push(quelle[feld]);
          setzt.push(`${feld} = $${werte.length}`);
        }
      }
      if (setzt.length > 0) await client.query(`UPDATE amt SET ${setzt.join(", ")} WHERE id = $1`, werte);
      return this.eines(client, ziel.id);
    });
  }

  private async alleIn(client: PoolClient): Promise<AmtDto[]> {
    const { rows } = await client.query<AmtZeile>(AUSWAHL);
    return rows.map(zuDto);
  }

  private async eines(client: PoolClient, id: string): Promise<AmtDto> {
    const { rows } = await client.query<AmtZeile>(`${AUSWAHL} AND a.id = $1`, [id]);
    if (rows.length === 0) throw new NotFoundException("Amt nicht gefunden.");
    return zuDto(rows[0]);
  }

  private async verlangeVerwalten() {
    if (!(await this.rechte.hatRecht("klienten", "aemter-verwalten"))) {
      throw new ForbiddenException("Ämter pflegen und zusammenführen darf nur, wer das Recht „Ämter verwalten“ hat.");
    }
  }
}
