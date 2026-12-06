import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { EIGENER_BAUSTEIN_MAX_ZEICHEN, pruefeDefinition, type Baustein, type EigenerBausteinDto } from "@zimmerakte/shared";
import { DatabaseService } from "../database/database.service";
import { requireTenantContext } from "../common/tenant-context";
import { RechteService } from "../rechte/rechte.service";

interface Zeile {
  id: string;
  name: string;
  baustein: Baustein;
  angelegt_am: Date;
  angelegt_von_name: string | null;
}

const AUSWAHL = `
  SELECT e.id, e.name, e.baustein, e.angelegt_am, b.name AS angelegt_von_name
  FROM formular_baustein_eigen e LEFT JOIN benutzer b ON b.id = e.angelegt_von
`;

function dto(r: Zeile): EigenerBausteinDto {
  return {
    id: r.id,
    name: r.name,
    baustein: r.baustein,
    angelegtAm: new Date(r.angelegt_am).toISOString(),
    angelegtVonName: r.angelegt_von_name,
  };
}

/**
 * Eigene Bausteine (Konzept formular-editor-neu 3.6). Wer Formulare bauen darf,
 * darf auch Stuecke davon fuer den Traeger merken -- dasselbe Recht wie der
 * Formular-Editor, kein neues. Eingefuegt wird im Editor immer eine Kopie
 * mit freien Schluesseln; hier gibt es deshalb nichts, was ein Formular
 * veraendert.
 */
@Injectable()
export class FormularBausteinService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService
  ) {}

  private async brauche() {
    if (!(await this.rechte.hatRecht("protokolle", "formulare-verwalten"))) {
      throw new ForbiddenException("Keine Berechtigung, Formulare zu bearbeiten.");
    }
  }

  async liste(): Promise<EigenerBausteinDto[]> {
    await this.brauche();
    return this.db.withTenant(async (c) => {
      const { rows } = await c.query<Zeile>(`${AUSWAHL} ORDER BY lower(e.name), e.angelegt_am`);
      return rows.map(dto);
    });
  }

  async merken(name: string, baustein: Baustein): Promise<EigenerBausteinDto> {
    await this.brauche();
    // Dieselbe Pruefung wie beim Speichern eines Formulars: was hier
    // durchkommt, laesst sich in jedes Formular einsetzen, ohne dass dessen
    // Speichern danach scheitert (Schluessel werden beim Einfuegen ersetzt).
    const fehler = pruefeDefinition({ bausteine: [baustein] });
    if (fehler.length) throw new BadRequestException(fehler.join(" "));
    if (JSON.stringify(baustein).length > EIGENER_BAUSTEIN_MAX_ZEICHEN) {
      throw new BadRequestException("Der Baustein ist zu groß, um ihn zu merken.");
    }
    const { mandantId, benutzerId } = requireTenantContext();
    return this.db.withTenant(async (c) => {
      const { rows } = await c.query<{ id: string }>(
        "INSERT INTO formular_baustein_eigen (mandant_id, name, baustein, angelegt_von) VALUES ($1, $2, $3, $4) RETURNING id",
        [mandantId, name, JSON.stringify(baustein), benutzerId]
      );
      return this.laden(c, rows[0].id);
    });
  }

  async umbenennen(id: string, name: string): Promise<EigenerBausteinDto> {
    await this.brauche();
    return this.db.withTenant(async (c) => {
      const r = await c.query("UPDATE formular_baustein_eigen SET name = $2 WHERE id = $1", [id, name]);
      if (r.rowCount === 0) throw new NotFoundException("Baustein nicht gefunden.");
      return this.laden(c, id);
    });
  }

  async loeschen(id: string): Promise<void> {
    await this.brauche();
    await this.db.withTenant(async (c) => {
      const r = await c.query("DELETE FROM formular_baustein_eigen WHERE id = $1", [id]);
      if (r.rowCount === 0) throw new NotFoundException("Baustein nicht gefunden.");
    });
  }

  private async laden(c: import("pg").PoolClient, id: string): Promise<EigenerBausteinDto> {
    const { rows } = await c.query<Zeile>(`${AUSWAHL} WHERE e.id = $1`, [id]);
    if (!rows[0]) throw new NotFoundException("Baustein nicht gefunden.");
    return dto(rows[0]);
  }
}
