import { BadRequestException, ForbiddenException, Injectable } from "@nestjs/common";
import { z } from "zod";
import {
  ORGANIGRAMM_KACHEL_FELDER,
  ORGANIGRAMM_STANDARD_FELDER,
  type OrganigrammAnordnung,
  type OrganigrammAnsichtDto,
  type OrganigrammKachelFeld,
} from "@zimmerakte/shared";
import { DatabaseService } from "../database/database.service";
import { requireTenantContext } from "../common/tenant-context";
import { RechteService } from "../rechte/rechte.service";
import { AuditService } from "../audit/audit.service";

const FELDER = ORGANIGRAMM_KACHEL_FELDER.map((f) => f.feld) as [OrganigrammKachelFeld, ...OrganigrammKachelFeld[]];

export const felderSchema = z.strictObject({
  felder: z
    .array(z.enum(FELDER))
    .max(FELDER.length)
    .refine((v) => new Set(v).size === v.length, "Jede Angabe nur einmal."),
});

// Kartenschluessel genau so, wie baum.ts sie baut -- alles andere waere ein
// Eintrag, der nie eine Kachel trifft, oder der Versuch, Text in die
// Einstellung zu schmuggeln.
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const SCHLUESSEL = new RegExp(`^p:${UUID}(:(weiter|besetzung):${UUID})?$`);

// Grosszuegig, aber endlich: 1000 halbe Spalten sind 500 Kacheln
// nebeneinander, 200 Ebenen mehr als jedes Organigramm hat.
const platzSchema = z.strictObject({
  spalte: z.number().int().min(0).max(1000),
  zeile: z.number().int().min(0).max(200),
});

export const anordnungSchema = z.strictObject({
  plaetze: z
    .record(z.string().regex(SCHLUESSEL, "Unbekannte Kachel."), platzSchema)
    .refine((p) => Object.keys(p).length <= 2000, "Zu viele Kacheln.")
    .superRefine((plaetze, ctx) => {
      // Eine Kachel ist zwei halbe Spalten breit. Zwei Kacheln in derselben
      // Zeile mit weniger als zwei halben Spalten Abstand liegen
      // uebereinander -- dann waere eine davon nicht mehr anklickbar.
      const jeZeile = new Map<number, number[]>();
      for (const { spalte, zeile } of Object.values(plaetze)) {
        const liste = jeZeile.get(zeile) ?? [];
        liste.push(spalte);
        jeZeile.set(zeile, liste);
      }
      for (const [zeile, spalten] of jeZeile) {
        spalten.sort((a, b) => a - b);
        for (let i = 1; i < spalten.length; i++) {
          if (spalten[i] - spalten[i - 1] < 2) {
            ctx.addIssue({ code: "custom", message: `Zwei Kacheln liegen in Zeile ${zeile + 1} übereinander.` });
            return;
          }
        }
      }
    }),
});

/**
 * Was eine Kachel zeigt (je Person) und wo sie steht (je Traeger), siehe
 * migrations/0115. Eigener Service statt weiterer Methoden in
 * organigramm.service.ts: dort geht es um die Struktur, hier nur um die
 * Darstellung -- keine der Einstellungen aendert, wer wem unterstellt ist.
 */
@Injectable()
export class OrganigrammAnsichtService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService,
    private readonly audit: AuditService,
  ) {}

  async lesen(): Promise<OrganigrammAnsichtDto> {
    const { benutzerId } = requireTenantContext();
    const darfBearbeiten = await this.rechte.hatRecht("organigramm", "bearbeiten");
    return this.db.withTenant(async (client) => {
      const felder = await client.query<{ felder: OrganigrammKachelFeld[] }>(
        "SELECT felder FROM organigramm_kachel_felder WHERE benutzer_id = $1",
        [benutzerId],
      );
      const anordnung = await client.query<{ plaetze: OrganigrammAnordnung }>("SELECT plaetze FROM organigramm_anordnung");
      // Ein Feld, das es nach einer spaeteren Aenderung nicht mehr gibt,
      // faellt beim Lesen still heraus, statt die Kachel zu zerbrechen.
      const bekannt = new Set<string>(FELDER);
      return {
        felder: felder.rows[0] ? felder.rows[0].felder.filter((f) => bekannt.has(f)) : [...ORGANIGRAMM_STANDARD_FELDER],
        anordnung: anordnung.rows[0]?.plaetze ?? null,
        darfBearbeiten,
      };
    });
  }

  async felderSpeichern(body: unknown): Promise<OrganigrammAnsichtDto> {
    const geprueft = felderSchema.safeParse(body);
    if (!geprueft.success) throw new BadRequestException(geprueft.error.issues[0]?.message ?? "Ungültige Auswahl.");
    const { benutzerId, mandantId } = requireTenantContext();
    await this.db.withTenant((client) =>
      client.query(
        `INSERT INTO organigramm_kachel_felder (benutzer_id, mandant_id, felder) VALUES ($1, $2, $3)
         ON CONFLICT (benutzer_id) DO UPDATE SET felder = EXCLUDED.felder, aktualisiert_am = now()`,
        [benutzerId, mandantId, JSON.stringify(geprueft.data.felder)],
      ),
    );
    return this.lesen();
  }

  /**
   * Rollenpruefung hier neben dem SQL (CLAUDE.md), nicht nur am Controller:
   * die Anordnung gilt fuer alle im Traeger.
   */
  async anordnungSpeichern(body: unknown): Promise<OrganigrammAnsichtDto> {
    await this.verlangeBearbeiten();
    const geprueft = anordnungSchema.safeParse(body);
    if (!geprueft.success) throw new BadRequestException(geprueft.error.issues[0]?.message ?? "Ungültige Anordnung.");
    const { benutzerId, mandantId } = requireTenantContext();
    await this.db.withTenant(async (client) => {
      await client.query(
        `INSERT INTO organigramm_anordnung (mandant_id, plaetze, aktualisiert_von) VALUES ($1, $2, $3)
         ON CONFLICT (mandant_id) DO UPDATE
           SET plaetze = EXCLUDED.plaetze, aktualisiert_von = EXCLUDED.aktualisiert_von, aktualisiert_am = now()`,
        [mandantId, JSON.stringify(geprueft.data.plaetze), benutzerId],
      );
      await this.audit.protokollieren(client, {
        modul: "organigramm",
        aktion: "anordnung.speichern",
        objektTyp: "organigramm_anordnung",
        objektId: mandantId,
        vorher: null,
        nachher: { kacheln: Object.keys(geprueft.data.plaetze).length },
      });
    });
    return this.lesen();
  }

  async anordnungZuruecksetzen(): Promise<OrganigrammAnsichtDto> {
    await this.verlangeBearbeiten();
    const { mandantId } = requireTenantContext();
    await this.db.withTenant(async (client) => {
      const { rowCount } = await client.query("DELETE FROM organigramm_anordnung");
      if (rowCount) {
        await this.audit.protokollieren(client, {
          modul: "organigramm",
          aktion: "anordnung.zuruecksetzen",
          objektTyp: "organigramm_anordnung",
          objektId: mandantId,
          vorher: null,
          nachher: null,
        });
      }
    });
    return this.lesen();
  }

  private async verlangeBearbeiten() {
    if (!(await this.rechte.hatRecht("organigramm", "bearbeiten"))) {
      throw new ForbiddenException("Die Anordnung des Organigramms darf nur ändern, wer das Organigramm bearbeiten darf.");
    }
  }
}
