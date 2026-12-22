import { createHash } from "node:crypto";

/**
 * SHA-256 der Beispielwerte aus .env.example (Sicherheitspruefung
 * 22.12.2026). Gehasht statt im Klartext, damit hier kein zweiter Fundort
 * fuer gitleaks entsteht; die Werte selbst stehen ohnehin oeffentlich im
 * Repository -- genau deshalb duerfen sie in Produktion nicht gelten.
 * Wer .env.example aendert, aendert diese Hashes mit (Test
 * beispiel-schluessel.e2e-spec.ts vergleicht sie mit der Datei).
 */
export const BEISPIEL_HASHES = {
  JWT_SECRET: "72c88ef7526391923e7740df52d4f1694e5e39ad322487890dfec06b4dfa6042",
  TOTP_ENCRYPTION_KEY: "84129d054e2216ce06bbf61bc44a5d40a145cee5fcf9bb9bed2497db50651f03",
} as const;

const hash = (wert: string) => createHash("sha256").update(wert.trim()).digest("hex");

/**
 * In Produktion:
 *  - JWT_SECRET aus .env.example -> Start bricht ab. Mit einem bekannten
 *    Schluessel kann jeder gueltige Anmeldungen faelschen. Ein Wechsel ist
 *    harmlos: alle melden sich einmal neu an.
 *  - TOTP_ENCRYPTION_KEY aus .env.example -> nur eine Warnung im Log. Ein
 *    Wechsel macht alle gespeicherten 2FA-Geheimnisse unlesbar; erst
 *    umschluesseln, dann wird daraus ebenfalls ein Abbruch.
 * Ausserhalb der Produktion (Entwicklung, Tests, CI) gelten die Beispielwerte.
 */
export function beispielSchluesselPruefen(env: NodeJS.ProcessEnv = process.env, warnen: (t: string) => void = console.warn): void {
  if (env.NODE_ENV !== "production") return;
  if (env.JWT_SECRET && hash(env.JWT_SECRET) === BEISPIEL_HASHES.JWT_SECRET) {
    throw new Error(
      "JWT_SECRET ist der Beispielwert aus .env.example. Damit liessen sich Anmeldungen faelschen. " +
        "Neuen Wert erzeugen: openssl rand -base64 32 (siehe docs/DEPLOYMENT.md, Abschnitt 3)."
    );
  }
  if (env.TOTP_ENCRYPTION_KEY && hash(env.TOTP_ENCRYPTION_KEY) === BEISPIEL_HASHES.TOTP_ENCRYPTION_KEY) {
    warnen(
      "WARNUNG: TOTP_ENCRYPTION_KEY ist der Beispielwert aus .env.example. Die 2FA-Geheimnisse sind damit " +
        "praktisch unverschluesselt. Nicht einfach austauschen -- erst umschluesseln, siehe .env.example."
    );
  }
}
