/**
 * Browserpruefung DATEV-Export (Migration 0088). Misst statt anzusehen:
 *
 *   1 Einstellungen → Buchhaltung (DATEV) zeigt die hinterlegten Nummern und
 *     je Standort/Typ ein Kontenfeld; die Kontenfelder sind in der Tabelle
 *     breit genug fuer acht Stellen (sonst schneidet das Feld Ziffern ab).
 *   2 Kassenbuch → DATEV-Export: Vorpruefung „bereit“, Vorschau ohne
 *     Klientennamen, Export erst nach der zweiten Bestaetigung.
 *   3 Der heruntergeladene ZIP beginnt mit „PK“ und erscheint im Verlauf.
 *   4 Kein waagerechter Ueberlauf (Seite) bei 390 und 1440 px, hell und
 *     dunkel, Classic und Modern, auf beiden Seiten.
 *
 * Bricht ab, wenn weniger Messungen als erwartet zustande kamen.
 *
 * Voraussetzung: laufende API und Dev-Server, ein Traeger mit Vollzugriff-
 * Konto, Buchungen im Monat und vollstaendigen DATEV-Einstellungen.
 * Kein Bestandteil der CI.
 *
 *   node scripts/datev-export-pruefung.mjs <slug> <email> <passwort> <monat JJJJ-MM> [bildordner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, email, passwort, monat, bildordner] = process.argv;
if (!slug || !email || !passwort || !/^\d{4}-\d{2}$/.test(monat ?? "")) {
  console.error("Nutzung: node datev-export-pruefung.mjs <slug> <email> <passwort> <JJJJ-MM> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
const ERWARTETE_MESSUNGEN = 29;
const browser = await chromium.launch(process.env.CHROMIUM_PFAD ? { executablePath: process.env.CHROMIUM_PFAD } : {});
const fehler = [];
let messungen = 0;
function pruefe(bedingung, beschreibung) {
  messungen++;
  if (!bedingung) fehler.push(beschreibung);
  console.log(`${bedingung ? "OK  " : "FAIL"} ${beschreibung}`);
}
const bild = async (page, name) => bildordner && page.screenshot({ path: `${bildordner}/${name}.png`, fullPage: true });
const ueberlauf = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: bildordner ? 2 : 1, acceptDownloads: true, locale: "de-DE", timezoneId: "Europe/Berlin" });
const page = await context.newPage();
await page.goto(BASIS, { waitUntil: "networkidle" });
await page.fill("#mandantSlug", slug);
await page.fill("#email", email);
await page.fill("#passwort", passwort);
await page.click('button[type="submit"]');
await page.waitForSelector(".zv-content", { timeout: 10000 });

async function stil(design, theme) {
  await page.evaluate(([d, t]) => {
    localStorage.setItem("zimmerakte_design", d);
    localStorage.setItem("zimmerakte_theme", t);
  }, [design, theme]);
}

// 1 Einstellungen
async function oeffneEinstellungen() {
  const rechte = page.waitForResponse((r) => r.url().includes("/mandant/me/einstellungen-rechte"));
  await page.click('.zv-sidebar-foot button[title="Einstellungen"]');
  await rechte;
  const geladen = page.waitForResponse((r) => r.url().includes("/buchhaltung/datev/einstellungen"));
  await page.click('.zv-einstellungen-menue button:has-text("Buchhaltung")');
  await geladen;
  await page.waitForTimeout(200);
}
await oeffneEinstellungen();
const nummern = await page.$$eval(".zv-einstellungen-inhalt input", (i) => i.map((x) => x.value));
pruefe(nummern.includes("1234567") && nummern.includes("10482"), "Berater- und Mandantennummer sind eingetragen");
const kontoFelder = await page.$$eval(".zv-datev-konto", (f) => f.map((x) => ({ breite: x.getBoundingClientRect().width, scroll: x.scrollWidth - x.clientWidth })));
pruefe(kontoFelder.length >= 5, `je Standort und Typ ein Kontenfeld (${kontoFelder.length})`);
// Acht Ziffern muessen ohne inneres Scrollen ins Feld passen.
const achtStellen = await page.$eval(".zv-datev-konto", (f) => {
  const alt = f.value;
  f.value = "88888888";
  const passt = f.scrollWidth <= f.clientWidth;
  f.value = alt;
  return passt;
});
pruefe(achtStellen, `ein Kontenfeld fasst acht Stellen (Breite ${Math.round(kontoFelder[0]?.breite ?? 0)} px)`);

// Navigiert wird immer breit (Seitenleiste sichtbar), dann auf die Zielbreite
// verkleinert -- so misst die Pruefung die Seite, nicht den Weg dorthin.
async function frisch(design, theme) {
  await stil(design, theme);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector(".zv-content");
}
async function schmal(breite) {
  await page.setViewportSize({ width: breite, height: breite < 500 ? 844 : 1000 });
  await page.waitForTimeout(300);
}
for (const [design, theme, breite] of [["classic", "light", 1440], ["modern", "dark", 1440], ["classic", "dark", 390], ["modern", "light", 390]]) {
  await frisch(design, theme);
  await oeffneEinstellungen();
  await schmal(breite);
  const menue = page.locator(".zv-einstellungen-menue");
  if (breite < 500 && (await menue.isVisible())) await menue.locator('button:has-text("Buchhaltung")').click();
  await page.waitForTimeout(200);
  const u = await ueberlauf(page);
  pruefe(u <= 0, `Einstellungen ${design}/${theme}/${breite}px: kein Überlauf (${u})`);
  if (breite < 500) {
    // iOS zoomt in Felder unter 16px; die Kontenfelder liegen ausserhalb von .zv-field.
    const groesse = await page.$eval(".zv-datev-konto", (f) => parseFloat(getComputedStyle(f).fontSize));
    pruefe(groesse >= 16, `Handy: Kontenfeld mit ${groesse}px Schrift (iOS zoomt unter 16px)`);
  }
  if (design === "classic" && theme === "light") await bild(page, "umgesetzt-1-einstellungen-hell");
  if (design === "classic" && theme === "dark" && breite === 390) await bild(page, "umgesetzt-5-einstellungen-handy-dunkel");
}

// 2 Export-Seite
await frisch("classic", "light");
async function oeffneExport() {
  // Der Unterpunkt erscheint erst, wenn die Traegerrechte geladen sind.
  const zu = page.locator('button[aria-label="Unterpunkte von Kassenbuch ausklappen"]');
  if (await zu.count()) await zu.click();
  await page.waitForSelector('.zv-sidebar-unterpunkte button[title="DATEV-Export"]');
  const pruefung = page.waitForResponse((r) => r.url().includes("/buchhaltung/datev/vorpruefung"));
  await page.click('.zv-sidebar-unterpunkte button[title="DATEV-Export"]');
  await pruefung;
  // Vorgewaehlt ist der Vormonat; nur wenn der abweicht, laedt das Wechseln neu.
  if ((await page.inputValue('input[type="month"]')) !== monat) {
    const neu = page.waitForResponse((r) => r.url().includes(`/buchhaltung/datev/vorpruefung?monat=${monat}`));
    await page.fill('input[type="month"]', monat);
    await neu;
  }
  await page.waitForTimeout(300);
}
await oeffneExport();
const titel = await page.locator(".zv-datev-titel").first().textContent();
pruefe(titel?.startsWith("Vorprüfung"), `Vorprüfung sichtbar („${titel}“)`);
const knopf = page.getByRole("button", { name: /Export erstellen|Nachtrag erstellen/ }).first();
pruefe(await knopf.isEnabled(), "Exportknopf ist frei (alles eingestellt)");
const vorschau = await page.locator('[aria-label="Vorschau des Buchungsstapels"]').innerText();
pruefe(/KB-\d{5}/.test(vorschau), "Vorschau zeigt Belegnummern");
pruefe(!/Keller|Brandt|Oswald|Aydin/.test(vorschau), "Vorschau enthält keine Klientennamen (Namensregel Aktenzeichen)");
pruefe((await ueberlauf(page)) <= 0, "Exportseite 1440 px hell: kein Überlauf");
// Die erste Fassung mass hier nur "Breite > 0" und meldete 312 px als OK --
// die Karten hingen an der 380px-Grenze von .zv-card. Jetzt mit Untergrenzen.
const tabelle = await page.$eval('[aria-label="Vorschau des Buchungsstapels"]', (t) => ({
  w: t.clientWidth,
  zeile: Math.round(t.querySelector("tbody tr").getBoundingClientRect().height),
}));
pruefe(tabelle.w >= 600, `Vorschau nutzt die rechte Spalte bei 1440 px (${tabelle.w} px, mind. 600)`);
pruefe(tabelle.zeile <= 56, `Vorschauzeilen einzeilig (${tabelle.zeile} px hoch, höchstens 56)`);
const verlaufBreite = await page.$eval(".zv-datev > section.zv-card", (c) => Math.round(c.getBoundingClientRect().width));
pruefe(verlaufBreite >= 1000, `Verlauf nutzt die volle Breite (${verlaufBreite} px)`);
await bild(page, "umgesetzt-2-export-vorpruefung-hell");

await knopf.click();
const bestaetigen = page.locator('[aria-label="Export bestätigen"]');
pruefe(await bestaetigen.isVisible(), "erst eine Rückfrage, noch kein Export");
const exporte = await page.evaluate(() => document.querySelectorAll('[aria-label="Bisherige Exporte"] tbody tr').length);
const antwort = page.waitForResponse((r) => r.url().endsWith("/buchhaltung/datev/exporte") && r.request().method() === "POST");
await bestaetigen.getByRole("button").first().click();
const a = await antwort;
pruefe(a.status() === 201 || a.status() === 200, `Export angelegt (HTTP ${a.status()})`);
await page.waitForTimeout(800);
const nachher = await page.evaluate(() => document.querySelectorAll('[aria-label="Bisherige Exporte"] tbody tr').length);
pruefe(nachher === exporte + 1, `Verlauf zeigt den neuen Export (${exporte} → ${nachher})`);

// 3 Download
const [download] = await Promise.all([page.waitForEvent("download"), page.locator('[aria-label="Bisherige Exporte"] tbody tr').first().getByRole("button").click()]);
const pfad = await download.path();
const { readFileSync } = await import("node:fs");
const zip = readFileSync(pfad);
pruefe(zip.subarray(0, 2).toString() === "PK", `ZIP heruntergeladen (${download.suggestedFilename()}, ${zip.length} Bytes)`);
pruefe(/_DX-\d{4}_\d{4}-\d{2}\.zip$/.test(download.suggestedFilename()), "Dateiname trägt Exportnummer und Monat");
const nichtsMehr = await page.locator(".zv-datev-titel").first().textContent();
pruefe(nichtsMehr?.startsWith("Vorprüfung"), "nach dem Export erneut geprüft");
await page.evaluate(() => window.scrollTo(0, 0));
await bild(page, "umgesetzt-3-export-verlauf-hell");

// 4 Ueberlauf der Exportseite in den uebrigen Stilen
for (const [design, theme, breite] of [["modern", "dark", 1440], ["classic", "dark", 390], ["modern", "light", 390]]) {
  await frisch(design, theme);
  await oeffneExport();
  await schmal(breite);
  const u = await ueberlauf(page);
  pruefe(u <= 0, `Exportseite ${design}/${theme}/${breite}px: kein Überlauf (${u})`);
  // Die Filterleiste scrollt in sich; der Hinweis daneben darf dort nicht verschwinden.
  const leiste = await page.$eval(".zv-datev .zv-filterleiste", (l) => l.scrollWidth - l.clientWidth);
  pruefe(leiste <= 0, `Exportseite ${design}/${theme}/${breite}px: Monatsleiste ohne verdeckten Text (${leiste})`);
  if (theme === "dark" && breite >= 500) await bild(page, "umgesetzt-4-export-modern-dunkel");
  if (theme === "dark" && breite < 500) await bild(page, "umgesetzt-6-export-handy-dunkel");
}

await browser.close();
if (messungen < ERWARTETE_MESSUNGEN) {
  console.error(`Nur ${messungen} von ${ERWARTETE_MESSUNGEN} Messungen -- das Skript misst nicht, was es soll.`);
  process.exit(1);
}
console.log("\n" + (fehler.length === 0 ? `ALLE ${messungen} PRUEFUNGEN OK` : `${fehler.length} PRUEFUNG(EN) FEHLGESCHLAGEN:`));
fehler.forEach((f) => console.log(" - " + f));
process.exit(fehler.length === 0 ? 0 : 1);
