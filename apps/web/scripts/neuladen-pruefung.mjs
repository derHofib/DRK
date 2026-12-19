/**
 * Neuladen bleibt auf der Seite (seitenAdresse.ts) -- im echten Browser,
 * weil es genau um das Verhalten von location.hash, history.replaceState und
 * einem echten Seitenneuladen geht, das sich nicht sinnvoll nachbauen laesst.
 *
 * Misst: Hauptpunkt, Unterpunkt, Klienten-Ansicht Archiv und eine offene Akte
 * ueberstehen page.reload(); Schliessen der Akte nimmt sie aus der Adresse;
 * ein Menueklick nach dem Neuladen oeffnet die alte Akte nicht wieder;
 * unbekannter Hash faellt auf "Heute"; Abmelden leert die Adresse.
 *
 * Aufruf (aus apps/web): node scripts/neuladen-pruefung.mjs <slug> <email> <passwort> <klientId>
 * Voraussetzung: Konto mit Vollzugriff, aktive Klient:in "Anna Beispiel" mit dieser ID.
 */
import { chromium } from "playwright";

const [, , slug, email, passwort, klientId] = process.argv;
if (!slug || !email || !passwort || !klientId) {
  console.error("Nutzung: node neuladen-pruefung.mjs <slug> <email> <passwort> <klientId>");
  process.exit(1);
}

const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium" });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const fehler = [];
let messungen = 0;
function pruefe(bedingung, beschreibung) {
  messungen++;
  if (!bedingung) fehler.push(beschreibung);
  console.log(`${bedingung ? "OK  " : "FAIL"} ${beschreibung}`);
}

const BASIS = "http://localhost:5173/";
const sidebar = page.locator(".zv-sidebar");
const aktiv = () => sidebar.locator('[aria-current="page"]').first().innerText().then((t) => t.trim().split("\n")[0]);
const hash = () => page.evaluate(() => window.location.hash);
async function neuLaden() {
  await page.reload();
  await sidebar.locator('[aria-current="page"]').first().waitFor();
  await page.waitForTimeout(600);
}
const akteOffen = () => page.getByRole("heading", { name: /Anna Beispiel/ }).first().isVisible().catch(() => false);

await page.goto(BASIS);
await page.getByLabel(/Träger-Kennung/i).fill(slug);
await page.getByLabel(/E-Mail/i).fill(email);
await page.locator("#passwort").fill(passwort);
await page.getByRole("button", { name: /Anmelden/i }).click();
await sidebar.getByRole("button", { name: /^Heute$/ }).first().waitFor();
await page.waitForTimeout(600);
pruefe((await hash()) === "", "Startseite: Adresse ohne Hash");

// --- Hauptpunkt ---------------------------------------------------------------
await sidebar.getByRole("button", { name: /^Kassenbuch$/ }).first().click();
await page.waitForTimeout(300);
pruefe((await hash()) === "#kassenbuch", `Kassenbuch steht in der Adresse (${await hash()})`);
await neuLaden();
pruefe((await aktiv()) === "Kassenbuch", `nach Neuladen: Kassenbuch aktiv (${await aktiv()})`);

// --- Unterpunkt ---------------------------------------------------------------
await sidebar.getByRole("button", { name: /^Organigramm$/ }).first().click();
await page.waitForTimeout(300);
await neuLaden();
pruefe((await hash()) === "#organigramm" && (await aktiv()) === "Organigramm", `nach Neuladen: Organigramm aktiv (${await hash()}, ${await aktiv()})`);

// --- Klienten-Ansicht Archiv --------------------------------------------------
await sidebar.getByRole("button", { name: /^Archiv$/ }).first().click();
await page.waitForTimeout(300);
pruefe((await hash()) === "#klienten/archiv", `Archiv steht in der Adresse (${await hash()})`);
await neuLaden();
pruefe(
  (await sidebar.getByRole("button", { name: /^Archiv$/ }).first().getAttribute("aria-current")) === "page",
  "nach Neuladen: Unterpunkt Archiv aktiv"
);

// --- Offene Akte --------------------------------------------------------------
await sidebar.getByRole("button", { name: /^Klient:innen$|^Klienten$/ }).first().click();
await page.getByText("Anna Beispiel").first().click();
await page.waitForTimeout(800);
pruefe(await akteOffen(), "Akte geoeffnet");
pruefe((await hash()) === `#klienten/aktiv/${klientId}`, `Akte steht in der Adresse (${await hash()})`);
await neuLaden();
await page.waitForTimeout(600);
pruefe(await akteOffen(), "nach Neuladen: dieselbe Akte ist offen");
pruefe(!(await page.evaluate(() => window.location.href)).includes("Anna"), "kein Name in der Adresse, nur die ID");

// Menueklick nach dem Neuladen: alte Akte darf beim naechsten Besuch nicht wieder aufgehen.
await sidebar.getByRole("button", { name: /^Kassenbuch$/ }).first().click();
await page.waitForTimeout(300);
await sidebar.getByRole("button", { name: /^Klient:innen$|^Klienten$/ }).first().click();
await page.waitForTimeout(800);
pruefe(!(await akteOffen()) && (await hash()) === "#klienten", `Menueklick oeffnet die alte Akte nicht wieder (${await hash()})`);

// Schliessen nimmt die Akte aus der Adresse.
await page.getByText("Anna Beispiel").first().click();
await page.waitForTimeout(600);
await page.keyboard.press("Escape");
await page.waitForTimeout(600);
pruefe((await hash()) === "#klienten", `Schliessen der Akte: nur noch #klienten (${await hash()})`);

// --- Unbekannter Hash ---------------------------------------------------------
// Nur den Hash zu aendern laedt nicht neu; erst setzen, dann neu laden.
await page.evaluate(() => {
  window.location.hash = "#quatsch";
});
await neuLaden();
pruefe((await aktiv()) === "Heute" && (await hash()) === "", `unbekannter Hash: Heute (${await aktiv()}, "${await hash()}")`);

// --- Abmelden -----------------------------------------------------------------
await sidebar.getByRole("button", { name: /^Kalender$/ }).first().click();
await page.waitForTimeout(300);
pruefe((await hash()) === "#kalender", "vor dem Abmelden: #kalender");
await page.getByRole("button", { name: /Abmelden/ }).first().click();
await page.getByLabel(/Träger-Kennung/i).waitFor();
pruefe((await hash()) === "", `Abmelden leert die Adresse ("${await hash()}")`);

await browser.close();
const ERWARTET = 15;
if (messungen < ERWARTET) {
  console.error(`Nur ${messungen} von ${ERWARTET} Messungen -- Pruefung unvollstaendig.`);
  process.exit(1);
}
console.log(`\n${messungen} Messungen, ${fehler.length} Fehler`);
process.exit(fehler.length ? 1 : 0);
