/**
 * Browserpruefung Stufe 4 „Eigene Bausteine und Startvorlagen“ (Konzept
 * formular-editor-neu 3.6 und 4.6, 06.12.2026). Misst statt anzusehen:
 *
 *   1 Rechtsklick auf einen Abschnitt › „Als eigenen Baustein merken“: er
 *     steht danach im Baukasten, auch nach dem Neuladen.
 *   2 Klick fuegt eine KOPIE ein: gleiche Beschriftungen, neue Schluessel,
 *     das Original bleibt; ⌘Z nimmt es zurueck.
 *   3 Ziehen: Schild nennt den eigenen Baustein, ein Abschnitt landet nie in
 *     einem Abschnitt.
 *   4 „Aus dem Baukasten entfernen“ aendert das Formular nicht.
 *   5 Handy: der eigene Baustein steht im „+ Baustein“-Bogen.
 *   6 PDF: „Als Startvorlage merken“, danach Karte unter „Eigene
 *     Startvorlagen“; der neue Export vermerkt die Herkunft und hat alle
 *     Felder; Entfernen der Vorlage laesst ihn bestehen.
 *   7 Kein Ueberlauf (1440, 390 px), keine Fehler in der Seite.
 *
 * Voraussetzung wie formular-editor-ziehen-pruefung.mjs (Formular im
 * Entwurf, Muster-Aufbau mit Abschnitt „Besuch“). Raeumt auf: der gemerkte
 * Baustein und die Startvorlage werden wieder entfernt, der neue Export
 * stillgelegt, der Entwurf per ⌘Z zurueckgenommen.
 *
 *   node scripts/eigene-vorlagen-pruefung.mjs <slug> <email> <passwort> <formularname> [bilderOrdner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, email, passwort, formularName, bilder] = process.argv;
if (!slug || !email || !passwort || !formularName) {
  console.error("Nutzung: node eigene-vorlagen-pruefung.mjs <slug> <email> <passwort> <formularname> [bilderOrdner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
const MINDEST_MESSUNGEN = 26;
const NAME_BAUSTEIN = `Besuchskopf ${Date.now() % 100000}`;
const NAME_VORLAGE = `Kopf Muster ${Date.now() % 100000}`;
const browser = await chromium.launch(process.env.CHROMIUM_PFAD ? { executablePath: process.env.CHROMIUM_PFAD } : {});
const fehler = [];
let messungen = 0;
function pruefe(bedingung, beschreibung) {
  messungen++;
  if (!bedingung) fehler.push(beschreibung);
  console.log(`${bedingung ? "OK  " : "FAIL"} ${beschreibung}`);
}
const bild = async (page, name) => bilder && (await page.screenshot({ path: `${bilder}/${name}.png` }));
const ueberlauf = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: bilder ? 2 : 1 });
const page = await ctx.newPage();
const seitenfehler = [];
page.on("pageerror", (e) => seitenfehler.push(e.message));
await page.goto(BASIS + "/");
await page.evaluate(() => localStorage.clear());
if (process.env.STIL === "modern") await page.evaluate(() => localStorage.setItem("zv-design", "modern"));
if (process.env.THEMA) await page.evaluate((t) => localStorage.setItem("zv-theme", t), process.env.THEMA);
await page.goto(BASIS + "/");
await page.locator("#mandantSlug").fill(slug);
await page.locator("#email").fill(email);
await page.locator("#passwort").fill(passwort);
await page.getByRole("button", { name: /Anmelden/i }).click();

async function formularOeffnen() {
  await page.getByRole("button", { name: /^Klienten$/ }).first().waitFor({ timeout: 15000 });
  const lasche = page.locator(".zv-aktenlippe-lasche");
  if ((await lasche.getAttribute("aria-expanded")) === "false") await lasche.click();
  await page.locator("#zv-organisatorisch").getByRole("button", { name: "Formulare" }).click();
  await page.getByText(formularName, { exact: true }).first().click();
  await page.getByRole("tab", { name: "Aufbau" }).first().click().catch(() => {});
  await page.getByRole("tab", { name: "Ausprobieren" }).waitFor();
}
await formularOeffnen();

const warten = () => page.waitForTimeout(250);
const reihenfolge = () => page.locator("[data-fe-knoten]").evaluateAll((l) => l.map((x) => x.getAttribute("data-fe-knoten")));
// Nur oberste Ebene: Knoten, deren Liste in keinem anderen Knoten steckt.
const oben = () =>
  page.locator("[data-fe-knoten]").evaluateAll((l) => l.filter((x) => !x.parentElement.closest("[data-fe-knoten]")).map((x) => x.getAttribute("data-fe-knoten")));
const beschriftungen = () => page.locator(".zv-fe-beschriftung").allTextContents();
const zeile = (name) => page.locator(".zv-fe-zeilen-rahmen", { has: page.locator(".zv-fe-beschriftung", { hasText: new RegExp(`^${name}$`) }) }).first();
const eigenKnopf = () => page.locator(".zv-fe-eigen .zv-fe-kasten-knopf", { hasText: NAME_BAUSTEIN });
const menue = () => page.locator(".zv-kontextmenue").first();

// ===== 1 Merken =====
const start = await reihenfolge();
await zeile("Besuch").click({ button: "right" });
const eintrag = menue().getByRole("menuitem", { name: "Als eigenen Baustein merken" });
pruefe((await eintrag.count()) === 1, "Rechtsklick auf den Abschnitt bietet „Als eigenen Baustein merken“");
await eintrag.click();
const dialog = page.getByRole("dialog", { name: "Als eigenen Baustein merken" });
await dialog.waitFor();
pruefe((await page.locator("#zv-fe-merken-name").inputValue()) === "Besuch", "Name ist mit der Beschriftung vorbelegt");
pruefe(/mit 2 Feldern/.test(await dialog.textContent()), "Dialog nennt die Zahl der Felder und dass es eine Kopie wird");
await page.locator("#zv-fe-merken-name").fill(NAME_BAUSTEIN);
await bild(page, "stufe4-1-merken");
const gespeichert = page.waitForResponse((r) => r.url().endsWith("/formular-bausteine") && r.request().method() === "POST");
await dialog.getByRole("button", { name: "Merken" }).click();
pruefe((await gespeichert).status() === 201, "Server merkt den Baustein (201)");
await eigenKnopf().waitFor();
pruefe((await eigenKnopf().count()) === 1, "er steht im Baukasten unter „Eigene Bausteine“");
pruefe((await reihenfolge()).join() === start.join(), "Merken ändert das Formular nicht");

await page.reload();
await formularOeffnen();
pruefe((await eigenKnopf().count()) === 1, "nach dem Neuladen noch da (gespeichert beim Träger)");

// ===== 2 Klick fuegt eine Kopie ein =====
await page.locator(".zv-fe-mitte-kopf").click();
await zeile("Ziele aus dem Hilfeplan").click();
await eigenKnopf().click();
await warten();
const nachKlick = await reihenfolge();
const neu = nachKlick.filter((s) => !start.includes(s));
pruefe(neu.length === 3, `eine Kopie mit 3 neuen Schlüsseln (${neu.join(", ")})`);
pruefe(start.every((s) => nachKlick.includes(s)), "das Original bleibt mit seinen Schlüsseln");
const texte = await beschriftungen();
pruefe(texte.filter((t) => t === "Besuch").length === 2 && texte.filter((t) => t === "Datum des Besuchs").length === 2, "die Kopie hat dieselben Beschriftungen");
const obenNach = await oben();
pruefe(obenNach.indexOf(neu[0]) === obenNach.indexOf("ziele") + 1, "eingefügt hinter dem gewählten Abschnitt, nicht darin");
await bild(page, "stufe4-2-eingefuegt");
await page.locator(".zv-fe-mitte-kopf").click();
await page.keyboard.press("ControlOrMeta+z");
await warten();
pruefe((await reihenfolge()).join() === start.join(), "⌘Z nimmt die Kopie zurück");

// ===== 3 Ziehen =====
// Die eigenen Bausteine stehen unten im Baukasten: erst in Sicht holen.
await eigenKnopf().scrollIntoViewIfNeeded();
const k = await eigenKnopf().boundingBox();
const ziel = await zeile("Mietzahlung aktuell").boundingBox();
await page.mouse.move(k.x + 20, k.y + k.height / 2);
await page.mouse.down();
await page.mouse.move(k.x + 60, k.y + k.height / 2 + 10, { steps: 4 });
await page.mouse.move(ziel.x + ziel.width * 0.4, ziel.y + ziel.height * 0.8, { steps: 12 });
await warten();
const schild = await page.locator("[data-fe-schild]").first().getAttribute("data-fe-schild").catch(() => null);
const geist = await page.locator(".zv-fe-geist").textContent().catch(() => "");
await page.mouse.up();
await warten();
pruefe(schild === `${NAME_BAUSTEIN} hier einfügen`, `Schild nennt den eigenen Baustein (war: ${schild})`);
pruefe(geist?.includes(NAME_BAUSTEIN), "der Geist trägt seinen Namen");
const nachZug = await reihenfolge();
const neuZug = nachZug.filter((s) => !start.includes(s));
const obenZug = await oben();
pruefe(neuZug.length === 3 && obenZug.includes(neuZug[0]), "ein gezogener Abschnitt landet oben, nie in einem Abschnitt");
await page.locator(".zv-fe-mitte-kopf").click();
await page.keyboard.press("ControlOrMeta+z");
await warten();
pruefe((await reihenfolge()).join() === start.join(), "⌘Z nimmt den gezogenen Baustein zurück");

// ===== 5 Handy (vor dem Entfernen, damit er im Bogen steht) =====
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(400);
pruefe((await ueberlauf(page)) <= 0, "390 px: kein horizontaler Überlauf");
await page.getByRole("button", { name: "Baustein", exact: true }).click();
await warten();
const bogenEintrag = menue().getByRole("menuitem", { name: NAME_BAUSTEIN });
pruefe((await bogenEintrag.count()) === 1, "Handy: der eigene Baustein steht im „+ Baustein“-Bogen");
await bild(page, "stufe4-5-handy");
await page.keyboard.press("Escape");
await page.setViewportSize({ width: 1440, height: 900 });
await page.waitForTimeout(400);

// ===== 4 Entfernen =====
// Erst eine Kopie einsetzen: sie muss das Entfernen ueberleben.
await page.locator(".zv-fe-mitte-kopf").click();
await zeile("Ziele aus dem Hilfeplan").click();
await eigenKnopf().click();
await warten();
const mitKopie = await reihenfolge();
await page.getByRole("button", { name: `Aktionen für ${NAME_BAUSTEIN}` }).click();
const loeschen = page.waitForResponse((r) => r.url().includes("/formular-bausteine/") && r.request().method() === "DELETE");
await menue().getByRole("menuitem", { name: "Aus dem Baukasten entfernen" }).click();
pruefe((await loeschen).status() === 200, "Server entfernt den gemerkten Baustein");
await warten();
pruefe((await eigenKnopf().count()) === 0, "er ist aus dem Baukasten verschwunden");
pruefe((await reihenfolge()).join() === mitKopie.join(), "die eingefügte Kopie bleibt im Formular");
await page.locator(".zv-fe-mitte-kopf").click();
await page.keyboard.press("ControlOrMeta+z");
await warten();
pruefe((await reihenfolge()).join() === start.join(), "Entwurf wieder wie vorher");
pruefe((await ueberlauf(page)) <= 0, "1440 px: kein horizontaler Überlauf");

// ===== 6 PDF-Startvorlage =====
await page.getByRole("tablist", { name: "Bereiche des Formulars" }).getByRole("tab", { name: "PDF-Exporte" }).click();
await page.locator(".zv-pe-karte").first().waitFor();
const exporteVorher = await page.locator(".zv-pe-karte").count();
await page.getByRole("button", { name: "Gestalten" }).first().click();
const merkenKnopf = page.getByRole("button", { name: "Als Startvorlage merken" });
await merkenKnopf.waitFor();
pruefe(await merkenKnopf.isEnabled(), "„Als Startvorlage merken“ ist bei gespeichertem Stand bereit");
await merkenKnopf.click();
const svDialog = page.getByRole("dialog", { name: "Als Startvorlage merken" });
await svDialog.waitFor();
pruefe(/nicht die Felder/.test(await svDialog.textContent()), "Dialog sagt, dass die Felder nicht mitkommen");
await page.locator("#zv-pe-startvorlage-name").fill(NAME_VORLAGE);
const svAntwort = page.waitForResponse((r) => r.url().includes("/als-startvorlage"));
await svDialog.getByRole("button", { name: "Merken" }).click();
pruefe((await svAntwort).status() === 201, "Server merkt die Startvorlage (201)");
pruefe((await page.locator(".zv-hinweis-erfolg", { hasText: NAME_VORLAGE }).count()) === 1, "Erfolgsmeldung nennt die Startvorlage");
await page.getByRole("button", { name: /› PDF-Exporte/ }).click();
await page.locator(".zv-pe-karte").first().waitFor();

await page.getByRole("button", { name: "Neuer PDF-Export" }).click();
const eigeneGruppe = page.getByRole("radiogroup", { name: "Eigene Startvorlagen" });
await eigeneGruppe.waitFor();
const svKarte = eigeneGruppe.getByRole("radio", { name: new RegExp(NAME_VORLAGE) });
pruefe((await svKarte.count()) === 1, "Karte unter „Eigene Startvorlagen“");
await svKarte.click();
pruefe((await svKarte.getAttribute("aria-checked")) === "true", "Karte ist wählbar");
pruefe((await page.locator("#pe-name").getAttribute("placeholder")) === NAME_VORLAGE, "Name ist mit der Startvorlage vorbelegt");
await bild(page, "stufe4-6-startvorlage");
const anlegen = page.waitForResponse((r) => /\/formulare\/[^/]+\/pdf-exporte$/.test(r.url()) && r.request().method() === "POST");
await page.getByRole("button", { name: "Anlegen und gestalten" }).click();
const angelegt = await (await anlegen).json();
pruefe(angelegt.kopiertAus === `Startvorlage › ${NAME_VORLAGE}` && angelegt.gestaltung.felder === "alle", `neuer Export vermerkt die Herkunft und hat alle Felder (${angelegt.kopiertAus})`);
await page.getByRole("button", { name: /› PDF-Exporte/ }).waitFor();
await page.getByRole("button", { name: /› PDF-Exporte/ }).click();
await page.locator(".zv-pe-karte").first().waitFor();
pruefe((await page.locator(".zv-pe-karte").count()) === exporteVorher + 1, "der neue Export steht in der Liste");

// Startvorlage wieder entfernen: der Export bleibt.
await page.getByRole("button", { name: "Neuer PDF-Export" }).click();
await page.getByRole("radiogroup", { name: "Eigene Startvorlagen" }).getByRole("radio", { name: new RegExp(NAME_VORLAGE) }).click();
const svLoeschen = page.waitForResponse((r) => r.url().includes("/pdf-startvorlagen/") && r.request().method() === "DELETE");
await page.getByRole("button", { name: "Aus den Startvorlagen entfernen" }).click();
pruefe((await svLoeschen).status() === 200, "Startvorlage entfernt");
pruefe((await page.getByRole("radio", { name: new RegExp(NAME_VORLAGE) }).count()) === 0, "Karte ist weg");
await page.getByRole("button", { name: "Abbrechen" }).click();
pruefe((await page.locator(".zv-pe-karte").count()) === exporteVorher + 1, "der Export aus der Startvorlage bleibt bestehen");

// Aufraeumen: den neuen Export stilllegen, damit ein zweiter Lauf dieselben Zahlen sieht.
const karte = page.locator(".zv-pe-karte", { hasText: angelegt.name }).last();
await karte.getByRole("button", { name: "Stilllegen" }).click();
await warten();
pruefe(seitenfehler.length === 0, `keine Fehler in der Seite (${seitenfehler.join(" | ")})`);

await browser.close();
if (messungen < MINDEST_MESSUNGEN) {
  console.error(`Zu wenige Messungen (${messungen} < ${MINDEST_MESSUNGEN}) -- die Prüfung hat nichts Verlässliches gemessen.`);
  process.exit(1);
}
console.log(`\n${messungen - fehler.length}/${messungen} Messungen in Ordnung`);
process.exit(fehler.length ? 1 : 0);
