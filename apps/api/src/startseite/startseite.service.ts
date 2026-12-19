import { BadRequestException, ForbiddenException, Injectable } from "@nestjs/common";
import { PoolClient } from "pg";
import { z } from "zod";
import {
  AUSLASTUNG_DARSTELLUNGEN,
  DIAGRAMM_ARTEN,
  DIAGRAMM_KENNZAHLEN,
  KENNZAHLEN,
  diagrammAlsSumme,
  STANDARD_STARTSEITE,
  STARTSEITE_HOECHSTENS,
  WIDGET_TYPEN,
  WIDGETS,
  ZU_ERLEDIGEN_QUELLEN,
  type StartseiteDatenDto,
  type StartseiteDto,
  type StartseiteWidget,
  type StartseiteWidgetTyp,
  type WidgetEinstellungen,
} from "@zimmerakte/shared";
import { DiagrammService } from "./diagramm.service";
import { DatabaseService } from "../database/database.service";
import { requireTenantContext } from "../common/tenant-context";
import { ermittleErlaubteStandortIds, standortIstErlaubt } from "../common/standort-restriction";
import { RechteService } from "../rechte/rechte.service";
import { DashboardService } from "../dashboard/dashboard.service";

/** Halbe Rasterzeilen sind erlaubt (Ueberschriften sind 1,5 Zeilen hoch), Drittel nicht. */
const halbe = z.number().refine((n) => Number.isFinite(n) && Number.isInteger(n * 2), "nur ganze oder halbe Zeilen");

const einstellungenSchema = z.strictObject({
  titel: z.string().trim().max(60).optional(),
  standort: z
    .strictObject({
      modus: z.enum(["seite", "alle", "auswahl"]),
      ids: z.array(z.uuid()).max(30).optional(),
    })
    .optional(),
  schwelleTage: z.number().int().min(1).max(365).optional(),
  zeigen: z.array(z.enum(["bald", "ohne", "laufend"])).max(3).optional(),
  quellen: z.array(z.enum(ZU_ERLEDIGEN_QUELLEN as [string, ...string[]])).max(ZU_ERLEDIGEN_QUELLEN.length).optional(),
  zeitraum: z.enum(["heute", "morgen", "woche"]).optional(),
  zeilen: z.number().int().min(1).max(50).optional(),
  darstellung: z.enum(AUSLASTUNG_DARSTELLUNGEN as [string, ...string[]]).optional(),
  diagramm: z
    .strictObject({
      kennzahl: z.enum(DIAGRAMM_KENNZAHLEN as [string, ...string[]]),
      art: z.enum(DIAGRAMM_ARTEN as [string, ...string[]]),
      zeitraum: z.enum(["30t", "3m", "12m", "jahr"]).optional(),
      aufteilung: z.enum(["keine", "haus", "person", "amt"]).optional(),
      vorjahr: z.boolean().optional(),
      beschriftung: z.boolean().optional(),
    })
    .optional(),
});

/**
 * Prueft jede Instanz gegen das Widget-Verzeichnis: nur bekannte Typen, nur
 * Ausbaustufen, die es fuer den Typ gibt, nur Einstellungen, die der Typ
 * kennt. Ein Feld, das ein Typ nicht auswertet, wird abgelehnt statt
 * stillschweigend gespeichert -- sonst taucht es nach einer spaeteren
 * Erweiterung ploetzlich mit einem nie bewusst gewaehlten Wert auf.
 */
export const widgetSchema = z
  .strictObject({
    id: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/),
    typ: z.enum(WIDGET_TYPEN as [StartseiteWidgetTyp, ...StartseiteWidgetTyp[]]),
    x: z.number().int().min(0).max(11),
    y: halbe.pipe(z.number().min(0).max(2000)),
    w: z.number().int().min(1).max(12),
    h: halbe.pipe(z.number().min(1).max(60)),
    groesse: z.enum(["S", "M", "L"]).nullable(),
    handy: z.number().int().min(0).max(1000),
    einstellungen: einstellungenSchema,
  })
  .superRefine((w, ctx) => {
    const def = WIDGETS[w.typ];
    if (w.x + w.w > 12) ctx.addIssue({ code: "custom", message: "Widget ragt über den rechten Rand." });
    const hatStufen = Object.keys(def.groessen).length > 0;
    if (w.groesse === null ? hatStufen : !def.groessen[w.groesse]) {
      ctx.addIssue({ code: "custom", message: `Größe ${w.groesse ?? "ohne"} gibt es für ${def.label} nicht.` });
    }
    for (const k of Object.keys(w.einstellungen) as (keyof WidgetEinstellungen)[]) {
      if (!def.einstellungen.includes(k)) ctx.addIssue({ code: "custom", message: `${def.label} kennt die Einstellung „${k}“ nicht.` });
    }
    if (w.typ === "diagramm") {
      // Nur Kombinationen aus dem Katalog: eine Art, die nicht zu den Daten
      // passt (Verlauf als Ring), gibt es nicht, auch nicht per Anfrage.
      const d = w.einstellungen.diagramm;
      if (!d) {
        ctx.addIssue({ code: "custom", message: "Ein Diagramm braucht eine Kennzahl." });
        return;
      }
      const k = KENNZAHLEN[d.kennzahl as keyof typeof KENNZAHLEN];
      if (!k.arten.includes(d.art as never)) ctx.addIssue({ code: "custom", message: `${k.label} lässt sich nicht so darstellen.` });
      if (d.aufteilung && !k.aufteilungen.includes(d.aufteilung)) ctx.addIssue({ code: "custom", message: `${k.label} lässt sich nicht so aufteilen.` });
      const verlauf = k.form(d.art as never) === "verlauf";
      if ((d.art === "zahl" || d.art === "tacho") && (d.aufteilung ?? k.aufteilungen[0]) !== "keine") {
        ctx.addIssue({ code: "custom", message: "Zahl und Tacho zeigen eine Summe und lassen sich nicht aufteilen." });
      }
      if (d.zeitraum && !verlauf) ctx.addIssue({ code: "custom", message: "Ein Stand von heute hat keinen Zeitraum." });
      if (d.vorjahr && (!verlauf || (d.aufteilung ?? k.aufteilungen[0]) !== "keine")) {
        ctx.addIssue({ code: "custom", message: "Den Vorjahresvergleich gibt es nur bei einem Verlauf ohne Aufteilung." });
      }
    }
  });

export const speichernSchema = z.strictObject({
  widgets: z.array(widgetSchema).max(STARTSEITE_HOECHSTENS),
});

type Bereich = string[] | null;
type Darf = (r: { modul: string; aktion: string } | null) => boolean;

/**
 * Ob das Konto ein Widget haben darf. Beim Diagramm entscheidet die
 * Kennzahl, und "je Person" braucht zusaetzlich "Aufgaben koordinieren" --
 * dieselbe Grenze wie bei "Aufgaben im Haus".
 */
function darfWidget(darf: Darf, w: Pick<StartseiteWidget, "typ" | "einstellungen">): boolean {
  if (!darf(WIDGETS[w.typ].recht)) return false;
  if (w.typ !== "diagramm") return true;
  const d = w.einstellungen.diagramm;
  if (!d || !darf(KENNZAHLEN[d.kennzahl].recht)) return false;
  return d.aufteilung !== "person" || darf({ modul: "aufgaben", aktion: "koordinieren" });
}

@Injectable()
export class StartseiteService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService,
    private readonly dashboard: DashboardService,
    private readonly diagramme: DiagrammService,
  ) {}

  /**
   * Welche Rechte aus dem Verzeichnis das Konto hat. Vor withTenant
   * aufrufen: hatRecht() oeffnet eine eigene Verbindung (wie im
   * DashboardService).
   */
  private async rechteStand(): Promise<(r: { modul: string; aktion: string } | null) => boolean> {
    const schluessel = new Set<string>();
    for (const t of WIDGET_TYPEN) {
      const r = WIDGETS[t].recht;
      if (r) schluessel.add(`${r.modul}:${r.aktion}`);
    }
    for (const k of DIAGRAMM_KENNZAHLEN) schluessel.add(`${KENNZAHLEN[k].recht.modul}:${KENNZAHLEN[k].recht.aktion}`);
    schluessel.add("aufgaben:koordinieren");
    const stand = new Map<string, boolean>();
    for (const s of schluessel) {
      const [modul, aktion] = s.split(":");
      stand.set(s, await this.rechte.hatRecht(modul, aktion));
    }
    return (r) => r === null || stand.get(`${r.modul}:${r.aktion}`) === true;
  }

  /**
   * Gespeicherte Seite, jede Instanz erneut geprueft. Was nicht (mehr) passt
   * -- ein Typ, den es nicht mehr gibt, eine Groesse, die entfallen ist --,
   * faellt still weg, statt die ganze Seite unbrauchbar zu machen.
   */
  private async gespeicherte(client: PoolClient, benutzerId: string): Promise<StartseiteWidget[] | null> {
    const { rows } = await client.query<{ widgets: unknown[] }>("SELECT widgets FROM startseite WHERE benutzer_id = $1", [benutzerId]);
    if (rows.length === 0) return null;
    return rows[0].widgets.flatMap((roh) => {
      const r = widgetSchema.safeParse(roh);
      return r.success ? [r.data as StartseiteWidget] : [];
    });
  }

  async lesen(): Promise<StartseiteDto> {
    const { benutzerId } = requireTenantContext();
    const darf = await this.rechteStand();
    const gespeichert = await this.db.withTenant((client) => this.gespeicherte(client, benutzerId));
    const kennzahlen = DIAGRAMM_KENNZAHLEN.filter((k) => darf(KENNZAHLEN[k].recht));
    // "Diagramm" hat kein eigenes Recht; ohne eine einzige Kennzahl fehlt es.
    const verfuegbar = WIDGET_TYPEN.filter((t) => darf(WIDGETS[t].recht) && (t !== "diagramm" || kennzahlen.length > 0));
    return {
      // Ohne Recht fehlt ein Widget einfach -- gespeichert bleibt es, damit es
      // wieder dasteht, sobald das Recht zurueckkommt (siehe speichern()).
      widgets: (gespeichert ?? STANDARD_STARTSEITE).filter((w) => darfWidget(darf, w)),
      angepasst: gespeichert !== null,
      verfuegbar,
      kennzahlen,
      jePerson: darf({ modul: "aufgaben", aktion: "koordinieren" }),
    };
  }

  async speichern(eingabe: z.infer<typeof speichernSchema>): Promise<StartseiteDto> {
    const { benutzerId, mandantId } = requireTenantContext();
    const widgets = eingabe.widgets as StartseiteWidget[];
    const ids = new Set(widgets.map((w) => w.id));
    if (ids.size !== widgets.length) throw new BadRequestException("Jedes Widget braucht eine eigene Kennung.");
    const darf = await this.rechteStand();
    const ohneRecht = widgets.filter((w) => !darfWidget(darf, w));
    if (ohneRecht.length > 0) {
      throw new ForbiddenException(`Dir fehlt das Recht für: ${[...new Set(ohneRecht.map((w) => WIDGETS[w.typ].label))].join(", ")}.`);
    }
    await this.db.withTenant(async (client) => {
      // Widgets, deren Recht gerade fehlt, sieht die Person nicht und kann
      // sie deshalb auch nicht mitschicken. Sie bleiben gespeichert, sonst
      // waeren sie nach einer kurzen Rechte-Aenderung fuer immer weg.
      const alt = (await this.gespeicherte(client, benutzerId)) ?? [];
      const verborgen = alt.filter((w) => !darfWidget(darf, w) && !ids.has(w.id));
      await client.query(
        `INSERT INTO startseite (benutzer_id, mandant_id, widgets) VALUES ($1, $2, $3)
         ON CONFLICT (benutzer_id) DO UPDATE SET widgets = EXCLUDED.widgets, aktualisiert_am = now()`,
        [benutzerId, mandantId, JSON.stringify([...widgets, ...verborgen])],
      );
    });
    return this.lesen();
  }

  async zuruecksetzen(): Promise<StartseiteDto> {
    const { benutzerId } = requireTenantContext();
    await this.db.withTenant((client) => client.query("DELETE FROM startseite WHERE benutzer_id = $1", [benutzerId]));
    return this.lesen();
  }

  /**
   * Standorte eines Widgets. Jede Einstellung kann nur EINENGEN: Ausgangsmenge
   * ist immer die Standort-Sicht des Kontos (sichtbare_standorte(), Migration
   * 0084), eine feste Auswahl wird damit geschnitten. Ein Haus, das die
   * Person nicht (mehr) sehen darf, liefert nichts -- still, weil eine alte
   * Auswahl nach dem Ende einer Vertretung kein Fehler der Person ist.
   */
  private async bereich(
    client: PoolClient,
    erlaubte: Bereich,
    seite: Bereich,
    einstellung: WidgetEinstellungen["standort"],
  ): Promise<Bereich> {
    const modus = einstellung?.modus ?? "seite";
    if (modus === "seite") return seite;
    if (modus === "alle") return erlaubte;
    const ids = einstellung?.ids ?? [];
    if (ids.length === 0) return [];
    // Ueber RLS auf standort: eine fremde Kennung existiert hier schlicht nicht.
    const { rows } = await client.query<{ id: string }>("SELECT id FROM standort WHERE id = ANY($1)", [ids]);
    const vorhanden = rows.map((r) => r.id);
    return erlaubte === null ? vorhanden : vorhanden.filter((id) => erlaubte.includes(id));
  }

  /**
   * Daten nur fuer die Widgets, die auf der Seite stehen und fuer die das
   * Recht da ist. Die Einstellungen liest der Server aus der Datenbank, nicht
   * aus der Anfrage: so laesst sich mit einer gebastelten Anfrage nichts
   * holen, was die eigene Seite nicht zeigt.
   *
   * Freigaben, Termine, "Aufgaben im Haus" und die Listen aus der
   * Standort-Uebersicht laedt der Browser weiter ueber ihre eigenen
   * Schnittstellen (dort mit ihren eigenen Pruefungen) -- und nur, wenn ein
   * Widget sie braucht.
   */
  async daten(seiteStandortId?: string): Promise<StartseiteDatenDto> {
    const { benutzerId } = requireTenantContext();
    const darf = await this.rechteStand();
    const recht = (modul: string, aktion: string) => darf({ modul, aktion });
    return this.db.withTenant(async (client) => {
      const gespeichert = await this.gespeicherte(client, benutzerId);
      const widgets = (gespeichert ?? STANDARD_STARTSEITE).filter((w) => darfWidget(darf, w));
      const erlaubte = await ermittleErlaubteStandortIds(client, benutzerId);
      let seite: Bereich = erlaubte;
      if (seiteStandortId) {
        if (!(await standortIstErlaubt(client, benutzerId, seiteStandortId))) {
          throw new ForbiddenException("Standort nicht gefunden oder nicht erlaubt.");
        }
        seite = [seiteStandortId];
      }

      // Zwei Widgets mit gleicher Abfrage (z. B. Auslastung klein und gross)
      // rechnen sie nur einmal. Nacheinander, nicht parallel: alle Abfragen
      // teilen sich einen PoolClient (siehe DashboardService.ermitteln).
      const zwischen = new Map<string, unknown>();
      const einmal = async <T>(schluessel: string, fn: () => Promise<T>): Promise<T> => {
        if (!zwischen.has(schluessel)) zwischen.set(schluessel, await fn());
        return zwischen.get(schluessel) as T;
      };
      const d = this.dashboard;

      const ergebnis: StartseiteDatenDto["widgets"] = {};
      for (const w of widgets) {
        const b = await this.bereich(client, erlaubte, seite, w.einstellungen.standort);
        const k = (teil: string, ...mehr: unknown[]) => [teil, b === null ? "*" : [...b].sort().join(","), ...mehr].join("|");
        const t: StartseiteDatenDto["widgets"][string] = {};
        switch (w.typ) {
          case "auslastung":
            t.zimmer = await einmal(k("zimmer"), () => d.zimmerFrei(client, b));
            break;
          case "freieZimmer":
            t.freieZimmer = await einmal(k("freieZimmer"), () => d.freieZimmer(client, b));
            t.zimmer = await einmal(k("zimmer"), () => d.zimmerFrei(client, b));
            break;
          case "hzl":
            t.hzlWoche = await einmal(k("hzl"), () => d.hzlWoche(client, b));
            break;
          case "rechnungen":
            t.offeneRechnungen = await einmal(k("rechnungen"), () => d.offeneRechnungen(client, b));
            break;
          case "stornoantraege":
            t.offeneStornoantraege = await einmal(k("storno"), () => d.offeneStornoantraege(client, b));
            break;
          case "mitarbeitende":
            t.mitarbeitende = await einmal(k("mitarbeitende"), () => d.mitarbeitende(client, b));
            break;
          case "meineAufgaben":
            t.meineOffenenAufgaben = await einmal("meine", () => d.meineOffenenAufgaben(client, benutzerId));
            break;
          case "aufgabenOhneZustaendige":
            t.unzugewieseneZimmeraufgaben = await einmal(k("ohne"), () => d.unzugewieseneZimmeraufgaben(client, b));
            break;
          case "ohneTagesbericht": {
            const tage = w.einstellungen.schwelleTage ?? 7;
            t.klientenOhneTagesbericht = await einmal(k("bericht", tage), () => d.klientenOhneTagesbericht(client, b, tage));
            break;
          }
          case "kostenuebernahmen":
            // Der ganze Bestand; welche davon das Widget zeigt (bald, ohne,
            // laufend, Schwelle), filtert der Browser -- es sind ohnehin Zeilen,
            // die die Person sehen darf.
            t.kostenuebersicht = await einmal(k("ku"), () => d.kostenuebersicht(client, b));
            break;
          case "zuErledigen": {
            // Jede Quelle prueft ihr eigenes Recht -- die alte Hinweisliste
            // "Kostenuebernahme endet" lief ohne die Pruefung von
            // "Kostenuebernahmen ansehen" (Notiz zu PR #64).
            const q = new Set(w.einstellungen.quellen ?? ZU_ERLEDIGEN_QUELLEN);
            if (q.has("meineAufgaben")) t.meineOffenenAufgaben = await einmal("meine", () => d.meineOffenenAufgaben(client, benutzerId));
            if (q.has("ohneZustaendige") && recht("aufgaben", "ansehen")) {
              t.unzugewieseneZimmeraufgaben = await einmal(k("ohne"), () => d.unzugewieseneZimmeraufgaben(client, b));
            }
            if (q.has("hzl") && recht("kassenbuch", "ansehen")) t.hzlWoche = await einmal(k("hzl"), () => d.hzlWoche(client, b));
            if (q.has("tagesberichte") && recht("tagesberichte", "ansehen")) {
              t.klientenOhneTagesbericht = await einmal(k("bericht", 7), () => d.klientenOhneTagesbericht(client, b, 7));
            }
            if (q.has("kostenuebernahmen") && recht("kostenuebernahmen", "ansehen")) {
              t.kostenuebernahmenBaldEndend = await einmal(k("kuBald"), () => d.kostenuebernahmenBaldEndend(client, b, 90));
            }
            break;
          }
          case "diagramm": {
            // Recht der Kennzahl ist oben (darfWidget) schon geprueft.
            const e = w.einstellungen.diagramm!;
            const summe = diagrammAlsSumme(e, w.groesse) && KENNZAHLEN[e.kennzahl].aufteilungen.includes("keine");
            t.diagramm = await this.diagramme.berechnen(client, summe ? { ...e, aufteilung: "keine" } : e, b, recht("aufgaben", "koordinieren"));
            break;
          }
          default:
            // Ueberschrift und die Widgets mit eigener Schnittstelle (siehe oben).
            break;
        }
        ergebnis[w.id] = t;
      }
      return { widgets: ergebnis };
    });
  }
}
