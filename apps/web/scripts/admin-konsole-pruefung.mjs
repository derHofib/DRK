/**
 * Browserpruefung Admin-Konsole als eigene Seite (18.12.2026). Misst:
 *
 *   1 Leitung: Menuepunkt "Admin-Konsole" in der Seitenleiste; die
 *     Einstellungen zeigen nur noch "Mein Konto" plus Hinweis mit Sprung;
 *     unter "Organisatorisch" stehen nur Formulare und Aufgabenregeln
 *     (Einrichtungen, Typen & Listen und seit 19.12.2026 Rueckmeldungen
 *     sind umgezogen).
 *   2 Die Konsole ersetzt die Seitenleiste, hat alle 13 Bereiche (Leitung =
 *     Vollzugriff) und eine Kachel je Bereich; die Zahl am Menuepunkt ist
 *     die Zahl der Hinweise unter "Zu erledigen".
 *   3 Jeder Bereich oeffnet mit seiner Ueberschrift, ohne Ueberlauf.
 *   4 Suche: "Logo" findet "Angaben für Dokumente", Enter oeffnet es;
 *     Unsinn findet nichts.
 *   5 Befehlspalette: "Löschfristen" oeffnet die Konsole dort.
 *   6 "Zurück zu hecaso" bringt die Seitenleiste zurueck.
 *   7 Betreuer: kein Menuepunkt, kein Hinweis in den Einstellungen, kein
 *     Treffer in der Befehlspalette.
 *   8 Kein waagerechter Ueberlauf bei 390, 1440 und 1780 px, hell und dunkel,
 *     Classic und Modern; am Handy erst Liste, dann Bereich.
 *
 * Bricht ab, wenn weniger Messungen als erwartet zustande kamen.
 *
 *   node scripts/admin-konsole-pruefung.mjs <slug> <leitungEmail> <betreuerEmail> <passwort> [bildordner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, leitungEmail, betreuerEmail, passwort, bildordner] = process.argv;
if (!slug || !leitungEmail || !betreuerEmail || !passwort) {
  console.error("Nutzung: node admin-konsole-pruefung.mjs <slug> <leitungEmail> <betreuerEmail> <passwort> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
const BEREICHE = [
  "Übersicht",
  "Rückmeldungen",
  "Erscheinungsbild",
  "Angaben für Dokumente",
  "Einrichtungen",
  "Account-Typen & Rechte",
  "Anzeigen als…",
  "Anmeldung",
  "Löschfristen",
  "Rückmeldungen an Hersteller",
  "Typen & Listen",
  "Stunden & Arbeitszeit",
  "Kassenbuch & DATEV",
];
const ERWARTETE_MESSUNGEN = 14 + BEREICHE.length * 2 + 3 + 9;
const browser = await chromium.launch(process.env.CHROMIUM_PFAD ? { executablePath: process.env.CHROMIUM_PFAD } : {});
const fehler = [];
let messungen = 0;
function pruefe(bedingung, beschreibung) {
  messungen++;
  if (!bedingung) fehler.push(beschreibung);
  console.log(`${bedingung ? "OK  " : "FAIL"} ${beschreibung}`);
}
const bild = async (page, name) => bildordner && page.screenshot({ path: `${bildordner}/${name}.png` });
const ueberlauf = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function anmelden(email, breite, schema = "light", design = "classic") {
  const ctx = await browser.newContext({ viewport: { width: breite, height: 900 }, colorScheme: schema, deviceScaleFactor: bildordner ? 2 : 1 });
  await ctx.addInitScript((d) => localStorage.setItem("zimmerakte_design", d), design);
  const page = await ctx.newPage();
  await page.goto(BASIS, { waitUntil: "load" });
  await page.fill("#mandantSlug", slug);
  await page.fill("#email", email);
  await page.fill("#passwort", passwort);
  await page.click('button[type="submit"]');
  await page.waitForSelector(".zv-content", { timeout: 10000 });
  // Rechte, Hinweise und Mandant laden nachgelagert; kein networkidle (Chat-Stream bleibt offen).
  await page.waitForTimeout(1200);
  return page;
}

const KONSOLE_KNOPF = '.zv-sidebar-foot button[title="Admin-Konsole"]';
const kopfText = (page) => page.$eval(".zv-konsole .zv-einstellungen-inhalt h2", (h) => h.textContent.trim()).catch(() => "");

async function bereichOeffnen(page, label) {
  await page.click(`.zv-konsole .zv-einstellungen-menue button:has-text("${label}")`);
  await page.waitForTimeout(500);
}

// ---- 1 Leitung: Einstieg -----------------------------------------------
const page = await anmelden(leitungEmail, 1440);
pruefe((await page.$(KONSOLE_KNOPF)) !== null, "Leitung: Menüpunkt „Admin-Konsole“ in der Seitenleiste");
const badgeText = await page.$eval(`${KONSOLE_KNOPF} .zv-nav-badge`, (b) => b.textContent.trim()).catch(() => "0");

await page.click('.zv-sidebar-foot button[title="Einstellungen"]');
await page.waitForSelector(".zv-einstellungen-menue");
await page.waitForTimeout(300);
const gruppen = await page.$$eval(".zv-einstellungen-menue .zv-gruppenlabel", (g) => g.map((x) => x.textContent.trim()));
pruefe(gruppen.length === 1 && gruppen[0] === "Mein Konto", `Einstellungen nur „Mein Konto“ (${gruppen.join(" | ")})`);
pruefe((await page.$('.zv-einstellungen-umzug button:has-text("Admin-Konsole öffnen")')) !== null, "Einstellungen: Hinweis mit Sprung in die Admin-Konsole");
await bild(page, "einstellungen-mein-konto-hell");

// Organisatorisch aufklappen und lesen
const lasche = page.locator(".zv-aktenlippe-lasche");
if ((await lasche.getAttribute("aria-expanded")) === "false") await lasche.click();
await page.waitForSelector("#zv-organisatorisch");
const org = await page.$$eval("#zv-organisatorisch button", (b) => b.map((x) => x.textContent.trim()));
pruefe(
  !org.some((o) => o.startsWith("Einrichtungen") || o.startsWith("Typen") || o.startsWith("Rückmeldungen")) && org.some((o) => o.startsWith("Formulare")) && org.some((o) => o.startsWith("Aufgabenregeln")),
  `Organisatorisch ohne Einrichtungen/Typen/Rückmeldungen, mit Formulare/Aufgabenregeln (${org.join(", ")})`
);

// ---- 2 Konsole ------------------------------------------------------------
await page.click('.zv-einstellungen-umzug button:has-text("Admin-Konsole öffnen")');
await page.waitForSelector(".zv-konsole");
await page.waitForTimeout(800);
pruefe((await page.$(".zv-sidebar")) === null, "Konsole ersetzt die Seitenleiste");
pruefe((await page.$('.zv-konsole-kopf button:has-text("Zurück zu hecaso")')) !== null, "Kopf mit „Zurück zu hecaso“");
const punkte = await page.$$eval(".zv-konsole .zv-einstellungen-menue button", (b) => b.map((x) => x.querySelector("span")?.textContent.trim()));
pruefe(BEREICHE.every((b) => punkte.includes(b)) && punkte.length === BEREICHE.length, `alle ${BEREICHE.length} Bereiche im Menü (${punkte.length}: ${punkte.join(", ")})`);
pruefe((await kopfText(page)) === "Übersicht", "startet mit der Übersicht");
const kacheln = await page.$$(".zv-konsole-kachel");
// Übersicht und Rückmeldungen stehen über den Gruppen und haben keine Kachel.
pruefe(kacheln.length === BEREICHE.length - 2, `eine Kachel je Bereich in den Gruppen (${kacheln.length})`);
const hinweise = await page.$$(".zv-konsole-hinweise li");
pruefe(String(hinweise.length) === badgeText || (hinweise.length === 0 && badgeText === "0"), `Zahl am Menüpunkt = Hinweise (${badgeText} / ${hinweise.length})`);
await bild(page, "konsole-uebersicht-classic-hell");

// ---- 3 Jeder Bereich ------------------------------------------------------
for (const b of BEREICHE) {
  await bereichOeffnen(page, b);
  pruefe((await kopfText(page)) === b, `Bereich „${b}“ öffnet`);
  const ue = await ueberlauf(page);
  pruefe(ue === 0, `kein Überlauf in „${b}“ bei 1440 px (${ue})`);
  if (b === "Einrichtungen") await bild(page, "konsole-einrichtungen-hell");
  if (b === "Account-Typen & Rechte") await bild(page, "konsole-account-typen-hell");
}

// ---- 4 Suche ---------------------------------------------------------------
await page.fill(".zv-konsole-suche input", "Logo");
await page.waitForTimeout(200);
const treffer = await page.$$eval(".zv-konsole-treffer button strong", (t) => t.map((x) => x.textContent.trim()));
pruefe(treffer[0] === "Angaben für Dokumente", `Suche „Logo“ findet „Angaben für Dokumente“ (${treffer.join(", ")})`);
await bild(page, "konsole-suche-hell");
await page.press(".zv-konsole-suche input", "Enter");
await page.waitForTimeout(400);
pruefe((await kopfText(page)) === "Angaben für Dokumente", "Enter öffnet den ersten Treffer");
await page.fill(".zv-konsole-suche input", "xyzq");
await page.waitForTimeout(200);
pruefe((await page.$(".zv-konsole-treffer-leer")) !== null, "Unsinn findet nichts");
await page.press(".zv-konsole-suche input", "Escape");

// ---- 6 Zurueck --------------------------------------------------------------
await page.click('.zv-konsole-kopf button:has-text("Zurück zu hecaso")');
await page.waitForSelector(".zv-sidebar");
pruefe((await page.$(".zv-konsole")) === null, "„Zurück zu hecaso“ zeigt wieder die Seitenleiste");

// ---- 5 Befehlspalette ------------------------------------------------------
await page.keyboard.press("Control+k");
await page.waitForSelector(".zv-palette-eingabe input");
await page.fill(".zv-palette-eingabe input", "Löschfristen");
await page.waitForTimeout(500);
const zeile = page.locator(".zv-palette-zeile", { hasText: "Löschfristen" }).first();
pruefe((await zeile.count()) === 1, "Befehlspalette kennt „Löschfristen“");
await zeile.click();
await page.waitForSelector(".zv-konsole");
await page.waitForTimeout(400);
pruefe((await kopfText(page)) === "Löschfristen", "Palette öffnet die Konsole bei „Löschfristen“");
await page.context().close();

// ---- 7 Betreuer -------------------------------------------------------------
{
  const p = await anmelden(betreuerEmail, 1440);
  pruefe((await p.$(KONSOLE_KNOPF)) === null, "Betreuer: kein Menüpunkt „Admin-Konsole“");
  await p.click('.zv-sidebar-foot button[title="Einstellungen"]');
  await p.waitForSelector(".zv-einstellungen-menue");
  await p.waitForTimeout(300);
  pruefe((await p.$(".zv-einstellungen-umzug")) === null, "Betreuer: kein Hinweis in den Einstellungen");
  await p.keyboard.press("Control+k");
  await p.waitForSelector(".zv-palette-eingabe input");
  await p.fill(".zv-palette-eingabe input", "Admin");
  await p.waitForTimeout(500);
  pruefe((await p.locator(".zv-palette-zeile", { hasText: "Admin-Konsole" }).count()) === 0, "Betreuer: Palette ohne Admin-Konsole");
  await p.context().close();
}

// ---- 8 Ueberlauf in Breiten, Themes, Stilen ---------------------------------
for (const [breite, schema, design] of [
  [390, "light", "classic"],
  [1440, "dark", "modern"],
  [1780, "light", "classic"],
  [1780, "dark", "classic"],
]) {
  const p = await anmelden(leitungEmail, breite, schema, design);
  if (breite === 390) {
    await p.click('.zv-tabbar-app button:has-text("Mehr")');
    await p.click('#zv-sammelmenue-panel button:has-text("Admin-Konsole")');
  } else {
    await p.click(KONSOLE_KNOPF);
  }
  await p.waitForSelector(".zv-konsole");
  await p.waitForTimeout(800);
  const ue = await ueberlauf(p);
  pruefe(ue === 0, `kein Überlauf, Übersicht, ${breite} px ${schema} ${design} (${ue})`);
  if (breite === 390) {
    await bild(p, "konsole-handy-liste-hell");
    // Knopf "Rückmeldungen" in der Handy-Kopfzeile führt in den Bereich der Konsole.
    await p.click('.zv-konsole-kopf button:has-text("Zurück zu hecaso")');
    await p.click('.zv-topbar button[title="Rückmeldungen"]');
    await p.waitForSelector(".zv-konsole");
    await p.waitForTimeout(500);
    pruefe((await kopfText(p)) === "Rückmeldungen", "Handy: Rückmeldungen-Knopf öffnet die Konsole dort");
    await bild(p, "konsole-handy-rueckmeldungen-hell");
    await p.click('.zv-konsole .zv-einstellungen-zurueck');
    await p.click('.zv-konsole .zv-einstellungen-menue button:has-text("Löschfristen")');
    await p.waitForTimeout(400);
    const menueSichtbar = await p.$eval(".zv-konsole .zv-einstellungen-menue", (m) => getComputedStyle(m).display !== "none");
    pruefe(!menueSichtbar && (await kopfText(p)) === "Löschfristen", "Handy: Bereich ersetzt die Liste");
    const ue2 = await ueberlauf(p);
    pruefe(ue2 === 0, `kein Überlauf im Bereich am Handy (${ue2})`);
    await bild(p, "konsole-handy-bereich-hell");
  }
  if (breite === 1440) await bild(p, "konsole-uebersicht-modern-dunkel");
  if (breite === 1780 && schema === "dark") await bild(p, "konsole-uebersicht-classic-dunkel");
  await p.context().close();
}

await browser.close();
if (messungen < ERWARTETE_MESSUNGEN) {
  console.error(`Nur ${messungen} von ${ERWARTETE_MESSUNGEN} Messungen -- Skript misst zu wenig.`);
  process.exit(1);
}
if (fehler.length) {
  console.error(`${fehler.length} Fehler`);
  process.exit(1);
}
console.log(`Alle ${messungen} Messungen in Ordnung.`);
