/**
 * Die aktuelle Seite steht im Hash der Adresse (`#kassenbuch`,
 * `#klienten/archiv`, `#klienten/aktiv/<id>`), damit Neuladen im Browser
 * dort bleibt, wo man war (Rückmeldung Dennis, 19.12.2026: „wenn ich die
 * Seite aktualisiere, lande ich immer auf der Startseite“).
 *
 * Warum Hash und kein Pfad: Es gibt keinen Router, und nginx
 * (apps/web/nginx.conf) sowie der Service Worker liefern nur `/` aus. Ein
 * Hash geht nie an den Server, braucht also weder dort noch offline eine
 * Ausnahme.
 *
 * Warum `replaceState` und kein `pushState`: Dann entstünde mit jedem Klick
 * ein Verlaufseintrag, und „Zurück“ im Browser müsste die App selbst
 * zurückspulen (popstate). Das ist eine eigene Entscheidung; hier geht es
 * nur ums Neuladen.
 *
 * In der Adresse steht höchstens die ID einer Akte, nie ein Name: der
 * Browserverlauf und synchronisierte Lesezeichen sind kein Ort für
 * Sozialdaten. Die ID allein verrät außerhalb der Anmeldung nichts.
 */
import type { KlientenAnsicht, Tab } from "./navigation";

export interface SeitenAdresse {
  tab: Tab;
  klientenAnsicht?: KlientenAnsicht;
  /** Offene Akte; nur in der Ansicht „aktiv“ (siehe adresseLesen). */
  klientId?: string;
}

// Record statt Liste: kommt ein neuer Seitenwert dazu, meldet der Typprüfer
// hier, dass er fehlt -- sonst fiele er beim Neuladen still auf die Startseite.
const GUELTIGE_SEITEN: Record<Tab, boolean> = {
  dashboard: true,
  aufgaben: true,
  mitarbeitende: true,
  standorte: true,
  klienten: true,
  nachrichten: true,
  kalender: true,
  kassenbuch: true,
  tagesberichte: true,
  stunden: true,
  arbeitszeit: true,
  einstellungen: true,
  vertretung: true,
  organigramm: true,
  hzl: true,
  "datev-export": true,
  // Nur ein Sprungziel, wird nie selbst zur Seite (Shell.geheZu).
  rueckmeldungen: false,
  formulare: true,
  aufgabenregeln: true,
  "admin-konsole": true,
};

const ANSICHTEN: KlientenAnsicht[] = ["aktiv", "archiv", "anwaerter"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function istTab(wert: string): wert is Tab {
  return Object.prototype.hasOwnProperty.call(GUELTIGE_SEITEN, wert) && GUELTIGE_SEITEN[wert as Tab];
}

/** Liest die Seite aus dem Hash; null, wenn keiner da ist oder er nicht passt. */
export function adresseLesen(hash: string = window.location.hash): SeitenAdresse | null {
  const teile = hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  const [tab, ansicht, klientId] = teile;
  if (!tab || !istTab(tab)) return null;
  if (tab !== "klienten") return { tab };
  const klientenAnsicht = ANSICHTEN.includes(ansicht as KlientenAnsicht) ? (ansicht as KlientenAnsicht) : "aktiv";
  // Klienten.tsx stellt beim Öffnen einer Akte auf „aktiv“ um; eine Akte aus
  // Archiv oder Anwärterliste würde die Ansicht also beim Neuladen wechseln.
  // Dort bleibt deshalb die Liste stehen.
  if (klientenAnsicht === "aktiv" && klientId && UUID.test(klientId)) return { tab, klientenAnsicht, klientId };
  return { tab, klientenAnsicht };
}

export function adresseAlsHash(a: SeitenAdresse): string {
  if (a.tab === "dashboard") return "";
  if (a.tab !== "klienten") return `#${a.tab}`;
  const ansicht = a.klientenAnsicht ?? "aktiv";
  if (ansicht === "aktiv" && a.klientId) return `#klienten/aktiv/${encodeURIComponent(a.klientId)}`;
  return ansicht === "aktiv" ? "#klienten" : `#klienten/${ansicht}`;
}

function hashSetzen(hash: string) {
  if (window.location.hash === hash || (!window.location.hash && !hash)) return;
  const url = new URL(window.location.href);
  url.hash = hash;
  // history.state mitnehmen: der Übergabemodus (HzlUebergabe.tsx) legt dort
  // seine Sperre gegen „Zurück“ ab.
  window.history.replaceState(window.history.state, "", url.toString());
}

export function adresseSchreiben(a: SeitenAdresse) {
  hashSetzen(adresseAlsHash(a));
}

/** Beim Abmelden: die nächste Person am Gerät soll auf der Startseite beginnen. */
export function adresseLoeschen() {
  hashSetzen("");
}
