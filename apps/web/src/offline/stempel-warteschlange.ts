import { useEffect, useState } from "react";
import { ApiFehler, api, tokenBenutzerId, type ArbeitszeitStempelEingabe } from "../api/client";

/**
 * Offline-Warteschlange fuer Stempeldruecke (Arbeitszeit, migrations/0088).
 *
 * Anders als beim Kassenbuch (offline/warteschlange.ts) geht ein Druck hier
 * ZUERST direkt an den Server: nur so steht er als "erfasst" mit der
 * Serverzeit im Nachweis. Erst wenn das Netz fehlt, landet er hier -- mit
 * der Geraetezeit des Drucks. Der Server nimmt die bis 72 Stunden
 * rueckwirkend an und kennzeichnet den Abschnitt als "offline erfasst";
 * die Pruefung, ob der Druck plausibel ist, bleibt damit beim Server.
 *
 * Reihenfolge zaehlt: Beginn, Wechsel und Ende muessen in der Reihenfolge
 * ankommen, in der sie gedrueckt wurden. Deshalb sendet ein Lauf strikt
 * nacheinander und bricht beim ersten voruebergehenden Fehler ab.
 *
 * Gespeichert werden nur Aktion, Zeitart, Dienstart-/Einrichtungs-ID und
 * Zeitpunkt -- keine Namen. Jeder Eintrag gehoert der Person, die gedrueckt
 * hat; nur deren Sitzung sendet ihn (sonst stuende die Zeit bei jemand anderem).
 */

export interface StempelEintrag {
  schluessel: string;
  benutzerId: string;
  eingabe: ArbeitszeitStempelEingabe & { geraetezeit: string };
  status: "wartet" | "abgelehnt";
  fehler?: string;
}

const SCHLUESSEL = "zv-arbeitszeit-warteschlange";
const beobachter = new Set<() => void>();

function allesLesen(): StempelEintrag[] {
  try {
    const roh = JSON.parse(localStorage.getItem(SCHLUESSEL) ?? "[]") as unknown;
    return Array.isArray(roh) ? roh.filter((e) => typeof e?.schluessel === "string" && typeof e?.benutzerId === "string") : [];
  } catch {
    return [];
  }
}

function allesSchreiben(eintraege: StempelEintrag[]) {
  // Kein try/catch: scheitert das Speichern, darf die Oberflaeche nicht
  // "gestempelt" melden.
  if (eintraege.length === 0) localStorage.removeItem(SCHLUESSEL);
  else localStorage.setItem(SCHLUESSEL, JSON.stringify(eintraege));
  beobachter.forEach((f) => f());
}

export function eigeneStempel(): StempelEintrag[] {
  const ich = tokenBenutzerId();
  return ich ? allesLesen().filter((e) => e.benutzerId === ich) : [];
}

export function stempelVerwerfen(schluessel: string) {
  allesSchreiben(allesLesen().filter((e) => e.schluessel !== schluessel));
}

/** Kein HTTP-Status = keine Verbindung (fetch wirft TypeError); 5xx und 401 ebenso voruebergehend. */
function istVoruebergehend(err: unknown): boolean {
  return !(err instanceof ApiFehler) || err.status >= 500 || err.status === 401;
}

/**
 * Ein Druck: erst live, bei fehlendem Netz in die Warteschlange. Liefert
 * "gesendet" oder "wartet"; inhaltliche Ablehnungen (409, 400 …) werfen
 * weiter, damit die Oberflaeche sie zeigt.
 */
export async function stempeln(eingabe: ArbeitszeitStempelEingabe): Promise<"gesendet" | "wartet"> {
  const benutzerId = tokenBenutzerId();
  if (!benutzerId) throw new Error("Nicht angemeldet.");
  const schluessel = crypto.randomUUID();
  const gedrueckt = new Date().toISOString();
  // Wartet schon etwas, muss dieser Druck dahinter: sonst kaeme ein "Ende"
  // vor dem "Beginn" an, der noch im Funkloch steckt.
  if (eigeneStempel().some((e) => e.status === "wartet")) {
    allesSchreiben([...allesLesen(), { schluessel, benutzerId, eingabe: { ...eingabe, geraetezeit: gedrueckt }, status: "wartet" }]);
    void uebertragen();
    return "wartet";
  }
  try {
    await api.arbeitszeitStempeln(eingabe, schluessel);
    return "gesendet";
  } catch (err) {
    if (!istVoruebergehend(err)) throw err;
    // Derselbe Schluessel: kam die erste Anfrage doch an, verwirft der Server
    // die Wiederholung, statt doppelt zu stempeln.
    allesSchreiben([...allesLesen(), { schluessel, benutzerId, eingabe: { ...eingabe, geraetezeit: gedrueckt }, status: "wartet" }]);
    return "wartet";
  }
}

let laufend: Promise<void> | null = null;

async function lauf(): Promise<void> {
  for (const e of eigeneStempel()) {
    if (e.status !== "wartet") continue;
    try {
      await api.arbeitszeitStempeln(e.eingabe, e.schluessel);
      stempelVerwerfen(e.schluessel);
    } catch (err) {
      if (istVoruebergehend(err)) return;
      // Inhaltlich abgelehnt (z. B. aelter als 72 Std.): sichtbar lassen und
      // die folgenden Druecke anhalten -- sie bauen auf diesem auf.
      allesSchreiben(allesLesen().map((x) => (x.schluessel === e.schluessel ? { ...x, status: "abgelehnt" as const, fehler: (err as Error).message } : x)));
      return;
    }
  }
}

export function uebertragen(): Promise<void> {
  if (laufend) return laufend;
  // .finally() am fertigen Promise, nicht try/finally im Rumpf -- siehe
  // offline/warteschlange.ts, dort im Browser als Fehler gemessen.
  laufend = lauf().finally(() => {
    laufend = null;
  });
  return laufend;
}

/** Eintraege der angemeldeten Person, live; sendet automatisch, solange etwas wartet. */
export function useStempelWarteschlange(beiFertig: () => void): StempelEintrag[] {
  const [eintraege, setEintraege] = useState(eigeneStempel);
  useEffect(() => {
    const neu = () => setEintraege(eigeneStempel());
    const ausAnderemTab = (e: StorageEvent) => {
      if (e.key === SCHLUESSEL) neu();
    };
    beobachter.add(neu);
    window.addEventListener("storage", ausAnderemTab);
    return () => {
      beobachter.delete(neu);
      window.removeEventListener("storage", ausAnderemTab);
    };
  }, []);
  const wartet = eintraege.some((e) => e.status === "wartet");
  useEffect(() => {
    if (!wartet) return;
    const versuch = () => void uebertragen().then(beiFertig);
    versuch();
    window.addEventListener("online", versuch);
    const takt = window.setInterval(versuch, 30_000);
    return () => {
      window.removeEventListener("online", versuch);
      window.clearInterval(takt);
    };
    // beiFertig absichtlich nicht in den Abhaengigkeiten: ein neuer Callback
    // je Render wuerde den Takt staendig neu starten.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wartet]);
  return eintraege;
}
