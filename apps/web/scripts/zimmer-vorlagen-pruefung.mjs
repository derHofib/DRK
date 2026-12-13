/**
 * Browserpruefung "Zimmer-Vorlagen" (Konzept „Neues Zimmer“ 13.12.2026, Stufe 3).
 * Misst statt anzusehen:
 *   - Typen & Listen → Zimmer-Vorlagen startet leer;
 *   - eine Vorlage mit Fläche, zwei Merkmalen und Inventar wird angelegt und
 *     in der Liste zusammengefasst;
 *   - „Neues Zimmer“ zeigt die Vorlage als Auswahl; ein Klick füllt Fläche,
 *     Merkmale, Schlüssel und Inventar vor, und das angelegte Zimmer hat
 *     laut Server genau diese Werte;
 *   - Löschen der Vorlage lässt das Zimmer unverändert;
 *   - kein waagerechter Überlauf (Vorlagen-Dialog 1440 und 390 px, beide Stile).
 *
 * Voraussetzung: API + Dev-Server laufen, frischer Träger aus seed-zimmer.ts.
 * Nutzung: node scripts/zimmer-vorlagen-pruefung.mjs <slug> <leitungEmail> <passwort> [bildordner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, leitungEmail, passwort, bildordner] = process.argv;
if (!slug || !leitungEmail || !passwort) {
  console.error("Nutzung: node scripts/zimmer-vorlagen-pruefung.mjs <slug> <leitungEmail> <passwort> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
const ERWARTETE_MESSUNGEN = 12;
const browser = await chromium.launch(process.env.CHROMIUM_PFAD ? { executablePath: process.env.CHROMIUM_PFAD } : {});
const fehler = [];
let messungen = 0;
function pruefe(bedingung, beschreibung) {
  messungen++;
  if (!bedingung) fehler.push(beschreibung);
  console.log(`${bedingung ? "OK  " : "FAIL"} ${beschreibung}`);
}
const ueberlauf = (page, selektor) =>
  page.evaluate((selektor) => {
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth) return "Seite";
    const rahmen = document.querySelector(selektor);
    if (!rahmen) return "fehlt";
    const r = rahmen.getBoundingClientRect();
    const raus = [...rahmen.querySelectorAll("*")].find((k) => {
      const kr = k.getBoundingClientRect();
      return kr.width > 0 && kr.right > r.right + 0.5;
    });
    return raus ? `${raus.tagName}.${raus.className}` : null;
  }, selektor);
const bild = async (page, name) => bildordner && page.screenshot({ path: `${bildordner}/${name}.png` });
const api = (page, pfad) =>
  page.evaluate(async (pfad) => {
    const r = await fetch(`/api${pfad}`, { headers: { Authorization: `Bearer ${localStorage.getItem("zimmerakte_token")}` } });
    return r.json();
  }, pfad);

async function anmelden(colorScheme, design) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, colorScheme, deviceScaleFactor: bildordner ? 2 : 1 });
  await page.goto(BASIS, { waitUntil: "networkidle" });
  await page.evaluate((d) => localStorage.setItem("zimmerakte_design", d), design);
  await page.fill("#mandantSlug", slug);
  await page.fill("#email", leitungEmail);
  await page.fill("#passwort", passwort);
  await page.click('button[type="submit"]');
  await page.waitForSelector(".zv-content", { timeout: 10000 });
  return page;
}

async function zuVorlagen(page) {
  const lasche = page.locator(".zv-aktenlippe-lasche");
  await lasche.waitFor({ timeout: 10000 });
  if ((await lasche.getAttribute("aria-expanded")) === "false") await lasche.click();
  await page.locator("#zv-organisatorisch button:has-text('Typen & Listen')").click();
  await page.locator(".zv-typen-nav-punkt", { hasText: "Zimmer-Vorlagen" }).click();
  await page.waitForSelector(".zv-typen-inhalt h3:has-text('Zimmer-Vorlagen')");
}

// --- Classic hell 1440: anlegen, anwenden, löschen -------------------------
{
  const page = await anmelden("light", "classic");
  await zuVorlagen(page);
  pruefe(await page.locator("[data-testid=zimmer-vorlagen-leer]").isVisible(), "Zimmer-Vorlagen starten leer");
  await page.getByRole("button", { name: "Neue Vorlage" }).click();
  const d = page.locator(".zv-modal");
  await d.locator("#zv-vorlage-name").fill("Standardzimmer");
  await d.locator("#zv-vorlage-flaeche").fill("16,5");
  await d.locator("#zv-vorlage-schluessel").fill("2");
  await d.locator(".zv-regel-chip", { hasText: "Eigenes Bad" }).click();
  await d.locator(".zv-regel-chip", { hasText: "WLAN" }).click();
  await d.getByRole("button", { name: "Gegenstand hinzufügen" }).click();
  await d.getByLabel("Gegenstand 1", { exact: true }).fill("Bett");
  await d.getByRole("button", { name: "Gegenstand hinzufügen" }).click();
  await d.getByLabel("Gegenstand 2", { exact: true }).fill("Kleiderschrank");
  const u1 = await ueberlauf(page, ".zv-modal");
  pruefe(u1 === null, `Vorlagen-Dialog 1440 Classic: kein Überlauf (${u1})`);
  await bild(page, "umgesetzt-10-vorlage-dialog-classic-hell");
  await d.getByRole("button", { name: "Vorlage anlegen" }).click();
  await page.waitForSelector("[data-testid=zimmer-vorlage]");
  const zeile = (await page.locator("[data-testid=zimmer-vorlage]").textContent()) ?? "";
  pruefe(zeile.includes("Standardzimmer") && zeile.includes("16,5 m²") && zeile.includes("Eigenes Bad, WLAN") && zeile.includes("2 Gegenstände"), `Liste fasst die Vorlage zusammen („${zeile}“)`);
  await bild(page, "umgesetzt-11-vorlagen-liste-classic-hell");

  await page.getByRole("button", { name: /^Standorte/ }).first().click();
  await page.locator('button:has-text("Verwalten")').first().click();
  await page.waitForSelector(".zv-room-card-knopf");
  await page.locator(".zv-seiten-kopf").getByRole("button", { name: "Neues Zimmer" }).first().click();
  const f = page.locator(".zv-modal");
  const chip = f.locator('[aria-labelledby="zf-vorlage-label"] .zv-regel-chip', { hasText: "Standardzimmer" });
  // Die Vorlagen laden nach dem Oeffnen; erst warten, dann messen.
  await chip.waitFor({ timeout: 5000 }).catch(() => {});
  pruefe(await chip.isVisible(), "„Neues Zimmer“ bietet die Vorlage an");
  await chip.click();
  pruefe((await f.locator("#zf-flaeche").inputValue()) === "16,5" && (await f.locator("#zf-schluessel-anzahl").inputValue()) === "2", "Vorlage füllt Fläche und Schlüssel vor");
  pruefe((await f.locator('[aria-labelledby="zf-merkmale-label"] .zv-regel-chip[aria-pressed="true"]').count()) === 2, "Vorlage wählt zwei Merkmale vor");
  pruefe((await f.getByLabel("Gegenstand 2", { exact: true }).inputValue()) === "Kleiderschrank", "Vorlage füllt das Inventar vor");
  await f.locator("#zf-standort").selectOption({ label: "Haus am Park" }).catch(() => {});
  await f.locator("#zf-nummer").fill("110");
  await page.waitForTimeout(500);
  await bild(page, "umgesetzt-12-dialog-mit-vorlage-classic-hell");
  await f.locator('button[type="submit"]').click();
  await page.waitForSelector("[data-testid=zimmer-steckbrief] .zv-zimmer-fakten", { timeout: 10000 });
  const z = (await api(page, "/zimmer")).find((x) => x.nummer === "110");
  const s = z && (await api(page, `/zimmer/${z.id}/steckbrief`));
  pruefe(
    s && s.flaecheQm === 16.5 && s.schluesselAnzahl === 2 && s.merkmale.length === 2 && s.inventar.map((i) => i.bezeichnung).sort().join() === "Bett,Kleiderschrank",
    "Server: Zimmer 110 hat Fläche, Schlüssel, Merkmale und Inventar der Vorlage",
  );

  await zuVorlagen(page);
  await page.locator("[data-testid=zimmer-vorlage]").getByRole("button", { name: "Löschen" }).click();
  await page.waitForSelector("[data-testid=zimmer-vorlagen-leer]");
  const s2 = await api(page, `/zimmer/${z.id}/steckbrief`);
  pruefe(s2.flaecheQm === 16.5 && s2.inventar.length === 2, "Vorlage gelöscht, Zimmer 110 unverändert");
  await page.context().close();
}

// --- Vorlagen-Dialog Modern dunkel und Handy ------------------------------
for (const [design, colorScheme, breite] of [
  ["modern", "dark", 1440],
  ["modern", "dark", 390],
  ["classic", "light", 390],
]) {
  const page = await anmelden(colorScheme, design);
  await zuVorlagen(page);
  await page.setViewportSize({ width: breite, height: breite === 390 ? 844 : 1000 });
  await page.getByRole("button", { name: "Neue Vorlage" }).click();
  const d = page.locator(".zv-modal");
  await d.getByRole("button", { name: "Gegenstand hinzufügen" }).click();
  await d.getByLabel("Gegenstand 1", { exact: true }).fill("Bett");
  const u = await ueberlauf(page, ".zv-modal");
  pruefe(u === null, `Vorlagen-Dialog ${breite} ${design} ${colorScheme}: kein Überlauf (${u})`);
  if (breite === 390) await bild(page, `umgesetzt-13-vorlage-dialog-${design}-${colorScheme === "dark" ? "dunkel" : "hell"}-390`);
  await page.context().close();
}

await browser.close();
console.log(`\n${messungen} Messungen, ${fehler.length} Fehler`);
if (messungen < ERWARTETE_MESSUNGEN) {
  console.error(`Zu wenige Messungen (${messungen} < ${ERWARTETE_MESSUNGEN}) -- das Skript ist irgendwo stehen geblieben.`);
  process.exit(1);
}
if (fehler.length) process.exit(1);
