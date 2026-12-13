/**
 * Freie Zimmer-Beschriftung im echten Browser (Wunsch 13.12.2026: "0.001"
 * = Zimmer 1 im Erdgeschoss, ohne "Zimmer" davor).
 *
 * Misst: Einzelanlage "0.001" erscheint als Karte, Panel-Titel und
 * Bearbeiten-Titel genau so; Serie "0.002" bis "0.005" zaehlt die Endziffern
 * mit fuehrenden Nullen hoch; ungleicher Anfang zeigt einen Hinweis statt
 * einer Zahl. Voraussetzung: frischer Seed (seed-zimmer.ts, Standort
 * "Haus am Park"), API + Dev-Server.
 *
 * Nutzung: node scripts/zimmer-beschriftung-pruefung.mjs <slug> <leitungEmail> <passwort> [bildordner]
 */
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, leitungEmail, passwort, bildordner] = process.argv;
if (!slug || !leitungEmail || !passwort) {
  console.error("Nutzung: node scripts/zimmer-beschriftung-pruefung.mjs <slug> <leitungEmail> <passwort> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
const ERWARTETE_MESSUNGEN = 9;
const browser = await chromium.launch(process.env.CHROMIUM_PFAD ? { executablePath: process.env.CHROMIUM_PFAD } : {});
const fehler = [];
let messungen = 0;
function pruefe(bedingung, beschreibung) {
  messungen++;
  if (!bedingung) fehler.push(beschreibung);
  console.log(`${bedingung ? "OK  " : "FAIL"} ${beschreibung}`);
}
// Kurz warten: der Dialog faehrt von rechts herein, sonst ist er im Bild halb draussen.
const bild = async (page, name) => {
  if (!bildordner) return;
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${bildordner}/${name}.png` });
};
const text = async (loc) => ((await loc.textContent()) ?? "").trim();

const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, colorScheme: "dark", deviceScaleFactor: bildordner ? 2 : 1 });
await page.goto(BASIS, { waitUntil: "networkidle" });
await page.evaluate(() => localStorage.setItem("zimmerakte_design", "modern"));
await page.fill("#mandantSlug", slug);
await page.fill("#email", leitungEmail);
await page.fill("#passwort", passwort);
await page.click('button[type="submit"]');
await page.waitForSelector(".zv-content", { timeout: 10000 });
await page.getByRole("button", { name: /^Standorte/ }).first().click();
await page.locator('button:has-text("Verwalten")').first().click();
await page.waitForSelector(".zv-room-card-knopf");

const karte = (nummer) =>
  page.locator(".zv-room-card-knopf").filter({ has: page.locator(".zv-room-nummer", { hasText: new RegExp(`^${nummer.replace(/\./g, "\\.")}$`) }) });
async function dialogOeffnen() {
  await page.locator(".zv-seiten-kopf").getByRole("button", { name: "Neues Zimmer" }).first().click();
  await page.waitForSelector(".zv-zimmer-formular");
  const dialog = page.locator(".zv-modal");
  const auswahl = dialog.locator("#zf-standort");
  if (await auswahl.count()) await auswahl.selectOption({ label: "Haus am Park" });
  return dialog;
}

// Einzeln: 0.001
let dialog = await dialogOeffnen();
await dialog.locator("#zf-nummer").fill("0.001");
await dialog.locator("#zf-etage").fill("EG");
const klartext = await text(dialog.locator("[data-testid=zimmer-neu-klartext]"));
pruefe(klartext.startsWith("0.001 (Zimmer)"), `Klartext beginnt mit der Beschriftung („${klartext}“)`);
await bild(page, "beschriftung-1-dialog");
await dialog.locator('button[type="submit"]').click();
await page.waitForSelector(".zv-zimmer-panel h2");
const panelTitel = await text(page.locator(".zv-zimmer-panel h2").first());
pruefe(panelTitel.startsWith("0.001") && !panelTitel.includes("Zimmer 0.001"), `Panel-Titel ohne „Zimmer“ davor („${panelTitel}“)`);
pruefe((await karte("0.001").count()) === 1, "Karte zeigt „0.001“");
await bild(page, "beschriftung-2-panel");

// Bearbeiten: Titel wie im Screenshot von Dennis
await page.locator(".zv-zimmer-panel").getByRole("button", { name: /Weitere Aktionen zu 0\.001/ }).click();
await page.getByRole("menuitem", { name: "Zimmer bearbeiten" }).click();
await page.waitForSelector(".zv-zimmer-formular");
const bearbeitenTitel = await text(page.locator("#zv-modal-titel"));
pruefe(bearbeitenTitel === "0.001 bearbeiten", `Bearbeiten-Titel „${bearbeitenTitel}“`);
await bild(page, "beschriftung-3-bearbeiten");
await page.keyboard.press("Escape");
await page.keyboard.press("Escape");

// Serie 0.002 bis 0.005
dialog = await dialogOeffnen();
await dialog.getByRole("button", { name: "Mehrere (Serie)" }).click();
await dialog.locator("#zf-von").fill("0.002");
await dialog.locator("#zf-bis").fill("1.005");
const falsch = await text(dialog.locator("[data-testid=zimmer-neu-klartext]"));
pruefe(falsch.includes("denselben Anfang"), `Ungleicher Anfang: Hinweis statt Anzahl („${falsch}“)`);
await dialog.locator("#zf-bis").fill("0.005");
const serieText = await text(dialog.locator("[data-testid=zimmer-neu-klartext]"));
pruefe(serieText.includes("4 Zimmer") && serieText.includes("0.002 bis 0.005"), `Serie-Klartext („${serieText}“)`);
await bild(page, "beschriftung-4-serie");
await dialog.locator('button[type="submit"]').click();
await page.waitForSelector("[data-testid=zimmer-serie-ergebnis]");
const ergebnis = await text(page.locator("[data-testid=zimmer-serie-ergebnis]"));
pruefe(ergebnis.includes("0.002, 0.003, 0.004, 0.005"), `Serie angelegt („${ergebnis}“)`);
await page.getByRole("button", { name: "Fertig" }).click();
await page.waitForTimeout(500);
const karten = await Promise.all(["0.002", "0.003", "0.004", "0.005"].map((n) => karte(n).count()));
pruefe(karten.every((n) => n === 1), `Karten 0.002–0.005 sichtbar (${karten.join(",")})`);
const ueberlauf = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
pruefe(ueberlauf <= 0, `Seite ohne Überlauf (${ueberlauf})`);

await browser.close();
console.log(`\n${messungen} Messungen, ${fehler.length} Fehler`);
if (messungen < ERWARTETE_MESSUNGEN) {
  console.error(`Zu wenige Messungen (${messungen} < ${ERWARTETE_MESSUNGEN}).`);
  process.exit(1);
}
process.exit(fehler.length ? 1 : 0);
