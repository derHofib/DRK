/**
 * Browserprüfung Profilbilder (Migration 0091). Misst:
 *   - Klientenliste: Klient:innen mit Foto zeigen ein geladenes <img>, die
 *     ohne Foto weiter Initialen; das Bild füllt Kreis/Kachel exakt aus und
 *     übernimmt deren Rundung (Classic und Modern);
 *   - Akte: „Foto wählen“ ist gesperrt, bis die Einwilligung bestätigt ist;
 *     nach dem Hochladen steht das Bild sofort im Kopf UND in der Liste;
 *   - Archivieren: der Dialog sagt, dass das Foto gelöscht wird; danach zeigt
 *     der Kopf Initialen und der Server liefert 404 für das Bild;
 *   - eigenes Bild unter Einstellungen → Profil erscheint sofort im Menüband;
 *   - Mitarbeiter-Detail, Zimmer-Panel zeigen die Fotos;
 *   - kein waagerechter Überlauf (Seite, Foto-Dialog) in 1440 und 390 px.
 *
 * Testdaten: seed-profilbild.ts aus /mnt/project-files/profilbild/quelle/ (nach
 * apps/api kopieren und dort mit tsx starten). Träger „profilbild-demo“,
 * 6 Klient:innen in Haus am Park, 4 davon mit Foto; Tom Becker und Aylin
 * Demir mit Foto, die Leitung ohne. Setzt beim zweiten Lauf zurück.
 *
 * Nutzung: node scripts/profilbild-pruefung.mjs <slug> <email> <passwort> <foto.jpg> [bildordner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, email, passwort, foto, bildordner] = process.argv;
if (!slug || !email || !passwort || !foto) {
  console.error("Nutzung: node scripts/profilbild-pruefung.mjs <slug> <email> <passwort> <foto.jpg> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
// Ein Prüfskript, das nichts misst, muss fehlschlagen (CLAUDE.md).
const ERWARTETE_MESSUNGEN = 24;
const browser = await chromium.launch(process.env.CHROMIUM_PFAD ? { executablePath: process.env.CHROMIUM_PFAD } : {});
const fehler = [];
let messungen = 0;
function pruefe(bedingung, beschreibung) {
  messungen++;
  if (!bedingung) fehler.push(beschreibung);
  console.log(`${bedingung ? "OK  " : "FAIL"} ${beschreibung}`);
}
const bild = async (page, name, ganz = false) => bildordner && page.screenshot({ path: `${bildordner}/${name}.png`, fullPage: ganz });

let sitzung = null;
async function anmelden({ breite = 1440, hoehe = 900, colorScheme = "light", design = "modern" } = {}) {
  const ctx = await browser.newContext({
    viewport: { width: breite, height: hoehe },
    colorScheme,
    deviceScaleFactor: bildordner ? 2 : 1,
    ...(sitzung ? { storageState: sitzung } : {}),
  });
  await ctx.addInitScript((d) => {
    try {
      localStorage.setItem("zimmerakte_design", d);
      localStorage.setItem("zv-klientenliste-ansicht", "karten");
    } catch {
      /* egal */
    }
  }, design);
  const page = await ctx.newPage();
  await page.goto(BASIS, { waitUntil: "load" });
  if (!sitzung) {
    await page.fill("#mandantSlug", slug);
    await page.fill("#email", email);
    await page.fill("#passwort", passwort);
    await page.click('button[type="submit"]');
  }
  await page.waitForSelector(".zv-content", { timeout: 10000 });
  sitzung ??= await ctx.storageState();
  return page;
}

async function zuKlienten(page) {
  if (await page.locator('.zv-sidebar button:has-text("Klienten")').first().isVisible()) {
    await page.locator('.zv-sidebar button:has-text("Klienten")').first().click();
  } else {
    await page.locator(".zv-tabbar button", { hasText: /^Klienten$/ }).click();
    await page.locator(".zv-sammelmenue button", { hasText: /^Klienten$/ }).click();
  }
  await page.waitForSelector(".zv-kl-karte");
  await page.waitForTimeout(600);
}

/** Avatare der Liste: wie viele mit geladenem Foto, wie viele mit Initialen, und ob das Foto die Form exakt füllt. */
const avatare = (page, sel) =>
  page.$$eval(sel, (els) =>
    els.map((e) => {
      const img = e.querySelector(":scope > img");
      const a = e.getBoundingClientRect();
      const b = img?.getBoundingClientRect();
      return {
        mitFoto: !!img && img.complete && img.naturalWidth > 0,
        text: img ? "" : e.textContent.trim(),
        fuellt: !b || (Math.abs(a.width - b.width) <= 1 && Math.abs(a.height - b.height) <= 1) || getComputedStyle(e).borderTopWidth !== "0px",
        rundungGleich: !img || getComputedStyle(img).borderTopLeftRadius === getComputedStyle(e).borderTopLeftRadius,
      };
    })
  );

const seitenUeberlauf = (page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);

// --- Modern hell, 1440 px: Liste, Upload in der Akte, Archivieren -----------
{
  const page = await anmelden();
  await zuKlienten(page);
  let a = await avatare(page, ".zv-kl-karte .zv-kl-avatar");
  pruefe(a.filter((x) => x.mitFoto).length === 4 && a.length === 6, `Liste: 4 von 6 Karten mit Foto (${a.filter((x) => x.mitFoto).length}/${a.length})`);
  pruefe(a.filter((x) => !x.mitFoto).every((x) => /^[A-ZÄÖÜ]{2}$/.test(x.text)), "Liste: ohne Foto weiter Initialen");
  pruefe(a.every((x) => x.fuellt && x.rundungGleich), "Liste: Foto füllt den Kreis exakt, gleiche Rundung");
  await bild(page, "umgesetzt-1-klientenliste-modern-hell");

  // Akte von Ben Hartmann (ohne Foto)
  await page.locator(".zv-kl-karte", { hasText: "Ben Hartmann" }).click();
  await page.waitForSelector(".zv-kopf-foto-knopf");
  pruefe((await page.locator(".zv-akte-kopf .zv-initialen-kachel > img").count()) === 0, "Akte ohne Foto: Initialen im Kopf");
  await page.click(".zv-kopf-foto-knopf");
  await page.waitForSelector(".zv-profilbild-auswahl");
  const waehlen = page.locator('.zv-profilbild-auswahl button:has-text("Foto wählen")');
  pruefe(await waehlen.isDisabled(), "Foto wählen gesperrt, solange die Einwilligung fehlt");
  await page.locator('.zv-profilbild-auswahl input[type="checkbox"]').check();
  pruefe(await waehlen.isEnabled(), "nach Bestätigung freigegeben");
  await bild(page, "umgesetzt-2-akte-foto-dialog-modern-hell");
  await page.setInputFiles('.zv-profilbild-auswahl input[type="file"]', foto);
  await page.waitForSelector(".zv-profilbild-gross > img", { timeout: 10000 });
  pruefe(await page.locator('.zv-profilbild-auswahl button:has-text("Foto ersetzen")').isVisible(), "nach dem Hochladen: „Foto ersetzen“ und „Entfernen“");
  await page.locator('.zv-modal button[aria-label="Schließen"]').click();
  await page.waitForTimeout(400);
  pruefe((await page.locator(".zv-akte-kopf .zv-initialen-kachel > img").count()) === 1, "Akte-Kopf zeigt das neue Foto sofort");
  a = await avatare(page, ".zv-kl-karte .zv-kl-avatar");
  pruefe(a.filter((x) => x.mitFoto).length === 5, `Liste zeigt das neue Foto ohne Neuladen (${a.filter((x) => x.mitFoto).length} mit Foto)`);
  await bild(page, "umgesetzt-3-akte-mit-foto-modern-hell");

  // Mara Keller archivieren (erst die offene Akte schließen)
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  await page.locator(".zv-kl-karte", { hasText: "Mara Keller" }).click();
  await page.waitForTimeout(600);
  await page.locator('.zv-akte-kopf button[aria-label="Weitere Aktionen zur Akte"]').click();
  await page.locator('[role="menuitem"]:has-text("Archivieren")').click();
  const dialogText = await page.locator(".zv-modal").innerText();
  pruefe(/Foto wird dabei endgültig gelöscht/.test(dialogText), "Archivieren-Dialog sagt, dass das Foto gelöscht wird");
  await bild(page, "umgesetzt-4-archivieren-hinweis-modern-hell");
  await page.locator('.zv-modal button:has-text("jetzt archivieren")').click();
  await page.waitForSelector(".zv-akte-kopf .zv-pill:has-text('Archiviert')", { timeout: 20000 });
  await page.waitForTimeout(400);
  pruefe((await page.locator(".zv-akte-kopf .zv-initialen-kachel > img").count()) === 0, "nach dem Archivieren: Initialen statt Foto im Kopf");
  pruefe((await page.locator(".zv-kopf-foto-knopf").count()) === 0, "archivierte Akte: Foto nicht mehr änderbar");
  const status = await page.evaluate(async () => {
    const headers = { Authorization: `Bearer ${localStorage.getItem("zimmerakte_token")}` };
    const archiv = await (await fetch("/api/klienten?archiviert=true", { headers })).json();
    const mara = archiv.find((k) => k.nachname === "Keller");
    if (!mara || mara.bildVersion !== null) return "bildVersion nicht null";
    return (await fetch(`/api/profilbild/klient/${mara.id}?v=x`, { headers })).status;
  });
  pruefe(status === 404, `Server liefert für die archivierte Person kein Bild mehr (${status})`);
  pruefe(!(await seitenUeberlauf(page)), "1440: kein Überlauf der Seite");
  await page.context().close();
}

// --- Classic dunkel, 1440 px: eigenes Bild, Mitarbeitende, Zimmer ----------
{
  const page = await anmelden({ colorScheme: "dark", design: "classic" });
  pruefe((await page.locator(".zv-benutzer-kachel > img").count()) === 0, "Menüband: ohne eigenes Foto Initialen");
  await page.click('.zv-sidebar-foot button[title="Einstellungen"]');
  await page.click('.zv-einstellungen-menue button:has-text("Profil")');
  await page.waitForSelector(".zv-profilbild-auswahl");
  pruefe((await page.locator('.zv-profilbild-auswahl input[type="checkbox"]').count()) === 0, "eigenes Bild: keine Einwilligungsfrage");
  await page.setInputFiles('.zv-profilbild-auswahl input[type="file"]', foto);
  await page.waitForSelector(".zv-benutzer-kachel > img", { timeout: 10000 });
  const k = await avatare(page, ".zv-benutzer-kachel");
  pruefe(k[0]?.mitFoto && k[0].fuellt && k[0].rundungGleich, "Menüband zeigt das eigene Foto sofort, Classic-Kachel eckig ausgefüllt");
  const radius = await page.$eval(".zv-benutzer-kachel > img", (e) => parseFloat(getComputedStyle(e).borderTopLeftRadius));
  pruefe(radius > 0 && radius < 12, `Classic: Kachel bleibt eckig (Radius ${radius}px)`);
  await bild(page, "umgesetzt-5-eigenes-profilbild-classic-dunkel");

  await page.click('.zv-sidebar button:has-text("Mitarbeitende")');
  await page.click('.zv-name-link:text-is("Tom Becker")');
  await page.waitForSelector(".zv-ma-kachel");
  await page.waitForTimeout(600);
  const ma = await avatare(page, ".zv-ma-kachel");
  pruefe(ma[0]?.mitFoto && ma[0].rundungGleich, "Mitarbeiter-Detail zeigt das Foto der Kollegin/des Kollegen");
  await bild(page, "umgesetzt-6-mitarbeiter-detail-classic-dunkel");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: /^Standorte/ }).first().click();
  // Die Zeitleiste ist die gemerkte Standardansicht; die Zimmerkarten stehen unter „Verwalten“.
  await page.locator('button:has-text("Verwalten")').first().click();
  await page.waitForSelector(".zv-room-card-knopf");
  await page.locator(".zv-room-card-knopf", { has: page.locator(".zv-room-nummer", { hasText: "1.02" }) }).click();
  await page.waitForSelector(".zv-zimmer-person");
  await page.waitForTimeout(600);
  const zp = await avatare(page, ".zv-zimmer-person .zv-initialen-kachel");
  pruefe(zp[0]?.mitFoto && zp[0].fuellt, "Zimmer-Panel zeigt das Foto der Bewohnerin/des Bewohners");
  pruefe(!(await seitenUeberlauf(page)), "Classic 1440: kein Überlauf der Seite");
  await page.context().close();
}

// --- Handy 390 px, Modern dunkel und Classic hell --------------------------
for (const [design, colorScheme] of [
  ["modern", "dark"],
  ["classic", "light"],
]) {
  const page = await anmelden({ breite: 390, hoehe: 844, colorScheme, design });
  await zuKlienten(page);
  const a = await avatare(page, ".zv-kl-karte .zv-kl-avatar");
  pruefe(a.filter((x) => x.mitFoto).length === 4 && !(await seitenUeberlauf(page)), `Handy ${design}: Liste mit 4 Fotos, kein Überlauf`);
  if (design === "modern") await bild(page, "umgesetzt-7-handy-liste-modern-dunkel");
  await page.locator(".zv-kl-karte", { hasText: "Jonas Weber" }).click();
  await page.waitForSelector(".zv-kopf-foto-knopf");
  await page.click(".zv-kopf-foto-knopf");
  await page.waitForSelector(".zv-profilbild-auswahl");
  const dialog = await page.$eval(".zv-modal", (e) => ({ zuBreit: e.scrollWidth > e.clientWidth + 1, rechts: e.getBoundingClientRect().right }));
  pruefe(!dialog.zuBreit && dialog.rechts <= 390 && !(await seitenUeberlauf(page)), `Handy ${design}: Foto-Dialog ohne Überlauf`);
  if (design === "classic") await bild(page, "umgesetzt-8-handy-foto-dialog-classic-hell");
  await page.context().close();
}

await browser.close();
if (messungen < ERWARTETE_MESSUNGEN) fehler.push(`nur ${messungen} von ${ERWARTETE_MESSUNGEN} Messungen`);
console.log(`\n${messungen} Messungen, ${fehler.length} Fehler`);
if (fehler.length) {
  for (const f of fehler) console.log("  - " + f);
  process.exit(1);
}
