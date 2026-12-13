/**
 * Der Rechte-Katalog (packages/shared/src/index.ts, Abschnitt Rechte-Katalog) ist die Lesart
 * der Registry fuer die Rechte-Einstellung. Drei Dinge muessen stimmen, sonst
 * zeigt der Editor etwas anderes, als die Rechte-Pruefung tut:
 *
 * 1. Katalog und Registry kennen genau dieselben Rechte. Ein neues Recht ohne
 *    Katalogeintrag waere im Editor unsichtbar und damit nie vergebbar.
 * 2. "ohneWirkung" ist ehrlich: genau die Rechte, die keine Stelle im Code
 *    prueft, tragen die Markierung. Wird eines spaeter verdrahtet, wird dieser
 *    Test rot, bis die Markierung weg ist -- sonst stuende im Editor weiter
 *    "wirkt noch nicht" an einem Recht, das laengst sperrt.
 * 3. Sensible Rechte stecken nur dort in einer Stufe, wo das bewusst
 *    entschieden ist (Konzept, Frage 1): alles andere Sensible bleibt
 *    "besonders" und wird einzeln erlaubt.
 *
 * Braucht keine Datenbank: reine Pruefung von Code gegen Code.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { alleKatalogRechte, rechtSchluessel, RECHTE_KATALOG } from "@zimmerakte/shared";
import { RECHTE_REGISTRY } from "../src/rechte/registry";

const SENSIBEL_IN_STUFE_ERLAUBT = new Set(["klienten.lesen-akte", "kassenbuch.buchen"]);

function tsDateien(ordner: string): string[] {
  return readdirSync(ordner).flatMap((name) => {
    const pfad = join(ordner, name);
    if (statSync(pfad).isDirectory()) return tsDateien(pfad);
    return pfad.endsWith(".ts") && !pfad.endsWith(".spec.ts") ? [pfad] : [];
  });
}

// Kommentare raus: rechte.decorator.ts nennt "klienten", "lesen-akte" als
// Beispiel im Kommentar -- das ist keine Pruefung und darf nicht zaehlen.
function ohneKommentare(quelltext: string): string {
  return quelltext.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'])\/\/.*$/gm, "$1");
}

const QUELLEN = tsDateien(join(__dirname, "..", "src"))
  .filter((p) => !p.endsWith(join("rechte", "registry.ts")))
  .map((p) => ohneKommentare(readFileSync(p, "utf8")))
  .join("\n");

function wirdGeprueft(modul: string, aktion: string): boolean {
  const m = modul.replace(/-/g, "\\-");
  const a = aktion.replace(/-/g, "\\-");
  const muster = [
    // hatRecht("m", "a"), recht("m", "a"), ErfordertRecht("m", "a"), ["m", "a"]
    new RegExp(`["']${m}["']\\s*,\\s*["']${a}["']`),
    // darf({ modul: "m", aktion: "a" }) und Audit-/Delegationsobjekte
    new RegExp(`modul:\\s*["']${m}["']\\s*,\\s*aktion:\\s*["']${a}["']`),
  ];
  // arbeitszeit.service.ts prueft ueber this.verlange("aktion", ...) mit festem Modul.
  if (modul === "arbeitszeit") muster.push(new RegExp(`verlange\\(\\s*["']${a}["']`));
  return muster.some((x) => x.test(QUELLEN));
}

describe("Rechte-Katalog", () => {
  const katalog = alleKatalogRechte();
  const katalogSchluessel = katalog.map(rechtSchluessel);
  const registrySchluessel = RECHTE_REGISTRY.map(rechtSchluessel);

  it("kennt genau die Rechte der Registry, jedes genau einmal", () => {
    expect(new Set(katalogSchluessel).size).toBe(katalogSchluessel.length);
    expect([...katalogSchluessel].sort()).toEqual([...registrySchluessel].sort());
    expect(katalogSchluessel.length).toBeGreaterThan(70);
  });

  it("markiert genau die Rechte als ohne Wirkung, die keine Stelle im Code prueft", () => {
    const falsch = katalog
      .filter((e) => Boolean(e.ohneWirkung) === wirdGeprueft(e.modul, e.aktion))
      .map((e) => `${rechtSchluessel(e)}: ${e.ohneWirkung ? "markiert, wird aber geprueft" : "nicht markiert, wird aber nirgends geprueft"}`);
    expect(falsch).toEqual([]);
    // Ein Suchmuster, das nichts findet, wuerde alles als "ohne Wirkung"
    // durchwinken -- die meisten Rechte muessen gefunden werden.
    expect(katalog.filter((e) => wirdGeprueft(e.modul, e.aktion)).length).toBeGreaterThan(55);
  });

  it("legt sensible Rechte nur nach Entscheidung in eine Stufe", () => {
    const sensibel = new Set(RECHTE_REGISTRY.filter((e) => e.sensibel).map(rechtSchluessel));
    const inStufe = katalog
      .filter((e) => e.stufe !== "besonders" && sensibel.has(rechtSchluessel(e)))
      .map(rechtSchluessel)
      .sort();
    expect(inStufe).toEqual([...SENSIBEL_IN_STUFE_ERLAUBT].sort());
  });

  it("hat keine leeren Kategorien oder Bausteine", () => {
    for (const k of RECHTE_KATALOG) {
      expect(k.bausteine.length).toBeGreaterThan(0);
      for (const b of k.bausteine) expect(b.rechte.length).toBeGreaterThan(0);
    }
  });
});
