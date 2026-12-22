/**
 * Beispielschluessel aus .env.example duerfen in Produktion nicht gelten
 * (Sicherheitspruefung 22.12.2026, common/beispiel-schluessel.ts). Braucht
 * keine Datenbank.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BEISPIEL_HASHES, beispielSchluesselPruefen } from "../src/common/beispiel-schluessel";

const beispiel = Object.fromEntries(
  readFileSync(join(__dirname, "../../../.env.example"), "utf8")
    .split("\n")
    .filter((z) => /^[A-Z_]+=/.test(z))
    .map((z) => [z.slice(0, z.indexOf("=")), z.slice(z.indexOf("=") + 1).trim()])
);
const fremd = "ein_echter_zufaelliger_wert_mit_mehr_als_32_zeichen";

describe("Beispielschluessel aus .env.example", () => {
  it("die Hashes passen zur heutigen .env.example (sonst prueft der Start ins Leere)", () => {
    for (const name of ["JWT_SECRET", "TOTP_ENCRYPTION_KEY"] as const) {
      expect(createHash("sha256").update(beispiel[name]).digest("hex")).toBe(BEISPIEL_HASHES[name]);
    }
  });

  it("Produktion mit Beispiel-JWT_SECRET: Start bricht ab", () => {
    expect(() => beispielSchluesselPruefen({ NODE_ENV: "production", JWT_SECRET: beispiel.JWT_SECRET })).toThrow(/Beispielwert/);
  });

  it("Produktion mit eigenem JWT_SECRET: startet", () => {
    expect(() => beispielSchluesselPruefen({ NODE_ENV: "production", JWT_SECRET: fremd })).not.toThrow();
  });

  it("Produktion mit Beispiel-TOTP-Schluessel: nur Warnung, kein Abbruch", () => {
    const warnungen: string[] = [];
    beispielSchluesselPruefen({ NODE_ENV: "production", JWT_SECRET: fremd, TOTP_ENCRYPTION_KEY: beispiel.TOTP_ENCRYPTION_KEY }, (t) => warnungen.push(t));
    expect(warnungen).toHaveLength(1);
  });

  it("Entwicklung und Tests duerfen die Beispielwerte benutzen", () => {
    const warnungen: string[] = [];
    expect(() =>
      beispielSchluesselPruefen({ NODE_ENV: "development", JWT_SECRET: beispiel.JWT_SECRET, TOTP_ENCRYPTION_KEY: beispiel.TOTP_ENCRYPTION_KEY }, (t) => warnungen.push(t))
    ).not.toThrow();
    expect(warnungen).toHaveLength(0);
  });
});
