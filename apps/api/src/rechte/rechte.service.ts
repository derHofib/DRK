import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { RechtHerkunft, SimulationZelleDto } from "@zimmerakte/shared";
import { DatabaseService } from "../database/database.service";
import { requireTenantContext } from "../common/tenant-context";
import { istDelegierbar, istSensibel, RECHTE_REGISTRY } from "./registry";

interface AktivePosition {
  id: string;
  orgUnitId: string;
  /**
   * Sammelrang (Migration 0067): die Heimat-Einheit ist nur Platzhalter und
   * zaehlt NICHT als Anker, die Anker kommen allein aus den Einheiten der
   * Besetzung -- sonst traefe z. B. "subtree" vom Traeger aus den ganzen
   * Mandanten.
   */
  istSammelrang: boolean;
  /**
   * Zusaetzliche Organisationseinheiten einer Linienposition (Migration
   * 0047, org_position_weitere_einheit -- z.B. eine Einrichtungsleitung mit
   * zwei Einrichtungen) UND die Einheiten der einzelnen Besetzung (Migration
   * 0066, org_position_besetzung_einheit -- die Standorte einer Person auf
   * einer geteilten Rang-Position). Die zweite Quelle gilt nur fuer die
   * Besetzung dieser Person, nie fuer andere auf derselben Position.
   * Fuer Stabsstellen immer leer: deren Scope kommt ausschliesslich aus
   * org_position_stabsstelle_scope, s. orgUnitIdsFuerScope().
   */
  weitereOrgUnitIds: string[];
  typ: "linie" | "stabsstelle";
  accountTypId: string;
  istVollzugriff: boolean;
}

/**
 * Ergebnis EINER Position fuer EIN (modul,aktion)-Paar, bereits in
 * Org-Unit-Mengen aufgeloest. "eigenerGrant" ist true, sobald die Position
 * ueberhaupt ein erlaubt=true liefert -- auch bei Scopes wie "own"/
 * "assigned", die keine Org-Unit-Menge erzeugen (siehe
 * ermittleErlaubteOrgUnitIds-Kommentar unten).
 */
interface PositionsErgebnis {
  erlaubteOrgUnitIds: Set<string>;
  verboteneOrgUnitIds: Set<string>;
  eigenerGrant: boolean;
}

function leeresErgebnis(): PositionsErgebnis {
  return { erlaubteOrgUnitIds: new Set(), verboteneOrgUnitIds: new Set(), eigenerGrant: false };
}

function vereinigen(a: PositionsErgebnis, b: PositionsErgebnis): PositionsErgebnis {
  return {
    erlaubteOrgUnitIds: new Set([...a.erlaubteOrgUnitIds, ...b.erlaubteOrgUnitIds]),
    verboteneOrgUnitIds: new Set([...a.verboteneOrgUnitIds, ...b.verboteneOrgUnitIds]),
    eigenerGrant: a.eigenerGrant || b.eigenerGrant,
  };
}

/**
 * Zentrale Rechte-Engine (siehe Organigramm-Plan, Abschnitt
 * "Rechte-Engine"). Noch nicht verdrahtet -- kein bestehender Service ruft
 * das hier auf, kein Guard haengt daran. Der Auflösungsalgorithmus ist
 * absichtlich als eigenstaendige, dokumentierte Schrittfolge geschrieben
 * (nicht als eine grosse SQL-Abfrage), weil die Deny-pro-Scope- und
 * Vertretungs-Logik sonst nicht nachvollziehbar waere.
 */
@Injectable()
export class RechteService {
  constructor(private readonly db: DatabaseService) {}

  /** Ja/Nein-Pruefung, unabhaengig vom Scope. */
  async hatRecht(modul: string, aktion: string): Promise<boolean> {
    const ctx = requireTenantContext();
    return this.db.withTenant(async (client) => {
      if (await this.istVollzugriff(client, ctx.benutzerId)) return true;

      const eigenes = await this.aufloesen(client, ctx.benutzerId, modul, aktion);
      if (eigenes.eigenerGrant) return true;
      // "Anzeigen als" zeigt den Account-Typ, nicht die eigene Vertretung.
      if (ctx.anzeigenAlsAccountTypId) return false;

      const delegiertes = await this.delegierteAufloesung(client, ctx.benutzerId, modul, aktion);
      return delegiertes?.eigenerGrant ?? false;
    });
  }

  /**
   * Wirft 403, wenn das Recht fehlt. Bewusst VOR withTenant() der Aufrufer
   * aufrufen: hatRecht() oeffnet eine eigene Verbindung.
   */
  async verlange(modul: string, aktion: string, meldung: string): Promise<void> {
    if (!(await this.hatRecht(modul, aktion))) throw new ForbiddenException(meldung);
  }

  /**
   * Liefert entweder das Sentinel "alle" (Geschaeftsfuehrung-Wildcard,
   * kurzgeschlossen -- siehe istVollzugriff) oder die konkrete Liste
   * erlaubter org_unit-Ids. Eine Position mit Scope "tenant" wird NICHT
   * zum Sentinel, sondern zur konkreten Liste aller org_unit-Ids des
   * Mandanten aufgeloest -- nur so kann ein Deny einer anderen Position
   * sie noch einschraenken ("Deny gewinnt pro Org-Unit", nicht pro
   * Mitarbeiter). Das Sentinel ist ausschliesslich fuer den echten
   * Wildcard-Kurzschluss reserviert, der per Definition von keinem Deny
   * eingeschraenkt wird (siehe Organigramm-Plan, "Geschaeftsfuehrung").
   *
   * Scopes "own" und "assigned" erzeugen keine Org-Unit-Menge (das sind
   * objekt- bzw. personenbezogene Scopes, keine Organisationseinheiten) --
   * ein Aufrufer, der nach einem dieser Scopes filtern will, muss das
   * gesondert behandeln (z.B. "nur eigene Aufgaben" bleibt eine
   * eigenstaendige WHERE-Bedingung im jeweiligen Service, kein Org-Unit-Filter).
   */
  async ermittleErlaubteOrgUnitIds(modul: string, aktion: string): Promise<string[] | "alle"> {
    const ctx = requireTenantContext();
    return this.db.withTenant(async (client) => {
      if (await this.istVollzugriff(client, ctx.benutzerId)) return "alle";

      const eigenes = await this.aufloesen(client, ctx.benutzerId, modul, aktion);
      const delegiertes = ctx.anzeigenAlsAccountTypId ? null : await this.delegierteAufloesung(client, ctx.benutzerId, modul, aktion);
      const vereint = delegiertes ? vereinigen(eigenes, delegiertes) : eigenes;

      // Deny gewinnt: das eigene Verbot zieht IMMER ab, auch wenn eine
      // Delegation dort erlauben wuerde (die Delegation fuegt Rechte
      // hinzu, hebt aber kein eigenes Verbot auf).
      const ergebnis = new Set(vereint.erlaubteOrgUnitIds);
      for (const id of eigenes.verboteneOrgUnitIds) ergebnis.delete(id);
      if (delegiertes) for (const id of delegiertes.verboteneOrgUnitIds) ergebnis.delete(id);

      return [...ergebnis];
    });
  }

  /**
   * Oeffentlich, weil auch benutzer.service.ts::standorteSetzen() sie
   * braucht (Vollzugriff-Schutz: eine standortbeschraenkte Person darf
   * keinem Vollzugriff-Account die Standort-Zuweisung aendern).
   */
  async istVollzugriff(client: import("pg").PoolClient, benutzerId: string): Promise<boolean> {
    const simuliert = this.anzeigenAlsFuer(benutzerId);
    if (simuliert) {
      const { rows } = await client.query<{ ist_vollzugriff: boolean }>("SELECT ist_vollzugriff FROM account_typ WHERE id = $1", [simuliert]);
      return rows[0]?.ist_vollzugriff ?? false;
    }
    const { rows } = await client.query(
      `SELECT 1
       FROM org_position_besetzung b
       JOIN org_position p ON p.id = b.position_id
       JOIN account_typ a ON a.id = p.account_typ_id
       WHERE b.benutzer_id = $1 AND p.aktiv AND a.ist_vollzugriff
         AND b.gueltig_ab <= CURRENT_DATE
         AND (b.gueltig_bis IS NULL OR b.gueltig_bis >= CURRENT_DATE)
       LIMIT 1`,
      [benutzerId]
    );
    return rows.length > 0;
  }

  /**
   * Hat eine BELIEBIGE Person (nicht nur die anfragende) das Recht, eigen
   * oder aus einer laufenden Vertretung? Fuer Schutzpruefungen am Zielkonto
   * (benutzer.service.ts::verlangeZugangVerwaltbar): wer ein Konto mit
   * "Rechte verwalten" uebernimmt, kann sich jedes Recht geben -- auch ein
   * nur vertretungsweise gehaltenes Recht ist dafuer ein Weg.
   */
  async hatRechtFuer(client: import("pg").PoolClient, benutzerId: string, modul: string, aktion: string): Promise<boolean> {
    if (await this.istVollzugriff(client, benutzerId)) return true;
    if ((await this.aufloesen(client, benutzerId, modul, aktion)).eigenerGrant) return true;
    if (this.anzeigenAlsFuer(benutzerId)) return false;
    return (await this.delegierteAufloesung(client, benutzerId, modul, aktion))?.eigenerGrant ?? false;
  }

  /**
   * Account-Typ des Modus "Anzeigen als", aber nur fuer die anfragende
   * Person selbst -- fragt der Code nach einer anderen Person (Vertretung,
   * Vollzugriff-Schutz eines Ziels), gelten deren echte Rechte.
   */
  private anzeigenAlsFuer(benutzerId: string): string | undefined {
    const ctx = requireTenantContext();
    return ctx.anzeigenAlsAccountTypId && ctx.benutzerId === benutzerId ? ctx.anzeigenAlsAccountTypId : undefined;
  }

  private async aktivePositionen(client: import("pg").PoolClient, benutzerId: string): Promise<AktivePosition[]> {
    const echte = await this.echteAktivePositionen(client, benutzerId);
    const simuliert = this.anzeigenAlsFuer(benutzerId);
    if (!simuliert) return echte;
    // "Anzeigen als": derselbe Platz im Organigramm (die Anker bleiben die
    // eigenen), aber der gewaehlte Account-Typ. Die Position-Id wird
    // geleert, damit weder Overrides noch Stabsstellen-Scopes der echten
    // Position mitwirken -- gezeigt wird der Typ, nicht die Person.
    return echte.map((p) => ({ ...p, id: "00000000-0000-0000-0000-000000000000", typ: "linie" as const, accountTypId: simuliert, istVollzugriff: false }));
  }

  private async echteAktivePositionen(client: import("pg").PoolClient, benutzerId: string): Promise<AktivePosition[]> {
    const { rows } = await client.query(
      `SELECT p.id, p.org_unit_id, p.typ, p.account_typ_id, p.ist_sammelrang, a.ist_vollzugriff,
              COALESCE(
                (SELECT array_agg(w.org_unit_id) FROM org_position_weitere_einheit w WHERE w.position_id = p.id),
                '{}'
              ) || COALESCE(
                (SELECT array_agg(e.org_unit_id) FROM org_position_besetzung_einheit e WHERE e.besetzung_id = b.id),
                '{}'
              ) AS weitere_org_unit_ids
       FROM org_position_besetzung b
       JOIN org_position p ON p.id = b.position_id
       JOIN account_typ a ON a.id = p.account_typ_id
       WHERE b.benutzer_id = $1 AND p.aktiv
         AND b.gueltig_ab <= CURRENT_DATE
         AND (b.gueltig_bis IS NULL OR b.gueltig_bis >= CURRENT_DATE)`,
      [benutzerId]
    );
    return rows.map((r) => ({
      id: r.id,
      orgUnitId: r.org_unit_id,
      istSammelrang: r.ist_sammelrang,
      weitereOrgUnitIds: r.weitere_org_unit_ids,
      typ: r.typ,
      accountTypId: r.account_typ_id,
      istVollzugriff: r.ist_vollzugriff,
    }));
  }

  /**
   * Eigene (nicht delegierte) Rechte eines Benutzers fuer (modul,aktion),
   * ueber alle seine aktiven Positionen vereinigt. Setzt NICHT voraus,
   * dass der Benutzer der aktuelle Request-Benutzer ist -- wird auch
   * benutzt, um die Rechte des Vertretenen bei einer Delegation
   * aufzuloesen (siehe delegierteAufloesung).
   */
  private async aufloesen(
    client: import("pg").PoolClient,
    benutzerId: string,
    modul: string,
    aktion: string
  ): Promise<PositionsErgebnis> {
    const positionen = await this.aktivePositionen(client, benutzerId);
    let ergebnis = leeresErgebnis();
    for (const position of positionen) {
      const grant = await this.positionsGrant(client, position, modul, aktion);
      if (!grant) continue;
      ergebnis = vereinigen(ergebnis, grant);
    }
    return ergebnis;
  }

  /**
   * Account-Typ-Default fuer (modul,aktion), von einem Positions-Override
   * komplett ersetzt, falls vorhanden (nicht additiv -- ein Override
   * ersetzt erlaubt UND scope, siehe Organigramm-Plan). Liefert null, wenn
   * weder ein Default noch ein Override existiert (impliziter Deny --
   * traegt bewusst NICHT zur Verbotsmenge bei, siehe PositionsErgebnis-Kommentar
   * oben: das ist Abwesenheit einer Erlaubnis, kein aktives Verbot).
   *
   * Extrahiert aus positionsGrant() (Organigramm-Plan Schritt 7/UI, fünfter
   * Teilschritt "Anzeigen als…"): die Simulation braucht genau diese rohe
   * Override/Default-Entscheidung samt Herkunft, OHNE die anschliessende
   * Org-Unit-Aufloesung -- eine simulierte Zelle zeigt "Override" oder
   * "Account-Typ", nicht Mengen von Org-Unit-Ids.
   */
  private async positionsGrantRoh(
    client: import("pg").PoolClient,
    position: AktivePosition,
    modul: string,
    aktion: string
  ): Promise<{ erlaubt: boolean; scope: string; herkunft: "override" | "account-typ-default" } | null> {
    const { rows: overrideRows } = await client.query(
      `SELECT erlaubt, scope FROM org_position_recht_override
       WHERE position_id = $1 AND modul = $2 AND aktion = $3`,
      [position.id, modul, aktion]
    );
    if (overrideRows.length > 0) {
      return { erlaubt: overrideRows[0].erlaubt, scope: overrideRows[0].scope, herkunft: "override" };
    }
    const { rows: defaultRows } = await client.query(
      `SELECT erlaubt, scope FROM account_typ_recht
       WHERE account_typ_id = $1 AND modul = $2 AND aktion = $3`,
      [position.accountTypId, modul, aktion]
    );
    if (defaultRows.length === 0) return null;
    return { erlaubt: defaultRows[0].erlaubt, scope: defaultRows[0].scope, herkunft: "account-typ-default" };
  }

  private async positionsGrant(
    client: import("pg").PoolClient,
    position: AktivePosition,
    modul: string,
    aktion: string
  ): Promise<PositionsErgebnis | null> {
    const roh = await this.positionsGrantRoh(client, position, modul, aktion);
    if (!roh) return null;

    const orgUnitIds = await this.orgUnitIdsFuerScope(client, position, roh.scope);
    const ergebnis = leeresErgebnis();
    ergebnis.eigenerGrant = roh.erlaubt;
    if (orgUnitIds !== null) {
      if (roh.erlaubt) orgUnitIds.forEach((id) => ergebnis.erlaubteOrgUnitIds.add(id));
      else orgUnitIds.forEach((id) => ergebnis.verboteneOrgUnitIds.add(id));
    }
    return ergebnis;
  }

  /**
   * Loest einen Scope-Wert zu einer Menge von org_unit-Ids auf.
   * null = kein Org-Unit-bezogener Scope (own/assigned).
   *
   * Stabsstellen (typ=stabsstelle) ignorieren den gespeicherten Scope-Wert
   * komplett -- ihr Zugriff kommt immer aus org_position_stabsstelle_scope,
   * nie aus der hierarchischen Scope-Vokabular, die nur fuer Linienpositionen
   * sinnvoll ist (siehe Organigramm-Plan: "Stabsstellen erben keinen
   * Subtree-Scope... haben explizit konfigurierte Scopes").
   *
   * Eine Linienposition hat seit Migration 0047 nicht mehr zwangslaeufig nur
   * EINE Organisationseinheit -- "Anker" ist deshalb die eigene org_unit_id
   * PLUS alle weiteren Einheiten (org_position_weitere_einheit, z.B. eine
   * Einrichtungsleitung mit zwei Einrichtungen). Jeder hierarchische Scope
   * (team/wohngruppe/subtree/einrichtung/bereich) wird JE Anker einzeln
   * aufgeloest und die Ergebnisse vereinigt -- "tenant" bleibt ankerunabhaengig
   * (gilt ohnehin fuer den ganzen Mandanten).
   */
  private async orgUnitIdsFuerScope(
    client: import("pg").PoolClient,
    position: AktivePosition,
    scope: string
  ): Promise<string[] | null> {
    if (position.typ === "stabsstelle") {
      const { rows } = await client.query(
        `SELECT DISTINCT c.descendant_id
         FROM org_position_stabsstelle_scope s
         JOIN org_unit_closure c ON c.ancestor_id = s.org_unit_id
         WHERE s.position_id = $1`,
        [position.id]
      );
      return rows.map((r) => r.descendant_id);
    }

    const anker = position.istSammelrang ? [...position.weitereOrgUnitIds] : [position.orgUnitId, ...position.weitereOrgUnitIds];

    switch (scope) {
      case "own":
      case "assigned":
        return null;
      case "team":
      case "wohngruppe":
        return anker;
      case "subtree": {
        const { rows } = await client.query(
          `SELECT DISTINCT descendant_id FROM org_unit_closure WHERE ancestor_id = ANY($1)`,
          [anker]
        );
        return rows.map((r) => r.descendant_id);
      }
      case "einrichtung":
      case "bereich": {
        const { rows } = await client.query(
          `SELECT DISTINCT ON (c.descendant_id) ou.id
           FROM org_unit_closure c
           JOIN org_unit ou ON ou.id = c.ancestor_id
           WHERE c.descendant_id = ANY($1) AND ou.typ = $2
           ORDER BY c.descendant_id, c.depth ASC`,
          [anker, scope]
        );
        return rows.map((r) => r.id);
      }
      case "tenant": {
        const ctx = requireTenantContext();
        const { rows } = await client.query(`SELECT id FROM org_unit WHERE mandant_id = $1`, [ctx.mandantId]);
        return rows.map((r) => r.id);
      }
      default:
        return null;
    }
  }

  /**
   * Vertretung: nie rekursiv (loest die Rechte des Vertretenen IMMER ueber
   * aufloesen() -- also ausschliesslich aus dessen eigenen Positionen --
   * auf, nie ueber eine zweite eingehende Delegation). Das schliesst
   * Kettenvertretung strukturell aus, nicht nur per Regel.
   *
   * Ergebnis wird spaeter MIT den eigenen Rechten des Vertreters vereinigt
   * (siehe hatRecht/ermittleErlaubteOrgUnitIds) -- "Vertreter behaelt seine
   * eigenen Rechte, die Delegation wird addiert".
   */
  private async delegierteAufloesung(
    client: import("pg").PoolClient,
    vertreterBenutzerId: string,
    modul: string,
    aktion: string
  ): Promise<PositionsErgebnis | null> {
    if (!istDelegierbar(modul, aktion)) return null;

    const { rows } = await client.query(
      `SELECT id, vertretener_benutzer_id, umfang, sensible_rechte_eingeschlossen
       FROM delegation
       WHERE vertreter_benutzer_id = $1 AND status <> 'widerrufen'
         AND von <= CURRENT_DATE AND bis >= CURRENT_DATE`,
      [vertreterBenutzerId]
    );
    if (rows.length === 0) return null;

    let ergebnis = leeresErgebnis();
    for (const delegation of rows) {
      if (istSensibel(modul, aktion) && !delegation.sensible_rechte_eingeschlossen) continue;
      if (delegation.umfang === "auswahl") {
        const { rows: rechtRows } = await client.query(
          `SELECT 1 FROM delegation_recht WHERE delegation_id = $1 AND modul = $2 AND aktion = $3`,
          [delegation.id, modul, aktion]
        );
        if (rechtRows.length === 0) continue;
      }
      const vertretenerErgebnis = await this.aufloesen(client, delegation.vertretener_benutzer_id, modul, aktion);
      ergebnis = vereinigen(ergebnis, vertretenerErgebnis);
    }
    return ergebnis;
  }

  /**
   * "Anzeigen als…" (Organigramm-Plan, Schritt 7/UI, fünfter Teilschritt):
   * rein lesend, KEINE Mutation -- im Unterschied zu hatRecht()/
   * ermittleErlaubteOrgUnitIds() wird hier nichts entschieden oder
   * durchgesetzt, nur offengelegt, WIE die Rechte-Engine für diesen
   * Benutzer JEDE Zeile der Registry gerade aufloesen würde, samt Herkunft
   * je Zelle. Deshalb zwei getrennte Pfade statt einer gemeinsamen Methode:
   * "für einen Benutzer" beantwortet "was gilt heute effektiv" (inklusive
   * Vertretung, exakt wie hatRecht()), "für eine Position"
   * (simuliereFuerPosition, unten) beantwortet die fachlich andere Frage
   * "was würde DIESE Position allein gewähren" -- unabhaengig davon, ob
   * und von wem sie überhaupt besetzt ist.
   */
  async simuliereFuerBenutzer(benutzerId: string): Promise<SimulationZelleDto[]> {
    return this.db.withTenant(async (client) => {
      if (await this.istVollzugriff(client, benutzerId)) {
        return RECHTE_REGISTRY.map((e) => ({
          modul: e.modul,
          aktion: e.aktion,
          erlaubt: true,
          herkunft: "vollzugriff" as const,
          scope: "tenant",
        }));
      }

      const positionen = await this.aktivePositionen(client, benutzerId);
      const zellen: SimulationZelleDto[] = [];
      for (const eintrag of RECHTE_REGISTRY) {
        // Erste Position mit erlaubt=true gewinnt sofort (die Herkunft einer
        // einzelnen erlaubenden Position ist eindeutig); ohne Treffer merkt
        // sich die Schleife trotzdem die letzte gefundene (sogar verbietende)
        // Herkunft, damit "kein-eintrag" wirklich nur bedeutet "keine
        // einzige Position hatte ueberhaupt eine Zeile dafuer".
        let treffer: { herkunft: RechtHerkunft; scope?: string; erlaubt: boolean } | null = null;
        for (const position of positionen) {
          const roh = await this.positionsGrantRoh(client, position, eintrag.modul, eintrag.aktion);
          if (!roh) continue;
          if (roh.erlaubt) {
            treffer = { herkunft: roh.herkunft, scope: roh.scope, erlaubt: true };
            break;
          }
          if (!treffer) treffer = { herkunft: roh.herkunft, scope: roh.scope, erlaubt: false };
        }

        if (!treffer || !treffer.erlaubt) {
          const delegiert = await this.delegierteAufloesung(client, benutzerId, eintrag.modul, eintrag.aktion);
          if (delegiert?.eigenerGrant) treffer = { herkunft: "delegation", erlaubt: true };
        }

        zellen.push({
          modul: eintrag.modul,
          aktion: eintrag.aktion,
          erlaubt: treffer?.erlaubt ?? false,
          herkunft: treffer?.herkunft ?? "kein-eintrag",
          scope: treffer?.scope,
        });
      }
      return zellen;
    });
  }

  /**
   * Zweiter Simulationspfad (siehe Kommentar bei simuliereFuerBenutzer):
   * "was würde diese Position allein gewähren", auch fuer eine noch gar
   * nicht besetzte Platzhalter-Position (istGeplant) -- das ist laut
   * Organigramm-Plan der Hauptanwendungsfall ("Platzhalter-Position anlegen
   * → Rechte konfigurieren → … → Rechte greifen sofort bei Zuweisung"), bei
   * dem eine Leitung VOR der ersten Besetzung prüfen will, ob die
   * konfigurierten Rechte stimmen. Filtert deshalb bewusst NICHT nach
   * `p.aktiv` -- anders als jeder andere Pfad der Rechte-Engine, der
   * ausschliesslich aktuell besetzte, aktive Positionen eines Benutzers
   * betrachtet.
   */
  async simuliereFuerPosition(positionId: string): Promise<SimulationZelleDto[]> {
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query(
        `SELECT p.id, p.org_unit_id, p.typ, p.account_typ_id, p.ist_sammelrang, a.ist_vollzugriff,
                COALESCE(
                  (SELECT array_agg(w.org_unit_id) FROM org_position_weitere_einheit w WHERE w.position_id = p.id),
                  '{}'
                ) AS weitere_org_unit_ids
         FROM org_position p JOIN account_typ a ON a.id = p.account_typ_id
         WHERE p.id = $1`,
        [positionId]
      );
      if (rows.length === 0) throw new NotFoundException("Position nicht gefunden.");
      const position: AktivePosition = {
        id: rows[0].id,
        orgUnitId: rows[0].org_unit_id,
        istSammelrang: rows[0].ist_sammelrang,
        weitereOrgUnitIds: rows[0].weitere_org_unit_ids,
        typ: rows[0].typ,
        accountTypId: rows[0].account_typ_id,
        istVollzugriff: rows[0].ist_vollzugriff,
      };

      if (position.istVollzugriff) {
        return RECHTE_REGISTRY.map((e) => ({
          modul: e.modul,
          aktion: e.aktion,
          erlaubt: true,
          herkunft: "vollzugriff" as const,
          scope: "tenant",
        }));
      }

      const zellen: SimulationZelleDto[] = [];
      for (const eintrag of RECHTE_REGISTRY) {
        const roh = await this.positionsGrantRoh(client, position, eintrag.modul, eintrag.aktion);
        zellen.push({
          modul: eintrag.modul,
          aktion: eintrag.aktion,
          erlaubt: roh?.erlaubt ?? false,
          herkunft: roh ? roh.herkunft : "kein-eintrag",
          scope: roh?.scope,
        });
      }
      return zellen;
    });
  }
}
