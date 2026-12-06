/**
 * Browserpruefung Stufe 1 „Formular-Editor einfacher“ (Konzept
 * formular-editor-neu, 06.12.2026). Misst statt anzusehen:
 *
 *   1 Rechtsklick, „⋯“ und Tastatur (⇧F10) oeffnen DASSELBE Menue (gleiche
 *     Eintraege in gleicher Reihenfolge) -- keine Funktion nur per Rechtsklick.
 *   2 „Beschriftung anzeigen“ aus dem Menue: Zeile im Baum bekommt das
 *     Auge-Zeichen, beim Ausprobieren ist die Beschriftung nur noch fuer
 *     Bildschirmleser da (Breite 1 px), das Feld hat weiter einen Namen.
 *   3 Abschnitt „Überschrift anzeigen“ aus: Legende beim Ausprobieren unsichtbar.
 *   4 Rueckgaengig (Knopf und ⌘Z) stellt den Stand wieder her, Wiederholen auch.
 *   5 ⌘D dupliziert (neuer Baustein „… (Kopie)“), Entf loescht ihn wieder.
 *   6 Ausschneiden + Einfuegen verschiebt (gleiche Anzahl Bausteine).
 *   7 Untermenue Ausrichtung per Tastatur (→, Enter) setzt die Ausrichtung.
 *   8 Kein waagrechter Ueberlauf, Menue liegt ganz im Fenster.
 *
 * Voraussetzung: API (:3000), Dev-Server (:5173), ein Formular im Entwurf
 * mit dem Abschnitt „Wohnsituation“ und darin dem Feld „Mietzahlung aktuell“.
 *
 *   node scripts/formular-kontextmenue-pruefung.mjs <slug> <email> <passwort> <formularname> [bilderOrdner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, email, passwort, formularName, bilder] = process.argv;
if (!slug || !email || !passwort || !formularName) {
  console.error("Nutzung: node formular-kontextmenue-pruefung.mjs <slug> <email> <passwort> <formularname> [bilderOrdner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
const MINDEST_MESSUNGEN = 22;
const browser = await chromium.launch(process.env.CHROMIUM_PFAD ? { executablePath: process.env.CHROMIUM_PFAD } : {});
const fehler = [];
let messungen = 0;
function pruefe(bedingung, beschreibung) {
  messungen++;
  if (!bedingung) fehler.push(beschreibung);
  console.log(`${bedingung ? "OK  " : "FAIL"} ${beschreibung}`);
}
const bild = async (page, name) => bilder && (await page.screenshot({ path: `${bilder}/${name}.png` }));

const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: bilder ? 2 : 1 });
const page = await ctx.newPage();
await page.goto(BASIS + "/");
await page.evaluate(() => localStorage.clear());
if (process.env.STIL === "modern") await page.evaluate(() => localStorage.setItem("zv-design", "modern"));
if (process.env.THEMA) await page.evaluate((t) => localStorage.setItem("zv-theme", t), process.env.THEMA);
await page.goto(BASIS + "/");
await page.locator("#mandantSlug").fill(slug);
await page.locator("#email").fill(email);
await page.locator("#passwort").fill(passwort);
await page.getByRole("button", { name: /Anmelden/i }).click();
await page.getByRole("button", { name: /^Klienten$/ }).first().waitFor({ timeout: 15000 });
const lasche = page.locator(".zv-aktenlippe-lasche");
if ((await lasche.getAttribute("aria-expanded")) === "false") await lasche.click();
await page.locator("#zv-organisatorisch").getByRole("button", { name: "Formulare" }).click();
await page.getByText(formularName, { exact: true }).first().click();
await page.getByRole("tab", { name: "Aufbau" }).first().click().catch(() => {});
await page.getByRole("tab", { name: "Ausprobieren" }).waitFor();

const zeile = (name) => page.locator(".zv-fe-zeilen-rahmen", { has: page.locator(".zv-fe-beschriftung", { hasText: new RegExp(`^${name}$`) }) }).first();
const menueTexte = () => page.locator(".zv-kontextmenue:not(.zv-kontextmenue-unter) .zv-kontextmenue-text").allTextContents();
const zu = async () => {
  await page.keyboard.press("Escape");
  await page.locator(".zv-kontextmenue").waitFor({ state: "detached" });
};
const anzahlBausteine = () => page.locator("[data-fe-knoten]").count();

// 1 Drei Wege, ein Menue
await zeile("Mietzahlung aktuell").click({ button: "right" });
await page.locator(".zv-kontextmenue").waitFor();
const perRechtsklick = await menueTexte();
await bild(page, "stufe1-1-rechtsklick");
const lage = await page.locator(".zv-kontextmenue").boundingBox();
pruefe(lage && lage.x >= 0 && lage.y >= 0 && lage.x + lage.width <= 1440 && lage.y + lage.height <= 900, "Menü liegt ganz im Fenster");
pruefe(perRechtsklick.length >= 12, `Rechtsklick zeigt ${perRechtsklick.length} Einträge (>= 12)`);
pruefe(
  ["Umbenennen", "Duplizieren", "Ausschneiden", "Beschriftung anzeigen", "Pflichtfeld", "Nur intern", "Ausrichtung", "Verschieben in", "Löschen"].every((t) => perRechtsklick.includes(t)),
  "Menü enthält die Einträge aus dem Konzept"
);
await zu();
await zeile("Mietzahlung aktuell").locator(".zv-fe-mehr").click();
await page.locator(".zv-kontextmenue").waitFor();
pruefe(JSON.stringify(await menueTexte()) === JSON.stringify(perRechtsklick), "„⋯“ zeigt dieselben Einträge wie der Rechtsklick");
await zu();
await zeile("Mietzahlung aktuell").locator(".zv-fe-zeile").focus();
await page.keyboard.press("Shift+F10");
await page.locator(".zv-kontextmenue").waitFor();
pruefe(JSON.stringify(await menueTexte()) === JSON.stringify(perRechtsklick), "⇧F10 zeigt dieselben Einträge");
pruefe(await page.evaluate(() => document.activeElement?.closest(".zv-kontextmenue") !== null), "Fokus springt ins Menü");
await zu();

// 2 Beschriftung ausblenden
await zeile("Mietzahlung aktuell").click({ button: "right" });
await page.locator(".zv-kontextmenue").getByRole("menuitemcheckbox", { name: "Beschriftung anzeigen" }).click();
await page.waitForTimeout(150);
pruefe((await zeile("Mietzahlung aktuell").locator(".zv-fe-versteckt-zeichen").count()) === 1, "Baum zeigt das Auge-Zeichen an der Zeile");
pruefe(await page.locator("#zv-fe-miete-beschriftung").isVisible().then(async () => !(await page.getByLabel("Beschriftung anzeigen").isChecked())), "Schalter im Eigenschaften-Panel ist aus");
await bild(page, "stufe1-2-ausgeblendet-editor");

// 3 Abschnitt ohne Ueberschrift
await zeile("Besuch").click({ button: "right" });
await page.locator(".zv-kontextmenue").getByRole("menuitemcheckbox", { name: "Überschrift anzeigen" }).click();
await page.getByRole("tab", { name: "Ausprobieren" }).click();
await page.locator(".zv-protokoll").first().waitFor();
const label = await page.evaluate(() => {
  const l = [...document.querySelectorAll(".zv-protokoll label")].find((x) => x.textContent?.includes("Mietzahlung aktuell"));
  const s = l?.querySelector(".zv-sr-only");
  return s ? s.getBoundingClientRect().width : -1;
});
pruefe(label >= 0 && label <= 1, `Beschriftung „Mietzahlung aktuell“ nur für Bildschirmleser (Breite ${label} px)`);
const legende = await page.evaluate(() => {
  const l = [...document.querySelectorAll(".zv-protokoll legend")].find((x) => x.textContent === "Besuch");
  return l ? l.getBoundingClientRect().width : -1;
});
pruefe(legende >= 0 && legende <= 1, `Überschrift „Besuch“ beim Ausfüllen unsichtbar (Breite ${legende} px)`);
const andere = await page.evaluate(() => [...document.querySelectorAll(".zv-protokoll legend")].find((x) => x.textContent === "Wohnsituation")?.getBoundingClientRect().width ?? 0);
pruefe(andere > 40, "andere Überschriften bleiben sichtbar");
const namen = await page.evaluate(() => {
  const l = [...document.querySelectorAll(".zv-protokoll label")].find((x) => x.textContent?.includes("Mietzahlung aktuell"));
  return l?.textContent?.trim();
});
pruefe(namen?.startsWith("Mietzahlung aktuell"), "Feld behält seinen Namen für Bildschirmleser");
await bild(page, "stufe1-3-ausprobieren-ohne-beschriftung");
await page.getByRole("tab", { name: "Aufbau" }).last().click();

// 4 Rueckgaengig / Wiederholen
await page.getByRole("button", { name: "Rückgängig" }).click();
await page.waitForTimeout(150);
pruefe((await zeile("Besuch").locator(".zv-fe-versteckt-zeichen").count()) === 0, "Rückgängig-Knopf holt die Überschrift „Besuch“ zurück");
await page.locator(".zv-fe-mitte-kopf").click();
await page.keyboard.press("ControlOrMeta+Shift+z");
await page.waitForTimeout(150);
pruefe((await zeile("Besuch").locator(".zv-fe-versteckt-zeichen").count()) === 1, "⇧⌘Z wiederholt");
await page.keyboard.press("ControlOrMeta+z");
await page.keyboard.press("ControlOrMeta+z");
await page.waitForTimeout(150);
pruefe((await zeile("Mietzahlung aktuell").locator(".zv-fe-versteckt-zeichen").count()) === 0, "zweimal ⌘Z: auch die Beschriftung ist zurück");

// Tippen ergibt EINEN Rueckgaengig-Schritt
await zeile("Post geöffnet und sortiert").locator(".zv-fe-zeile").click();
await page.locator("#zv-fe-post-hilfe").fill("");
await page.locator("#zv-fe-post-hilfe").pressSequentially("Auch Behördenpost", { delay: 20 });
await page.locator(".zv-fe-mitte-kopf").click();
await page.keyboard.press("ControlOrMeta+z");
await page.waitForTimeout(150);
await zeile("Post geöffnet und sortiert").locator(".zv-fe-zeile").click();
pruefe((await page.locator("#zv-fe-post-hilfe").inputValue()) === "", "ein ⌘Z nimmt ein ganzes getipptes Wort zurück");

// 5 Duplizieren und Loeschen
const vorher = await anzahlBausteine();
await zeile("Mietzahlung aktuell").locator(".zv-fe-zeile").click();
await page.keyboard.press("ControlOrMeta+d");
await page.waitForTimeout(150);
pruefe((await anzahlBausteine()) === vorher + 1, "⌘D dupliziert");
pruefe((await zeile("Mietzahlung aktuell \\(Kopie\\)").count()) === 1, "Kopie heißt „Mietzahlung aktuell (Kopie)“ und ist gewählt");
await page.keyboard.press("Delete");
await page.waitForTimeout(150);
pruefe((await anzahlBausteine()) === vorher, "Entf löscht den gewählten Baustein");

// 6 Ausschneiden + Einfuegen = Verschieben
await zeile("Mietzahlung aktuell").click({ button: "right" });
await page.locator(".zv-kontextmenue").getByRole("menuitem", { name: "Ausschneiden" }).click();
pruefe((await anzahlBausteine()) === vorher - 1, "Ausschneiden nimmt den Baustein heraus");
await zeile("Tagesstruktur").click({ button: "right" });
await page.locator(".zv-kontextmenue").getByRole("menuitem", { name: "Einfügen" }).click();
await page.waitForTimeout(150);
const reihenfolge = await page.locator("[data-fe-knoten]").evaluateAll((l) => l.map((x) => x.getAttribute("data-fe-knoten")));
pruefe((await anzahlBausteine()) === vorher && reihenfolge.indexOf("miete") === reihenfolge.indexOf("tagesstruktur") + 1, "Einfügen setzt ihn hinter „Tagesstruktur“, Schlüssel bleibt „miete“");

// 7 Untermenue per Tastatur
await zeile("Dauer in Minuten").locator(".zv-fe-zeile").focus();
await page.keyboard.press("Shift+F10");
await page.locator(".zv-kontextmenue").waitFor();
const ausrichtung = page.locator(".zv-kontextmenue").getByRole("menuitem", { name: /Ausrichtung/ });
await ausrichtung.focus();
await page.keyboard.press("ArrowRight");
await page.locator(".zv-kontextmenue-unter").waitFor();
await page.waitForFunction(() => document.activeElement?.closest(".zv-kontextmenue-unter") !== null);
pruefe(true, "→ öffnet das Untermenü und setzt den Fokus hinein");
await page.keyboard.press("ArrowDown");
// Warten, bis der Fokus wirklich auf „Mitte“ steht: das Untermenue misst sich erst
// und setzt dann den Fokus; ein zu frueh gedruecktes Enter traefe „Links“.
await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Mitte", null, { timeout: 3000 }).catch(() => {});
await bild(page, "stufe1-4-untermenue");
await page.keyboard.press("Enter");
await page.waitForTimeout(150);
pruefe((await zeile("Dauer in Minuten").locator(".zv-fe-merkmal", { hasText: "mittig" }).count()) === 1, "Ausrichtung „Mitte“ per Tastatur gesetzt");

// 8 Ueberlauf
pruefe((await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 0, "kein waagrechter Überlauf (1440 px)");

// Aufraeumen: Ausrichtung zuruecknehmen, damit ein zweiter Lauf gleich startet.
await page.locator(".zv-fe-mitte-kopf").click();
for (let i = 0; i < 4; i++) await page.keyboard.press("ControlOrMeta+z");
await page.waitForTimeout(1500);

await browser.close();
console.log(`\n${messungen} Messungen, ${fehler.length} Fehler`);
if (messungen < MINDEST_MESSUNGEN) {
  console.error(`Zu wenig gemessen (${messungen} < ${MINDEST_MESSUNGEN}) -- Prüfung ungültig.`);
  process.exit(1);
}
process.exit(fehler.length ? 1 : 0);
