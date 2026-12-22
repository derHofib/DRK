import { anzeigenAlsKopf } from "./anzeigenAls";
import type {
  AmtAendernEingabe,
  AmtDoppelungDto,
  KlientVorlageDto,
  KlientVorlageEingabe,
  KlientVorlageFormularWahlDto,
  KlientVorlageZusatzfeld,
  AmtDto,
  AmtEingabe,
  AmtTrefferDto,
  AmtZusammenfuehrenEingabe,
  AufgabeRegelDto,
  Baustein,
  AufgabeRegelEingabe,
  AufgabeRegelPlanDto,
  AufgabeRegelProbeDto,
  AufgabeRegelVorlageDto,
  ArbeitszeitDienstDto,
  KlientExportAnfrageDto,
  KlientExportInhaltDto,
  ArbeitszeitEinstellungDto,
  ArbeitszeitLohnVorschauDto,
  ArbeitszeitMonatDto,
  ArbeitszeitRechteDto,
  ArbeitszeitRegelwerkDto,
  ArbeitszeitRegelwerkWerte,
  ArbeitszeitStatusDto,
  ArbeitszeitTeamDto,
  ArbeitszeitVerlaufDto,
  ArbeitszeitZeitart,
  DienstartDto,
  MitarbeiterVertragDto,
  PdfExportAngebotDto,
  PdfExportDto,
  PdfGestaltung,
  PdfLage,
  PdfStart,
  PdfStartvorlageDto,
  EigenerBausteinDto,
  PdfZielgruppe,
  TraegerAngabenDto,
  TraegerDateiDto,
  FeldWerte,
  KlientEintragAenderungDto,
  KlientEintragAnlegenDto,
  KlientEintragDto,
  VerlaufDto,
  VerlaufRechteDto,
  AngeheftetesProtokollEingabe,
  Anheftpunkt,
  FormularAngebotDto,
  FormularAnheftung,
  FormularDefinition,
  FormularDetailDto,
  FormularKennzahlenDto,
  FormularVerwaltungDto,
  ProtokollAenderungDto,
  ProtokollDto,
  ZuUnterschreibenDto,
  ProtokolleRechteDto,
  ProtokollKurzDto,
  DokumentationsAngebotDto,
  AnwaerterDto,
  DatevEinstellungDto,
  DatevEinstellungenDto,
  DatevExportDto,
  DatevVerlaufDto,
  DatevVorpruefungDto,
  EinstellungenRechteDto,
  RueckmeldungBerechtigungDto,
  RueckmeldungDetailDto,
  RueckmeldungEntscheidung,
  RueckmeldungListeDto,
  RueckmeldungMeineDto,
  RueckmeldungStatus,
  RueckmeldungArt,
  RueckmeldungKontext,
  RueckmeldungPrioritaet,
  ChatAnfrageAnnahmeDto,
  ChatAnfrageDto,
  ChatAnfrageEingabe,
  ChatAnfrageZielDto,
  MitarbeiterProfilEigenDto,
  MitarbeiterProfilFuerKlientDto,
  MitarbeiterProfilKollegeDto,
  ChatDto,
  ChatKontaktDto,
  TerminKontaktDto,
  ChatKontaktEingabe,
  ChatNachrichtDto,
  ChatNachrichtEingabe,
  ChatNachrichtenSeiteDto,
  KlientEmailAenderungLinkDto,
  KlientEmailAendernPruefungDto,
  KlientZugangDto,
  TerminAnlegenEingabe,
  AbwesenheitAnlegenEingabe,
  AbwesenheitDto,
  AbwesenheitRechteDto,
  TerminAntwort,
  TerminDto,
  TerminTypAendernEingabe,
  AbwesenheitGrundAendernEingabe,
  AbwesenheitGrundDto,
  AbwesenheitGrundEingabe,
  LeistungsartAendernEingabe,
  LeistungsartDto,
  LeistungsartEingabe,
  TerminTypDto,
  TerminTypEingabe,
  AnwaerterStatus,
  AccountTypDto,
  AccountTypReichweite,
  AufgabeDto,
  AufgabenAnzahlDto,
  AufgabenAnsicht,
  AufgabenZaehlerDto,
  AufgabeVerlaufDto,
  AufgabenImHausDto,
  FreigabeDto,
  AufgabePrioritaet,
  AufgabeWiederholung,
  BelegungsverlaufEintragDto,
  BenutzerAehnlichDto,
  BenutzerAngelegtDto,
  BenutzerAnlegenDto,
  BenutzerNamensaenderungDto,
  MitarbeiterAnlegenRechteDto,
  MitarbeiterVorlageDto,
  MitarbeiterVorlageEingabe,
  BenutzerListEintragDto,
  EinladungDto,
  EinladungInfoDto,
  EinladungTotpDto,
  DashboardDto,
  StartseiteDto,
  StartseiteDatenDto,
  StartseiteWidget,
  DelegationDto,
  StandortSichtVorschauDto,
  HilfeplanDto,
  HzlRhythmus,
  KassenbuchungDto,
  KassenbuchSaldenDto,
  KassenbuchUeberblickDto,
  KassenbuchungVerlaufDto,
  KassenbuchungTypDto,
  KassenbuchTeilEingabe,
  KassenbuchEinstellungDto,
  KassenbuchImportDto,
  KassenbuchImportEingabe,
  KassenbuchImportPruefungDto,
  KassenbuchNachArtDto,
  KassenbuchStartwertEingabe,
  KassenbuchUebernahmeDto,
  KassenbuchVorgabeDto,
  KassenbuchVerwendung,
  KassenbuchBelegDto,
  HauskontoArtDto,
  HauskontoAbschlagDto,
  HausUebersichtDto,
  HausDetailDto,
  FesteKostenBetragEingabe,
  FesteKostenDto,
  FesteKostenEingabe,
  FesteKostenPersonEingabe,
  FesteKostenVorschauDto,
  KlientFesteKostenDto,
  AuszahlungsregelDto,
  AuszahlungsregelEingabe,
  MonatsumbuchungDto,
  AuszahlungsplanTeilDto,
  SpartopfAntragDto,
  KlientDetailDto,
  KlientKontaktDto,
  KlientListEintragDto,
  KlientStammdatenDto,
  KostenuebernahmeDto,
  LoginRequest,
  LoginResponse,
  MandantDto,
  OrgUnitDto,
  OrganigrammAnordnung,
  OrganigrammAnsichtDto,
  OrganigrammKachelFeld,
  PositionDto,
  RechnungDetailDto,
  RechnungDto,
  RechnungStatus,
  RechtRegistryEintragDto,
  SimulationDto,
  StandortDto,
  StandortUebersichtDto,
  RaumplanDto,
  TagDto,
  TagesberichtAenderungDto,
  StundenbuchungDto,
  StundenHerkunft,
  StundenSummeDto,
  StundenVormerkungDto,
  KalenderStundenEinstellungenDto,
  Leistungsart,
  TagesberichtDto,
  TotpEinrichtenResponse,
  WochenuebersichtEintragDto,
  SucheErgebnisDto,
  SucheGruppe,
  ZimmerListEintragDto,
  ZimmerAktualisierenEingabe,
  ZimmerAnlegenEingabe,
  ZimmerFotoDto,
  ZimmerInventarDto,
  ZimmerInventarEingabe,
  ZimmerMerkmalDto,
  ZimmerMieteEingabe,
  ZimmerNummerTrefferDto,
  ZimmerSerieEingabe,
  ZimmerSerieErgebnisDto,
  ZimmerSteckbriefDto,
  ZimmerVorlageDto,
  ZimmerVorlageEingabe,
  ZimmerZaehlerDto,
  ZimmerZaehlerEingabe,
  ZimmerZaehlerstandAnlass,
  StandortAenderungDto,
  StandortAngebotsform,
  StandortListenEintragDto,
  StandortSteckbriefDto,
  StandortKontaktDto,
  StandortKontaktEingabe,
  StandortVereinbarungAenderung,
  StandortVereinbarungDto,
  StandortVereinbarungEingabe,
  MitarbeiterZustaendigkeitDto,
} from "@zimmerakte/shared";

const TOKEN_KEY = "zimmerakte_token";

export interface KassenbuchungAnlegenPayload {
  klientId?: string;
  standortId?: string;
  datum: string;
  betragCent: number;
  verwendungszweck?: string;
  /** Bei einer Sammelbuchung (teile) leer. */
  typId?: string;
  isoJahr?: number;
  isoWoche?: number;
  unterschriftBase64?: string;
  teilnehmerKlientIds?: string[];
  teilnehmerBenutzerIds?: string[];
  zahlungsweg?: "bar" | "ueberweisung";
  zahlungsvermerk?: string;
  teile?: KassenbuchTeilEingabe[];
  spartopfAntragId?: string;
  /** Bankzahlung eines Hauses auf ein Hauskonto (nur mit Ueberweisung). */
  hauskontoArtId?: string;
}

/**
 * Fehler mit HTTP-Status: manche Aufrufer muessen 403 ("dieses Recht fehlt,
 * den Bereich gar nicht erst zeigen") von echten Fehlern unterscheiden --
 * allein am Meldungstext ginge das nicht.
 */
export class ApiFehler extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Feldgenaue Fehler, wo der Server sie liefert (Protokolle: { schluessel, meldung }[]). */
    readonly fehler?: { schluessel: string; meldung: string }[],
    /** Weitere Angaben des Servers: Pruefliste beim Veroeffentlichen, betroffenes Formular beim Tagesbericht. */
    readonly zusatz: { pruefung?: string[]; formularId?: string } = {}
  ) {
    super(message);
  }
}

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

function tokenUebernehmen<T extends { accessToken: string }>(antwort: T): T {
  setToken(antwort.accessToken);
  return antwort;
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

/**
 * Live-Rueckmeldung: ein abgelaufener/ungueltiger Token zeigte bisher nur
 * eine rote Fehlermeldung MITTEN in der laufenden Seite ("Token ungültig
 * oder abgelaufen."), die Seite blieb aber stehen -- wer nicht genau
 * hinsah, wusste nicht, dass er sich neu anmelden muss. App.tsx registriert
 * hier einmalig einen Handler, der stattdessen sofort zur Login-Seite
 * zurueckschaltet (mit einer kurzen, dezenten Erklaerung statt der rohen
 * Server-Meldung). Modul-globaler Callback statt Context/Redux: request()
 * unten ist eine einfache Funktion ausserhalb jeder Komponente, hat also
 * keinen anderen Weg, React-State zu erreichen.
 */
let beiSitzungAbgelaufen: ((warKlient: boolean) => void) | null = null;
export function aufSitzungAbgelaufen(fn: (warKlient: boolean) => void): void {
  beiSitzungAbgelaufen = fn;
}

/** Token verwerfen und App.tsx melden; ob es ein Klient-Token war, muss VOR dem Verwerfen gelesen werden. */
function sitzungBeenden(): void {
  const warKlient = istKlientToken();
  clearToken();
  beiSitzungAbgelaufen?.(warKlient);
}

/**
 * Reiner Anzeige-Hinweis ohne Signaturpruefung (z.B. "ist diese Aufgabe mir
 * zugewiesen?" in Aufgaben.tsx). Die Autoritaet bleibt der Server -- RLS und
 * die Rechtepruefung in aufgabe.service.ts werten app.benutzer_id aus dem
 * verifizierten JWT aus, nie diesen Wert hier.
 */
export function tokenBenutzerId(): string | null {
  const token = getToken();
  if (!token) return null;
  try {
    const nutzlast = token.split(".")[1];
    if (!nutzlast) return null;
    const json = atob(nutzlast.replace(/-/g, "+").replace(/_/g, "/"));
    const sub = JSON.parse(json)?.sub;
    return typeof sub === "string" ? sub : null;
  } catch {
    return null;
  }
}

/**
 * Welche Art Sitzung der gespeicherte Token ist. Bewusst aus dem JWT-Feld
 * `typ` gelesen statt in einem zweiten localStorage-Schluessel gemerkt: ein
 * zweiter Schluessel koennte vom Token abweichen (z. B. nach einem
 * ueberschriebenen Token in einem anderen Tab) und dann die falsche Shell
 * waehlen -- die Mitarbeitenden-Shell erzeugt mit einem Klient-Token nur
 * 401-Antworten und beendet damit die Sitzung. Reiner Anzeige-Hinweis wie
 * tokenBenutzerId(); die Autoritaet bleibt der Server.
 */
export function istKlientToken(): boolean {
  const token = getToken();
  if (!token) return false;
  try {
    const nutzlast = token.split(".")[1];
    if (!nutzlast) return false;
    return JSON.parse(atob(nutzlast.replace(/-/g, "+").replace(/_/g, "/")))?.typ === "klient_access";
  } catch {
    return false;
  }
}

/**
 * ohneToken: fuer Aufrufe vor/ausserhalb einer Sitzung (Klient-Login,
 * Einladungs- und E-Mail-Links). Ein noch gespeicherter Mitarbeitenden-Token
 * wuerde sonst mitgeschickt, und ein 401 der Link-Pruefung wuerde als
 * "Sitzung abgelaufen" die fremde Sitzung beenden.
 */
export interface TypRegelPayload {
  verwendung: KassenbuchVerwendung;
  hauskontoArtId: string | null;
  alsAbzug: boolean;
  belegNoetig: boolean;
}

/**
 * Token plus, im Modus "Anzeigen als", der Account-Typ (api/anzeigenAls.ts).
 * Der Modus-Header geht nur mit Token mit: ohne Sitzung gibt es nichts
 * anzuzeigen, und Einladungs-/Login-Aufrufe sollen ihn nie tragen.
 */
function authKopf(token: string | null): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}`, ...anzeigenAlsKopf() } : {};
}

async function request<T>(path: string, init?: RequestInit, ohneToken = false): Promise<T> {
  const token = ohneToken ? null : getToken();
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...authKopf(token),
      ...init?.headers,
    },
  });

  if (!res.ok) {
    // Die Raten-Schranke (@nestjs/throttler, siehe auth.controller.ts) gibt
    // eine englische Systemmeldung ("ThrottlerException: Too Many Requests")
    // zurueck, die roh angezeigt sonst wie ein Fehlerbild aussieht statt wie
    // eine verstaendliche Rueckmeldung -- deshalb hier fest uebersetzt, vor
    // jedem Body-Parsing.
    if (res.status === 429) {
      throw new Error(
        path.startsWith("/auth")
          ? "Zu viele Anmeldeversuche. Bitte warten Sie eine Minute, bevor Sie es erneut versuchen."
          : "Zu viele Anfragen in kurzer Zeit. Bitte warten Sie einen Moment."
      );
    }
    // Nur wenn WIR einen Token mitgeschickt haben, ist ein 401 ein
    // abgelaufener/ungueltiger Token (siehe auth.guard.ts) -- ein
    // fehlgeschlagener Login-Versuch selbst (falsches Passwort/falscher
    // Code) laeuft ohne Token und soll normal als Formularfehler erscheinen,
    // nicht ploetzlich zur Login-Seite "zurueckspringen".
    if (res.status === 401 && token) {
      sitzungBeenden();
    }
    const body = await res.json().catch(() => ({ message: res.statusText }));
    throw new ApiFehler(
      body.message ?? `Anfrage fehlgeschlagen (${res.status})`,
      res.status,
      Array.isArray(body.fehler) ? body.fehler : undefined,
      {
        pruefung: Array.isArray(body.pruefung) ? body.pruefung : undefined,
        formularId: typeof body.formularId === "string" ? body.formularId : undefined,
      }
    );
  }

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

// Fuer Binaerdateien (Bilder, PDFs) statt JSON -- deshalb nicht ueber
// request<T>(), das braucht ausserdem den Auth-Header, den ein rohes
// <img src="..."> nicht mitschickt.
function stundenFilterText(filter: Record<string, string | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(filter)) if (v) q.set(k, v);
  const text = q.toString();
  return text ? `?${text}` : "";
}

async function blobUrl(path: string): Promise<string> {
  const token = getToken();
  const res = await fetch(`/api${path}`, {
    headers: authKopf(token),
  });
  if (!res.ok) throw new Error(`Datei konnte nicht geladen werden (${res.status})`);
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

// Wie grundrissHochladen: roher Body statt JSON, deshalb nicht ueber request().
async function profilbildHochladen(path: string, datei: File): Promise<{ version: string }> {
  const token = getToken();
  const res = await fetch(`/api${path}`, {
    method: "PUT",
    headers: { "Content-Type": datei.type, ...authKopf(token) },
    body: datei,
  });
  if (res.status === 401 && token) sitzungBeenden();
  if (!res.ok) {
    if (res.status === 413) throw new Error("Das Foto ist zu groß (maximal 15 MB).");
    const body = await res.json().catch(() => ({ message: res.statusText }));
    throw new Error(body.message ?? `Hochladen fehlgeschlagen (${res.status})`);
  }
  return res.json();
}

// Zimmerfoto (migrations/0111): roher Body wie beim Profilbild.
async function zimmerFotoHochladen(zimmerId: string, datei: File, beschriftung: string | null): Promise<ZimmerFotoDto[]> {
  const token = getToken();
  const q = beschriftung ? `?beschriftung=${encodeURIComponent(beschriftung)}` : "";
  const res = await fetch(`/api/zimmer/${zimmerId}/fotos${q}`, {
    method: "POST",
    headers: { "Content-Type": datei.type, ...authKopf(token) },
    body: datei,
  });
  if (res.status === 401 && token) sitzungBeenden();
  if (!res.ok) {
    if (res.status === 413) throw new Error("Das Foto ist zu groß (maximal 15 MB).");
    const body = await res.json().catch(() => ({ message: res.statusText }));
    throw new Error(body.message ?? `Hochladen fehlgeschlagen (${res.status})`);
  }
  return res.json();
}

// Beleg (Foto/PDF) an eine Buchung: roher Body wie beim Profilbild.
async function belegHochladen(kassenbuchungId: string, datei: File): Promise<KassenbuchBelegDto[]> {
  const token = getToken();
  const res = await fetch(`/api/kassenbuchungen/${kassenbuchungId}/belege?name=${encodeURIComponent(datei.name || "Beleg")}`, {
    method: "POST",
    headers: { "Content-Type": datei.type || "application/octet-stream", ...authKopf(token) },
    body: datei,
  });
  if (res.status === 401 && token) sitzungBeenden();
  if (!res.ok) {
    if (res.status === 413) throw new Error("Die Datei ist zu groß (maximal 15 MB).");
    const body = await res.json().catch(() => ({ message: res.statusText }));
    throw new Error(body.message ?? `Hochladen fehlgeschlagen (${res.status})`);
  }
  return res.json();
}

async function profilbildEntfernen(path: string): Promise<void> {
  const token = getToken();
  const res = await fetch(`/api${path}`, { method: "DELETE", headers: authKopf(token) });
  if (res.status === 401 && token) sitzungBeenden();
  if (!res.ok) throw new Error(`Entfernen fehlgeschlagen (${res.status})`);
}

// Anders als blobUrl() oben (fuer "im Browser anzeigen") stoesst das hier
// einen echten Datei-Download mit eigenem Dateinamen an -- dafuer gab es
// bisher kein Muster im Projekt (alle bisherigen Downloads waren "in neuem
// Tab oeffnen"). Ein kurzlebiges <a download> ist der uebliche Weg dafuer.
async function dateiHerunterladen(path: string, dateiname: string): Promise<void> {
  const token = getToken();
  const res = await fetch(`/api${path}`, {
    headers: authKopf(token),
  });
  if (!res.ok) throw new Error(`Datei konnte nicht geladen werden (${res.status})`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = dateiname;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

// POST mit JSON, Antwort ein PDF (Vorschau im Export-Editor, Export aus der
// Akte). Fehler kommen weiter als JSON und werden lesbar weitergereicht.
async function pdfAnfordern(path: string, body: unknown): Promise<Blob> {
  const token = getToken();
  const res = await fetch(`/api${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authKopf(token) },
    body: JSON.stringify(body),
  });
  if (res.status === 401 && token) sitzungBeenden();
  if (!res.ok) {
    const b = await res.json().catch(() => ({ message: res.statusText }));
    throw new ApiFehler(b.message ?? `PDF konnte nicht erzeugt werden (${res.status})`, res.status);
  }
  return res.blob();
}

// POST mit JSON, Antwort eine Datei zum Speichern (Lohnexport). Der
// Dateiname kommt aus Content-Disposition, weil nur der Server weiss, ob
// LODAS (.txt) oder CSV entsteht und welcher Monat drinsteht.
async function dateiPerPostHerunterladen(path: string, body: unknown, ersatzname: string): Promise<void> {
  const token = getToken();
  const res = await fetch(`/api${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authKopf(token) },
    body: JSON.stringify(body),
  });
  if (res.status === 401 && token) sitzungBeenden();
  if (!res.ok) {
    const b = await res.json().catch(() => ({ message: res.statusText }));
    throw new ApiFehler(b.message ?? `Datei konnte nicht erzeugt werden (${res.status})`, res.status);
  }
  const kopf = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "");
  const dateiname = kopf ? decodeURIComponent(kopf[1]) : ersatzname;
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = dateiname;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export interface ArbeitszeitStempelEingabe {
  aktion: "beginn" | "wechsel" | "ende";
  zeitart?: ArbeitszeitZeitart;
  dienstartId?: string | null;
  standortId?: string | null;
  /** Nur aus der Offline-Warteschlange: wann tatsaechlich gedrueckt wurde. */
  geraetezeit?: string;
  pause?: { beginn: string; ende: string } | null;
  keinePauseMoeglich?: boolean;
}

export interface ArbeitszeitDienstEingabe {
  benutzerId?: string;
  dienstartId?: string | null;
  standortId?: string | null;
  abschnitte: { zeitart: ArbeitszeitZeitart; beginn: string; ende: string }[];
  grund: string;
}

export interface MitarbeiterVertragEingabe {
  giltAb: string;
  wochenminuten: number | null;
  personalnummer: string | null;
  minijob: boolean;
  jugendlich: boolean;
  kontoUebertragMinuten: number;
}

export interface PdfExportSpeichernEingabe {
  name: string;
  zielgruppe: PdfZielgruppe;
  logoId: string | null;
  gestaltung: PdfGestaltung;
}

export interface ChatUngelesenDto {
  ungelesen: number;
  offeneAnfragen?: number;
}

export interface KlientIchDto {
  klientId: string;
  anzeigename: string;
  mandant: { id: string; name: string; akzentfarbe: string; dunkelGrundfarbe: string };
}

export interface KlientEinladungDto {
  einladungsLink: string;
  laeuftAbAm: string;
}

/** Server-Sent-Event aus GET /chat/ereignisse; bewusst offen typisiert, damit neue Arten den Client nicht brechen. */
export interface ChatEreignis {
  chatId: string | null;
  art: "nachricht" | "teilnehmer" | "chat" | "resync" | "anfrage" | "reaktion" | (string & {});
  anfrageId?: string;
  /** Nur bei art "reaktion": an welcher Nachricht sich etwas geaendert hat. */
  nachrichtId?: string;
}

const SSE_BACKOFF_START_MS = 1000;
const SSE_BACKOFF_MAX_MS = 30000;

/**
 * Abonniert den Chat-Stream per fetch statt EventSource: EventSource kann
 * keinen Authorization-Header senden, und den Token in die URL zu legen
 * wuerde ihn in Server- und Proxy-Logs tragen. Nach jedem Abbruch wird mit
 * wachsender Wartezeit (1 bis 30 s) neu verbunden; weil dabei Ereignisse
 * verloren gegangen sein koennen, wird nach einer WIEDER-Verbindung ein
 * synthetisches "resync" geliefert (der Server sendet es nur bei einem
 * eigenen DB-Abbruch). Rueckgabe: Funktion zum Beenden.
 */
export function abonniereChatEreignisse(onEreignis: (e: ChatEreignis) => void): () => void {
  const abbruch = new AbortController();
  let wartezeit = SSE_BACKOFF_START_MS;
  let schonVerbunden = false;

  async function lauf() {
    while (!abbruch.signal.aborted) {
      const token = getToken();
      if (!token) return;
      try {
        const res = await fetch("/api/chat/ereignisse", {
          headers: { ...authKopf(token), Accept: "text/event-stream" },
          signal: abbruch.signal,
        });
        if (res.status === 401) {
          sitzungBeenden();
          return;
        }
        // 403: der Chat ist fuer dieses Konto ausgeschaltet (chat.kanal-zugriff).
        // Nicht weiter anklopfen -- das aendert sich erst mit einer neuen Sitzung.
        if (res.status === 403) return;
        if (!res.ok || !res.body) throw new Error(`Stream abgelehnt (${res.status})`);
        wartezeit = SSE_BACKOFF_START_MS;
        if (schonVerbunden) onEreignis({ chatId: null, art: "resync" });
        schonVerbunden = true;

        const leser = res.body.getReader();
        const dekoder = new TextDecoder();
        let puffer = "";
        for (;;) {
          const { done, value } = await leser.read();
          if (done) break;
          puffer += dekoder.decode(value, { stream: true });
          let ende: number;
          while ((ende = puffer.indexOf("\n\n")) >= 0) {
            const block = puffer.slice(0, ende);
            puffer = puffer.slice(ende + 2);
            let ereignisName = "message";
            const daten: string[] = [];
            for (const zeile of block.split("\n")) {
              if (zeile.startsWith(":")) continue;
              if (zeile.startsWith("event:")) ereignisName = zeile.slice(6).trim();
              else if (zeile.startsWith("data:")) daten.push(zeile.slice(5).trimStart());
            }
            if (ereignisName !== "chat" || daten.length === 0) continue;
            try {
              onEreignis(JSON.parse(daten.join("\n")) as ChatEreignis);
            } catch {
              // Kaputtes Ereignis ueberspringen -- der naechste Stand kommt per REST.
            }
          }
        }
      } catch {
        if (abbruch.signal.aborted) return;
      }
      await new Promise<void>((fertig) => {
        const timer = window.setTimeout(fertig, wartezeit);
        abbruch.signal.addEventListener("abort", () => (window.clearTimeout(timer), fertig()), { once: true });
      });
      wartezeit = Math.min(wartezeit * 2, SSE_BACKOFF_MAX_MS);
    }
  }
  void lauf();
  return () => abbruch.abort();
}

export const api = {
  dashboard: (standortId?: string) => request<DashboardDto>(`/dashboard${standortId ? `?standortId=${standortId}` : ""}`),

  // Startseite "Heute" am Konto (Migration 0099). Die Daten kommen in einem
  // Aufruf fuer alle Widgets: die Drossel zaehlt 100 Anfragen je Minute.
  startseite: () => request<StartseiteDto>("/startseite"),
  startseiteSpeichern: (widgets: StartseiteWidget[]) =>
    request<StartseiteDto>("/startseite", { method: "PUT", body: JSON.stringify({ widgets }) }),
  startseiteZuruecksetzen: () => request<StartseiteDto>("/startseite", { method: "DELETE" }),
  startseiteDaten: (standortId?: string) =>
    request<StartseiteDatenDto>(`/startseite/daten${standortId ? `?standortId=${standortId}` : ""}`),

  login: (payload: LoginRequest) =>
    request<LoginResponse>("/auth/login", { method: "POST", body: JSON.stringify(payload) }),
  loginTotp: (pendingToken: string, code: string) =>
    request<{ accessToken: string }>("/auth/login/totp", {
      method: "POST",
      body: JSON.stringify({ pendingToken, code }),
    }),

  totpStatus: () => request<{ aktiviert: boolean }>("/auth/totp/status"),
  totpEinrichten: () => request<TotpEinrichtenResponse>("/auth/totp/einrichten", { method: "POST" }),
  // Passwort und 2FA aendern beendet alle bisherigen Anmeldungen (Migration
  // 0117); die Antwort traegt ein neues Token fuer DIESES Geraet. Hier
  // gespeichert statt in jeder Seite, damit es kein Aufrufer vergisst.
  totpAktivieren: (code: string) =>
    request<{ aktiviert: boolean; accessToken: string }>("/auth/totp/aktivieren", { method: "POST", body: JSON.stringify({ code }) }).then(
      tokenUebernehmen
    ),
  totpDeaktivieren: (code: string) =>
    request<{ aktiviert: boolean; accessToken: string }>("/auth/totp/deaktivieren", { method: "POST", body: JSON.stringify({ code }) }).then(
      tokenUebernehmen
    ),

  passwortAendern: (aktuellesPasswort: string, neuesPasswort: string) =>
    request<{ ok: true; accessToken: string }>("/auth/passwort", {
      method: "PATCH",
      body: JSON.stringify({ aktuellesPasswort, neuesPasswort }),
    }).then(tokenUebernehmen),
  /** Beendet alle Anmeldungen dieses Kontos, auch diese. */
  ueberallAbmelden: () => request<void>("/auth/abmelden-ueberall", { method: "POST" }),
  einladungInfo: (token: string) =>
    request<EinladungInfoDto>("/auth/einladung/info", { method: "POST", body: JSON.stringify({ token }) }),
  einladungTotp: (token: string) =>
    request<EinladungTotpDto>("/auth/einladung/totp", { method: "POST", body: JSON.stringify({ token }) }),
  einladungAnnehmen: (token: string, neuesPasswort: string, totp?: { secret: string; code: string }) =>
    request<{ traegerKennung: string; email: string }>("/auth/einladung/annehmen", {
      method: "POST",
      body: JSON.stringify({ token, neuesPasswort, totp }),
    }),
  passwortResetEinloesen: (token: string, neuesPasswort: string) =>
    request<{ ok: true }>("/auth/passwort-reset/einloesen", {
      method: "POST",
      body: JSON.stringify({ token, neuesPasswort }),
    }),

  eigenerMandant: () => request<MandantDto>("/mandant/me"),
  mandantAkzentfarbeSetzen: (akzentfarbe: string) =>
    request<MandantDto>("/mandant/me", { method: "PATCH", body: JSON.stringify({ akzentfarbe }) }),
  mandantDunkelGrundfarbeSetzen: (dunkelGrundfarbe: string) =>
    request<MandantDto>("/mandant/me", { method: "PATCH", body: JSON.stringify({ dunkelGrundfarbe }) }),
  mandantChatLoeschfristSetzen: (tage: number) =>
    request<MandantDto>("/mandant/me/chat-loeschfrist", { method: "PATCH", body: JSON.stringify({ tage }) }),
  mandantKlientLoeschfristSetzen: (tage: number | null) =>
    request<MandantDto>("/mandant/me/klient-loeschfrist", { method: "PATCH", body: JSON.stringify({ tage }) }),
  mandantRueckmeldungWeitergabeSetzen: (aktiv: boolean) =>
    request<MandantDto>("/mandant/me/rueckmeldung-weitergabe", { method: "PATCH", body: JSON.stringify({ aktiv }) }),
  mandantEinladung2faPflichtSetzen: (aktiv: boolean) =>
    request<MandantDto>("/mandant/me/einladung-2fa-pflicht", { method: "PATCH", body: JSON.stringify({ aktiv }) }),
  protokolleRechte: () => request<ProtokolleRechteDto>("/protokolle/rechte"),
  formulare: () => request<FormularVerwaltungDto[]>("/formulare"),
  formular: (id: string) => request<FormularDetailDto>(`/formulare/${id}`),
  formularKennzahlen: (id: string) => request<FormularKennzahlenDto>(`/formulare/${id}/kennzahlen`),
  formularAnlegen: (name: string, beschreibung: string | null) =>
    request<FormularDetailDto>("/formulare", { method: "POST", body: JSON.stringify({ name, beschreibung }) }),
  formularLoeschen: (id: string) => request<{ ok: true }>(`/formulare/${id}`, { method: "DELETE" }),
  formularEntwurfStarten: (id: string) => request<FormularDetailDto>(`/formulare/${id}/entwurf`, { method: "POST" }),
  formularEntwurfSpeichern: (id: string, definition: FormularDefinition) =>
    request<FormularDetailDto>(`/formulare/${id}/entwurf`, { method: "PUT", body: JSON.stringify({ definition }) }),
  formularEntwurfVerwerfen: (id: string) => request<FormularDetailDto>(`/formulare/${id}/entwurf`, { method: "DELETE" }),
  formularVeroeffentlichen: (id: string) => request<FormularDetailDto>(`/formulare/${id}/veroeffentlichen`, { method: "POST" }),
  formularEinstellungen: (
    id: string,
    e: { name: string; beschreibung: string | null; standortIds: string[]; anheftungen: FormularAnheftung[]; aufDokumentation: boolean }
  ) => request<FormularDetailDto>(`/formulare/${id}/einstellungen`, { method: "PUT", body: JSON.stringify(e) }),
  formularArchivieren: (id: string, archiviert: boolean) =>
    request<FormularDetailDto>(`/formulare/${id}/archivieren`, { method: "POST", body: JSON.stringify({ archiviert }) }),
  formularAngebot: (klientId: string, anheftpunkt?: Anheftpunkt) =>
    request<FormularAngebotDto[]>(
      `/formulare/angebot?klientId=${encodeURIComponent(klientId)}${anheftpunkt ? `&anheftpunkt=${anheftpunkt}` : ""}`
    ),
  /** Ohne klientId: alle sichtbaren Protokolle (Seite Dokumentation). */
  protokolle: (klientId?: string) =>
    request<ProtokollKurzDto[]>(`/protokolle${klientId ? `?klientId=${encodeURIComponent(klientId)}` : ""}`),
  protokoll: (id: string) => request<ProtokollDto>(`/protokolle/${id}`),
  protokollHistorie: (id: string) => request<ProtokollAenderungDto[]>(`/protokolle/${id}/historie`),
  protokollAnlegen: (formularId: string, klientId: string) =>
    request<ProtokollDto>("/protokolle", { method: "POST", body: JSON.stringify({ formularId, klientId }) }),
  /** Seite Dokumentation: Klient:in, Standort oder nichts -- je nach Zuordnung des Formulars. */
  dokumentAnlegen: (formularId: string, bezug: { klientId?: string | null; standortId?: string | null }) =>
    request<ProtokollDto>("/protokolle", { method: "POST", body: JSON.stringify({ formularId, ...bezug }) }),
  dokumentationsAngebot: () => request<DokumentationsAngebotDto[]>("/formulare/dokumentation"),
  protokollEntwurfSpeichern: (id: string, werte: FeldWerte) =>
    request<ProtokollDto>(`/protokolle/${id}/entwurf`, { method: "PUT", body: JSON.stringify({ werte }) }),
  protokollAbschliessen: (id: string, werte: FeldWerte) =>
    request<ProtokollDto>(`/protokolle/${id}/abschliessen`, { method: "POST", body: JSON.stringify({ werte }) }),
  protokollKorrigieren: (id: string, werte: FeldWerte, grund: string) =>
    request<ProtokollDto>(`/protokolle/${id}/korrektur`, { method: "POST", body: JSON.stringify({ werte, grund }) }),
  protokollEntwurfLoeschen: (id: string) => request<{ ok: true }>(`/protokolle/${id}`, { method: "DELETE" }),
  protokollUnterschreiben: (id: string, u: { baustein: string; platz: string; bild: string; ort: string | null; name: string | null }) =>
    request<ProtokollDto>(`/protokolle/${id}/unterschriften`, { method: "POST", body: JSON.stringify(u) }),
  zuUnterschreiben: () => request<ZuUnterschreibenDto[]>("/protokolle/zu-unterschreiben"),
  // PDF-Exporte je Formular (Migration 0082)
  pdfExportRechte: () => request<{ angabenBearbeiten: boolean; gestalten: boolean; extern: boolean }>("/pdf-exporte/rechte"),
  dokumentAngaben: () => request<TraegerAngabenDto>("/dokument-angaben"),
  dokumentAngabenSpeichern: (a: TraegerAngabenDto) =>
    request<TraegerAngabenDto>("/dokument-angaben", { method: "PUT", body: JSON.stringify(a) }),
  traegerDateien: () => request<TraegerDateiDto[]>("/traeger-dateien"),
  traegerDateiUrl: (id: string) => blobUrl(`/traeger-dateien/${id}`),
  traegerDateiLoeschen: (id: string) => request<{ geloescht: true }>(`/traeger-dateien/${id}`, { method: "DELETE" }),
  logoHochladen: async (datei: File): Promise<TraegerDateiDto> => {
    const token = getToken();
    const res = await fetch("/api/traeger-dateien/logo", {
      method: "POST",
      headers: {
        "Content-Type": datei.type || "application/octet-stream",
        "X-Dateiname": encodeURIComponent(datei.name),
        ...authKopf(token),
      },
      body: datei,
    });
    if (res.status === 401 && token) sitzungBeenden();
    if (!res.ok) {
      if (res.status === 413) throw new Error("Die Datei ist zu groß (höchstens 5 MB).");
      const body = await res.json().catch(() => ({ message: res.statusText }));
      throw new Error(body.message ?? `Upload fehlgeschlagen (${res.status})`);
    }
    return res.json() as Promise<TraegerDateiDto>;
  },
  pdfExporte: (formularId: string) => request<PdfExportDto[]>(`/formulare/${formularId}/pdf-exporte`),
  pdfExport: (id: string) => request<PdfExportDto>(`/pdf-exporte/${id}`),
  pdfExportAnlegen: (formularId: string, e: { name: string; vorlage?: PdfStart; zielgruppe?: PdfZielgruppe; kopieVon?: string; startvorlage?: string }) =>
    request<PdfExportDto>(`/formulare/${formularId}/pdf-exporte`, { method: "POST", body: JSON.stringify(e) }),
  pdfStartvorlagen: () => request<PdfStartvorlageDto[]>("/pdf-startvorlagen"),
  pdfAlsStartvorlage: (exportId: string, name: string) =>
    request<PdfStartvorlageDto>(`/pdf-exporte/${exportId}/als-startvorlage`, { method: "POST", body: JSON.stringify({ name }) }),
  pdfStartvorlageLoeschen: (id: string) => request<{ geloescht: true }>(`/pdf-startvorlagen/${id}`, { method: "DELETE" }),
  eigeneBausteine: () => request<EigenerBausteinDto[]>("/formular-bausteine"),
  eigenenBausteinMerken: (name: string, baustein: Baustein) =>
    request<EigenerBausteinDto>("/formular-bausteine", { method: "POST", body: JSON.stringify({ name, baustein }) }),
  eigenenBausteinLoeschen: (id: string) => request<{ geloescht: true }>(`/formular-bausteine/${id}`, { method: "DELETE" }),
  pdfExportSpeichern: (id: string, e: PdfExportSpeichernEingabe) =>
    request<PdfExportDto>(`/pdf-exporte/${id}`, { method: "PUT", body: JSON.stringify(e) }),
  pdfExportAlsStandard: (id: string) => request<PdfExportDto>(`/pdf-exporte/${id}/standard`, { method: "POST" }),
  pdfExportStilllegen: (id: string, stillgelegt: boolean) =>
    request<PdfExportDto>(`/pdf-exporte/${id}/stilllegen`, { method: "POST", body: JSON.stringify({ stillgelegt }) }),
  pdfExportVorschau: (
    formularId: string,
    e: PdfExportSpeichernEingabe & { protokollId?: string | null; standortId?: string | null; empfaenger?: string | null }
  ) => pdfAnfordern(`/formulare/${formularId}/pdf-exporte/vorschau`, e),
  /** „Passt es?“ im PDF-Designer: nur Ids der Bausteine, die nicht passen -- nie Inhalt. */
  pdfExportPruefen: (
    formularId: string,
    e: PdfExportSpeichernEingabe & { empfaenger?: string | null; laengste: boolean }
  ) => request<{ ueberlauf: string[]; seiten: number; lagen: PdfLage[] }>(`/formulare/${formularId}/pdf-exporte/pruefen`, { method: "POST", body: JSON.stringify(e) }),
  protokollPdfExporte: (protokollId: string) => request<PdfExportAngebotDto[]>(`/protokolle/${protokollId}/pdf-exporte`),
  protokollPdf: (protokollId: string, exportId: string, empfaenger: string | null) =>
    pdfAnfordern(`/protokolle/${protokollId}/pdf`, { exportId, empfaenger }),
  sammelPdf: (eintraege: { protokollId: string; exportId: string }[]) => pdfAnfordern("/protokolle/sammel-pdf", { eintraege }),
  einstellungenRechte: () => request<EinstellungenRechteDto>("/mandant/me/einstellungen-rechte"),

  // DATEV-Export (Kassenbuch -> Buchhaltung, migrations/0088)
  datevEinstellungen: () => request<DatevEinstellungenDto>("/buchhaltung/datev/einstellungen"),
  datevEinstellungenSpeichern: (payload: {
    einstellung: DatevEinstellungDto;
    kassen: { standortId: string; konto: number | null }[];
    typen: { typId: string; gegenkonto: number | null; buSchluessel: string | null }[];
  }) => request<DatevEinstellungenDto>("/buchhaltung/datev/einstellungen", { method: "PUT", body: JSON.stringify(payload) }),
  datevVorpruefung: (monat: string) => request<DatevVorpruefungDto>(`/buchhaltung/datev/vorpruefung?monat=${monat}`),
  datevExportieren: (monat: string) => request<DatevExportDto>("/buchhaltung/datev/exporte", { method: "POST", body: JSON.stringify({ monat }) }),
  datevVerlauf: () => request<DatevVerlaufDto>("/buchhaltung/datev/exporte"),
  datevExportHerunterladen: (id: string, dateiname: string) => dateiHerunterladen(`/buchhaltung/datev/exporte/${id}/datei`, dateiname),

  // Rueckmeldungen (Idee/Fehler melden, Freigabe durch die Geschaeftsfuehrung)
  rueckmeldungMelden: (eingabe: {
    art: RueckmeldungArt;
    titel: string;
    beschreibung: string;
    erwartet?: string;
    prioritaet: RueckmeldungPrioritaet;
    kontext: RueckmeldungKontext;
  }) => request<{ id: string }>("/rueckmeldungen", { method: "POST", body: JSON.stringify(eingabe) }),
  // Roher PNG-Body (siehe api/src/common/roh-koerper.ts), deshalb kein request().
  rueckmeldungScreenshot: async (id: string, png: Blob): Promise<void> => {
    const token = getToken();
    const res = await fetch(`/api/rueckmeldungen/${id}/screenshot`, {
      method: "PUT",
      headers: { "Content-Type": "image/png", ...authKopf(token) },
      body: png,
    });
    if (!res.ok) throw new Error(`Screenshot konnte nicht gesendet werden (${res.status})`);
  },
  rueckmeldungMeine: () => request<RueckmeldungMeineDto[]>("/rueckmeldungen/meine"),
  rueckmeldungBerechtigung: () => request<RueckmeldungBerechtigungDto>("/rueckmeldungen/berechtigung"),
  rueckmeldungListe: (status?: RueckmeldungStatus) =>
    request<RueckmeldungListeDto[]>(`/rueckmeldungen${status ? `?status=${status}` : ""}`),
  rueckmeldungDetail: (id: string) => request<RueckmeldungDetailDto>(`/rueckmeldungen/${id}`),
  rueckmeldungBildUrl: (id: string) => blobUrl(`/rueckmeldungen/${id}/screenshot`),
  rueckmeldungBildVerwerfen: (id: string) => request<void>(`/rueckmeldungen/${id}/screenshot`, { method: "DELETE" }),
  rueckmeldungEntscheiden: (id: string, status: RueckmeldungEntscheidung, notiz?: string) =>
    request<RueckmeldungDetailDto>(`/rueckmeldungen/${id}`, { method: "PATCH", body: JSON.stringify({ status, notiz }) }),

  benutzerListe: () => request<BenutzerListEintragDto[]>("/benutzer"),
  // Bezugsklient:innen und Vertretungen einer Person (Mitarbeiter-Detail).
  mitarbeiterZustaendigkeit: (benutzerId: string) =>
    request<MitarbeiterZustaendigkeitDto>(`/benutzer/${benutzerId}/zustaendigkeiten`),
  // Das eigene Konto (Name, Positionen) -- fuer den Benutzerblock der Seitenleiste.
  benutzerIch: () => request<BenutzerListEintragDto>("/benutzer/ich"),
  // Standortregel (Migration 0084): Vorschau "wer sieht danach weniger" und Umschalten.
  standortSichtVorschau: () => request<StandortSichtVorschauDto>("/benutzer/standort-sicht/vorschau"),
  standortRegelSetzen: (ausRang: boolean) =>
    request<StandortSichtVorschauDto>("/benutzer/standort-sicht/regel", { method: "PUT", body: JSON.stringify({ ausRang }) }),
  // Kein Initialpasswort mehr (Migration 0105): die Antwort traegt einmalig den Einladungslink.
  benutzerAnlegen: (payload: BenutzerAnlegenDto) =>
    request<BenutzerAngelegtDto>("/benutzer", { method: "POST", body: JSON.stringify(payload) }),
  mitarbeiterVorlagen: (alle = false) => request<MitarbeiterVorlageDto[]>(`/mitarbeiter-vorlagen${alle ? "?alle=1" : ""}`),
  mitarbeiterVorlageAnlegen: (e: MitarbeiterVorlageEingabe) =>
    request<MitarbeiterVorlageDto>("/mitarbeiter-vorlagen", { method: "POST", body: JSON.stringify(e) }),
  mitarbeiterVorlageAendern: (id: string, e: MitarbeiterVorlageEingabe) =>
    request<MitarbeiterVorlageDto>(`/mitarbeiter-vorlagen/${id}`, { method: "PUT", body: JSON.stringify(e) }),
  mitarbeiterVorlageAktiv: (id: string, aktiv: boolean) =>
    request<MitarbeiterVorlageDto>(`/mitarbeiter-vorlagen/${id}/aktiv`, { method: "PATCH", body: JSON.stringify({ aktiv }) }),
  benutzerAnlegenRechte: () => request<MitarbeiterAnlegenRechteDto>("/benutzer/anlegen-rechte"),
  benutzerNameAendern: (benutzerId: string, name: string) =>
    request<{ id: string; name: string }>(`/benutzer/${benutzerId}/name`, { method: "PATCH", body: JSON.stringify({ name }) }),
  benutzerNamensverlauf: (benutzerId: string) =>
    request<BenutzerNamensaenderungDto[]>(`/benutzer/${benutzerId}/namensverlauf`),
  benutzerAehnlich: (name: string, email: string) =>
    request<BenutzerAehnlichDto[]>(`/benutzer/aehnlich?name=${encodeURIComponent(name)}&email=${encodeURIComponent(email)}`),
  einladungErneuern: (benutzerId: string) => request<EinladungDto>(`/benutzer/${benutzerId}/einladung`, { method: "POST" }),
  einladungZurueckziehen: (benutzerId: string) => request<void>(`/benutzer/${benutzerId}/einladung`, { method: "DELETE" }),
  benutzerEmailKorrigieren: (benutzerId: string, email: string) =>
    request<{ id: string; email: string }>(`/benutzer/${benutzerId}/email`, { method: "PATCH", body: JSON.stringify({ email }) }),
  benutzerReaktivierenMitEinladung: (benutzerId: string) =>
    request<BenutzerAngelegtDto>(`/benutzer/${benutzerId}/reaktivieren`, { method: "POST" }),
  benutzerUeberallAbmelden: (benutzerId: string) => request<void>(`/benutzer/${benutzerId}/abmelden`, { method: "POST" }),
  passwortResetErstellen: (benutzerId: string) =>
    request<{ token: string; laeuftAbAm: string }>(`/benutzer/${benutzerId}/passwort-reset`, { method: "POST" }),
  benutzerAktivSetzen: (benutzerId: string, aktiv: boolean) =>
    request<{ id: string; aktiv: boolean }>(`/benutzer/${benutzerId}/aktiv`, {
      method: "PATCH",
      body: JSON.stringify({ aktiv }),
    }),
  // Ein Rang ist ein Account-Typ (accountTypId); null entzieht jede Position.
  // einheitIds = Einrichtungen der Person (ersetzt den Stand); weglassen
  // laesst ihre Standorte unveraendert.
  benutzerPositionWechseln: (benutzerId: string, accountTypId: string | null, einheitIds?: string[]) =>
    request<{ id: string }>(`/benutzer/${benutzerId}/position`, {
      method: "PUT",
      body: JSON.stringify(accountTypId === null ? { positionId: null } : { accountTypId, einheitIds }),
    }),
  benutzerStandorteSetzen: (benutzerId: string, standortIds: string[]) =>
    request<string[]>(`/benutzer/${benutzerId}/standorte`, { method: "PUT", body: JSON.stringify({ standortIds }) }),

  standorteListe: () => request<StandortDto[]>("/standorte"),
  standortUebersicht: (id: string) => request<StandortUebersichtDto>(`/standorte/${id}/uebersicht`),
  raumplan: (standortId: string) => request<RaumplanDto>(`/standorte/${standortId}/raumplan`),
  raumAnlegen: (standortId: string, payload: { name: string; etage: string }) =>
    request<{ id: string }>(`/standorte/${standortId}/raeume`, { method: "POST", body: JSON.stringify(payload) }),
  raumAktualisieren: (standortId: string, raumId: string, payload: { name?: string; etage?: string; aktiv?: boolean }) =>
    request<{ id: string }>(`/standorte/${standortId}/raeume/${raumId}`, { method: "PATCH", body: JSON.stringify(payload) }),
  raumplanPositionenSetzen: (
    standortId: string,
    payload: { etage: string; positionen: { art: "zimmer" | "raum"; id: string; x: number; y: number }[] }
  ) => request<{ gespeichert: number }>(`/standorte/${standortId}/raumplan/positionen`, { method: "PUT", body: JSON.stringify(payload) }),
  grundrissUrl: (standortId: string, etage: string) =>
    blobUrl(`/standorte/${standortId}/grundriss?etage=${encodeURIComponent(etage)}`),
  grundrissLoeschen: (standortId: string, etage: string) =>
    request<{ geloescht: boolean }>(`/standorte/${standortId}/grundriss?etage=${encodeURIComponent(etage)}`, { method: "DELETE" }),
  // Roher Body statt JSON/Base64 (siehe api/src/common/roh-koerper.ts) --
  // deshalb kein request(), das Content-Type fest auf JSON setzt.
  grundrissHochladen: async (standortId: string, etage: string, datei: File): Promise<void> => {
    const token = getToken();
    const res = await fetch(`/api/standorte/${standortId}/grundriss?etage=${encodeURIComponent(etage)}`, {
      method: "PUT",
      headers: {
        "Content-Type": datei.type,
        "X-Dateiname": encodeURIComponent(datei.name),
        ...authKopf(token),
      },
      body: datei,
    });
    if (res.status === 401 && token) {
      sitzungBeenden();
    }
    if (!res.ok) {
      if (res.status === 413) throw new Error("Die Datei ist zu groß (maximal 8 MB).");
      const body = await res.json().catch(() => ({ message: res.statusText }));
      throw new Error(body.message ?? `Upload fehlgeschlagen (${res.status})`);
    }
  },
  // Profilbilder (api/src/profilbild): v ist die Version aus der Liste,
  // dadurch traegt ein ausgetauschtes Bild eine neue URL (Browser-Cache).
  profilbildUrl: (art: "benutzer" | "klient", id: string, version: string) =>
    blobUrl(`/profilbild/${art}/${id}?v=${encodeURIComponent(version)}`),
  eigenesProfilbildHochladen: (datei: File) => profilbildHochladen("/profilbild/ich", datei),
  eigenesProfilbildEntfernen: () => profilbildEntfernen("/profilbild/ich"),
  klientProfilbildHochladen: (klientId: string, datei: File) =>
    profilbildHochladen(`/profilbild/klient/${klientId}?einwilligung=ja`, datei),
  klientProfilbildEntfernen: (klientId: string) => profilbildEntfernen(`/profilbild/klient/${klientId}`),
  standortAnlegen: (payload: {
    name: string;
    angebotsform?: StandortAngebotsform | null;
    strasse: string;
    plz?: string | null;
    ort?: string | null;
  }) => request<StandortDto>("/standorte", { method: "POST", body: JSON.stringify(payload) }),
  standortAktualisieren: (id: string, payload: StandortAenderungDto) =>
    request<StandortDto>(`/standorte/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  standorteVerwaltung: () => request<StandortListenEintragDto[]>("/standorte/verwaltung"),
  standortSteckbrief: (id: string) => request<StandortSteckbriefDto>(`/standorte/${id}/steckbrief`),
  standortKontaktAnlegen: (standortId: string, payload: StandortKontaktEingabe) =>
    request<StandortKontaktDto>(`/standorte/${standortId}/kontakte`, { method: "POST", body: JSON.stringify(payload) }),
  standortKontaktAendern: (standortId: string, kontaktId: string, payload: Partial<StandortKontaktEingabe>) =>
    request<StandortKontaktDto>(`/standorte/${standortId}/kontakte/${kontaktId}`, { method: "PATCH", body: JSON.stringify(payload) }),
  standortKontaktLoeschen: (standortId: string, kontaktId: string) =>
    request<void>(`/standorte/${standortId}/kontakte/${kontaktId}`, { method: "DELETE" }),
  standortVereinbarungAnlegen: (standortId: string, payload: StandortVereinbarungEingabe) =>
    request<StandortVereinbarungDto>(`/standorte/${standortId}/vereinbarungen`, { method: "POST", body: JSON.stringify(payload) }),
  standortVereinbarungAendern: (standortId: string, id: string, payload: StandortVereinbarungAenderung) =>
    request<StandortVereinbarungDto>(`/standorte/${standortId}/vereinbarungen/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  standortVereinbarungStornieren: (standortId: string, id: string, grund: string) =>
    request<StandortVereinbarungDto>(`/standorte/${standortId}/vereinbarungen/${id}/storno`, { method: "POST", body: JSON.stringify({ grund }) }),

  zimmerListe: () => request<ZimmerListEintragDto[]>("/zimmer"),
  zimmerAnlegen: (payload: ZimmerAnlegenEingabe) =>
    request<ZimmerListEintragDto>("/zimmer", { method: "POST", body: JSON.stringify(payload) }),
  zimmerSerie: (payload: ZimmerSerieEingabe) =>
    request<ZimmerSerieErgebnisDto>("/zimmer/serie", { method: "POST", body: JSON.stringify(payload) }),
  zimmerNummernPruefen: (standortId: string, nummern: string[]) =>
    request<ZimmerNummerTrefferDto[]>("/zimmer/pruefen", { method: "POST", body: JSON.stringify({ standortId, nummern }) }),
  zimmerReaktivieren: (id: string) => request<ZimmerListEintragDto>(`/zimmer/${id}/reaktivieren`, { method: "PATCH" }),
  zimmerAktualisieren: (id: string, payload: ZimmerAktualisierenEingabe) =>
    request<ZimmerListEintragDto>(`/zimmer/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  zimmerSteckbrief: (id: string) => request<ZimmerSteckbriefDto>(`/zimmer/${id}/steckbrief`),
  zimmerMerkmale: () => request<ZimmerMerkmalDto[]>("/zimmer/merkmale"),
  zimmerMerkmalAnlegen: (bezeichnung: string) =>
    request<ZimmerMerkmalDto[]>("/zimmer/merkmale", { method: "POST", body: JSON.stringify({ bezeichnung }) }),
  zimmerMerkmalAendern: (id: string, payload: { bezeichnung?: string; aktiv?: boolean }) =>
    request<ZimmerMerkmalDto[]>(`/zimmer/merkmale/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  zimmerMerkmaleReihenfolge: (ids: string[]) =>
    request<ZimmerMerkmalDto[]>("/zimmer/merkmale/reihenfolge", { method: "PUT", body: JSON.stringify({ ids }) }),
  zimmerMerkmalLoeschen: (id: string) => request<ZimmerMerkmalDto[]>(`/zimmer/merkmale/${id}`, { method: "DELETE" }),
  zimmerVorlagen: () => request<ZimmerVorlageDto[]>("/zimmer/vorlagen"),
  zimmerVorlageAnlegen: (payload: ZimmerVorlageEingabe) =>
    request<ZimmerVorlageDto[]>("/zimmer/vorlagen", { method: "POST", body: JSON.stringify(payload) }),
  zimmerVorlageAendern: (id: string, payload: ZimmerVorlageEingabe) =>
    request<ZimmerVorlageDto[]>(`/zimmer/vorlagen/${id}`, { method: "PUT", body: JSON.stringify(payload) }),
  zimmerVorlageLoeschen: (id: string) => request<ZimmerVorlageDto[]>(`/zimmer/vorlagen/${id}`, { method: "DELETE" }),
  zimmerInventarVorschlaege: () => request<string[]>("/zimmer/inventar-vorschlaege"),
  zimmerInventarHinzufuegen: (id: string, payload: ZimmerInventarEingabe) =>
    request<ZimmerInventarDto[]>(`/zimmer/${id}/inventar`, { method: "POST", body: JSON.stringify(payload) }),
  zimmerInventarAendern: (id: string, inventarId: string, payload: Partial<ZimmerInventarEingabe> & { ausmustern?: true }) =>
    request<ZimmerInventarDto[]>(`/zimmer/${id}/inventar/${inventarId}`, { method: "PATCH", body: JSON.stringify(payload) }),
  zimmerZaehlerHinzufuegen: (id: string, payload: ZimmerZaehlerEingabe) =>
    request<ZimmerZaehlerDto[]>(`/zimmer/${id}/zaehler`, { method: "POST", body: JSON.stringify(payload) }),
  zimmerZaehlerstandErfassen: (id: string, zaehlerId: string, payload: { stand: number; abgelesenAm: string; anlass: ZimmerZaehlerstandAnlass; bemerkung?: string | null }) =>
    request<ZimmerZaehlerDto[]>(`/zimmer/${id}/zaehler/${zaehlerId}/staende`, { method: "POST", body: JSON.stringify(payload) }),
  zimmerMieteErfassen: (id: string, payload: ZimmerMieteEingabe) =>
    request<ZimmerSteckbriefDto>(`/zimmer/${id}/miete`, { method: "POST", body: JSON.stringify(payload) }),
  zimmerFotoHochladen,
  zimmerFotoUrl: (zimmerId: string, fotoId: string, version: string) => blobUrl(`/zimmer/${zimmerId}/fotos/${fotoId}?v=${encodeURIComponent(version)}`),
  zimmerFotoEntfernen: (zimmerId: string, fotoId: string) => request<ZimmerFotoDto[]>(`/zimmer/${zimmerId}/fotos/${fotoId}`, { method: "DELETE" }),
  zimmerDeaktivieren: (id: string) => request<ZimmerListEintragDto>(`/zimmer/${id}/deaktivieren`, { method: "PATCH" }),
  zimmerKapazitaetAendern: (id: string, neueKapazitaet: number) =>
    request<ZimmerListEintragDto>(`/zimmer/${id}/kapazitaet`, {
      method: "PATCH",
      body: JSON.stringify({ neueKapazitaet }),
    }),
  zimmerKapazitaetEntscheiden: (antragId: string, entscheidung: "bestaetigt" | "abgelehnt", grund?: string) =>
    request<ZimmerListEintragDto>(`/zimmer/kapazitaetsantraege/${antragId}`, {
      method: "PATCH",
      body: JSON.stringify({ entscheidung, grund }),
    }),
  belegungsverlauf: (zimmerId: string) =>
    request<BelegungsverlaufEintragDto[]>(`/zimmer/${zimmerId}/belegungsverlauf`),
  zimmerWartelisteHinzufuegen: (zimmerId: string, klientId: string) =>
    request<ZimmerListEintragDto>(`/zimmer/${zimmerId}/warteliste`, {
      method: "POST",
      body: JSON.stringify({ klientId }),
    }),
  zimmerWartelisteEntfernen: (zimmerId: string, eintragId: string) =>
    request<ZimmerListEintragDto>(`/zimmer/${zimmerId}/warteliste/${eintragId}`, { method: "DELETE" }),

  klientenListe: (archiviert = false) =>
    request<KlientListEintragDto[]>(`/klienten${archiviert ? "?archiviert=true" : ""}`),
  klient: (id: string) => request<KlientDetailDto>(`/klienten/${id}`),
  klientAnlegen: (payload: {
    vorname: string;
    nachname: string;
    geburtsdatum: string;
    aktenzeichen: string;
    amtId: string;
    hzlRhythmus: "monatlich" | "woechentlich";
    telefon?: string;
    jugendamtSachbearbeiter?: string;
    bezugsbetreuerId?: string;
    betreuungsstunden?: string;
    hzlAuszahlungsart?: "bar" | "ueberweisung";
    einzug?: { zimmerId: string; datum: string; kostenuebernahme: boolean; kostenuebernahmeBis?: string };
    zusatz?: Partial<Record<KlientVorlageZusatzfeld, string>>;
    vorlageId?: string;
  }) => request<KlientDetailDto>("/klienten", { method: "POST", body: JSON.stringify(payload) }),

  // Aufnahme-Vorlagen (migrations/0103)
  klientVorlagen: () => request<KlientVorlageDto[]>("/klient-vorlagen"),
  klientVorlageFormulare: () => request<KlientVorlageFormularWahlDto[]>("/klient-vorlagen/formulare"),
  klientVorlageAnlegen: (e: KlientVorlageEingabe) => request<KlientVorlageDto>("/klient-vorlagen", { method: "POST", body: JSON.stringify(e) }),
  klientVorlageAendern: (id: string, e: KlientVorlageEingabe) =>
    request<KlientVorlageDto>(`/klient-vorlagen/${id}`, { method: "PATCH", body: JSON.stringify(e) }),
  klientVorlageLoeschen: (id: string) => request<{ ok: true }>(`/klient-vorlagen/${id}`, { method: "DELETE" }),
  klientZuordnungAendern: (id: string, payload: { amtId?: string; aktenzeichen?: string }) =>
    request<KlientDetailDto>(`/klienten/${id}/zuordnung`, { method: "PATCH", body: JSON.stringify(payload) }),

  // Ämterliste (migrations/0102)
  aemter: () => request<AmtDto[]>("/aemter"),
  aemterAehnlich: (name: string) => request<AmtTrefferDto[]>(`/aemter/aehnlich?name=${encodeURIComponent(name)}`),
  aemterDoppelungen: () => request<AmtDoppelungDto[]>("/aemter/doppelungen"),
  amtAnlegen: (eingabe: AmtEingabe) => request<AmtDto>("/aemter", { method: "POST", body: JSON.stringify(eingabe) }),
  amtAendern: (id: string, eingabe: AmtAendernEingabe) => request<AmtDto>(`/aemter/${id}`, { method: "PATCH", body: JSON.stringify(eingabe) }),
  aemterZusammenfuehren: (eingabe: AmtZusammenfuehrenEingabe) =>
    request<AmtDto>("/aemter/zusammenfuehren", { method: "POST", body: JSON.stringify(eingabe) }),
  aemterVerschieden: (amtA: string, amtB: string) =>
    request<{ ok: true }>("/aemter/verschieden", { method: "POST", body: JSON.stringify({ amtA, amtB }) }),
  klientAnonymisieren: (id: string) => request<KlientDetailDto>(`/klienten/${id}/anonymisieren`, { method: "PATCH" }),
  klientArchivieren: (id: string) => request<KlientDetailDto>(`/klienten/${id}/archivieren`, { method: "PATCH" }),
  klientEntarchivieren: (id: string) =>
    request<KlientDetailDto>(`/klienten/${id}/entarchivieren`, { method: "PATCH" }),
  kassenbuchMonatsabschlussHerunterladen: (klientId: string, monat: string) =>
    dateiHerunterladen(`/kassenbuchungen/monatsabschluss?klientId=${klientId}&monat=${monat}`, `kassenbuch-${monat}.pdf`),
  klientArchivPdfHerunterladen: (klientId: string, archivId: string, dateiname: string) =>
    dateiHerunterladen(`/klienten/${klientId}/archiv/${archivId}/pdf`, dateiname),

  // Akte exportieren (Konzept klienten-export). Eigener Pfad, siehe klient-export.controller.ts.
  klientExportRechte: () => request<{ exportieren: boolean }>("/klient-export/rechte"),
  klientExportInhalt: (klientId: string, von: string | null, bis: string | null) =>
    request<KlientExportInhaltDto>(`/klient-export/${klientId}/inhalt${von && bis ? `?von=${von}&bis=${bis}` : ""}`),
  klientExportieren: (klientId: string, anfrage: KlientExportAnfrageDto, ersatzname: string) =>
    dateiPerPostHerunterladen(`/klient-export/${klientId}`, anfrage, ersatzname),

  anwaerterListe: (status: AnwaerterStatus = "offen") => request<AnwaerterDto[]>(`/anwaerter?status=${status}`),
  anwaerterAnlegen: (payload: {
    vorname: string;
    nachname: string;
    geburtsdatum?: string;
    telefon?: string;
    email?: string;
    anfragendeStelle?: string;
    notiz?: string;
  }) => request<AnwaerterDto>("/anwaerter", { method: "POST", body: JSON.stringify(payload) }),
  anwaerterAktualisieren: (
    id: string,
    payload: Partial<{
      vorname: string;
      nachname: string;
      geburtsdatum: string;
      telefon: string;
      email: string;
      anfragendeStelle: string;
      notiz: string;
    }>
  ) => request<AnwaerterDto>(`/anwaerter/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  anwaerterLoeschen: (id: string) => request<{ ok: true }>(`/anwaerter/${id}`, { method: "DELETE" }),
  anwaerterAnnehmen: (id: string, payload: { aktenzeichen: string; amtId: string; hzlRhythmus: HzlRhythmus }) =>
    request<KlientDetailDto>(`/anwaerter/${id}/annehmen`, { method: "PATCH", body: JSON.stringify(payload) }),
  anwaerterAblehnen: (id: string, grund: string) =>
    request<AnwaerterDto>(`/anwaerter/${id}/ablehnen`, { method: "PATCH", body: JSON.stringify({ grund }) }),

  // Alle Felder optional und einzeln uebergebbar: das Formular speichert pro
  // Datenblatt-Abschnitt, ein leerer String loescht ein Feld bewusst (siehe
  // KlientStammdatenService.setzen() im Backend).
  klientStammdatenSetzen: (id: string, payload: Partial<Omit<KlientStammdatenDto, "bezugsbetreuerName" | "aktualisiertAm">>) =>
    request<KlientStammdatenDto>(`/klienten/${id}/stammdaten`, { method: "PATCH", body: JSON.stringify(payload) }),

  klientKontaktHinzufuegen: (
    klientId: string,
    payload: { beziehung?: string; name: string; adresse?: string; email?: string; telefon?: string }
  ) => request<KlientKontaktDto>(`/klienten/${klientId}/kontakte`, { method: "POST", body: JSON.stringify(payload) }),
  klientKontaktAktualisieren: (
    klientId: string,
    kontaktId: string,
    payload: { beziehung?: string; name?: string; adresse?: string; email?: string; telefon?: string }
  ) =>
    request<KlientKontaktDto>(`/klienten/${klientId}/kontakte/${kontaktId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  klientKontaktLoeschen: (klientId: string, kontaktId: string) =>
    request<{ ok: true }>(`/klienten/${klientId}/kontakte/${kontaktId}`, { method: "DELETE" }),

  belegungEinziehen: (payload: { zimmerId: string; klientId: string; einzug: string }) =>
    request("/belegungen", { method: "POST", body: JSON.stringify(payload) }),
  /** "Auszug geplant am" (0097): nur Planung; null nimmt sie zurück. */
  belegungAuszugPlanen: (id: string, auszugGeplant: string | null) =>
    request(`/belegungen/${id}/auszug-geplant`, { method: "PATCH", body: JSON.stringify({ auszugGeplant }) }),
  belegungAusziehen: (id: string, auszug: string) =>
    request(`/belegungen/${id}`, { method: "PATCH", body: JSON.stringify({ auszug }) }),
  belegungBearbeiten: (id: string, payload: { einzug: string; auszug: string | null }) =>
    request(`/belegungen/${id}/bearbeiten`, { method: "PATCH", body: JSON.stringify(payload) }),

  kassenbuchungenListe: (filter?: { klientId?: string; standortId?: string; von?: string; bis?: string; anzahl?: number }) => {
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries(filter ?? {})) if (v) query.set(k, String(v));
    const text = query.toString();
    return request<KassenbuchungDto[]>(`/kassenbuchungen${text ? `?${text}` : ""}`);
  },
  kassenbuchSalden: (filter: { standortId?: string; vor?: string }) => {
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries(filter)) if (v) query.set(k, v);
    const text = query.toString();
    return request<KassenbuchSaldenDto>(`/kassenbuchungen/salden${text ? `?${text}` : ""}`);
  },
  kassenbuchUeberblick: (filter: { standortId?: string; vor?: string }) => {
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries(filter)) if (v) query.set(k, v);
    const text = query.toString();
    return request<KassenbuchUeberblickDto>(`/kassenbuchungen/ueberblick${text ? `?${text}` : ""}`);
  },
  kassenbuchungVerlauf: (id: string) => request<KassenbuchungVerlaufDto>(`/kassenbuchungen/${id}/verlauf`),
  // idempotenzSchluessel: von der Offline-Warteschlange (offline/warteschlange.ts)
  // beim Erfassen erzeugt und bei jedem Versuch gleich -- der Server legt dafuer
  // hoechstens eine Buchung an (Migration 0062).
  kassenbuchungAnlegen: (payload: KassenbuchungAnlegenPayload, idempotenzSchluessel?: string) =>
    request<KassenbuchungDto>("/kassenbuchungen", {
      method: "POST",
      body: JSON.stringify(payload),
      headers: idempotenzSchluessel ? { "Idempotency-Key": idempotenzSchluessel } : undefined,
    }),

  kassenbuchungTypenListe: () => request<KassenbuchungTypDto[]>("/kassenbuchungstypen"),
  kassenbuchungTypAnlegen: (payload: { bezeichnung: string; kommentarPflicht: boolean } & Partial<TypRegelPayload>) =>
    request<KassenbuchungTypDto>("/kassenbuchungstypen", { method: "POST", body: JSON.stringify(payload) }),
  kassenbuchungTypAktualisieren: (
    id: string,
    payload: { bezeichnung?: string; kommentarPflicht?: boolean; aktiv?: boolean } & Partial<TypRegelPayload>
  ) =>
    request<KassenbuchungTypDto>(`/kassenbuchungstypen/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  kassenbuchungStornoBeantragen: (id: string, grund: string) =>
    request<KassenbuchungDto>(`/kassenbuchungen/${id}/storno-antrag`, {
      method: "POST",
      body: JSON.stringify({ grund }),
    }),
  kassenbuchungStornoEntscheiden: (antragId: string, entscheidung: "genehmigt" | "abgelehnt", grund?: string) =>
    request<KassenbuchungDto>(`/kassenbuchungen/storno-antraege/${antragId}`, {
      method: "PATCH",
      body: JSON.stringify({ entscheidung, grund }),
    }),
  wochenuebersicht: (isoJahr: number, isoWoche: number, standortId?: string) =>
    request<WochenuebersichtEintragDto[]>(
      `/kassenbuchungen/wochenuebersicht?jahr=${isoJahr}&kw=${isoWoche}${standortId ? `&standortId=${standortId}` : ""}`
    ),

  suche: (q: string) => request<SucheErgebnisDto>(`/suche?q=${encodeURIComponent(q)}`),
  sucheZuletzt: (eintraege: { gruppe: SucheGruppe; id: string }[]) =>
    request<SucheErgebnisDto>("/suche/zuletzt", { method: "POST", body: JSON.stringify({ eintraege }) }),
  kassenbuchDarfBuchen: () => request<{ darf: boolean }>("/kassenbuchungen/darf-buchen"),
  hzlUebergabeEntsperren: (passwort: string) =>
    request<{ ok: true }>("/kassenbuchungen/hzl-uebergabe/entsperren", { method: "POST", body: JSON.stringify({ passwort }) }),

  // Kassenbuch-Erweiterung (Migration 0094): Quittung, Plan, Spartopf, Startwert, Import.
  kassenbuchQuittungUrl: (id: string) => blobUrl(`/kassenbuchungen/${id}/quittung`),
  kassenbuchSammelquittungUrl: (jahr: number, kw: number, standortId: string) =>
    blobUrl(`/kassenbuchungen/hzl-sammelquittung?jahr=${jahr}&kw=${kw}&standortId=${standortId}`),
  kassenbuchVorgabe: (klientId: string) => request<KassenbuchVorgabeDto>(`/kassenbuchungen/klient/${klientId}/vorgabe`),
  kassenbuchAuszahlungsplanSetzen: (klientId: string, teile: { typId: string; zweck?: string | null; betragCent: number }[]) =>
    request<AuszahlungsplanTeilDto[]>(`/kassenbuchungen/klient/${klientId}/auszahlungsplan`, { method: "PUT", body: JSON.stringify({ teile }) }),
  kassenbuchNachArt: (klientId: string, von?: string, bis?: string) => {
    const q = new URLSearchParams();
    if (von) q.set("von", von);
    if (bis) q.set("bis", bis);
    const t = q.toString();
    return request<KassenbuchNachArtDto>(`/kassenbuchungen/klient/${klientId}/nach-art${t ? `?${t}` : ""}`);
  },
  kassenbuchNachArtPdf: (klientId: string, von?: string, bis?: string) => {
    const q = new URLSearchParams();
    if (von) q.set("von", von);
    if (bis) q.set("bis", bis);
    const t = q.toString();
    return dateiHerunterladen(`/kassenbuchungen/klient/${klientId}/nach-art.pdf${t ? `?${t}` : ""}`, "ausgezahlt-nach-art.pdf");
  },
  kassenbuchSpartopfAntraege: (klientId: string) => request<SpartopfAntragDto[]>(`/kassenbuchungen/klient/${klientId}/spartopf-antraege`),
  kassenbuchSpartopfBeantragen: (e: { klientId: string; betragCent: number; anschaffung: string; zahlungsweg: "bar" | "ueberweisung" }) =>
    request<SpartopfAntragDto>("/kassenbuchungen/spartopf-antraege", { method: "POST", body: JSON.stringify(e) }),
  kassenbuchSpartopfEntscheiden: (id: string, entscheidung: "freigegeben" | "abgelehnt", grund?: string) =>
    request<SpartopfAntragDto>(`/kassenbuchungen/spartopf-antraege/${id}`, { method: "PATCH", body: JSON.stringify({ entscheidung, grund }) }),
  kassenbuchEinstellung: () => request<KassenbuchEinstellungDto>("/kassenbuchungen/einstellung"),
  kassenbuchEinstellungSetzen: (e: Partial<KassenbuchEinstellungDto>) =>
    request<KassenbuchEinstellungDto>("/kassenbuchungen/einstellung", { method: "PATCH", body: JSON.stringify(e) }),
  kassenbuchStartwert: (e: KassenbuchStartwertEingabe) =>
    request<{ id: string }>("/kassenbuchungen/startwert", { method: "POST", body: JSON.stringify(e) }),
  kassenbuchUebernahme: () => request<KassenbuchUebernahmeDto>("/kassenbuchungen/uebernahme"),
  kassenbuchImportZuordnung: () =>
    request<{ spalten: Record<string, string>; artZuordnung: Record<string, string> } | null>("/kassenbuchungen/import/zuordnung"),
  kassenbuchImportPruefen: (e: KassenbuchImportEingabe) =>
    request<KassenbuchImportPruefungDto>("/kassenbuchungen/import/pruefen", { method: "POST", body: JSON.stringify(e) }),
  kassenbuchImportieren: (e: KassenbuchImportEingabe) =>
    request<KassenbuchImportDto>("/kassenbuchungen/import", { method: "POST", body: JSON.stringify(e) }),
  kassenbuchImportStornieren: (id: string, grund: string) =>
    request<KassenbuchImportDto>(`/kassenbuchungen/import/${id}/storno`, { method: "POST", body: JSON.stringify({ grund }) }),
  unterschriftBildUrl: (kassenbuchungId: string) => blobUrl(`/kassenbuchungen/${kassenbuchungId}/unterschrift`),

  // Kassenbuch Teil 5 (Migration 0095): Hauskonten, Haeuser, Auszahlungsregel, Belege.
  hauskonten: () => request<HauskontoArtDto[]>("/kassenbuchungen/hauskonten"),
  hauskontoAnlegen: (e: { bezeichnung: string; beschreibung?: string | null; mitAbschlag?: boolean }) =>
    request<HauskontoArtDto[]>("/kassenbuchungen/hauskonten", { method: "POST", body: JSON.stringify(e) }),
  hauskontoAendern: (id: string, e: { bezeichnung?: string; beschreibung?: string | null; mitAbschlag?: boolean; aktiv?: boolean }) =>
    request<HauskontoArtDto[]>(`/kassenbuchungen/hauskonten/${id}`, { method: "PATCH", body: JSON.stringify(e) }),
  hauskontoAbschlaege: () => request<HauskontoAbschlagDto[]>("/kassenbuchungen/hauskonto-abschlaege"),
  hauskontoAbschlagSetzen: (e: { standortId: string; hauskontoArtId: string; betragCent: number; giltAb: string }) =>
    request<HauskontoAbschlagDto[]>("/kassenbuchungen/hauskonto-abschlaege", { method: "POST", body: JSON.stringify(e) }),
  hauskontoAbschlagLoeschen: (id: string) =>
    request<HauskontoAbschlagDto[]>(`/kassenbuchungen/hauskonto-abschlaege/${id}`, { method: "DELETE" }),
  haeuser: (von: string, bis: string) => request<HausUebersichtDto[]>(`/kassenbuchungen/haeuser?von=${von}&bis=${bis}`),
  haus: (standortId: string, von: string, bis: string) =>
    request<HausDetailDto>(`/kassenbuchungen/haeuser/${standortId}?von=${von}&bis=${bis}`),
  festeKosten: () => request<FesteKostenDto[]>("/kassenbuchungen/feste-kosten"),
  festeKostenAnlegen: (e: FesteKostenEingabe & { betrag: FesteKostenBetragEingabe }) =>
    request<FesteKostenDto[]>("/kassenbuchungen/feste-kosten", { method: "POST", body: JSON.stringify(e) }),
  festeKostenAendern: (id: string, e: Partial<Omit<FesteKostenEingabe, "typId">> & { aktiv?: boolean }) =>
    request<FesteKostenDto[]>(`/kassenbuchungen/feste-kosten/${id}`, { method: "PATCH", body: JSON.stringify(e) }),
  festeKostenBetragVorschau: (id: string, e: FesteKostenBetragEingabe) =>
    request<FesteKostenVorschauDto>(`/kassenbuchungen/feste-kosten/${id}/betrag-vorschau`, { method: "POST", body: JSON.stringify(e) }),
  festeKostenBetragSetzen: (id: string, e: FesteKostenBetragEingabe) =>
    request<FesteKostenDto[]>(`/kassenbuchungen/feste-kosten/${id}/betraege`, { method: "POST", body: JSON.stringify(e) }),
  festeKostenBetragZuruecknehmen: (betragId: string) =>
    request<FesteKostenDto[]>(`/kassenbuchungen/feste-kosten-betraege/${betragId}`, { method: "DELETE" }),
  klientFesteKosten: (klientId: string, monat: string, probeMonatsbetragCent?: number) =>
    request<KlientFesteKostenDto>(
      `/kassenbuchungen/klient/${klientId}/feste-kosten?monat=${encodeURIComponent(monat)}${probeMonatsbetragCent ? `&probeMonatsbetragCent=${probeMonatsbetragCent}` : ""}`
    ),
  klientFesteKostenEintragen: (klientId: string, festeKostenId: string, e: FesteKostenPersonEingabe) =>
    request<KlientFesteKostenDto>(`/kassenbuchungen/klient/${klientId}/feste-kosten/${festeKostenId}`, { method: "POST", body: JSON.stringify(e) }),
  klientFesteKostenZuruecknehmen: (eintragId: string) =>
    request<KlientFesteKostenDto>(`/kassenbuchungen/feste-kosten-person/${eintragId}`, { method: "DELETE" }),
  auszahlungsregeln: (klientId: string) => request<AuszahlungsregelDto[]>(`/kassenbuchungen/klient/${klientId}/auszahlungsregeln`),
  auszahlungsregelAnlegen: (klientId: string, e: AuszahlungsregelEingabe) =>
    request<AuszahlungsregelDto[]>(`/kassenbuchungen/klient/${klientId}/auszahlungsregeln`, { method: "POST", body: JSON.stringify(e) }),
  auszahlungsregelAufheben: (id: string) =>
    request<AuszahlungsregelDto[]>(`/kassenbuchungen/auszahlungsregeln/${id}/aufheben`, { method: "POST" }),
  monatsumbuchungen: () => request<MonatsumbuchungDto[]>("/kassenbuchungen/monatsumbuchungen"),
  monatsumbuchungenBuchen: (eintraege: { klientId: string; monat: string }[]) =>
    request<{ klientId: string; monat: string; ok: boolean; fehler: string | null; buchungId: string | null }[]>(
      "/kassenbuchungen/monatsumbuchungen",
      { method: "POST", body: JSON.stringify({ eintraege }) }
    ),
  belege: (kassenbuchungId: string) => request<KassenbuchBelegDto[]>(`/kassenbuchungen/${kassenbuchungId}/belege`),
  belegHochladen,
  belegUrl: (belegId: string) => blobUrl(`/kassenbuchungen/belege/${belegId}`),
  belegErsetzt: (belegId: string, grund: string) =>
    request<KassenbuchBelegDto[]>(`/kassenbuchungen/belege/${belegId}/ersetzt`, { method: "POST", body: JSON.stringify({ grund }) }),

  hilfeplaeneListe: (klientId: string) => request<HilfeplanDto[]>(`/hilfeplaene?klientId=${klientId}`),
  hilfeplanAnlegen: (payload: {
    klientId: string;
    von: string;
    bis?: string;
    naechstesGespraech?: string;
    bemerkung?: string;
  }) => request<HilfeplanDto>("/hilfeplaene", { method: "POST", body: JSON.stringify(payload) }),
  hilfeplanAendern: (
    id: string,
    payload: { bis?: string | null; naechstesGespraech?: string | null; bemerkung?: string | null }
  ) => request<HilfeplanDto>(`/hilfeplaene/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  hilfeplanZielAnlegen: (planId: string, payload: { titel: string; beschreibung?: string; faelligAm?: string }) =>
    request<HilfeplanDto>(`/hilfeplaene/${planId}/ziele`, { method: "POST", body: JSON.stringify(payload) }),
  hilfeplanZielAendern: (
    zielId: string,
    payload: { titel?: string; beschreibung?: string | null; faelligAm?: string | null; verworfen?: boolean }
  ) => request<HilfeplanDto>(`/hilfeplaene/ziele/${zielId}`, { method: "PATCH", body: JSON.stringify(payload) }),
  hilfeplanVerlaufErfassen: (zielId: string, payload: { fortschritt: number; notiz?: string; tagesberichtId?: string }) =>
    request<HilfeplanDto>(`/hilfeplaene/ziele/${zielId}/verlauf`, { method: "POST", body: JSON.stringify(payload) }),
  kostenuebernahmenListe: (klientId: string) =>
    request<KostenuebernahmeDto[]>(`/kostenuebernahmen?klientId=${klientId}`),
  kostenuebernahmeAnlegen: (payload: { klientId: string; amtId: string; von: string; bis?: string }) =>
    request<KostenuebernahmeDto>("/kostenuebernahmen", { method: "POST", body: JSON.stringify(payload) }),
  kostenuebernahmeBeenden: (id: string, bis: string) =>
    request<KostenuebernahmeDto>(`/kostenuebernahmen/${id}/beenden`, {
      method: "PATCH",
      body: JSON.stringify({ bis }),
    }),

  rechnungenListe: (klientId?: string) =>
    request<RechnungDto[]>(`/rechnungen${klientId ? `?klientId=${klientId}` : ""}`),
  rechnung: (id: string) => request<RechnungDetailDto>(`/rechnungen/${id}`),
  rechnungAnlegen: (payload: {
    klientId: string;
    betragCent: number;
    beschreibung: string;
    dokumentBase64?: string;
    dokumentDateiname?: string;
    dokumentMimeType?: string;
  }) => request<RechnungDto>("/rechnungen", { method: "POST", body: JSON.stringify(payload) }),
  rechnungStatusAendern: (id: string, status: RechnungStatus, grund?: string) =>
    request<RechnungDto>(`/rechnungen/${id}/status`, { method: "PATCH", body: JSON.stringify({ status, grund }) }),
  rechnungDokumentUrl: (rechnungId: string) => blobUrl(`/rechnungen/${rechnungId}/dokument`),

  stundenRechte: () => request<{ ansehen: boolean; buchen: boolean; fuerAndereBuchen: boolean }>("/stundenbuchungen/rechte"),
  stundenListe: (filter: { klientId?: string; mitarbeiterId?: string; herkunft?: StundenHerkunft; von?: string; bis?: string } = {}) =>
    request<StundenbuchungDto[]>(`/stundenbuchungen${stundenFilterText(filter)}`),
  stundenSummen: (filter: { klientId?: string; mitarbeiterId?: string; herkunft?: StundenHerkunft; von?: string; bis?: string } = {}) =>
    request<StundenSummeDto[]>(`/stundenbuchungen/summen${stundenFilterText(filter)}`),
  // idempotenzSchluessel: das Formular erzeugt ihn beim Oeffnen und schickt ihn
  // bei jedem Versuch gleich -- ein zweimal getipptes "Buchen" oder ein
  // wiederholter Versuch nach verlorener Antwort ergibt hoechstens eine
  // Buchung (Migration 0072).
  stundenBuchen: (
    payload: { klientId: string; mitarbeiterId?: string; datum: string; minuten: number; leistungsart: Leistungsart; notiz?: string },
    idempotenzSchluessel: string
  ) =>
    request<StundenbuchungDto>("/stundenbuchungen", {
      method: "POST",
      body: JSON.stringify(payload),
      headers: { "Idempotency-Key": idempotenzSchluessel },
    }),
  stundenStornieren: (id: string, grund: string) =>
    request<StundenbuchungDto>(`/stundenbuchungen/${id}/storno`, { method: "POST", body: JSON.stringify({ grund }) }),
  // Stunden aus dem Kalender (migrations/0080)
  stundenKalenderNachziehen: () =>
    request<{ gebucht: number; storniert: number }>("/stundenbuchungen/kalender/nachziehen", { method: "POST" }),
  stundenVormerkungen: () => request<StundenVormerkungDto[]>("/stundenbuchungen/kalender/vormerkungen"),
  stundenKalenderEinstellungen: () => request<KalenderStundenEinstellungenDto>("/stundenbuchungen/kalender/einstellungen"),
  stundenKalenderEinstellungenSpeichern: (eingabe: { vorauswahl: boolean | null; vorauswahlZusage: boolean | null }) =>
    request<KalenderStundenEinstellungenDto>("/stundenbuchungen/kalender/einstellungen", { method: "PUT", body: JSON.stringify(eingabe) }),
  stundenKalenderTraegerSpeichern: (eingabe: { erlaubt: boolean; vorauswahl: boolean }) =>
    request<KalenderStundenEinstellungenDto>("/stundenbuchungen/kalender/traeger", { method: "PUT", body: JSON.stringify(eingabe) }),

  tagesberichteListe: (filter: { klientId?: string; von?: string; bis?: string } = {}) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(filter)) if (v) q.set(k, v);
    const qs = q.toString();
    return request<TagesberichtDto[]>(`/tagesberichte${qs ? `?${qs}` : ""}`);
  },
  tagesberichtAnlegen: (payload: {
    klientId: string;
    datum: string;
    text: string;
    tagNamen?: string[];
    dokumente?: { base64: string; dateiname: string; mimeType: string }[];
    protokolle?: AngeheftetesProtokollEingabe[];
  }) => request<TagesberichtDto>("/tagesberichte", { method: "POST", body: JSON.stringify(payload) }),
  tagesberichtBearbeiten: (id: string, payload: { text?: string; datum?: string }) =>
    request<TagesberichtDto>(`/tagesberichte/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  tagesberichtHistorie: (id: string) => request<TagesberichtAenderungDto[]>(`/tagesberichte/${id}/historie`),
  tagesberichtTagHinzufuegen: (tagesberichtId: string, name: string) =>
    request<TagesberichtDto>(`/tagesberichte/${tagesberichtId}/tags`, {
      method: "POST",
      body: JSON.stringify({ name }),
    }),
  tagesberichtTagEntfernen: (tagesberichtId: string, tagId: string) =>
    request<{ ok: true }>(`/tagesberichte/${tagesberichtId}/tags/${tagId}`, { method: "DELETE" }),
  tagesberichtDokumentHinzufuegen: (
    tagesberichtId: string,
    dokument: { base64: string; dateiname: string; mimeType: string }
  ) =>
    request<TagesberichtDto>(`/tagesberichte/${tagesberichtId}/dokumente`, {
      method: "POST",
      body: JSON.stringify(dokument),
    }),
  tagesberichtDokumentUrl: (tagesberichtId: string, dokumentId: string) =>
    blobUrl(`/tagesberichte/${tagesberichtId}/dokumente/${dokumentId}`),
  tagsListe: () => request<TagDto[]>("/tags"),

  verlaufRechte: () => request<VerlaufRechteDto>("/verlauf/rechte"),
  verlauf: (klientId: string, zeitraum: { von?: string; bis?: string } = {}) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(zeitraum)) if (v) q.set(k, v);
    const qs = q.toString();
    return request<VerlaufDto>(`/klienten/${klientId}/verlauf${qs ? `?${qs}` : ""}`);
  },
  klientEintragAnlegen: (klientId: string, payload: KlientEintragAnlegenDto) =>
    request<KlientEintragDto>(`/klienten/${klientId}/eintraege`, { method: "POST", body: JSON.stringify(payload) }),
  klientEintragKorrigieren: (id: string, payload: { text: string; grund?: string }) =>
    request<KlientEintragDto>(`/klient-eintraege/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  klientEintragHistorie: (id: string) => request<KlientEintragAenderungDto[]>(`/klient-eintraege/${id}/historie`),

  aufgabenListe: (filter?: {
    zimmerId?: string;
    standortId?: string;
    klientId?: string;
    zustaendig?: string;
    ansicht?: AufgabenAnsicht;
    offen?: boolean;
    faelligBis?: string;
    erledigtSeit?: string;
    prioritaet?: AufgabePrioritaet;
    sortierung?: "faelligkeit" | "prioritaet";
  }) => {
    const params = new URLSearchParams();
    if (filter?.zimmerId) params.set("zimmerId", filter.zimmerId);
    if (filter?.standortId) params.set("standortId", filter.standortId);
    if (filter?.klientId) params.set("klientId", filter.klientId);
    if (filter?.zustaendig) params.set("zustaendig", filter.zustaendig);
    if (filter?.ansicht) params.set("ansicht", filter.ansicht);
    if (filter?.offen !== undefined) params.set("offen", String(filter.offen));
    if (filter?.faelligBis) params.set("faelligBis", filter.faelligBis);
    if (filter?.erledigtSeit) params.set("erledigtSeit", filter.erledigtSeit);
    if (filter?.prioritaet) params.set("prioritaet", filter.prioritaet);
    if (filter?.sortierung) params.set("sortierung", filter.sortierung);
    const qs = params.toString();
    return request<AufgabeDto[]>(`/aufgaben${qs ? `?${qs}` : ""}`);
  },
  aufgabenAnzahlOffen: () => request<AufgabenAnzahlDto>("/aufgaben/anzahl-offen"),
  aufgabenZaehler: () => request<AufgabenZaehlerDto>("/aufgaben/zaehler"),
  aufgabenImHaus: () => request<AufgabenImHausDto>("/aufgaben/im-haus"),
  freigaben: () => request<FreigabeDto[]>("/freigaben"),
  aufgabeAnlegen: (payload: {
    titel: string;
    beschreibung?: string;
    prioritaet?: AufgabePrioritaet;
    faelligAm?: string;
    faelligUm?: string;
    wiederholung?: AufgabeWiederholung;
    wiederholungIntervall?: number;
    zimmerId?: string;
    standortId?: string;
    raumId?: string;
    klientId?: string;
    zustaendigIds?: string[];
    schritte?: string[];
  }) => request<AufgabeDto>("/aufgaben", { method: "POST", body: JSON.stringify(payload) }),
  /** null: die Aufgabe ist fuer mich nicht mehr sichtbar (mich aus einer fremden persoenlichen Aufgabe herausgenommen). */
  aufgabeAktualisieren: (
    id: string,
    payload: {
      titel?: string;
      beschreibung?: string | null;
      faelligAm?: string | null;
      faelligUm?: string | null;
      wiederholung?: AufgabeWiederholung | null;
      wiederholungIntervall?: number;
      prioritaet?: AufgabePrioritaet;
      zustaendigIds?: string[];
      topf?: boolean;
    }
  ) => request<AufgabeDto | null>(`/aufgaben/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  /** Aus dem Topf nehmen (0101); 409 mit Namen, wenn jemand schneller war. */
  aufgabeUebernehmen: (id: string) => request<AufgabeDto>(`/aufgaben/${id}/uebernehmen`, { method: "POST" }),
  aufgabeZurueckgeben: (id: string) => request<AufgabeDto | null>(`/aufgaben/${id}/zurueckgeben`, { method: "POST" }),
  aufgabeVerlauf: (id: string) => request<AufgabeVerlaufDto>(`/aufgaben/${id}/verlauf`),
  aufgabeErledigen: (id: string) => request<AufgabeDto>(`/aufgaben/${id}/erledigen`, { method: "PATCH" }),
  aufgabeLoeschen: (id: string) => request<{ ok: true }>(`/aufgaben/${id}`, { method: "DELETE" }),
  aufgabeSchrittSetzen: (aufgabeId: string, schrittId: string, erledigt: boolean) =>
    request<AufgabeDto>(`/aufgaben/${aufgabeId}/schritte/${schrittId}`, { method: "PATCH", body: JSON.stringify({ erledigt }) }),

  // Aufgabenregeln (migrations/0097).
  aufgabenRegeln: () => request<AufgabeRegelDto[]>("/aufgaben-regeln"),
  aufgabenRegelnFuerKlient: (klientId: string) => request<AufgabeRegelPlanDto[]>(`/aufgaben-regeln/fuer-klient/${klientId}`),
  aufgabenRegelVorlagen: () => request<AufgabeRegelVorlageDto[]>("/aufgaben-regeln/vorlagen"),
  aufgabenRegelAnlegen: (eingabe: AufgabeRegelEingabe & { vorlage?: string | null }) =>
    request<AufgabeRegelDto>("/aufgaben-regeln", { method: "POST", body: JSON.stringify(eingabe) }),
  aufgabenRegelAendern: (id: string, eingabe: AufgabeRegelEingabe) =>
    request<AufgabeRegelDto>(`/aufgaben-regeln/${id}`, { method: "PUT", body: JSON.stringify(eingabe) }),
  aufgabenRegelAktiv: (id: string, aktiv: boolean) =>
    request<AufgabeRegelDto>(`/aufgaben-regeln/${id}/aktiv`, { method: "PATCH", body: JSON.stringify({ aktiv }) }),
  aufgabenRegelLoeschen: (id: string) => request<void>(`/aufgaben-regeln/${id}`, { method: "DELETE" }),
  aufgabenRegelProbelauf: (regel: AufgabeRegelEingabe, regelId: string | null) =>
    request<AufgabeRegelProbeDto>("/aufgaben-regeln/probelauf", { method: "POST", body: JSON.stringify({ regel, regelId }) }),

  // Organigramm-Modul (Organigramm-Plan, Lieferreihenfolge Schritt 7/UI).
  organigrammOrgUnits: () => request<OrgUnitDto[]>("/organigramm/org-units"),
  organigrammPositionen: () => request<PositionDto[]>("/organigramm/positions"),
  /** Fragt einmal mit dem Modus-Header an, bevor die App neu laedt (organigramm/AnzeigenAls.tsx). */
  anzeigenAlsProbieren: (accountTypId: string) =>
    request<unknown>("/mandant/me/einstellungen-rechte", { headers: { "X-Anzeigen-Als": accountTypId } }),
  organigrammAccountTypen: () => request<AccountTypDto[]>("/organigramm/account-typen"),
  organigrammAccountTypAnlegen: (payload: { name: string; kategorie?: "intern" | "extern"; reichweite?: AccountTypReichweite }) =>
    request<AccountTypDto>("/organigramm/account-typen", { method: "POST", body: JSON.stringify(payload) }),
  organigrammAccountTypAktualisieren: (id: string, payload: { name?: string; reichweite?: AccountTypReichweite }) =>
    request<AccountTypDto>(`/organigramm/account-typen/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  organigrammAccountTypRechteSetzen: (
    id: string,
    rechte: { modul: string; aktion: string; scope: string; erlaubt: boolean }[]
  ) =>
    request<AccountTypDto>(`/organigramm/account-typen/${id}/rechte`, {
      method: "PUT",
      body: JSON.stringify({ rechte }),
    }),
  rechteRegistry: () => request<RechtRegistryEintragDto[]>("/rechte/registry"),
  // "Anzeigen als…" -- genau eines von benutzerId/positionId, s. rechte.controller.ts.
  rechteSimulation: (query: { benutzerId: string } | { positionId: string }) =>
    request<SimulationDto>(`/rechte/simulation?${new URLSearchParams(query as Record<string, string>).toString()}`),
  organigrammOrgUnitAnlegen: (payload: { typ: "bereich" | "team"; name: string; parentId: string }) =>
    request<OrgUnitDto>("/organigramm/org-units", { method: "POST", body: JSON.stringify(payload) }),
  organigrammOrgUnitAktualisieren: (id: string, payload: { name?: string; parentId?: string }) =>
    request<OrgUnitDto>(`/organigramm/org-units/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  organigrammPositionAnlegen: (payload: {
    orgUnitId: string;
    titel: string;
    typ?: "linie" | "stabsstelle";
    accountTypId: string;
    parentPositionId?: string;
    sollBesetzung?: number;
    gueltigAb?: string;
  }) => request<PositionDto>("/organigramm/positions", { method: "POST", body: JSON.stringify(payload) }),
  organigrammPositionBesetzen: (positionId: string, payload: { benutzerId: string; gueltigAb?: string }) =>
    request<PositionDto>(`/organigramm/positions/${positionId}/besetzen`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  organigrammBesetzungBeenden: (positionId: string, besetzungId: string, payload: { gueltigBis?: string }) =>
    request<PositionDto>(`/organigramm/positions/${positionId}/besetzung/${besetzungId}/beenden`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  organigrammPositionDeaktivieren: (positionId: string) =>
    request<PositionDto>(`/organigramm/positions/${positionId}/deaktivieren`, { method: "PATCH" }),
  organigrammPositionAktualisieren: (
    positionId: string,
    payload: {
      titel?: string;
      accountTypId?: string;
      parentPositionId?: string;
      sollBesetzung?: number;
      gueltigBis?: string | null;
      istGeplant?: boolean;
    }
  ) => request<PositionDto>(`/organigramm/positions/${positionId}`, { method: "PATCH", body: JSON.stringify(payload) }),
  /** Kachel-Angaben (je Person) und Anordnung im Raster (je Traeger), migrations/0115. */
  organigrammAnsicht: () => request<OrganigrammAnsichtDto>("/organigramm/ansicht"),
  organigrammKachelFelderSpeichern: (felder: OrganigrammKachelFeld[]) =>
    request<OrganigrammAnsichtDto>("/organigramm/ansicht/felder", { method: "PUT", body: JSON.stringify({ felder }) }),
  organigrammAnordnungSpeichern: (plaetze: OrganigrammAnordnung) =>
    request<OrganigrammAnsichtDto>("/organigramm/ansicht/anordnung", { method: "PUT", body: JSON.stringify({ plaetze }) }),
  organigrammAnordnungZuruecksetzen: () => request<OrganigrammAnsichtDto>("/organigramm/ansicht/anordnung", { method: "DELETE" }),
  organigrammExportPdf: () => dateiHerunterladen("/organigramm/export/pdf", "organigramm.pdf"),
  organigrammWeitereEinheitenSetzen: (positionId: string, orgUnitIds: string[]) =>
    request<PositionDto>(`/organigramm/positions/${positionId}/weitere-einheiten`, {
      method: "PUT",
      body: JSON.stringify({ orgUnitIds }),
    }),
  organigrammOrgUnitsReihenfolge: (elternId: string, geordneteIds: string[]) =>
    request<void>("/organigramm/org-units/reihenfolge", {
      method: "PUT",
      body: JSON.stringify({ elternId, geordneteIds }),
    }),
  organigrammPositionenReihenfolge: (orgUnitId: string, parentPositionId: string | null, geordneteIds: string[]) =>
    request<void>("/organigramm/positions/reihenfolge", {
      method: "PUT",
      body: JSON.stringify({ orgUnitId, parentPositionId, geordneteIds }),
    }),

  // Vertretung (Organigramm-Plan, Lieferreihenfolge Schritt 8/UI).
  delegationenMeine: () => request<DelegationDto[]>("/delegationen/meine"),
  delegationAnlegen: (payload: {
    vertreterBenutzerId: string;
    von: string;
    bis: string;
    umfang: "alle" | "auswahl";
    sensibleRechteEingeschlossen?: boolean;
    rechte?: { modul: string; aktion: string }[];
    standortIds?: string[];
  }) => request<DelegationDto>("/delegationen", { method: "POST", body: JSON.stringify(payload) }),
  delegationGenehmigen: (id: string) => request<DelegationDto>(`/delegationen/${id}/genehmigen`, { method: "PATCH" }),
  delegationWiderrufen: (id: string) => request<DelegationDto>(`/delegationen/${id}/widerrufen`, { method: "PATCH" }),

  // Klient-Zugang: Anmeldung und Links (ohne Mitarbeitenden-Token, siehe request())
  klientLogin: (payload: LoginRequest) =>
    request<{ accessToken: string }>("/auth/klient/login", { method: "POST", body: JSON.stringify(payload) }, true),
  klientEinladungEinloesen: (token: string, neuesPasswort: string) =>
    request<{ ok: true }>(
      "/auth/klient/einladung/einloesen",
      { method: "POST", body: JSON.stringify({ token, neuesPasswort }) },
      true
    ),
  klientEmailAendernPruefen: (token: string) =>
    request<KlientEmailAendernPruefungDto>(`/auth/klient/email-aendern/${encodeURIComponent(token)}`, undefined, true),
  klientEmailAendernEinloesen: (token: string, neueEmail: string, passwort: string) =>
    request<{ ok: true }>(
      "/auth/klient/email-aendern/einloesen",
      { method: "POST", body: JSON.stringify({ token, neueEmail, passwort }) },
      true
    ),
  klientIch: () => request<KlientIchDto>("/auth/klient/ich"),

  // Chat-Anfragen: Klient:innen stellen sie, Mitarbeitende beantworten sie.
  // Mitarbeiter-Profil
  profilEigenes: () => request<MitarbeiterProfilEigenDto>("/profil/ich"),
  profilEigenesSpeichern: (profil: MitarbeiterProfilEigenDto) =>
    request<MitarbeiterProfilEigenDto>("/profil/ich", { method: "PUT", body: JSON.stringify(profil) }),
  profilKollege: (benutzerId: string) => request<MitarbeiterProfilKollegeDto>(`/profil/kollegen/${benutzerId}`),
  mitarbeiterProfilFuerKlient: (benutzerId: string) =>
    request<MitarbeiterProfilFuerKlientDto>(`/mitarbeiter-profil/${benutzerId}`),
  chatAnfrageZiele: () => request<ChatAnfrageZielDto[]>("/chat/anfragen/ziele"),
  chatAnfragen: () => request<ChatAnfrageDto[]>("/chat/anfragen"),
  chatAnfrageStellen: (eingabe: ChatAnfrageEingabe) =>
    request<ChatAnfrageDto>("/chat/anfragen", { method: "POST", body: JSON.stringify(eingabe) }),
  chatAnfrageAnnehmen: (id: string) => request<ChatAnfrageAnnahmeDto>(`/chat/anfragen/${id}/annehmen`, { method: "POST" }),
  chatAnfrageAblehnen: (id: string, begruendung?: string) =>
    request<ChatAnfrageDto>(`/chat/anfragen/${id}/ablehnen`, {
      method: "POST",
      body: JSON.stringify(begruendung ? { begruendung } : {}),
    }),
  chatAnfrageZurueckziehen: (id: string) => request<ChatAnfrageDto>(`/chat/anfragen/${id}`, { method: "DELETE" }),

  // Chat (Mitarbeitende und Klient:innen teilen sich diese Endpunkte).
  chatListe: () => request<ChatDto[]>("/chat"),
  chatEinzeln: (id: string) => request<ChatDto>(`/chat/${id}`),
  chatKontakte: () => request<ChatKontaktDto[]>("/chat/kontakte"),
  terminKontakte: () => request<TerminKontaktDto[]>("/kalender/teilnehmer-auswahl"),
  chatUngelesen: () => request<ChatUngelesenDto>("/chat/ungelesen"),
  chatDirektAnlegen: (ziel: ChatKontaktEingabe) =>
    request<ChatDto>("/chat/direkt", { method: "POST", body: JSON.stringify(ziel) }),
  chatGruppeAnlegen: (name: string, teilnehmer: ChatKontaktEingabe[]) =>
    request<ChatDto>("/chat/gruppe", { method: "POST", body: JSON.stringify({ name, teilnehmer }) }),
  chatUmbenennen: (id: string, name: string) =>
    request<ChatDto>(`/chat/${id}`, { method: "PATCH", body: JSON.stringify({ name }) }),
  chatTeilnehmerHinzufuegen: (id: string, ziel: ChatKontaktEingabe) =>
    request<ChatDto>(`/chat/${id}/teilnehmer`, { method: "POST", body: JSON.stringify(ziel) }),
  chatTeilnahmeBeenden: (id: string, teilnehmerId: string) =>
    request<{ entfernt: true }>(`/chat/${id}/teilnehmer/${teilnehmerId}`, { method: "DELETE" }),
  chatNachrichten: (id: string, vor?: string, limit = 50) =>
    request<ChatNachrichtenSeiteDto>(`/chat/${id}/nachrichten?limit=${limit}${vor ? `&vor=${vor}` : ""}`),
  chatSenden: (id: string, eingabe: ChatNachrichtEingabe) =>
    request<ChatNachrichtDto>(`/chat/${id}/nachrichten`, { method: "POST", body: JSON.stringify(eingabe) }),
  // Roher Body wie beim Grundriss; Dateityp und -name stehen in Header/Query.
  chatBildSenden: async (id: string, datei: File, text?: string): Promise<ChatNachrichtDto> => {
    const token = getToken();
    const query = new URLSearchParams({ dateiname: datei.name || "bild" });
    if (text?.trim()) query.set("text", text.trim());
    const res = await fetch(`/api/chat/${id}/bilder?${query}`, {
      method: "POST",
      headers: { "Content-Type": datei.type, ...authKopf(token) },
      body: datei,
    });
    if (res.status === 401 && token) {
      sitzungBeenden();
    }
    if (!res.ok) {
      if (res.status === 413) throw new ApiFehler("Das Bild ist zu groß (maximal 8 MB).", 413);
      const body = await res.json().catch(() => ({ message: res.statusText }));
      throw new ApiFehler(body.message ?? `Bild konnte nicht gesendet werden (${res.status})`, res.status);
    }
    return res.json() as Promise<ChatNachrichtDto>;
  },
  chatAnhangUrl: (anhangId: string) => blobUrl(`/chat/anhaenge/${anhangId}`),
  chatNachrichtLoeschen: (nachrichtId: string) =>
    request<ChatNachrichtDto>(`/chat/nachrichten/${nachrichtId}`, { method: "DELETE" }),
  chatNachricht: (nachrichtId: string) => request<ChatNachrichtDto>(`/chat/nachrichten/${nachrichtId}`),
  chatReagieren: (nachrichtId: string, zeichen: string) =>
    request<ChatNachrichtDto>(`/chat/nachrichten/${nachrichtId}/reaktion`, { method: "PUT", body: JSON.stringify({ zeichen }) }),
  chatReaktionEntfernen: (nachrichtId: string) =>
    request<ChatNachrichtDto>(`/chat/nachrichten/${nachrichtId}/reaktion`, { method: "DELETE" }),
  chatGelesen: (id: string) => request<{ gelesen: true }>(`/chat/${id}/gelesen`, { method: "POST" }),

  // Kalender
  termine: (von: string, bis: string) =>
    request<TerminDto[]>(`/kalender/termine?von=${encodeURIComponent(von)}&bis=${encodeURIComponent(bis)}`),
  terminEinzeln: (id: string) => request<TerminDto>(`/kalender/termine/${id}`),
  terminAnlegen: (eingabe: TerminAnlegenEingabe) =>
    request<TerminDto>("/kalender/termine", { method: "POST", body: JSON.stringify(eingabe) }),
  terminAendern: (
    id: string,
    payload: { titel?: string; beschreibung?: string | null; ort?: string | null; beginn?: string; ende?: string; ganztaegig?: boolean; typId?: string }
  ) => request<TerminDto>(`/kalender/termine/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  terminTypen: () => request<TerminTypDto[]>("/kalender/typen"),
  terminTypAnlegen: (eingabe: TerminTypEingabe) => request<TerminTypDto>("/kalender/typen", { method: "POST", body: JSON.stringify(eingabe) }),
  terminTypAendern: (id: string, eingabe: TerminTypAendernEingabe) =>
    request<TerminTypDto>(`/kalender/typen/${id}`, { method: "PATCH", body: JSON.stringify(eingabe) }),
  terminTypenReihenfolge: (ids: string[]) =>
    request<TerminTypDto[]>("/kalender/typen/reihenfolge", { method: "PUT", body: JSON.stringify({ ids }) }),
  terminTypLoeschen: (id: string) => request<void>(`/kalender/typen/${id}`, { method: "DELETE" }),
  abwesenheitGruende: () => request<AbwesenheitGrundDto[]>("/kalender/abwesenheitsgruende"),
  abwesenheitGrundAnlegen: (eingabe: AbwesenheitGrundEingabe) =>
    request<AbwesenheitGrundDto>("/kalender/abwesenheitsgruende", { method: "POST", body: JSON.stringify(eingabe) }),
  abwesenheitGrundAendern: (id: string, eingabe: AbwesenheitGrundAendernEingabe) =>
    request<AbwesenheitGrundDto>(`/kalender/abwesenheitsgruende/${id}`, { method: "PATCH", body: JSON.stringify(eingabe) }),
  abwesenheitGruendeReihenfolge: (ids: string[]) =>
    request<AbwesenheitGrundDto[]>("/kalender/abwesenheitsgruende/reihenfolge", { method: "PUT", body: JSON.stringify({ ids }) }),
  abwesenheitGrundLoeschen: (id: string) => request<void>(`/kalender/abwesenheitsgruende/${id}`, { method: "DELETE" }),
  leistungsarten: () => request<LeistungsartDto[]>("/leistungsarten"),
  leistungsartAnlegen: (eingabe: LeistungsartEingabe) => request<LeistungsartDto>("/leistungsarten", { method: "POST", body: JSON.stringify(eingabe) }),
  leistungsartAendern: (id: string, eingabe: LeistungsartAendernEingabe) =>
    request<LeistungsartDto>(`/leistungsarten/${id}`, { method: "PATCH", body: JSON.stringify(eingabe) }),
  leistungsartenReihenfolge: (ids: string[]) =>
    request<LeistungsartDto[]>("/leistungsarten/reihenfolge", { method: "PUT", body: JSON.stringify({ ids }) }),
  leistungsartLoeschen: (id: string) => request<void>(`/leistungsarten/${id}`, { method: "DELETE" }),
  terminAbsagen: (id: string) => request<TerminDto>(`/kalender/termine/${id}/absagen`, { method: "POST" }),
  terminAntworten: (id: string, antwort: TerminAntwort, stundenErfassen?: boolean) =>
    request<TerminDto>(`/kalender/termine/${id}/antwort`, { method: "POST", body: JSON.stringify({ antwort, stundenErfassen }) }),
  terminStundenVormerken: (id: string, erfassen: boolean) =>
    request<TerminDto>(`/kalender/termine/${id}/stunden`, { method: "POST", body: JSON.stringify({ erfassen }) }),
  terminUebernehmen: (id: string) => request<TerminDto>(`/kalender/termine/${id}/uebernehmen`, { method: "POST" }),
  terminIcsHerunterladen: (id: string) => dateiHerunterladen(`/kalender/termine/${id}/ics`, "termin.ics"),
  abwesenheiten: (von: string, bis: string) =>
    request<AbwesenheitDto[]>(`/kalender/abwesenheiten?von=${encodeURIComponent(von)}&bis=${encodeURIComponent(bis)}`),
  abwesenheitRechte: () => request<AbwesenheitRechteDto>("/kalender/abwesenheiten/rechte"),
  abwesenheitAnlegen: (eingabe: AbwesenheitAnlegenEingabe) =>
    request<AbwesenheitDto>("/kalender/abwesenheiten", { method: "POST", body: JSON.stringify(eingabe) }),
  abwesenheitStornieren: (id: string) => request<{ ok: true }>(`/kalender/abwesenheiten/${id}/stornieren`, { method: "POST" }),

  // Zugang der Klient:innen zur App (Verwaltung durch Mitarbeitende)
  klientZugang: (klientId: string) => request<KlientZugangDto>(`/klienten/${klientId}/zugang`),
  klientZugangEinladen: (klientId: string, email: string) =>
    request<KlientEinladungDto>(`/klienten/${klientId}/zugang`, { method: "POST", body: JSON.stringify({ email }) }),
  klientZugangNeuEinladen: (klientId: string, email?: string) =>
    request<KlientEinladungDto>(`/klienten/${klientId}/zugang/neu-einladen`, {
      method: "POST",
      body: JSON.stringify(email ? { email } : {}),
    }),
  klientZugangEmailAendernLink: (klientId: string) =>
    request<KlientEmailAenderungLinkDto>(`/klienten/${klientId}/zugang/email-aendern-link`, { method: "POST" }),
  klientZugangAktivSetzen: (klientId: string, aktiv: boolean) =>
    request<KlientZugangDto>(`/klienten/${klientId}/zugang`, { method: "PATCH", body: JSON.stringify({ aktiv }) }),
  // Arbeitszeit der Mitarbeitenden (migrations/0090)
  arbeitszeitRechte: () => request<ArbeitszeitRechteDto>("/arbeitszeit/rechte"),
  arbeitszeitStatus: () => request<ArbeitszeitStatusDto>("/arbeitszeit/status"),
  // idempotenzSchluessel: von der Stempel-Warteschlange
  // (offline/stempel-warteschlange.ts) -- derselbe Druck darf mehrmals ankommen.
  arbeitszeitStempeln: (e: ArbeitszeitStempelEingabe, idempotenzSchluessel: string) =>
    request<ArbeitszeitStatusDto>("/arbeitszeit/stempeln", {
      method: "POST",
      body: JSON.stringify(e),
      headers: { "Idempotency-Key": idempotenzSchluessel },
    }),
  arbeitszeitMonat: (monat: string, benutzerId?: string) =>
    request<ArbeitszeitMonatDto>(`/arbeitszeit/monat?monat=${monat}${benutzerId ? `&benutzerId=${benutzerId}` : ""}`),
  arbeitszeitTeam: (monat: string) => request<ArbeitszeitTeamDto>(`/arbeitszeit/team?monat=${monat}`),
  arbeitszeitNachtragen: (e: ArbeitszeitDienstEingabe) =>
    request<ArbeitszeitDienstDto>("/arbeitszeit/dienste", { method: "POST", body: JSON.stringify(e) }),
  arbeitszeitKorrigieren: (dienstId: string, e: ArbeitszeitDienstEingabe) =>
    request<ArbeitszeitDienstDto>(`/arbeitszeit/dienste/${dienstId}`, { method: "PUT", body: JSON.stringify(e) }),
  arbeitszeitEntfernen: (dienstId: string, grund: string) =>
    request<void>(`/arbeitszeit/dienste/${dienstId}/entfernen`, { method: "POST", body: JSON.stringify({ grund }) }),
  arbeitszeitVerlauf: (dienstId: string) => request<ArbeitszeitVerlaufDto>(`/arbeitszeit/dienste/${dienstId}/verlauf`),
  arbeitszeitBegruenden: (e: { benutzerId: string; dienstId: string; regel: string; text: string }) =>
    request<void>("/arbeitszeit/begruendungen", { method: "POST", body: JSON.stringify(e) }),
  arbeitszeitBestaetigen: (monat: string) =>
    request<ArbeitszeitMonatDto>(`/arbeitszeit/monat/${monat}/bestaetigen`, { method: "POST" }),
  arbeitszeitAbzeichnen: (monat: string, benutzerId: string) =>
    request<ArbeitszeitMonatDto>(`/arbeitszeit/monat/${monat}/abzeichnen`, { method: "POST", body: JSON.stringify({ benutzerId }) }),
  arbeitszeitZurueckgeben: (monat: string, benutzerId: string, notiz: string) =>
    request<ArbeitszeitMonatDto>(`/arbeitszeit/monat/${monat}/zurueckgeben`, { method: "POST", body: JSON.stringify({ benutzerId, notiz }) }),
  arbeitszeitRegelwerk: () => request<{ aktuell: ArbeitszeitRegelwerkDto; fassungen: ArbeitszeitRegelwerkDto[] }>("/arbeitszeit/regelwerk"),
  arbeitszeitRegelwerkAnlegen: (giltAb: string, werte: ArbeitszeitRegelwerkWerte, notiz: string | null) =>
    request<ArbeitszeitRegelwerkDto>("/arbeitszeit/regelwerk", { method: "POST", body: JSON.stringify({ giltAb, werte, notiz }) }),
  dienstarten: () => request<DienstartDto[]>("/arbeitszeit/dienstarten"),
  dienstartSpeichern: (id: string | null, e: Omit<DienstartDto, "id">) =>
    request<DienstartDto>(id ? `/arbeitszeit/dienstarten/${id}` : "/arbeitszeit/dienstarten", {
      method: id ? "PUT" : "POST",
      body: JSON.stringify(e),
    }),
  mitarbeiterVertraege: (benutzerId: string) => request<MitarbeiterVertragDto[]>(`/arbeitszeit/vertraege/${benutzerId}`),
  mitarbeiterVertragAnlegen: (benutzerId: string, e: MitarbeiterVertragEingabe) =>
    request<MitarbeiterVertragDto>(`/arbeitszeit/vertraege/${benutzerId}`, { method: "POST", body: JSON.stringify(e) }),
  arbeitszeitEinstellung: () => request<ArbeitszeitEinstellungDto>("/arbeitszeit/einstellung"),
  arbeitszeitEinstellungSpeichern: (e: ArbeitszeitEinstellungDto) =>
    request<ArbeitszeitEinstellungDto>("/arbeitszeit/einstellung", { method: "PUT", body: JSON.stringify(e) }),
  arbeitszeitLohnVorschau: (monat: string) => request<ArbeitszeitLohnVorschauDto>(`/arbeitszeit/lohnexport?monat=${monat}`),
  arbeitszeitLohnExport: (monat: string, format: "lodas" | "csv") =>
    dateiPerPostHerunterladen("/arbeitszeit/lohnexport", { monat, format }, `arbeitszeit-${monat}.${format === "csv" ? "csv" : "txt"}`),
};
