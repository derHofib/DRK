/**
 * Browserpruefung Stufe 2 „Formular-Editor einfacher“ (Konzept
 * formular-editor-neu 3.1-3.7 und 5, 06.12.2026). Misst statt anzusehen:
 *
 *   1 Aus dem Baukasten ziehen: Schild nennt den Baustein, er landet genau
 *     hinter der Zeile, auf die er fiel (Reihenfolge im DOM).
 *   2 An den rechten Rand ziehen („daneben“): beide halb, gleiche Hoehe im
 *     Editor und beim Ausprobieren nebeneinander.
 *   3 „+“ unter einer Zeile: Liste mit allen Bausteintypen, neuer Baustein
 *     direkt dahinter.
 *   4 Doppelklick auf die Beschriftung: umbenennen an Ort und Stelle.
 *   5 Breite ueber das Menue (Untermenue), Rueckgaengig nimmt den Zug zurueck.
 *   6 Eigenschaften: „Wann sichtbar“ zugeklappt mit Kurzfassung, „Nur zeigen,
 *     wenn …“ im Menue klappt es auf.
 *   7 Handy (390 px): Baukasten weg, „+ Baustein“ da, Menue als Bogen unten
 *     ueber die volle Breite, halbe Felder untereinander, kein Ueberlauf.
 *
 * Voraussetzung wie formular-kontextmenue-pruefung.mjs (Formular „Hausbesuch“
 * im Entwurf, Muster-Aufbau). Veraendert den Entwurf; vor einem zweiten Lauf
 * den Entwurf zuruecksetzen.
 *
 *   node scripts/formular-editor-ziehen-pruefung.mjs <slug> <email> <passwort> <formularname> [bilderOrdner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, email, passwort, formularName, bilder] = process.argv;
if (!slug || !email || !passwort || !formularName) {
  console.error("Nutzung: node formular-editor-ziehen-pruefung.mjs <slug> <email> <passwort> <formularname> [bilderOrdner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
const MINDEST_MESSUNGEN = 24;
const browser = await chromium.launch(process.env.CHROMIUM_PFAD ? { executablePath: process.env.CHROMIUM_PFAD } : {});
const fehler = [];
let messungen = 0;
function pruefe(bedingung, beschreibung) {
  messungen++;
  if (!bedingung) fehler.push(beschreibung);
  console.log(`${bedingung ? "OK  " : "FAIL"} ${beschreibung}`);
}
const bild = async (page, name) => bilder && (await page.screenshot({ path: `${bilder}/${name}.png` }));

async function anmelden(ctx) {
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
  return page;
}
async function formularOeffnen(page) {
  await page.getByRole("button", { name: /^Klienten$/ }).first().waitFor({ timeout: 15000 });
  const lasche = page.locator(".zv-aktenlippe-lasche");
  if ((await lasche.getAttribute("aria-expanded")) === "false") await lasche.click();
  await page.locator("#zv-organisatorisch").getByRole("button", { name: "Formulare" }).click();
  await page.getByText(formularName, { exact: true }).first().click();
  await page.getByRole("tab", { name: "Aufbau" }).first().click().catch(() => {});
  await page.getByRole("tab", { name: "Ausprobieren" }).waitFor();
}

const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: bilder ? 2 : 1 });
const page = await anmelden(ctx);
await formularOeffnen(page);

const zeile = (name) => page.locator(".zv-fe-zeilen-rahmen", { has: page.locator(".zv-fe-beschriftung", { hasText: new RegExp(`^${name}$`) }) }).first();
const reihenfolge = () => page.locator("[data-fe-knoten]").evaluateAll((l) => l.map((x) => x.getAttribute("data-fe-knoten")));
const box = async (loc) => (await loc.boundingBox());
const warten = () => page.waitForTimeout(200);

/** Zieht einen Knopf aus dem Baukasten an einen Punkt, liest unterwegs das Schild. */
async function ausKastenZiehen(typLabel, ziel) {
  const knopf = page.locator(".zv-fe-kasten-knopf", { hasText: new RegExp(`^${typLabel}$`) });
  await knopf.scrollIntoViewIfNeeded();
  const k = await box(knopf);
  await page.mouse.move(k.x + 20, k.y + k.height / 2);
  await page.mouse.down();
  await page.mouse.move(k.x + 60, k.y + k.height / 2 + 10, { steps: 4 });
  await page.mouse.move(ziel.x, ziel.y, { steps: 12 });
  await warten();
  const schild = await page.locator("[data-fe-schild]").first().getAttribute("data-fe-schild").catch(() => null);
  const geist = await page.locator(".zv-fe-geist").count();
  await page.mouse.up();
  await warten();
  return { schild, geist };
}

// 1 Aus dem Baukasten zwischen zwei Zeilen ziehen
const vorher = await reihenfolge();
const datum = await box(zeile("Datum des Besuchs"));
const z1 = await ausKastenZiehen("Skala", { x: datum.x + datum.width * 0.4, y: datum.y + datum.height * 0.8 });
pruefe(z1.geist === 1, "beim Ziehen folgt ein Geist dem Zeiger");
pruefe(z1.schild === "Skala hier einfügen", `Schild sagt „Skala hier einfügen“ (war: ${z1.schild})`);
const nach1 = await reihenfolge();
const neu1 = nach1.find((s) => !vorher.includes(s));
pruefe(nach1.length === vorher.length + 1 && nach1.indexOf(neu1) === nach1.indexOf("datum_des_besuchs") + 1, "Skala landet direkt hinter „Datum des Besuchs“");
pruefe((await page.locator(".zv-fe-eig .zv-fe-typ").textContent())?.trim() === "Skala", "der neue Baustein ist gewählt");
await bild(page, "stufe2-1-gezogen");

// Rueckgaengig nimmt das Einfuegen zurueck
await page.locator(".zv-fe-mitte-kopf").click();
await page.keyboard.press("ControlOrMeta+z");
await warten();
pruefe((await reihenfolge()).length === vorher.length, "⌘Z nimmt den gezogenen Baustein zurück");

// 2 Daneben ablegen
const post = await box(zeile("Post geöffnet und sortiert"));
const z2 = await ausKastenZiehen("Kurztext", { x: post.x + post.width - 12, y: post.y + post.height / 2 });
pruefe(z2.schild === "Kurztext daneben einfügen", `Schild sagt „Kurztext daneben einfügen“ (war: ${z2.schild})`);
const neu2 = (await reihenfolge()).find((s) => !vorher.includes(s));
const lPost = await box(page.locator('[data-fe-knoten="post"]'));
const lNeu = await box(page.locator(`[data-fe-knoten="${neu2}"]`));
pruefe(Math.abs(lPost.y - lNeu.y) < 2 && lNeu.x > lPost.x + lPost.width - 1, "im Editor stehen beide nebeneinander");
pruefe(Math.abs(lPost.width - lNeu.width) < 2, "beide gleich breit (halb)");
pruefe((await zeile("Post geöffnet und sortiert").locator(".zv-fe-merkmal", { hasText: "halbe Breite" }).count()) === 1, "„Post“ trägt das Merkmal „halbe Breite“");
await bild(page, "stufe2-2-daneben");

await page.getByRole("tab", { name: "Ausprobieren" }).click();
const zellen = page.locator(".zv-protokoll-reihe-zelle");
pruefe((await zellen.count()) === 2, "beim Ausprobieren eine Reihe mit zwei Zellen");
const c0 = await box(zellen.nth(0));
const c1 = await box(zellen.nth(1));
pruefe(Math.abs(c0.y - c1.y) < 2 && c1.x > c0.x + c0.width, "beim Ausprobieren nebeneinander");
await bild(page, "stufe2-3-ausprobieren-halb");
await page.getByRole("tab", { name: "Aufbau" }).last().click();

// 3 Plus unter einer Zeile
await zeile("Dauer in Minuten").hover();
await page.waitForTimeout(400); // Einblenden dauert --zv-transition-fast
const plus = zeile("Dauer in Minuten").locator(".zv-fe-plus");
pruefe(Number(await plus.evaluate((e) => getComputedStyle(e).opacity)) > 0.9, "„+“ erscheint beim Darüberfahren");
await plus.click();
const typen = await page.locator(".zv-kontextmenue .zv-kontextmenue-text").allTextContents();
pruefe(typen.length === 15, `„+“ zeigt alle 15 Bausteintypen (waren ${typen.length})`);
pruefe((await page.locator(".zv-kontextmenue").getByRole("menuitem", { name: "Abschnitt" }).getAttribute("aria-disabled")) === "true", "„Abschnitt“ ist im Abschnitt gesperrt, mit Grund");
await bild(page, "stufe2-4-plus");
await page.locator(".zv-kontextmenue").getByRole("menuitem", { name: "Uhrzeit" }).click();
await warten();
const r3 = await reihenfolge();
pruefe(r3[r3.indexOf("dauer") + 1] && !vorher.includes(r3[r3.indexOf("dauer") + 1]), "Uhrzeit steht direkt hinter „Dauer in Minuten“");

// 4 Doppelklick umbenennen
await zeile("Dauer in Minuten").locator(".zv-fe-beschriftung").dblclick();
const direkt = page.locator(".zv-fe-direkt");
pruefe((await direkt.count()) === 1, "Doppelklick öffnet ein Eingabefeld in der Zeile");
await direkt.fill("Dauer des Besuchs");
await page.keyboard.press("Enter");
await warten();
pruefe((await zeile("Dauer des Besuchs").count()) === 1, "Enter übernimmt den neuen Namen");
await zeile("Dauer des Besuchs").locator(".zv-fe-zeile").click();
pruefe((await page.locator(".zv-fe-eig input").first().inputValue()) === "Dauer des Besuchs", "Eigenschaften zeigen den neuen Namen");

// 5 Breite ueber das Menue
await zeile("Dauer des Besuchs").click({ button: "right" });
await page.locator(".zv-kontextmenue").getByRole("menuitem", { name: /^Breite/ }).hover();
await page.locator(".zv-kontextmenue-unter").getByRole("menuitemcheckbox", { name: "Drittel" }).click();
await warten();
pruefe((await zeile("Dauer des Besuchs").locator(".zv-fe-merkmal", { hasText: "Drittel" }).count()) === 1, "Breite „Drittel“ über das Untermenü gesetzt");
pruefe((await page.locator(".zv-fe-eig [role=radio][aria-checked=true]", { hasText: "Drittel" }).count()) === 1, "Eigenschaften zeigen „Drittel“ gewählt");

// 6 Aufklappzeilen
const sichtbarKopf = page.locator(".zv-fe-aufklapper-kopf", { hasText: "Wann sichtbar" });
pruefe((await sichtbarKopf.getAttribute("aria-expanded")) === "false" && (await sichtbarKopf.locator(".zv-fe-aufklapper-kurz").textContent()) === "immer", "„Wann sichtbar: immer“ ist zugeklappt");
await zeile("Dauer des Besuchs").click({ button: "right" });
await page.locator(".zv-kontextmenue").getByRole("menuitem", { name: /Nur zeigen, wenn/ }).click();
await warten();
pruefe((await page.locator(".zv-fe-aufklapper-kopf", { hasText: "Wann sichtbar" }).getAttribute("aria-expanded")) === "true", "„Nur zeigen, wenn …“ klappt „Wann sichtbar“ auf");
await bild(page, "stufe2-5-eigenschaften");
pruefe((await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 0, "kein waagrechter Überlauf (1440 px)");

// 7 Handy: dasselbe Fenster schmal gestellt (die Navigation dorthin ist am Handy eine andere,
// gemessen wird hier nur der Editor). Das Menue entscheidet beim Oeffnen, ob es ein Bogen ist.
const hp = page;
await hp.setViewportSize({ width: 390, height: 844 });
await warten();
pruefe(!(await hp.locator(".zv-fe-kasten").isVisible()), "Handy: Baukasten ist ausgeblendet");
pruefe(await hp.locator(".zv-fe-handy-neu").isVisible(), "Handy: „+ Baustein“ ist da");
await hp.locator('[data-fe-zeile="post"] .zv-fe-mehr').click();
const bogen = await hp.locator(".zv-kontextmenue-bogen").boundingBox();
pruefe(!!bogen && Math.abs(bogen.y + bogen.height - 844) < 2 && Math.abs(bogen.width - 390) < 2, "Handy: Menü kommt als Bogen unten über die volle Breite");
pruefe((await hp.locator(".zv-kontextmenue-schleier").count()) === 1, "Handy: Schleier hinter dem Bogen");
await bild(hp, "stufe2-6-handy-bogen");
await hp.locator(".zv-kontextmenue-schleier").click({ position: { x: 10, y: 10 } });
await hp.locator(".zv-kontextmenue").waitFor({ state: "detached" });
await hp.getByRole("tab", { name: "Ausprobieren" }).click();
const hz = hp.locator(".zv-protokoll-reihe-zelle");
const h0 = await box(hz.nth(0));
const h1 = await box(hz.nth(1));
pruefe(Math.abs(h0.x - h1.x) < 2 && h1.y > h0.y, "Handy: halbe Felder stehen untereinander");
pruefe((await hp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 0, "Handy: kein waagrechter Überlauf (390 px)");
await bild(hp, "stufe2-7-handy-ausprobieren");

await browser.close();
console.log(`\n${messungen} Messungen, ${fehler.length} Fehler`);
if (messungen < MINDEST_MESSUNGEN) {
  console.error(`Zu wenig gemessen (${messungen} < ${MINDEST_MESSUNGEN}) -- Prüfung ungültig.`);
  process.exit(1);
}
process.exit(fehler.length ? 1 : 0);
