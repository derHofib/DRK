import { ForbiddenException, Injectable } from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { RechteService } from "../rechte/rechte.service";

interface MandantZeile {
  id: string;
  name: string;
  slug: string;
  akzentfarbe: string;
  dunkelGrundfarbe: string;
  chatLoeschfristTage: number;
  klientLoeschfristTage: number | null;
  rueckmeldungWeitergabe: boolean;
  terminStundenErlaubt: boolean;
  terminStundenVorauswahl: boolean;
  einladung2faPflicht: boolean;
}

const MANDANT_SPALTEN =
  'id, name, slug, akzentfarbe, dunkel_grundfarbe AS "dunkelGrundfarbe", chat_loeschfrist_tage AS "chatLoeschfristTage", klient_loeschfrist_tage AS "klientLoeschfristTage", rueckmeldung_weitergabe AS "rueckmeldungWeitergabe", termin_stunden_erlaubt AS "terminStundenErlaubt", termin_stunden_vorauswahl AS "terminStundenVorauswahl", einladung_2fa_pflicht AS "einladung2faPflicht"';

/** Partielles Update -- mindestens ein Feld ist gesetzt, siehe Controller. */
interface ErscheinungsbildPatch {
  akzentfarbe?: string;
  dunkelGrundfarbe?: string;
}

/**
 * Das Erscheinungsbild des Trägers ist eine trägerweite Entscheidung, keine
 * Nutzereinstellung und auch keine einzelner Einrichtung -- sie gilt für
 * alle Mitarbeitenden und alle Einrichtungen gleichzeitig. Deshalb nur die
 * Bereichsleitung, nicht die Einrichtungsleitung (anders als z.B. beim
 * Mitarbeiter-Anlegen in benutzer.service.ts).
 *
 * Die persönliche Anzeigepräferenz hell/dunkel ist bewusst NICHT hier --
 * die liegt im localStorage des Browsers und geht die Datenbank nichts an.
 *
 * Rechteprüfung über die zentrale Rechte-Engine (Organigramm-Plan,
 * Lieferreihenfolge Schritt 4) -- ersetzt das vorherige
 * ROLLEN_MIT_BRANDING = new Set(["bereichsleitung"]). Die
 * Bereichsleitung-Migration in rollen-mapping.ts deckt das weiterhin ab
 * (Geschäftsführung-Vollzugriff), Einrichtungsleitung bekommt es bewusst
 * nicht (siehe dortiger Kommentar).
 */
@Injectable()
export class MandantService {
  constructor(
    private readonly db: DatabaseService,
    private readonly rechte: RechteService
  ) {}

  /**
   * Kein WHERE id = ... im Code -- mandant_isolation (RLS) laesst fuer die
   * App-Rolle ohnehin nur die eigene Zeile durch. Wuerde hier jemand
   * versehentlich "SELECT * FROM mandant" ohne Bedingung schreiben, kaeme
   * trotzdem nur der eigene Mandant zurueck. Genau das ist der Punkt.
   */
  async findEigenenMandanten() {
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<MandantZeile>(
        `SELECT ${MANDANT_SPALTEN} FROM mandant`
      );
      return rows[0] ?? null;
    });
  }

  /**
   * Fuer die Einstellungsseite: welche Traeger-Bereiche angezeigt werden.
   * Blendet nur aus -- jeder Speicherpfad prueft sein Recht weiterhin selbst
   * (unten bzw. standort.service.ts, kassenbuchung-typ.service.ts). Ueber
   * hatRecht() statt eigener Logik, damit Vertretungen genau so wirken wie
   * beim Speichern: was hier true ist, darf auch gespeichert werden.
   */
  async einstellungenRechte() {
    const [erscheinungsbild, standortAnlegen, standortBearbeiten, kassenbuch, datenschutz, formulare, stunden, termintypen, buchhaltung, datevExport, kassenbuchUebernahme, aufgabenRegeln, aemter, mitarbeiterVorlagen, klientVorlagen, zimmer, zimmerKosten, festeKosten] = await Promise.all([
      this.rechte.hatRecht("mandanten", "branding-bearbeiten"),
      this.rechte.hatRecht("standorte", "anlegen"),
      this.rechte.hatRecht("standorte", "bearbeiten"),
      this.rechte.hatRecht("kassenbuch", "typen-verwalten"),
      this.rechte.hatRecht("mandanten", "datenschutz-bearbeiten"),
      this.rechte.hatRecht("protokolle", "formulare-verwalten"),
      this.rechte.hatRecht("stunden", "einstellungen-verwalten"),
      this.rechte.hatRecht("kalender", "typen-verwalten"),
      this.rechte.hatRecht("buchhaltung", "einstellen"),
      this.rechte.hatRecht("buchhaltung", "datev-export"),
      this.rechte.hatRecht("kassenbuch", "startwert"),
      this.rechte.hatRecht("aufgaben", "regeln-verwalten"),
      this.rechte.hatRecht("klienten", "aemter-verwalten"),
      this.rechte.hatRecht("organigramm", "manage-permissions"),
      this.rechte.hatRecht("klienten", "vorlagen-verwalten"),
      this.rechte.hatRecht("zimmer", "bearbeiten"),
      this.rechte.hatRecht("zimmer", "kosten-sehen"),
      this.rechte.hatRecht("kassenbuch", "feste-kosten"),
    ]);
    return { erscheinungsbild, standorte: standortAnlegen || standortBearbeiten, kassenbuch, datenschutz, formulare, stunden, termintypen, buchhaltung, datevExport, kassenbuchUebernahme, aufgabenRegeln, aemter, mitarbeiterVorlagen, accountTypen: mitarbeiterVorlagen, klientVorlagen, zimmer, zimmerKosten, festeKosten };
  }

  /**
   * Setzt Akzentfarbe und/oder dunkle Grundfarbe -- beide sind dieselbe
   * traegerweite Branding-Entscheidung, nur zwei unabhaengige Werte davon
   * (siehe migrations/0019 und 0029: die dunkle Grundfarbe folgte bis dahin
   * ungewollt dem Farbton des Akzents).
   *
   * Die SET-Liste besteht ausschliesslich aus zwei fest verdrahteten
   * Spaltennamen, nie aus Nutzereingaben -- kein SQL-Injection-Risiko, nur
   * ein optionales Feld je Aufruf.
   */
  async aktualisiereErscheinungsbild(patch: ErscheinungsbildPatch) {
    if (!(await this.rechte.hatRecht("mandanten", "branding-bearbeiten"))) {
      throw new ForbiddenException("Nur die Bereichsleitung darf das Erscheinungsbild des Trägers ändern.");
    }

    const setzt: string[] = [];
    const werte: string[] = [];
    if (patch.akzentfarbe !== undefined) {
      werte.push(patch.akzentfarbe);
      setzt.push(`akzentfarbe = $${werte.length}`);
    }
    if (patch.dunkelGrundfarbe !== undefined) {
      werte.push(patch.dunkelGrundfarbe);
      setzt.push(`dunkel_grundfarbe = $${werte.length}`);
    }

    return this.db.withTenant(async (client) => {
      // Weiterhin bewusst kein WHERE id = ... -- RLS laesst genau eine Zeile
      // durch. Dass hier ausserdem nur die BEIDEN Branding-Spalten
      // betroffen sein KOENNEN, erzwingt nicht dieser SQL-Text, sondern die
      // spaltenscharfen GRANTs aus Migration 0019/0029: ein UPDATE auf slug
      // oder name scheitert dort an "permission denied", egal was hier
      // steht.
      const { rows } = await client.query<MandantZeile>(
        `UPDATE mandant SET ${setzt.join(", ")}
         RETURNING ${MANDANT_SPALTEN}`,
        werte
      );
      return rows[0] ?? null;
    });
  }

  /**
   * Eigenes Recht statt branding-bearbeiten: die Frist entscheidet darüber,
   * wann Sozialdaten unwiderruflich verschwinden -- das ist eine
   * Datenschutzentscheidung des Trägers, keine Frage des Erscheinungsbilds.
   * Grenzen prüft der CHECK in Migration 0061 (und vorher zod).
   */
  async setzeChatLoeschfrist(tage: number) {
    if (!(await this.rechte.hatRecht("mandanten", "datenschutz-bearbeiten"))) {
      throw new ForbiddenException("Nur die Leitung darf die Löschfrist für Chatnachrichten ändern.");
    }
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<MandantZeile>(
        `UPDATE mandant SET chat_loeschfrist_tage = $1 RETURNING ${MANDANT_SPALTEN}`,
        [tage]
      );
      return rows[0] ?? null;
    });
  }

  /**
   * Gleiches Recht wie die Chat-Frist: es entscheidet, wann Sozialdaten
   * unwiderruflich verschwinden. null schaltet die Automatik ab. Grenzen
   * pruefen zod und der CHECK in Migration 0070.
   */
  async setzeKlientLoeschfrist(tage: number | null) {
    if (!(await this.rechte.hatRecht("mandanten", "datenschutz-bearbeiten"))) {
      throw new ForbiddenException("Nur die Leitung darf die Löschfrist für Klientendaten ändern.");
    }
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<MandantZeile>(
        `UPDATE mandant SET klient_loeschfrist_tage = $1 RETURNING ${MANDANT_SPALTEN}`,
        [tage]
      );
      return rows[0] ?? null;
    });
  }

  /**
   * Gleiches Recht wie die Loeschfristen: der Schalter entscheidet, ob Texte
   * und Bilder aus der Anwendung den Traeger verlassen duerfen (migrations/0073).
   */
  async setzeRueckmeldungWeitergabe(aktiv: boolean) {
    if (!(await this.rechte.hatRecht("mandanten", "datenschutz-bearbeiten"))) {
      throw new ForbiddenException("Nur die Leitung darf die Weitergabe von Rückmeldungen an den Hersteller ändern.");
    }
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<MandantZeile>(
        `UPDATE mandant SET rueckmeldung_weitergabe = $1 RETURNING ${MANDANT_SPALTEN}`,
        [aktiv]
      );
      return rows[0] ?? null;
    });
  }

  /**
   * Ob neue Konten beim Annehmen der Einladung 2FA einrichten muessen
   * (migrations/0105). Gleiches Recht wie die anderen Datenschutz-Schalter:
   * es geht darum, wie gut Sozialdaten gegen ein erratenes Passwort
   * geschuetzt sind. Bestehende Konten betrifft der Schalter nicht.
   */
  async setzeEinladung2faPflicht(an: boolean) {
    if (!(await this.rechte.hatRecht("mandanten", "datenschutz-bearbeiten"))) {
      throw new ForbiddenException("Nur die Leitung darf die Zwei-Faktor-Pflicht für neue Konten ändern.");
    }
    return this.db.withTenant(async (client) => {
      const { rows } = await client.query<MandantZeile>(
        `UPDATE mandant SET einladung_2fa_pflicht = $1 RETURNING ${MANDANT_SPALTEN}`,
        [an]
      );
      return rows[0] ?? null;
    });
  }
}
