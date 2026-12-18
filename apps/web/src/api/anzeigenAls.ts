/**
 * Modus "Anzeigen als" (Admin-Konsole): hecaso mit den Rechten eines
 * Account-Typs ansehen. Der Zustand liegt im sessionStorage, also nur in
 * DIESEM Tab -- ein zweiter Tab bleibt im eigenen Konto, und mit dem Tab
 * endet auch der Modus. Wirksam wird er allein ueber den Header
 * X-Anzeigen-Als (api/client.ts); was erlaubt ist und dass nichts
 * gespeichert wird, entscheidet der Server (apps/api/src/auth/anzeigen-als.ts).
 */
const SPEICHER = "zv-anzeigen-als";
/** Nach dem Beenden wieder dort landen, wo der Modus gestartet wurde. */
export const NACH_ANZEIGEN_ALS_SPEICHER = "zv-nach-anzeigen-als";

export interface AnzeigenAls {
  id: string;
  name: string;
}

export function anzeigenAls(): AnzeigenAls | null {
  try {
    const roh = sessionStorage.getItem(SPEICHER);
    if (!roh) return null;
    const wert = JSON.parse(roh) as Partial<AnzeigenAls>;
    return typeof wert.id === "string" && typeof wert.name === "string" ? { id: wert.id, name: wert.name } : null;
  } catch {
    return null;
  }
}

/**
 * Neu laden statt im laufenden Zustand umschalten: jede Seite, jedes Menue
 * und jede Liste hat ihre Rechte schon geladen. Ein Neuladen holt alles mit
 * dem neuen Header -- sonst bliebe irgendwo ein Knopf aus dem eigenen Konto
 * stehen.
 */
export function anzeigenAlsStarten(typ: AnzeigenAls): void {
  sessionStorage.setItem(SPEICHER, JSON.stringify(typ));
  window.location.reload();
}

export function anzeigenAlsBeenden(): void {
  sessionStorage.removeItem(SPEICHER);
  sessionStorage.setItem(NACH_ANZEIGEN_ALS_SPEICHER, "1");
  // Wert von EINSTELLUNGEN_BEREICH_SPEICHER (pages/Einstellungen.tsx); als
  // Text, damit dieses Modul nicht die ganze Einstellungsseite importiert.
  sessionStorage.setItem("zv-einstellungen-bereich", "anzeigen-als");
  window.location.reload();
}

/** Nur der Header; ohne Modus ein leeres Objekt. */
export function anzeigenAlsKopf(): Record<string, string> {
  const a = anzeigenAls();
  return a ? { "X-Anzeigen-Als": a.id } : {};
}
