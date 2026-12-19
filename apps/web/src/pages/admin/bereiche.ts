import type { ArbeitszeitRechteDto, EinstellungenRechteDto } from "@zimmerakte/shared";
import {
  IAccountTypen,
  IAnzeigenAls,
  IArbeitszeit,
  IDarstellung,
  IDashboard,
  IDokument,
  IKassenbuch,
  IPasswort,
  IRueckmeldungen,
  IStandort,
  IUebertragen,
  ITag,
  IWarteliste,
  type IconKomponente,
} from "../../components/icons";

/**
 * Die Bereiche der Admin-Konsole an EINER Stelle: Navigation, Uebersicht,
 * Suche und Befehlspalette lesen alle diese Liste. Ein neuer Traeger-Regler
 * bekommt hier seinen Eintrag (mit Stichworten fuer die Suche) und in
 * AdminKonsole.tsx seinen Inhalt.
 *
 * Gruppen nach dem Konzept vom 18.12.2026. Formulare und Aufgabenregeln
 * bleiben bewusst unter "Organisatorisch" (Entscheidung Dennis: "Formulare
 * und Aufgabenregel können bleiben, der Rest wandert mit").
 */
export type AdminBereich =
  | "uebersicht"
  // Eingang der Ideen und Fehler aus dem Team (bis 19.12.2026 unter "Organisatorisch").
  | "rueckmeldungen-eingang"
  | "erscheinungsbild"
  | "dokumente"
  | "einrichtungen"
  | "account-typen"
  | "anzeigen-als"
  | "anmeldung"
  | "loeschfristen"
  | "rueckmeldungen"
  | "typen-listen"
  | "stunden-arbeitszeit"
  | "kassenbuch-datev";

export type AdminGruppe = "Träger" | "Konten & Rechte" | "Datenschutz" | "Arbeitsbereiche";
export const ADMIN_GRUPPEN: AdminGruppe[] = ["Träger", "Konten & Rechte", "Datenschutz", "Arbeitsbereiche"];

export interface AdminRechte {
  traeger: EinstellungenRechteDto;
  arbeitszeit: ArbeitszeitRechteDto | null;
  /** rueckmeldungen.verwalten -- kommt aus /rueckmeldungen/berechtigung, nicht aus EinstellungenRechteDto. */
  rueckmeldungen: boolean;
}

export interface AdminBereichEintrag {
  wert: AdminBereich;
  label: string;
  icon: IconKomponente;
  /** null = Uebersicht, steht ueber allen Gruppen. */
  gruppe: AdminGruppe | null;
  beschreibung: string;
  /** Zusaetzliche Suchwoerter: was man sucht, steht oft nicht im Titel ("Logo", "2FA"). */
  stichworte: string[];
  /**
   * Nur Ausblenden -- verbindlich prueft jeder Speicherpfad im Service
   * (test/einstellungen-rechte.e2e-spec.ts). Die Rechte-Namen stehen in
   * EinstellungenRechteDto (mandant.service.ts, einstellungenRechte()).
   */
  sichtbar: (r: AdminRechte) => boolean;
}

export const ADMIN_BEREICHE: AdminBereichEintrag[] = [
  {
    wert: "uebersicht",
    label: "Übersicht",
    icon: IDashboard,
    gruppe: null,
    beschreibung: "Was für den ganzen Träger eingestellt ist und was noch fehlt.",
    stichworte: ["Start", "Hinweise", "zu erledigen"],
    sichtbar: () => true,
  },
  {
    wert: "rueckmeldungen-eingang",
    label: "Rückmeldungen",
    icon: IRueckmeldungen,
    // Neben der Uebersicht statt in einer Gruppe: ein Eingang mit Zahl der
    // neuen Meldungen, den man wie ein Postfach oeffnet (Wunsch Dennis 19.12.2026:
    // "Rückmeldungen kann auch aus Organisatorischen in die Admin-Konsole").
    gruppe: null,
    beschreibung: "Ideen und Fehler aus dem Team prüfen und freigeben.",
    stichworte: ["Idee", "Fehler", "Feedback", "Meldung", "freigeben"],
    sichtbar: (r) => r.rueckmeldungen,
  },
  {
    wert: "erscheinungsbild",
    label: "Erscheinungsbild",
    icon: IDarstellung,
    gruppe: "Träger",
    beschreibung: "Trägerfarbe und Grundfarbe des dunklen Designs.",
    stichworte: ["Farbe", "Trägerfarbe", "Akzent", "dunkel", "Design"],
    sichtbar: (r) => r.traeger.erscheinungsbild,
  },
  {
    wert: "dokumente",
    label: "Angaben für Dokumente",
    icon: IDokument,
    gruppe: "Träger",
    beschreibung: "Logos und Trägerangaben, die PDF-Exporte verwenden können.",
    stichworte: ["Logo", "Briefkopf", "Anschrift", "PDF", "Bankverbindung"],
    // Wer die Traegerfarbe pflegt, pflegt auch Logos und Angaben (gleiches Recht im Service).
    sichtbar: (r) => r.traeger.erscheinungsbild,
  },
  {
    wert: "einrichtungen",
    label: "Einrichtungen",
    icon: IStandort,
    gruppe: "Träger",
    beschreibung: "Einrichtungen des Trägers anlegen, bearbeiten und stilllegen.",
    stichworte: ["Standort", "Haus", "Steckbrief", "Räume", "stilllegen"],
    sichtbar: (r) => r.traeger.standorte,
  },
  {
    wert: "account-typen",
    label: "Account-Typen & Rechte",
    icon: IAccountTypen,
    gruppe: "Konten & Rechte",
    beschreibung: "Welche Account-Typen es gibt, was sie dürfen und welche Klient:innen sie sehen.",
    stichworte: ["Rolle", "Rang", "Rechte", "Berechtigung", "Reichweite"],
    sichtbar: (r) => r.traeger.accountTypen,
  },
  {
    wert: "anzeigen-als",
    label: "Anzeigen als…",
    icon: IAnzeigenAls,
    gruppe: "Konten & Rechte",
    beschreibung: "hecaso so ansehen, wie ein Account-Typ es sieht, ohne etwas zu speichern.",
    stichworte: ["Vorschau", "Simulation", "ansehen als"],
    sichtbar: (r) => r.traeger.accountTypen,
  },
  {
    wert: "anmeldung",
    label: "Anmeldung",
    icon: IPasswort,
    gruppe: "Konten & Rechte",
    beschreibung: "Ob neue Konten beim Annehmen der Einladung die Zwei-Faktor-Anmeldung einrichten müssen.",
    stichworte: ["2FA", "Zwei-Faktor", "Einladung", "Passwort", "Sicherheit"],
    sichtbar: (r) => r.traeger.datenschutz,
  },
  {
    wert: "loeschfristen",
    label: "Löschfristen",
    icon: IWarteliste,
    gruppe: "Datenschutz",
    beschreibung: "Wann Chatnachrichten und Daten archivierter Klient:innen endgültig gelöscht werden.",
    stichworte: ["löschen", "DSGVO", "Chat", "Archiv", "anonymisieren"],
    sichtbar: (r) => r.traeger.datenschutz,
  },
  {
    wert: "rueckmeldungen",
    label: "Rückmeldungen an Hersteller",
    icon: IUebertragen,
    gruppe: "Datenschutz",
    beschreibung: "Ob freigegebene Ideen und Fehler an den Hersteller gehen.",
    stichworte: ["Feedback", "Weitergabe", "Hersteller"],
    // Haengt am Datenschutz-Recht: dieselbe Pruefung schuetzt das Speichern.
    sichtbar: (r) => r.traeger.datenschutz,
  },
  {
    wert: "typen-listen",
    label: "Typen & Listen",
    icon: ITag,
    gruppe: "Arbeitsbereiche",
    beschreibung: "Alle Auswahllisten des Trägers: Termin- und Buchungstypen, Abwesenheitsgründe, Ämter, Vorlagen.",
    stichworte: ["Termintyp", "Buchungsart", "Abwesenheit", "Leistungsart", "Amt", "Ämter", "Vorlage", "Hauskonto", "Zimmer-Merkmal"],
    // Wie die Seite selbst: jede Liste prueft ihr eigenes Recht (TypenUndListen.tsx).
    sichtbar: (r) =>
      r.traeger.kassenbuch || r.traeger.termintypen || r.traeger.aemter || r.traeger.klientVorlagen || r.traeger.zimmer || r.traeger.mitarbeiterVorlagen,
  },
  {
    wert: "stunden-arbeitszeit",
    label: "Stunden & Arbeitszeit",
    icon: IArbeitszeit,
    gruppe: "Arbeitsbereiche",
    beschreibung: "Betreuungszeit aus dem Kalender, Regelwerk, Dienstarten und Lohnexport.",
    stichworte: ["Stunden", "Kalender", "Tarif", "Betriebsvereinbarung", "Dienstart", "Lohn"],
    sichtbar: (r) => r.traeger.stunden || !!(r.arbeitszeit && (r.arbeitszeit.regelwerk || r.arbeitszeit.lohnexport)),
  },
  {
    wert: "kassenbuch-datev",
    label: "Kassenbuch & DATEV",
    icon: IKassenbuch,
    gruppe: "Arbeitsbereiche",
    beschreibung: "Spartopf, Startwerte, Import und wie das Kassenbuch an die Buchhaltung geht.",
    stichworte: ["Kasse", "Startwert", "Import", "Spartopf", "Buchhaltung", "Steuerkanzlei", "Konten"],
    sichtbar: (r) => r.traeger.kassenbuchUebernahme || r.traeger.buchhaltung,
  },
];

export function sichtbareAdminBereiche(r: AdminRechte | null): AdminBereichEintrag[] {
  if (!r) return [];
  const sichtbar = ADMIN_BEREICHE.filter((b) => b.wert !== "uebersicht" && b.sichtbar(r));
  // Ohne einen einzigen Bereich gibt es auch keine Uebersicht -- und damit
  // keinen Menuepunkt (Shell.tsx).
  return sichtbar.length === 0 ? [] : [ADMIN_BEREICHE[0], ...sichtbar];
}

/** Sprungziel fuer die naechste Oeffnung der Konsole (wie EINSTELLUNGEN_BEREICH_SPEICHER). */
export const ADMIN_BEREICH_SPEICHER = "zv-admin-bereich";

/** Treffer der Suche: Titel, Beschreibung und Stichworte, ohne Gross-/Kleinschreibung. */
export function adminSuche(bereiche: AdminBereichEintrag[], text: string): AdminBereichEintrag[] {
  const t = text.trim().toLocaleLowerCase("de");
  if (!t) return [];
  return bereiche.filter(
    (b) =>
      b.wert !== "uebersicht" &&
      [b.label, b.beschreibung, ...b.stichworte].some((s) => s.toLocaleLowerCase("de").includes(t))
  );
}
