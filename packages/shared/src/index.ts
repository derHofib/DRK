/**
 * Typen, die API und Web-App gemeinsam brauchen. Wächst mit jeder Phase --
 * hier steht nur, was in der jeweiligen Migration auch tatsächlich existiert.
 */

export type HzlRhythmus = "monatlich" | "woechentlich";
export type Zimmerstatus = "vergeben" | "teilweise" | "zugeordnet";

export interface LoginRequest {
  mandantSlug: string;
  email: string;
  passwort: string;
}

export type LoginResponse = { accessToken: string } | { totpErforderlich: true; pendingToken: string };

export interface TotpEinrichtenResponse {
  secret: string;
  otpauthUrl: string;
  qrCodeDataUrl: string;
}

export interface MandantDto {
  id: string;
  name: string;
  slug: string;
  /** Akzentfarbe des Trägers als sRGB-Hex, z. B. "#5ec4c0". */
  akzentfarbe: string;
  /**
   * Grundfarbe (Hintergrund/Flächen) im dunklen Design als sRGB-Hex, z. B.
   * "#10131a". Unabhängig von akzentfarbe -- siehe migrations/0029.
   */
  dunkelGrundfarbe: string;
  /** Nach so vielen Tagen werden Chatinhalte endgültig gelöscht (migrations/0061). */
  chatLoeschfristTage: number;
  /**
   * Nach so vielen Tagen ab Archivierung werden Klient:innen automatisch
   * anonymisiert (migrations/0070). null = keine automatische Löschung.
   */
  klientLoeschfristTage: number | null;
  /**
   * Dürfen freigegebene Rückmeldungen an den Hersteller weitergegeben werden
   * (migrations/0073)? Standard false.
   */
  rueckmeldungWeitergabe: boolean;
  /** Duerfen Kalendertermine als Betreuungszeit gebucht werden (migrations/0080)? */
  terminStundenErlaubt: boolean;
  /** Voreinstellung des Hakens fuer Konten, die selbst nichts gewaehlt haben. */
  terminStundenVorauswahl: boolean;
  /** Neue Konten richten beim Annehmen der Einladung 2FA ein (migrations/0105). */
  einladung2faPflicht: boolean;
}

export type RueckmeldungArt = "idee" | "fehler";
export type RueckmeldungPrioritaet = "niedrig" | "mittel" | "hoch" | "blockierend";
export type RueckmeldungStatus = "neu" | "freigegeben" | "rueckfrage" | "abgelehnt" | "duplikat" | "in_arbeit" | "umgesetzt";

/** Was die Geschäftsführung setzen darf; in_arbeit/umgesetzt gehören dem Hersteller-Zugang. */
export const RUECKMELDUNG_ENTSCHEIDUNGEN = ["neu", "freigegeben", "rueckfrage", "abgelehnt", "duplikat"] as const;
export type RueckmeldungEntscheidung = (typeof RUECKMELDUNG_ENTSCHEIDUNGEN)[number];

export const RUECKMELDUNG_STATUS_LABEL: Record<RueckmeldungStatus, string> = {
  neu: "Eingegangen",
  freigegeben: "Freigegeben",
  rueckfrage: "Rückfrage",
  abgelehnt: "Abgelehnt",
  duplikat: "Duplikat",
  in_arbeit: "In Umsetzung",
  umgesetzt: "Umgesetzt",
};

/** Rahmenbedingungen, die das Frontend automatisch mitschickt (Whitelist, siehe rueckmeldung.service.ts). */
export interface RueckmeldungKontext {
  seite?: string;
  appVersion?: string;
  browser?: string;
  betriebssystem?: string;
  viewport?: string;
  theme?: string;
  rolle?: string;
  zeitpunkt?: string;
}

export interface RueckmeldungListeDto {
  id: string;
  art: RueckmeldungArt;
  titel: string;
  prioritaet: RueckmeldungPrioritaet;
  status: RueckmeldungStatus;
  erstelltAm: string;
  erstelltVonName: string;
  hatBild: boolean;
}

export interface RueckmeldungDetailDto extends RueckmeldungListeDto {
  beschreibung: string;
  erwartet: string | null;
  kontext: RueckmeldungKontext;
  freigegebenAm: string | null;
  freigegebenVonName: string | null;
  entscheidungsnotiz: string | null;
  bearbeitungsnotiz: string | null;
  prUrl: string | null;
}

/** Eigene Meldungen der angemeldeten Person: Status ja, Bild und Kontext nein. */
export interface RueckmeldungMeineDto {
  id: string;
  art: RueckmeldungArt;
  titel: string;
  status: RueckmeldungStatus;
  erstelltAm: string;
  entscheidungsnotiz: string | null;
}

/**
 * Welche Träger-Bereiche der Einstellungen die angemeldete Person sieht
 * (GET /mandant/me/einstellungen-rechte). Nur Oberfläche: verbindlich prüft
 * jeder Speicherpfad im Service selbst.
 */
export interface EinstellungenRechteDto {
  /** Trägerfarbe, dunkle Grundfarbe -- mandanten.branding-bearbeiten. */
  erscheinungsbild: boolean;
  /** standorte.anlegen oder standorte.bearbeiten. */
  standorte: boolean;
  /** Buchungstypen -- kassenbuch.typen-verwalten. */
  kassenbuch: boolean;
  /** Feste Kosten (vom HZL abgezogen) festlegen -- kassenbuch.feste-kosten (migrations/0116). */
  festeKosten: boolean;
  /** Löschfristen und Rückmeldungs-Weitergabe -- mandanten.datenschutz-bearbeiten. */
  datenschutz: boolean;
  /** Formulare für Protokolle -- protokolle.formulare-verwalten. */
  formulare: boolean;
  /** Stunden aus dem Kalender -- stunden.einstellungen-verwalten. */
  stunden: boolean;
  /** Eigene Termintypen -- kalender.typen-verwalten (migrations/0085). */
  termintypen: boolean;
  /** Buchhaltung (DATEV): Nummern, Konten -- buchhaltung.einstellen (migrations/0088). */
  buchhaltung: boolean;
  /** Kassenbuch → DATEV-Export -- buchhaltung.datev-export. */
  datevExport: boolean;
  /** Startwerte und Import aus dem Vorsystem -- kassenbuch.startwert (migrations/0094). */
  kassenbuchUebernahme: boolean;
  /** Aufgabenregeln -- aufgaben.regeln-verwalten (migrations/0097). */
  aufgabenRegeln: boolean;
  /** Ämterliste pflegen und zusammenführen -- klienten.aemter-verwalten (migrations/0102). */
  aemter: boolean;
  /** Aufnahme-Vorlagen anlegen und ändern (klienten.vorlagen-verwalten, 0103). */
  klientVorlagen: boolean;
  /** Mitarbeiter-Vorlagen pflegen -- organigramm.manage-permissions (migrations/0107). */
  mitarbeiterVorlagen: boolean;
  /**
   * Account-Typen und ihre Rechte -- organigramm.manage-permissions. Dasselbe
   * Recht wie mitarbeiterVorlagen, aber ein eigener Name: die Admin-Konsole
   * (Einstellungen) soll nicht an einem Feld haengen, das nach Vorlagen klingt.
   */
  accountTypen: boolean;
  /** Zimmer-Merkmale (und Zimmer-Vorlagen) unter Typen & Listen -- zimmer.bearbeiten (migrations/0110). */
  zimmer: boolean;
  /** Miete und Vermieter im Zimmer-Dialog -- zimmer.kosten-sehen (migrations/0111). */
  zimmerKosten: boolean;
}

export interface RueckmeldungBerechtigungDto {
  verwalten: boolean;
  anzahlNeu: number;
}

/** Grenzen der Klienten-Löschfrist -- dieselben wie der CHECK in Migration 0070. */
export const KLIENT_LOESCHFRIST_MIN_TAGE = 30;
export const KLIENT_LOESCHFRIST_MAX_TAGE = 7300;

/**
 * Grenzen der Chat-Löschfrist -- dieselben wie der CHECK in Migration 0061.
 * Untergrenze 7 statt 1, weil ein Tippfehler sonst fast den ganzen Verlauf
 * unwiderruflich löschen würde.
 */
export const CHAT_LOESCHFRIST_MIN_TAGE = 7;
export const CHAT_LOESCHFRIST_MAX_TAGE = 3650;

/**
 * Eine Regel, drei Prüforte: der CHECK in Migration 0019, das zod-Schema im
 * Controller und die Eingabeprüfung im Einstellungsformular. Hier steht sie
 * für die beiden letzteren -- die Datenbank hat ihre eigene Kopie, weil sie
 * auch dann gelten muss, wenn ein künftiger Codepfad an zod vorbeigeht.
 *
 * Bewusst case-insensitiv: der Browser liefert je nach Plattform "#5EC4C0"
 * oder "#5ec4c0". Kleingeschrieben wird serverseitig, nicht abgelehnt.
 */
export const AKZENTFARBE_MUSTER = /^#[0-9a-fA-F]{6}$/;

/** Tannengrün, die hecaso-Markenfarbe -- seit Migration 0063 (vorher DRK
 * Rot, 0021). Begründung dort. */
export const AKZENTFARBE_STANDARD = "#2d6a4f";

/**
 * Standardwert der neuen Spalte dunkel_grundfarbe (Migration 0029). Siehe
 * dort für die Begründung der Wahl: seine Helligkeit trifft fast exakt den
 * bisherigen fest verdrahteten Dunkelmodus-Hintergrund.
 */
export const DUNKEL_GRUNDFARBE_STANDARD = "#10131a";

export interface DunkelGrundfarbe {
  id: string;
  name: string;
  hex: string;
}

/**
 * Kuratierte Auswahl für den Grundfarben-Wähler -- kleiner als
 * PASTELL_PALETTEN, weil hier keine Markenidentität gesucht wird, sondern
 * ein ruhiger Grundton für Hintergrund und Flächen. Bewusst kein Rot, aus
 * demselben Grund wie bei PASTELL_PALETTEN: Kollision mit
 * --zv-status-danger und mit "DRK Rot" als Standardakzent.
 */
export const DUNKEL_GRUNDFARBEN: readonly DunkelGrundfarbe[] = [
  { id: "schiefer", name: "Schiefer", hex: "#10131a" },
  { id: "anthrazit", name: "Anthrazit", hex: "#16151a" },
  { id: "waldnacht", name: "Waldnacht", hex: "#0d1913" },
  { id: "amethyst", name: "Amethyst", hex: "#16121f" },
  { id: "kohle", name: "Kohle", hex: "#141414" },
] as const;

export interface PastellPalette {
  id: string;
  name: string;
  hex: string;
}

/**
 * Kuratierte Auswahl. Gespeichert wird jeweils der Pastellton selbst, damit
 * das Farbfeld im Wähler auch pastellig aussieht -- übernommen werden davon
 * nur Farbton und Buntheit, die Helligkeit gehört dem CSS (siehe
 * apps/web/src/theme/farbe.ts).
 *
 * "Tannengrün" steht an erster Stelle und ist der Standardwert neuer
 * Mandanten (siehe migrations/0063 und AKZENTFARBE_STANDARD oben): der
 * Akzent ist nur noch Handlungsfarbe und soll nicht neben der festen
 * Aufmerksamkeitsfarbe Koralle liegen. "DRK Rot" bleibt als Hausfarbe des
 * Trägers wählbar. Die übrigen Paletten bleiben bewusst nicht-rot: für Träger, die sich für eine
 * andere Farbe entscheiden, kollidierte ein zufälliges Rot visuell mit
 * --zv-status-danger (Storno, Ablehnung, negative Beträge). Über den freien
 * Farbwähler bleibt jede Farbe möglich; die Statusfarben sind davon
 * unberührt, weil sie feste Farbtöne haben und dem Akzent nicht folgen.
 */
export const PASTELL_PALETTEN: readonly PastellPalette[] = [
  { id: "tannengruen", name: "Tannengrün", hex: "#2d6a4f" },
  { id: "drk-rot", name: "DRK Rot", hex: "#e3000f" },
  { id: "salbei", name: "Salbei", hex: "#79c7a8" },
  { id: "petrol", name: "Petrol", hex: "#5ec4c0" },
  { id: "himmel", name: "Himmel", hex: "#7fbef0" },
  { id: "lavendel", name: "Lavendel", hex: "#a8a4f0" },
  { id: "flieder", name: "Flieder", hex: "#d89ce0" },
  { id: "rose", name: "Rosé", hex: "#f2a0b5" },
  { id: "apricot", name: "Apricot", hex: "#f5b183" },
  { id: "honig", name: "Honig", hex: "#efce72" },
  // Läuft in den achromatischen Pfad von akzentAbleiten() und ergibt damit
  // ein bewusst entfärbtes, sehr sachliches System -- für Träger, deren
  // Hausfarbe Graphit ist.
  { id: "graphit", name: "Graphit", hex: "#8e96a3" },
] as const;

export interface BenutzerListEintragDto {
  id: string;
  email: string;
  name: string;
  // Ersetzt die frühere feste "rolle" -- Rechte hängen seit der
  // Entwickler-Accounttyp-Umstellung ausschließlich an Organigramm-
  // Positionen. Leer = (noch) keine Position zugewiesen, also keine Rechte.
  positionen: { positionId: string; titel: string; accountTypName: string }[];
  aktiv: boolean;
  /**
   * 0-basierte Position in der Anlagereihenfolge aller Konten des Traegers
   * (serverseitig abgeleitet). Daraus folgt die Personenfarbe im Kalender
   * und in der Mitarbeitendenliste, siehe apps/web/src/personFarbe.ts.
   */
  farbIndex: number;
  // Feste Sicht ("Sicht festlegen", benutzer_standort). Leer = keine feste
  // Sicht; was die Person dann sieht, steht in `sicht` (Migration 0084).
  standortIds: string[];
  /** Was die Person heute sieht, mit Herkunft je Standort (standort_sicht()). */
  sicht: StandortSichtDto;
  // Einrichtungen, an denen die Person laut Rang arbeitet (Positionen und
  // Standorte ihrer Besetzung) -- nicht zu verwechseln mit standortIds, der
  // Sichtbarkeitsbeschraenkung.
  einheitIds: string[];
  /** Kurzfassung fuer die Spalte „Zuständig für“, aus derselben Abfrage wie das Detail. */
  zustaendig: MitarbeiterZustaendigKurzDto;
  /** Profilbild (Migration 0091): Version fuer die Bild-URL, null = keins, Initialen zeigen. */
  bildVersion: string | null;
  /** Abgeleitet (Migration 0105): hat die Person ihr Passwort schon selbst festgelegt? */
  zugang: BenutzerZugang;
  /** Nur bei zugang = "eingeladen": bis wann der offene Link gilt. */
  einladungBis: string | null;
}

/**
 * Zugang eines Kontos, abgeleitet statt gespeichert (Migration 0105):
 * aktiv = Passwort gesetzt; eingeladen = offener, gueltiger Link;
 * einladung_abgelaufen = Link abgelaufen; nicht_eingeladen = noch kein Link
 * (oder zurueckgezogen). Deaktiviert steht unabhaengig davon in `aktiv`.
 */
export type BenutzerZugang = "aktiv" | "eingeladen" | "einladung_abgelaufen" | "nicht_eingeladen";

export const BENUTZER_ZUGANG_LABEL: Record<BenutzerZugang, string> = {
  aktiv: "Aktiv",
  eingeladen: "Eingeladen",
  einladung_abgelaufen: "Einladung abgelaufen",
  nicht_eingeladen: "Noch nicht eingeladen",
};

/** Einladungslink, einmalig bei Anlegen/Erneuern zurueckgegeben (nie gespeichert). */
export interface EinladungDto {
  token: string;
  laeuftAbAm: string;
}

/** Antwort auf POST /benutzer: das neue Konto, bei Einladung samt Link. */
/** Was der Dialog „Neuer Mitarbeiter“ zeigen darf (Pruefung bleibt im Server). */
export interface MitarbeiterAnlegenRechteDto {
  anlegen: boolean;
  /** Rang beim Anlegen vergeben (organigramm.manage-permissions). */
  rangVergeben: boolean;
  /** Arbeitszeit/Vertragsdaten beim Anlegen (arbeitszeit.vertrag). */
  vertrag: boolean;
  /**
   * Einrichtungen, an denen die anlegende Person laut Rang arbeitet. Daraus
   * wird „wie ich“ einer Vorlage; ohne Rang-Recht ist „Arbeitet an“ darauf
   * beschraenkt (Stufe 3).
   */
  eigeneEinrichtungen: { id: string; name: string }[];
}

export type MitarbeiterVorlageArbeitetAn = "wie_anlegende" | "fest" | "keine";

export const MITARBEITER_VORLAGE_ARBEITET_AN_LABEL: Record<MitarbeiterVorlageArbeitetAn, string> = {
  wie_anlegende: "Wie die anlegende Leitung",
  fest: "Feste Einrichtung",
  keine: "Keine Einrichtung",
};

/** Mitarbeiter-Vorlage (0107): belegt den Dialog vor, Kopie statt Verknuepfung. */
export interface MitarbeiterVorlageDto {
  id: string;
  name: string;
  accountTypId: string | null;
  accountTypName: string | null;
  arbeitetAn: MitarbeiterVorlageArbeitetAn;
  einheitId: string | null;
  einheitName: string | null;
  wochenminuten: number | null;
  minijob: boolean;
  jugendlich: boolean;
  /** Leitungen ohne Rang-Recht duerfen den Rang dieser Vorlage vergeben. */
  leitungDarfRang: boolean;
  aktiv: boolean;
}

export type MitarbeiterVorlageEingabe = Omit<MitarbeiterVorlageDto, "id" | "accountTypName" | "einheitName" | "aktiv">;

export interface BenutzerAnlegenDto {
  name: string;
  email: string;
  einladen: boolean;
  /** Mit Vorlage darf eine Leitung ohne Rang-Recht deren Rang vergeben. */
  vorlageId?: string;
  rang?: { accountTypId: string; einheitIds?: string[] };
  vertrag?: { giltAb: string; wochenminuten: number | null; personalnummer: string | null; minijob: boolean; jugendlich: boolean };
}

export interface BenutzerNamensaenderungDto {
  vorher: string;
  nachher: string;
  am: string;
  geaendertVon: string;
}

export interface BenutzerAngelegtDto {
  id: string;
  name: string;
  email: string;
  aktiv: boolean;
  einladung: EinladungDto | null;
}

/** Ein frueheres (deaktiviertes) Konto, das zur Eingabe beim Anlegen passt. */
export interface BenutzerAehnlichDto {
  id: string;
  name: string;
  email: string;
  aktiv: boolean;
  /** Warum es passt: gleiche E-Mail oder gleicher Name (Schreibweise egal). */
  grund: "email" | "name";
  deaktiviertSeit: string | null;
  rang: string | null;
}

/** Was die Annehmen-Seite ueber eine offene Einladung zeigt. */
export interface EinladungInfoDto {
  name: string;
  email: string;
  traegerName: string;
  traegerKennung: string;
  zweiFaktorPflicht: boolean;
}

export interface EinladungTotpDto {
  secret: string;
  qrCodeDataUrl: string;
}

// --- Zustaendigkeiten im Mitarbeiter-Detail (Rueckmeldung 29e0f19d) -------
// Konzept: /mnt/project-files/mitarbeiter-detail/konzept-mitarbeiter-detail.md

export interface MitarbeiterZustaendigKurzDto {
  /** Aktive Klient:innen mit dieser Bezugsbetreuung -- auch solche, die die betrachtende Person nicht sieht (nur die Zahl). */
  bezugsklienten: number;
  /** Heute laufende, genehmigte Vertretungen, in denen die Person vertritt. */
  vertritt: { benutzerId: string; name: string; bis: string }[];
  /** Heute laufende, genehmigte Vertretungen der Person selbst. */
  wirdVertretenVon: { benutzerId: string; name: string; bis: string }[];
}

export interface ZustaendigKlientDto {
  klientId: string;
  name: string;
  standortName: string | null;
  zimmerNummer: string | null;
}

/** Klient:innen, die die betrachtende Person sehen darf, plus die Zahl der uebrigen. */
export interface ZustaendigKlientenDto {
  sichtbar: ZustaendigKlientDto[];
  verborgen: number;
}

export interface ZustaendigVertretungDto {
  delegationId: string;
  /** Die andere beteiligte Person. */
  benutzerId: string;
  name: string;
  von: string;
  bis: string;
  laeuft: boolean;
  standorte: string[];
  /** Nur bei „vertritt“: die Bezugsklient:innen der vertretenen Person. */
  klienten: ZustaendigKlientenDto | null;
}

export interface MitarbeiterZustaendigkeitDto {
  benutzerId: string;
  name: string;
  aktiv: boolean;
  bezug: ZustaendigKlientenDto;
  vertritt: ZustaendigVertretungDto[];
  wirdVertretenVon: ZustaendigVertretungDto[];
}

// --- Standort-Sicht (Migration 0084, Konzept standort-sichtbarkeit) --------

/**
 * Woher ein sichtbarer Standort kommt: feste Sicht (benutzer_standort), aus
 * dem Rang ("Arbeitet an") oder geliehen aus einer laufenden Vertretung.
 */
export type StandortSichtHerkunft = "fest" | "rang" | "vertretung";

export const STANDORT_SICHT_HERKUNFT_LABEL: Record<StandortSichtHerkunft, string> = {
  fest: "fest",
  rang: "aus Rang",
  vertretung: "Vertretung",
};

export interface StandortSichtEintrag {
  standortId: string;
  standortName: string;
  herkunft: StandortSichtHerkunft;
  /** Nur bei Vertretung: letzter Tag und wer vertreten wird. */
  bis: string | null;
  vertretenerName: string | null;
}

/**
 * alle = true: keine Einschraenkung, eintraege dann leer. alle = false und
 * eintraege leer: die Person sieht keinen Standort (Rang ohne Einrichtung).
 * Ein Standort steht hoechstens einmal drin; Vertretung nur, wenn er nicht
 * schon fest oder aus dem Rang sichtbar ist.
 */
export interface StandortSichtDto {
  alle: boolean;
  eintraege: StandortSichtEintrag[];
}

export interface StandortSichtVorschauPerson {
  benutzerId: string;
  name: string;
  heute: StandortSichtDto;
  /** Mit der jeweils anderen Regel (eingeschaltet: Vergleich mit vorher). */
  andereRegel: StandortSichtDto;
  /** Sieht mit der Regel "aus dem Rang" weniger als ohne. */
  weniger: boolean;
}

export interface StandortSichtVorschauDto {
  /** Traeger-Einstellung: Sicht aus dem Rang (true) oder bisher (false). */
  ausRang: boolean;
  /** Nur Vollzugriff schaltet um (traegerweite Wirkung). */
  darfUmschalten: boolean;
  /** Nur aktive Personen, deren Sicht sich zwischen den Regeln unterscheidet. */
  personen: StandortSichtVorschauPerson[];
}

export interface StandortDto {
  id: string;
  name: string;
  /** Abgeleitet aus strasse, plz und ort (Migration 0079), nicht direkt aenderbar. */
  adresse: string;
  aktiv: boolean;
  angebotsform: StandortAngebotsform | null;
}

// --- Standort-Steckbrief (Migration 0079, Konzept standort-daten) ----------

/** Feste Auswahl (von Dennis bestaetigt): neue Werte kommen per Migration. */
export type StandortAngebotsform =
  | "besondere_wohnform"
  | "ambulant_wg"
  | "einzelwohnen"
  | "jugendhilfe_34"
  | "hilfe_67"
  | "sonstiges";

export const STANDORT_ANGEBOTSFORM_LABEL: Record<StandortAngebotsform, string> = {
  besondere_wohnform: "Besondere Wohnform",
  ambulant_wg: "Ambulant betreute Wohngemeinschaft",
  einzelwohnen: "Ambulant betreutes Einzelwohnen",
  jugendhilfe_34: "Jugendhilfe",
  hilfe_67: "Hilfe in besonderen Lebenslagen",
  sonstiges: "Sonstiges",
};

/** Rechtsgrundlage zur Angebotsform; "Sonstiges" hat keine. */
export const STANDORT_ANGEBOTSFORM_RECHTSGRUNDLAGE: Record<StandortAngebotsform, string | null> = {
  besondere_wohnform: "SGB IX",
  ambulant_wg: "SGB IX",
  einzelwohnen: "SGB IX",
  jugendhilfe_34: "§ 34 SGB VIII",
  hilfe_67: "§ 67 SGB XII",
  sonstiges: null,
};

export type StandortBetreuungsumfang = "rund_um_die_uhr" | "tagsueber" | "stundenweise";
export const STANDORT_BETREUUNGSUMFANG_LABEL: Record<StandortBetreuungsumfang, string> = {
  rund_um_die_uhr: "rund um die Uhr",
  tagsueber: "tagsüber mit Rufbereitschaft",
  stundenweise: "stundenweise (ambulant)",
};

export type StandortBarrierefreiheit = "barrierefrei" | "teilweise" | "nicht";
export const STANDORT_BARRIEREFREIHEIT_LABEL: Record<StandortBarrierefreiheit, string> = {
  barrierefrei: "barrierefrei",
  teilweise: "teilweise barrierefrei",
  nicht: "nicht barrierefrei",
};

/**
 * Die pflegbaren Angaben. Kostenstelle und IK-Nummer FEHLEN im JSON (nicht
 * null), wenn das Konto standorte.bearbeiten nicht hat -- durchgesetzt im
 * Service, nicht in der Oberflaeche.
 */
export interface StandortAngabenDto {
  name: string;
  angebotsform: StandortAngebotsform | null;
  zielgruppe: string | null;
  betreuungsumfang: StandortBetreuungsumfang | null;
  inBetriebSeit: string | null;
  strasse: string;
  plz: string | null;
  ort: string | null;
  telefon: string | null;
  fax: string | null;
  email: string | null;
  buerozeiten: string | null;
  bereitschaftTelefon: string | null;
  bereitschaftHinweis: string | null;
  barrierefreiheit: StandortBarrierefreiheit | null;
  barrierefreiheitHinweis: string | null;
  oepnv: string | null;
  zugang: string | null;
  kostenstelle?: string | null;
  ikNummer?: string | null;
  hinweise: string | null;
}

/** Fuer PATCH /standorte/:id: jedes Feld optional, "" bzw. null leert es. */
export type StandortAenderungDto = Partial<Omit<StandortAngabenDto, "strasse" | "name">> & {
  name?: string;
  strasse?: string;
  aktiv?: boolean;
};

export interface StandortLeitungDto {
  benutzerId: string;
  name: string;
  /** Titel der Position im Organigramm, z. B. "Einrichtungsleitung". */
  positionTitel: string;
}

/**
 * Eine Person im Abschnitt "Leitung & Team" des Steckbriefs (Rueckmeldung
 * "Standorte Mitarbeiter", Konzept standort-team). Alles abgeleitet aus
 * Organigramm, Profil, Abwesenheiten und Belegung -- nichts davon wird
 * fuer den Steckbrief eigens eingetragen.
 */
export interface StandortTeamPersonDto {
  benutzerId: string;
  name: string;
  /** Wie BenutzerListEintragDto.farbIndex: dieselbe Personenfarbe wie im Kalender. */
  farbIndex: number;
  /** Titel der heutigen Position, bevorzugt die an diesem Standort; null = keine Position. */
  positionTitel: string | null;
  istLeitung: boolean;
  /**
   * Heute laufende Abwesenheit, null = nicht abwesend. art ist null, wenn
   * die betrachtende Person den Grund nicht sehen darf (nur die Person
   * selbst und abwesenheiten.art-sehen, wie im Kalender).
   */
  abwesenheit: { bis: string; art: AbwesenheitArt | null } | null;
  /** Klient:innen mit laufender Belegung an DIESEM Standort, deren Bezugsbetreuung die Person ist. */
  bezugKlienten: number;
  /** Aus dem eigenen Profil (Mitarbeitende sehen Profile untereinander ohnehin, Migration 0058). */
  telefon: string | null;
  erreichbarkeit: string | null;
  bevorzugteKontaktart: KontaktArt | null;
  /** Andere aktive Standorte der Person, nur solche, die die betrachtende Person sehen darf. */
  weitereStandorte: { id: string; name: string }[];
  /** Wie BenutzerListEintragDto.bildVersion. */
  bildVersion: string | null;
}

export interface StandortTeamDto {
  /** Alle Personen (Leitung und Team); entspricht personen.length. */
  anzahl: number;
  /** Leitung zuerst (in Organigramm-Reihenfolge), dann alphabetisch. */
  personen: StandortTeamPersonDto[];
  /** Titel von Leitungspositionen am Standort ohne heutige Besetzung. */
  unbesetzteLeitung: string[];
}

/** Was fehlt, damit der Steckbrief im Alltag traegt (Konzept 4.1). */
export type StandortFehlendeAngabe = "angebotsform" | "telefon" | "bereitschaft" | "anschrift";
export const STANDORT_FEHLENDE_ANGABE_LABEL: Record<StandortFehlendeAngabe, string> = {
  angebotsform: "Angebotsform",
  telefon: "Telefon",
  bereitschaft: "Bereitschaftsnummer",
  anschrift: "PLZ und Ort",
};

/** Eine Zeile der Standortliste unter Organisatorisch, alles Abgeleitete schon gerechnet. */
export interface StandortListenEintragDto extends StandortDto {
  telefon: string | null;
  plaetzeEingerichtet: number;
  plaetzeBelegt: number;
  leitung: StandortLeitungDto[];
  fehlendeAngaben: StandortFehlendeAngabe[];
}

export interface StandortSteckbriefDto {
  id: string;
  aktiv: boolean;
  adresse: string;
  angaben: StandortAngabenDto;
  /** true = Konto hat standorte.bearbeiten (und der Standort ist erlaubt). */
  darfBearbeiten: boolean;
  /** Org-Einheit (Einrichtungsknoten) fuer den Sprung ins Organigramm. */
  orgUnitId: string | null;
  plaetze: { eingerichtet: number; belegt: number; frei: number; zimmer: number };
  leitung: StandortLeitungDto[];
  team: StandortTeamDto;
  fehlendeAngaben: StandortFehlendeAngabe[];
  /** Kontakte vor Ort -- fuer alle, die den Standort sehen (Phase 2). */
  kontakte: StandortKontaktDto[];
  /**
   * Genehmigte Plaetze: die kleinste Zahl unter den heute gueltigen
   * Vereinbarungen (die engste Grenze bindet). Fuer alle sichtbar -- die
   * Zahl allein verraet keine Verguetung. null = keine Vereinbarung mit Plaetzen.
   */
  genehmigtePlaetze: number | null;
  /** true = Konto hat standorte.vereinbarungen. */
  darfVereinbarungen: boolean;
  /** Nur mit standorte.vereinbarungen; ohne das Recht fehlt das Feld ganz. */
  vereinbarungen?: StandortVereinbarungDto[];
}

export type StandortKontaktRolle =
  | "vermieter"
  | "hausmeister"
  | "notdienst"
  | "krisendienst"
  | "hausarzt"
  | "apotheke"
  | "polizei"
  | "sonstiges";
/** Reihenfolge = Anzeigereihenfolge im Steckbrief. */
export const STANDORT_KONTAKT_ROLLE_LABEL: Record<StandortKontaktRolle, string> = {
  notdienst: "Notdienst",
  krisendienst: "Krisendienst",
  polizei: "Polizei",
  vermieter: "Vermieter / Hausverwaltung",
  hausmeister: "Hausmeister",
  hausarzt: "Hausarztpraxis",
  apotheke: "Apotheke",
  sonstiges: "Sonstiges",
};
/** Rollen, die in der mobilen Ansicht unter "Im Notfall" stehen. */
export const STANDORT_KONTAKT_NOTFALL_ROLLEN: readonly StandortKontaktRolle[] = ["notdienst", "krisendienst", "polizei"];

export interface StandortKontaktDto {
  id: string;
  rolle: StandortKontaktRolle;
  name: string;
  telefon: string | null;
  email: string | null;
  hinweis: string | null;
}

export interface StandortKontaktEingabe {
  rolle: StandortKontaktRolle;
  name: string;
  telefon?: string | null;
  email?: string | null;
  hinweis?: string | null;
}

export type StandortVereinbarungArt = "leistungsvereinbarung" | "verguetungsvereinbarung" | "betriebserlaubnis" | "sonstige";
export const STANDORT_VEREINBARUNG_ART_LABEL: Record<StandortVereinbarungArt, string> = {
  leistungsvereinbarung: "Leistungsvereinbarung",
  verguetungsvereinbarung: "Vergütungsvereinbarung",
  betriebserlaubnis: "Betriebserlaubnis / Heimaufsicht",
  sonstige: "Sonstige Vereinbarung",
};

/** Abgeleitet aus Laufzeit, Storno und Folgevereinbarung -- nie gespeichert. */
export type StandortVereinbarungStatus = "kuenftig" | "gueltig" | "endet_bald" | "verlaengert" | "abgelaufen" | "storniert";
export const STANDORT_VEREINBARUNG_STATUS_LABEL: Record<StandortVereinbarungStatus, string> = {
  kuenftig: "Künftig",
  gueltig: "Gültig",
  endet_bald: "Endet bald",
  verlaengert: "Verlängert",
  abgelaufen: "Abgelaufen",
  storniert: "Storniert",
};

export interface StandortVereinbarungDto {
  id: string;
  art: StandortVereinbarungArt;
  partner: string;
  kennung: string | null;
  gueltigVon: string;
  gueltigBis: string | null;
  plaetze: number | null;
  verguetungTagCent: number | null;
  bemerkung: string | null;
  erstelltAm: string;
  erstelltVonName: string | null;
  storniertAm: string | null;
  stornoGrund: string | null;
  status: StandortVereinbarungStatus;
  /** Tage bis zum Ende, nur bei status "endet_bald". */
  endetInTagen: number | null;
}

export interface StandortVereinbarungEingabe {
  art: StandortVereinbarungArt;
  partner: string;
  kennung?: string | null;
  gueltigVon: string;
  gueltigBis?: string | null;
  plaetze?: number | null;
  verguetungTagCent?: number | null;
  bemerkung?: string | null;
}

/** Nur diese drei Felder sind nachtraeglich korrigierbar (Migration 0081). */
export interface StandortVereinbarungAenderung {
  gueltigBis?: string | null;
  kennung?: string | null;
  bemerkung?: string | null;
}

export interface StandortUebersichtDto {
  standort: StandortDto;
  zimmer: {
    anzahl: number;
    plaetzeGesamt: number;
    plaetzeBelegt: number;
    plaetzeFrei: number;
    liste: {
      id: string;
      nummer: string;
      etage: string;
      kapazitaet: number;
      bewohner: { klientId: string; name: string }[];
    }[];
  };
  klienten: {
    id: string;
    name: string;
    aktenzeichen: string | null;
    amt: string | null;
    zimmerNummer: string;
    einzug: string;
    hzlWoechentlich: boolean;
  }[];
  kassenbuch: {
    hausSaldoCent: number;
    klientenSaldoCent: number;
    hzl: { bezahlt: number; gesamt: number; isoJahr: number; isoWoche: number };
    offeneStornoantraege: number;
    letzteBuchungen: {
      id: string;
      datum: string;
      betragCent: number;
      verwendungszweck: string;
      typBezeichnung: string;
      klientName: string | null;
    }[];
  };
}

export interface RaumplanPositionDto {
  x: number;
  y: number;
}

export interface RaumplanEtageDto {
  etage: string;
  hatGrundriss: boolean;
  zimmer: {
    id: string;
    nummer: string;
    kapazitaet: number;
    bewohner: { klientId: string; name: string; einzug: string; auszug: string | null }[];
    geplanteEinzuege: { klientId: string; name: string; einzug: string }[];
    warteliste: { name: string; eingetragenAm: string }[];
    offeneAufgaben: { id: string; titel: string; prioritaet: "niedrig" | "normal" | "hoch"; faelligAm: string | null }[];
    kapazitaetsantrag: { alteKapazitaet: number; neueKapazitaet: number; beantragtVonName: string | null } | null;
    position: RaumplanPositionDto | null;
  }[];
  raeume: { id: string; name: string; position: RaumplanPositionDto | null }[];
}

export interface RaumplanDto {
  standort: { id: string; name: string };
  darfBearbeiten: boolean;
  etagen: RaumplanEtageDto[];
}

export interface ZimmerBewohnerDto {
  id: string;
  name: string;
  einzug: string;
  // Gesetzt, wenn der Auszug schon geplant, aber noch nicht eingetreten ist
  // (sonst waere die Person gar kein aktueller Bewohner mehr, siehe
  // zimmer.service.ts: ladeBewohner()). Zeigt sich in der Oberflaeche als
  // "Auszug geplant am ..."-Hinweis.
  auszug: string | null;
  belegungId: string;
  /** Profilbild der Klient:in (Migration 0091), null = keins. */
  bildVersion: string | null;
}

/**
 * Ein Kapazitaetsantrag wirkt NIE sofort (anders als Nummer/Etage) --
 * siehe zimmer.service.ts, kapazitaetAendern()/kapazitaetEntscheiden().
 * Vier-Augen: die entscheidende Person braucht das eigene Recht
 * zimmer.kapazitaet-entscheiden und darf nie die eigene Anfrage bestätigen
 * (beantragtVonId dient clientseitig nur fürs Erkennen der eigenen Anfrage).
 */
export interface OffenerKapazitaetsantragDto {
  id: string;
  alteKapazitaet: number;
  neueKapazitaet: number;
  beantragtVonName: string;
  beantragtVonId: string;
  beantragtAm: string;
}

/**
 * Warteliste je Zimmer (siehe migrations/0038_zimmer_warteliste.sql):
 * bewusst ohne Datum, nur Reihenfolge nach eingetragenAm -- druckt eine
 * Absicht/Reihenfolge aus ("sobald ein Platz frei wird"), kein festes
 * Versprechen. Das feste Datum entsteht erst beim tatsaechlichen Einzug.
 */
export interface ZimmerWartelisteEintragDto {
  id: string;
  klientId: string;
  klientName: string;
  eingetragenAm: string;
  eingetragenVonName: string | null;
}

export interface ZimmerListEintragDto {
  id: string;
  nummer: string;
  etage: string;
  standortId: string;
  standortName: string;
  /** Eigene Wohnanschrift (Einzelwohnen, Migration 0079); null = Anschrift des Standorts. */
  anschrift: string | null;
  kapazitaet: number;
  status: Zimmerstatus;
  bewohner: ZimmerBewohnerDto[];
  warteliste: ZimmerWartelisteEintragDto[];
  offenerKapazitaetsantrag: OffenerKapazitaetsantragDto | null;
  /** Angaben aus migrations/0110 -- in der Liste, weil Karte und Filter sie brauchen. */
  art: ZimmerArt;
  bezeichnung: string | null;
  flaecheQm: number | null;
  barrierefreiheit: StandortBarrierefreiheit | null;
  merkmalIds: string[];
}

// ---------------------------------------------------------------------------
// Zimmer-Angaben (migrations/0110, 0111; Konzept "Neues Zimmer" 13.12.2026)
// ---------------------------------------------------------------------------

/** Steuert nur, was abgefragt wird: Zaehler und Miete gibt es nur bei Wohnungen. */
export type ZimmerArt = "zimmer" | "appartement" | "wohnung";
export const ZIMMER_ART_LABEL: Record<ZimmerArt, string> = {
  zimmer: "Zimmer",
  appartement: "Appartement",
  wohnung: "Wohnung",
};

/** Hoechstens so viele Zimmer in einer Serie -- ein Haus, kein Tippfehler mit 10.000 Zimmern. */
export const ZIMMER_SERIE_MAX = 50;

/**
 * Beschriftungen einer Zimmer-Serie. Die Beschriftung ist frei (Wunsch
 * 13.12.2026: "0.001" = Zimmer 1 im Erdgeschoss), also zaehlt nur die
 * Ziffernfolge am Ende hoch; alles davor bleibt stehen, und die Stellenzahl
 * von "von" bleibt erhalten ("0.009" -> "0.010", nicht "0.10").
 * Gemeinsam fuer Vorschau im Dialog und Anlage in der API, damit beide
 * dieselben Nummern meinen.
 */
export function zimmerSerieNummern(von: string, bis: string): { nummern: string[] } | { fehler: string } {
  const a = /^(.*?)(\d+)$/.exec(von.trim());
  const b = /^(.*?)(\d+)$/.exec(bis.trim());
  if (!a || !b) return { fehler: "„von“ und „bis“ müssen auf eine Zahl enden, z. B. 101 bis 112 oder 0.001 bis 0.012." };
  if (a[1] !== b[1]) return { fehler: `„von“ und „bis“ brauchen denselben Anfang (${a[1] || "ohne"} / ${b[1] || "ohne"}).` };
  const start = Number(a[2]);
  const ende = Number(b[2]);
  if (ende < start) return { fehler: "„bis“ darf nicht kleiner als „von“ sein." };
  if (ende - start + 1 > ZIMMER_SERIE_MAX) return { fehler: `Höchstens ${ZIMMER_SERIE_MAX} Zimmer auf einmal.` };
  const stellen = a[2].length;
  const nummern: string[] = [];
  for (let n = start; n <= ende; n++) nummern.push(a[1] + String(n).padStart(stellen, "0"));
  return { nummern };
}

export type ZimmerInventarZustand = "neu" | "gut" | "gebraucht" | "beschaedigt";
export const ZIMMER_INVENTAR_ZUSTAND_LABEL: Record<ZimmerInventarZustand, string> = {
  neu: "Neu",
  gut: "Gut",
  gebraucht: "Gebraucht",
  beschaedigt: "Beschädigt",
};

export type ZimmerZaehlerArt = "strom" | "wasser_kalt" | "wasser_warm" | "heizung" | "gas";
export const ZIMMER_ZAEHLER_ART_LABEL: Record<ZimmerZaehlerArt, string> = {
  strom: "Strom",
  wasser_kalt: "Wasser kalt",
  wasser_warm: "Wasser warm",
  heizung: "Heizung",
  gas: "Gas",
};
export const ZIMMER_ZAEHLER_EINHEIT: Record<ZimmerZaehlerArt, string> = {
  strom: "kWh",
  wasser_kalt: "m³",
  wasser_warm: "m³",
  heizung: "Einheiten",
  gas: "m³",
};

export type ZimmerZaehlerstandAnlass = "anfang" | "einzug" | "auszug" | "ablesung" | "korrektur";
export const ZIMMER_ZAEHLERSTAND_ANLASS_LABEL: Record<ZimmerZaehlerstandAnlass, string> = {
  anfang: "Anfangsstand",
  einzug: "Einzug",
  auszug: "Auszug",
  ablesung: "Ablesung",
  korrektur: "Korrektur",
};

export interface ZimmerMerkmalDto {
  id: string;
  bezeichnung: string;
  aktiv: boolean;
  reihenfolge: number;
  /** Anzahl Zimmer mit diesem Merkmal -- ein benutztes Merkmal laesst sich nur ausblenden. */
  zimmerAnzahl: number;
}

export interface ZimmerInventarDto {
  id: string;
  bezeichnung: string;
  anzahl: number;
  zustand: ZimmerInventarZustand;
}

export interface ZimmerZaehlerstandDto {
  id: string;
  stand: number;
  abgelesenAm: string;
  anlass: ZimmerZaehlerstandAnlass;
  bemerkung: string | null;
  erfasstVonName: string | null;
}

export interface ZimmerZaehlerDto {
  id: string;
  art: ZimmerZaehlerArt;
  nummer: string | null;
  /** Neueste zuerst; Staende werden nie geaendert (0111). */
  staende: ZimmerZaehlerstandDto[];
}

export interface ZimmerMieteDto {
  kaltmieteCent: number;
  nebenkostenCent: number;
  giltAb: string;
  vermieter: string | null;
  vermieterKontakt: string | null;
}

export interface ZimmerFotoDto {
  id: string;
  beschriftung: string | null;
  /** Teil der Bild-URL, damit ein ersetztes Foto nicht aus dem Cache kommt. */
  version: string;
}

/** Alles, was das Zimmer-Panel ueber den Raum zeigt (GET /zimmer/:id/steckbrief). */
export interface ZimmerSteckbriefDto {
  id: string;
  art: ZimmerArt;
  bezeichnung: string | null;
  anschrift: string | null;
  flaecheQm: number | null;
  barrierefreiheit: StandortBarrierefreiheit | null;
  barrierefreiheitHinweis: string | null;
  schluesselAnzahl: number | null;
  schluesselKennung: string | null;
  hinweise: string | null;
  merkmale: { id: string; bezeichnung: string }[];
  inventar: ZimmerInventarDto[];
  zaehler: ZimmerZaehlerDto[];
  /** Gilt heute (bzw. zuletzt erfasst); null ohne Recht zimmer.kosten-sehen oder ohne Eintrag. */
  miete: ZimmerMieteDto | null;
  /** zimmer.kosten-sehen -- ohne das Recht fehlt die Miete ganz, nicht nur in der Anzeige. */
  darfKostenSehen: boolean;
  fotos: ZimmerFotoDto[];
}

export interface ZimmerInventarEingabe {
  bezeichnung: string;
  anzahl: number;
  zustand: ZimmerInventarZustand;
}

export interface ZimmerZaehlerEingabe {
  art: ZimmerZaehlerArt;
  nummer?: string | null;
  /** Anfangsstand beim Anlegen; ohne Stand wird nur der Zaehler angelegt. */
  stand?: number | null;
  abgelesenAm?: string | null;
}

export interface ZimmerMieteEingabe {
  kaltmieteCent: number;
  nebenkostenCent: number;
  giltAb: string;
  vermieter?: string | null;
  vermieterKontakt?: string | null;
}

/** Angaben, die Anlegen, Serie und Bearbeiten gemeinsam haben. */
export interface ZimmerAngabenEingabe {
  art?: ZimmerArt;
  bezeichnung?: string | null;
  flaecheQm?: number | null;
  barrierefreiheit?: StandortBarrierefreiheit | null;
  barrierefreiheitHinweis?: string | null;
  schluesselAnzahl?: number | null;
  schluesselKennung?: string | null;
  hinweise?: string | null;
  merkmalIds?: string[];
}

export interface ZimmerAnlegenEingabe extends ZimmerAngabenEingabe {
  standortId: string;
  nummer: string;
  etage?: string;
  kapazitaet?: number;
  anschrift?: string | null;
  inventar?: ZimmerInventarEingabe[];
  zaehler?: ZimmerZaehlerEingabe[];
  miete?: ZimmerMieteEingabe | null;
  vorlageId?: string | null;
}

export interface ZimmerSerieEingabe extends ZimmerAngabenEingabe {
  standortId: string;
  /** Erste und letzte Beschriftung, z. B. "101"/"112" oder "0.001"/"0.012". */
  von: string;
  bis: string;
  etage?: string;
  kapazitaet?: number;
  inventar?: ZimmerInventarEingabe[];
  vorlageId?: string | null;
}

export interface ZimmerSerieErgebnisDto {
  angelegt: string[];
  /** Nummern, die es schon gibt (aktiv oder deaktiviert) -- nichts daran geaendert. */
  uebersprungen: string[];
}

/** Antwort auf "gibt es diese Nummer schon?" -- auch deaktivierte, damit der Dialog Wieder-Aktivieren anbieten kann. */
export interface ZimmerNummerTrefferDto {
  nummer: string;
  zimmerId: string;
  vorhandeneNummer: string;
  aktiv: boolean;
}

/** Zimmer-Vorlage (migrations/0112): fuellt den Dialog vor, ein Zimmer merkt sich keine Vorlage. */
export interface ZimmerVorlageEingabe {
  name: string;
  /** Keine Wohnung: deren Anschrift, Zaehler und Miete lassen sich nicht vorbelegen. */
  art: Exclude<ZimmerArt, "wohnung">;
  kapazitaet: number;
  flaecheQm: number | null;
  barrierefreiheit: StandortBarrierefreiheit | null;
  schluesselAnzahl: number | null;
  merkmalIds: string[];
  inventar: ZimmerInventarEingabe[];
}

export interface ZimmerVorlageDto extends ZimmerVorlageEingabe {
  id: string;
}

export interface ZimmerAktualisierenEingabe extends ZimmerAngabenEingabe {
  nummer: string;
  etage?: string;
  anschrift?: string | null;
}

export interface BelegungsverlaufEintragDto {
  id: string;
  klientId: string | null;
  name: string;
  einzug: string;
  auszug: string | null;
  istAktuell: boolean;
  // Einzug liegt noch in der Zukunft -- noch nicht begonnen, fuer die
  // "Geplant"-Kennzeichnung in der Oberflaeche.
  geplant: boolean;
}

export interface KlientListEintragDto {
  id: string;
  vorname: string;
  nachname: string;
  aktenzeichen: string;
  /** Bezeichnung des Amts aus der Ämterliste (migrations/0102). */
  amt: string;
  amtId: string;
  hzlRhythmus: HzlRhythmus;
  aktuellesZimmer:
    | {
        id: string;
        nummer: string;
        standortName: string;
        belegungId: string;
        einzug: string;
        auszug: string | null;
        /** "Auszug geplant am" (0097): nur Planung, kein Auszug; Aufgabenregeln hängen daran. */
        auszugGeplant: string | null;
      }
    | null;
  anonymisiertAm: string | null;
  // Siehe migrations/0036_klient_archivierung.sql -- ein archivierter Klient
  // ist eingefroren (keine neuen Tagesberichte/Buchungen/... mehr moeglich,
  // siehe klientIstArchiviert()) und aus der Standardliste ausgeblendet,
  // aber reversibel (anders als anonymisiertAm).
  archiviertAm: string | null;
  /**
   * Profilbild (Migration 0091), null = keins. Bei archivierten und
   * anonymisierten Klient:innen immer null: das Bild wird dabei geloescht.
   */
  bildVersion: string | null;
}

export interface KlientDetailDto extends KlientListEintragDto {
  geburtsdatum: string | null;
  aufnahmeAm: string | null;
  entlassenAm: string | null;
  stammdaten: KlientStammdatenDto | null;
  kontakte: KlientKontaktDto[];
  archiviertVonName: string | null;
  /** Nur in der Antwort auf POST /klienten: Formulare der Aufnahme-Vorlage, die nicht angeheftet werden konnten. */
  formulareNichtAngeheftet?: string[];
  // Ein Eintrag pro Archivierungsvorgang (append-only, siehe
  // klient_archiv_pdf) -- auch nach dem Entarchivieren bleiben fruehere
  // Snapshots herunterladbar.
  archivPdfs: { id: string; erstelltAm: string; erstelltVonName: string | null }[];
  // Zimmer, fuer die dieser Klient auf der Warteliste steht (siehe
  // migrations/0038_zimmer_warteliste.sql) -- rein informativ, Hinzufuegen/
  // Entfernen laufen ueber die Zimmer-Route (ZimmerListEintragDto.warteliste).
  wartelisten: { eintragId: string; zimmerId: string; zimmerNummer: string; standortName: string; eingetragenAm: string }[];
}

/**
 * Erweitertes Klientenprofil aus dem Aufnahme-Datenblatt, 1:1 zu Klient
 * (siehe migrations/0034_klient_stammdaten.sql). "Zuständiges Jugendamt
 * (Name)" ist bewusst NICHT hier -- das ist KlientDetailDto.amt.
 * Aufnahme-/Entlassungsdatum ebenfalls bewusst nicht hier -- die werden aus
 * der Zimmer-Belegung abgeleitet (siehe KlientDetailDto.aufnahmeAm/-entlassenAm).
 */
export interface KlientStammdatenDto {
  geburtsort: string | null;
  nationalitaet: string | null;
  sorgeberechtigt: string | null;
  bezugsbetreuerId: string | null;
  bezugsbetreuerName: string | null;
  betreuungsstunden: string | null;
  telefon: string | null;
  sprachen: string | null;
  anmerkungen: string | null;
  personaldokumente: string | null;
  bankkonto: string | null;
  iban: string | null;
  /** Wie HZL ausgezahlt wird -- Vorgabe für den Zahlungsweg im Kassenbuch. */
  hzlAuszahlungsart: "bar" | "ueberweisung";
  jugendamtAdresse: string | null;
  jugendamtSachbearbeiter: string | null;
  jugendamtStellenzeichen: string | null;
  jugendamtTelefon: string | null;
  jugendamtEmail: string | null;
  wjhName: string | null;
  wjhTelefon: string | null;
  wjhEmail: string | null;
  personensorgeberechtigte: string | null;
  besuchskontakte: string | null;
  krankenkasse: string | null;
  versichertennummer: string | null;
  medikamente: string | null;
  diagnosen: string | null;
  allergien: string | null;
  besonderheitenGesundheitlich: string | null;
  besonderheitenPsychisch: string | null;
  schule: string | null;
  klassenstufe: string | null;
  schulabschluesse: string | null;
  foerderbedarfe: string | null;
  vorherigeEinrichtungTraeger: string | null;
  vorherigeEinrichtungKontakt: string | null;
  vorherigeEinrichtungAnfrageAm: string | null;
  vorherigeEinrichtungEinzugAm: string | null;
  vorherigeEinrichtungAuszugAm: string | null;
  aktualisiertAm: string;
}

export interface KlientKontaktDto {
  id: string;
  beziehung: string | null;
  name: string;
  adresse: string | null;
  email: string | null;
  telefon: string | null;
}

export const ZIMMERSTATUS_LABEL: Record<Zimmerstatus, string> = {
  vergeben: "Vergeben",
  teilweise: "Teilweise belegt",
  zugeordnet: "Zugeordnet",
};

export const HZL_RHYTHMUS_LABEL: Record<HzlRhythmus, string> = {
  monatlich: "Monatlich",
  woechentlich: "Wöchentlich",
};

/**
 * Frei durch die Leitung verwaltbar (siehe migrations/0035_kassenbuchung_typ.sql)
 * -- kein fester ENUM mehr. "kommentarPflicht" steuert zugleich, ob das
 * Feld an einer Buchung "Verwendungszweck" (Pflicht) oder "Kommentar"
 * (optional) heisst. "istHzl" markiert den einen Systemtyp je Mandant, an
 * dem die Wochenuebersicht und die Sperre gegen doppelte Auszahlung
 * haengen -- weder umbenennbar noch deaktivierbar.
 */
export interface KassenbuchungTypDto {
  id: string;
  bezeichnung: string;
  kommentarPflicht: boolean;
  istHzl: boolean;
  aktiv: boolean;
  /** Rolle im Spartopf: Spargeld (ansparen) bzw. Anschaffung aus Erspartem (auszahlen). */
  spartopf: KassenbuchSpartopfRolle | null;
  /** Einbehalten für das Haus: auf dieses Hauskonto (Migration 0095). */
  hauskontoArtId: string | null;
  hauskontoBezeichnung: string | null;
  /** In der Auszahlungsregel als monatlicher Abzug wählbar. */
  alsAbzug: boolean;
  /** Ohne Beleg erscheint die Buchung unter „Wartet auf Sie“. */
  belegNoetig: boolean;
}

/** Was mit dem Geld einer Buchungsart passiert -- aus spartopf/hauskontoArtId abgeleitet. */
export type KassenbuchVerwendung = "auszahlen" | "einbehalten" | "ansparen" | "spartopf_auszahlen";
export function verwendungVonTyp(t: { spartopf: KassenbuchSpartopfRolle | null; hauskontoArtId: string | null }): KassenbuchVerwendung {
  if (t.spartopf === "ansparen") return "ansparen";
  if (t.spartopf === "auszahlen") return "spartopf_auszahlen";
  if (t.hauskontoArtId) return "einbehalten";
  return "auszahlen";
}
export const VERWENDUNG_LABEL: Record<KassenbuchVerwendung, string> = {
  auszahlen: "An die Person auszahlen",
  einbehalten: "Einbehalten für das Haus",
  ansparen: "Ansparen (Spartopf)",
  spartopf_auszahlen: "Auszahlung aus dem Spartopf",
};

export type KassenbuchSpartopfRolle = "ansparen" | "auszahlen";
export type KassenbuchZahlungsweg = "bar" | "ueberweisung" | "umbuchung";
export type KassenbuchTopf = "verfuegbar" | "angespart";
export type KassenbuchHerkunft = "erfasst" | "startwert" | "import";

export const ZAHLUNGSWEG_LABEL: Record<KassenbuchZahlungsweg, string> = {
  bar: "Bar",
  ueberweisung: "Überweisung",
  umbuchung: "Umbuchung",
};

export interface KassenbuchungTeilnehmerDto {
  klientId: string | null;
  benutzerId: string | null;
  name: string;
}

export interface OffenerStornoantragDto {
  id: string;
  grund: string;
  beantragtVonName: string;
  beantragtAm: string;
}

/**
 * GET /kassenbuchungen/salden: Kassenstand über ALLE sichtbaren Buchungen
 * (ohne stornierte) und der Stand vor dem geladenen Zeitraum, damit der
 * laufende Saldo im Journal stimmt, obwohl nur ein Zeitraum geladen ist.
 */
export interface KassenbuchSaldenDto {
  klientGesamtCent: number;
  klientVorherCent: number;
  standortGesamtCent: number;
  standortVorherCent: number;
  klientAnzahl: number;
  standortAnzahl: number;
}

/**
 * Genau eins von klientId/standortId ist gesetzt (siehe migrations/0030):
 * die meisten Buchungen gehören einem Klienten, eine Standort-Buchung
 * (Spaßgeld/Freizeitveranstaltung) gehört dem ganzen Haus. HZL ist
 * ausschließlich klientenbezogen.
 */
export interface KassenbuchungDto {
  id: string;
  /** Laufende Belegnummer je Mandant (Anzeige: KB-00042). */
  belegnummer: number;
  klientId: string | null;
  klientName: string | null;
  standortId: string | null;
  standortName: string | null;
  datum: string;
  betragCent: number;
  verwendungszweck: string;
  /** null nur beim Startwert (Übernahme eines Bestands, keine Geldbewegung). */
  typId: string | null;
  typBezeichnung: string;
  istHzl: boolean;
  isoJahr: number | null;
  isoWoche: number | null;
  storniert: boolean;
  stornoGrund: string | null;
  hatUnterschrift: boolean;
  gebuchtVonName: string | null;
  teilnehmer: KassenbuchungTeilnehmerDto[];
  offenerStornoantrag: OffenerStornoantragDto | null;
  zahlungsweg: KassenbuchZahlungsweg;
  zahlungsvermerk: string | null;
  topf: KassenbuchTopf;
  herkunft: KassenbuchHerkunft;
  /** Bei Import: Dateiname und Zeile der Quelle. */
  importDatei: string | null;
  importZeile: number | null;
  /** Sammelbuchung: Klammer, Nummer des Teils (Umbuchungspaar teilt sie), Kopf = Teil 1 im Topf verfügbar. */
  sammelId: string | null;
  sammelPos: number | null;
  istSammelKopf: boolean;
  /** Spartopf-Rolle des Typs (Spargeld / Anschaffung aus Erspartem). */
  spartopfRolle: KassenbuchSpartopfRolle | null;
  /** Hauskonto: am Haus direkt gebucht oder von der Person einbehalten (Migration 0095). */
  hauskontoArtId: string | null;
  hauskontoBezeichnung: string | null;
  /** Bei einbehaltenem Geld: das Haus, dessen Konto es bekommt. */
  hauskontoStandortName: string | null;
  /** Gültige (nicht ersetzte) Belege am Kopf der Buchung. */
  belegAnzahl: number;
  /** Ein Teil hat eine Art mit „Beleg nötig“. */
  belegNoetig: boolean;
  /**
   * Darf die angemeldete Person ueber den offenen Storno-Antrag entscheiden?
   * Recht kassenbuch.storno-entscheiden UND nicht selbst gebucht (Vier-Augen,
   * Migration 0045). Vorher zeigte die Liste „Genehmigen“ allen, und erst der
   * Server lehnte ab.
   */
  darfStornoEntscheiden: boolean;
}

/**
 * Konto einer Klient:in im Kassenbuch (Ansicht „Nach Person“). Der Stand ist
 * die Summe aller nicht stornierten Buchungen, berechnet beim Lesen, nie
 * gespeichert (CLAUDE.md Regel 4).
 */
export interface KassenbuchKontoDto {
  klientId: string;
  klientName: string;
  /** Haus der aktuellen Belegung, null ohne offene Belegung. */
  standortName: string | null;
  standCent: number;
  /** Stand vor dem Stichtag `vor` (exklusiv), 0 ohne Stichtag. */
  standVorherCent: number;
  anzahlBuchungen: number;
  letzteBuchung: string | null;
  /** Topf „angespart“ (Spargeld auf dem Trägerkonto); standCent ist nur „verfügbar“. */
  angespartCent: number;
  /** Startwert gesetzt (oder Import vorhanden)? false = „Startwert fehlt“ nur relevant, wenn vor dem Stichtag aufgenommen. */
  hatStartwert: boolean;
  /** Erste Belegung (Aufnahme), für die Übernahme-Übersicht. */
  aufnahme: string | null;
}

/** Hauskasse (Standort-Buchungen: Spaßgeld, Ausflüge) eines Hauses. */
export interface KassenbuchHauskasseDto {
  standortId: string;
  standortName: string;
  standCent: number;
  /** Stand vor dem Stichtag `vor` (exklusiv), 0 ohne Stichtag. */
  standVorherCent: number;
  anzahlBuchungen: number;
  hatStartwert: boolean;
}

/** Alles, was der Kopf des Kassenbuchs auf einmal braucht. */
export interface KassenbuchUeberblickDto {
  konten: KassenbuchKontoDto[];
  hauskassen: KassenbuchHauskasseDto[];
  /** Offene Storno-Antraege, unabhaengig vom gewaehlten Monat. */
  offeneStornoantraege: KassenbuchungDto[];
  /** Spartopf-Anträge, über die die angemeldete Person entscheiden darf. */
  offeneSpartopfAntraege: SpartopfAntragDto[];
  /** Summe aller Spartöpfe (Verwahrgeld auf dem Trägerkonto). */
  spartoepfeCent: number;
  /** Buchungen der letzten 365 Tage, deren Art einen Beleg braucht und die keinen haben. */
  ohneBeleg: number;
  /** Personen mit fälligen Monatsumbuchungen (Auszahlungsregel). */
  monatsumbuchungenFaellig: number;
  /** Auszahlungsregeln, die in den nächsten 4 Wochen enden, ohne Nachfolger. */
  regelnLaufenAus: { klientId: string; klientName: string; giltBis: string }[];
}

export type SpartopfAntragStatus = "beantragt" | "freigegeben" | "abgelehnt" | "ausgezahlt";

export interface SpartopfAntragDto {
  id: string;
  klientId: string;
  klientName: string;
  betragCent: number;
  anschaffung: string;
  zahlungsweg: "bar" | "ueberweisung";
  status: SpartopfAntragStatus;
  beantragtVonName: string | null;
  beantragtAm: string;
  entschiedenVonName: string | null;
  entschiedenAm: string | null;
  ablehnungGrund: string | null;
  kassenbuchungId: string | null;
  /** Recht kassenbuch.spartopf-freigeben UND nicht selbst beantragt. */
  darfEntscheiden: boolean;
}

export interface KassenbuchEinstellungDto {
  spartopfFreigabe: boolean;
  uebernahmeStichtag: string | null;
  /** Ein 5. Auszahlungstag im Monat: auf den 1. des Folgemonats verschieben oder als Vorgriff am Tag selbst. */
  fuenfteWoche: KassenbuchFuenfteWoche;
}
export type KassenbuchFuenfteWoche = "verschieben" | "vorgriff";

/** Ein Teil einer Sammelbuchung beim Anlegen. */
export interface KassenbuchTeilEingabe {
  typId: string;
  betragCent: number;
  verwendungszweck?: string;
}

/** Was das Buchungsformular zu einer Person wissen muss (Vorgabe aus der Akte). */
export interface KassenbuchVorgabeDto {
  hzlAuszahlungsart: "bar" | "ueberweisung";
  ibanKurz: string | null;
  kontoinhaber: string | null;
  plan: AuszahlungsplanTeilDto[];
  angespartCent: number;
  /** Stichtag des Startwerts -- davor kann nicht gebucht werden. */
  startwertStichtag: string | null;
  spartopfFreigabe: boolean;
}

export interface AuszahlungsplanTeilDto {
  typId: string;
  typBezeichnung: string;
  zweck: string | null;
  betragCent: number;
  spartopfRolle: KassenbuchSpartopfRolle | null;
  istHzl: boolean;
}

/** „Ausgezahlt nach Art“ in der Akte -- beim Lesen gerechnet. */
export interface KassenbuchNachArtDto {
  von: string | null;
  bis: string | null;
  arten: { typId: string; bezeichnung: string; ausgabenCent: number; vortragCent: number }[];
  ausgabenCent: number;
  einnahmenCent: number;
  angespartCent: number;
  /** Ab wann gezählt wird, wenn „seit Aufnahme“ gewählt ist (Stichtag ohne Vortrag). */
  hinweis: string | null;
}

export interface KassenbuchStartwertEingabe {
  klientId?: string;
  standortId?: string;
  stichtag: string;
  standCent: number;
  angespartCent?: number;
  herkunftText: string;
  vortrag?: { typId: string; seit: string; betragCent: number }[];
}

export interface KassenbuchUebernahmeZeileDto {
  art: "klient" | "hauskasse";
  id: string;
  name: string;
  standortName: string | null;
  aufnahme: string | null;
  startwert: { id: string; datum: string; standCent: number; angespartCent: number } | null;
  importierteBuchungen: number;
  ersteErfassteBuchung: string | null;
}

export interface KassenbuchUebernahmeDto {
  stichtag: string | null;
  zeilen: KassenbuchUebernahmeZeileDto[];
  importe: KassenbuchImportDto[];
}

export interface KassenbuchImportDto {
  id: string;
  dateiname: string;
  zeilen: number;
  importiert: number;
  vonName: string | null;
  am: string;
  storniertAm: string | null;
  /** Schon an DATEV gegangen? Dann nur noch Buchung für Buchung stornierbar. */
  anDatev: boolean;
}

/** Eine Zeile aus der Datei, Spalten schon zugeordnet (Text wie in der Datei). */
export interface KassenbuchImportZeileEingabe {
  zeile: number;
  datum: string;
  person: string;
  art: string;
  zweck?: string;
  betrag: string;
  zahlungsweg?: string;
}

export interface KassenbuchImportEingabe {
  dateiname: string;
  zeilen: KassenbuchImportZeileEingabe[];
  /** Unbekannte Art aus der Datei → vorhandener Typ. */
  artZuordnung: Record<string, string>;
  /** Fester Zahlungsweg, falls keine Spalte zugeordnet ist. */
  zahlungswegFest: "bar" | "ueberweisung";
  /** Spaltenzuordnung, nur gemerkt für den nächsten Import. */
  spalten: Record<string, string>;
  /** Einnahme/Ausgabe: true = positive Beträge in der Datei sind Auszahlungen. */
  positivIstAusgabe: boolean;
}

export interface KassenbuchImportPruefZeileDto {
  zeile: number;
  status: "gruen" | "gelb" | "rot";
  meldung: string | null;
  datum: string | null;
  klientId: string | null;
  klientName: string | null;
  typId: string | null;
  typBezeichnung: string | null;
  betragCent: number | null;
  zahlungsweg: "bar" | "ueberweisung";
  zweck: string;
}

export interface KassenbuchImportPruefungDto {
  zeilen: KassenbuchImportPruefZeileDto[];
  gruen: number;
  gelb: number;
  rot: number;
  unbekannteArten: string[];
}

/** Herkunft und Weg einer Buchung fuer die Detailansicht. */
export interface KassenbuchungVerlaufDto {
  erstelltAm: string;
  storniertAm: string | null;
  storniertVonName: string | null;
  stornoantraege: {
    id: string;
    grund: string;
    status: "beantragt" | "genehmigt" | "abgelehnt";
    beantragtVonName: string | null;
    beantragtAm: string;
    entschiedenVonName: string | null;
    entschiedenAm: string | null;
    ablehnungGrund: string | null;
  }[];
  /** Wann die Buchung (oder ihr Storno) an DATEV ging -- leer, solange nicht exportiert. */
  datev: {
    art: "buchung" | "storno";
    exportArt: "monat" | "nachtrag";
    monat: string;
    nachtragNr: number | null;
    erstelltAm: string;
  }[];
}

export interface WochenuebersichtEintragDto {
  klientId: string;
  klientName: string;
  /** Einzeln, damit die Uebergabeansicht "Vorname + Initial" zeigen kann, ohne den Namen zu raten. */
  vorname: string;
  nachname: string;
  bezahlt: boolean;
  buchungId: string | null;
  betragCent: number | null;
  datum: string | null;
  /** Zuletzt ausgezahlter HZL-Betrag (positiv, ohne stornierte) -- Vorschlag fuer die naechste Auszahlung. */
  letzterHzlBetragCent: number | null;
  /** Saldo aller nicht stornierten Buchungen dieser Klient:in (Barbetrag). */
  saldoCent: number;
  /** Vorgabe aus der Akte (Stammdaten → HZL-Auszahlung). */
  hzlAuszahlungsart: "bar" | "ueberweisung";
  /** IBAN gekürzt (letzte 4 Stellen), null ohne IBAN. */
  ibanKurz: string | null;
  kontoinhaber: string | null;
  /** Auszahlungsplan der Akte (leer = nur HZL). */
  plan: AuszahlungsplanTeilDto[];
  zahlungsweg: KassenbuchZahlungsweg | null;
  sammelId: string | null;
  /** Summe der Sammelbuchung (bezahlt) bzw. null. */
  summeCent: number | null;
  /** Vorschlag aus der Auszahlungsregel für diese Woche (null = keine Regel oder kein Anteil in dieser Woche). */
  regel: WochenRegelVorschlagDto | null;
}

/** Was die Auszahlungsregel für eine Kalenderwoche vorschlägt. */
export interface WochenRegelVorschlagDto {
  regelId: string;
  /** "keine-regel-ab": Regel gilt erst später; "kein-anteil": diese Woche bekommt nichts (4 von 4 schon). */
  art: "auszahlung" | "kein-anteil";
  betragCent: number;
  /** Monat, aus dessen Geld gezahlt wird (JJJJ-MM). */
  monat: string;
  nr: number;
  anzahl: number;
  zahltag: string;
  /** Rest nach Abzügen, für die Anzeige „¼ von 399,00 €“. */
  restCent: number;
  /** Erklärung für die Liste. */
  text: string;
}

// ---------------------------------------------------------------------------
// Kassenbuch Teil 5: Hauskonten, Auszahlungsregel, Belege (Migration 0095)
// ---------------------------------------------------------------------------

export interface HauskontoArtDto {
  id: string;
  bezeichnung: string;
  beschreibung: string | null;
  mitAbschlag: boolean;
  aktiv: boolean;
  /** Buchungsarten, die hierhin einbehalten (Anzeige „gespeist aus“). */
  arten: string[];
  anzahlBuchungen: number;
}

export interface HauskontoAbschlagDto {
  id: string;
  standortId: string;
  standortName: string;
  hauskontoArtId: string;
  betragCent: number;
  giltAb: string;
}

export interface HausKontoStandDto {
  /** null = Hauskasse (Bargeld). */
  hauskontoArtId: string | null;
  bezeichnung: string;
  standCent: number;
  einnahmenCent: number;
  ausgabenCent: number;
  /** Summe der Abschläge im Zeitraum (nur bei Konten mit Abschlag). */
  abschlagCent: number | null;
}

export interface HausUebersichtDto {
  standortId: string;
  standortName: string;
  kostenstelle: string | null;
  klientAnzahl: number;
  klientKontenCent: number;
  klientAngespartCent: number;
  konten: HausKontoStandDto[];
}

export interface HausMonatDto {
  monat: string;
  konten: { hauskontoArtId: string | null; einnahmenCent: number; ausgabenCent: number; abschlagCent: number | null }[];
}

export interface HausDetailDto extends HausUebersichtDto {
  von: string;
  bis: string;
  monate: HausMonatDto[];
  /** Einnahmen und Ausgaben im Zeitraum nach Art, über alle Konten des Hauses. */
  posten: { bezeichnung: string; hauskontoArtId: string | null; einnahmenCent: number; ausgabenCent: number }[];
}

export type AuszahlungsRhythmus = "woechentlich" | "zweiwoechentlich" | "monatlich";
export type AbzugZeitpunkt = "monatsanfang" | "eingang";

export interface AuszahlungsregelAbzugDto {
  typId: string;
  typBezeichnung: string;
  betragCent: number;
  verwendung: KassenbuchVerwendung;
  hauskontoBezeichnung: string | null;
}

export interface AuszahlungsregelDto {
  id: string;
  klientId: string;
  giltAb: string;
  giltBis: string | null;
  monatsbetragCent: number;
  rhythmus: AuszahlungsRhythmus;
  /** ISO-Wochentag, 1 = Montag. */
  auszahlungstag: number;
  abzugZeitpunkt: AbzugZeitpunkt;
  abzuege: AuszahlungsregelAbzugDto[];
  restCent: number;
  angelegtVonName: string | null;
  angelegtAm: string;
  aufgehobenAm: string | null;
}

export interface AuszahlungsregelEingabe {
  giltAb: string;
  giltBis: string | null;
  monatsbetragCent: number;
  rhythmus: AuszahlungsRhythmus;
  auszahlungstag: number;
  abzugZeitpunkt: AbzugZeitpunkt;
  abzuege: { typId: string; betragCent: number }[];
}

export interface MonatsumbuchungDto {
  klientId: string;
  klientName: string;
  standortName: string | null;
  monat: string;
  datum: string;
  /** null = feste Kosten ohne Auszahlungsregel (Migration 0116). */
  regelId: string | null;
  abzuege: { typId: string; typBezeichnung: string; betragCent: number; verwendung: KassenbuchVerwendung }[];
  summeCent: number;
  /** Bei "Mit dem Eingang": noch kein Eingang im Monat -> noch nicht fällig. */
  faellig: boolean;
  grund: string | null;
}

// ---------------------------------------------------------------------------
// Feste Kosten (Migration 0116): zentral beim Träger, je Person anpassbar
// ---------------------------------------------------------------------------

export type FesteKostenGiltFuer = "alle" | "haeuser" | "auswahl";
export type FesteKostenArt = "euro" | "prozent";
export type FesteKostenWirkung = "standard" | "betrag" | "entfaellt";

export const FESTE_KOSTEN_GILT_FUER_LABEL: Record<FesteKostenGiltFuer, string> = {
  alle: "Alle Klient:innen",
  haeuser: "Nur in bestimmten Häusern",
  auswahl: "Nur wem es in der Akte zugeordnet wird",
};

export interface FesteKostenBetragDto {
  id: string;
  /** null = Betrag des Trägers, sonst nur für dieses Haus. */
  standortId: string | null;
  standortName: string | null;
  giltAb: string;
  art: FesteKostenArt;
  betragCent: number | null;
  /** Basispunkte: 500 = 5,00 %. */
  prozentBp: number | null;
  angelegtVonName: string | null;
  angelegtAm: string;
}

export interface FesteKostenDto {
  id: string;
  typId: string;
  typBezeichnung: string;
  verwendung: KassenbuchVerwendung;
  hauskontoBezeichnung: string | null;
  giltFuer: FesteKostenGiltFuer;
  standortIds: string[];
  ohneRegel: boolean;
  aktiv: boolean;
  betraege: FesteKostenBetragDto[];
  /** Wie viele Klient:innen im laufenden Monat betroffen sind (nur sichtbare). */
  betroffen: number;
}

export interface FesteKostenEingabe {
  typId: string;
  giltFuer: FesteKostenGiltFuer;
  standortIds: string[];
  ohneRegel: boolean;
}

export interface FesteKostenBetragEingabe {
  standortId: string | null;
  giltAb: string;
  art: FesteKostenArt;
  betragCent: number | null;
  prozentBp: number | null;
}

/** Was eine Betragsänderung ab einem Monat bewirkt (Vorschau vor dem Speichern). */
export interface FesteKostenVorschauDto {
  monat: string;
  betroffen: number;
  /** Personen, bei denen nach der Änderung nichts mehr zum Auszahlen bliebe. */
  ohneRest: string[];
  /** Personen mit eigenem Betrag oder "entfällt": die Änderung betrifft sie nicht. */
  mitAbweichung: number;
}

export interface FesteKostenPersonDto {
  id: string;
  festeKostenId: string;
  giltAb: string;
  wirkung: FesteKostenWirkung;
  art: FesteKostenArt | null;
  betragCent: number | null;
  prozentBp: number | null;
  grund: string | null;
  angelegtVonName: string | null;
  angelegtAm: string;
}

export interface FesteKostenPersonEingabe {
  giltAb: string;
  wirkung: FesteKostenWirkung;
  art: FesteKostenArt | null;
  betragCent: number | null;
  prozentBp: number | null;
  grund: string | null;
}

/** Eine feste Kostenposition, wie sie in einem Monat bei einer Person wirkt. */
export interface FesteKostenImMonatDto {
  festeKostenId: string;
  typId: string;
  typBezeichnung: string;
  verwendung: KassenbuchVerwendung;
  hauskontoBezeichnung: string | null;
  /** Woher der Betrag kommt. */
  quelle: "traeger" | "haus" | "person" | "regel";
  art: FesteKostenArt;
  betragCent: number | null;
  prozentBp: number | null;
  /** Abgezogen wird nur, wenn true; sonst steht in hinweis, warum nicht. */
  wirkt: boolean;
  /** Abzug in Cent (bei Prozent vom Monatsbetrag gerechnet); null wenn er nicht wirkt. */
  abzugCent: number | null;
  hinweis: string | null;
  /** Eintrag der Person, der in diesem Monat gilt (null = keiner). */
  person: FesteKostenPersonDto | null;
}

export interface KlientFesteKostenDto {
  monat: string;
  standortName: string | null;
  regelId: string | null;
  monatsbetragCent: number | null;
  positionen: FesteKostenImMonatDto[];
  /** Alle Einträge der Person (Verlauf). */
  eintraege: FesteKostenPersonDto[];
  /** Darf die angemeldete Person Abweichungen eintragen? */
  darfAendern: boolean;
}

/**
 * Abzug in Cent aus Euro oder Prozent. Prozent wird vom Monatsbetrag der
 * Auszahlungsregel gerechnet und kaufmännisch auf Cent gerundet. Dieselbe
 * Funktion auf Server und im Browser, damit Vorschau und Buchung gleich sind.
 */
export function festeKostenCent(art: FesteKostenArt, betragCent: number | null, prozentBp: number | null, monatsbetragCent: number | null): number | null {
  if (art === "euro") return betragCent;
  if (monatsbetragCent === null || prozentBp === null) return null;
  return Math.round((monatsbetragCent * prozentBp) / 10000);
}

/** "5,00 %" aus Basispunkten. */
export function prozentText(bp: number): string {
  return `${(bp / 100).toFixed(2).replace(".", ",")} %`;
}

export interface KassenbuchBelegDto {
  id: string;
  kassenbuchungId: string;
  dateiname: string;
  mimeType: "image/jpeg" | "image/png" | "application/pdf";
  groesse: number;
  hochgeladenVonName: string | null;
  hochgeladenAm: string;
  ersetztAm: string | null;
  ersetztVonName: string | null;
  ersetztGrund: string | null;
}

export const WOCHENTAG_LABEL = ["", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"] as const;

/** Ein Auszahlungstermin der Regel in einem Monat. */
export interface AuszahlungsTermin {
  /** 1..anzahl */
  nr: number;
  /** Tag der Auszahlung (JJJJ-MM-TT). */
  zahltag: string;
  /** Kalenderwoche, die diese Auszahlung abdeckt (für die HZL-Wochensperre). */
  deckt: { jahr: number; woche: number };
}

function tagIso(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}
function isoWocheUtc(d: Date): { jahr: number; woche: number } {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const tag = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - tag);
  const jahrStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return { jahr: t.getUTCFullYear(), woche: Math.ceil(((t.getTime() - jahrStart.getTime()) / 86400000 + 1) / 7) };
}
function tageImMonat(jahr: number, monat0: number, isoTag: number): Date[] {
  const tage: Date[] = [];
  for (let d = new Date(Date.UTC(jahr, monat0, 1)); d.getUTCMonth() === monat0; d = new Date(d.getTime() + 86400000)) {
    if ((d.getUTCDay() || 7) === isoTag) tage.push(d);
  }
  return tage;
}

/**
 * Auszahlungstermine eines Monats nach der Regel. Jeder Monat hat genau 4
 * Viertel (bzw. 2 Hälften, 1 Monatsbetrag). Ein 5. Auszahlungstag gehört schon
 * zum Folgemonat (Dennis, 05.12.2026): "verschieben" zahlt ihn am 1. des
 * Folgemonats aus, "vorgriff" am Tag selbst -- beides als Termin 1 des
 * Folgemonats. Danach folgen die eigenen Auszahlungstage des Monats.
 *
 * Folge, die man kennen muss: 52 Wochen, aber nur 48 Viertel im Jahr. Eine
 * Woche am Monatsende bekommt deshalb manchmal nichts ("kein Anteil").
 */
export function auszahlungstermine(
  monat: string,
  regel: { rhythmus: AuszahlungsRhythmus; auszahlungstag: number },
  fuenfteWoche: KassenbuchFuenfteWoche
): AuszahlungsTermin[] {
  const [j, m] = monat.split("-").map(Number);
  const eigene = tageImMonat(j, m - 1, regel.auszahlungstag);
  const vorMonat = new Date(Date.UTC(j, m - 2, 1));
  const vorher = tageImMonat(vorMonat.getUTCFullYear(), vorMonat.getUTCMonth(), regel.auszahlungstag);
  const woechentlich: AuszahlungsTermin[] = [];
  if (vorher.length >= 5) {
    const uebertrag = vorher[4];
    const erster = new Date(Date.UTC(j, m - 1, 1));
    woechentlich.push({ nr: 1, zahltag: tagIso(fuenfteWoche === "vorgriff" ? uebertrag : erster), deckt: isoWocheUtc(uebertrag) });
  }
  for (const d of eigene) {
    if (woechentlich.length >= 4) break;
    woechentlich.push({ nr: woechentlich.length + 1, zahltag: tagIso(d), deckt: isoWocheUtc(d) });
  }
  if (regel.rhythmus === "woechentlich") return woechentlich;
  const gewaehlt = regel.rhythmus === "zweiwoechentlich" ? [woechentlich[0], woechentlich[2]] : [woechentlich[0]];
  return gewaehlt.map((t, i) => ({ ...t, nr: i + 1 }));
}

/** Betrag je Termin: gleich große Teile, der letzte bekommt den Rundungsrest. */
export function teilbetrag(restCent: number, nr: number, anzahl: number): number {
  const teil = Math.floor(restCent / anzahl);
  return nr === anzahl ? restCent - teil * (anzahl - 1) : teil;
}

/** Monate (JJJJ-MM), in denen ein Termin in die Kalenderwoche fallen kann. */
export function monateZurWoche(montag: string): string[] {
  const d = new Date(`${montag}T00:00:00Z`);
  const s = new Set<string>();
  for (const off of [-7, 0, 6, 14]) {
    const x = new Date(d.getTime() + off * 86400000);
    s.add(`${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return [...s].sort();
}

export interface KostenuebernahmeDto {
  id: string;
  klientId: string;
  amt: string;
  amtId: string;
  von: string;
  bis: string | null;
}

export interface HilfeplanVerlaufDto {
  id: string;
  fortschritt: number;
  notiz: string | null;
  erstelltAm: string;
  erstelltVonName: string | null;
  tagesbericht: { id: string; datum: string } | null;
}

export interface HilfeplanZielDto {
  id: string;
  hilfeplanId: string;
  titel: string;
  beschreibung: string | null;
  faelligAm: string | null;
  verworfen: boolean;
  /** Abgeleitet aus dem juengsten Verlaufseintrag (0 ohne Eintrag). */
  fortschritt: number;
  erreicht: boolean;
  ueberfaellig: boolean;
  /** Neueste zuerst. */
  verlauf: HilfeplanVerlaufDto[];
}

export interface HilfeplanDto {
  id: string;
  klientId: string;
  von: string;
  bis: string | null;
  naechstesGespraech: string | null;
  bemerkung: string | null;
  ziele: HilfeplanZielDto[];
}

export type RechnungStatus = "beantragt" | "genehmigt" | "ausgezahlt" | "abgelehnt";

export interface RechnungDto {
  id: string;
  klientId: string;
  klientName: string;
  betragCent: number;
  beschreibung: string;
  erstelltAm: string;
  status: RechnungStatus;
  statusGrund: string | null;
  hatDokument: boolean;
}

export interface RechnungDetailDto extends RechnungDto {
  statusVerlauf: { status: RechnungStatus; grund: string | null; geaendertAm: string }[];
}

export const RECHNUNG_STATUS_LABEL: Record<RechnungStatus, string> = {
  beantragt: "Beantragt",
  genehmigt: "Genehmigt",
  ausgezahlt: "Ausgezahlt",
  abgelehnt: "Abgelehnt",
};

export interface TagDto {
  id: string;
  name: string;
}

export interface TagesberichtDokumentDto {
  id: string;
  dateiname: string;
  mimeType: string;
  erstelltAm: string;
}

/**
 * Eine Antwort, dieselben Daten fuer jede Rolle -- welche Kacheln davon
 * angezeigt werden, entscheidet ausschliesslich das Frontend
 * (apps/web/src/dashboard/sichtbarkeit.ts).
 */
export interface DashboardDto {
  zimmer: { frei: number; gesamt: number; standorte: number };
  hzlWoche: { bezahlt: number; gesamt: number; isoJahr: number; isoWoche: number };
  offeneRechnungen: { anzahl: number; summeCent: number };
  offeneStornoantraege: { anzahl: number };
  mitarbeitende: { aktiv: number; gesamt: number; ausstehendeResets: number };
  kostenuebernahmenBaldEndend: {
    klientId: string;
    klientName: string;
    amt: string;
    bis: string;
    tageVerbleibend: number;
    /** Erinnerungsstufe: 30, 60 oder 90 Tage (kleinste Schwelle, die noch >= Restzeit ist). */
    stufeTage: 30 | 60 | 90;
  }[];
  /**
   * Kachel "Kostenübernahmen": je Klient:in die laufende (sonst die nächste
   * kommende) Kostenübernahme; amt === null = wohnt hier, hat aber keine.
   * null statt Liste: kein Recht „Kostenübernahmen ansehen“.
   */
  kostenuebersicht: {
    klientId: string;
    klientName: string;
    standortName: string | null;
    zimmerNummer: string | null;
    amt: string | null;
    von: string | null;
    bis: string | null;
    tageVerbleibend: number | null;
  }[] | null;
  klientenOhneTagesbericht: {
    klientId: string;
    klientName: string;
    standortName: string;
    zimmerNummer: string;
    tageSeitLetztem: number | null;
  }[];
  /** Offene Aufgaben mit Ortsbezug (Einrichtung, Raum, Zimmer) ohne Zuweisung. */
  unzugewieseneZimmeraufgaben: DashboardAufgabeDto[];
  freieZimmer: {
    zimmerId: string;
    nummer: string;
    etage: string | null;
    standortName: string;
    freiePlaetze: number;
  }[];
  meineOffenenAufgaben: DashboardAufgabeDto[];
}

export interface TagesberichtDto {
  id: string;
  klientId: string;
  klientName: string;
  /** "Nachname, Vorname" -- Sortierschluessel fuer die Uebersicht. */
  klientSortierName: string;
  autorName: string | null;
  datum: string;
  text: string;
  tags: TagDto[];
  dokumente: TagesberichtDokumentDto[];
  anzahlAenderungen: number;
  bearbeitbar: boolean;
  /**
   * Mit dem Tagesbericht abgeschlossene, angeheftete Formulare. Die
   * Kurzfassung ("Schlaf: unruhig · Vorfall: Nein") wird beim Lesen aus den
   * Datenpunkten abgeleitet, nie gespeichert (CLAUDE.md Regel 4) -- sie
   * steht in der Liste dort, wo sonst der Freitext steht.
   */
  protokolle: { id: string; formularName: string; kurzfassung: string }[];
}

export interface TagesberichtAenderungDto {
  id: string;
  art: "bearbeitet" | "tag_hinzugefuegt" | "tag_entfernt" | "dokument_hinzugefuegt";
  geaendertAm: string;
  geaendertVonName: string | null;
  textAlt: string | null;
  textNeu: string | null;
  datumAlt: string | null;
  datumNeu: string | null;
  tagName: string | null;
  dokumentName: string | null;
}

export type AufgabePrioritaet = "niedrig" | "normal" | "hoch";

export const AUFGABE_PRIORITAET_LABEL: Record<AufgabePrioritaet, string> = {
  niedrig: "Niedrig",
  normal: "Normal",
  hoch: "Hoch",
};

export type AufgabeWiederholung = "taeglich" | "woechentlich" | "monatlich" | "jaehrlich";

/** Einzahl und Mehrzahl fuer "jeden Tag" / "alle 2 Tage". */
export const AUFGABE_WIEDERHOLUNG_LABEL: Record<AufgabeWiederholung, { eins: string; einheit: string; label: string }> = {
  taeglich: { label: "Täglich", eins: "Jeden Tag", einheit: "Tage" },
  woechentlich: { label: "Wöchentlich", eins: "Jede Woche", einheit: "Wochen" },
  monatlich: { label: "Monatlich", eins: "Jeden Monat", einheit: "Monate" },
  jaehrlich: { label: "Jährlich", eins: "Jedes Jahr", einheit: "Jahre" },
};

/**
 * Woran eine Aufgabe haengt (Migrationen 0089, 0096). Abgeleitet aus der
 * gesetzten Spalte, nicht gespeichert. Eine Wohnung im Einzelwohnen ist
 * technisch ein Zimmer und laeuft deshalb unter "zimmer".
 */
export type AufgabeBezug = "persoenlich" | "einrichtung" | "raum" | "zimmer" | "klient";

export interface AufgabePersonDto {
  id: string;
  name: string;
}

/** Schmale Fassung fuer die Heute-Ansicht. */
export interface DashboardAufgabeDto {
  id: string;
  titel: string;
  bezug: AufgabeBezug;
  standortName: string | null;
  zimmerNummer: string | null;
  raumName: string | null;
  /** Voller Name oder Initialen, beim Lesen gebildet. */
  klientName: string | null;
  prioritaet: AufgabePrioritaet;
  faelligAm: string | null;
  faelligUm: string | null;
  wiederholung: AufgabeWiederholung | null;
  /** Namen der Zustaendigen (gemeinsame Aufgabe: mehrere). */
  zustaendigeNamen: string[];
}

/**
 * Ein einheitliches Modell fuer Aufgaben mit Bezug (Einrichtung, Raum,
 * Zimmer, Klient:in) und persoenliche Aufgaben -- siehe Migrationen 0033,
 * 0089, 0096. Zustaendige sind davon unabhaengig: keine, eine oder mehrere
 * (gemeinsame Aufgabe, ein Haken fuer alle).
 */
export interface AufgabeDto {
  id: string;
  titel: string;
  beschreibung: string | null;
  prioritaet: AufgabePrioritaet;
  faelligAm: string | null;
  /** "HH:MM", nur zusammen mit faelligAm. */
  faelligUm: string | null;
  /** Gesetzt = beim Erledigen entsteht die naechste Aufgabe der Reihe. */
  wiederholung: AufgabeWiederholung | null;
  wiederholungIntervall: number;
  bezug: AufgabeBezug;
  zimmerId: string | null;
  zimmerNummer: string | null;
  raumId: string | null;
  raumName: string | null;
  /** Standort der Aufgabe; bei Raum, Zimmer und Klient:in abgeleitet. */
  standortId: string | null;
  standortName: string | null;
  klientId: string | null;
  /** Voller Name oder Initialen, beim Lesen gebildet. */
  klientName: string | null;
  zustaendige: AufgabePersonDto[];
  /** null bei Aufgaben aus einer Regel (0097): die hat niemand angelegt. */
  erstelltVon: string | null;
  erstelltVonName: string | null;
  /** Gesetzt bei Aufgaben, die eine Aufgabenregel angelegt hat. */
  regelId: string | null;
  regelName: string | null;
  /** Art des Auslösers der Regel: bei "ueberwachung" heißt entfallen "Ursache behoben". */
  regelArt: AufgabeAusloeserArt | null;
  /** Von selbst entfallen (Auszug zurückgenommen o. Ä.); erledigtAm ist dann auch gesetzt. */
  entfallenAm: string | null;
  /** Nachfassen (0098): wann die Leitung dazugeholt wurde, weil die Aufgabe liegen blieb. */
  nachgefasstAm: string | null;
  /** Aufgabe aus dem Topf (0101): alle sehen sie, genau eine Person übernimmt, jede Runde ist wieder frei. */
  topf: boolean;
  /** Bei einer Topf-Aufgabe: seit wann die Person sie hat; null = liegt frei im Topf. */
  uebernommenAm: string | null;
  schritte: AufgabeSchrittDto[];
  erledigtAm: string | null;
  erledigtVonName: string | null;
  erstelltAm: string;
  /** Vom Server berechnet: Ersteller:in, zustaendige Person oder Koordinationsrecht. */
  darfBearbeiten: boolean;
}

export interface AufgabenAnzahlDto {
  /** offene Zimmer-Aufgaben je zimmerId, fuer die Badge in der Zimmeruebersicht. */
  jeZimmer: Record<string, number>;
  /** davon ueberfaellig (Faelligkeit vor heute, Berliner Zeit); Zimmer ohne Ueberfaelliges fehlen. */
  ueberfaelligJeZimmer: Record<string, number>;
  /** offene Aufgaben, fuer die die eigene Person (mit) zustaendig ist. */
  eigene: number;
  eigeneUeberfaellig: number;
  eigeneHeute: number;
  /** nach heute bis einschliesslich Sonntag */
  eigeneDieseWoche: number;
  /** offen im Topf und für mich sichtbar */
  imTopf: number;
}

/** Reiter der Seite "Aufgaben". */
export type AufgabenAnsicht = "meine" | "topf" | "team" | "erledigt";

/** Verlauf einer Topf-Aufgabe (0101). */
export type AufgabeVerlaufArt = "uebernommen" | "zurueckgegeben" | "zugeteilt";

export interface AufgabeVerlaufDto {
  ereignisse: { art: AufgabeVerlaufArt; name: string; vonName: string; am: string }[];
  /** Die letzten erledigten Runden einer wiederkehrenden Aufgabe, neueste zuerst. */
  letzteRunden: { faelligAm: string | null; erledigtAm: string; erledigtVonName: string | null }[];
}

/**
 * Alles, was auf eine Entscheidung der angemeldeten Person wartet. Nicht
 * gespeichert, sondern bei jeder Anfrage aus den Antraegen gelesen
 * (CLAUDE.md Regel 4): ist entschieden, verschwindet der Eintrag bei allen.
 */
export type FreigabeArt = "storno" | "spartopf" | "kapazitaet" | "vertretung" | "unterschrift" | "rueckmeldung" | "rechnung" | "rang";

export const FREIGABE_ART_LABEL: Record<FreigabeArt, string> = {
  storno: "Storno",
  spartopf: "Spartopf",
  kapazitaet: "Kapazität",
  vertretung: "Vertretung",
  unterschrift: "Unterschrift",
  rueckmeldung: "Rückmeldung",
  rechnung: "Rechnung",
  rang: "Rang",
};

export interface FreigabeDto {
  art: FreigabeArt;
  /** Kennung des Antrags; bei Unterschriften protokollId:baustein:platz. */
  id: string;
  titel: string;
  /** Eine Zeile Zusatz: Ort, Betrag, Klient:in -- schon fertig formuliert. */
  meta: string | null;
  beantragtAm: string | null;
  beantragtVonName: string | null;
  /** Wohin der Knopf fuehrt; die Entscheidung faellt im bestehenden Dialog. */
  klientId: string | null;
  standortId: string | null;
  protokollId: string | null;
  baustein: string | null;
  platz: string | null;
}

/** Schritt zum Abhaken innerhalb einer Aufgabe (0097); jeder Haken zeigt Person und Zeit. */
export interface AufgabeSchrittDto {
  id: string;
  text: string;
  erledigtAm: string | null;
  erledigtVonName: string | null;
}

export const AUFGABE_MAX_SCHRITTE = 20;

/**
 * Platzhalter in Aufgabentexten aus Regeln. Sie bleiben gespeichert und
 * werden beim LESEN gefuellt (CLAUDE.md Regel 6): so greifen Initialen und
 * Anonymisierung, und ein verschobener Stichtag zeigt sofort das neue Datum.
 */
export const AUFGABE_PLATZHALTER = [
  { schluessel: "klient", label: "Klient:in" },
  { schluessel: "datum", label: "Stichtag" },
  { schluessel: "einrichtung", label: "Einrichtung" },
  { schluessel: "person", label: "Beteiligte Person" },
] as const;

export type AufgabePlatzhalter = (typeof AUFGABE_PLATZHALTER)[number]["schluessel"];

const PLATZHALTER_ERSATZ: Record<AufgabePlatzhalter, string> = {
  klient: "Klient:in",
  datum: "Stichtag",
  einrichtung: "Einrichtung",
  person: "Person",
};

/** Fehlt ein Wert, bleibt eine lesbare Lücke statt "{klient}" stehen. */
export function fuellePlatzhalter(text: string, werte: Partial<Record<AufgabePlatzhalter, string | null>>): string {
  if (!text.includes("{")) return text;
  return text.replace(/\{(klient|datum|einrichtung|person)\}/g, (_, k: AufgabePlatzhalter) => {
    const wert = werte[k];
    if (!wert) return PLATZHALTER_ERSATZ[k];
    if (k === "datum" && /^\d{4}-\d{2}-\d{2}/.test(wert)) {
      const [j, m, t] = wert.slice(0, 10).split("-");
      return `${t}.${m}.${j}`;
    }
    return wert;
  });
}

/**
 * Feste Liste der Auslöser (0097, 0098: aufgabe_ausloeser_faelle). Bewusst
 * keine freien Formeln: jeder Auslöser liest Daten vieler Menschen und ist
 * deshalb einzeln programmiert und geprüft.
 *
 * Vier Arten (Konzept): Frist (vor/nach einem Datum), Ereignis (sobald etwas
 * passiert ist), Überwachung (solange etwas fehlt; die Aufgabe erledigt sich
 * von selbst, wenn die Ursache weg ist) und Zeitplan (regelmäßig je
 * Einrichtung).
 */
export type AufgabeAusloeser =
  | "auszug_geplant"
  | "einzug"
  | "kostenuebernahme_ende"
  | "hilfeplan_ende"
  | "hilfeplan_gespraech"
  | "hilfeplan_ziel"
  | "geburtstag"
  | "vereinbarung_ende"
  | "auszahlungsregel_ende"
  | "vertretung_ende"
  | "anwaerter_angenommen"
  | "formular_abgeschlossen"
  | "konto_neu"
  | "konto_deaktiviert"
  | "kein_tagesbericht"
  | "keine_kostenuebernahme"
  | "keine_bezugsbetreuung"
  | "beleg_fehlt"
  | "entwurf_liegt"
  | "zimmer_leer"
  | "arbeitszeit_offen"
  | "zeitplan";

export type AufgabeAusloeserArt = "frist" | "ereignis" | "ueberwachung" | "zeitplan";

export const AUFGABE_AUSLOESER_ART_LABEL: Record<AufgabeAusloeserArt, { label: string; kurz: string }> = {
  frist: { label: "Frist", kurz: "Eine Zeit vor oder nach einem Datum, das in hecaso steht." },
  ereignis: { label: "Ereignis", kurz: "Sobald etwas passiert ist." },
  ueberwachung: { label: "Überwachung", kurz: "Wenn etwas fehlt oder liegen bleibt. Die Aufgabe erledigt sich von selbst, sobald die Ursache weg ist." },
  zeitplan: { label: "Zeitplan", kurz: "Regelmäßig, für jede Einrichtung einzeln." },
};

export interface AufgabeAusloeserInfo {
  label: string;
  art: AufgabeAusloeserArt;
  bereich: "Klient:innen" | "Kassenbuch" | "Dokumentation" | "Einrichtung" | "Personal";
  /** Frist: "dem geplanten Auszug" (nach "vor"/"nach"). Ereignis: "ein Konto angelegt wurde". Überwachung: "kein Tagesbericht geschrieben wurde". */
  bezugText: string;
  /** Satz bei Abstand 0 (Frist). */
  amTag: string;
  /** Fall gehört zu einer Klient:in (Bezugsbetreuung möglich, Name als {klient}). */
  klient: boolean;
  /** Wer "Beteiligte Person" ist, falls es eine gibt -- z. B. "die buchende Person" (Nominalgruppe, sie steht im Satz als Subjekt). */
  beteiligt: string | null;
  /** Auswahl eines Formulars möglich. */
  formular: boolean;
}

export const AUFGABE_AUSLOESER: Record<AufgabeAusloeser, AufgabeAusloeserInfo> = {
  auszug_geplant: { label: "Auszug (geplantes Datum)", art: "frist", bereich: "Klient:innen", bezugText: "dem geplanten Auszug", amTag: "am Tag des geplanten Auszugs", klient: true, beteiligt: null, formular: false },
  einzug: { label: "Einzug", art: "frist", bereich: "Klient:innen", bezugText: "dem Einzug", amTag: "am Tag des Einzugs", klient: true, beteiligt: null, formular: false },
  kostenuebernahme_ende: { label: "Kostenübernahme endet", art: "frist", bereich: "Klient:innen", bezugText: "dem Ende der Kostenübernahme", amTag: "am letzten Tag der Kostenübernahme", klient: true, beteiligt: null, formular: false },
  hilfeplan_ende: { label: "Hilfeplan endet", art: "frist", bereich: "Klient:innen", bezugText: "dem Ende des Hilfeplans", amTag: "am letzten Tag des Hilfeplans", klient: true, beteiligt: null, formular: false },
  hilfeplan_gespraech: { label: "Nächstes Hilfeplangespräch", art: "frist", bereich: "Klient:innen", bezugText: "dem Hilfeplangespräch", amTag: "am Tag des Hilfeplangesprächs", klient: true, beteiligt: null, formular: false },
  hilfeplan_ziel: { label: "Ziel im Hilfeplan fällig", art: "frist", bereich: "Klient:innen", bezugText: "der Fälligkeit des Ziels", amTag: "am Tag, an dem das Ziel fällig ist", klient: true, beteiligt: null, formular: false },
  geburtstag: { label: "Geburtstag", art: "frist", bereich: "Klient:innen", bezugText: "dem Geburtstag", amTag: "am Geburtstag", klient: true, beteiligt: null, formular: false },
  auszahlungsregel_ende: { label: "Auszahlungsregel endet", art: "frist", bereich: "Kassenbuch", bezugText: "dem Ende der Auszahlungsregel", amTag: "am letzten Tag der Auszahlungsregel", klient: true, beteiligt: null, formular: false },
  vereinbarung_ende: { label: "Vereinbarung der Einrichtung endet", art: "frist", bereich: "Einrichtung", bezugText: "dem Ende der Vereinbarung", amTag: "am letzten Tag der Vereinbarung", klient: false, beteiligt: null, formular: false },
  vertretung_ende: { label: "Vertretung endet", art: "frist", bereich: "Personal", bezugText: "dem Ende der Vertretung", amTag: "am letzten Tag der Vertretung", klient: false, beteiligt: "die vertretene Person", formular: false },
  anwaerter_angenommen: { label: "Anwärter:in angenommen", art: "ereignis", bereich: "Klient:innen", bezugText: "eine Anwärter:in angenommen wurde", amTag: "", klient: true, beteiligt: "die annehmende Person", formular: false },
  formular_abgeschlossen: { label: "Formular abgeschlossen (z. B. Vorfallmeldung)", art: "ereignis", bereich: "Dokumentation", bezugText: "ein Formular abgeschlossen wurde", amTag: "", klient: true, beteiligt: "die ausfüllende Person", formular: true },
  konto_neu: { label: "Neues Konto angelegt (Einarbeitung)", art: "ereignis", bereich: "Personal", bezugText: "ein neues Konto angelegt wurde", amTag: "", klient: false, beteiligt: "die neue Person", formular: false },
  konto_deaktiviert: { label: "Konto deaktiviert", art: "ereignis", bereich: "Personal", bezugText: "ein Konto deaktiviert wurde", amTag: "", klient: false, beteiligt: null, formular: false },
  kein_tagesbericht: { label: "Kein Tagesbericht seit einigen Tagen", art: "ueberwachung", bereich: "Klient:innen", bezugText: "kein Tagesbericht geschrieben wurde", amTag: "", klient: true, beteiligt: null, formular: false },
  keine_kostenuebernahme: { label: "Keine gültige Kostenübernahme", art: "ueberwachung", bereich: "Klient:innen", bezugText: "keine gültige Kostenübernahme vorliegt", amTag: "", klient: true, beteiligt: null, formular: false },
  keine_bezugsbetreuung: { label: "Keine Bezugsbetreuung eingetragen", art: "ueberwachung", bereich: "Klient:innen", bezugText: "keine Bezugsbetreuung eingetragen ist", amTag: "", klient: true, beteiligt: null, formular: false },
  beleg_fehlt: { label: "Beleg fehlt an einer Buchung", art: "ueberwachung", bereich: "Kassenbuch", bezugText: "an einer Buchung der Beleg fehlt", amTag: "", klient: false, beteiligt: "die buchende Person", formular: false },
  entwurf_liegt: { label: "Formular liegt als Entwurf", art: "ueberwachung", bereich: "Dokumentation", bezugText: "ein Formular als Entwurf liegt", amTag: "", klient: true, beteiligt: "die Person mit dem Entwurf", formular: true },
  zimmer_leer: { label: "Zimmer steht leer", art: "ueberwachung", bereich: "Einrichtung", bezugText: "ein Zimmer leer steht", amTag: "", klient: false, beteiligt: null, formular: false },
  arbeitszeit_offen: { label: "Arbeitszeit-Monat nicht abgezeichnet", art: "ueberwachung", bereich: "Personal", bezugText: "ein Arbeitszeit-Monat nicht abgezeichnet ist", amTag: "", klient: false, beteiligt: "die Mitarbeiter:in", formular: false },
  zeitplan: { label: "Regelmäßig je Einrichtung (z. B. Rauchmelder)", art: "zeitplan", bereich: "Einrichtung", bezugText: "", amTag: "", klient: false, beteiligt: null, formular: false },
};

export type AufgabeRegelEmpfaenger = "bezugsbetreuung" | "einrichtungsleitung" | "bereichsleitung" | "person" | "team" | "beteiligt";

export const AUFGABE_REGEL_EMPFAENGER_LABEL: Record<AufgabeRegelEmpfaenger, string> = {
  bezugsbetreuung: "Bezugsbetreuer:in",
  einrichtungsleitung: "Einrichtungsleitung",
  bereichsleitung: "Bereichsleitung",
  person: "Bestimmte Person",
  team: "Topf der Einrichtung",
  beteiligt: "Beteiligte Person",
};

export type AufgabeAbstandEinheit = "tage" | "wochen" | "monate";

export const AUFGABE_ABSTAND_EINHEIT_LABEL: Record<AufgabeAbstandEinheit, { eins: string; mehr: string; dativ: string; jede: string }> = {
  tage: { eins: "Tag", mehr: "Tage", dativ: "Tagen", jede: "jeden Tag" },
  wochen: { eins: "Woche", mehr: "Wochen", dativ: "Wochen", jede: "jede Woche" },
  monate: { eins: "Monat", mehr: "Monate", dativ: "Monaten", jede: "jeden Monat" },
};

export type AufgabeNachfassenAn = "einrichtungsleitung" | "bereichsleitung";

/** Was der Editor schickt -- ohne Schalter, der hat einen eigenen Weg. */
export interface AufgabeRegelEingabe {
  name: string;
  ausloeser: AufgabeAusloeser;
  abstandWert: number;
  abstandEinheit: AufgabeAbstandEinheit;
  richtung: "vor" | "nach";
  alleStandorte: boolean;
  standortIds: string[];
  titel: string;
  beschreibung: string | null;
  prioritaet: AufgabePrioritaet;
  schritte: string[];
  empfaenger: AufgabeRegelEmpfaenger[];
  empfaengerBenutzerId: string | null;
  jePerson: boolean;
  faelligBezug: "anlage" | "stichtag";
  /** anlage: n Tage nach dem Anlegen; stichtag: n Tage vor dem Stichtag (negativ = danach). */
  faelligTage: number;
  nachholen: boolean;
  /** Nur "Formular abgeschlossen" / "Entwurf liegt": welches Formular, leer = alle. */
  formularId: string | null;
  /** Nur Zeitplan: erster Termin; Abstand ist dann der Takt. */
  zeitplanAb: string | null;
  /** Nachfassen: n Tage überfällig -> Leitung dazuholen. Beide leer = aus. */
  nachfassenTage: number | null;
  nachfassenAn: AufgabeNachfassenAn | null;
}

export interface AufgabeRegelDto extends AufgabeRegelEingabe {
  id: string;
  aktiv: boolean;
  aktivSeit: string | null;
  vorlage: string | null;
  empfaengerBenutzerName: string | null;
  formularName: string | null;
  standortNamen: string[];
  /** Zaehler fuer die Liste: wie viel diese Regel bisher angelegt hat. */
  faelle: number;
  offeneAufgaben: number;
  erledigteAufgaben: number;
  geaendertAm: string;
}

export type AufgabeRegelProbeStatus = "angelegt" | "heute" | "spaeter";

export interface AufgabeRegelProbeFallDto {
  klientName: string | null;
  standortName: string | null;
  zimmerNummer: string | null;
  personName: string | null;
  stichtag: string;
  /** Tag, an dem die Aufgabe entsteht. */
  ausloese: string;
  status: AufgabeRegelProbeStatus;
  empfaengerNamen: string[];
}

/** Probelauf: dieselbe Rechnung wie der Lauf (aufgabe_regel_kandidaten), ohne etwas anzulegen. */
export interface AufgabeRegelProbeDto {
  faelle: AufgabeRegelProbeFallDto[];
  /** Mehr Faelle als angezeigt (Liste ist begrenzt). */
  weitere: number;
  /** Faelle, deren Zeitpunkt beim Einschalten schon vorbei war: dafuer entsteht nichts. */
  uebersprungen: number;
}

/**
 * "Das macht hecaso von selbst" in der Akte: welche eingeschaltete Regel für
 * diese Person wann eine Aufgabe anlegt oder schon angelegt hat.
 */
export interface AufgabeRegelPlanDto {
  regelId: string;
  regelName: string;
  ausloeser: AufgabeAusloeser;
  /** "1 Monat vor dem geplanten Auszug" */
  abstandText: string;
  stichtag: string;
  ausloese: string;
  /** angelegt: Aufgabe existiert (offen oder erledigt); spaeter/heute: entsteht noch. */
  status: "offen" | "erledigt" | "entfallen" | "spaeter" | "heute";
  empfaengerNamen: string[];
  gemeinsam: boolean;
}

export interface AufgabeRegelVorlageDto {
  schluessel: string;
  name: string;
  kurz: string;
  eingabe: AufgabeRegelEingabe;
}

export function aufgabeAusloeserArt(a: AufgabeAusloeser): AufgabeAusloeserArt {
  return AUFGABE_AUSLOESER[a].art;
}

function datumKurz(iso: string): string {
  const [j, m, t] = iso.slice(0, 10).split("-");
  return `${t}.${m}.${j}`;
}

/**
 * Wann eine Regel greift, als Wortgruppe am Satzanfang:
 * Frist "1 Monat vor dem geplanten Auszug", Ereignis "sobald ein neues Konto
 * angelegt wurde", Überwachung "wenn seit 3 Tagen kein Tagesbericht
 * geschrieben wurde", Zeitplan "jeden Monat ab dem 01.12.2026".
 */
export function aufgabeRegelAbstandText(
  r: Pick<AufgabeRegelEingabe, "abstandWert" | "abstandEinheit" | "richtung" | "ausloeser"> & { zeitplanAb?: string | null }
): string {
  const info = AUFGABE_AUSLOESER[r.ausloeser];
  const einheit = AUFGABE_ABSTAND_EINHEIT_LABEL[r.abstandEinheit];
  const n = r.abstandWert;
  const menge = `${n} ${n === 1 ? einheit.eins : einheit.mehr}`;
  switch (info.art) {
    case "ereignis":
      return n === 0 ? `sobald ${info.bezugText}` : `${menge} nachdem ${info.bezugText}`;
    case "ueberwachung":
      return `wenn seit ${n} ${n === 1 ? einheit.eins : einheit.dativ} ${info.bezugText}`;
    case "zeitplan": {
      const takt = n <= 1 ? einheit.jede : `alle ${n} ${einheit.mehr}`;
      return r.zeitplanAb ? `${takt} ab dem ${datumKurz(r.zeitplanAb)}` : takt;
    }
    default:
      if (n === 0) return info.amTag;
      return `${menge} ${r.richtung} ${info.bezugText}`;
  }
}

/** Empfaenger als Wortgruppe: "Bezugsbetreuer:in und Einrichtungsleitung" */
export function aufgabeRegelEmpfaengerText(
  empfaenger: AufgabeRegelEmpfaenger[],
  personName: string | null,
  ausloeser?: AufgabeAusloeser
): string {
  const beteiligt = ausloeser ? AUFGABE_AUSLOESER[ausloeser].beteiligt : null;
  const teile = empfaenger.map((e) =>
    e === "person" ? personName ?? "eine bestimmte Person" : e === "beteiligt" ? beteiligt ?? "die beteiligte Person" : AUFGABE_REGEL_EMPFAENGER_LABEL[e]
  );
  if (teile.length <= 1) return teile[0] ?? "niemand";
  return `${teile.slice(0, -1).join(", ")} und ${teile[teile.length - 1]}`;
}

/** Faelligkeit als Wortgruppe: "14 Tage vor dem geplanten Auszug" */
export function aufgabeRegelFaelligText(r: Pick<AufgabeRegelEingabe, "faelligBezug" | "faelligTage" | "ausloeser">): string {
  const n = Math.abs(r.faelligTage);
  const tage = `${n} ${n === 1 ? "Tag" : "Tage"}`;
  if (r.faelligBezug === "anlage" || AUFGABE_AUSLOESER[r.ausloeser].art !== "frist") {
    return r.faelligTage === 0 ? "am Tag des Anlegens" : `${tage} nach dem Anlegen`;
  }
  const bezug = AUFGABE_AUSLOESER[r.ausloeser].bezugText;
  if (r.faelligTage === 0) return AUFGABE_AUSLOESER[r.ausloeser].amTag;
  return `${tage} ${r.faelligTage > 0 ? "vor" : "nach"} ${bezug}`;
}

/**
 * Mitgelieferte Vorlagen (Konzept: starten ausgeschaltet). Die Texte nennen
 * bewusst keine Beträge und keine Gesundheitsdaten -- sie landen bei allen
 * Empfänger:innen auf dem Bildschirm.
 */
const VORLAGE_GRUND: Omit<AufgabeRegelEingabe, "name" | "ausloeser" | "titel"> = {
  abstandWert: 0,
  abstandEinheit: "tage",
  richtung: "vor",
  alleStandorte: true,
  standortIds: [],
  beschreibung: null,
  prioritaet: "normal",
  schritte: [],
  empfaenger: ["bezugsbetreuung"],
  empfaengerBenutzerId: null,
  jePerson: false,
  faelligBezug: "anlage",
  faelligTage: 7,
  nachholen: true,
  formularId: null,
  zeitplanAb: null,
  nachfassenTage: null,
  nachfassenAn: null,
};

export const AUFGABE_REGEL_VORLAGEN: AufgabeRegelVorlageDto[] = [
  {
    schluessel: "auszug-vorbereiten",
    name: "Auszug vorbereiten",
    kurz: "3 Monate vor dem geplanten Auszug an die Einrichtungsleitung.",
    eingabe: {
      ...VORLAGE_GRUND,
      name: "Auszug vorbereiten",
      ausloeser: "auszug_geplant",
      abstandWert: 3,
      abstandEinheit: "monate",
      titel: "Auszug von {klient} vorbereiten",
      beschreibung: "{klient} zieht voraussichtlich am {datum} aus ({einrichtung}). Bitte Anschlusswohnung, Kostenträger und Übergabe des Zimmers klären.",
      empfaenger: ["einrichtungsleitung"],
      faelligTage: 14,
    },
  },
  {
    schluessel: "auszug-dauerauftraege",
    name: "Auszug: Daueraufträge stoppen",
    kurz: "1 Monat vor dem geplanten Auszug, gemeinsam für Bezugsbetreuung und Einrichtungsleitung.",
    eingabe: {
      ...VORLAGE_GRUND,
      name: "Auszug: Daueraufträge stoppen",
      ausloeser: "auszug_geplant",
      abstandWert: 1,
      abstandEinheit: "monate",
      titel: "Daueraufträge stoppen: {klient}",
      beschreibung: "{klient} zieht am {datum} aus ({einrichtung}). Bitte alle Daueraufträge rechtzeitig stoppen, damit nach dem Auszug nichts mehr abgebucht wird.",
      prioritaet: "hoch",
      schritte: ["Dauerauftrag Miete gekündigt", "Dauerauftrag Stromgeld gestoppt", "HZL-Überweisung endet mit dem Auszug"],
      empfaenger: ["bezugsbetreuung", "einrichtungsleitung"],
      faelligBezug: "stichtag",
      faelligTage: 14,
      nachfassenTage: 3,
      nachfassenAn: "bereichsleitung",
    },
  },
  {
    schluessel: "einzug",
    name: "Einzug",
    kurz: "Am Tag des Einzugs an die Bezugsbetreuung, mit Schritten.",
    eingabe: {
      ...VORLAGE_GRUND,
      name: "Einzug",
      ausloeser: "einzug",
      richtung: "nach",
      titel: "Einzug von {klient} begleiten",
      beschreibung: "{klient} ist am {datum} eingezogen ({einrichtung}).",
      schritte: ["Hausordnung besprochen", "Schlüssel übergeben", "Notfallkontakte erfasst", "Auszahlungsregel angelegt"],
      faelligTage: 7,
    },
  },
  {
    schluessel: "kostenuebernahme",
    name: "Kostenübernahme verlängern",
    kurz: "8 Wochen vor dem Ende der Kostenübernahme an die Bezugsbetreuung.",
    eingabe: {
      ...VORLAGE_GRUND,
      name: "Kostenübernahme verlängern",
      ausloeser: "kostenuebernahme_ende",
      abstandWert: 8,
      abstandEinheit: "wochen",
      titel: "Folgeantrag Kostenübernahme: {klient}",
      beschreibung: "Die Kostenübernahme für {klient} endet am {datum}. Bitte den Folgeantrag stellen.",
      faelligBezug: "stichtag",
      faelligTage: 28,
    },
  },
  {
    schluessel: "hilfeplangespraech",
    name: "Hilfeplangespräch vorbereiten",
    kurz: "2 Wochen vor dem nächsten Hilfeplangespräch an die Bezugsbetreuung.",
    eingabe: {
      ...VORLAGE_GRUND,
      name: "Hilfeplangespräch vorbereiten",
      ausloeser: "hilfeplan_gespraech",
      abstandWert: 2,
      abstandEinheit: "wochen",
      titel: "Hilfeplangespräch von {klient} vorbereiten",
      beschreibung: "Das nächste Hilfeplangespräch ist am {datum}.",
      schritte: ["Entwicklungsbericht geschrieben", "Termin bestätigt"],
      faelligBezug: "stichtag",
      faelligTage: 3,
    },
  },
  // Keine Vorlage "Vereinbarung läuft aus" mehr: seit Migration 0098 hat
  // jeder Träger diese Erinnerung als eingeschaltete Regel; eine Vorlage
  // gleichen Namens daneben legte nur eine doppelte an.
  {
    schluessel: "kein-tagesbericht",
    name: "Kein Tagesbericht",
    kurz: "Wenn seit 3 Tagen kein Tagesbericht geschrieben wurde, an die Bezugsbetreuung. Erledigt sich mit dem nächsten Bericht.",
    eingabe: {
      ...VORLAGE_GRUND,
      name: "Kein Tagesbericht",
      ausloeser: "kein_tagesbericht",
      abstandWert: 3,
      richtung: "nach",
      titel: "Tagesbericht für {klient} schreiben",
      beschreibung: "Der letzte Tagesbericht ist vom {datum}.",
      faelligTage: 1,
      nachholen: false,
    },
  },
  {
    schluessel: "vorfallmeldung",
    name: "Formular abgeschlossen",
    kurz: "Sobald ein Formular (z. B. eine Vorfallmeldung) abgeschlossen ist, an die Einrichtungsleitung zum Nachsehen.",
    eingabe: {
      ...VORLAGE_GRUND,
      name: "Formular abgeschlossen: nachsehen",
      ausloeser: "formular_abgeschlossen",
      richtung: "nach",
      titel: "Formular zu {klient} nachsehen",
      beschreibung: "{person} hat am {datum} ein Formular abgeschlossen ({einrichtung}). Bitte nachsehen und besprechen.",
      prioritaet: "hoch",
      empfaenger: ["einrichtungsleitung"],
      faelligTage: 2,
      nachholen: false,
    },
  },
  {
    schluessel: "einarbeitung",
    name: "Einarbeitung",
    kurz: "Sobald ein neues Konto angelegt ist, gemeinsam für die neue Person und die Einrichtungsleitung, mit Schritten.",
    eingabe: {
      ...VORLAGE_GRUND,
      name: "Einarbeitung",
      ausloeser: "konto_neu",
      richtung: "nach",
      titel: "Einarbeitung von {person}",
      beschreibung: "{person} ist seit dem {datum} dabei.",
      schritte: ["Schlüssel übergeben", "Datenschutz-Unterweisung", "Notfallplan gezeigt", "Erstes Gespräch nach zwei Wochen"],
      empfaenger: ["beteiligt", "einrichtungsleitung"],
      faelligTage: 14,
      nachholen: false,
    },
  },
  {
    schluessel: "beleg-fehlt",
    name: "Beleg fehlt",
    kurz: "Fehlt an einer Buchung seit 3 Tagen der Beleg, an die Person, die gebucht hat. Erledigt sich, sobald der Beleg hochgeladen ist.",
    eingabe: {
      ...VORLAGE_GRUND,
      name: "Beleg fehlt",
      ausloeser: "beleg_fehlt",
      abstandWert: 3,
      richtung: "nach",
      titel: "Beleg nachreichen ({einrichtung})",
      beschreibung: "Zur Buchung vom {datum} fehlt der Beleg. Bitte im Kassenbuch hochladen.",
      empfaenger: ["beteiligt"],
      faelligTage: 3,
      nachholen: false,
      nachfassenTage: 7,
      nachfassenAn: "einrichtungsleitung",
    },
  },
  {
    schluessel: "rauchmelder",
    name: "Rauchmelder prüfen",
    kurz: "Jeden Monat je Einrichtung eine Aufgabe für das Team.",
    eingabe: {
      ...VORLAGE_GRUND,
      name: "Rauchmelder prüfen",
      ausloeser: "zeitplan",
      abstandWert: 1,
      abstandEinheit: "monate",
      richtung: "nach",
      titel: "{einrichtung}: Rauchmelder prüfen",
      beschreibung: null,
      schritte: ["Alle Rauchmelder ausgelöst", "Batterien geprüft"],
      empfaenger: ["team"],
      faelligTage: 7,
      nachholen: false,
      zeitplanAb: "2027-01-01",
      nachfassenTage: 7,
      nachfassenAn: "einrichtungsleitung",
    },
  },
];

/**
 * Kachel "Aufgaben im Haus" (Konzept): je Einrichtung offene und überfällige
 * Aufgaben mit Bezug, nach Person und "ohne Zuweisung". Persönliche Aufgaben
 * zählen nicht, die bleiben privat.
 */
export interface AufgabenImHausDto {
  standorte: {
    standortId: string;
    standortName: string;
    offen: number;
    ueberfaellig: number;
    personen: { benutzerId: string | null; name: string; offen: number; ueberfaellig: number }[];
  }[];
}

/** Zahl am Menuepunkt "Aufgaben": offene eigene Aufgaben plus Freigaben. */
export interface AufgabenZaehlerDto {
  aufgaben: number;
  ueberfaellig: number;
  heute: number;
  dieseWoche: number;
  freigaben: number;
  /** Offen im Topf; zählt bewusst NICHT in die Zahl am Menüpunkt (Konzept Topf, Frage 4). */
  topf: number;
  /** Recht „Aufgaben koordinieren“: dann gibt es den Reiter „Im Team“ mit den Aufgaben der anderen. */
  koordinieren: boolean;
}

/**
 * Anwärter: eine abgespeckte Vorstufe des Klienten für Anfragen, bevor ein
 * Aktenzeichen existiert (siehe migrations/0039_anwaerter.sql). "Angenommen"
 * legt einen echten Klienten an (klientId zeigt darauf), "abgelehnt"
 * braucht einen Grund und bleibt zur Nachvollziehbarkeit erhalten.
 */
export type AnwaerterStatus = "offen" | "angenommen" | "abgelehnt";

export const ANWAERTER_STATUS_LABEL: Record<AnwaerterStatus, string> = {
  offen: "Offen",
  angenommen: "Angenommen",
  abgelehnt: "Abgelehnt",
};

export interface AnwaerterDto {
  id: string;
  vorname: string;
  nachname: string;
  geburtsdatum: string | null;
  telefon: string | null;
  email: string | null;
  anfragendeStelle: string | null;
  notiz: string | null;
  status: AnwaerterStatus;
  ablehnungGrund: string | null;
  klientId: string | null;
  erstelltAm: string;
  erstelltVonName: string | null;
  entschiedenAm: string | null;
  entschiedenVonName: string | null;
}

/**
 * Organigramm-Modul (migrations/0040-0042): Organisationseinheiten,
 * Positionen und Account-Typen als einzige Quelle fuer Rechte. Gespiegelt
 * aus organigramm.service.ts -- siehe dort fuer die Herleitung jedes
 * Felds (z. B. "ebene" bewusst nicht gespeichert, siehe OrgUnitDto.typ).
 */
export type OrgUnitTyp = "traeger" | "einrichtung" | "bereich" | "team";
export type PositionTyp = "linie" | "stabsstelle";
export type AccountTypKategorie = "intern" | "extern";

export const ORG_UNIT_TYP_LABEL: Record<OrgUnitTyp, string> = {
  traeger: "Träger",
  einrichtung: "Einrichtung",
  bereich: "Bereich",
  team: "Team",
};

export const POSITION_TYP_LABEL: Record<PositionTyp, string> = {
  linie: "Linie",
  stabsstelle: "Stabsstelle",
};

export interface OrgUnitDto {
  id: string;
  parentId: string | null;
  typ: OrgUnitTyp;
  standortId: string | null;
  name: string;
  aktiv: boolean;
}

/**
 * Je Position eine Zeile pro aktuell aktiver Besetzung (Mehrfachbesetzung
 * moeglich, siehe org_position_besetzung). Ohne das Recht
 * "organigramm.personendaten-sehen" liefert der Server hier statt des
 * Namens ueberall null -- die Zeilenanzahl (also "besetzt mit wie vielen
 * Personen") bleibt sichtbar, nur die Identitaet nicht.
 */
export interface BesetzungDto {
  besetzungId: string;
  benutzerId: string | null;
  benutzerName: string | null;
  gueltigAb: string;
  /**
   * Standorte dieser einen Besetzung (Migration 0066). Leer = die Person
   * arbeitet an der Einheit der Position selbst. Keine Personendaten.
   */
  orgUnitIds: string[];
}

export interface PositionDto {
  id: string;
  orgUnitId: string;
  /** Zusätzliche Organisationseinheiten einer Linienposition (z.B. eine Einrichtungsleitung mit zwei Einrichtungen). */
  weitereOrgUnitIds: string[];
  parentPositionId: string | null;
  titel: string;
  typ: PositionTyp;
  accountTypId: string;
  istGeplant: boolean;
  aktiv: boolean;
  /** null = keine feste Sollzahl (Sammelrang, Migration 0067). */
  sollBesetzung: number | null;
  gueltigAb: string;
  gueltigBis: string | null;
  besetztMit: BesetzungDto[];
}

/**
 * Was eine Kachel im Organigramm zeigt (Migration 0115, Wunsch Dennis
 * 19.12.2026: "die Informationen auswählen, die mir je Kachel angezeigt
 * werden"). Der Titel der Position steht immer da -- ohne ihn wäre eine
 * Kachel nicht mehr zuzuordnen. Die Auswahl gilt je Person, nicht je
 * Träger: wer Telefonlisten pflegt, will andere Angaben sehen als die
 * Geschäftsführung. Reihenfolge hier = Reihenfolge auf der Kachel.
 */
export type OrganigrammKachelFeld = "accountTyp" | "status" | "bild" | "name" | "einheit" | "seit" | "email";

export const ORGANIGRAMM_KACHEL_FELDER: { feld: OrganigrammKachelFeld; label: string; hinweis: string }[] = [
  { feld: "accountTyp", label: "Account-Typ", hinweis: "Welcher Account-Typ zur Position gehört." },
  { feld: "status", label: "Besetzung", hinweis: "Besetzt, vakant oder geplant." },
  { feld: "bild", label: "Profilbild", hinweis: "Foto oder Initialen der Person." },
  { feld: "name", label: "Name", hinweis: "Wer die Position besetzt." },
  { feld: "einheit", label: "Einheit", hinweis: "Träger, Einrichtung, Bereich oder Team der Kachel." },
  { feld: "seit", label: "Besetzt seit", hinweis: "Seit wann die Person die Position hat." },
  { feld: "email", label: "E-Mail", hinweis: "E-Mail-Adresse der Person." },
];

/** So sahen die Kacheln bis zur Auswahl aus -- gilt, solange jemand nichts gewählt hat. */
export const ORGANIGRAMM_STANDARD_FELDER: OrganigrammKachelFeld[] = ["accountTyp", "status", "name"];

/**
 * Freie Anordnung im Raster (Migration 0115): Spalte in halben Kachelbreiten
 * (so liegt eine Leitung mittig über zwei Kacheln), Zeile als Ebene. Je
 * Träger EINE Anordnung -- das Organigramm ist ein gemeinsames Dokument.
 * Schlüssel wie im Baum (`p:<id>`, `p:<id>:weiter:<einheit>`,
 * `p:<id>:besetzung:<einheit>`).
 */
export interface OrganigrammPlatz {
  spalte: number;
  zeile: number;
}

export type OrganigrammAnordnung = Record<string, OrganigrammPlatz>;

export interface OrganigrammAnsichtDto {
  felder: OrganigrammKachelFeld[];
  /** null = automatisch angeordnet (keine gespeicherte Anordnung). */
  anordnung: OrganigrammAnordnung | null;
  /** organigramm.bearbeiten: Anordnen und "Position darunter" anbieten. */
  darfBearbeiten: boolean;
}

export interface AccountTypRechtDto {
  modul: string;
  aktion: string;
  scope: string;
  erlaubt: boolean;
}

/**
 * istVollzugriff=true heisst Wildcard (Geschaeftsfuehrung) -- rechte ist
 * dann immer leer, die Matrix zeigt dafuer "alles erlaubt, nicht
 * reduzierbar" als reinen Anzeigezustand (siehe Organigramm-Plan).
 */
export interface AccountTypDto {
  id: string;
  name: string;
  kategorie: AccountTypKategorie;
  istSystem: boolean;
  istVollzugriff: boolean;
  /** Migration 0113: was die Person sieht. Extern immer "eigene". */
  reichweite: AccountTypReichweite;
  rechte: AccountTypRechtDto[];
}

/**
 * "standort": die Standort-Sicht (feste Sicht oder aus dem Rang).
 * "eigene": nur Klient:innen, deren Bezugsbetreuung die Person hat.
 */
export type AccountTypReichweite = "standort" | "eigene";

export const REICHWEITE_LABEL: Record<AccountTypReichweite, string> = {
  // Kurz, damit beide Knoepfe auch auf dem Handy in eine Zeile passen; die
  // Erklaerung daneben sagt den Rest.
  standort: "Standort-Sicht",
  eigene: "Nur eigene",
};

export const REICHWEITE_ERKLAERUNG: Record<AccountTypReichweite, string> = {
  standort: "Sieht die Klient:innen, Zimmer und Häuser der Einrichtungen, an denen die Person arbeitet (oder die unter Mitarbeitende fest eingestellt sind).",
  eigene: "Sieht nur Klient:innen, für die die Person als Bezugsbetreuung eingetragen ist. Keine Zimmer- oder Hauslisten. Für externe Account-Typen immer so.",
};

/**
 * Gespiegelt aus apps/api/src/rechte/registry.ts (GET /rechte/registry) --
 * die Modul×Aktion-Registry ist Code, nicht die Datenbank. Grundlage fuer
 * die Rechte-Matrix in der Account-Typ-Verwaltung: eine Zeile ohne
 * zugehoerige account_typ_recht-Zeile ist einfach ein impliziter Deny.
 */
export interface RechtRegistryEintragDto {
  modul: string;
  aktion: string;
  sensibel?: boolean;
  nieDelegierbar?: boolean;
}

/**
 * Herkunft einer simulierten Rechte-Zelle ("Anzeigen als…", Organigramm-Plan
 * Schritt 7/UI, fünfter Teilschritt) -- erklärt, WOHER ein erlaubt/nicht
 * erlaubt kommt, nicht nur DASS es so ist: "vollzugriff" (Wildcard-
 * Kurzschluss), "account-typ-default" (aus account_typ_recht),
 * "override" (org_position_recht_override ersetzt den Default),
 * "delegation" (kommt ausschließlich über eine aktive Vertretung herein,
 * nie aus einer eigenen Position) und "kein-eintrag" (impliziter Deny,
 * weder Default noch Override vorhanden).
 */
export type RechtHerkunft = "vollzugriff" | "account-typ-default" | "override" | "delegation" | "kein-eintrag";

export const RECHT_HERKUNFT_LABEL: Record<RechtHerkunft, string> = {
  vollzugriff: "Vollzugriff",
  "account-typ-default": "Account-Typ",
  override: "Override",
  delegation: "Vertretung",
  "kein-eintrag": "Kein Zugriff",
};

export interface SimulationZelleDto {
  modul: string;
  aktion: string;
  erlaubt: boolean;
  herkunft: RechtHerkunft;
  scope?: string;
}

/** Antwort von GET /rechte/simulation -- genau eines von benutzerId/positionId war die Anfrage. */
export interface SimulationDto {
  ziel: { typ: "benutzer" | "position"; id: string };
  zellen: SimulationZelleDto[];
}

/**
 * Vertretung (migrations/0043-0046, delegation.service.ts). status speichert
 * nur beantragt/genehmigt/widerrufen -- effektiverStatus rechnet
 * aktiv/abgelaufen serverseitig aus status + von/bis vs. heute dazu
 * (CLAUDE.md Regel 4: Zustaende werden abgeleitet, nicht gespeichert). Das UI
 * zeigt deshalb ausschliesslich effektiverStatus, nie status direkt.
 */
export type DelegationStatus = "beantragt" | "genehmigt" | "widerrufen";
export type DelegationEffektiverStatus = "beantragt" | "genehmigt" | "aktiv" | "abgelaufen" | "widerrufen";

export const DELEGATION_EFFEKTIVER_STATUS_LABEL: Record<DelegationEffektiverStatus, string> = {
  beantragt: "Beantragt",
  genehmigt: "Genehmigt (wartet auf Beginn)",
  aktiv: "Aktiv",
  abgelaufen: "Abgelaufen",
  widerrufen: "Widerrufen",
};

/**
 * Gespiegelt aus DelegationDto in delegation.service.ts. vertretenerBenutzerId
 * ist immer die Person, deren Rechte verliehen werden (= wer den Antrag
 * gestellt hat, siehe anlegen() dort) -- vertreterBenutzerId ist, wer die
 * Rechte zeitweise ausueben darf.
 */
export interface DelegationDto {
  id: string;
  vertretenerBenutzerId: string;
  vertretenerName: string;
  vertreterBenutzerId: string;
  vertreterName: string;
  von: string;
  bis: string;
  umfang: "alle" | "auswahl";
  sensibleRechteEingeschlossen: boolean;
  status: DelegationStatus;
  effektiverStatus: DelegationEffektiverStatus;
  /** Standorte, die die Vertretung zusaetzlich sichtbar macht (Migration 0084). */
  standorte: { id: string; name: string }[];
}

/**
 * Kalender (migrations/0053, kalender.service.ts). Termine gehoeren ihren
 * Beteiligten, nicht dem Mandanten. Abgesagt ist, wer abgesagtAm hat -- es
 * gibt keinen Status und kein Loeschen.
 */
export type TerminAntwort = "offen" | "zugesagt" | "abgelehnt";

export const TERMIN_ANTWORT_LABEL: Record<TerminAntwort, string> = {
  offen: "Offen",
  zugesagt: "Zugesagt",
  abgelehnt: "Abgelehnt",
};

/**
 * Termintypen (migrations/0085): je Traeger frei anlegbar, ersetzen die feste
 * Terminart aus 0074. Die Farbe ist ein Schluessel aus einer festen Liste;
 * Farbton/Buntheit stehen in tokens.css (--zv-typ-<farbe>-h/-c), die
 * Helligkeit im CSS -- so bleibt der Kontrast garantiert (CLAUDE.md Regel 7).
 * Rot, Gelb, Hellblau und Lila fehlen absichtlich: sie gehoeren den
 * Abwesenheiten.
 */
export type TerminTypFarbe = "grau" | "gruen" | "petrol" | "blau" | "oliv" | "orange" | "rose" | "sand";

export const TERMIN_TYP_FARBEN: readonly TerminTypFarbe[] = ["grau", "gruen", "petrol", "blau", "oliv", "orange", "rose", "sand"];

export const TERMIN_TYP_FARBE_LABEL: Record<TerminTypFarbe, string> = {
  grau: "Grau",
  gruen: "Grün",
  petrol: "Petrol",
  blau: "Blau",
  oliv: "Oliv",
  orange: "Orange",
  rose: "Rosé",
  sand: "Sand",
};

/**
 * Nur die VORBELEGUNG des Hakens "Als Betreuungszeit erfassen" im
 * Termin-Dialog. Gebucht wird weiter nur mit eigenem Haken.
 */
export type TerminTypBetreuungszeit = "vorbelegen" | "voreinstellung" | "nicht_vorbelegen";

export const TERMIN_TYP_BETREUUNGSZEITEN: readonly TerminTypBetreuungszeit[] = ["vorbelegen", "voreinstellung", "nicht_vorbelegen"];

export const TERMIN_TYP_BETREUUNGSZEIT_LABEL: Record<TerminTypBetreuungszeit, string> = {
  vorbelegen: "Haken vorbelegen",
  voreinstellung: "Wie persönliche Voreinstellung",
  nicht_vorbelegen: "Haken nicht vorbelegen",
};

/** Was ein Termin von seinem Typ mitbringt (Liste, Detail, Chat). */
export interface TerminTypKurzDto {
  id: string;
  bezeichnung: string;
  farbe: TerminTypFarbe;
  istStandard: boolean;
}

export interface TerminTypDto extends TerminTypKurzDto {
  betreuungszeit: TerminTypBetreuungszeit;
  /** Wird beim Anlegen eines Termins als dessen Leistungsart uebernommen; null = automatisch. */
  leistungsart: Leistungsart | null;
  reihenfolge: number;
  aktiv: boolean;
}

export interface TerminTypEingabe {
  bezeichnung: string;
  farbe: TerminTypFarbe;
  betreuungszeit: TerminTypBetreuungszeit;
  leistungsart: Leistungsart | null;
}

export interface TerminTypAendernEingabe extends Partial<TerminTypEingabe> {
  /** false = ausblenden: nicht mehr waehlbar, bestehende Termine behalten den Typ. */
  aktiv?: boolean;
}

export interface TerminPersonDto {
  art: "benutzer" | "klient";
  id: string;
  /** Klient:innen: Mitarbeitende je nach Sichtbarkeit voll oder als Initialen, andere Klient:innen nur Vorname. */
  name: string;
}

export interface TerminTeilnehmerDto extends TerminPersonDto {
  antwort: TerminAntwort;
  geantwortetAm: string | null;
}

/**
 * ganztaegig=true: beginn/ende sind reine Datumsangaben "YYYY-MM-DD", ende ist
 * der letzte Tag (inklusive). Sonst ISO-8601-Zeitpunkte (UTC, "...Z").
 */
export interface TerminDto {
  id: string;
  titel: string;
  beschreibung: string | null;
  ort: string | null;
  beginn: string;
  ende: string;
  ganztaegig: boolean;
  typ: TerminTypKurzDto;
  erstelltVon: TerminPersonDto;
  erstelltAm: string;
  abgesagtAm: string | null;
  binErsteller: boolean;
  /** null = ich bin nicht eingetragen (z. B. nur ueber einen Chat sichtbar) -- dann hilft "uebernehmen". */
  meineAntwort: TerminAntwort | null;
  teilnehmer: TerminTeilnehmerDto[];
  /** Leistungsart fuer Kalenderbuchungen; null = automatisch (siehe terminStundenLeistungsart). */
  stundenLeistungsart: Leistungsart | null;
  /** Nur fuer die eigene Teilnahme als Mitarbeiter:in; null fuer Klient:innen und Nicht-Eingetragene. */
  stunden: TerminStundenDto | null;
}

/** Stunden aus dem Kalender (migrations/0080), aus Sicht der angemeldeten Person. */
export interface TerminStundenDto {
  /** Eigener Haken "Als Betreuungszeit erfassen". */
  vorgemerkt: boolean;
  /** Warum der Termin so nicht buchbar ist (ganztaegig, keine Klient:in, ...); null = buchbar. */
  hindernis: string | null;
  /** Dauer, die gebucht wird bzw. wurde. */
  minuten: number | null;
  /** Eigene Buchungen aus diesem Termin, auch stornierte (neueste zuerst). */
  buchungen: TerminStundenBuchungDto[];
}

export interface TerminStundenBuchungDto {
  id: string;
  klientName: string;
  datum: string;
  minuten: number;
  leistungsart: Leistungsart;
  erstelltAm: string;
  storniert: boolean;
  stornoGrund: string | null;
  stornoAutomatisch: boolean;
}

export type TerminTeilnehmerEingabe = { benutzerId: string } | { klientId: string };

export interface TerminAnlegenEingabe {
  titel: string;
  beschreibung?: string | null;
  ort?: string | null;
  beginn: string;
  ende: string;
  ganztaegig?: boolean;
  /** Fehlt = Standardtyp des Traegers. */
  typId?: string;
  teilnehmer?: TerminTeilnehmerEingabe[];
  /** Eigene Vormerkung "Als Betreuungszeit erfassen" (migrations/0080). */
  stundenErfassen?: boolean;
  stundenLeistungsart?: Leistungsart | null;
}

/**
 * Abwesenheiten (migrations/0074): alle Mitarbeitenden sehen, DASS und WANN
 * jemand fehlt; den Grund nur die Person selbst und wer
 * abwesenheiten.art-sehen hat. Fuer alle anderen ist art = null ("abwesend").
 */
export type AbwesenheitArt = string;

/**
 * Abwesenheitsgruende je Traeger (migrations/0092). art an einer Abwesenheit
 * ist der Schluessel eines Grundes; die Bezeichnung steht nur in der Liste.
 * Gesperrt (nicht umbenenn-, ausblend- oder loeschbar) sind urlaub, krank
 * und frei -- an ihnen haengt Logik (Arbeitszeitkonto, Rangfolge).
 */
export type AbwesenheitGrundFarbe = "rot" | "gelb" | "hellblau" | "lila";

export const ABWESENHEIT_GRUND_FARBEN: readonly AbwesenheitGrundFarbe[] = ["rot", "gelb", "hellblau", "lila"];

export const ABWESENHEIT_GRUND_FARBE_LABEL: Record<AbwesenheitGrundFarbe, string> = {
  rot: "Rot",
  gelb: "Gelb",
  hellblau: "Hellblau",
  lila: "Lila",
};

export interface AbwesenheitGrundDto {
  id: string;
  schluessel: AbwesenheitArt;
  bezeichnung: string;
  farbe: AbwesenheitGrundFarbe;
  /** Bekommt ein Werktag mit diesem Grund das Soll im Arbeitszeitkonto gutgeschrieben? */
  gutschrift: boolean;
  gesperrt: boolean;
  aktiv: boolean;
  reihenfolge: number;
  /** Schon (nicht storniert) eingetragen? Dann bleibt die Gutschrift (das Konto wird live gerechnet). */
  benutzt: boolean;
}

export interface AbwesenheitGrundEingabe {
  bezeichnung: string;
  farbe: AbwesenheitGrundFarbe;
  gutschrift: boolean;
}

export interface AbwesenheitGrundAendernEingabe extends Partial<AbwesenheitGrundEingabe> {
  aktiv?: boolean;
}

export interface AbwesenheitDto {
  id: string;
  benutzer: { id: string; name: string };
  /** null = Grund fuer die anfragende Person nicht sichtbar. */
  art: AbwesenheitArt | null;
  /** Erster und letzter Tag, beide inklusive ("YYYY-MM-DD"). */
  von: string;
  bis: string;
  notiz: string | null;
  stornierbar: boolean;
}

export interface AbwesenheitAnlegenEingabe {
  /** Fehlt = fuer mich selbst. */
  benutzerId?: string;
  art: AbwesenheitArt;
  von: string;
  bis: string;
  notiz?: string | null;
}

export interface AbwesenheitRechteDto {
  /** Grund fremder Abwesenheiten sehen. */
  artSehen: boolean;
  /** Fuer andere eintragen und fremde stornieren. */
  verwalten: boolean;
}

// --- Klient-Zugang: E-Mail aendern (Chat-Plan 1b) ---

export interface KlientZugangDto {
  status: "keiner" | "eingeladen" | "aktiv" | "deaktiviert";
  email: string | null;
  einladungLaeuftAbAm: string | null;
  einladungAbgelaufen: boolean;
  /** Ablauf eines offenen Links zum Aendern der E-Mail, sonst null. */
  emailAenderungOffenBis: string | null;
}

export interface KlientEmailAenderungLinkDto {
  link: string;
  laeuftAbAm: string;
}

export interface KlientEmailAendernPruefungDto {
  emailMaskiert: string;
}

// --- Chat (migrations/0055, apps/api/src/chat) ---

export type ChatArt = "direkt" | "gruppe";
export type ChatNachrichtArt = "text" | "bild" | "termin" | "standort" | "system";

export interface ChatPersonDto {
  art: "benutzer" | "klient";
  id: string;
  /** Klient:innen: Mitarbeitende je nach Sichtbarkeit voll oder als Initialen, andere Klient:innen nur Vorname. */
  name: string;
}

export interface ChatTeilnehmerDto extends ChatPersonDto {
  /** ID der Teilnahme (fuer DELETE /chat/:id/teilnehmer/:teilnehmerId), nicht der Person. */
  teilnehmerId: string;
  istAdmin: boolean;
  beigetretenAm: string;
}

export interface ChatVorschauDto {
  nachrichtId: string;
  art: ChatNachrichtArt;
  /** Kurztext; bei Bild/Standort/Termin ein Platzhalter, bei geloeschten Nachrichten "Nachricht gelöscht". */
  vorschau: string;
  absender: ChatPersonDto | null;
  eigene: boolean;
  geloescht: boolean;
  erstelltAm: string;
}

export interface ChatDto {
  id: string;
  art: ChatArt;
  /** Gruppenname; null bei Direktchats. */
  name: string | null;
  /** Direktchat: Name des Gegenuebers; Gruppe: name. */
  anzeigename: string;
  erstelltAm: string;
  binAdmin: boolean;
  /** Nachrichten anderer nach dem eigenen Lesestand (ohne geloeschte). */
  ungelesen: number;
  /** Aktive Teilnehmende inkl. der eigenen Person. */
  teilnehmer: ChatTeilnehmerDto[];
  letzteNachricht: ChatVorschauDto | null;
  letzteAktivitaetAm: string;
}

export interface ChatKontaktDto extends ChatPersonDto {
  /** Bestehender Direktchat mit dieser Person, falls vorhanden. */
  direktChatId: string | null;
}

/**
 * Waehlbare Teilnehmende im Termin-Dialog der Mitarbeitenden. Klient:innen
 * stehen hier auch OHNE Zugang (anders als bei den Chat-Kontakten): Sie sehen
 * die Einladung dann nicht selbst, der Termin zaehlt aber als Termin mit ihnen.
 */
export interface TerminKontaktDto extends ChatKontaktDto {
  /** Mitarbeitende immer true; Klient:innen nur mit aktivem Zugang. */
  hatZugang: boolean;
}

export interface ChatTerminKurzDto {
  id: string;
  titel: string;
  ort: string | null;
  /** Format wie TerminDto: bei ganztaegig reine Datumsangaben, sonst ISO-Zeitpunkte. */
  beginn: string;
  ende: string;
  ganztaegig: boolean;
  abgesagtAm: string | null;
  meineAntwort: TerminAntwort | null;
  /** true = ich bin eingetragen und habe zugesagt; false = Button "In meinen Kalender uebernehmen" anbieten. */
  uebernommen: boolean;
}

export interface ChatStandortDto {
  lat: number;
  lng: number;
  genauigkeitM: number | null;
  bezeichnung: string | null;
}

export interface ChatAnhangDto {
  id: string;
  dateiname: string;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  groesse: number;
}

export interface ChatNachrichtDto {
  id: string;
  chatId: string;
  art: ChatNachrichtArt;
  erstelltAm: string;
  absender: ChatPersonDto | null;
  eigene: boolean;
  geloescht: boolean;
  /** Text bzw. Bildunterschrift; null bei geloeschten Nachrichten. */
  text: string | null;
  standort: ChatStandortDto | null;
  termin: ChatTerminKurzDto | null;
  anhaenge: ChatAnhangDto[];
  /** Je Zeichen eine Gruppe, haeufigste zuerst (migrations/0086). Leer bei geloeschten Nachrichten. */
  reaktionen: ChatReaktionDto[];
}

/** Reaktionen auf eine Nachricht, zusammengefasst nach Zeichen. */
export interface ChatReaktionDto {
  zeichen: string;
  anzahl: number;
  /** Ich habe mit genau diesem Zeichen reagiert. */
  meine: boolean;
  /** Wer so reagiert hat, Namen wie beim Absender (Klient:innen ggf. anonymisiert); die eigene Person zuerst. */
  personen: ChatPersonDto[];
}

/**
 * Die sechs Schnellreaktionen (Konzept Frage 3, freigegeben 22.11.2026):
 * arbeitsnah, bewusst ohne Lachen und Weinen -- auf eine Nachricht von oder
 * ueber Klient:innen kann beides leicht falsch ankommen. Ueber "+" bleibt
 * jedes andere Emoji moeglich; die Liste ist Oberflaeche, keine Grenze.
 */
export const CHAT_SCHNELLREAKTIONEN = ["👍", "❤️", "✅", "👀", "😊", "🙏"] as const;

export interface ChatNachrichtenSeiteDto {
  /** Neueste zuerst. Naechste Seite: GET ...?vor=<id der letzten Nachricht dieser Seite>. */
  nachrichten: ChatNachrichtDto[];
  weitere: boolean;
  /** Nach so vielen Tagen werden Nachrichten endgültig gelöscht (migrations/0061). */
  loeschfristTage: number | null;
}

export type ChatKontaktEingabe = { benutzerId: string } | { klientId: string };

export interface ChatGruppeAnlegenEingabe {
  name: string;
  teilnehmer: ChatKontaktEingabe[];
}

export type ChatNachrichtEingabe =
  | { art: "text"; text: string }
  | { art: "standort"; lat: number; lng: number; genauigkeitM?: number; bezeichnung?: string | null }
  | { art: "termin"; terminId: string }
  | { art: "termin"; termin: TerminAnlegenEingabe };

/** Server-Sent-Event "chat" von GET /chat/ereignisse (Daten: JSON). */
export interface ChatEreignisDto {
  /** null bei art "resync". */
  chatId: string | null;
  /**
   * nachricht: neue/geloeschte Nachricht; teilnehmer: Mitgliedschaft oder Adminrechte geaendert
   * (auch fuer gerade Entfernte); chat: Gruppe umbenannt; reaktion: Reaktion gesetzt oder entfernt
   * (zaehlt nicht als ungelesen); resync: Verbindung zur Datenbank
   * war unterbrochen -- alles neu laden.
   */
  art: "nachricht" | "teilnehmer" | "chat" | "anfrage" | "reaktion" | "resync";
  /** Nur bei art "reaktion": an welcher Nachricht sich Reaktionen geaendert haben -- der Client laedt genau diese neu. */
  nachrichtId?: string;
  /**
   * Nur bei art "anfrage": welche Chat-Anfrage sich geaendert hat (neu, beantwortet, zurueckgezogen).
   * Ohne Inhalt -- die Anfragen laedt der Client per GET /chat/anfragen.
   */
  anfrageId?: string;
}

// --- Chat-Anfragen durch Klient:innen (migrations/0056) ---

/** Abgeleitet (offen = unbeantwortet), nicht gespeichert. "zurueckgezogen": von der Klient:in selbst beendet. */
export type ChatAnfrageZustand = "offen" | "angenommen" | "abgelehnt" | "zurueckgezogen";

/** GET /chat/anfragen/ziele (nur Klient:innen): wen man anfragen darf. */
export type ChatAnfrageZielDto =
  | {
      art: "benutzer";
      benutzerId: string;
      name: string;
      istBezugsbetreuer: boolean;
      /** Schon bestehender Direktchat mit dieser Person -- dann braucht es keine Anfrage. */
      direktChatId: string | null;
    }
  | { art: "team"; standortId: string; /** "Team <Standortname>" */ name: string };

/** POST /chat/anfragen (nur Klient:innen). */
export type ChatAnfrageEingabe = ({ benutzerId: string } | { standortId: string }) & { nachricht?: string | null };

export interface ChatAnfrageDto {
  id: string;
  zustand: ChatAnfrageZustand;
  erstelltAm: string;
  /** Anfragende:r; fuer Mitarbeitende nach den Anonymisierungsregeln (volle Namen nur bei Sichtrecht), fuer die Klient:in selbst nur der Vorname. */
  klient: ChatPersonDto;
  ziel: { art: "benutzer"; id: string; name: string } | { art: "team"; id: string; name: string };
  nachricht: string | null;
  beantwortetAm: string | null;
  /** Wer angenommen/abgelehnt hat (nicht bei "offen" und "zurueckgezogen"). */
  beantwortetVon: { id: string; name: string } | null;
  ablehnungsgrund: string | null;
  /** Nur bei "angenommen": der Direktchat. */
  chatId: string | null;
}

/** GET /chat/ungelesen: Menue-Badge = ungelesen + offeneAnfragen. */
export interface ChatUngelesenDto {
  ungelesen: number;
  /** Mitarbeitende: offene Anfragen an mich oder mein Team (nur solche, deren Klient:in ich sehen darf). Klient:innen: immer 0. */
  offeneAnfragen: number;
}

export interface ChatAnfrageAnnahmeDto {
  chatId: string;
  anfrage: ChatAnfrageDto;
}

// ---------------------------------------------------------------------------
// Mitarbeiter-Profil (migrations/0058_mitarbeiter_profil.sql)
// ---------------------------------------------------------------------------

export type KontaktArt = "telefon" | "chat" | "email";

export const KONTAKTART_LABEL: Record<KontaktArt, string> = {
  telefon: "Anruf",
  chat: "Chat-Nachricht",
  email: "E-Mail",
};

/** Die Angaben selbst -- bei Klient:innen sind nicht freigegebene Felder null. */
export interface MitarbeiterProfilInhaltDto {
  telefon: string | null;
  bevorzugteKontaktart: KontaktArt | null;
  erreichbarkeit: string | null;
  emailDienstlich: string | null;
  ueberMich: string | null;
}

/** Wer ein Feld sehen darf: Klient:innen der Bezugsbetreuung ("zugeordnet") bzw. alle anderen, die die Person sehen koennen. */
export interface ProfilFreigabeDto {
  zugeordnet: boolean;
  andere: boolean;
}

/** Kontaktart und Erreichbarkeit gehoeren zusammen und teilen eine Freigabe ("kontakt"). */
export interface ProfilSichtbarkeitDto {
  telefon: ProfilFreigabeDto;
  kontakt: ProfilFreigabeDto;
  email: ProfilFreigabeDto;
  ueberMich: ProfilFreigabeDto;
}

/** Das eigene Profil inklusive der Freigaben -- nur die Person selbst bekommt diese Sicht. */
export interface MitarbeiterProfilEigenDto extends MitarbeiterProfilInhaltDto {
  sichtbarkeit: ProfilSichtbarkeitDto;
}

/** Kolleg:innen sehen untereinander alle Angaben (ohne die Freigabe-Einstellungen). */
export interface MitarbeiterProfilKollegeDto extends MitarbeiterProfilInhaltDto {
  benutzerId: string;
  name: string;
}

/** Was eine Klient-Sitzung sieht: nur freigegebene Felder, ausserdem ob es die eigene Bezugsbetreuung ist. */
export interface MitarbeiterProfilFuerKlientDto extends MitarbeiterProfilInhaltDto {
  benutzerId: string;
  name: string;
  zugeordnet: boolean;
}



/** Anzeige einer Belegnummer: KB-00042. */
export function formatBelegnummer(nummer: number): string {
  return `KB-${String(nummer).padStart(5, "0")}`;
}

export type SucheGruppe = "klienten" | "zimmer" | "mitarbeitende" | "belege";

export interface SucheTrefferDto {
  gruppe: SucheGruppe;
  id: string;
  titel: string;
  untertitel: string | null;
  /** Fuer Navigation: Standort des Zimmers bzw. der Buchung, falls bekannt. */
  standortId: string | null;
  /** Nur Belege: fuer die Anzeige in Mono. */
  betragCent: number | null;
}

export type SucheErgebnisDto = Record<SucheGruppe, SucheTrefferDto[]>;


export type Dienst = "frueh" | "spaet" | "nacht";

export const DIENST_LABEL: Record<Dienst, string> = {
  frueh: "Frühdienst",
  spaet: "Spätdienst",
  nacht: "Nachtdienst",
};

/**
 * Welcher Dienst gerade laeuft, aus der Uhrzeit abgeleitet (Fruehdienst
 * 05-13, Spaetdienst 13-21, sonst Nacht) -- fuer die Kontextzeile ueber den
 * Seitentiteln. Nur ein Vorschlag: der Dienstplan kennt die Wahrheit.
 */
export function dienstNachUhrzeit(uhr: Date = new Date()): Dienst {
  const h = uhr.getHours();
  if (h >= 5 && h < 13) return "frueh";
  if (h >= 13 && h < 21) return "spaet";
  return "nacht";
}

// --- Stundenbuchung (Migration 0072) ---

/**
 * Schluessel einer Leistungsart des Traegers (migrations/0092). Gesperrt
 * sind einzelbetreuung und gruppenangebot: auf sie zeigt die automatische
 * Leistungsart der Kalenderbuchungen (terminStundenLeistungsart).
 */
export type Leistungsart = string;

export interface LeistungsartDto {
  id: string;
  schluessel: Leistungsart;
  bezeichnung: string;
  gesperrt: boolean;
  aktiv: boolean;
  reihenfolge: number;
  /** Sind schon Stunden darauf gebucht? Dann bleibt die Bezeichnung (Leistungsnachweis). */
  benutzt: boolean;
}

export interface LeistungsartEingabe {
  bezeichnung: string;
}

export interface LeistungsartAendernEingabe extends Partial<LeistungsartEingabe> {
  aktiv?: boolean;
}

/** Grenzen der Spalte stundenbuchung.minuten (CHECK in Migration 0072). */
export const STUNDENBUCHUNG_MINUTEN_MAX = 1440;

export interface StundenbuchungDto {
  id: string;
  klientId: string;
  klientName: string;
  /** Wer die Leistung erbracht hat. */
  mitarbeiterId: string;
  mitarbeiterName: string | null;
  datum: string;
  minuten: number;
  leistungsart: Leistungsart;
  notiz: string | null;
  gebuchtVonName: string | null;
  erstelltAm: string;
  storniert: boolean;
  stornoGrund: string | null;
  stornoVonName: string | null;
  stornoAm: string | null;
  /** Darf die angemeldete Person diese Buchung stornieren? */
  stornierbar: boolean;
  /** Herkunft: Kalendertermin (migrations/0080); null = von Hand gebucht. */
  terminId: string | null;
  /** Titel des Termins -- nur, wenn die angemeldete Person den Termin sehen darf. */
  terminTitel: string | null;
  /** Von der Anwendung storniert, weil sich der Termin geaendert hat oder abgesagt wurde. */
  stornoAutomatisch: boolean;
  /** Ersetzt eine automatisch stornierte Buchung desselben Termins. */
  automatischNeuGebucht: boolean;
  /** Gleiche Person, Klient:in und Tag einmal aus dem Kalender und einmal von Hand. */
  moeglicherweiseDoppelt: boolean;
}

export type StundenHerkunft = "manuell" | "kalender";

export interface StundenSummeDto {
  klientId: string;
  klientName: string;
  /** "JJJJ-MM" */
  monat: string;
  minuten: number;
  /** davon aus Kalenderterminen */
  minutenKalender: number;
  anzahl: number;
}

/** Eigene Vormerkung, die (noch) nicht gebucht ist. */
export interface StundenVormerkungDto {
  terminId: string;
  titel: string;
  beginn: string;
  ende: string;
  minuten: number;
  klientNamen: string[];
  /** "geplant": Termin noch nicht vorbei. "nicht-gebucht": vorbei, aber aus einem Grund nicht buchbar. */
  status: "geplant" | "nicht-gebucht";
  grund: string | null;
}

export interface KalenderStundenEinstellungenDto {
  /** Traeger-Schalter */
  funktionAn: boolean;
  /** Recht stunden.buchen */
  darfBuchen: boolean;
  /** Recht stunden.einstellungen-verwalten */
  darfTraegerAendern: boolean;
  traegerVorauswahl: boolean;
  /** null = folgt dem Traeger */
  eigeneVorauswahl: boolean | null;
  eigeneVorauswahlZusage: boolean | null;
  /** Wirksam (eigene Wahl oder Traeger) */
  vorauswahl: boolean;
  vorauswahlZusage: boolean;
}

/** Tag in Europe/Berlin -- wie heuteBerlin() in der API. */
export function berlinTag(d: Date): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(d);
}

/**
 * Warum ein Termin nicht als Betreuungszeit gebucht werden kann; null = buchbar.
 * Gemeinsam fuer API (Pruefung, Buchung) und Oberflaeche (Kasten im Dialog),
 * damit beide dieselbe Regel kennen.
 */
export function terminStundenHindernis(t: { ganztaegig: boolean; beginn: string | Date; ende: string | Date; klientAnzahl: number }): string | null {
  if (t.klientAnzahl === 0) {
    return "Nur Termine mit einer Klient:in zählen als Betreuungszeit. Trage unter Teilnehmende eine Klient:in ein.";
  }
  if (t.ganztaegig) return "Ganztägige Termine haben keine Dauer. Stunden bitte unter „Stunden“ buchen.";
  const beginn = new Date(t.beginn);
  const ende = new Date(t.ende);
  const minuten = terminMinuten(beginn, ende);
  if (!(minuten >= 1)) return "Der Termin hat keine Dauer. Trage Von und Bis ein.";
  // Eine Buchung hat genau einen Tag (0072). Ende um 24:00 gehoert noch zum Tag.
  if (minuten > STUNDENBUCHUNG_MINUTEN_MAX || berlinTag(beginn) !== berlinTag(new Date(ende.getTime() - 1))) {
    return "Termine über Mitternacht lassen sich nicht als Betreuungszeit erfassen. Stunden bitte unter „Stunden“ buchen.";
  }
  return null;
}

/** Ganze Minuten, abgerundet -- Sekunden kommen aus dem Formular nie, aus der API vielleicht. */
export function terminMinuten(beginn: Date, ende: Date): number {
  return Math.floor((ende.getTime() - beginn.getTime()) / 60_000);
}

/** Gesetzte Leistungsart oder automatisch: eine Klient:in Einzelbetreuung, mehrere Gruppenangebot. */
export function terminStundenLeistungsart(gesetzt: Leistungsart | null | undefined, klientAnzahl: number): Leistungsart {
  return gesetzt ?? (klientAnzahl > 1 ? "gruppenangebot" : "einzelbetreuung");
}

/** 90 -> "1:30 h" -- Minuten als Stunden:Minuten, wie auf einem Leistungsnachweis. */
export function formatMinutenAlsStunden(minuten: number): string {
  const vorzeichen = minuten < 0 ? "-" : "";
  const m = Math.abs(minuten);
  return `${vorzeichen}${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")} h`;
}

// ====================================================================
// Formular-Baukasten (Protokolle, migrations/0075)
// ===========================================================================
//
// Bewusst in DIESER Datei statt in einer eigenen formular.ts: im Entwicklungs-
// betrieb laedt Node das Paket direkt als TypeScript (Typen werden nur
// entfernt), und ein relativer Import ohne Dateiendung ("./formular") ist dort
// nicht aufloesbar -- mit Endung (".ts") wiederum nicht im CommonJS-Build fuer
// den Container (Dockerfile). Ein Modul, eine Datei vermeidet beides.

/**
 * Formular-Baukasten: Aufbau einer Formulardefinition und der Auswerter fuer
 * ihre Logik (Sichtbarkeit, Pflicht, Pruefung, Berechnung).
 *
 * Warum hier in packages/shared und nicht je einmal in API und Web: dieselbe
 * Regel muss im Browser (sofortiges Ein-/Ausblenden) und auf dem Server
 * (Pruefung beim Abschliessen) GLEICH ausgewertet werden. Zwei Implementierungen
 * laufen irgendwann auseinander -- und dann akzeptiert der Server ein Feld, das
 * die Oberflaeche verborgen hat, oder umgekehrt. Siehe Konzept
 * /mnt/project-files/protokolle/konzept-protokolle.md, Abschnitt 5.1.
 *
 * Logik ist bewusst DEKLARATIV (JSON) und nie ausfuehrbarer Code: ein Traeger
 * baut seine Formulare selbst, und eine Formel darf im Browser anderer
 * Mitarbeitender nichts anderes tun koennen als rechnen.
 */

// ---------------------------------------------------------------------------
// Datenquellen fuer die Vorausfuellung
// ---------------------------------------------------------------------------

/**
 * Katalog der Datenquellen. Eine Code-Registry wie rechte/registry.ts: ein
 * Formular kann nur anzapfen, was hier steht -- keine beliebige Tabelle.
 * Sensible Stammdaten (Diagnosen, Medikamente, IBAN) stehen bewusst nicht drin.
 */
export const DATENQUELLEN = {
  "klient.name": { label: "Klient:in › Name", identitaet: true },
  "klient.vorname": { label: "Klient:in › Vorname", identitaet: true },
  "klient.nachname": { label: "Klient:in › Nachname", identitaet: true },
  "klient.initialen": { label: "Klient:in › Initialen", identitaet: true },
  "klient.geburtsdatum": { label: "Klient:in › Geburtsdatum", identitaet: true },
  "klient.alter": { label: "Klient:in › Alter", identitaet: true },
  "klient.aktenzeichen": { label: "Klient:in › Aktenzeichen", identitaet: true },
  "klient.amt": { label: "Klient:in › Amt", identitaet: false },
  "klient.bezugsbetreuung": { label: "Klient:in › Bezugsbetreuung", identitaet: false },
  "belegung.standort": { label: "Belegung › Standort", identitaet: false },
  "belegung.zimmer": { label: "Belegung › Zimmer", identitaet: false },
  "belegung.wohnung": { label: "Belegung › Standort und Zimmer", identitaet: false },
  "ausfuellende.name": { label: "Ausfüllende Person › Name", identitaet: false },
  "zeit.heute": { label: "Zeit › Heute", identitaet: false },
  "zeit.jetzt": { label: "Zeit › Jetzt (Uhrzeit)", identitaet: false },
} as const satisfies Record<string, { label: string; identitaet: boolean }>;

export type Datenquelle = keyof typeof DATENQUELLEN;

/** Quellen, die eine Klient:in voraussetzen (Klientendaten und ihre Belegung). */
export function quelleBrauchtKlient(q: string): boolean {
  return q.startsWith("klient.") || q.startsWith("belegung.");
}

/**
 * Wozu ein ausgefuelltes Formular gehoert (Rueckmeldung „Dokumentation“,
 * Konzept dokumentation-formulare, Bild 3A). Steht in der Definition und ist
 * damit Teil der Version: sie aendert, was beim Ausfuellen gefragt wird, und
 * ein bereits ausgefuelltes Dokument behaelt seine Zuordnung. Ohne Angabe
 * "klient" -- so verhalten sich alle Formulare von vor Migration 0083.
 */
export type FormularZuordnung = "klient" | "klient_wahlweise" | "standort" | "ohne";

export const ZUORDNUNG_LABEL: Record<FormularZuordnung, string> = {
  klient: "Zu einer Klient:in",
  klient_wahlweise: "Klient:in wahlweise",
  standort: "Zu einem Standort",
  ohne: "Ohne Zuordnung",
};

export const ZUORDNUNG_ERKLAERUNG: Record<FormularZuordnung, string> = {
  klient: "Pflicht. Erscheint in der Akte unter Dokumentation.",
  klient_wahlweise: "Beim Ausfüllen wählbar, mit oder ohne Klient:in.",
  standort: "Teambesprechung, Brandschutz, Hausbegehung. Gehört zu einem Standort.",
  ohne: "Fahrzeugcheck, Schulungsnachweis. Nur auf der Seite Dokumentation.",
};

export function zuordnungVon(def: Pick<FormularDefinition, "zuordnung"> | null | undefined): FormularZuordnung {
  return def?.zuordnung ?? "klient";
}

/** Darf ein Dokument dieser Zuordnung Klientendaten anzeigen oder vorausfuellen? */
export function zuordnungKenntKlient(z: FormularZuordnung): boolean {
  return z === "klient" || z === "klient_wahlweise";
}

/**
 * "festgehalten": nur lesend, der Stand beim Abschliessen wird gespeichert.
 * "vorschlag": vorausgefuellt, darf geaendert werden.
 * Die dritte Art aus dem Konzept ("Anzeige") ist kein Eingabefeld, sondern der
 * eigene Baustein "anzeige" -- er erzeugt nie einen Datenpunkt.
 *
 * Identitaetsquellen (Name, Geburtsdatum, ...) duerfen NIE festgehalten oder
 * vorgeschlagen werden, nur angezeigt: eine Kopie in jedem Protokoll wuerde
 * die Anonymisierung (Migration 0070) unterlaufen. pruefeDefinition() lehnt das ab.
 */
export type VorausfuellArt = "festgehalten" | "vorschlag";

export interface Vorausfuellung {
  quelle: Datenquelle;
  art: VorausfuellArt;
}

// ---------------------------------------------------------------------------
// Bedingungen und Ausdruecke
// ---------------------------------------------------------------------------

export type BedingungOperator =
  | "ist"
  | "ist_nicht"
  | "eine_von"
  | "enthaelt"
  | "leer"
  | "nicht_leer"
  | "groesser"
  | "kleiner"
  | "mindestens"
  | "hoechstens";

export type Bedingung =
  | { alle: Bedingung[] }
  | { eine: Bedingung[] }
  | { feld: string; op: BedingungOperator; wert?: string | number | boolean | string[] };

export type Ausdruck =
  | number
  | { feld: string }
  | { op: "+" | "-" | "*" | "/"; a: Ausdruck; b: Ausdruck }
  | { fn: "summe" | "anzahl" | "mittelwert" | "min" | "max"; args: Ausdruck[] }
  /** Minuten zwischen zwei Uhrzeiten; ueber Mitternacht wird gerechnet ("23:10" -> "00:35" = 85). */
  | { fn: "dauer_minuten"; von: string; bis: string }
  | { fn: "tage_zwischen"; von: string; bis: string }
  | { wenn: Bedingung; dann: Ausdruck; sonst: Ausdruck };

/** Pruefung gegen ein anderes Feld, z. B. "Ende nach Beginn". */
export interface Vergleichspruefung {
  op: "groesser" | "kleiner" | "mindestens" | "hoechstens";
  feld: string;
  meldung: string;
}

// ---------------------------------------------------------------------------
// Bausteine
// ---------------------------------------------------------------------------

export interface Option {
  /** Fester Schluessel (wird gespeichert). Einmal benutzt, nie loeschen -- nur ausblenden. */
  wert: string;
  label: string;
  /** Fuer neue Eingaben nicht mehr waehlbar; alte Protokolle behalten die Beschriftung. */
  ausgeblendet?: boolean;
}

/**
 * Ausrichtung eines Bausteins (Rueckmeldung „Bausteine“, 21.11.2026: eine
 * Ueberschrift wie „Abmahnung“ soll auch mittig oder rechts stehen koennen).
 * Fehlt sie, gilt "links" -- so bleiben alle bestehenden Formulare, wie sie
 * sind, ohne Migration der gespeicherten Definitionen.
 */
export type BausteinAusrichtung = "links" | "mitte" | "rechts";
export const BAUSTEIN_AUSRICHTUNGEN: readonly BausteinAusrichtung[] = ["links", "mitte", "rechts"];
export const BAUSTEIN_AUSRICHTUNG_LABEL: Record<BausteinAusrichtung, string> = {
  links: "Links",
  mitte: "Mitte",
  rechts: "Rechts",
};

/**
 * Breite eines Bausteins (Konzept formular-editor-neu 3.4). Aufeinanderfolgende
 * halbe oder gedrittelte Bausteine teilen sich eine Zeile; am Handy stehen sie
 * immer untereinander. Bewusst nur drei Stufen statt eines freien Rasters:
 * frei gestalten gehoert in den PDF-Designer, ein Formular soll ruhig bleiben.
 */
export type BausteinBreite = "ganz" | "halb" | "drittel";
export const BAUSTEIN_BREITEN: readonly BausteinBreite[] = ["ganz", "halb", "drittel"];
export const BAUSTEIN_BREITE_LABEL: Record<BausteinBreite, string> = {
  ganz: "Ganz",
  halb: "Halb",
  drittel: "Drittel",
};
/** Anteil an einer Zeile in Sechsteln (6 = ganze Zeile). */
export const BAUSTEIN_BREITE_SECHSTEL: Record<BausteinBreite, number> = { ganz: 6, halb: 3, drittel: 2 };

interface BausteinBasis {
  /**
   * Fester technischer Name. Bruecke zwischen Formular, Datenpunkt, PDF-Layout
   * und Auswertung -- bleibt ueber alle Versionen gleich.
   */
  schluessel: string;
  beschriftung: string;
  hilfetext?: string;
  sichtbarWenn?: Bedingung;
  /**
   * Gilt beim Ausfuellen, in der Ansicht und im PDF. Ein ausgerichtetes Feld
   * steht immer allein in seiner Zeile, Beschriftung ueber dem Wert: neben
   * einer Beschriftungsspalte haette "mittig" keine erkennbare Mitte.
   */
  ausrichtung?: BausteinAusrichtung;
  /**
   * false = Beschriftung (bei Abschnitten: Ueberschrift) wird beim Ausfuellen,
   * in der Ansicht und im PDF nicht gezeigt. Die Beschriftung selbst bleibt
   * Pflicht: Fehlermeldungen, Auswertung, Tagesbericht-Liste und
   * Bildschirmleser brauchen einen Namen -- ein Feld ohne Namen waere fuer
   * blinde Mitarbeitende nicht bedienbar. "Zeigen" wird wie die Ausrichtung
   * links nie gespeichert, damit alte Definitionen unveraendert bleiben.
   */
  beschriftungZeigen?: false;
  /**
   * Fehlt = ganz (wie Ausrichtung links nie gespeichert). Abschnitte und
   * Unterschriften haben keine Breite: Abschnitte umfassen Zeilen,
   * Unterschriften ordnen ihre Plaetze selbst an. Ein mittig oder rechts
   * ausgerichteter Baustein steht trotz Breite allein (siehe ausrichtung).
   */
  breite?: "halb" | "drittel";
}

/**
 * Wirksame Breite. Ausgerichtete Bausteine, Abschnitte und Unterschriften sind
 * immer ganz -- so bleibt die Zusage aus PR #69 („steht allein in seiner Zeile“).
 */
export function breiteVon(b: Pick<Baustein, "breite" | "ausrichtung" | "typ">): BausteinBreite {
  if (b.typ === "abschnitt" || b.typ === "unterschriften") return "ganz";
  if (ausrichtungVon(b) !== "links") return "ganz";
  return b.breite === "halb" || b.breite === "drittel" ? b.breite : "ganz";
}

/**
 * Teilt eine Geschwisterliste in Zeilen: aufeinanderfolgende halbe/gedrittelte
 * Bausteine fuellen eine Zeile bis 6 Sechstel, was nicht mehr passt, beginnt
 * die naechste. Ausfuellen, Ansicht, Editor und PDF nutzen dieselbe Funktion,
 * damit die Aufteilung ueberall gleich ist.
 */
export function inZeilen<T extends Pick<Baustein, "breite" | "ausrichtung" | "typ">>(liste: T[]): T[][] {
  const zeilen: T[][] = [];
  let zeile: T[] = [];
  let belegt = 0;
  for (const b of liste) {
    const w = BAUSTEIN_BREITE_SECHSTEL[breiteVon(b)];
    if (w === 6 || belegt + w > 6) {
      if (zeile.length) zeilen.push(zeile);
      zeile = [];
      belegt = 0;
    }
    if (w === 6) {
      zeilen.push([b]);
      continue;
    }
    zeile.push(b);
    belegt += w;
  }
  if (zeile.length) zeilen.push(zeile);
  return zeilen;
}

/** Wird die Beschriftung bzw. Abschnittsueberschrift gezeigt? Unbekannte Werte gelten als ja. */
export function beschriftungSichtbar(b: Pick<Baustein, "beschriftungZeigen">): boolean {
  return b.beschriftungZeigen !== false;
}

/** Ausrichtung mit Vorgabe; unbekannte Werte (Handarbeit an der Definition) gelten als links. */
export function ausrichtungVon(b: Pick<Baustein, "ausrichtung">): BausteinAusrichtung {
  return b.ausrichtung === "mitte" || b.ausrichtung === "rechts" ? b.ausrichtung : "links";
}

interface EingabeBasis extends BausteinBasis {
  /** true = immer, Bedingung = nur wenn sie zutrifft. */
  pflicht?: boolean | Bedingung;
  /** Nie in externe PDF-Layouts (Datenminimierung gegenueber dem Amt). */
  intern?: boolean;
  vorausfuellen?: Vorausfuellung;
  pruefungen?: Vergleichspruefung[];
  /** In der Tagesbericht-Liste als Kurzfassung zeigen (ohne Markierung: die ersten drei Antworten). */
  inTagesberichtListe?: boolean;
}

export interface AbschnittBaustein extends BausteinBasis {
  typ: "abschnitt";
  kinder: Baustein[];
}
export interface HinweisBaustein extends BausteinBasis {
  typ: "hinweis";
  ton?: "info" | "warnung";
}
/** Nur lesend, frisch aus der Quelle gelesen, nie gespeichert. */
export interface AnzeigeBaustein extends BausteinBasis {
  typ: "anzeige";
  quelle: Datenquelle;
}
export interface TextBaustein extends EingabeBasis {
  typ: "kurztext" | "langtext";
  maxLaenge?: number;
}
export interface ZahlBaustein extends EingabeBasis {
  typ: "zahl";
  min?: number;
  max?: number;
  nachkommastellen?: number;
  einheit?: string;
}
export interface DatumBaustein extends EingabeBasis {
  typ: "datum";
  nichtInZukunft?: boolean;
}
export interface UhrzeitBaustein extends EingabeBasis {
  typ: "uhrzeit";
}
export interface JaNeinBaustein extends EingabeBasis {
  typ: "ja_nein";
}
export interface AuswahlBaustein extends EingabeBasis {
  typ: "auswahl" | "mehrfachauswahl";
  optionen: Option[];
}
export interface SkalaBaustein extends EingabeBasis {
  typ: "skala";
  min: number;
  max: number;
  labelMin?: string;
  labelMax?: string;
}
/** Auswahl von Mitarbeitenden (gespeichert: Benutzer-IDs). */
export interface MitarbeitendeBaustein extends EingabeBasis {
  typ: "mitarbeitende";
}
/** Nur lesend; wird beim Abschliessen mitgespeichert, damit eine spaetere Formelaenderung nichts rueckwirkend aendert. */
export interface BerechnungBaustein extends BausteinBasis {
  typ: "berechnung";
  ausdruck: Ausdruck;
  einheit?: string;
  nachkommastellen?: number;
  inTagesberichtListe?: boolean;
}

/**
 * Unterschriften (Konzept unterschriftenfeld, 22.11.2026): ein Block mit
 * Plaetzen, je Platz eine Rolle. Kein Datenfeld -- geleistete Unterschriften
 * stehen in protokoll_unterschrift (Migration 0087), nie in protokoll_wert.
 *
 * Die Namen unter der Linie stehen bewusst NICHT hier: sie werden beim Lesen
 * aus Klient:in, Autor:in und Organigramm aufgeloest (wie Anzeige-Bausteine),
 * sonst stuende nach einem Leitungswechsel der alte Name im neuen Formular.
 */
export type UnterschriftRolle = "klient" | "mitarbeiter" | "einrichtungsleitung" | "bereichsleitung" | "eigene";
export const UNTERSCHRIFT_ROLLEN = ["klient", "mitarbeiter", "einrichtungsleitung", "bereichsleitung", "eigene"] as const;
export const UNTERSCHRIFT_ROLLE_LABEL: Record<UnterschriftRolle, string> = {
  klient: "Klient:in",
  mitarbeiter: "Mitarbeiter:in",
  einrichtungsleitung: "Einrichtungsleitung",
  bereichsleitung: "Bereichsleitung",
  eigene: "Eigene Rolle",
};
/** Woher der Name unter der Linie kommt -- fuer Editor und Hilfetexte. */
export const UNTERSCHRIFT_ROLLE_HERKUNFT: Record<UnterschriftRolle, string> = {
  klient: "Name der Klient:in",
  mitarbeiter: "wer das Formular ausgefüllt hat",
  einrichtungsleitung: "Leitung des Standorts, aus dem Organigramm",
  bereichsleitung: "aus dem Organigramm",
  eigene: "ohne Namen, nur die Beschriftung",
};
/** Leitungsrollen unterschreiben nur selbst, in der eigenen Anmeldung (Entscheidung 22.11.2026). */
export function istLeitungsRolle(r: UnterschriftRolle): boolean {
  return r === "einrichtungsleitung" || r === "bereichsleitung";
}
export const UNTERSCHRIFT_MAX_PLAETZE = 8;
export const UNTERSCHRIFT_PLATZ_RE = /^[a-z0-9]{1,24}$/;

export interface UnterschriftPlatz {
  /** Fest, nie aendern: verbindet Platz, geleistete Unterschrift und PDF-Designer. */
  id: string;
  rolle: UnterschriftRolle;
  /** Text unter der Linie; leer = Name der Rolle. Bei "eigene" Pflicht. */
  beschriftung: string;
  /** Diesen Platz in einer neuen Zeile beginnen (z. B. Klient:in allein unter zwei Leitungen). */
  neueZeile?: boolean;
  /** Verneint, damit "an" die Vorgabe ist und alte Definitionen ohne das Feld stimmen. */
  ohneOrtDatum?: boolean;
  ohneName?: boolean;
  /** Nur auf Papier: in der App nicht unterschreibbar (z. B. wo das Gesetz Schriftform verlangt). */
  nurPapier?: boolean;
}

export interface UnterschriftenBaustein extends BausteinBasis {
  typ: "unterschriften";
  plaetze: UnterschriftPlatz[];
  /** Wie viele Plaetze nebeneinander; 1 = untereinander. Auf dem Handy immer untereinander. */
  spalten: 1 | 2 | 3 | 4;
}

export function platzBeschriftung(p: UnterschriftPlatz): string {
  return p.beschriftung.trim() || UNTERSCHRIFT_ROLLE_LABEL[p.rolle];
}

/**
 * Plaetze in Zeilen: von links nach rechts, nach "spalten" Plaetzen oder bei
 * "neueZeile" eine neue Zeile. Eine Stelle fuer Formular, Ansicht und PDF.
 */
export function unterschriftZeilen<T extends { neueZeile?: boolean }>(plaetze: T[], spalten: number): T[][] {
  const zeilen: T[][] = [];
  for (const p of plaetze) {
    const letzte = zeilen[zeilen.length - 1];
    if (!letzte || letzte.length >= spalten || p.neueZeile) zeilen.push([p]);
    else letzte.push(p);
  }
  return zeilen;
}

/** Neue, noch nicht vergebene Platz-Kennung. */
export function neuePlatzId(vorhanden: Iterable<string>): string {
  const belegt = new Set(vorhanden);
  for (let i = 1; ; i++) if (!belegt.has(`p${i}`)) return `p${i}`;
}

export type EingabeBaustein =
  | TextBaustein
  | ZahlBaustein
  | DatumBaustein
  | UhrzeitBaustein
  | JaNeinBaustein
  | AuswahlBaustein
  | SkalaBaustein
  | MitarbeitendeBaustein;

export type Baustein = AbschnittBaustein | HinweisBaustein | AnzeigeBaustein | BerechnungBaustein | UnterschriftenBaustein | EingabeBaustein;
export type BausteinTyp = Baustein["typ"];

export interface FormularDefinition {
  bausteine: Baustein[];
  /**
   * Datumsfeld, nach dem das Protokoll in der Akte einsortiert wird ("Nacht
   * vom", "Datum des Besuchs"). Ohne Angabe gilt der Tag des Anlegens.
   */
  bezugsdatumFeld?: string;
  /** Ohne Angabe "klient". Siehe FormularZuordnung. */
  zuordnung?: FormularZuordnung;
}

/** Ein gespeicherter Wert. Datum "JJJJ-MM-TT", Uhrzeit "HH:MM", Mehrfach/Mitarbeitende als Liste. */
export type FeldWert = string | number | boolean | string[];
export type FeldWerte = Record<string, FeldWert | null | undefined>;

/** Speicherform je Bausteintyp -- entspricht den typisierten Spalten von protokoll_wert. */
export type Datentyp = "text" | "zahl" | "datum" | "zeit" | "bool" | "liste";

export function datentypVon(typ: BausteinTyp): Datentyp | null {
  switch (typ) {
    case "kurztext":
    case "langtext":
    case "auswahl":
      return "text";
    case "zahl":
    case "skala":
    case "berechnung":
      return "zahl";
    case "datum":
      return "datum";
    case "uhrzeit":
      return "zeit";
    case "ja_nein":
      return "bool";
    case "mehrfachauswahl":
    case "mitarbeitende":
      return "liste";
    default:
      return null;
  }
}

export const BAUSTEIN_LABEL: Record<BausteinTyp, string> = {
  abschnitt: "Abschnitt",
  hinweis: "Hinweistext",
  anzeige: "Vorausgefüllte Anzeige",
  kurztext: "Kurztext",
  langtext: "Langtext",
  zahl: "Zahl",
  datum: "Datum",
  uhrzeit: "Uhrzeit",
  ja_nein: "Ja/Nein",
  auswahl: "Einfachauswahl",
  mehrfachauswahl: "Mehrfachauswahl",
  skala: "Skala",
  mitarbeitende: "Mitarbeitende",
  berechnung: "Berechnung",
  unterschriften: "Unterschriften",
};

// ---------------------------------------------------------------------------
// Hilfen
// ---------------------------------------------------------------------------

/** Alle Bausteine in Formularreihenfolge, Abschnitte vor ihren Kindern. */
export function alleBausteine(def: FormularDefinition): Baustein[] {
  const out: Baustein[] = [];
  const lauf = (liste: Baustein[]) => {
    for (const b of liste) {
      out.push(b);
      if (b.typ === "abschnitt") lauf(b.kinder);
    }
  };
  lauf(def.bausteine);
  return out;
}

export function istEingabe(b: Baustein): b is EingabeBaustein {
  return datentypVon(b.typ) !== null && b.typ !== "berechnung";
}

/** Bausteine, die einen Datenpunkt erzeugen (Eingaben und Berechnungen). */
export function speichernderBaustein(b: Baustein): b is EingabeBaustein | BerechnungBaustein {
  return datentypVon(b.typ) !== null;
}

function istLeer(w: FeldWert | null | undefined): boolean {
  return w === null || w === undefined || w === "" || (Array.isArray(w) && w.length === 0);
}

const DATUM_RE = /^\d{4}-\d{2}-\d{2}$/;
const UHRZEIT_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function gueltigesDatum(s: string): boolean {
  if (!DATUM_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function minutenVon(uhrzeit: string): number {
  const [h, m] = uhrzeit.split(":").map(Number);
  return h * 60 + m;
}

function tageVon(datum: string): number {
  return Math.round(new Date(`${datum}T00:00:00Z`).getTime() / 86_400_000);
}

/** Vergleichbarer Zahlwert fuer groesser/kleiner: Zahl, Datum (Tage) oder Uhrzeit (Minuten). */
function vergleichswert(w: FeldWert | null | undefined): number | null {
  if (typeof w === "number") return w;
  if (typeof w === "string") {
    if (DATUM_RE.test(w)) return tageVon(w);
    if (UHRZEIT_RE.test(w)) return minutenVon(w);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Auswertung
// ---------------------------------------------------------------------------

export function bedingungErfuellt(b: Bedingung, werte: FeldWerte): boolean {
  if ("alle" in b) return b.alle.every((x) => bedingungErfuellt(x, werte));
  if ("eine" in b) return b.eine.some((x) => bedingungErfuellt(x, werte));
  const w = werte[b.feld];
  switch (b.op) {
    case "leer":
      return istLeer(w);
    case "nicht_leer":
      return !istLeer(w);
    case "ist":
      return !istLeer(w) && w === b.wert;
    case "ist_nicht":
      return istLeer(w) || w !== b.wert;
    case "eine_von":
      return Array.isArray(b.wert) && typeof w === "string" && b.wert.includes(w);
    case "enthaelt":
      return Array.isArray(w) && typeof b.wert === "string" && w.includes(b.wert);
    case "groesser":
    case "kleiner":
    case "mindestens":
    case "hoechstens": {
      const links = vergleichswert(w);
      const rechts = vergleichswert(b.wert as FeldWert);
      if (links === null || rechts === null) return false;
      return vergleiche(links, b.op, rechts);
    }
  }
}

function vergleiche(a: number, op: "groesser" | "kleiner" | "mindestens" | "hoechstens", b: number): boolean {
  switch (op) {
    case "groesser":
      return a > b;
    case "kleiner":
      return a < b;
    case "mindestens":
      return a >= b;
    case "hoechstens":
      return a <= b;
  }
}

/** null, wenn ein benoetigtes Feld leer ist -- ein halb ausgefuelltes Formular rechnet nicht mit 0 weiter. */
export function berechneAusdruck(a: Ausdruck, werte: FeldWerte): number | null {
  if (typeof a === "number") return a;
  if ("feld" in a) {
    const w = werte[a.feld];
    if (typeof w === "number") return w;
    if (typeof w === "boolean") return w ? 1 : 0;
    if (Array.isArray(w)) return w.length;
    return null;
  }
  if ("op" in a) {
    const x = berechneAusdruck(a.a, werte);
    const y = berechneAusdruck(a.b, werte);
    if (x === null || y === null) return null;
    switch (a.op) {
      case "+":
        return x + y;
      case "-":
        return x - y;
      case "*":
        return x * y;
      case "/":
        return y === 0 ? null : x / y;
    }
  }
  if ("wenn" in a) return bedingungErfuellt(a.wenn, werte) ? berechneAusdruck(a.dann, werte) : berechneAusdruck(a.sonst, werte);
  switch (a.fn) {
    case "dauer_minuten": {
      const von = werte[a.von];
      const bis = werte[a.bis];
      if (typeof von !== "string" || typeof bis !== "string" || !UHRZEIT_RE.test(von) || !UHRZEIT_RE.test(bis)) return null;
      return (minutenVon(bis) - minutenVon(von) + 1440) % 1440;
    }
    case "tage_zwischen": {
      const von = werte[a.von];
      const bis = werte[a.bis];
      if (typeof von !== "string" || typeof bis !== "string" || !gueltigesDatum(von) || !gueltigesDatum(bis)) return null;
      return tageVon(bis) - tageVon(von);
    }
    case "anzahl":
      return a.args.map((x) => berechneAusdruck(x, werte)).filter((x) => x !== null).length;
    default: {
      // summe/mittelwert/min/max ueberspringen leere Felder: "Summe der
      // eingetragenen Betraege" soll schon rechnen, bevor alle Zeilen gefuellt sind.
      const zahlen = a.args.map((x) => berechneAusdruck(x, werte)).filter((x): x is number => x !== null);
      if (zahlen.length === 0) return null;
      if (a.fn === "summe") return zahlen.reduce((s, z) => s + z, 0);
      if (a.fn === "mittelwert") return zahlen.reduce((s, z) => s + z, 0) / zahlen.length;
      if (a.fn === "min") return Math.min(...zahlen);
      return Math.max(...zahlen);
    }
  }
}

function runde(z: number, stellen = 2): number {
  const f = 10 ** stellen;
  return Math.round(z * f) / f;
}

export interface Auswertung {
  /** Schluessel aller sichtbaren Bausteine. */
  sichtbar: Set<string>;
  /** Pflicht nach aktuellem Stand (nur sichtbare Eingaben). */
  pflicht: Set<string>;
  /** Eingaben (sichtbar) plus berechnete Werte -- genau das, was gespeichert wird. */
  werte: Record<string, FeldWert>;
}

/**
 * Wertet Sichtbarkeit, Berechnungen und Pflicht in Formularreihenfolge aus.
 *
 * Ein verborgenes Feld zaehlt fuer nachfolgende Bedingungen als LEER -- sonst
 * koennte ein verworfener Wert noch einen anderen Abschnitt einblenden.
 * Ein verborgener Abschnitt verbirgt alle seine Kinder.
 */
export function werteAus(def: FormularDefinition, eingabe: FeldWerte): Auswertung {
  const sichtbar = new Set<string>();
  const pflicht = new Set<string>();
  const werte: Record<string, FeldWert> = {};

  const lauf = (liste: Baustein[], elternSichtbar: boolean) => {
    for (const b of liste) {
      const ist = elternSichtbar && (!b.sichtbarWenn || bedingungErfuellt(b.sichtbarWenn, werte));
      if (ist) sichtbar.add(b.schluessel);
      if (b.typ === "abschnitt") {
        lauf(b.kinder, ist);
        continue;
      }
      if (!ist) continue;
      if (b.typ === "berechnung") {
        const z = berechneAusdruck(b.ausdruck, werte);
        if (z !== null && Number.isFinite(z)) werte[b.schluessel] = runde(z, b.nachkommastellen ?? 2);
        continue;
      }
      if (!istEingabe(b)) continue;
      const w = eingabe[b.schluessel];
      if (!istLeer(w)) werte[b.schluessel] = w as FeldWert;
    }
  };
  lauf(def.bausteine, true);
  // Pflicht erst mit ALLEN Werten: eine Pflicht-Bedingung darf sich auch auf ein
  // weiter unten stehendes Feld beziehen ("Grund" wird Pflicht, wenn unten
  // "nicht angetroffen" angekreuzt ist).
  for (const b of alleBausteine(def)) {
    if (!istEingabe(b) || !sichtbar.has(b.schluessel)) continue;
    const p = b.pflicht;
    if (p === true || (p && typeof p === "object" && bedingungErfuellt(p, werte))) pflicht.add(b.schluessel);
  }
  return { sichtbar, pflicht, werte };
}

/**
 * Ein Wert als kurzer Text fuer Listen. Ohne Personenliste: Mitarbeitende
 * erscheinen nur als Anzahl -- Namen gehoeren in die Protokollansicht.
 */
export function wertAlsKurztext(b: Baustein, w: FeldWert): string {
  switch (b.typ) {
    case "ja_nein":
      return w ? "Ja" : "Nein";
    case "datum": {
      const [j, m, t] = String(w).split("-");
      return t ? `${t}.${m}.${j}` : String(w);
    }
    case "auswahl":
      return b.optionen.find((o) => o.wert === w)?.label ?? String(w);
    case "mehrfachauswahl":
      return (w as string[]).map((x) => b.optionen.find((o) => o.wert === x)?.label ?? x).join(", ");
    case "mitarbeitende": {
      const n = (w as string[]).length;
      return n === 1 ? "1 Person" : `${n} Personen`;
    }
    case "zahl":
    case "berechnung":
      return `${String(w).replace(".", ",")}${b.einheit ? ` ${b.einheit}` : ""}`;
    case "skala":
      return `${w} von ${b.max}`;
    case "langtext": {
      const t = String(w).replace(/\s+/g, " ").trim();
      return t.length > 80 ? `${t.slice(0, 79)}…` : t;
    }
    default:
      return String(w);
  }
}

/**
 * Kurzfassung eines Protokolls fuer die Tagesbericht-Liste: die im Editor
 * markierten Felder, ohne Markierung die ersten drei beantworteten. Nur
 * sichtbare Felder -- ein verborgener Wert gehoert nicht in die Liste.
 * Mitarbeitende zaehlen ohne Markierung nicht mit (nur eine Anzahl waere
 * keine Aussage).
 */
export function protokollKurzfassung(def: FormularDefinition, werte: FeldWerte): string {
  const { sichtbar, werte: gueltig } = werteAus(def, werte);
  const kandidaten = alleBausteine(def).filter(
    (b): b is EingabeBaustein | BerechnungBaustein =>
      speichernderBaustein(b) && sichtbar.has(b.schluessel) && !istLeer(gueltig[b.schluessel] ?? werte[b.schluessel])
  );
  const markiert = kandidaten.filter((b) => b.inTagesberichtListe);
  const gewaehlt = markiert.length > 0 ? markiert : kandidaten.filter((b) => b.typ !== "mitarbeitende").slice(0, 3);
  return gewaehlt
    .map((b) => `${b.beschriftung}: ${wertAlsKurztext(b, (gueltig[b.schluessel] ?? werte[b.schluessel]) as FeldWert)}`)
    .join(" · ");
}

export interface FeldFehler {
  schluessel: string;
  meldung: string;
}

/**
 * Prueft, ob ein Wert ueberhaupt zum Feldtyp passt. Gilt fuer Entwurf UND
 * Abschluss -- ein Entwurf darf unvollstaendig sein, aber nie falsch getypt
 * (sonst landet in einer Zahlenspalte ein Text).
 */
/**
 * Die wirksame Zeichengrenze eines Textfelds. 0, negative oder krumme Werte
 * gelten als "keine Grenze": ein maxlength="0" im Browser laesst gar keine
 * Eingabe zu -- das Feld wirkte kaputt (Rueckmeldung 95d08c6a), waehrend die
 * Pruefung hier 0 schon immer als "keine Grenze" las. Eine Stelle fuer beide.
 */
export function zeichenGrenze(b: { maxLaenge?: number }): number | undefined {
  const m = b.maxLaenge;
  return typeof m === "number" && Number.isInteger(m) && m >= 1 ? m : undefined;
}

export function typFehler(b: EingabeBaustein, w: FeldWert, optionen: { erlaubeAusgeblendet?: string[] } = {}): string | null {
  switch (b.typ) {
    case "kurztext":
    case "langtext":
      if (typeof w !== "string") return "Bitte einen Text eingeben.";
      {
        const grenze = zeichenGrenze(b);
        if (grenze !== undefined && w.length > grenze) return `Höchstens ${grenze} Zeichen.`;
      }
      if (b.typ === "kurztext" && w.includes("\n")) return "Bitte nur eine Zeile.";
      return null;
    case "zahl":
    case "skala": {
      if (typeof w !== "number" || !Number.isFinite(w)) return "Bitte eine Zahl eingeben.";
      const min = b.min;
      const max = b.max;
      if (min !== undefined && w < min) return `Mindestens ${min}.`;
      if (max !== undefined && w > max) return `Höchstens ${max}.`;
      if (b.typ === "skala" && !Number.isInteger(w)) return "Bitte einen Wert der Skala wählen.";
      if (b.typ === "zahl" && b.nachkommastellen !== undefined && runde(w, b.nachkommastellen) !== w) {
        return b.nachkommastellen === 0 ? "Bitte eine ganze Zahl." : `Höchstens ${b.nachkommastellen} Nachkommastellen.`;
      }
      return null;
    }
    case "datum":
      return typeof w === "string" && gueltigesDatum(w) ? null : "Bitte ein gültiges Datum eingeben.";
    case "uhrzeit":
      return typeof w === "string" && UHRZEIT_RE.test(w) ? null : "Bitte eine Uhrzeit (HH:MM) eingeben.";
    case "ja_nein":
      return typeof w === "boolean" ? null : "Bitte Ja oder Nein wählen.";
    case "auswahl": {
      if (typeof w !== "string") return "Bitte eine Option wählen.";
      const o = b.optionen.find((x) => x.wert === w);
      if (!o || (o.ausgeblendet && !optionen.erlaubeAusgeblendet?.includes(w))) return "Diese Option gibt es nicht.";
      return null;
    }
    case "mehrfachauswahl": {
      if (!Array.isArray(w) || w.some((x) => typeof x !== "string")) return "Bitte Optionen wählen.";
      if (new Set(w).size !== w.length) return "Eine Option ist doppelt gewählt.";
      for (const x of w) {
        const o = b.optionen.find((y) => y.wert === x);
        if (!o || (o.ausgeblendet && !optionen.erlaubeAusgeblendet?.includes(x))) return "Diese Option gibt es nicht.";
      }
      return null;
    }
    case "mitarbeitende":
      if (!Array.isArray(w) || w.some((x) => typeof x !== "string" || !UUID_RE.test(x))) return "Bitte Mitarbeitende auswählen.";
      return new Set(w).size === w.length ? null : "Eine Person ist doppelt gewählt.";
  }
}

/**
 * Vollstaendige Pruefung fuer das Abschliessen: Typ, Pflicht, Datum nicht in
 * der Zukunft, Vergleiche mit anderen Feldern. Nur sichtbare Felder zaehlen.
 */
export function pruefeWerte(
  def: FormularDefinition,
  eingabe: FeldWerte,
  kontext: { heute: string; erlaubeAusgeblendet?: Record<string, string[]> }
): FeldFehler[] {
  const { sichtbar, pflicht, werte } = werteAus(def, eingabe);
  const fehler: FeldFehler[] = [];
  for (const b of alleBausteine(def)) {
    if (!istEingabe(b) || !sichtbar.has(b.schluessel)) continue;
    const w = werte[b.schluessel];
    if (w === undefined) {
      if (pflicht.has(b.schluessel)) fehler.push({ schluessel: b.schluessel, meldung: "Bitte ausfüllen." });
      continue;
    }
    const tf = typFehler(b, w, { erlaubeAusgeblendet: kontext.erlaubeAusgeblendet?.[b.schluessel] });
    if (tf) {
      fehler.push({ schluessel: b.schluessel, meldung: tf });
      continue;
    }
    if (b.typ === "datum" && b.nichtInZukunft && typeof w === "string" && w > kontext.heute) {
      fehler.push({ schluessel: b.schluessel, meldung: "Das Datum darf nicht in der Zukunft liegen." });
      continue;
    }
    for (const p of b.pruefungen ?? []) {
      const links = vergleichswert(w);
      const rechts = vergleichswert(werte[p.feld]);
      if (links === null || rechts === null) continue;
      if (!vergleiche(links, p.op, rechts)) {
        fehler.push({ schluessel: b.schluessel, meldung: p.meldung });
        break;
      }
    }
  }
  return fehler;
}

// ---------------------------------------------------------------------------
// Pruefung der Definition selbst
// ---------------------------------------------------------------------------

const SCHLUESSEL_RE = /^[a-z][a-z0-9_]{0,62}$/;

/**
 * Prueft eine Formulardefinition auf Widersprueche, bevor sie gespeichert
 * wird: doppelte Schluessel, Verweise auf unbekannte Felder, Identitaetsquellen
 * als "festgehalten". Liefert eine Liste lesbarer Fehler (leer = in Ordnung).
 */
export function pruefeDefinition(def: FormularDefinition): string[] {
  const fehler: string[] = [];
  if (!def || !Array.isArray(def.bausteine)) return ["Die Definition hat keine Bausteine."];
  const alle = alleBausteine(def);
  const typen = new Map<string, BausteinTyp>();
  for (const b of alle) {
    if (!SCHLUESSEL_RE.test(b.schluessel)) fehler.push(`Ungültiger Feldschlüssel „${b.schluessel}“.`);
    if (typen.has(b.schluessel)) fehler.push(`Feldschlüssel „${b.schluessel}“ kommt doppelt vor.`);
    typen.set(b.schluessel, b.typ);
    if (!b.beschriftung?.trim() && b.typ !== "hinweis") fehler.push(`„${b.schluessel}“ hat keine Beschriftung.`);
    if (b.ausrichtung !== undefined && !BAUSTEIN_AUSRICHTUNGEN.includes(b.ausrichtung)) {
      fehler.push(`„${b.beschriftung || b.schluessel}“ hat eine unbekannte Ausrichtung.`);
    }
    if (b.beschriftungZeigen !== undefined && b.beschriftungZeigen !== false) {
      fehler.push(`„${b.beschriftung || b.schluessel}“: „Beschriftung zeigen“ darf nur fehlen oder false sein.`);
    }
    if (b.breite !== undefined && b.breite !== "halb" && b.breite !== "drittel") {
      fehler.push(`„${b.beschriftung || b.schluessel}“ hat eine unbekannte Breite.`);
    }
    if (b.breite !== undefined && (b.typ === "abschnitt" || b.typ === "unterschriften")) {
      fehler.push(`„${b.beschriftung || b.schluessel}“: ${BAUSTEIN_LABEL[b.typ]} haben keine Breite.`);
    }
  }
  const position = new Map(alle.map((b, i) => [b.schluessel, i]));
  // Sichtbarkeit und Berechnung werden in Formularreihenfolge ausgewertet
  // (werteAus); ein Verweis nach UNTEN wuerde dort immer "leer" sehen. Darum
  // wird er hier abgelehnt, statt still falsch zu rechnen.
  let nurNachOben: number | null = null;
  const feldBekannt = (s: string, wo: string) => {
    const t = typen.get(s);
    if (!t || datentypVon(t) === null) fehler.push(`${wo} verweist auf „${s}“, das kein Datenfeld ist.`);
    else if (nurNachOben !== null && (position.get(s) ?? 0) >= nurNachOben) {
      fehler.push(`${wo} darf sich nur auf weiter oben stehende Felder beziehen („${s}“).`);
    }
  };
  const bedingungPruefen = (bd: Bedingung, wo: string) => {
    if ("alle" in bd) bd.alle.forEach((x) => bedingungPruefen(x, wo));
    else if ("eine" in bd) bd.eine.forEach((x) => bedingungPruefen(x, wo));
    else feldBekannt(bd.feld, wo);
  };
  const ausdruckPruefen = (a: Ausdruck, wo: string) => {
    if (typeof a === "number") return;
    if ("feld" in a) return feldBekannt(a.feld, wo);
    if ("op" in a) {
      ausdruckPruefen(a.a, wo);
      ausdruckPruefen(a.b, wo);
      return;
    }
    if ("wenn" in a) {
      bedingungPruefen(a.wenn, wo);
      ausdruckPruefen(a.dann, wo);
      ausdruckPruefen(a.sonst, wo);
      return;
    }
    if (a.fn === "dauer_minuten" || a.fn === "tage_zwischen") {
      feldBekannt(a.von, wo);
      feldBekannt(a.bis, wo);
      return;
    }
    a.args.forEach((x) => ausdruckPruefen(x, wo));
  };
  const zuordnung = def.zuordnung ?? "klient";
  if (!(zuordnung in ZUORDNUNG_LABEL)) fehler.push("Unbekannte Zuordnung.");
  const ohneKlient = !zuordnungKenntKlient(zuordnung);
  if (def.bezugsdatumFeld !== undefined && typen.get(def.bezugsdatumFeld) !== "datum") {
    fehler.push(`Das Bezugsdatum „${def.bezugsdatumFeld}“ ist kein Datumsfeld.`);
  }
  alle.forEach((b, i) => {
    const wo = `„${b.beschriftung || b.schluessel}“`;
    nurNachOben = i;
    if (b.sichtbarWenn) bedingungPruefen(b.sichtbarWenn, wo);
    if (b.typ === "berechnung") ausdruckPruefen(b.ausdruck, wo);
    nurNachOben = null;
    if (b.typ === "anzeige" && !(b.quelle in DATENQUELLEN)) fehler.push(`${wo}: unbekannte Datenquelle.`);
    // Ein Standort-Dokument oder eines ohne Zuordnung hat keine Klient:in --
    // ein Feld "Name der Klient:in" bliebe immer leer und taeuschte etwas vor.
    if (ohneKlient && b.typ === "anzeige" && quelleBrauchtKlient(b.quelle)) {
      fehler.push(`${wo}: zeigt Klientendaten, das Formular ist aber „${ZUORDNUNG_LABEL[zuordnung]}“.`);
    }
    if (ohneKlient && istEingabe(b) && b.vorausfuellen && quelleBrauchtKlient(b.vorausfuellen.quelle)) {
      fehler.push(`${wo}: wird aus Klientendaten vorausgefüllt, das Formular ist aber „${ZUORDNUNG_LABEL[zuordnung]}“.`);
    }
    if (istEingabe(b)) {
      if (b.pflicht && typeof b.pflicht === "object") bedingungPruefen(b.pflicht, wo);
      for (const p of b.pruefungen ?? []) feldBekannt(p.feld, wo);
      if (b.vorausfuellen) {
        const q = DATENQUELLEN[b.vorausfuellen.quelle as Datenquelle];
        if (!q) fehler.push(`${wo}: unbekannte Datenquelle.`);
        else if (q.identitaet) fehler.push(`${wo}: ${q.label} darf nur angezeigt, nicht gespeichert werden.`);
      }
      if ((b.typ === "auswahl" || b.typ === "mehrfachauswahl") && b.optionen.length === 0) fehler.push(`${wo} hat keine Optionen.`);
      if ((b.typ === "auswahl" || b.typ === "mehrfachauswahl") && new Set(b.optionen.map((o) => o.wert)).size !== b.optionen.length) {
        fehler.push(`${wo}: eine Option kommt doppelt vor.`);
      }
      if ((b.typ === "kurztext" || b.typ === "langtext") && b.maxLaenge !== undefined && zeichenGrenze(b) === undefined) {
        fehler.push(`${wo}: „Höchstens Zeichen“ muss mindestens 1 sein oder leer bleiben.`);
      }
      if (b.typ === "skala" && !(Number.isInteger(b.min) && Number.isInteger(b.max) && b.min < b.max)) fehler.push(`${wo}: ungültige Skala.`);
    }
    if (b.typ === "unterschriften") fehler.push(...unterschriftenFehler(b, wo));
  });
  return fehler;
}

function unterschriftenFehler(b: UnterschriftenBaustein, wo: string): string[] {
  const f: string[] = [];
  if (![1, 2, 3, 4].includes(b.spalten)) f.push(`${wo}: Anordnung muss 1 bis 4 nebeneinander sein.`);
  if (!Array.isArray(b.plaetze) || b.plaetze.length === 0) return [...f, `${wo}: mindestens ein Platz.`];
  if (b.plaetze.length > UNTERSCHRIFT_MAX_PLAETZE) f.push(`${wo}: höchstens ${UNTERSCHRIFT_MAX_PLAETZE} Plätze.`);
  const ids = new Set<string>();
  for (const p of b.plaetze) {
    if (!UNTERSCHRIFT_PLATZ_RE.test(p.id)) f.push(`${wo}: ungültige Platz-Kennung „${p.id}“.`);
    if (ids.has(p.id)) f.push(`${wo}: Platz „${p.id}“ kommt doppelt vor.`);
    ids.add(p.id);
    if (!(UNTERSCHRIFT_ROLLEN as readonly string[]).includes(p.rolle)) f.push(`${wo}: unbekannte Rolle.`);
    if (typeof p.beschriftung !== "string" || p.beschriftung.length > 80) f.push(`${wo}: Beschriftung eines Platzes ist zu lang.`);
    else if (p.rolle === "eigene" && !p.beschriftung.trim()) f.push(`${wo}: eine eigene Rolle braucht eine Beschriftung.`);
  }
  return f;
}

// ---------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------

export type ProtokollWertQuelle = "eingabe" | "vorschlag" | "vorschlag_geaendert" | "festgehalten" | "berechnet";

export const PROTOKOLL_QUELLE_LABEL: Record<ProtokollWertQuelle, string> = {
  eingabe: "eingegeben",
  vorschlag: "vorausgefüllt",
  vorschlag_geaendert: "Vorschlag geändert",
  festgehalten: "festgehalten",
  berechnet: "berechnet",
};

export interface ProtokollKurzDto {
  id: string;
  formularId: string;
  formularName: string;
  versionNummer: number;
  /** Zuordnung der Version, mit der das Protokoll ausgefuellt wurde. */
  zuordnung: FormularZuordnung;
  /** null bei Standort-Dokumenten und solchen ohne Zuordnung (Migration 0083). */
  klientId: string | null;
  klientName: string | null;
  standortId: string | null;
  standortName: string | null;
  autorName: string | null;
  bezugsdatum: string;
  abgeschlossen: boolean;
  abgeschlossenAm: string | null;
  anzahlAenderungen: number;
  /** Gehoert zu diesem Tagesbericht (angeheftetes Formular, Migration 0076). */
  tagesberichtId: string | null;
}

export interface ProtokollDto extends ProtokollKurzDto {
  autorId: string;
  definition: FormularDefinition;
  werte: Record<string, FeldWert>;
  quellen: Record<string, ProtokollWertQuelle>;
  /** Frisch aus dem Bezug gelesene Anzeigewerte (nie gespeichert). */
  anzeige: Record<string, string | null>;
  /** Namen zu Benutzer-IDs in Mitarbeitende-Feldern. */
  personen: Record<string, string>;
  /** Entwurf: nur Autor:in. Abgeschlossen: Autor:in oder Recht protokolle.korrigieren-fremde. */
  bearbeitbar: boolean;
  /** Gibt es inzwischen eine neuere veroeffentlichte Version dieses Formulars? */
  neuereVersion: boolean;
  /** Je Platz aller sichtbaren Unterschriften-Bausteine, in Formularreihenfolge. */
  unterschriften: ProtokollUnterschriftDto[];
}

export interface ProtokollUnterschriftDto {
  baustein: string;
  platz: string;
  rolle: UnterschriftRolle;
  /** Text unter der Linie (Beschriftung oder Name der Rolle). */
  beschriftung: string;
  /** Vorgesehener Name (Klient:in, Autor:in, Leitung aus dem Organigramm); null = keiner bekannt. */
  name: string | null;
  nurPapier: boolean;
  /** Darf ich diesen Platz jetzt in der App unterschreiben bzw. die Unterschrift erfassen? */
  darfIch: boolean;
  /** true = auf dem Geraet fuer jemand anderen erfassen (Klient:in, eigene Rolle); false = ich unterschreibe selbst. */
  fuerAndere: boolean;
  geleistet: GeleisteteUnterschriftDto | null;
}

export interface GeleisteteUnterschriftDto {
  am: string;
  ort: string | null;
  /** Wer unterschrieben hat (beim Lesen aufgeloest bzw. bei eigener Rolle eingetragen). */
  name: string | null;
  /** PNG als data:-URL. */
  bild: string;
  /** Das Protokoll wurde nach dieser Unterschrift korrigiert. */
  vorAenderung: boolean;
  /** Kurz aus der Pruefsumme von Bild und unterschriebenem Inhalt, z. B. "4F2A-91C0". */
  pruefnummer: string;
}

/** Offene Leitungs-Unterschriften fuer "Heute". */
export interface ZuUnterschreibenDto {
  protokollId: string;
  formularName: string;
  bezugsdatum: string;
  klientName: string | null;
  standortName: string | null;
  plaetze: { baustein: string; platz: string; beschriftung: string }[];
}

export interface ProtokollAenderungDto {
  id: string;
  feldSchluessel: string;
  feldBeschriftung: string;
  wertAlt: FeldWert | null;
  wertNeu: FeldWert | null;
  grund: string;
  geaendertAm: string;
  geaendertVonName: string | null;
}

export interface ProtokolleRechteDto {
  ansehen: boolean;
  ausfuellen: boolean;
  formulareVerwalten: boolean;
}

// ---------------------------------------------------------------------------
// Formulare verwalten: Status, Standorte, Anheftungen (Migration 0076)
// ---------------------------------------------------------------------------

/**
 * Stellen in der Zimmerakte, an denen Formulare dazugezogen werden. Die Liste
 * steht hier im Code und als CHECK in Migration 0076 -- ein Traeger waehlt
 * nur aus, welche Formulare wo haengen. "Klientenakte > Protokolle" ist kein
 * Anheftpunkt, dort ist jedes veroeffentlichte Formular immer dabei.
 */
export const ANHEFTPUNKTE = {
  tagesbericht: {
    label: "Tagesbericht anlegen",
    beschreibung: "Beim Schreiben eines Tagesberichts wird das Formular im selben Fenster dazugezogen.",
  },
} as const satisfies Record<string, { label: string; beschreibung: string }>;

export type Anheftpunkt = keyof typeof ANHEFTPUNKTE;
export type AnheftModus = "automatisch" | "dazunehmen";
/**
 * "ergaenzt": Freitext bleibt Pflicht, das Formular kommt darunter.
 * "ersetzt": das Formular IST der Tagesbericht, Freitext nur noch als
 * optionale Bemerkung. Nur bei automatisch + Pflicht (CHECK in 0077).
 */
export type AnheftDarstellung = "ergaenzt" | "ersetzt";

export const ANHEFT_DARSTELLUNG_LABEL: Record<AnheftDarstellung, string> = {
  ergaenzt: "Ergänzt den Bericht",
  ersetzt: "Ersetzt die Standardsicht",
};

export interface FormularAnheftung {
  anheftpunkt: Anheftpunkt;
  modus: AnheftModus;
  /** Nur bei "automatisch": der Tagesbericht laesst sich erst mit vollstaendigem Formular speichern. */
  pflicht: boolean;
  darstellung: AnheftDarstellung;
}

/** Abgeleitet (CLAUDE.md Regel 4), nie gespeichert. */
export type FormularStatus = "in_entwicklung" | "veroeffentlicht" | "stillgelegt";

export const FORMULAR_STATUS_LABEL: Record<FormularStatus, string> = {
  in_entwicklung: "In Entwicklung",
  veroeffentlicht: "Veröffentlicht",
  stillgelegt: "Stillgelegt",
};

export interface FormularVerwaltungDto {
  id: string;
  name: string;
  beschreibung: string | null;
  status: FormularStatus;
  /** Nummer der Version, mit der heute ausgefuellt wird (null = nie veroeffentlicht). */
  veroeffentlichteVersion: number | null;
  /** Nummer des Entwurfs der naechsten Version, falls es einen gibt. */
  entwurfVersion: number | null;
  /** Leer = alle Standorte, auch kuenftige. */
  standortIds: string[];
  anheftungen: FormularAnheftung[];
  anzahlProtokolle: number;
  /** Abgeschlossene Protokolle der letzten 30 Tage (alle Versionen). */
  anzahl30Tage: number;
  /** Auf der Seite Dokumentation zum Ausfuellen anbieten (Migration 0083). */
  aufDokumentation: boolean;
  /** Zuordnung der veroeffentlichten Version, sonst des Entwurfs. */
  zuordnung: FormularZuordnung;
}

export interface FormularVersionInfoDto {
  nummer: number;
  veroeffentlichtAm: string | null;
  veroeffentlichtVonName: string | null;
  anzahlProtokolle: number;
  /** Fuer „Aufbau“ mit Versionswahl und den Vergleich zur Vorversion. */
  definition: FormularDefinition;
}

/**
 * Zahlen fuer den Reiter „Übersicht“ eines Formulars (Rueckmeldung „Aufbau
 * Formular“). Alles abgeleitet, nichts gespeichert. Gezaehlt werden nur
 * abgeschlossene Protokolle; angefangene stehen getrennt in `offen`.
 */
export interface FormularKennzahlenDto {
  gesamt: number;
  /** Erstes abgeschlossenes Protokoll (ISO), null = noch nie ausgefuellt. */
  seit: string | null;
  letzte30Tage: number;
  vorige30Tage: number;
  offen: number;
  aeltesterOffenerSeit: string | null;
  zuletzt: { am: string; standortName: string | null } | null;
  /** Die letzten 12 Kalenderwochen (Montag als Start, Europe/Berlin), aelteste zuerst. */
  wochen: { wocheAb: string; kw: number; jeVersion: Record<string, number> }[];
  /** Standorte des Traegers mit Anzahl der letzten 30 Tage; zugelassen = Formular gilt dort. */
  standorte: { id: string; name: string; anzahl: number; zugelassen: boolean }[];
  /** Ohne Standort: Klient:in hatte am Bezugstag keine Belegung. */
  ohneStandort: number;
  /**
   * Die letzten abgeschlossenen Protokolle -- nur solche, deren Klient:in man
   * sehen darf, und nur mit Initialen (Konzept Frage 3).
   */
  letzte: { id: string; klientId: string | null; abgeschlossenAm: string; klientInitialen: string | null; standortName: string | null; versionNummer: number }[];
  /** Je Version und Feldschluessel: in wie vielen abgeschlossenen Protokollen ein Wert steht. */
  felder: Record<string, Record<string, number>>;
}

export interface FormularDetailDto extends FormularVerwaltungDto {
  entwurf: { nummer: number; definition: FormularDefinition } | null;
  veroeffentlicht: { nummer: number; definition: FormularDefinition } | null;
  versionen: FormularVersionInfoDto[];
  /** Definitionen aller frueher veroeffentlichten Versionen -- fuer gesperrte Schluessel und Optionen. */
  frueher: FormularDefinition[];
  /** Offene Protokoll-Entwuerfe auf der bisherigen Version (bleiben dort beim Veroeffentlichen). */
  offeneEntwuerfe: number;
}

/**
 * Ein Formular auf der Seite Dokumentation (Knopf „Formular ausfüllen“).
 * Ohne Vorbelegung: die haengt an der Klient:in, die erst danach gewaehlt wird.
 */
export interface DokumentationsAngebotDto {
  id: string;
  name: string;
  beschreibung: string | null;
  versionNummer: number;
  zuordnung: FormularZuordnung;
  /** Nur bei "standort": wo die Person dieses Formular ausfuellen darf. */
  standorte: { id: string; name: string }[];
  /** Letztes eigenes Protokoll mit diesem Formular, fuer „Zuletzt von dir“. */
  zuletztAm: string | null;
}

/** Ein Formular, das an einer Stelle zum Ausfuellen angeboten wird -- mit Vorbelegung fuer eine Klient:in. */
export interface FormularAngebotDto {
  id: string;
  name: string;
  beschreibung: string | null;
  versionNummer: number;
  definition: FormularDefinition;
  /** null = Klientenakte (kein Anheftpunkt). */
  modus: AnheftModus | null;
  pflicht: boolean;
  /** null = Klientenakte (kein Anheftpunkt). */
  darstellung: AnheftDarstellung | null;
  /** Vorausgefuellte Werte (Vorschlag und festgehalten) fuer diese Klient:in. */
  werte: Record<string, FeldWert>;
  anzeige: Record<string, string | null>;
}

/** Ein Formular, das zusammen mit einem Tagesbericht abgeschlossen wird. */
export interface AngeheftetesProtokollEingabe {
  formularId: string;
  werte: FeldWerte;
}

export function formularStatus(archiviert: boolean, veroeffentlichteVersion: number | null): FormularStatus {
  if (archiviert) return "stillgelegt";
  return veroeffentlichteVersion === null ? "in_entwicklung" : "veroeffentlicht";
}

/**
 * Feldschluessel aus einer Beschriftung: "Wie war die Nacht?" -> "wie_war_die_nacht".
 * Kollidiert er mit einem vorhandenen, wird hochgezaehlt.
 */
export function schluesselAusBeschriftung(beschriftung: string, vorhanden: Set<string>): string {
  const basis =
    beschriftung
      .toLowerCase()
      .replace(/ä/g, "ae")
      .replace(/ö/g, "oe")
      .replace(/ü/g, "ue")
      .replace(/ß/g, "ss")
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .replace(/^[0-9_]+/, "")
      .slice(0, 50) || "feld";
  let s = basis;
  for (let i = 2; vorhanden.has(s); i++) s = `${basis}_${i}`;
  return s;
}

/**
 * Was eine neue Version gegenueber allen frueher veroeffentlichten nicht darf
 * (Konzept Protokolle 7.3): Ein einmal veroeffentlichter Feldschluessel behaelt
 * seine Speicherform (sonst stuende in derselben Auswertungsspalte mal true,
 * mal "teilweise"), und eine benutzte Option wird nie geloescht, nur
 * ausgeblendet (sonst verlieren alte Protokolle ihre Beschriftung).
 * Gilt im Editor als Hinweis und auf dem Server als harte Pruefung.
 */
export function pruefeVeroeffentlichung(neu: FormularDefinition, frueher: FormularDefinition[]): string[] {
  const fehler = pruefeDefinition(neu);
  const bausteine = alleBausteine(neu);
  if (!bausteine.some(speichernderBaustein)) fehler.push("Das Formular hat noch kein Feld, das etwas speichert.");
  const neuNach = new Map(bausteine.map((b) => [b.schluessel, b]));
  const gemeldet = new Set<string>();
  for (const alt of frueher) {
    for (const a of alleBausteine(alt)) {
      const n = neuNach.get(a.schluessel);
      if (!n) continue;
      const dtAlt = datentypVon(a.typ);
      const dtNeu = datentypVon(n.typ);
      if (dtAlt !== null && dtAlt !== dtNeu && !gemeldet.has(a.schluessel)) {
        gemeldet.add(a.schluessel);
        fehler.push(
          `„${n.beschriftung || n.schluessel}“ war früher ein Feld vom Typ ${BAUSTEIN_LABEL[a.typ]}. Bitte ein neues Feld anlegen, statt den Typ zu ändern.`
        );
      }
      if ((a.typ === "auswahl" || a.typ === "mehrfachauswahl") && (n.typ === "auswahl" || n.typ === "mehrfachauswahl")) {
        for (const o of a.optionen) {
          if (!n.optionen.some((x) => x.wert === o.wert) && !gemeldet.has(`${a.schluessel}:${o.wert}`)) {
            gemeldet.add(`${a.schluessel}:${o.wert}`);
            fehler.push(`„${n.beschriftung}“: Die Option „${o.label}“ wurde schon benutzt. Bitte ausblenden statt löschen.`);
          }
        }
      }
    }
  }
  return fehler;
}

export interface FormularAenderung {
  art: "neu" | "geaendert" | "ausgeblendet" | "entfernt";
  text: string;
}

/** "Was ist neu gegenueber Version n" -- Pflichtblick vor dem Veroeffentlichen. */
export function formularVergleich(alt: FormularDefinition | null, neu: FormularDefinition): FormularAenderung[] {
  const altNach = new Map(alt ? alleBausteine(alt).map((b) => [b.schluessel, b]) : []);
  const neuNach = new Map(alleBausteine(neu).map((b) => [b.schluessel, b]));
  const out: FormularAenderung[] = [];
  const name = (b: Baustein) => b.beschriftung || BAUSTEIN_LABEL[b.typ];
  for (const n of neuNach.values()) {
    const a = altNach.get(n.schluessel);
    if (!a) {
      out.push({ art: "neu", text: `${BAUSTEIN_LABEL[n.typ]} „${name(n)}“` });
      continue;
    }
    if (a.beschriftung !== n.beschriftung) out.push({ art: "geaendert", text: `Beschriftung „${a.beschriftung}“ → „${n.beschriftung}“` });
    if (a.typ !== n.typ) out.push({ art: "geaendert", text: `„${name(n)}“: ${BAUSTEIN_LABEL[a.typ]} → ${BAUSTEIN_LABEL[n.typ]}` });
    const pa = "pflicht" in a ? a.pflicht : undefined;
    const pn = "pflicht" in n ? n.pflicht : undefined;
    if (JSON.stringify(pa ?? false) !== JSON.stringify(pn ?? false)) out.push({ art: "geaendert", text: `„${name(n)}“: Pflicht geändert` });
    if (JSON.stringify(a.sichtbarWenn ?? null) !== JSON.stringify(n.sichtbarWenn ?? null)) {
      out.push({ art: "geaendert", text: `„${name(n)}“: Sichtbarkeit geändert` });
    }
    if (beschriftungSichtbar(a) !== beschriftungSichtbar(n)) {
      const was = n.typ === "abschnitt" ? "Überschrift" : "Beschriftung";
      out.push({ art: "geaendert", text: `„${name(n)}“: ${was} ${beschriftungSichtbar(n) ? "wird wieder angezeigt" : "ausgeblendet"}` });
    }
    if ((a.breite ?? "ganz") !== (n.breite ?? "ganz")) {
      out.push({ art: "geaendert", text: `„${name(n)}“: Breite ${BAUSTEIN_BREITE_LABEL[a.breite ?? "ganz"]} → ${BAUSTEIN_BREITE_LABEL[n.breite ?? "ganz"]}` });
    }
    if (ausrichtungVon(a) !== ausrichtungVon(n)) {
      out.push({ art: "geaendert", text: `„${name(n)}“: Ausrichtung ${BAUSTEIN_AUSRICHTUNG_LABEL[ausrichtungVon(a)]} → ${BAUSTEIN_AUSRICHTUNG_LABEL[ausrichtungVon(n)]}` });
    }
    if ((a.typ === "auswahl" || a.typ === "mehrfachauswahl") && (n.typ === "auswahl" || n.typ === "mehrfachauswahl")) {
      for (const o of n.optionen) {
        const ao = a.optionen.find((x) => x.wert === o.wert);
        if (!ao) out.push({ art: "neu", text: `„${name(n)}“: Option „${o.label}“` });
        else if (o.ausgeblendet && !ao.ausgeblendet) out.push({ art: "ausgeblendet", text: `„${name(n)}“: Option „${o.label}“ (alte Protokolle behalten sie)` });
        else if (ao.label !== o.label) out.push({ art: "geaendert", text: `„${name(n)}“: Option „${ao.label}“ → „${o.label}“` });
      }
    }
    const rest = (b: Baustein) => {
      const { beschriftung: _b, sichtbarWenn: _s, kinder: _k, optionen: _o, pflicht: _p, ausrichtung: _a, beschriftungZeigen: _z, breite: _w, ...r } = b as unknown as Record<string, unknown>;
      return JSON.stringify(r);
    };
    if (a.typ === n.typ && rest(a) !== rest(n)) out.push({ art: "geaendert", text: `„${name(n)}“: Einstellungen geändert` });
  }
  for (const a of altNach.values()) {
    if (!neuNach.has(a.schluessel)) out.push({ art: "entfernt", text: `${BAUSTEIN_LABEL[a.typ]} „${name(a)}“ (alte Protokolle behalten den Wert)` });
  }
  return out;
}

const OP_SATZ: Record<BedingungOperator, string> = {
  ist: "ist",
  ist_nicht: "ist nicht",
  eine_von: "ist eine von",
  enthaelt: "enthält",
  leer: "ist leer",
  nicht_leer: "ist ausgefüllt",
  groesser: "ist größer als",
  kleiner: "ist kleiner als",
  mindestens: "ist mindestens",
  hoechstens: "ist höchstens",
};

/** Eine Bedingung als lesbarer Satz: "Polizei gerufen ist Ja und Vorfall ist ausgefüllt". */
export function bedingungAlsSatz(def: FormularDefinition, b: Bedingung): string {
  if ("alle" in b) return b.alle.map((x) => bedingungAlsSatz(def, x)).join(" und ");
  if ("eine" in b) return b.eine.map((x) => bedingungAlsSatz(def, x)).join(" oder ");
  const feld = alleBausteine(def).find((x) => x.schluessel === b.feld);
  const name = feld?.beschriftung || b.feld;
  if (b.op === "leer" || b.op === "nicht_leer") return `${name} ${OP_SATZ[b.op]}`;
  const wertText = (w: unknown): string => {
    if (typeof w === "boolean") return w ? "Ja" : "Nein";
    if (feld && (feld.typ === "auswahl" || feld.typ === "mehrfachauswahl")) {
      return feld.optionen.find((o) => o.wert === w)?.label ?? String(w);
    }
    return String(w);
  };
  const w = Array.isArray(b.wert) ? b.wert.map(wertText).join(", ") : wertText(b.wert);
  return `${name} ${OP_SATZ[b.op]} ${w}`;
}

// ---------------------------------------------------------------------------
// Verlauf der Klientenakte (Migration 0078, Konzept chronik/konzept-chronik.md)
// ---------------------------------------------------------------------------

/** Von Hand erfasste Eintraege. Alles mit Formular ist Dokumentation, nicht Verlauf. */
export type KlientEintragArt = "notiz" | "telefonat" | "gespraech" | "entscheidung";

export const KLIENT_EINTRAG_ART_LABEL: Record<KlientEintragArt, string> = {
  notiz: "Notiz",
  telefonat: "Telefonat",
  gespraech: "Gespräch",
  entscheidung: "Entscheidung",
};

export type GespraechArt = "team" | "hilfeplan" | "klient" | "angehoerige" | "schule" | "amt" | "sonstiges";

export const GESPRAECH_ART_LABEL: Record<GespraechArt, string> = {
  team: "Teamgespräch",
  hilfeplan: "Hilfeplangespräch",
  klient: "Gespräch mit Klient:in",
  angehoerige: "Gespräch mit Angehörigen",
  schule: "Gespräch mit Schule/Ausbildung",
  amt: "Gespräch mit dem Amt",
  sonstiges: "Sonstiges Gespräch",
};

export type TelefonatRichtung = "eingehend" | "ausgehend";

export interface KlientEintragDto {
  id: string;
  klientId: string;
  art: KlientEintragArt;
  zeitpunkt: string;
  text: string;
  gegenueber: string | null;
  richtung: TelefonatRichtung | null;
  dauerMinuten: number | null;
  gespraechArt: GespraechArt | null;
  ergebnis: string | null;
  entschiedenVonId: string | null;
  entschiedenVonName: string | null;
  wiedervorlageAm: string | null;
  naechsterSchritt: string | null;
  teilnehmende: { id: string; name: string }[];
  autorName: string | null;
  erstelltAm: string;
  anzahlKorrekturen: number;
  /** Darf die angemeldete Person den Text jetzt korrigieren? */
  korrigierbar: boolean;
  /** Muss sie dabei einen Grund nennen (nach 24 Stunden oder fremder Eintrag)? */
  korrekturBrauchtGrund: boolean;
  aufgabe: { id: string; faelligAm: string | null; erledigt: boolean } | null;
}

export interface KlientEintragAnlegenDto {
  art: KlientEintragArt;
  /** ISO-Zeitpunkt; ohne Angabe: jetzt. */
  zeitpunkt?: string;
  text: string;
  gegenueber?: string;
  richtung?: TelefonatRichtung;
  dauerMinuten?: number;
  gespraechArt?: GespraechArt;
  teilnehmendeIds?: string[];
  ergebnis?: string;
  entschiedenVonId?: string;
  wiedervorlageAm?: string;
  naechsterSchritt?: string;
  /** Legt aus dem naechsten Schritt eine Aufgabe fuer die anlegende Person an. */
  aufgabeFaelligAm?: string;
}

export interface KlientEintragAenderungDto {
  id: string;
  geaendertAm: string;
  geaendertVonName: string | null;
  textAlt: string;
  textNeu: string;
  grund: string | null;
}

/**
 * Herkunft einer Zeile im Verlauf. Die vier Eintragsarten sind gespeichert,
 * alle anderen werden beim Lesen aus ihren Quelltabellen abgeleitet.
 */
export type VerlaufQuelle = KlientEintragArt | "tagesbericht" | "protokoll" | "belegung" | "kostenuebernahme" | "hilfeplan" | "akte";

/** Die Filter-Chips im Verlauf. */
export type VerlaufFilter = KlientEintragArt | "dokumentation" | "automatisch";

export const VERLAUF_FILTER_LABEL: Record<VerlaufFilter, string> = {
  notiz: "Notizen",
  telefonat: "Telefonate",
  gespraech: "Gespräche",
  entscheidung: "Entscheidungen",
  dokumentation: "Dokumentation",
  automatisch: "Automatisch",
};

export function verlaufFilterVon(quelle: VerlaufQuelle): VerlaufFilter {
  if (quelle === "tagesbericht" || quelle === "protokoll") return "dokumentation";
  if (quelle === "notiz" || quelle === "telefonat" || quelle === "gespraech" || quelle === "entscheidung") return quelle;
  return "automatisch";
}

export interface VerlaufZeileDto {
  /** Stabil je Zeile: "<quelle>:<id>[:<teil>]". */
  schluessel: string;
  quelle: VerlaufQuelle;
  /** ISO-Zeitpunkt; bei ganztaegig nur das Datum relevant. */
  zeitpunkt: string;
  ganztaegig: boolean;
  titel: string;
  text: string | null;
  autorName: string | null;
  /** Zeigt auf den Tagesbericht bzw. das Protokoll, wenn quelle eine Dokumentation ist. */
  bezugId: string | null;
  eintrag: KlientEintragDto | null;
}

export interface VerlaufWiedervorlageDto {
  schluessel: string;
  datum: string | null;
  titel: string;
  herkunft: "entscheidung" | "aufgabe";
  eintragId: string;
}

export interface VerlaufRechteDto {
  ansehen: boolean;
  anlegen: boolean;
  entscheidungenAnlegen: boolean;
  korrigierenFremde: boolean;
}

export interface VerlaufDto {
  zeilen: VerlaufZeileDto[];
  wiedervorlagen: VerlaufWiedervorlageDto[];
  /** true, wenn mehr Zeilen existieren als geliefert (Obergrenze). */
  gekuerzt: boolean;
}

// ---------------------------------------------------------------------------
// PDF-Exporte je Formular (Migration 0082, Konzept formular-pdf Fassung 2)
// ---------------------------------------------------------------------------

/**
 * Grundform der Seite. "akte": kompakter Kopf, Titel, Felder -- fuer die
 * Ablage. "brief": DIN 5008 Form B mit Ruecksendezeile, Anschriftfeld fuer
 * den Fensterumschlag und Infospalte rechts (wie der "Briefkopf fuer BEW").
 * Die Geometrie der Bereiche ist fest in mm; einstellbar ist, was darin
 * steht. Freies Verschieben mit der Maus gibt es bewusst nicht: sonst
 * passen Fensterumschlag und Seitenumbruch nicht mehr zusammen.
 */
export type PdfVorlage = "akte" | "brief" | "frei";
export type PdfZielgruppe = "intern" | "extern";
export type PdfSchrift = "nunito" | "liberation-sans" | "liberation-serif";
export type PdfFeldstil = "liste" | "kaesten" | "kompakt";
export type PdfLeereFelder = "ausblenden" | "strich" | "platz";
export type PdfUeberschriften = "farbig" | "schwarz" | "balken" | "keine";
export type PdfLogoPosition = "links" | "mitte" | "rechts";

export const PDF_VORLAGE_LABEL: Record<PdfVorlage, string> = {
  akte: "Akte (kompakter Kopf)",
  brief: "Brief nach DIN 5008 (Anschriftfeld, Infospalte)",
  frei: "Frei gestaltet (Designer mit Millimeterraster)",
};
export const PDF_ZIELGRUPPE_LABEL: Record<PdfZielgruppe, string> = { intern: "intern", extern: "extern" };
export const PDF_SCHRIFT_LABEL: Record<PdfSchrift, { name: string; hinweis: string }> = {
  nunito: { name: "Nunito Sans", hinweis: "wie Zimmerakte" },
  "liberation-sans": { name: "Liberation Sans", hinweis: "gleiche Maße wie Arial" },
  "liberation-serif": { name: "Liberation Serif", hinweis: "gleiche Maße wie Times New Roman" },
};
export const PDF_FELDSTIL_LABEL: Record<PdfFeldstil, { name: string; hinweis: string }> = {
  liste: { name: "Liste mit Linien", hinweis: "Beschriftung links, Wert rechts. Gut für Berichte und Akte." },
  kaesten: { name: "Kästchen wie ein Papierformular", hinweis: "Jedes Feld in einem Rahmen, kurze Felder nebeneinander." },
  kompakt: { name: "Kompakt in zwei Spalten", hinweis: "Kurze Felder nebeneinander, lange über die ganze Breite. Spart Seiten." },
};
export const PDF_LEERE_FELDER_LABEL: Record<PdfLeereFelder, string> = {
  ausblenden: "ausblenden",
  strich: "mit „–“ zeigen",
  platz: "Platz zum Ausfüllen",
};
export const PDF_UEBERSCHRIFTEN_LABEL: Record<PdfUeberschriften, string> = {
  farbig: "Großbuchstaben farbig",
  schwarz: "fett schwarz",
  balken: "mit Farbbalken",
  keine: "keine Überschriften",
};

/** Kleinste Schrift im PDF (Fußzeile). Darunter wird es auf Papier und in Kopien unlesbar. */
export const PDF_MIN_SCHRIFTGROESSE = 7;

export interface PdfGestaltung {
  vorlage: PdfVorlage;
  /** "alle" = alle sichtbaren Felder; sonst Auswahl per Feldschluessel (Reihenfolge wie im Formular). */
  felder: "alle" | string[];
  /** Akte: Ueberschrift. Brief: Betreff. Platzhalter erlaubt. */
  titel: string;
  unterTitel: string;
  /** Nur Brief; "" = keine. */
  anrede: string;
  einleitung: string;
  gruss: string;
  unterschrift: "linie" | "name" | "keine";
  logoPosition: PdfLogoPosition;
  /** mm */
  logoHoehe: number;
  /** Text neben dem Logo, z. B. "**{traeger.name}**". */
  textNebenLogo: string;
  trennstrich: boolean;
  /** Akte: Block rechts oben (Standort). */
  textRechts: string;
  /** Brief: Zeile ueber dem Anschriftfeld; "" = aus. */
  ruecksendezeile: string;
  anschriftfeld: boolean;
  /** Brief: rechtsbuendig ueber dem Betreff; "" = aus. */
  datumszeile: string;
  /** Brief: Spalte rechts auf der ersten Seite; "" = aus. Leerzeile = Absatz, **Zeile** = fett. */
  infospalte: string;
  fusszeileLinks: string;
  fusszeileRechts: string;
  /** mm; Logo auf Folgeseiten. */
  folgeseitenLogoHoehe: number;
  schrift: PdfSchrift;
  groesseText: number;
  groesseUeberschrift: number;
  groesseFuss: number;
  /** "#rrggbb" oder null = Traegerfarbe. Linien exakt, Ueberschriften druckfest abgedunkelt. */
  farbe: string | null;
  feldstil: PdfFeldstil;
  leereFelder: PdfLeereFelder;
  ueberschriften: PdfUeberschriften;
  jaNein: "wort" | "kreuz";
  /**
   * Abweichung vom Formular je Export: Feld- bzw. Abschnittsschluessel ->
   * Beschriftung/Ueberschrift zeigen ja/nein. Fehlt ein Schluessel, gilt das
   * Formular (beschriftungZeigen). So kann der Bericht ans Amt ohne die
   * Ueberschrift "Besuch" auskommen, waehrend sie beim Ausfuellen bleibt.
   */
  beschriftungen: Record<string, boolean>;
  /**
   * Reihenfolge der obersten Abschnitte in diesem Export (Konzept
   * formular-editor-neu, Frage 3): Abschnittsschluessel. Leer = wie im
   * Formular. Felder innerhalb eines Abschnitts bleiben in Formular-Reihenfolge;
   * wer mehr will, gestaltet frei.
   */
  reihenfolge: string[];
  /** Nur Grundform "frei": die Bausteine aus dem Designer. Bei akte/brief ungenutzt, aber immer vorhanden. */
  frei: PdfFrei;
}

// --- Grundform "frei" (Konzept pdf-designer, 21.11.2026) -------------------

/**
 * Bausteine des freien Designers. Alles in mm, Ursprung oben links (wie im
 * Designer und auf dem Lineal), erst der Renderer rechnet in PDF-Punkte um.
 *
 * Bewusst KEINE freie Farbe je Baustein: Text kennt nur Schwarz, Grau und die
 * Traegerfarbe in der festen, druckfesten Helligkeit (druckUeberschriftFarbe).
 * Damit bleibt der Kontrast auf Papier konstruktiv gesichert -- Regel 7.
 */
export type PdfFreiArt = "feld" | "ankreuz" | "text" | "logo" | "linie" | "flaeche" | "unterschrift" | "anschrift" | "fluss";
export type PdfFreiTextfarbe = "schwarz" | "grau" | "akzent";
export type PdfFreiFlaechenfarbe = "akzent" | "akzent-hell" | "grau-hell";
export type PdfFreiAusrichtung = "links" | "mitte" | "rechts";
export type PdfFreiRahmen = "keiner" | "unten" | "kasten";
export type PdfFreiBeschriftung = "darueber" | "links" | "keine";
export type PdfFreiSeitenart = "erste" | "folge";
export type PdfFreiHilfslinien = "din5008b" | "din5008a" | "keine";

export interface PdfFreiBaustein {
  /** Kurz, nur [a-z0-9]; wird im Pruefbericht zurueckgegeben. */
  id: string;
  art: PdfFreiArt;
  x: number;
  y: number;
  b: number;
  h: number;
  /** feld/ankreuz: Feldschluessel des Formulars. unterschrift: Schluessel des Unterschriften-Bausteins ("" = Absender:in). */
  feld: string;
  /** Nur unterschrift: Platz-Kennung im Unterschriften-Baustein; "" = Absender:in des Exports (wie vor 0087). */
  platz: string;
  /** text: mit Platzhaltern, "**Zeile**" = fett. */
  text: string;
  pt: number;
  fett: boolean;
  ausrichtung: PdfFreiAusrichtung;
  /** Text und Linien. */
  farbe: PdfFreiTextfarbe;
  flaeche: PdfFreiFlaechenfarbe;
  rahmen: PdfFreiRahmen;
  beschriftung: PdfFreiBeschriftung;
  /** Linienstaerke in pt (Linie, Rahmen). */
  staerke: number;
  /** Im Designer gegen Verschieben gesperrt; fuer das PDF ohne Bedeutung. */
  gesperrt: boolean;
}

export interface PdfFrei {
  /** Rasterweite im Designer in mm. */
  raster: number;
  hilfslinien: PdfFreiHilfslinien;
  erste: PdfFreiBaustein[];
  folge: PdfFreiBaustein[];
}

export const PDF_FREI_SEITE = { b: 210, h: 297 } as const;
export const PDF_FREI_RASTER = [0.5, 1, 2, 5] as const;
export const PDF_FREI_MAX_BAUSTEINE = 300;
/** Bis hierhin wird ein zu langer Text verkleinert, danach geht der Rest in den Anhang "Fortsetzung". */
export const PDF_FREI_MIN_PT = PDF_MIN_SCHRIFTGROESSE;

export const PDF_FREI_ART_LABEL: Record<PdfFreiArt, string> = {
  feld: "Feld",
  ankreuz: "Ankreuzfeld",
  text: "Text",
  logo: "Logo",
  linie: "Linie",
  flaeche: "Fläche",
  unterschrift: "Unterschrift",
  anschrift: "Anschriftfeld",
  fluss: "Fließbereich",
};

/** Umschlagfenster nach DIN 5008 (mm, von oben links), inkl. Zusatz- und Vermerkzone. */
export const PDF_FREI_FENSTER: Record<Exclude<PdfFreiHilfslinien, "keine">, { x: number; y: number; b: number; h: number }> = {
  din5008b: { x: 20, y: 45, b: 85, h: 45 },
  din5008a: { x: 20, y: 27, b: 85, h: 45 },
};
/** Falz- und Lochmarken (mm von oben). */
export const PDF_FREI_MARKEN: Record<Exclude<PdfFreiHilfslinien, "keine">, number[]> = {
  din5008b: [105, 148.5, 210],
  din5008a: [87, 148.5, 192],
};
/** Rand, den die meisten Bürodrucker nicht bedrucken. Bausteine darin werden gewarnt, nicht verboten. */
export const PDF_FREI_DRUCKRAND = 5;

const PDF_FREI_BAUSTEIN_VORGABE: Omit<PdfFreiBaustein, "id" | "art" | "x" | "y" | "b" | "h"> = {
  feld: "",
  platz: "",
  text: "",
  pt: 9,
  fett: false,
  ausrichtung: "links",
  farbe: "schwarz",
  flaeche: "akzent-hell",
  rahmen: "keiner",
  beschriftung: "darueber",
  staerke: 0.5,
  gesperrt: false,
};

/** Neuer Baustein mit Vorgaben; was fehlt, wird ergaenzt. */
export function pdfFreiBaustein(teil: Partial<PdfFreiBaustein> & Pick<PdfFreiBaustein, "id" | "art" | "x" | "y" | "b" | "h">): PdfFreiBaustein {
  return { ...PDF_FREI_BAUSTEIN_VORGABE, ...teil };
}

const halbMm = (n: number) => Math.round(n * 2) / 2;

/**
 * Gespeicherte Bausteine robust lesen (alte Version, Handarbeit): was nicht
 * passt, faellt auf die Vorgabe zurueck oder wird verworfen. Geometrie wird
 * auf 0,5 mm gerundet und in die Seite gezwungen -- ein Baustein ausserhalb
 * des Blatts kann so gar nicht erst entstehen.
 */
export function pdfFreiMitVorgaben(roh: unknown): PdfFrei {
  const r = (roh && typeof roh === "object" ? roh : {}) as Record<string, unknown>;
  const raster = PDF_FREI_RASTER.includes(r.raster as (typeof PDF_FREI_RASTER)[number]) ? (r.raster as number) : 1;
  const hilfslinien: PdfFreiHilfslinien = r.hilfslinien === "din5008a" || r.hilfslinien === "keine" ? r.hilfslinien : "din5008b";
  const liste = (x: unknown): PdfFreiBaustein[] => {
    if (!Array.isArray(x)) return [];
    const out: PdfFreiBaustein[] = [];
    let fluss = false;
    for (const e of x.slice(0, PDF_FREI_MAX_BAUSTEINE)) {
      if (!e || typeof e !== "object") continue;
      const o = e as Record<string, unknown>;
      if (typeof o.id !== "string" || !/^[a-z0-9]{1,24}$/.test(o.id)) continue;
      if (typeof o.art !== "string" || !(o.art in PDF_FREI_ART_LABEL)) continue;
      if (o.art === "fluss") {
        if (fluss) continue;
        fluss = true;
      }
      const zahl = (v: unknown, min: number, max: number, vorgabe: number) =>
        typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : vorgabe;
      const b = halbMm(zahl(o.b, 0.5, PDF_FREI_SEITE.b, 40));
      const h = halbMm(zahl(o.h, 0.5, PDF_FREI_SEITE.h, 10));
      const v = PDF_FREI_BAUSTEIN_VORGABE;
      const aus = <T extends string>(w: unknown, erlaubt: readonly T[], vorgabe: T): T => (erlaubt.includes(w as T) ? (w as T) : vorgabe);
      out.push({
        id: o.id,
        art: o.art as PdfFreiArt,
        x: halbMm(zahl(o.x, 0, PDF_FREI_SEITE.b - b, 0)),
        y: halbMm(zahl(o.y, 0, PDF_FREI_SEITE.h - h, 0)),
        b,
        h,
        feld: typeof o.feld === "string" && /^[a-z][a-z0-9_]{0,62}$/.test(o.feld) ? o.feld : "",
        platz: o.art === "unterschrift" && typeof o.platz === "string" && UNTERSCHRIFT_PLATZ_RE.test(o.platz) ? o.platz : "",
        text: typeof o.text === "string" ? o.text.slice(0, 4000) : "",
        pt: Math.round(zahl(o.pt, PDF_FREI_MIN_PT, 36, v.pt) * 2) / 2,
        fett: typeof o.fett === "boolean" ? o.fett : v.fett,
        ausrichtung: aus(o.ausrichtung, ["links", "mitte", "rechts"] as const, v.ausrichtung),
        farbe: aus(o.farbe, ["schwarz", "grau", "akzent"] as const, v.farbe),
        flaeche: aus(o.flaeche, ["akzent", "akzent-hell", "grau-hell"] as const, v.flaeche),
        rahmen: aus(o.rahmen, ["keiner", "unten", "kasten"] as const, v.rahmen),
        beschriftung: aus(o.beschriftung, ["darueber", "links", "keine"] as const, v.beschriftung),
        staerke: Math.round(zahl(o.staerke, 0.25, 4, v.staerke) * 4) / 4,
        gesperrt: typeof o.gesperrt === "boolean" ? o.gesperrt : false,
      });
    }
    return out;
  };
  return { raster, hilfslinien, erste: liste(r.erste), folge: liste(r.folge) };
}

/** Ein leeres Blatt: nur ein Fliessbereich ueber die ganze Seite, dazu Seitenzahl. */
export function pdfFreiLeer(): PdfFrei {
  return {
    raster: 1,
    hilfslinien: "din5008b",
    erste: [
      pdfFreiBaustein({ id: "titel", art: "text", x: 20, y: 20, b: 170, h: 14, text: "**{formular.name}**\n{klient.name} · {protokoll.datum}", pt: 12 }),
      pdfFreiBaustein({ id: "fluss", art: "fluss", x: 20, y: 40, b: 170, h: 237 }),
      pdfFreiBaustein({ id: "seite", art: "text", x: 150, y: 282, b: 40, h: 5, text: "Seite {seite} von {seiten}", pt: 7, farbe: "grau", ausrichtung: "rechts" }),
    ],
    folge: [
      pdfFreiBaustein({ id: "fluss", art: "fluss", x: 20, y: 20, b: 170, h: 257 }),
      pdfFreiBaustein({ id: "seite", art: "text", x: 150, y: 282, b: 40, h: 5, text: "Seite {seite} von {seiten}", pt: 7, farbe: "grau", ausrichtung: "rechts" }),
    ],
  };
}

/**
 * "Aus der bisherigen Gestaltung uebernehmen": eine Akte- oder Brief-
 * Gestaltung in einzelne Bausteine zerlegen, damit niemand die DIN-5008-
 * Vorlage von Hand nachbauen muss. Die Masse entsprechen dem festen Renderer
 * (Brief: Ruecksendezeile 49 mm, Anschrift ab 52 mm, Infospalte ab 154 mm).
 * Die Lage ist danach eine Naeherung, kein Pixelvergleich -- der Logo-Text
 * steht z. B. als eigener Textbaustein neben dem Logo.
 */
export function pdfFreiAusGestaltung(g: PdfGestaltung): PdfFrei {
  const e: PdfFreiBaustein[] = [];
  const f: PdfFreiBaustein[] = [];
  const fussPt = g.groesseFuss;
  const brief = g.vorlage === "brief";
  const kopfY = brief ? 10 : 12;
  // Seitenverhaeltnis des Logos kennt diese Funktion nicht; 2,5 : 1 passt
  // zu den ueblichen Wort-Bild-Marken. Der Renderer passt das Logo ohnehin
  // in den Kasten ein, ohne es zu verzerren.
  const logoB = Math.round(g.logoHoehe * 2.5);
  const textB = 70;
  const gruppeB = logoB + (g.textNebenLogo.trim() ? 4 + textB : 0);
  const gruppeX = g.logoPosition === "rechts" ? (brief ? 200 : 188) - gruppeB : g.logoPosition === "mitte" ? (210 - gruppeB) / 2 : 22;
  const kopf = (liste: PdfFreiBaustein[], hoehe: number, pre: string) => {
    if (hoehe <= 0) return;
    const b = Math.round(hoehe * 2.5);
    // Logo buendig zur Textgruppe: bei "rechts" steht es rechts im Kasten.
    liste.push(pdfFreiBaustein({ id: `${pre}logo`, art: "logo", x: halbMm(gruppeX + logoB - b), y: kopfY, b, h: hoehe, ausrichtung: "rechts" }));
    if (g.textNebenLogo.trim()) {
      liste.push(
        pdfFreiBaustein({ id: `${pre}kopf`, art: "text", x: halbMm(gruppeX + logoB + 4), y: kopfY, b: textB, h: Math.max(hoehe, 8), text: g.textNebenLogo, pt: hoehe >= 11 ? 10 : 8.5 })
      );
    }
  };
  kopf(e, g.logoHoehe, "");
  kopf(f, g.folgeseitenLogoHoehe, "f");
  let flussOben = 40;
  if (brief) {
    if (g.ruecksendezeile.trim()) e.push(pdfFreiBaustein({ id: "ruecksende", art: "text", x: 22, y: 45.5, b: 85, h: 4, text: g.ruecksendezeile, pt: 7, rahmen: "keiner" }));
    if (g.anschriftfeld) e.push(pdfFreiBaustein({ id: "anschrift", art: "anschrift", x: 22, y: 52, b: 83, h: 30, pt: 10 }));
    if (g.infospalte.trim()) e.push(pdfFreiBaustein({ id: "infospalte", art: "text", x: 154, y: 50, b: 46, h: 120, text: g.infospalte, pt: Math.max(7.5, fussPt) }));
    if (g.datumszeile.trim()) e.push(pdfFreiBaustein({ id: "datum", art: "text", x: 98, y: 93, b: 50, h: 5, text: g.datumszeile, pt: g.groesseText, ausrichtung: "rechts" }));
    const betreff = [g.titel.trim() ? `**${g.titel.trim()}**` : "", g.unterTitel.trim()].filter(Boolean).join("\n");
    if (betreff) e.push(pdfFreiBaustein({ id: "betreff", art: "text", x: 22, y: 102, b: 126, h: 10, text: betreff, pt: g.groesseText }));
    flussOben = 116;
    e.push(pdfFreiBaustein({ id: "fluss", art: "fluss", x: 22, y: flussOben, b: 126, h: 287 - 22 - flussOben + 10 }));
  } else {
    if (g.textRechts.trim() && g.logoPosition !== "rechts") {
      e.push(pdfFreiBaustein({ id: "rechts", art: "text", x: 128, y: 11, b: 60, h: 14, text: g.textRechts, pt: 7.5, farbe: "grau", ausrichtung: "rechts" }));
    }
    const titel = [g.titel.trim() ? `**${g.titel.trim()}**` : "", g.unterTitel.trim()].filter(Boolean).join("\n");
    if (titel) e.push(pdfFreiBaustein({ id: "titel", art: "text", x: 22, y: 28, b: 166, h: 12, text: titel, pt: g.groesseUeberschrift }));
    e.push(pdfFreiBaustein({ id: "titellinie", art: "flaeche", x: 22, y: 41, b: 166, h: 0.5, flaeche: "akzent" }));
    flussOben = 45;
    e.push(pdfFreiBaustein({ id: "fluss", art: "fluss", x: 22, y: flussOben, b: 166, h: 275 - flussOben }));
  }
  const fussZ = (liste: PdfFreiBaustein[], pre: string) => {
    if (g.fusszeileLinks.trim() || g.fusszeileRechts.trim()) liste.push(pdfFreiBaustein({ id: `${pre}fusslinie`, art: "linie", x: 22, y: 283, b: 166, h: 0.5, staerke: 0.4, farbe: "grau" }));
    if (g.fusszeileLinks.trim()) liste.push(pdfFreiBaustein({ id: `${pre}fussl`, art: "text", x: 22, y: 284, b: 130, h: 5, text: g.fusszeileLinks, pt: fussPt, farbe: "grau" }));
    if (g.fusszeileRechts.trim()) liste.push(pdfFreiBaustein({ id: `${pre}fussr`, art: "text", x: 153, y: 284, b: 35, h: 5, text: g.fusszeileRechts, pt: fussPt, farbe: "grau", ausrichtung: "rechts" }));
  };
  fussZ(e, "");
  const folgeOben = g.folgeseitenLogoHoehe > 0 ? kopfY + g.folgeseitenLogoHoehe + 6 : 20;
  f.push(pdfFreiBaustein({ id: "ffluss", art: "fluss", x: 22, y: folgeOben, b: 166, h: 275 - folgeOben }));
  fussZ(f, "f");
  return { raster: 1, hilfslinien: brief ? "din5008b" : "keine", erste: e, folge: f };
}

/** Hat der Export ein Anschriftfeld, fuer das beim Erzeugen ein Empfaenger gebraucht wird? */
export function pdfMitAnschriftfeld(g: PdfGestaltung): boolean {
  if (g.vorlage === "brief") return g.anschriftfeld;
  if (g.vorlage === "frei") return g.frei.erste.some((x) => x.art === "anschrift") || g.frei.folge.some((x) => x.art === "anschrift");
  return false;
}

const PDF_GEMEINSAM = {
  felder: "alle" as const,
  folgeseitenLogoHoehe: 9,
  groesseFuss: 7,
  farbe: null,
  feldstil: "liste" as const,
  ueberschriften: "farbig" as const,
  jaNein: "wort" as const,
  beschriftungen: {},
  reihenfolge: [] as string[],
  frei: { raster: 1, hilfslinien: "din5008b" as const, erste: [], folge: [] },
};

/**
 * Oberste Bausteine in der Export-Reihenfolge. Genannte Abschnitte tauschen
 * nur untereinander die Plaetze; alles andere (lose Felder, Abschnitte, die
 * erst nach dem Speichern dazukamen) bleibt, wo es im Formular steht. So
 * landet ein neuer Abschnitt nie still am Ende eines alten Exports.
 */
export function pdfReihenfolge<T extends { schluessel: string; typ: string }>(liste: T[], reihenfolge: string[]): T[] {
  if (!reihenfolge.length) return liste;
  const da = new Map(liste.filter((b) => b.typ === "abschnitt").map((b) => [b.schluessel, b]));
  const genannt = [...new Set(reihenfolge)].filter((k) => da.has(k));
  const plaetze = new Set(genannt);
  let i = 0;
  return liste.map((b) => (plaetze.has(b.schluessel) ? da.get(genannt[i++])! : b));
}

/** Zimmerakte-Vorgaben je Grundform. Ein neuer Export und '{}' in der Datenbank bekommen diese Werte. */
export function pdfGestaltungVorgabe(vorlage: PdfVorlage): PdfGestaltung {
  if (vorlage === "frei") {
    return { ...pdfGestaltungVorgabe("akte"), vorlage, frei: pdfFreiLeer() };
  }
  if (vorlage === "brief") {
    return {
      ...PDF_GEMEINSAM,
      vorlage,
      titel: "{formular.name} vom {protokoll.datum}",
      unterTitel: "Klient:in: {klient.name}, geb. {klient.geburtsdatum}",
      anrede: "Sehr geehrte Damen und Herren,",
      einleitung: "",
      gruss: "Mit freundlichen Grüßen",
      unterschrift: "name",
      logoPosition: "rechts",
      logoHoehe: 13,
      textNebenLogo: "**{traeger.name}**",
      trennstrich: true,
      textRechts: "",
      ruecksendezeile: "{traeger.name} · {traeger.hauptsitz}",
      anschriftfeld: true,
      datumszeile: "{ort}, den {datum}",
      infospalte: [
        "**{traeger.name}**",
        "",
        "{standort.name}",
        "{standort.angebotsform}",
        "{standort.strasse}",
        "{standort.plz_ort}",
        "Tel. {standort.telefon}",
        "{standort.email}",
        "{traeger.website}",
        "",
        "**Bearbeitet von**",
        "{benutzer.name}",
        "",
        "**Geschäftsführung**",
        "{traeger.geschaeftsfuehrung}",
        "",
        "**Handelsregister**",
        "{traeger.registergericht}",
        "{traeger.registernummer}",
        "",
        "**Steuernummer**",
        "{traeger.steuernummer}",
        "",
        "**Bankverbindung**",
        "{traeger.bank}",
        "{traeger.iban}",
        "{traeger.bic}",
      ].join("\n"),
      fusszeileLinks: "",
      fusszeileRechts: "Seite {seite}/{seiten}",
      schrift: "liberation-sans",
      groesseText: 10,
      groesseUeberschrift: 11,
      leereFelder: "ausblenden",
    };
  }
  return {
    ...PDF_GEMEINSAM,
    vorlage,
    titel: "{formular.name}",
    unterTitel: "{klient.name} · {protokoll.datum} · Version {formular.version}",
    anrede: "",
    einleitung: "",
    gruss: "",
    unterschrift: "keine",
    logoPosition: "links",
    logoHoehe: 9,
    textNebenLogo: "",
    trennstrich: false,
    textRechts: "**{standort.name}**\n{standort.anschrift}",
    ruecksendezeile: "",
    anschriftfeld: false,
    datumszeile: "",
    infospalte: "",
    fusszeileLinks: "Intern – nicht zur Weitergabe · {formular.name} V{formular.version} · erstellt {datum} von {benutzer.name} · Prüfnr. {pruefnummer}",
    fusszeileRechts: "Seite {seite} von {seiten}",
    schrift: "nunito",
    groesseText: 9.5,
    groesseUeberschrift: 12,
    leereFelder: "strich",
  };
}

/**
 * Womit ein neuer Export beginnt (Konzept formular-editor-neu 4.6). "formblatt"
 * ist keine eigene Grundform, sondern die Akte mit Kaestchen wie auf einem
 * Papierformular -- so braucht der Renderer nichts Neues, und ein Formblatt
 * laesst sich wie jede Akte weiter anpassen.
 */
export type PdfStart = "akte" | "brief" | "formblatt" | "frei";
export const PDF_START_LABEL: Record<PdfStart, { titel: string; text: string }> = {
  akte: { titel: "Akte", text: "Kompakter Kopf, alle Felder. Für die Ablage." },
  brief: { titel: "Brief", text: "Anschriftfeld, Infospalte und Unterschrift nach DIN 5008. Für Ämter und Kostenträger." },
  formblatt: { titel: "Formblatt", text: "Kästchen wie auf einem Papierformular, Ja/Nein zum Ankreuzen." },
  frei: { titel: "Leeres Blatt", text: "Frei gestalten: Felder und Angaben auf dem Millimeterraster platzieren." },
};

export function pdfStartGestaltung(start: PdfStart): PdfGestaltung {
  if (start !== "formblatt") return pdfGestaltungVorgabe(start);
  return { ...pdfGestaltungVorgabe("akte"), feldstil: "kaesten", ueberschriften: "balken", jaNein: "kreuz", leereFelder: "platz", textRechts: "" };
}

/** Wird eine (gefuehrte) Gestaltung als Formblatt gezeigt? Akte mit Kaestchen. */
export function pdfIstFormblatt(g: Pick<PdfGestaltung, "vorlage" | "feldstil">): boolean {
  return g.vorlage === "akte" && g.feldstil === "kaesten";
}

/**
 * Lage eines Bereichs auf Seite 1 (Konzept 4.2 C: das Blatt ist anklickbar).
 * In Punkt, Ursprung oben links, wie das Blatt am Bildschirm. Bereiche:
 * "kopf", "rechtsoben", "ruecksende", "anschrift", "datum", "infospalte",
 * "titel", "untertitel", "anrede", "einleitung", "gruss", "unterschrift",
 * "fuss", "abschnitt:<schluessel>", "feld:<schluessel>".
 */
export interface PdfLage {
  bereich: string;
  x: number;
  y: number;
  b: number;
  h: number;
}
/** A4 in Punkt -- dieselben Masse wie im Renderer. */
export const PDF_SEITE_PT = { b: 595.28, h: 841.89 };

/**
 * Gespeicherte Gestaltung (evtl. aelter oder '{}') auf die volle Form
 * bringen: was fehlt oder nicht passt, kommt aus der Vorgabe der Grundform.
 * Geprueft wird die Form ausfuehrlich beim Speichern (zod im Controller);
 * hier reicht die Typpruefung je Feld, damit eine alte Version immer rendert.
 */
export function pdfGestaltungMitVorgaben(roh: unknown): PdfGestaltung {
  const r = (roh && typeof roh === "object" ? roh : {}) as Record<string, unknown>;
  const vorlage: PdfVorlage = r.vorlage === "brief" || r.vorlage === "frei" ? r.vorlage : "akte";
  const v = pdfGestaltungVorgabe(vorlage);
  const out = { ...v } as Record<string, unknown>;
  for (const [k, vorgabe] of Object.entries(v)) {
    const w = r[k];
    if (w === undefined) continue;
    if (k === "felder") {
      if (w === "alle" || (Array.isArray(w) && w.every((x) => typeof x === "string"))) out[k] = w;
    } else if (k === "frei") {
      out[k] = pdfFreiMitVorgaben(w);
    } else if (k === "beschriftungen") {
      if (w && typeof w === "object" && !Array.isArray(w)) {
        out[k] = Object.fromEntries(Object.entries(w).filter(([s, an]) => SCHLUESSEL_RE.test(s) && typeof an === "boolean"));
      }
    } else if (k === "reihenfolge") {
      if (Array.isArray(w)) out[k] = w.filter((x): x is string => typeof x === "string" && SCHLUESSEL_RE.test(x)).slice(0, 500);
    } else if (k === "farbe") {
      if (w === null || (typeof w === "string" && /^#[0-9a-f]{6}$/i.test(w))) out[k] = w;
    } else if (typeof w === typeof vorgabe) {
      out[k] = w;
    }
  }
  const g = out as unknown as PdfGestaltung;
  if (!(g.schrift in PDF_SCHRIFT_LABEL)) g.schrift = v.schrift;
  if (!(g.feldstil in PDF_FELDSTIL_LABEL)) g.feldstil = v.feldstil;
  if (!(g.leereFelder in PDF_LEERE_FELDER_LABEL)) g.leereFelder = v.leereFelder;
  if (!(g.ueberschriften in PDF_UEBERSCHRIFTEN_LABEL)) g.ueberschriften = v.ueberschriften;
  g.groesseFuss = Math.max(PDF_MIN_SCHRIFTGROESSE, g.groesseFuss);
  g.groesseText = Math.max(PDF_MIN_SCHRIFTGROESSE, g.groesseText);
  return g;
}

/**
 * Zeigt dieser Export die Beschriftung (bei Abschnitten die Ueberschrift)?
 * Erst die Abweichung des Exports, dann das Formular. "Keine Ueberschriften"
 * gilt fuer alle Abschnitte, laesst sich aber je Abschnitt wieder einschalten.
 */
export function pdfBeschriftungZeigen(g: Pick<PdfGestaltung, "beschriftungen" | "ueberschriften">, b: Pick<Baustein, "schluessel" | "typ" | "beschriftungZeigen">): boolean {
  const eigen = g.beschriftungen?.[b.schluessel];
  if (typeof eigen === "boolean") return eigen;
  if (b.typ === "abschnitt" && g.ueberschriften === "keine") return false;
  return beschriftungSichtbar(b);
}

/** Platzhalter fuer Kopf, Infospalte, Fusszeile und Texte. Formularfelder kommen als {feld.<schluessel>} dazu. */
export const PDF_PLATZHALTER: { gruppe: string; schluessel: string; beispiel: string }[] = [
  { gruppe: "Träger", schluessel: "traeger.name", beispiel: "DRK Schöneberg-Wilmersdorf hilft gGmbH" },
  { gruppe: "Träger", schluessel: "traeger.hauptsitz", beispiel: "Kranzer Str. 6/7, 14199 Berlin" },
  { gruppe: "Träger", schluessel: "traeger.telefon", beispiel: "030 1234 567" },
  { gruppe: "Träger", schluessel: "traeger.email", beispiel: "info@beispiel.de" },
  { gruppe: "Träger", schluessel: "traeger.website", beispiel: "www.beispiel.de" },
  { gruppe: "Träger", schluessel: "traeger.geschaeftsfuehrung", beispiel: "Clemens Trautermann" },
  { gruppe: "Träger", schluessel: "traeger.registergericht", beispiel: "Amtsgericht Charlottenburg" },
  { gruppe: "Träger", schluessel: "traeger.registernummer", beispiel: "HRB 204212 B" },
  { gruppe: "Träger", schluessel: "traeger.steuernummer", beispiel: "27 / 027 / 30480" },
  { gruppe: "Träger", schluessel: "traeger.bank", beispiel: "Berliner Sparkasse" },
  { gruppe: "Träger", schluessel: "traeger.iban", beispiel: "DE97 1005 0000 0190 8076 87" },
  { gruppe: "Träger", schluessel: "traeger.bic", beispiel: "BELADEBEXXX" },
  { gruppe: "Standort", schluessel: "standort.name", beispiel: "Manfred-Klein-Haus" },
  { gruppe: "Standort", schluessel: "standort.angebotsform", beispiel: "Betreutes Einzelwohnen" },
  { gruppe: "Standort", schluessel: "standort.strasse", beispiel: "Dickensweg 25–39" },
  { gruppe: "Standort", schluessel: "standort.plz_ort", beispiel: "14055 Berlin" },
  { gruppe: "Standort", schluessel: "standort.anschrift", beispiel: "Dickensweg 25–39, 14055 Berlin" },
  { gruppe: "Standort", schluessel: "standort.telefon", beispiel: "030 2332 1961 150" },
  { gruppe: "Standort", schluessel: "standort.email", beispiel: "bew@beispiel.de" },
  { gruppe: "Standort", schluessel: "standort.ik", beispiel: "260123456" },
  { gruppe: "Standort", schluessel: "standort.kostenstelle", beispiel: "4711" },
  { gruppe: "Klient:in", schluessel: "klient.name", beispiel: "Klaus Muster" },
  { gruppe: "Klient:in", schluessel: "klient.geburtsdatum", beispiel: "12.03.1978" },
  { gruppe: "Klient:in", schluessel: "klient.aktenzeichen", beispiel: "BEW-2026-014" },
  { gruppe: "Dokument", schluessel: "formular.name", beispiel: "Hausbesuch" },
  { gruppe: "Dokument", schluessel: "formular.version", beispiel: "2" },
  { gruppe: "Dokument", schluessel: "protokoll.datum", beispiel: "18.11.2026" },
  { gruppe: "Dokument", schluessel: "protokoll.abgeschlossen_von", beispiel: "Anna Berger" },
  { gruppe: "Dokument", schluessel: "datum", beispiel: "20.11.2026" },
  { gruppe: "Dokument", schluessel: "ort", beispiel: "Berlin" },
  { gruppe: "Dokument", schluessel: "benutzer.name", beispiel: "Anna Berger" },
  { gruppe: "Dokument", schluessel: "seite", beispiel: "1" },
  { gruppe: "Dokument", schluessel: "seiten", beispiel: "2" },
  { gruppe: "Dokument", schluessel: "pruefnummer", beispiel: "7F3A-91C2" },
];

/**
 * Klartext je Platzhalter fuer die Schildchen im Editor (Konzept
 * formular-editor-neu 4.5): "Klient:in · Name" statt {klient.name}.
 * Gespeichert wird weiter der Text mit geschweiften Klammern.
 */
export const PDF_PLATZHALTER_NAME: Record<string, string> = {
  "traeger.name": "Name",
  "traeger.hauptsitz": "Hauptsitz",
  "traeger.telefon": "Telefon",
  "traeger.email": "E-Mail",
  "traeger.website": "Webseite",
  "traeger.geschaeftsfuehrung": "Geschäftsführung",
  "traeger.registergericht": "Registergericht",
  "traeger.registernummer": "Registernummer",
  "traeger.steuernummer": "Steuernummer",
  "traeger.bank": "Bank",
  "traeger.iban": "IBAN",
  "traeger.bic": "BIC",
  "standort.name": "Name",
  "standort.angebotsform": "Angebotsform",
  "standort.strasse": "Straße",
  "standort.plz_ort": "PLZ und Ort",
  "standort.anschrift": "Anschrift",
  "standort.telefon": "Telefon",
  "standort.email": "E-Mail",
  "standort.ik": "IK",
  "standort.kostenstelle": "Kostenstelle",
  "klient.name": "Name",
  "klient.geburtsdatum": "Geburtsdatum",
  "klient.aktenzeichen": "Aktenzeichen",
  "formular.name": "Formularname",
  "formular.version": "Formularversion",
  "protokoll.datum": "Datum des Protokolls",
  "protokoll.abgeschlossen_von": "Abgeschlossen von",
  datum: "Heute",
  ort: "Ort",
  "benutzer.name": "Erstellt von",
  seite: "Seitenzahl",
  seiten: "Seiten gesamt",
  pruefnummer: "Prüfnummer",
};

const PLATZHALTER_RE = /\{([a-z][a-z0-9_.]*)\}/g;

/**
 * Text mit Platzhaltern zeilenweise fuellen. Eine Zeile, in der ein
 * Platzhalter leer bleibt, entfaellt ganz -- sonst stuende "Tel. " ohne
 * Nummer in der Infospalte. Leerzeilen bleiben (Absatz), doppelte
 * Leerzeilen und Leerzeilen am Rand werden zusammengezogen.
 * "**Zeile**" = fett.
 */
export function pdfTextZeilen(
  text: string,
  werte: Record<string, string | null | undefined>
): { text: string; fett: boolean }[] {
  const out: { text: string; fett: boolean }[] = [];
  for (const roh of text.split("\n")) {
    let leer = false;
    const zeile = roh.replace(PLATZHALTER_RE, (_, k: string) => {
      const w = werte[k];
      if (w === null || w === undefined || String(w).trim() === "") {
        leer = true;
        return "";
      }
      return String(w);
    });
    if (leer) continue;
    const t = zeile.trim();
    if (t === "") {
      if (out.length > 0 && out[out.length - 1].text !== "") out.push({ text: "", fett: false });
      continue;
    }
    const fett = /^\*\*.*\*\*$/.test(t);
    out.push({ text: fett ? t.slice(2, -2).trim() : t, fett });
  }
  // Eine Zwischenueberschrift ("**Bankverbindung**") ohne Inhalt darunter entfaellt.
  const ohne = out.filter(
    (z, i) => !(z.fett && i > 0 && out[i - 1].text === "" && (out[i + 1] === undefined || out[i + 1].text === ""))
  );
  const fertig: { text: string; fett: boolean }[] = [];
  for (const z of ohne) {
    if (z.text === "" && (fertig.length === 0 || fertig[fertig.length - 1].text === "")) continue;
    fertig.push(z);
  }
  while (fertig.length > 0 && fertig[fertig.length - 1].text === "") fertig.pop();
  return fertig;
}

/** Text in einer Zeile (Titel, Betreff): Platzhalter fuellen, leere einfach weglassen. */
export function pdfTextEinzeilig(text: string, werte: Record<string, string | null | undefined>): string {
  return text
    .replace(PLATZHALTER_RE, (_, k: string) => {
      const w = werte[k];
      return w === null || w === undefined ? "" : String(w);
    })
    .replace(/\s+·\s+(·\s+)+/g, " · ")
    .replace(/^\s*·\s*|\s*·\s*$/g, "")
    .trim();
}

// --- Druckfarbe -----------------------------------------------------------

function kanalLinear(v: number): number {
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}
function kanalSrgb(v: number): number {
  return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

function hexZuRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`Kein gültiger Hex-Farbwert: ${hex}`);
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Relative Leuchtdichte nach WCAG 2.x. */
export function relativeLeuchtdichte(hex: string): number {
  const [r, g, b] = hexZuRgb(hex).map(kanalLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Kontrast einer Farbe auf weissem Papier (WCAG-Formel). */
export function kontrastAufWeiss(hex: string): number {
  return 1.05 / (relativeLeuchtdichte(hex) + 0.05);
}

/**
 * Helligkeit fuer farbige Ueberschriften auf Papier. Fest, nicht vom Traeger
 * waehlbar -- dasselbe Prinzip wie CLAUDE.md Regel 7: Kontrast haengt nur an
 * der Helligkeit, und die gehoert nicht der Farbwahl. Bei L = 0.45 liegt
 * jeder Farbton auf Weiss bei rund 7 : 1, auch Knallgelb.
 */
export const PDF_UEBERSCHRIFT_HELLIGKEIT = 0.45;

/**
 * Farbton und (soweit druckbar) Buntheit der gewaehlten Farbe, Helligkeit
 * fest. Liegt die Farbe bei dieser Helligkeit ausserhalb von sRGB, wird die
 * Buntheit schrittweise verringert statt Kanaele abzuschneiden -- Abschneiden
 * veraendert die Helligkeit und damit genau den Kontrast, um den es geht.
 */
export function druckUeberschriftFarbe(hex: string): string {
  const [r0, g0, b0] = hexZuRgb(hex).map(kanalLinear);
  const l_ = Math.cbrt(0.4122214708 * r0 + 0.5363325363 * g0 + 0.0514459929 * b0);
  const m_ = Math.cbrt(0.2119034982 * r0 + 0.6806995451 * g0 + 0.1073969566 * b0);
  const s_ = Math.cbrt(0.0883024619 * r0 + 0.2817188376 * g0 + 0.6299787005 * b0);
  const a0 = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
  const b0_ = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;
  const h = Math.atan2(b0_, a0);
  const L = PDF_UEBERSCHRIFT_HELLIGKEIT;
  for (let c = Math.hypot(a0, b0_); c >= 0; c -= 0.005) {
    const a = c * Math.cos(h);
    const b = c * Math.sin(h);
    const l3 = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
    const m3 = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
    const s3 = Math.pow(L - 0.0894841775 * a - 1.291485548 * b, 3);
    const rgb = [
      4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
      -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
      -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3,
    ];
    if (rgb.every((x) => x >= -0.0005 && x <= 1.0005)) {
      return (
        "#" +
        rgb
          .map((x) => Math.round(Math.min(1, Math.max(0, kanalSrgb(Math.min(1, Math.max(0, x))))) * 255).toString(16).padStart(2, "0"))
          .join("")
      );
    }
  }
  return "#4a4a4a";
}

// --- DTOs -----------------------------------------------------------------

export interface PdfExportDto {
  id: string;
  formularId: string;
  name: string;
  zielgruppe: PdfZielgruppe;
  istStandard: boolean;
  stillgelegt: boolean;
  kopiertAus: string | null;
  versionNummer: number;
  logoId: string | null;
  gestaltung: PdfGestaltung;
  gespeichertAm: string;
  gespeichertVonName: string | null;
  anzahlErzeugt: number;
  zuletztErzeugtAm: string | null;
}

/** Was "Als PDF" in der Akte anbietet: nur Exporte, die die Person nutzen darf. */
export interface PdfExportAngebotDto {
  id: string;
  name: string;
  zielgruppe: PdfZielgruppe;
  istStandard: boolean;
  /** Brief mit Anschriftfeld: Empfaenger wird beim Erzeugen abgefragt. */
  mitAnschriftfeld: boolean;
  /** Vorschlag fuer den Empfaenger aus der Kostenuebernahme (nur der Amtsname). */
  empfaengerVorschlag: string | null;
}

export interface TraegerAngabenDto {
  name: string | null;
  hauptsitz: string | null;
  telefon: string | null;
  email: string | null;
  website: string | null;
  geschaeftsfuehrung: string | null;
  registergericht: string | null;
  registernummer: string | null;
  steuernummer: string | null;
  bank: string | null;
  iban: string | null;
  bic: string | null;
}

export interface TraegerDateiDto {
  id: string;
  art: "logo";
  name: string;
  mime: string;
  groesse: number;
  hochgeladenAm: string;
  /** In wie vielen Exportversionen benutzt (dann nicht loeschbar). */
  benutzt: number;
}

export interface DokumentAngabenRechteDto {
  /** Traegerangaben und Logos aendern (mandanten.branding-bearbeiten). */
  bearbeiten: boolean;
}

// ---------------------------------------------------------------------------
// Beispieldaten fuer Vorschauen (Reiter „Ansichten“, PDF-Exporte)
// ---------------------------------------------------------------------------

export const BEISPIEL_PERSON = { id: "00000000-0000-4000-8000-00000000beef", name: "A. Beispiel" };

const BEISPIEL_ANZEIGE: Record<keyof typeof DATENQUELLEN, string> = {
  "klient.name": "Mira Beispiel",
  "klient.vorname": "Mira",
  "klient.nachname": "Beispiel",
  "klient.initialen": "M. B.",
  "klient.geburtsdatum": "2004-05-06",
  "klient.alter": "22",
  "klient.aktenzeichen": "AZ-0000",
  "klient.amt": "Jugendamt",
  "klient.bezugsbetreuung": "A. Beispiel",
  "belegung.standort": "Haus Beispiel",
  "belegung.zimmer": "4",
  "belegung.wohnung": "Haus Beispiel, Zimmer 4",
  "ausfuellende.name": "A. Beispiel",
  "zeit.heute": "",
  "zeit.jetzt": "",
};

function beispielHeute(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Beispieldaten aus den Feldtypen, fuer die Vorschau in „Ansichten“. Ja/Nein
 * steht auf Ja, damit bedingte Abschnitte (meist „wenn Vorfall = Ja“) sichtbar
 * werden -- die Vorschau soll moeglichst viel vom Formular zeigen. Gespeichert
 * wird nichts davon.
 */
export function beispielDaten(def: FormularDefinition): {
  werte: FeldWerte;
  anzeige: Record<string, string | null>;
  personen: Record<string, string>;
} {
  const werte: FeldWerte = {};
  const anzeige: Record<string, string | null> = {};
  for (const b of alleBausteine(def)) {
    if (b.typ === "anzeige") {
      anzeige[b.schluessel] = b.quelle === "zeit.heute" ? beispielHeute() : b.quelle === "zeit.jetzt" ? "06:00" : BEISPIEL_ANZEIGE[b.quelle];
      continue;
    }
    if (!istEingabe(b)) continue;
    let w: FeldWert | null = null;
    switch (b.typ) {
      case "kurztext":
        w = "Beispiel";
        break;
      case "langtext":
        w = "Beispieltext: so sieht eine längere Angabe aus.";
        break;
      case "zahl": {
        const min = b.min ?? 0;
        const max = b.max ?? Math.max(min + 10, 10);
        w = Math.round((min + max) / 2);
        break;
      }
      case "datum":
        w = beispielHeute();
        break;
      case "uhrzeit":
        w = "06:00";
        break;
      case "ja_nein":
        w = true;
        break;
      case "auswahl": {
        const o = b.optionen.find((x) => !x.ausgeblendet);
        w = o ? o.wert : null;
        break;
      }
      case "mehrfachauswahl":
        w = b.optionen.filter((x) => !x.ausgeblendet).slice(0, 2).map((x) => x.wert);
        break;
      case "skala":
        w = Math.round((b.min + b.max) / 2);
        break;
      case "mitarbeitende":
        w = [BEISPIEL_PERSON.id];
        break;
    }
    if (w !== null) werte[b.schluessel] = w;
  }
  return { werte, anzeige, personen: { [BEISPIEL_PERSON.id]: BEISPIEL_PERSON.name } };
}


// ---------------------------------------------------------------------------
// DATEV-Export des Kassenbuchs (migrations/0088, Konzept datev-export)
// ---------------------------------------------------------------------------

export type DatevKontenrahmen = "skr03" | "skr04" | "skr49" | "eigener";
/** Was die Buchhaltung über Klient:innen erfährt (Buchungstext, Belege). */
export type DatevNamensregel = "aktenzeichen" | "initialen" | "name";

export const DATEV_KONTENRAHMEN_LABEL: Record<DatevKontenrahmen, string> = {
  skr03: "SKR 03",
  skr04: "SKR 04",
  skr49: "SKR 49 (Vereine, Stiftungen)",
  eigener: "Eigener Kontenrahmen",
};

export interface DatevEinstellungDto {
  beraternummer: number | null;
  mandantennummer: number | null;
  /** 1..12, das Wirtschaftsjahr beginnt am Ersten dieses Monats. */
  wjBeginnMonat: number;
  kontenrahmen: DatevKontenrahmen;
  sachkontenlaenge: number;
  diktatkuerzel: string | null;
  namensregel: DatevNamensregel;
  kost2Aktenzeichen: boolean;
  festschreiben: boolean;
  /** Bankkonto (Trägerkonto) für Überweisungen -- statt Kassenkonto (Migration 0094). */
  bankkonto: number | null;
  /** Verrechnungskonto der Klientengelder: Konto für einbehaltenes Geld (Migration 0095). */
  klientgeldKonto: number | null;
  /** Importierte Buchungen vor diesem Tag gehen nie an DATEV (Altbestand). */
  datevAb: string | null;
}

export interface DatevKassenkontoDto {
  standortId: string;
  standortName: string;
  konto: number | null;
  /** Aus dem Standort-Steckbrief (standort.kostenstelle), nur lesend. */
  kostenstelle: string | null;
}

export interface DatevTypkontoDto {
  typId: string;
  bezeichnung: string;
  istHzl: boolean;
  aktiv: boolean;
  gegenkonto: number | null;
  buSchluessel: string | null;
}

/** GET /buchhaltung/datev/einstellungen */
export interface DatevEinstellungenDto {
  einstellung: DatevEinstellungDto;
  kassen: DatevKassenkontoDto[];
  typen: DatevTypkontoDto[];
}

export type DatevPruefStufe = "fehler" | "warnung" | "info" | "ok";

export interface DatevPruefpunktDto {
  stufe: DatevPruefStufe;
  /** Stabiler Schlüssel für Tests und Verweise in der Oberfläche. */
  code: string;
  titel: string;
  text: string;
  /** Wohin der Knopf in der Oberfläche führt, falls es etwas zu tun gibt. */
  ziel?: "einstellungen" | "buchungen";
}

export interface DatevVorschauZeileDto {
  kassenbuchungId: string;
  art: "buchung" | "storno";
  umsatzCent: number;
  sollHaben: "S" | "H";
  konto: number | null;
  gegenkonto: number | null;
  datum: string;
  belegfeld1: string;
  belegfeld2: string;
  buchungstext: string;
  kost1: string;
  kost2: string;
  standortName: string | null;
}

export interface DatevKassenSummeDto {
  standortId: string;
  standortName: string;
  konto: number | null;
  anfangCent: number;
  einnahmenCent: number;
  ausgabenCent: number;
  endeCent: number;
}

/**
 * GET /buchhaltung/datev/vorpruefung?monat=JJJJ-MM: was ein Export dieses
 * Monats jetzt enthielte. "art" ist "monat", solange der Monat noch nie
 * exportiert wurde, sonst "nachtrag" (nur, was seitdem dazukam).
 */
export interface DatevVorpruefungDto {
  monat: string;
  art: "monat" | "nachtrag";
  exportierbar: boolean;
  punkte: DatevPruefpunktDto[];
  zeilen: DatevVorschauZeileDto[];
  /** Vor dem Export stornierte Buchungen: gehen nicht an DATEV. */
  ausgelassen: number;
  kassen: DatevKassenSummeDto[];
  einnahmenCent: number;
  ausgabenCent: number;
}

export interface DatevExportDto {
  id: string;
  /** "DX-0005" */
  nummer: string;
  monat: string;
  art: "monat" | "nachtrag";
  nachtragNr: number | null;
  anzahlBuchungen: number;
  umsatzCent: number;
  dateiname: string;
  dateiHash: string;
  erstelltAm: string;
  erstelltVonName: string | null;
}

/** Ein exportierter Monat, in dem sich seitdem etwas geändert hat. */
export interface DatevOffenerNachtragDto {
  monat: string;
  neueBuchungen: number;
  stornos: number;
}

/** GET /buchhaltung/datev/exporte */
export interface DatevVerlaufDto {
  exporte: DatevExportDto[];
  offeneNachtraege: DatevOffenerNachtragDto[];
  /** Ältester Monat mit Buchungen, der noch nie exportiert wurde. */
  naechsterMonat: string | null;
}

export function datevExportNummer(nummer: number): string {
  return `DX-${String(nummer).padStart(4, "0")}`;
}

// ===========================================================================
// Arbeitszeiterfassung der Mitarbeitenden (migrations/0090)
// ===========================================================================

export type ArbeitszeitZeitart = "arbeit" | "pause" | "bereitschaft" | "bereitschaft_einsatz" | "rufbereitschaft" | "ruf_einsatz";
export const ARBEITSZEIT_ZEITARTEN: ArbeitszeitZeitart[] = ["arbeit", "pause", "bereitschaft", "bereitschaft_einsatz", "rufbereitschaft", "ruf_einsatz"];
export const ARBEITSZEIT_ZEITART_LABEL: Record<ArbeitszeitZeitart, string> = {
  arbeit: "Arbeit",
  pause: "Pause",
  bereitschaft: "Bereitschaft",
  bereitschaft_einsatz: "Einsatz in der Bereitschaft",
  rufbereitschaft: "Rufbereitschaft",
  ruf_einsatz: "Einsatz in der Rufbereitschaft",
};
export type ArbeitszeitQuelle = "live" | "offline" | "automatik" | "nachtrag" | "korrektur";
export const ARBEITSZEIT_QUELLE_LABEL: Record<ArbeitszeitQuelle, string> = {
  live: "erfasst",
  offline: "offline erfasst",
  automatik: "automatisch (Dienstart)",
  nachtrag: "Nachtrag",
  korrektur: "Korrektur",
};

export type Bundesland = "BW" | "BY" | "BE" | "BB" | "HB" | "HH" | "HE" | "MV" | "NI" | "NW" | "RP" | "SL" | "SN" | "ST" | "SH" | "TH";
export const BUNDESLAND_LABEL: Record<Bundesland, string> = {
  BW: "Baden-Württemberg", BY: "Bayern", BE: "Berlin", BB: "Brandenburg", HB: "Bremen", HH: "Hamburg", HE: "Hessen",
  MV: "Mecklenburg-Vorpommern", NI: "Niedersachsen", NW: "Nordrhein-Westfalen", RP: "Rheinland-Pfalz", SL: "Saarland",
  SN: "Sachsen", ST: "Sachsen-Anhalt", SH: "Schleswig-Holstein", TH: "Thüringen",
};

export type ArbeitszeitZuschlagArt = "nacht" | "samstag" | "sonntag" | "feiertag";
export const ARBEITSZEIT_ZUSCHLAG_LABEL: Record<ArbeitszeitZuschlagArt, string> = {
  nacht: "Nachtzuschlag",
  samstag: "Samstagszuschlag",
  sonntag: "Sonntagszuschlag",
  feiertag: "Feiertagszuschlag",
};
export interface ArbeitszeitZuschlag {
  art: ArbeitszeitZuschlagArt;
  /** "HH:MM", Ortszeit; bis < von heisst ueber Mitternacht, "00:00"-"00:00" ganzer Tag. */
  von: string;
  bis: string;
  prozent: number;
  lohnart: string;
}
export type ArbeitszeitLohnartSchluessel = "arbeit" | "bereitschaft" | "rufbereitschaft" | "abwesenheit";
export const ARBEITSZEIT_LOHNART_LABEL: Record<ArbeitszeitLohnartSchluessel, string> = {
  arbeit: "Arbeitsstunden (inkl. Einsätze)",
  bereitschaft: "Bereitschaft (bewertet)",
  rufbereitschaft: "Rufbereitschaft (bewertet)",
  abwesenheit: "Urlaub, Krankheit, Fortbildung (Gutschrift)",
};

/**
 * Regelwerk eines Traegers (Tarif / Betriebsvereinbarung / Erfassung) in einer
 * Fassung. Das Gesetz steht NICHT hier: es ist fest im Code und nicht
 * abschaltbar. Abweichungen, die § 7 ArbZG nur per Tarif erlaubt, wirken nur,
 * wenn tarifGrundlage gesetzt ist.
 */
export interface ArbeitszeitRegelwerkWerte {
  name: string;
  bundesland: Bundesland;
  vollzeitWochenminuten: number;
  /** Wie viele Wochen der 48-Stunden-Schnitt zurueckschaut (§ 3, § 7 Abs. 8 ArbZG). */
  ausgleichszeitraumWochen: number;
  /** Fundstelle in Tarif / Betriebsvereinbarung fuer Abweichungen nach § 7 ArbZG. */
  tarifGrundlage: string | null;
  /** Mehr als 10 Std. bei regelmaessiger Bereitschaft (§ 7 Abs. 1 Nr. 1a). Wirkt nur mit tarifGrundlage. */
  ueber10StundenMitBereitschaft: boolean;
  /** § 5 Abs. 2 ArbZG: Ruhezeit in Betreuungseinrichtungen 10 statt 11 Std., mit Ausgleich. */
  ruhezeitVerkuerzung: boolean;
  bereitschaftBewertungProzent: number;
  rufbereitschaftBewertungProzent: number;
  /** Beim Dienstende fragen, ob eine Pause in der Bereitschaft genommen wurde. */
  pauseInBereitschaftAbfragen: boolean;
  /** Wie viele Tage nach dem Dienst die Person selbst nachtragen darf (0 = nur am selben Tag). */
  nachtragFristTage: number;
  kontoObergrenzeMinuten: number | null;
  kontoUntergrenzeMinuten: number | null;
  zuschlaege: ArbeitszeitZuschlag[];
  lohnarten: Record<ArbeitszeitLohnartSchluessel, string>;
}

/** Ausgangsfassung, solange ein Traeger nichts eingestellt hat: nur Gesetz, keine Tarifabweichung. */
export const ARBEITSZEIT_REGELWERK_STANDARD: ArbeitszeitRegelwerkWerte = {
  name: "Gesetzliche Mindestregeln",
  bundesland: "BY",
  vollzeitWochenminuten: 39 * 60,
  ausgleichszeitraumWochen: 24,
  tarifGrundlage: null,
  ueber10StundenMitBereitschaft: false,
  ruhezeitVerkuerzung: false,
  bereitschaftBewertungProzent: 100,
  rufbereitschaftBewertungProzent: 0,
  pauseInBereitschaftAbfragen: true,
  nachtragFristTage: 1,
  kontoObergrenzeMinuten: null,
  kontoUntergrenzeMinuten: null,
  zuschlaege: [],
  lohnarten: { arbeit: "", bereitschaft: "", rufbereitschaft: "", abwesenheit: "" },
};

export interface ArbeitszeitRegelwerkDto {
  id: string | null;
  giltAb: string | null;
  werte: ArbeitszeitRegelwerkWerte;
  notiz: string | null;
  erstelltVonName: string | null;
  erstelltAm: string | null;
}

export interface DienstartDto {
  id: string;
  name: string;
  bereitschaftVon: string | null;
  bereitschaftBis: string | null;
  rufbereitschaftIstArbeitszeit: boolean;
  reihenfolge: number;
  aktiv: boolean;
}

export interface MitarbeiterVertragDto {
  id: string;
  benutzerId: string;
  giltAb: string;
  wochenminuten: number | null;
  personalnummer: string | null;
  minijob: boolean;
  jugendlich: boolean;
  kontoUebertragMinuten: number;
  erstelltVonName: string;
  erstelltAm: string;
}

export interface ArbeitszeitAbschnittDto {
  id: string;
  zeitart: ArbeitszeitZeitart;
  beginn: string;
  ende: string | null;
  quelle: ArbeitszeitQuelle;
  grund: string | null;
  geraetezeit: string | null;
  erfasstAm: string;
  erfasstVonName: string;
}

export type ArbeitszeitHinweisStufe = "verstoss" | "hinweis";
export interface ArbeitszeitHinweisDto {
  regel: string;
  stufe: ArbeitszeitHinweisStufe;
  text: string;
  grundlage: string;
  begruendungen: { text: string; vonName: string; am: string }[];
}

export interface ArbeitszeitMinutenDto {
  /** Arbeitszeit im Sinne des ArbZG (Arbeit, Einsaetze, Bereitschaft). */
  arbzg: number;
  /** Arbeit und Einsaetze. */
  vollarbeit: number;
  pause: number;
  bereitschaft: number;
  bereitschaftBewertet: number;
  rufbereitschaft: number;
  rufbereitschaftBewertet: number;
  /** Vollarbeit + bewertete Bereitschaft + bewertete Rufbereitschaft. */
  bewertet: number;
  /** ArbZG-Arbeitszeit zwischen 23 und 6 Uhr. */
  nacht: number;
  /** ArbZG-Arbeitszeit an Sonn- und Feiertagen. */
  sonnFeiertag: number;
}

export interface ArbeitszeitDienstDto {
  dienstId: string;
  benutzerId: string;
  datum: string;
  dienstartId: string | null;
  dienstartName: string | null;
  standortId: string | null;
  standortName: string | null;
  beginn: string;
  ende: string | null;
  laeuft: boolean;
  /** Was gerade laeuft, mit Bereitschaftsfenster der Dienstart ausgewertet. */
  aktuelleZeitart: ArbeitszeitZeitart | null;
  abschnitte: ArbeitszeitAbschnittDto[];
  minuten: ArbeitszeitMinutenDto;
  zuschlaege: { art: ArbeitszeitZuschlagArt; minuten: number }[];
  hinweise: ArbeitszeitHinweisDto[];
  kennzeichen: { nachtrag: boolean; korrigiert: boolean; offline: boolean; vonAnderen: boolean };
}

export interface ArbeitszeitTagDto {
  datum: string;
  feiertag: string | null;
  /** null = keine Abwesenheit; "abwesend" ohne Recht, den Grund zu sehen. */
  abwesenheit: AbwesenheitArt | "abwesend" | null;
  sollMinuten: number;
  gutschriftMinuten: number;
  dienste: ArbeitszeitDienstDto[];
}

export type ArbeitszeitAbschlussStatus = "offen" | "bestaetigt" | "abgezeichnet" | "zurueckgegeben" | "ueberholt";
export const ARBEITSZEIT_ABSCHLUSS_LABEL: Record<ArbeitszeitAbschlussStatus, string> = {
  offen: "offen",
  bestaetigt: "bestätigt, abzuzeichnen",
  abgezeichnet: "abgezeichnet",
  zurueckgegeben: "zurückgegeben",
  ueberholt: "nach Bestätigung geändert",
};

export interface ArbeitszeitSummenDto extends ArbeitszeitMinutenDto {
  soll: number;
  ist: number;
  saldo: number;
  kontoStand: number;
  gutschrift: number;
  zuschlaege: { art: ArbeitszeitZuschlagArt; minuten: number }[];
}

export interface ArbeitszeitMonatDto {
  benutzerId: string;
  benutzerName: string;
  monat: string;
  vertrag: MitarbeiterVertragDto | null;
  regelwerk: { id: string | null; name: string; giltAb: string | null };
  tage: ArbeitszeitTagDto[];
  summen: ArbeitszeitSummenDto;
  hinweise: ArbeitszeitHinweisDto[];
  freieSonntage: { jahr: number; frei: number; gearbeitet: number; mindestens: number };
  schnitt: { wochen: number; minutenProWoche: number };
  abschluss: {
    status: ArbeitszeitAbschlussStatus;
    verlauf: { schritt: "bestaetigt" | "abgezeichnet" | "zurueckgegeben"; vonName: string; am: string; notiz: string | null }[];
  };
  darf: { nachtragen: boolean; korrigieren: boolean; bestaetigen: boolean; abzeichnen: boolean; zurueckgeben: boolean; begruenden: boolean };
}

export interface ArbeitszeitStatusDto {
  laufend: ArbeitszeitDienstDto | null;
  dienstarten: DienstartDto[];
  standorte: { id: string; name: string }[];
  /** Frühester Beginn des nächsten Dienstes nach der Ruhezeit (letzter beendeter Dienst). */
  naechsterBeginnFruehestens: string | null;
  pauseInBereitschaftAbfragen: boolean;
  heute: ArbeitszeitDienstDto[];
}

export interface ArbeitszeitTeamZeileDto {
  benutzerId: string;
  name: string;
  summen: ArbeitszeitSummenDto;
  verstoesse: number;
  hinweise: number;
  status: ArbeitszeitAbschlussStatus;
  laeuft: boolean;
  minijob: boolean;
}

export interface ArbeitszeitTeamHinweisDto extends ArbeitszeitHinweisDto {
  benutzerId: string;
  name: string;
  datum: string;
  dienstId: string | null;
}

export interface ArbeitszeitTeamDto {
  monat: string;
  zeilen: ArbeitszeitTeamZeileDto[];
  hinweise: ArbeitszeitTeamHinweisDto[];
}

export interface ArbeitszeitRechteDto {
  erfassen: boolean;
  teamSehen: boolean;
  korrigieren: boolean;
  abzeichnen: boolean;
  regelwerk: boolean;
  vertrag: boolean;
  lohnexport: boolean;
}

export interface ArbeitszeitLohnZeileDto {
  lohnart: string;
  bezeichnung: string;
  minuten: number;
}
export interface ArbeitszeitLohnPersonDto {
  benutzerId: string;
  name: string;
  personalnummer: string | null;
  status: ArbeitszeitAbschlussStatus;
  zeilen: ArbeitszeitLohnZeileDto[];
  probleme: string[];
}
export interface ArbeitszeitLohnVorschauDto {
  monat: string;
  personen: ArbeitszeitLohnPersonDto[];
  /** Was fuer den ganzen Export fehlt (Berater-/Mandantennummer, Lohnarten). */
  probleme: string[];
  frueher: { format: "lodas" | "csv"; vonName: string; am: string; personen: number }[];
}

export interface ArbeitszeitEinstellungDto {
  beraternummer: string | null;
  mandantennummer: string | null;
}

export interface ArbeitszeitVerlaufDto {
  dienstId: string;
  eintraege: (ArbeitszeitAbschnittDto & { ersetztId: string | null; entfernt: boolean; gueltig: boolean; hash: string })[];
  kette: { ok: boolean; fehler: string | null };
}

/** "8:05" aus Minuten -- ohne " h" fuer Tabellen. */
export function formatArbeitszeit(minuten: number): string {
  const vorzeichen = minuten < 0 ? "−" : "";
  const m = Math.abs(Math.round(minuten));
  return `${vorzeichen}${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------
// Akte exportieren (Konzept klienten-export, 05.12.2026)
// ---------------------------------------------------------------------------

/**
 * Ein Knoten im Auswahlbaum des Export-Fensters. Der Server baut den Baum,
 * der Browser zeigt ihn nur an und schickt die angekreuzten Blaetter zurueck.
 * Die Schluessel der Blaetter sind zugleich die Auswahl beim Export:
 * "bereich:<name>" fuer einen ganzen Bereich ohne Einzeldokumente,
 * "tagesbericht:<id>", "protokoll:<id>", "rechnung:<id>" fuer ein Dokument.
 * Ordner ("ordner:…", "formular:<id>") werden nie geschickt -- ein Ordner ist
 * nur die Summe seiner Blaetter.
 */
export interface KlientExportKnotenDto {
  schluessel: string;
  titel: string;
  /** Klein rechts neben dem Titel, z. B. "Stand heute" oder der Autor. */
  zusatz: string | null;
  /** Anzahl der Dokumente/Eintraege, die das Blatt bzw. der Ordner umfasst; 0 = leer. */
  anzahl: number;
  /** Anhaenge (Fotos, Scans), die an diesem Blatt haengen. */
  anhaenge: number;
  /** Beim Oeffnen nicht angekreuzt (Termine). */
  standardAus: boolean;
  /** Nur an Formular-Ordnern: die internen PDF-Exporte des Formulars, Standard zuerst. */
  exporte: { id: string; name: string; istStandard: boolean }[] | null;
  kinder: KlientExportKnotenDto[] | null;
}

export interface KlientExportInhaltDto {
  /** null/null = ganze Akte. */
  von: string | null;
  bis: string | null;
  baum: KlientExportKnotenDto[];
  anhaenge: { anzahl: number; bytes: number };
}

export type KlientExportFormat = "zip" | "pdf";

export interface KlientExportAnfrageDto {
  von: string | null;
  bis: string | null;
  auswahl: string[];
  /** formularId -> exportId; fehlt ein Formular, gilt sein Standard-Export. */
  protokollExporte: Record<string, string>;
  mitAnhaengen: boolean;
  format: KlientExportFormat;
  anlass: string;
}

export const KLIENT_EXPORT_FORMAT_LABEL: Record<KlientExportFormat, string> = {
  zip: "ZIP-Ordner",
  pdf: "Eine PDF-Datei",
};

// --- Eigene Bausteine und PDF-Startvorlagen (Konzept formular-editor-neu 3.6, 4.6) ---

/**
 * Ein gemerkter Baustein (auch ein Abschnitt mit Feldern), der im Baukasten
 * jedes Formulars des Traegers erscheint. Eingefuegt wird immer eine KOPIE mit
 * freien Schluesseln: aendert sich der gemerkte Baustein, bleiben bestehende
 * Formulare unberuehrt -- sonst wuerden sich veroeffentlichte Formulare still
 * aendern.
 */
export interface EigenerBausteinDto {
  id: string;
  name: string;
  baustein: Baustein;
  angelegtAm: string;
  angelegtVonName: string | null;
}

/**
 * Hoechstgrenze fuer einen gemerkten Baustein (JSON-Zeichen). Ein Abschnitt
 * mit 30 Feldern hat ~6 000; die Grenze liegt unter der 100-kB-Grenze fuer
 * Anfragen, damit sie eine verstaendliche Meldung statt eines 413 ergibt.
 */
export const EIGENER_BAUSTEIN_MAX_ZEICHEN = 60_000;

/** "Als Startvorlage merken": Kopf, Logo, Infospalte, Fuss, Schrift, Farbe -- ohne die Felder. */
export interface PdfStartvorlageDto {
  id: string;
  name: string;
  /** Grundform der Vorlage (= gestaltung.vorlage). */
  vorlage: PdfVorlage;
  /** Fuer das Vorschaubild der Karte; schon ohne Feldbezuege. */
  gestaltung: PdfGestaltung;
  logoId: string | null;
  kopiertAus: string | null;
  angelegtAm: string;
  angelegtVonName: string | null;
}

/**
 * Was eine Startvorlage aus einem Export uebernimmt. Alles, was an
 * Feldschluesseln DIESES Formulars haengt, faellt weg: Feldauswahl,
 * abweichende Beschriftungen, Reihenfolge der Abschnitte und im freien Blatt
 * die Feld- und Ankreuz-Bausteine sowie die Zuordnung einer Unterschrift zu
 * einem Unterschriften-Baustein. Ein anderes Formular hat diese Schluessel
 * nicht; stehen geblieben, wuerden sie dort still ins Leere zeigen.
 */
export function pdfStartvorlageAus(g: PdfGestaltung): PdfGestaltung {
  const ohneFelder = (l: PdfFreiBaustein[]) =>
    l.filter((e) => e.art !== "feld" && e.art !== "ankreuz").map((e) => (e.art === "unterschrift" ? { ...e, platz: "", feld: "" } : e));
  return {
    ...g,
    felder: "alle",
    beschriftungen: {},
    reihenfolge: [],
    frei: { ...g.frei, erste: ohneFelder(g.frei.erste), folge: ohneFelder(g.frei.folge) },
  };
}


// ---------------------------------------------------------------------------
// Startseite "Heute": Widgets je Konto (Konzept Dashboard, 06.12.2026)
// ---------------------------------------------------------------------------

/**
 * Jede Kachel auf "Heute" ist eine Instanz eines dieser Typen. Ein Typ darf
 * mehrfach auf der Seite stehen (z. B. Hauskasse je Haus einmal), deshalb
 * traegt jede Instanz eine eigene id und eigene Einstellungen.
 *
 * Die Liste ist bewusst eine Code-Registry wie rechte/registry.ts: ein Widget
 * kann nur zeigen, was hier mit seinem Recht steht. Einen freien
 * Abfrage-Baukasten gibt es nicht (Entscheidung Dennis, 06.12.2026).
 */
export type StartseiteWidgetTyp =
  | "ueberschrift"
  | "auslastung"
  | "freigaben"
  | "meineAufgaben"
  | "zuErledigen"
  | "termine"
  | "ohneTagesbericht"
  | "kostenuebernahmen"
  | "aufgabenImHaus"
  | "aufgabenOhneZustaendige"
  | "freieZimmer"
  | "zimmerliste"
  | "klientenliste"
  | "hauskasse"
  | "letzteBuchungen"
  | "hzl"
  | "rechnungen"
  | "stornoantraege"
  | "mitarbeitende"
  | "diagramm";

/** Klein zeigt eine Zahl, mittel die wichtigsten Zeilen, gross die Liste mit Einzelheiten. */
export type WidgetGroesse = "S" | "M" | "L";
export const WIDGET_GROESSE_LABEL: Record<WidgetGroesse, string> = { S: "Klein", M: "Mittel", L: "Groß" };

export type WidgetGruppe = "arbeit" | "klienten" | "haus" | "geld" | "team" | "auswertung" | "gestaltung";
export const WIDGET_GRUPPE_LABEL: Record<WidgetGruppe, string> = {
  arbeit: "Arbeit",
  klienten: "Klient:innen",
  haus: "Haus",
  geld: "Geld",
  team: "Team",
  auswertung: "Auswertung",
  gestaltung: "Gestaltung",
};

/** Woher "Zu erledigen" seine Zeilen nimmt. Jede Quelle prueft ihr eigenes Recht. */
export type ZuErledigenQuelle = "meineAufgaben" | "ohneZustaendige" | "freigaben" | "hzl" | "tagesberichte" | "kostenuebernahmen";
export const ZU_ERLEDIGEN_QUELLEN: ZuErledigenQuelle[] = ["meineAufgaben", "ohneZustaendige", "freigaben", "hzl", "tagesberichte", "kostenuebernahmen"];
export const ZU_ERLEDIGEN_QUELLE_LABEL: Record<ZuErledigenQuelle, string> = {
  meineAufgaben: "Meine Aufgaben",
  ohneZustaendige: "Aufgaben im Topf",
  freigaben: "Freigaben, die ich entscheide",
  hzl: "HZL-Auszahlungen der Woche",
  tagesberichte: "Fehlende Tagesberichte",
  kostenuebernahmen: "Kostenübernahmen, die bald enden",
};

/**
 * "seite": folgt dem Standort-Filter oben auf Heute (Vorgabe).
 * "alle": jedes Haus, das die Person sehen darf.
 * "auswahl": feste Haeuser -- der Server schneidet sie mit der Standort-Sicht,
 * eine Einstellung kann also nie mehr zeigen als erlaubt.
 */
export type WidgetStandortModus = "seite" | "alle" | "auswahl";
export const WIDGET_STANDORT_MODUS_LABEL: Record<WidgetStandortModus, string> = {
  seite: "Wie die Seite",
  alle: "Alle meine",
  auswahl: "Auswahl",
};

export type KuZeigen = "bald" | "ohne" | "laufend";
export const KU_ZEIGEN_LABEL: Record<KuZeigen, string> = {
  bald: "Endet bald",
  ohne: "Bewohner:innen ohne Kostenübernahme",
  laufend: "Alle laufenden",
};

/**
 * Wie die Kachel "Auslastung" (Groesse Mittel) die belegten Plaetze zeigt.
 * Vorgabe ist der Ring in der Akzentfarbe des Traegers; die Ampelfarben des
 * bisherigen Tachos bleiben als Halbkreis waehlbar (Wunsch Dennis, 19.12.2026: "passt von
 * den Farben nicht zum hecaso-Design", dazu eine Auswahl).
 */
export type AuslastungDarstellung = "ring" | "halbkreis" | "balken" | "plaetze" | "ampel";
export const AUSLASTUNG_DARSTELLUNGEN: AuslastungDarstellung[] = ["ring", "halbkreis", "balken", "plaetze", "ampel"];
export const AUSLASTUNG_DARSTELLUNG_LABEL: Record<AuslastungDarstellung, string> = {
  ring: "Ring",
  halbkreis: "Halbkreis",
  balken: "Balken",
  plaetze: "Jeder Platz einzeln",
  ampel: "Halbkreis in Ampelfarben",
};

export type TerminZeitraum = "heute" | "morgen" | "woche";
export const TERMIN_ZEITRAUM_LABEL: Record<TerminZeitraum, string> = {
  heute: "Heute",
  morgen: "Heute und morgen",
  woche: "Nächste 7 Tage",
};

/**
 * Was an einem Widget einstellbar ist. Nur Kennungen und Zahlen, nie
 * Klientendaten -- die Einstellungen liegen in der Datenbank am Konto und
 * waeren sonst eine zweite, ungeschuetzte Kopie.
 */
export interface WidgetEinstellungen {
  titel?: string;
  standort?: { modus: WidgetStandortModus; ids?: string[] };
  /** Ohne Tagesbericht: seit so vielen Tagen. Kostenübernahmen: endet in hoechstens so vielen Tagen. */
  schwelleTage?: number;
  zeigen?: KuZeigen[];
  quellen?: ZuErledigenQuelle[];
  zeitraum?: TerminZeitraum;
  /** Hoechstens so viele Zeilen; fehlt = so viele, wie der Platz und die Daten hergeben. */
  zeilen?: number;
  /** Nur beim Widget "Diagramm" (Stufe 2). */
  diagramm?: DiagrammEinstellung;
  /** Nur bei "Auslastung"; fehlt = Ring. */
  darstellung?: AuslastungDarstellung;
}

export type WidgetEinstellungSchluessel = keyof WidgetEinstellungen;

export interface StartseiteWidget {
  id: string;
  typ: StartseiteWidgetTyp;
  /** Raster: x/w in Spalten (12), y/h in Zeilen (40px), halbe Zeilen erlaubt. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** null nur bei der Ueberschrift (hat keine Ausbaustufen). */
  groesse: WidgetGroesse | null;
  /** Reihenfolge auf dem Handy -- eigenstaendig, damit Umbauen am Rechner das Handy nicht durcheinanderbringt. */
  handy: number;
  einstellungen: WidgetEinstellungen;
}

export interface StartseiteDto {
  widgets: StartseiteWidget[];
  /** false = es gilt die Vorgabe, die Person hat noch nichts gespeichert. */
  angepasst: boolean;
  /** Typen, fuer die das Konto die Rechte hat -- nur die zeigt die Galerie. */
  verfuegbar: StartseiteWidgetTyp[];
  /** Kennzahlen fuer Diagramme, fuer die das Konto die Rechte hat. */
  kennzahlen: DiagrammKennzahl[];
  /** Darf "je Person" aufteilen (Aufgaben koordinieren). */
  jePerson: boolean;
}

/** Daten je Widget-Instanz: nur die Teile, die dieses Widget braucht. */
export interface StartseiteDatenDto {
  widgets: Record<string, Partial<DashboardDto> & { diagramm?: DiagrammDatenDto }>;
}

export interface WidgetBeschreibung {
  label: string;
  beschreibung: string;
  gruppe: WidgetGruppe;
  /** null = jede:r darf (eigene Aufgaben, eigene Termine, Gestaltung). */
  recht: { modul: string; aktion: string } | null;
  /** Rastermasse je Ausbaustufe; leer = keine Stufen (Ueberschrift). */
  groessen: Partial<Record<WidgetGroesse, { w: number; h: number }>>;
  einstellungen: WidgetEinstellungSchluessel[];
}

export const STARTSEITE_HOECHSTENS = 24;
export const SCHWELLE_TAGESBERICHT = [1, 2, 3, 7, 14] as const;
export const SCHWELLE_KOSTENUEBERNAHME = [30, 60, 90, 180] as const;
export const WIDGET_ZEILEN = [3, 5, 8, 12, 20] as const;

export const WIDGETS: Record<StartseiteWidgetTyp, WidgetBeschreibung> = {
  ueberschrift: {
    label: "Überschrift",
    beschreibung: "Gliedert die Seite, zum Beispiel „Überblick“ oder „Kasse“.",
    gruppe: "gestaltung",
    recht: null,
    groessen: {},
    einstellungen: ["titel"],
  },
  auslastung: {
    label: "Auslastung",
    beschreibung: "Belegte und freie Plätze, klein als Zahl, mittel als Ring, Halbkreis, Balken oder Platz für Platz.",
    gruppe: "haus",
    recht: { modul: "zimmer", aktion: "ansehen" },
    groessen: { S: { w: 2, h: 4 }, M: { w: 4, h: 4 } },
    einstellungen: ["titel", "standort", "darstellung"],
  },
  freigaben: {
    label: "Freigaben",
    beschreibung: "Was auf deine Entscheidung wartet: Storno, Spartopf, Vertretung und mehr.",
    gruppe: "arbeit",
    recht: null,
    groessen: { S: { w: 2, h: 4 }, M: { w: 4, h: 7 }, L: { w: 8, h: 8 } },
    einstellungen: ["titel", "zeilen"],
  },
  meineAufgaben: {
    label: "Meine Aufgaben",
    beschreibung: "Was bei dir liegt, nach Fristen.",
    gruppe: "arbeit",
    recht: null,
    groessen: { S: { w: 2, h: 4 }, M: { w: 4, h: 7 }, L: { w: 6, h: 10 } },
    einstellungen: ["titel", "zeilen"],
  },
  zuErledigen: {
    label: "Zu erledigen",
    beschreibung: "Aufgaben, Freigaben und Fristen in einer Liste.",
    gruppe: "arbeit",
    recht: null,
    groessen: { M: { w: 6, h: 12 }, L: { w: 8, h: 15 } },
    einstellungen: ["titel", "standort", "quellen"],
  },
  termine: {
    label: "Termine",
    beschreibung: "Deine Termine heute, morgen oder in der Woche.",
    gruppe: "arbeit",
    recht: null,
    groessen: { S: { w: 3, h: 3 }, M: { w: 4, h: 5 }, L: { w: 6, h: 8 } },
    einstellungen: ["titel", "zeitraum", "zeilen"],
  },
  ohneTagesbericht: {
    label: "Ohne Tagesbericht",
    beschreibung: "Bei wem seit einigen Tagen kein Bericht geschrieben wurde.",
    gruppe: "klienten",
    recht: { modul: "tagesberichte", aktion: "ansehen" },
    groessen: { S: { w: 2, h: 4 }, M: { w: 4, h: 7 }, L: { w: 6, h: 8 } },
    einstellungen: ["titel", "standort", "schwelleTage", "zeilen"],
  },
  kostenuebernahmen: {
    label: "Kostenübernahmen",
    beschreibung: "Was bald ausläuft und wer gar keine hat.",
    gruppe: "klienten",
    recht: { modul: "kostenuebernahmen", aktion: "ansehen" },
    groessen: { S: { w: 2, h: 4 }, M: { w: 4, h: 8 }, L: { w: 8, h: 8 } },
    einstellungen: ["titel", "standort", "zeigen", "schwelleTage", "zeilen"],
  },
  aufgabenImHaus: {
    label: "Aufgaben im Haus",
    beschreibung: "Offene und überfällige Aufgaben je Haus und Person.",
    gruppe: "team",
    recht: { modul: "aufgaben", aktion: "koordinieren" },
    groessen: { M: { w: 4, h: 6 }, L: { w: 12, h: 6 } },
    einstellungen: ["titel", "standort"],
  },
  aufgabenOhneZustaendige: {
    label: "Im Topf",
    beschreibung: "Aufgaben für das ganze Haus, die noch niemand übernommen hat. Mit Knopf zum Übernehmen.",
    gruppe: "haus",
    recht: { modul: "aufgaben", aktion: "ansehen" },
    groessen: { S: { w: 2, h: 4 }, M: { w: 4, h: 7 } },
    einstellungen: ["titel", "standort", "zeilen"],
  },
  freieZimmer: {
    label: "Freie Zimmer",
    beschreibung: "Wo gerade ein Platz frei ist.",
    gruppe: "haus",
    recht: { modul: "zimmer", aktion: "ansehen" },
    groessen: { S: { w: 2, h: 4 }, M: { w: 4, h: 8 } },
    einstellungen: ["titel", "standort", "zeilen"],
  },
  zimmerliste: {
    label: "Zimmerliste",
    beschreibung: "Wer in welchem Zimmer wohnt.",
    gruppe: "haus",
    recht: { modul: "zimmer", aktion: "ansehen" },
    groessen: { M: { w: 6, h: 8 }, L: { w: 8, h: 8 } },
    einstellungen: ["titel", "standort"],
  },
  klientenliste: {
    label: "Klient:innen-Liste",
    beschreibung: "Schneller Sprung in die Akte.",
    gruppe: "klienten",
    recht: { modul: "klienten", aktion: "ansehen" },
    groessen: { M: { w: 6, h: 8 }, L: { w: 12, h: 8 } },
    einstellungen: ["titel", "standort"],
  },
  hauskasse: {
    label: "Hauskasse",
    beschreibung: "Stand der Haus- und Klientengelder.",
    gruppe: "geld",
    recht: { modul: "kassenbuch", aktion: "ansehen" },
    groessen: { S: { w: 2, h: 4 }, M: { w: 4, h: 6 } },
    einstellungen: ["titel", "standort"],
  },
  letzteBuchungen: {
    label: "Letzte Buchungen",
    beschreibung: "Die jüngsten Buchungen im Kassenbuch.",
    gruppe: "geld",
    recht: { modul: "kassenbuch", aktion: "ansehen" },
    groessen: { M: { w: 6, h: 6 }, L: { w: 8, h: 6 } },
    einstellungen: ["titel", "standort", "zeilen"],
  },
  hzl: {
    label: "HZL diese Woche",
    beschreibung: "Wie viele HZL-Auszahlungen der Woche erledigt sind.",
    gruppe: "geld",
    recht: { modul: "kassenbuch", aktion: "ansehen" },
    groessen: { S: { w: 2, h: 4 } },
    einstellungen: ["titel", "standort"],
  },
  rechnungen: {
    label: "Offene Rechnungen",
    beschreibung: "Anzahl und Summe der offenen Rechnungen.",
    gruppe: "geld",
    recht: { modul: "rechnungen", aktion: "ansehen" },
    groessen: { S: { w: 2, h: 4 } },
    einstellungen: ["titel", "standort"],
  },
  stornoantraege: {
    label: "Storno-Anträge",
    beschreibung: "Wie viele Storno-Anträge auf eine Entscheidung warten.",
    gruppe: "geld",
    recht: { modul: "kassenbuch", aktion: "ansehen" },
    groessen: { S: { w: 2, h: 4 } },
    einstellungen: ["titel", "standort"],
  },
  diagramm: {
    label: "Diagramm",
    beschreibung: "Eine Kennzahl als Linie, Säulen, Balken, Ring oder Tabelle – zum Beispiel die Auslastung der letzten 12 Monate.",
    gruppe: "auswertung",
    // Jede Kennzahl hat ihr eigenes Recht (KENNZAHLEN); ohne eine einzige fehlt das Widget.
    recht: null,
    groessen: { S: { w: 3, h: 4 }, M: { w: 4, h: 7 }, L: { w: 8, h: 8 } },
    einstellungen: ["titel", "standort", "diagramm"],
  },
  mitarbeitende: {
    label: "Mitarbeitende",
    beschreibung: "Aktive Konten und offene Passwort-Anfragen.",
    gruppe: "team",
    recht: { modul: "mitarbeitende", aktion: "ansehen" },
    groessen: { S: { w: 4, h: 3 } },
    einstellungen: ["titel", "standort"],
  },
};

export const WIDGET_TYPEN = Object.keys(WIDGETS) as StartseiteWidgetTyp[];

/** Kleinste erlaubte Masse: die kleinste Ausbaustufe (Ueberschrift: 2 Spalten, halbe Kennzahl hoch). */
export function widgetMindestmass(typ: StartseiteWidgetTyp): { w: number; h: number } {
  const stufen = Object.values(WIDGETS[typ].groessen);
  if (stufen.length === 0) return { w: 2, h: 1.5 };
  return { w: Math.min(...stufen.map((s) => s.w)), h: Math.min(...stufen.map((s) => s.h)) };
}

/**
 * Ausbaustufe zu einer frei gezogenen Breite: die groesste Stufe, die in die
 * Breite passt. So rastet ein Widget beim Ziehen an der Ecke auf der Stufe
 * ein, deren Inhalt auch Platz hat.
 */
export function groesseZuBreite(typ: StartseiteWidgetTyp, w: number): WidgetGroesse | null {
  const stufen = (["S", "M", "L"] as WidgetGroesse[]).filter((g) => WIDGETS[typ].groessen[g]);
  if (stufen.length === 0) return null;
  const passend = stufen.filter((g) => WIDGETS[typ].groessen[g]!.w <= w);
  return passend.length > 0 ? passend[passend.length - 1] : stufen[0];
}

/** Die erste Ausbaustufe eines Typs, die es gibt -- fuer neu hinzugefuegte Widgets die mittlere, wenn vorhanden. */
export function standardGroesse(typ: StartseiteWidgetTyp): WidgetGroesse | null {
  const g = WIDGETS[typ].groessen;
  return g.M ? "M" : g.S ? "S" : g.L ? "L" : null;
}

const W = (
  id: string,
  typ: StartseiteWidgetTyp,
  groesse: WidgetGroesse | null,
  x: number,
  y: number,
  w: number,
  h: number,
  handy: number,
  einstellungen: WidgetEinstellungen = {},
): StartseiteWidget => ({ id, typ, groesse, x, y, w, h, handy, einstellungen });

/**
 * Die Vorgabe fuer alle, die noch nichts angepasst haben. Aufbau wie das
 * fruehere feste Heute (Kennzahlen -- heutige Arbeit -- Belegung -- Kasse),
 * mit zwei Aenderungen aus dem Konzept: "Plaetze belegt" und der Tacho sind
 * ein Widget (Auslastung), und die freie Stelle traegt die Freigaben.
 * Vorlagen je Rang kommen in Stufe 4; bis dahin gilt diese fuer alle.
 */
export const STANDARD_STARTSEITE: StartseiteWidget[] = [
  W("std-ueberblick", "ueberschrift", null, 0, 0, 12, 1.5, 0, { titel: "Überblick" }),
  W("std-auslastung", "auslastung", "M", 0, 1.5, 4, 4, 1),
  W("std-freigaben", "freigaben", "S", 4, 1.5, 2, 4, 2),
  W("std-hzl", "hzl", "S", 6, 1.5, 2, 4, 3),
  W("std-rechnungen", "rechnungen", "S", 8, 1.5, 2, 4, 4),
  W("std-storno", "stornoantraege", "S", 10, 1.5, 2, 4, 5),
  W("std-heute", "ueberschrift", null, 0, 5.5, 12, 1.5, 6, { titel: "Heute" }),
  W("std-zu-erledigen", "zuErledigen", "L", 0, 7, 8, 15, 9),
  W("std-meine-aufgaben", "meineAufgaben", "M", 8, 7, 4, 7, 7),
  // Topf (0101): fuer alle, gleich neben den eigenen Aufgaben.
  W("std-topf", "aufgabenOhneZustaendige", "M", 8, 14, 4, 7, 8),
  W("std-termine", "termine", "M", 8, 21, 4, 5, 10),
  W("std-mitarbeitende", "mitarbeitende", "S", 0, 22, 4, 3, 11),
  W("std-im-haus", "aufgabenImHaus", "L", 0, 26, 12, 6, 12),
  W("std-belegung", "ueberschrift", null, 0, 32, 12, 1.5, 13, { titel: "Belegung" }),
  W("std-freie-zimmer", "freieZimmer", "M", 0, 33.5, 4, 8, 14),
  W("std-zimmerliste", "zimmerliste", "L", 4, 33.5, 8, 8, 15),
  W("std-klientenliste", "klientenliste", "L", 0, 41.5, 12, 8, 16),
  W("std-kasse", "ueberschrift", null, 0, 49.5, 12, 1.5, 17, { titel: "Kasse" }),
  W("std-hauskasse", "hauskasse", "M", 0, 51, 4, 6, 18),
  W("std-buchungen", "letzteBuchungen", "L", 4, 51, 8, 6, 19),
];

/** Kurzbeschreibung der aktuellen Einstellungen fuer die leise Zeile unter dem Titel. */
export function widgetEinstellungText(
  w: Pick<StartseiteWidget, "typ" | "einstellungen">,
  standortName: (id: string) => string | undefined,
): string {
  const e = w.einstellungen;
  const def = WIDGETS[w.typ];
  const teile: string[] = [];
  if (def.einstellungen.includes("standort")) {
    const s = e.standort ?? { modus: "seite" as const };
    if (s.modus === "alle") teile.push("Alle meine Häuser");
    else if (s.modus === "auswahl") {
      const namen = (s.ids ?? []).map(standortName).filter((n): n is string => !!n);
      teile.push(namen.length === 0 ? "Kein Haus gewählt" : namen.length <= 2 ? namen.join(", ") : `${namen.length} Häuser`);
    }
  }
  if (w.typ === "ohneTagesbericht") {
    const t = e.schwelleTage ?? 7;
    teile.push(`älter als ${t} ${t === 1 ? "Tag" : "Tage"}`);
  }
  if (w.typ === "kostenuebernahmen") {
    const z = e.zeigen ?? ["bald", "ohne", "laufend"];
    if (!z.includes("laufend")) {
      const t = e.schwelleTage ?? 90;
      const was = [z.includes("bald") ? `endet in ${t} Tagen` : null, z.includes("ohne") ? "fehlt" : null].filter(Boolean);
      if (was.length) teile.push(was.join(" oder "));
    }
  }
  // "Heute" ist die Vorgabe und steht schon im Inhalt ("Heute keine Termine").
  if (w.typ === "termine" && e.zeitraum && e.zeitraum !== "heute") teile.push(TERMIN_ZEITRAUM_LABEL[e.zeitraum]);
  if (w.typ === "diagramm" && e.diagramm) {
    const k = KENNZAHLEN[e.diagramm.kennzahl];
    // Der Titel ist oft schon die Kennzahl; dann steht hier nur, was dazukommt.
    if (e.titel?.trim()) teile.unshift(k.label);
    if (k.form(e.diagramm.art) === "verlauf") teile.push(DIAGRAMM_ZEITRAUM_LABEL[e.diagramm.zeitraum ?? "12m"].split(",")[0]);
    const auf = e.diagramm.aufteilung ?? k.aufteilungen[0];
    // "je Haus", nicht "je haus": nur das erste Wort klein.
    if (auf !== "keine" && auf !== "amt") teile.push(DIAGRAMM_AUFTEILUNG_LABEL[auf].replace(/^Je/, "je"));
    if (e.diagramm.vorjahr) teile.push("mit Vorjahr");
  }
  if (w.typ === "zuErledigen" && e.quellen && e.quellen.length < ZU_ERLEDIGEN_QUELLEN.length) {
    teile.push(e.quellen.length === 0 ? "keine Quelle gewählt" : e.quellen.map((q) => ZU_ERLEDIGEN_QUELLE_LABEL[q]).join(", "));
  }
  return teile.join(" · ");
}

// ---------------------------------------------------------------------------
// Diagramme auf der Startseite (Konzept Dashboard, Stufe 2, 06.12.2026)
// ---------------------------------------------------------------------------

/**
 * Fester Katalog statt freier Abfrage (Entscheidung Dennis, 06.12.2026):
 * jede Kennzahl ist einmal geprueft, hat ihr Recht und ihre Standort-Sicht.
 * Alle Kennzahlen sind Summen -- eine Aufteilung "je Klient:in" gibt es
 * nicht, auch nicht bei der Kasse. Verlaeufe rechnet der Server aus den
 * vorhandenen Daten (Belegung, Kassenbuch, Erledigt-Datum), es gibt keine
 * zweite Tabelle mit Tageswerten.
 */
export type DiagrammKennzahl =
  | "auslastung"
  | "einAuszuege"
  | "kassenstand"
  | "kasseBewegung"
  | "aufgabenOffen"
  | "aufgabenErledigt"
  | "tagesberichte"
  | "kostenuebernahmenAmt"
  | "kostenuebernahmenRest";

export type DiagrammArt = "zahl" | "linie" | "flaeche" | "saeulen" | "balken" | "anteile" | "ring" | "tacho" | "tabelle";
export const DIAGRAMM_ART_LABEL: Record<DiagrammArt, string> = {
  zahl: "Zahl mit Verlauf",
  linie: "Linie",
  flaeche: "Fläche",
  saeulen: "Säulen",
  balken: "Balken",
  anteile: "Anteile",
  ring: "Ring",
  tacho: "Tacho",
  tabelle: "Tabelle",
};
export const DIAGRAMM_ARTEN: DiagrammArt[] = ["zahl", "linie", "flaeche", "saeulen", "balken", "anteile", "ring", "tacho", "tabelle"];

/** Schritte folgen dem Zeitraum: 30 Tage je Tag, 3 Monate je Woche, sonst je Monat. */
export type DiagrammZeitraum = "30t" | "3m" | "12m" | "jahr";
export const DIAGRAMM_ZEITRAUM_LABEL: Record<DiagrammZeitraum, string> = {
  "30t": "30 Tage, je Tag",
  "3m": "3 Monate, je Woche",
  "12m": "12 Monate, je Monat",
  jahr: "Dieses Jahr, je Monat",
};
export type DiagrammSchritt = "tag" | "woche" | "monat";
export const DIAGRAMM_SCHRITT: Record<DiagrammZeitraum, DiagrammSchritt> = { "30t": "tag", "3m": "woche", "12m": "monat", jahr: "monat" };

export type DiagrammAufteilung = "keine" | "haus" | "person" | "amt";
export const DIAGRAMM_AUFTEILUNG_LABEL: Record<DiagrammAufteilung, string> = {
  keine: "Nicht aufteilen",
  haus: "Je Haus",
  person: "Je Person",
  amt: "Je Amt",
};

export type DiagrammEinheit = "prozent" | "anzahl" | "cent";

/** "verlauf": Werte je Schritt ueber die Zeit. "stand": wie es heute aussieht, aufgeteilt. */
export type DiagrammForm = "verlauf" | "stand";

export interface DiagrammEinstellung {
  kennzahl: DiagrammKennzahl;
  art: DiagrammArt;
  zeitraum?: DiagrammZeitraum;
  aufteilung?: DiagrammAufteilung;
  /** Gestrichelt dasselbe ein Jahr frueher; nur bei Verlaeufen ohne Aufteilung. */
  vorjahr?: boolean;
  /** Werte am Ende der Linie bzw. am Balken. */
  beschriftung?: boolean;
}

export interface KennzahlBeschreibung {
  label: string;
  beschreibung: string;
  einheit: DiagrammEinheit;
  recht: { modul: string; aktion: string };
  /** Arten, die zu den Daten passen; die erste ist die Vorgabe. */
  arten: DiagrammArt[];
  aufteilungen: DiagrammAufteilung[];
  /** Ob die Art einen Verlauf zeigt (sonst den Stand von heute). */
  form: (art: DiagrammArt) => DiagrammForm;
  /** Warum eine Art nicht passt -- steht in der Auswahl neben der gestrichelten Art. */
  warumNicht?: string;
}

const VERLAUF_ARTEN: DiagrammArt[] = ["zahl", "linie", "flaeche", "saeulen", "tabelle"];
const immer = (f: DiagrammForm) => () => f;

export const KENNZAHLEN: Record<DiagrammKennzahl, KennzahlBeschreibung> = {
  auslastung: {
    label: "Auslastung",
    beschreibung: "Belegte Plätze im Verhältnis zu allen. Als Verlauf in Prozent, als Anteile, Ring oder Tacho der Stand von heute.",
    einheit: "prozent",
    recht: { modul: "zimmer", aktion: "ansehen" },
    arten: ["zahl", "linie", "flaeche", "saeulen", "anteile", "ring", "tacho", "tabelle"],
    aufteilungen: ["keine", "haus"],
    form: (a) => (a === "anteile" || a === "ring" || a === "tacho" ? "stand" : "verlauf"),
  },
  einAuszuege: {
    label: "Ein- und Auszüge",
    beschreibung: "Wie viele Menschen je Schritt eingezogen und ausgezogen sind.",
    einheit: "anzahl",
    recht: { modul: "zimmer", aktion: "ansehen" },
    arten: ["saeulen", "linie", "tabelle"],
    aufteilungen: ["keine"],
    form: immer("verlauf"),
    warumNicht: "Zwei Reihen über die Zeit passen nicht in ein Ganzes.",
  },
  kassenstand: {
    label: "Kassenstand Haus-Kasse",
    beschreibung: "Stand der Haus-Kasse am Ende jedes Schritts. Klientengelder zählen nicht mit.",
    einheit: "cent",
    recht: { modul: "kassenbuch", aktion: "ansehen" },
    arten: ["flaeche", "zahl", "linie", "tabelle"],
    aufteilungen: ["keine", "haus"],
    form: immer("verlauf"),
    warumNicht: "Ein Kassenstand ist kein Teil eines Ganzen.",
  },
  kasseBewegung: {
    label: "Einnahmen und Ausgaben",
    beschreibung: "Summe der Einnahmen und Ausgaben der Haus-Kasse je Schritt, ohne stornierte Buchungen.",
    einheit: "cent",
    recht: { modul: "kassenbuch", aktion: "ansehen" },
    arten: ["saeulen", "linie", "tabelle"],
    aufteilungen: ["keine"],
    form: immer("verlauf"),
    warumNicht: "Einnahmen und Ausgaben über die Zeit sind kein Ganzes.",
  },
  aufgabenOffen: {
    label: "Offene Aufgaben",
    beschreibung: "Offene Aufgaben mit Ort, davon überfällig. Je Haus oder, mit „Aufgaben koordinieren“, je Person.",
    einheit: "anzahl",
    recht: { modul: "aufgaben", aktion: "ansehen" },
    arten: ["balken", "zahl", "ring", "tabelle"],
    aufteilungen: ["haus", "person", "keine"],
    form: immer("stand"),
    warumNicht: "Der Stand von heute hat keinen Verlauf.",
  },
  aufgabenErledigt: {
    label: "Erledigte Aufgaben",
    beschreibung: "Wie viele Aufgaben mit Ort je Schritt erledigt wurden.",
    einheit: "anzahl",
    recht: { modul: "aufgaben", aktion: "ansehen" },
    arten: VERLAUF_ARTEN,
    aufteilungen: ["keine", "haus"],
    form: immer("verlauf"),
    warumNicht: "Ein Verlauf über die Zeit ist kein Teil eines Ganzen.",
  },
  tagesberichte: {
    label: "Geschriebene Tagesberichte",
    beschreibung: "Wie viele Tagesberichte je Schritt geschrieben wurden.",
    einheit: "anzahl",
    recht: { modul: "tagesberichte", aktion: "ansehen" },
    arten: VERLAUF_ARTEN,
    aufteilungen: ["keine", "haus"],
    form: immer("verlauf"),
    warumNicht: "Ein Verlauf über die Zeit ist kein Teil eines Ganzen.",
  },
  kostenuebernahmenAmt: {
    label: "Kostenübernahmen nach Amt",
    beschreibung: "Laufende Kostenübernahmen der Bewohner:innen, nach Amt gezählt.",
    einheit: "anzahl",
    recht: { modul: "kostenuebernahmen", aktion: "ansehen" },
    arten: ["ring", "balken", "tabelle"],
    aufteilungen: ["amt"],
    form: immer("stand"),
    warumNicht: "Eine Aufteilung nach Amt hat keinen Verlauf.",
  },
  kostenuebernahmenRest: {
    label: "Kostenübernahmen nach Restlaufzeit",
    beschreibung: "Laufende Kostenübernahmen der Bewohner:innen, nach verbleibender Zeit gruppiert.",
    einheit: "anzahl",
    recht: { modul: "kostenuebernahmen", aktion: "ansehen" },
    arten: ["balken", "ring", "tabelle"],
    aufteilungen: ["keine"],
    form: immer("stand"),
    warumNicht: "Eine Gruppierung nach Restlaufzeit hat keinen Verlauf.",
  },
};
export const DIAGRAMM_KENNZAHLEN = Object.keys(KENNZAHLEN) as DiagrammKennzahl[];

/** Ring nur bis fuenf Teile (Konzept, Entscheidung 11): darueber sind Balken genauer. */
export const RING_HOECHSTENS = 5;
/** Hoechstens vier Reihen; der Rest wird zu "Übrige". */
export const DIAGRAMM_REIHEN_HOECHSTENS = 4;

/**
 * Zahl und Tacho zeigen EINE Summe; eine Auslastung je Haus laesst sich
 * nicht zu einer Zahl addieren. Gleiches gilt fuer die kleine Kachel (S),
 * die immer als Zahl erscheint -- der Server rechnet sie deshalb ohne
 * Aufteilung.
 */
export function diagrammAlsSumme(e: DiagrammEinstellung, groesse: WidgetGroesse | null): boolean {
  return groesse === "S" || e.art === "zahl" || e.art === "tacho";
}

export function diagrammVorgabe(kennzahl: DiagrammKennzahl): DiagrammEinstellung {
  const k = KENNZAHLEN[kennzahl];
  // Ein Stand von heute hat keinen Zeitraum; der Server lehnt ihn dort ab.
  const verlauf = k.form(k.arten[0]) === "verlauf";
  return { kennzahl, art: k.arten[0], ...(verlauf ? { zeitraum: "12m" as const } : {}), aufteilung: k.aufteilungen[0] };
}

export interface DiagrammReihe {
  name: string;
  werte: number[];
  /** Sammelreihe aus allem jenseits der vierten: grau statt Reihenfarbe. */
  uebrige?: boolean;
  /** Der freie Rest eines Ganzen (freie Plaetze): als Spur gezeichnet, nicht als Farbe. */
  leer?: boolean;
}

export interface DiagrammDatenDto {
  kennzahl: DiagrammKennzahl;
  einheit: DiagrammEinheit;
  form: DiagrammForm;
  schritt: DiagrammSchritt | null;
  /** Verlauf: Beginn jedes Schritts als ISO-Datum. Stand: Namen der Teile (Haus, Person, Amt). */
  kategorien: string[];
  reihen: DiagrammReihe[];
  /** Dasselbe ein Jahr frueher, an denselben Kategorien. */
  vorjahr: number[] | null;
  /** Bei Anteilen und Tacho: das Ganze je Kategorie bzw. insgesamt (Plaetze). */
  gesamt: number[] | null;
  /** Kein Recht fuer die Kennzahl: das Widget zeigt einen Hinweis statt Zahlen. */
  ohneRecht?: boolean;
}

// --- Ämterliste (migrations/0102) ---------------------------------------------

export type AmtArt = "jugendamt" | "sozialamt" | "jobcenter" | "eingliederungshilfe" | "sonstiges";

export const AMT_ART_LABEL: Record<AmtArt, string> = {
  jugendamt: "Jugendamt",
  sozialamt: "Sozialamt",
  jobcenter: "Jobcenter",
  eingliederungshilfe: "Eingliederungshilfe",
  sonstiges: "Sonstiges",
};

export interface AmtDto {
  id: string;
  bezeichnung: string;
  art: AmtArt;
  adresse: string | null;
  telefon: string | null;
  email: string | null;
  /** Nicht mehr für neue Einträge wählbar; bestehende Zuordnungen bleiben. */
  ausgeblendet: boolean;
  /** Frühere Schreibweisen: die Suche findet das Amt auch darüber. */
  schreibweisen: string[];
  anzahlKlienten: number;
  anzahlKostenuebernahmen: number;
}

export interface AmtEingabe {
  bezeichnung: string;
  art: AmtArt;
  adresse?: string | null;
  telefon?: string | null;
  email?: string | null;
}

export interface AmtAendernEingabe extends Partial<AmtEingabe> {
  ausgeblendet?: boolean;
}

/** "gleich": derselbe Vergleichsschlüssel; "schreibweise": über eine frühere Schreibweise; "aehnlich": vermutlich dasselbe Amt. */
export interface AmtTrefferDto {
  amt: AmtDto;
  grund: "gleich" | "schreibweise" | "aehnlich";
  /** Bei "schreibweise": welche frühere Schreibweise gepasst hat. */
  ueber: string | null;
}

export interface AmtDoppelungDto {
  a: AmtDto;
  b: AmtDto;
}

export interface AmtZusammenfuehrenEingabe {
  quelleId: string;
  zielId: string;
  /** Je Kontaktfeld: wessen Angabe gilt, wenn beide eine haben (Standard: Ziel). */
  kontakt?: Partial<Record<"adresse" | "telefon" | "email", "quelle" | "ziel">>;
}

/**
 * Derselbe Vergleichsschlüssel wie amt_schluessel() in migrations/0102 --
 * die Datenbank verlässt sich für die Dublettensperre auf ihre Fassung, die
 * Oberfläche auf diese. Beide müssen gleich bleiben (Test in amt.e2e-spec).
 */
export function amtSchluessel(t: string): string {
  return t
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const AMT_KUERZEL: Record<string, string> = { ja: "jugendamt", jc: "jobcenter", lk: "landkreis", lkr: "landkreis", kr: "kreis", sa: "sozialamt" };
const AMT_FUELLWOERTER = new Set(["stadt", "landkreis", "kreis", "der", "die", "des", "fuer", "und", "amt"]);

/**
 * Der "Kern" eines Amtsnamens für die Ähnlichkeitsfrage: Kürzel ausgeschrieben
 * (JA = Jugendamt), Füllwörter wie "Stadt" oder "Kreis" weg, auch als
 * Vorsilbe ("Kreisjugendamt"). Bewusst nur für die Nachfrage, nie zum
 * automatischen Zusammenführen.
 */
export function amtKern(t: string): string {
  return amtSchluessel(t)
    .split(" ")
    .map((w) => AMT_KUERZEL[w] ?? w)
    .map((w) => w.replace(/^(stadt|kreis|landkreis)(?=jugendamt|sozialamt|jobcenter)/, ""))
    .filter((w) => w && !AMT_FUELLWOERTER.has(w))
    .join(" ");
}

function abstand(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 3) return 99;
  let vorher = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const jetzt = [i];
    for (let j = 1; j <= b.length; j++) {
      jetzt[j] = Math.min(vorher[j] + 1, jetzt[j - 1] + 1, vorher[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    vorher = jetzt;
  }
  return vorher[b.length];
}

/** Vermutlich dasselbe Amt? Gleicher Kern, oder höchstens ein (ab 12 Zeichen zwei) Buchstaben anders. */
export function aemterAehnlich(a: string, b: string): boolean {
  const ka = amtKern(a);
  const kb = amtKern(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  const erlaubt = Math.min(ka.length, kb.length) >= 12 ? 2 : 1;
  return abstand(ka, kb) <= erlaubt;
}

/** Gleich vor frueherer Schreibweise vor aehnlich; je Amt nur der beste Grund. Server (Nachfrage) und Auswahl teilen sie. */
export function amtTreffer(alle: AmtDto[], name: string): AmtTrefferDto[] {
  const s = amtSchluessel(name);
  if (!s) return [];
  const treffer: AmtTrefferDto[] = [];
  for (const amt of alle) {
    if (amtSchluessel(amt.bezeichnung) === s) {
      treffer.push({ amt, grund: "gleich", ueber: null });
      continue;
    }
    const sw = amt.schreibweisen.find((x) => amtSchluessel(x) === s);
    if (sw) {
      treffer.push({ amt, grund: "schreibweise", ueber: sw });
      continue;
    }
    const aehnlicheSw = [amt.bezeichnung, ...amt.schreibweisen].find((x) => aemterAehnlich(x, name));
    if (aehnlicheSw) treffer.push({ amt, grund: "aehnlich", ueber: aehnlicheSw === amt.bezeichnung ? null : aehnlicheSw });
  }
  const rang = { gleich: 0, schreibweise: 1, aehnlich: 2 } as const;
  return treffer.sort((a, b) => rang[a.grund] - rang[b.grund] || b.amt.anzahlKlienten - a.amt.anzahlKlienten);
}

/**
 * Mindestlaenge fuer jedes NEU vergebene Passwort (Pentest 13.12.2026, N4).
 * Laenge statt Zeichenklassen-Regeln: sie bringt nachweislich mehr und
 * zwingt niemanden zu "Passwort1!" (BSI ORP.4, NIST SP 800-63B).
 * Bestehende Passwoerter gelten weiter -- die Anmeldung prueft die Laenge
 * nicht, die Regel greift beim naechsten Aendern oder Zuruecksetzen. Ein
 * erzwungener Wechsel aller Konten waere mehr Last als Gewinn.
 * Server und Oberflaeche lesen denselben Wert.
 */
export const PASSWORT_MIN_LAENGE = 12;

// --- Aufnahme-Vorlagen (migrations/0103) ----------------------------------------

/**
 * Stammdaten-Felder, die eine Vorlage zusätzlich abfragen kann. Schlüssel =
 * Spalte in klient_stammdaten; dieselbe Liste steht als CHECK in 0103.
 */
export const KLIENT_VORLAGE_ZUSATZFELDER = {
  geburtsort: "Geburtsort",
  nationalitaet: "Nationalität",
  sprachen: "Sprachen",
  sorgeberechtigt: "Sorgeberechtigt",
  personensorgeberechtigte: "Personensorgeberechtigte",
  schule: "Schule",
  klassenstufe: "Klassenstufe",
  krankenkasse: "Krankenkasse",
  versichertennummer: "Versichertennummer",
  allergien: "Allergien",
  vorherige_einrichtung_traeger: "Vorherige Einrichtung",
} as const;
export type KlientVorlageZusatzfeld = keyof typeof KLIENT_VORLAGE_ZUSATZFELDER;

export interface KlientVorlageDto {
  id: string;
  bezeichnung: string;
  standortId: string | null;
  standortName: string | null;
  amtId: string | null;
  amtBezeichnung: string | null;
  betreuungsstunden: string | null;
  hzlRhythmus: HzlRhythmus | null;
  hzlAuszahlungsart: "bar" | "ueberweisung" | null;
  kuAbEinzug: boolean;
  zusatzfelder: KlientVorlageZusatzfeld[];
  formulare: { id: string; name: string }[];
}

export interface KlientVorlageEingabe {
  bezeichnung: string;
  standortId: string | null;
  amtId: string | null;
  betreuungsstunden: string | null;
  hzlRhythmus: HzlRhythmus | null;
  hzlAuszahlungsart: "bar" | "ueberweisung" | null;
  kuAbEinzug: boolean;
  zusatzfelder: KlientVorlageZusatzfeld[];
  formularIds: string[];
}

/** Was eine Vorlage anheften kann: veröffentlichte Klienten-Formulare. */
export interface KlientVorlageFormularWahlDto {
  id: string;
  name: string;
}

/* ==================================================================
   Rechte-Katalog. Steht bewusst in dieser Datei statt in einer eigenen:
   die API laedt das Paket zur Entwicklung als ESM direkt aus src/, wo ein
   relativer Import ohne Dateiendung nicht aufgeloest wird, und der
   CommonJS-Build (tsconfig.laufzeit.json) vertraegt keine .ts-Endung.
   ================================================================== */

/**
 * Lesart der Rechte-Registry (apps/api/src/rechte/registry.ts) fuer
 * Menschen: Kategorie > Baustein > Recht, mit deutscher Bezeichnung,
 * einem Satz Erklaerung und einer Stufe. Konzept: Rechte einstellen
 * (13.12.2026, /mnt/project-files/rechte-einstellen/).
 *
 * Bewusst KEINE zweite Wahrheit ueber Rechte: gespeichert wird weiter nur
 * account_typ_recht (eine fehlende Zeile = kein Zugriff), "sensibel" und
 * "nie delegierbar" kommen weiter aus der Registry des Servers. Der Katalog
 * sagt nur, wie die Zeilen gruppiert und benannt werden. Eine Stufe ist
 * deshalb nie gespeichert, sondern wird aus den Zeilen abgeleitet (CLAUDE.md
 * Regel 4) -- wer einzelne Rechte abwaehlt, sieht "Angepasst".
 *
 * Dass Katalog und Registry dieselben 75 Rechte kennen, prueft
 * apps/api/test/rechte-katalog.e2e-spec.ts. Ein neues Recht ohne
 * Katalogeintrag laesst die Tests scheitern, statt still in einer
 * Restgruppe zu landen.
 */

/**
 * Ansehen < Mitarbeiten < Verwalten: eine hoehere Stufe schliesst die
 * niedrigere ein. "besonders" steckt in KEINER Stufe -- Freigaben im
 * Vier-Augen-Verfahren, Exporte, Korrekturen an fremden Eintraegen. Sonst
 * gaebe ein Klick auf "Verwalten" nebenbei den DATEV-Export frei.
 */
export type RechtStufe = "ansehen" | "mitarbeiten" | "verwalten" | "besonders";
export type BausteinStufe = "kein" | "ansehen" | "mitarbeiten" | "verwalten";

export const STUFE_LABEL: Record<BausteinStufe, string> = {
  kein: "Kein Zugriff",
  ansehen: "Ansehen",
  mitarbeiten: "Mitarbeiten",
  verwalten: "Verwalten",
};

export const STUFE_ERKLAERUNG: Record<Exclude<BausteinStufe, "kein">, string> = {
  ansehen: "lesen",
  mitarbeiten: "zusätzlich eintragen und ändern",
  verwalten: "zusätzlich einrichten und entscheiden",
};

export interface RechtKatalogEintrag {
  modul: string;
  aktion: string;
  bezeichnung: string;
  erklaerung: string;
  stufe: RechtStufe;
  /**
   * Das Recht ist registriert und speicherbar, aber keine Stelle im Code
   * prueft es (Stand 13.12.2026). Der Editor sagt das offen, statt einen
   * Schalter anzubieten, der scheinbar etwas sperrt. Der Test in
   * rechte-katalog.e2e-spec.ts haelt diese Liste ehrlich: wird ein solches
   * Recht spaeter geprueft, muss die Markierung hier weg, sonst wird er rot.
   */
  ohneWirkung?: true;
}

export interface RechteBaustein {
  id: string;
  titel: string;
  beschreibung: string;
  rechte: RechtKatalogEintrag[];
}

export type RechteKategorieId = "akte" | "doku" | "wohnen" | "geld" | "zeit" | "team" | "traeger";

export interface RechteKategorie {
  id: RechteKategorieId;
  titel: string;
  bausteine: RechteBaustein[];
}

const r = (
  schluessel: string,
  bezeichnung: string,
  erklaerung: string,
  stufe: RechtStufe,
  ohneWirkung?: true
): RechtKatalogEintrag => {
  const [modul, aktion] = schluessel.split(".");
  return ohneWirkung
    ? { modul, aktion, bezeichnung, erklaerung, stufe, ohneWirkung }
    : { modul, aktion, bezeichnung, erklaerung, stufe };
};
// Fuer ein Recht, hinter dem (noch) keine Pruefung steht: r(..., true). Seit
// 0109 gibt es keins mehr; der Katalogtest meldet ein neues sofort.

export const RECHTE_KATALOG: readonly RechteKategorie[] = [
  {
    id: "akte",
    titel: "Klient:innen & Akte",
    bausteine: [
      {
        id: "klienten",
        titel: "Klient:innen",
        beschreibung: "Stammdaten und Akte der betreuten Menschen",
        rechte: [
          r("klienten.ansehen", "Klient:innen in der Suche finden", "Zeigt Klient:innen in der Suche oben. Welche Akten jemand öffnen kann, regelt die Standort-Zuordnung.", "ansehen"),
          r("klienten.lesen-akte", "Akte lesen", "Öffnet die Akte mit Stammdaten, Dokumenten und Berichten, auch den Aktenauszug als PDF.", "mitarbeiten"),
          r("klienten.anlegen", "Neue Klient:innen anlegen", "Legt eine neue Akte an und darf dabei ein fehlendes Amt in die Ämterliste aufnehmen. Einzug und Kostenübernahme im selben Schritt brauchen ihre eigenen Rechte.", "mitarbeiten"),
          r("klienten.bearbeiten", "Stammdaten ändern", "Ändert Stammdaten, Kontakte, Amt und Aktenzeichen.", "mitarbeiten"),
          r("klienten.aemter-verwalten", "Ämterliste pflegen", "Benennt Ämter um und führt doppelte Schreibweisen zusammen. Das wirkt auf alle Akten mit diesem Amt.", "verwalten"),
          r("klienten.vorlagen-verwalten", "Aufnahme-Vorlagen pflegen", "Legt Vorlagen an, die beim Anlegen einer Klient:in Einrichtung, Amt und Betreuung vorbelegen und Formulare anheften.", "verwalten"),
          r("klienten.archivieren", "Archivieren", "Beendet die Betreuung in der App und holt Akten aus dem Archiv zurück. Die Akte bleibt bis zur Löschfrist lesbar.", "verwalten"),
          r("klienten.anonymisieren", "Anonymisieren", "Entfernt Name und Geburtsdatum aus einer Akte. Das lässt sich nicht zurücknehmen.", "besonders"),
          r("klienten.exportieren", "Akte exportieren", "Lädt die Akte als ZIP oder PDF herunter. Die Daten verlassen damit die App.", "besonders"),
          r("klienten.zugang-verwalten", "Klienten-Zugang verwalten", "Richtet für Klient:innen einen eigenen Zugang ein oder sperrt ihn.", "besonders"),
        ],
      },
      {
        id: "verlauf",
        titel: "Verlauf der Akte",
        beschreibung: "Notizen, Telefonate, Gespräche und Entscheidungen",
        rechte: [
          r("verlauf.ansehen", "Verlauf lesen", "Liest die Einträge im Verlauf einer Akte.", "ansehen"),
          r("verlauf.anlegen", "Einträge schreiben", "Trägt Notizen, Telefonate und Gespräche ein.", "mitarbeiten"),
          r("verlauf.entscheidungen-anlegen", "Entscheidungen eintragen", "Hält eine Entscheidung fest. Sie bindet gegenüber Amt und Team.", "verwalten"),
          r("verlauf.korrigieren-fremde", "Fremde Einträge korrigieren", "Ändert Einträge anderer oder eigene, die älter als 24 Stunden sind. Der alte Stand bleibt in der Historie.", "besonders"),
        ],
      },
      {
        id: "anwaerter",
        titel: "Anwärter:innen",
        beschreibung: "Anfragen für einen Platz",
        rechte: [
          r("anwaerter.ansehen", "Anwärter:innen sehen", "Sieht die Warteliste und trägt Anfragen ein oder ändert sie. Annehmen und Ablehnen ist ein eigenes Recht.", "ansehen"),
          r("anwaerter.entscheiden", "Aufnehmen oder ablehnen", "Entscheidet über eine Anfrage.", "verwalten"),
        ],
      },
    ],
  },
  {
    id: "doku",
    titel: "Dokumentation",
    bausteine: [
      {
        id: "tagesberichte",
        titel: "Tagesberichte",
        beschreibung: "Tägliche Berichte je Klient:in",
        rechte: [
          r("tagesberichte.ansehen", "Tagesberichte in Übersichten", "Zeigt Tagesberichte auf der Startseite und im Akten-Export.", "ansehen"),
          r("tagesberichte.anlegen", "Tagesberichte schreiben", "Schreibt Berichte, korrigiert eigene, hängt Fotos und Schlagworte an.", "mitarbeiten"),
        ],
      },
      {
        id: "protokolle",
        titel: "Protokolle & Formulare",
        beschreibung: "Ausgefüllte Formulare, Vorlagen und PDFs",
        rechte: [
          r("protokolle.ansehen", "Protokolle lesen", "Liest ausgefüllte Formulare.", "ansehen"),
          r("protokolle.ausfuellen", "Formulare ausfüllen", "Füllt Formulare aus und schließt sie ab. Eigene Protokolle lassen sich immer korrigieren.", "mitarbeiten"),
          r("protokolle.formulare-verwalten", "Formulare gestalten", "Baut Formulare und PDF-Vorlagen, ändert sie und legt sie still.", "verwalten"),
          r("protokolle.pdf-extern", "PDF nach außen erstellen", "Erzeugt Berichte ans Amt und Briefe an Klient:innen. Das Dokument verlässt die Einrichtung.", "besonders"),
          r("protokolle.korrigieren-fremde", "Fremde Protokolle korrigieren", "Ändert die Dokumentation einer anderen Person. Grund und alter Stand bleiben erhalten.", "besonders"),
        ],
      },
    ],
  },
  {
    id: "wohnen",
    titel: "Wohnen",
    bausteine: [
      {
        id: "zimmer",
        titel: "Zimmer & Belegung",
        beschreibung: "Zimmer, Einzug und Auszug",
        rechte: [
          r("zimmer.ansehen", "Zimmer in der Suche finden", "Zeigt Zimmer in der Suche oben. Die Zimmerliste richtet sich nach der Standort-Zuordnung.", "ansehen"),
          r("zimmer.belegen", "Ein- und Auszug eintragen", "Trägt Einzug, Auszug und geplanten Auszug ein und korrigiert sie.", "mitarbeiten"),
          r("zimmer.bearbeiten", "Zimmer anlegen und ändern", "Legt Zimmer an, ändert sie und nimmt sie außer Betrieb.", "verwalten"),
          r("zimmer.voller-verlauf", "Volle Namen im Belegungsverlauf", "Ohne dieses Recht zeigt der Verlauf früherer Belegungen nur Initialen.", "besonders"),
          r("zimmer.kapazitaet-entscheiden", "Kapazitätsänderung bestätigen", "Bestätigt als zweite Person, wenn sich die Platzzahl eines Zimmers ändert.", "besonders"),
          r("zimmer.kosten-sehen", "Miete sehen", "Sieht und erfasst Miete und Vermieter:in von Wohnungen.", "besonders"),
        ],
      },
      {
        id: "standorte",
        titel: "Standorte",
        beschreibung: "Einrichtungen und ihr Steckbrief",
        rechte: [
          r("standorte.ansehen", "Standorte sehen", "Öffnet die Seite einer Einrichtung und ihren Steckbrief. Zur Auswahl in Listen stehen Einrichtungen allen zur Verfügung.", "ansehen"),
          r("standorte.bearbeiten", "Steckbrief pflegen", "Ändert Angaben und Raumplan einer Einrichtung.", "verwalten"),
          r("standorte.anlegen", "Standorte anlegen", "Legt eine neue Einrichtung an.", "verwalten"),
          r("standorte.vereinbarungen", "Vereinbarungen und Vergütung", "Sieht und pflegt Vereinbarungen mit Kostenträgern samt Vergütungssätzen.", "besonders"),
        ],
      },
    ],
  },
  {
    id: "geld",
    titel: "Geld",
    bausteine: [
      {
        id: "kassenbuch",
        titel: "Kassenbuch",
        beschreibung: "Bargeld und Konten der Klient:innen und des Hauses",
        rechte: [
          r("kassenbuch.ansehen", "Kassenbuch in Übersichten", "Zeigt Belege in der Suche, das HZL der Woche auf der Startseite und das Kassenbuch im Akten-Export.", "ansehen"),
          r("kassenbuch.buchen", "Buchen", "Trägt Ein- und Auszahlungen ein. Eine Buchung lässt sich nicht löschen, nur stornieren.", "mitarbeiten"),
          r("kassenbuch.typen-verwalten", "Buchungsarten pflegen", "Legt Buchungsarten, Regeln und Hauskonten an und ändert sie.", "verwalten"),
          r("kassenbuch.feste-kosten", "Feste Kosten festlegen", "Legt fest, was jeden Monat vom HZL abgezogen wird, und trägt Abweichungen bei einzelnen Klient:innen ein.", "besonders"),
          r("kassenbuch.storno-entscheiden", "Storno entscheiden", "Entscheidet als zweite Person über einen Stornoantrag.", "besonders"),
          r("kassenbuch.spartopf-freigeben", "Spartopf-Auszahlung freigeben", "Gibt als zweite Person eine Auszahlung aus dem Spartopf frei.", "besonders"),
          r("kassenbuch.startwert", "Startwert und Import", "Setzt den Anfangsbestand und übernimmt Buchungen aus dem Vorsystem.", "besonders"),
        ],
      },
      {
        id: "kostenuebernahmen",
        titel: "Kostenübernahmen",
        beschreibung: "Zusagen der Ämter",
        rechte: [
          r("kostenuebernahmen.ansehen", "Kostenübernahmen sehen", "Sieht Zusagen mit Amt und Laufzeit, in der Akte, auf der Startseite und im Export.", "ansehen"),
          r("kostenuebernahmen.anlegen", "Kostenübernahmen eintragen", "Trägt eine Zusage des Amts ein und beendet sie.", "mitarbeiten"),
        ],
      },
      {
        id: "rechnungen",
        titel: "Rechnungen",
        beschreibung: "Eingereichte Rechnungen und Auslagen",
        rechte: [
          r("rechnungen.ansehen", "Rechnungen im Akten-Export", "Nimmt Rechnungen in den Export einer Akte auf.", "ansehen"),
          r("rechnungen.status-wechseln", "Rechnungen entscheiden", "Genehmigt eine Rechnung, lehnt sie ab oder markiert sie als ausgezahlt.", "verwalten"),
        ],
      },
      {
        id: "buchhaltung",
        titel: "Buchhaltung & DATEV",
        beschreibung: "Übergabe an die Kanzlei",
        rechte: [
          r("buchhaltung.einstellen", "Konten zuordnen", "Legt fest, auf welche Konten die Kanzlei bucht.", "besonders"),
          r("buchhaltung.datev-export", "DATEV-Export erstellen", "Erzeugt den Buchungsstapel aller Standorte. Er verlässt den Träger.", "besonders"),
        ],
      },
    ],
  },
  {
    id: "zeit",
    titel: "Zeit & Planung",
    bausteine: [
      {
        id: "aufgaben",
        titel: "Aufgaben",
        beschreibung: "Aufgaben, Topf und Regeln",
        rechte: [
          r("aufgaben.ansehen", "Aufgaben ohne Zuständige sehen", "Zeigt auf der Startseite Aufgaben, die noch niemand übernommen hat. Eigene Aufgaben sieht jede:r immer.", "ansehen"),
          r("aufgaben.bearbeiten", "Aufgaben anlegen und erledigen", "Legt Aufgaben an, übernimmt sie aus dem Topf und hakt sie ab. Wessen Aufgaben, regelt „Aufgaben koordinieren“.", "mitarbeiten"),
          r("aufgaben.koordinieren", "Fremde Aufgaben steuern", "Ändert, erledigt oder löscht Aufgaben anderer und sieht Aufgaben je Person.", "verwalten"),
          r("aufgaben.regeln-verwalten", "Aufgabenregeln pflegen", "Legt Regeln an, die für viele Menschen automatisch Aufgaben erzeugen.", "verwalten"),
        ],
      },
      {
        id: "kalender",
        titel: "Kalender & Abwesenheiten",
        beschreibung: "Termintypen und Abwesenheiten anderer",
        rechte: [
          r("kalender.typen-verwalten", "Termintypen pflegen", "Legt Termintypen und Abwesenheitsgründe an und ändert Farbe und Reihenfolge.", "verwalten"),
          r("abwesenheiten.art-sehen", "Grund fremder Abwesenheiten sehen", "Sieht, ob jemand krank oder im Urlaub ist. Ohne das Recht steht dort nur „abwesend“.", "besonders"),
          r("abwesenheiten.verwalten", "Abwesenheiten für andere eintragen", "Trägt Abwesenheiten anderer ein und storniert sie. Für sich selbst darf das jede:r.", "besonders"),
        ],
      },
      {
        id: "stunden",
        titel: "Stunden",
        beschreibung: "Betreuungsleistungen als Grundlage der Abrechnung",
        rechte: [
          r("stunden.ansehen", "Stunden sehen", "Sieht gebuchte Leistungen.", "ansehen"),
          r("stunden.buchen", "Eigene Stunden buchen", "Bucht die eigene Leistung.", "mitarbeiten"),
          r("stunden.fuer-andere-buchen", "Für andere buchen", "Bucht Leistungen im Namen einer anderen Person.", "verwalten"),
          r("stunden.einstellungen-verwalten", "Leistungsarten und Kalender-Übernahme", "Pflegt Leistungsarten und legt fest, ob Kalendertermine als Betreuungszeit zählen.", "verwalten"),
          r("stunden.stornieren", "Fremde Buchungen stornieren", "Storniert Stunden anderer. Die eigene Buchung darf jede:r selbst stornieren.", "besonders"),
        ],
      },
      {
        id: "arbeitszeit",
        titel: "Arbeitszeit",
        beschreibung: "Zeiterfassung der Mitarbeitenden",
        rechte: [
          r("arbeitszeit.erfassen", "Eigene Arbeitszeit erfassen", "Stempelt und trägt die eigene Zeit ein.", "mitarbeiten"),
          r("arbeitszeit.regelwerk", "Regelwerk pflegen", "Pflegt Tarif und Dienstarten.", "verwalten"),
          r("arbeitszeit.team-sehen", "Arbeitszeit anderer sehen", "Sieht Zeiten und Salden anderer Mitarbeitender.", "besonders"),
          r("arbeitszeit.korrigieren", "Arbeitszeit anderer korrigieren", "Ändert erfasste Zeiten anderer. Der Träger haftet für diesen Nachweis.", "besonders"),
          r("arbeitszeit.abzeichnen", "Monate abzeichnen", "Zeichnet den Monat einer Person ab oder gibt ihn zurück.", "besonders"),
          r("arbeitszeit.vertrag", "Vertragsdaten pflegen", "Sieht und ändert Wochenstunden und Personalnummer anderer.", "besonders"),
          r("arbeitszeit.lohnexport", "Lohnexport erstellen", "Erzeugt die Datei für die Lohnabrechnung.", "besonders"),
        ],
      },
    ],
  },
  {
    id: "team",
    titel: "Team & Organisation",
    bausteine: [
      {
        id: "mitarbeitende",
        titel: "Mitarbeitende",
        beschreibung: "Konten der Kolleg:innen",
        rechte: [
          r("mitarbeitende.ansehen", "Mitarbeitende in der Suche finden", "Zeigt Kolleg:innen in der Suche oben.", "ansehen"),
          r("mitarbeitende.anlegen", "Mitarbeitende anlegen", "Legt ein neues Konto an, erstellt Links zum Zurücksetzen des Passworts und meldet Personen auf allen Geräten ab.", "verwalten"),
          r("mitarbeitende.standort-zuweisen", "Standorte zuweisen", "Legt fest, an welchen Standorten jemand arbeitet und was die Person damit sieht.", "verwalten"),
          r("mitarbeitende.deaktivieren", "Konto sperren und entsperren", "Sperrt eine Person sofort aus oder lässt sie wieder herein. Gelöscht wird nichts.", "besonders"),
        ],
      },
      {
        id: "organigramm",
        titel: "Organigramm & Rechte",
        beschreibung: "Aufbau des Trägers und wer was darf",
        rechte: [
          r("organigramm.ansehen", "Organigramm sehen", "Sieht Einheiten und Positionen.", "ansehen"),
          r("organigramm.personendaten-sehen", "Namen im Organigramm sehen", "Sieht, wer welche Position besetzt. Ohne das Recht bleiben die Plätze namenlos.", "mitarbeiten"),
          r("organigramm.bearbeiten", "Organigramm ändern", "Legt Einheiten und Positionen an, verschiebt und besetzt sie.", "verwalten"),
          r("organigramm.manage-permissions", "Rechte vergeben", "Ändert diese Rechte-Einstellung und den Rang von Personen. Lässt sich nie per Vertretung weitergeben.", "besonders"),
        ],
      },
      {
        id: "chat",
        titel: "Nachrichten",
        beschreibung: "Chat im Team",
        rechte: [
          r("chat.kanal-zugriff", "Nachrichten nutzen", "Ohne dieses Recht ist der Chat für das Konto ausgeschaltet. Fremde Nachrichten kann niemand mitlesen, auch die Leitung nicht.", "mitarbeiten"),
        ],
      },
    ],
  },
  {
    id: "traeger",
    titel: "Träger-Einstellungen",
    bausteine: [
      {
        id: "mandanten",
        titel: "Träger",
        beschreibung: "Erscheinungsbild und Datenschutz",
        rechte: [
          r("mandanten.branding-bearbeiten", "Farbe und Logo ändern", "Ändert die Trägerfarbe, das Logo und das Briefpapier der PDFs.", "verwalten"),
          r("mandanten.datenschutz-bearbeiten", "Löschfristen ändern", "Legt fest, wann Inhalte unwiderruflich gelöscht werden.", "besonders"),
        ],
      },
      {
        id: "rueckmeldungen",
        titel: "Rückmeldungen",
        beschreibung: "Ideen und Fehler aus der App",
        rechte: [
          r("rueckmeldungen.verwalten", "Rückmeldungen sichten und freigeben", "Liest Meldungen des Teams und entscheidet, ob der Hersteller sie sehen darf.", "besonders"),
        ],
      },
    ],
  },
];

export const rechtSchluessel = (e: { modul: string; aktion: string }): string => `${e.modul}.${e.aktion}`;

const RANG: Record<Exclude<RechtStufe, "besonders">, number> = { ansehen: 1, mitarbeiten: 2, verwalten: 3 };

/** Die Stufen, die ein Baustein ueberhaupt anbietet (in Reihenfolge). Leer = nur Einzelrechte. */
export function bausteinStufen(b: RechteBaustein): Exclude<BausteinStufe, "kein">[] {
  return (["ansehen", "mitarbeiten", "verwalten"] as const).filter((s) => b.rechte.some((x) => x.stufe === s));
}

/** Alle Rechte, die eine Stufe einschaltet (inklusive der niedrigeren). Besondere Rechte nie. */
export function rechteDerStufe(b: RechteBaustein, stufe: BausteinStufe): RechtKatalogEintrag[] {
  if (stufe === "kein") return [];
  return b.rechte.filter((x) => x.stufe !== "besonders" && RANG[x.stufe] <= RANG[stufe]);
}

/**
 * Leitet die Stufe aus der Menge erlaubter Schluessel ab. "angepasst", wenn
 * die erlaubten Stufenrechte keiner Stufe genau entsprechen (z. B. Verwalten
 * ohne "Standorte anlegen"). Besondere Rechte zaehlen dabei nicht mit.
 */
export function bausteinStufeAbleiten(b: RechteBaustein, erlaubt: ReadonlySet<string>): BausteinStufe | "angepasst" {
  const stufenRechte = b.rechte.filter((x) => x.stufe !== "besonders");
  const an = new Set(stufenRechte.filter((x) => erlaubt.has(rechtSchluessel(x))).map(rechtSchluessel));
  for (const s of ["kein", ...bausteinStufen(b)] as BausteinStufe[]) {
    const soll = new Set(rechteDerStufe(b, s).map(rechtSchluessel));
    if (soll.size === an.size && [...soll].every((k) => an.has(k))) return s;
  }
  return "angepasst";
}

export function alleKatalogRechte(): RechtKatalogEintrag[] {
  return RECHTE_KATALOG.flatMap((k) => k.bausteine.flatMap((b) => b.rechte));
}
