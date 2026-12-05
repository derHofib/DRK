/**
 * Browserprüfung „Akte exportieren“ (Konzept klienten-export, Migration 0093).
 * Misst statt anzusehen:
 *
 *   1 Im Menü der Akte steht „Exportieren …“ direkt über „Archivieren“.
 *   2 Das Fenster öffnet mit „Monat“ und dem Vormonat, der Ordnerbaum lädt;
 *     Tagesberichte eines Monats sind nach Kalenderwochen gruppiert.
 *   3 Ein Ordner abwählen nimmt alle Kinder mit; der Elternordner steht dann
 *     auf „teilweise“ (indeterminate), die Summe im Fuß sinkt.
 *   4 „Woche“ zeigt die Kalenderwoche und lädt einen anderen Baum.
 *   5 Ohne Anlass ist „Exportieren“ gesperrt; mit Anlass kommt eine ZIP-Datei
 *     (beginnt mit „PK“), das Fenster schließt, der Verlauf zeigt den Export.
 *   6 Kein waagerechter Überlauf (Seite, Fenster, jede Baumzeile) bei 1440
 *     und 390 px, Classic und Modern, hell und dunkel.
 *
 * Bricht ab, wenn weniger Messungen als erwartet zustande kamen.
 *
 * Voraussetzung: laufende API und Dev-Server, ein Konto mit dem Recht
 * klienten.exportieren, eine Akte mit Tagesberichten im Vormonat.
 * Kein Bestandteil der CI.
 *
 *   node scripts/klienten-export-pruefung.mjs <slug> <email> <passwort> <klientname> [bildordner]
 */
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, email, passwort, klientName, bildordner] = process.argv;
if (!slug || !email || !passwort || !klientName) {
  console.error("Nutzung: node scripts/klienten-export-pruefung.mjs <slug> <email> <passwort> <klientname> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
// Ein Prüfskript, das nichts misst, muss fehlschlagen (CLAUDE.md).
const ERWARTETE_MESSUNGEN = 36;
const browser = await chromium.launch(process.env.CHROMIUM_PFAD ? { executablePath: process.env.CHROMIUM_PFAD } : {});
const fehler = [];
let messungen = 0;
function pruefe(bedingung, beschreibung) {
  messungen++;
  if (!bedingung) fehler.push(beschreibung);
  console.log(`${bedingung ? "OK  " : "FAIL"} ${beschreibung}`);
}

// Einmal anmelden und den Zustand (Token im localStorage) für alle weiteren
// Fenster übernehmen: der Login ist auf 10 je Minute begrenzt.
let anmeldung = null;
async function anmelden(breite, design, theme) {
  const mobil = breite < 700;
  const context = await browser.newContext({
    viewport: { width: breite, height: mobil ? 844 : 1000 },
    deviceScaleFactor: bildordner ? 2 : 1,
    acceptDownloads: true,
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    hasTouch: mobil,
    isMobile: mobil,
    ...(anmeldung ? { storageState: anmeldung } : {}),
  });
  await context.addInitScript(([d, t]) => {
    localStorage.setItem("zimmerakte_design", d);
    localStorage.setItem("zimmerakte_theme", t);
  }, [design, theme]);
  const page = await context.newPage();
  // Angemeldet hält die App eine Verbindung offen (Chat), "networkidle" käme nie.
  await page.goto(BASIS, { waitUntil: anmeldung ? "load" : "networkidle" });
  if (!anmeldung) {
    await page.fill("#mandantSlug", slug);
    await page.fill("#email", email);
    await page.fill("#passwort", passwort);
    await page.click('button[type="submit"]');
  }
  await page.waitForSelector(".zv-content", { timeout: 10000 });
  anmeldung ??= await context.storageState();
  if (await page.locator('.zv-sidebar button:has-text("Klienten")').first().isVisible()) {
    await page.locator('.zv-sidebar button:has-text("Klienten")').first().click();
  } else {
    await page.locator(".zv-tabbar button", { hasText: /^Klienten$/ }).click();
    await page.locator(".zv-sammelmenue button", { hasText: /^Klienten$/ }).click();
  }
  await page.locator(".zv-kl-karte", { hasText: klientName }).first().click();
  await page.waitForSelector(".zv-akte-kopf");
  // Das Seitenpanel schiebt sich ein und lädt nach; ein Klick währenddessen
  // geht ins Leere (gemessen: 600 ms reichen nicht immer).
  await page.waitForTimeout(1200);
  return { context, page };
}

async function menueOeffnen(page) {
  const knopf = page.locator('.zv-akte-kopf button[aria-label="Weitere Aktionen zur Akte"]');
  for (let versuch = 1; versuch <= 4; versuch++) {
    await knopf.click();
    const offen = await page
      .waitForSelector('.zv-aktionsmenue [role="menuitem"]:has-text("Archivieren")', { timeout: 1500 })
      .then(() => true)
      .catch(() => false);
    if (offen) return;
    console.log(`     (Menü nach Klick ${versuch} nicht offen, aria-expanded=${await knopf.getAttribute("aria-expanded")})`);
  }
  throw new Error("Menü öffnet nicht");
}

async function fensterOeffnen(page) {
  await menueOeffnen(page);
  const geladen = page.waitForResponse((r) => r.url().includes("/klient-export/") && r.url().includes("/inhalt"));
  await page.locator('.zv-aktionsmenue [role="menuitem"]', { hasText: "Exportieren" }).click();
  await geladen;
  await page.waitForSelector(".zv-export-baum .zv-export-knoten");
}

const ueberlaeufe = (page) =>
  page.evaluate(() => {
    const seite = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const modal = document.querySelector(".zv-modal");
    const fenster = modal ? modal.scrollWidth - modal.clientWidth : -1;
    const zeilen = [...document.querySelectorAll(".zv-export-knoten, .zv-export-fuss, .zv-export-zeit")].filter(
      (z) => z.scrollWidth > z.clientWidth + 1 || z.getBoundingClientRect().right > (modal?.getBoundingClientRect().right ?? innerWidth) + 1
    ).length;
    return { seite, fenster, zeilen, anzahl: document.querySelectorAll(".zv-export-knoten").length };
  });

async function allesAufklappen(page) {
  await page.locator(".zv-export-links button", { hasText: "auf-/zuklappen" }).click();
  await page.waitForTimeout(100);
}

// ---- 1-5: Ablauf am Desktop, Classic hell
{
  const { context, page } = await anmelden(1440, "classic", "hell");
  await menueOeffnen(page);
  const eintraege = await page.$$eval('.zv-aktionsmenue [role="menuitem"]', (b) => b.map((x) => x.textContent.trim()));
  const iExport = eintraege.findIndex((t) => t.startsWith("Exportieren"));
  const iArchiv = eintraege.findIndex((t) => t === "Archivieren" || t === "Entarchivieren");
  pruefe(iExport >= 0, `Menüpunkt „Exportieren …“ vorhanden (${eintraege.join(" | ")})`);
  pruefe(iExport >= 0 && iArchiv === iExport + 1, "„Exportieren …“ steht direkt über „Archivieren“");
  // Nicht Escape: das schlösse auch das Seitenpanel mit der Akte.
  await page.locator('.zv-akte-kopf button[aria-label="Weitere Aktionen zur Akte"]').click();

  await fensterOeffnen(page);
  pruefe((await page.locator(".zv-modal-kopf h3").innerText()).trim() === "Akte exportieren", "Fenster „Akte exportieren“ offen");
  const aktiv = await page.locator('.zv-export-zeit [role="radio"][aria-checked="true"]').innerText();
  pruefe(aktiv.trim() === "Monat", `Vorgabe Zeitraum „Monat“ (${aktiv.trim()})`);
  const oben = await page.$$eval(".zv-export-baum > .zv-export-ebene > li > .zv-export-knoten .zv-export-titel", (t) => t.map((x) => x.textContent));
  pruefe(oben.includes("Dokumentation") && oben.includes("Finanzen") && oben.includes("Stammdaten & Kontakte"), `Oberste Ebene folgt den Akte-Reitern (${oben.join(", ")})`);
  await bild(page, "umgesetzt-1-fenster-zu");

  await allesAufklappen(page);
  const titel = await page.$$eval(".zv-export-titel", (t) => t.map((x) => x.textContent));
  const kw = titel.filter((t) => /^KW \d+ · /.test(t));
  pruefe(kw.length >= 3, `Tagesberichte im Monat nach KW gruppiert (${kw.length} Wochen)`);
  pruefe(titel.some((t) => t === "Gesprächsprotokoll"), "Protokolle nach Formular gruppiert");
  const termine = page.locator(".zv-export-knoten", { has: page.locator(".zv-export-titel", { hasText: /^Termine$/ }) }).locator('input[type="checkbox"]');
  pruefe((await termine.count()) === 1 && !(await termine.isChecked()), "Termine sind wählbar, aber nicht vorausgewählt");
  await bild(page, "umgesetzt-2-baum-offen");

  const summe = async () => Number((await page.locator(".zv-export-summe strong").innerText()).match(/\d+/)[0]);
  const vorher = await summe();
  pruefe(vorher > 0, `Summe im Fuß (${vorher} Einträge)`);
  const kwKnoten = page.locator(".zv-export-knoten", { has: page.locator(".zv-export-titel", { hasText: /^KW / }) }).first();
  const kwZahl = Number((await kwKnoten.locator(".zv-export-zahl").innerText()).match(/\d+/)[0]);
  await kwKnoten.locator('input[type="checkbox"]').click();
  const nachher = await summe();
  pruefe(nachher === vorher - kwZahl, `KW-Ordner abwählen nimmt ${kwZahl} Berichte mit (${vorher} → ${nachher})`);
  const tbTeils = await page
    .locator(".zv-export-knoten", { has: page.locator(".zv-export-titel", { hasText: /^Tagesberichte$/ }) })
    .locator('input[type="checkbox"]')
    .evaluate((i) => i.indeterminate);
  pruefe(tbTeils, "Elternordner „Tagesberichte“ steht auf teilweise");
  const dokuTeils = await page
    .locator(".zv-export-knoten", { has: page.locator(".zv-export-titel", { hasText: /^Dokumentation$/ }) })
    .locator('input[type="checkbox"]')
    .evaluate((i) => i.indeterminate);
  pruefe(dokuTeils, "auch „Dokumentation“ darüber steht auf teilweise");
  await bild(page, "umgesetzt-3-teilauswahl");

  // Woche
  const wocheGeladen = page.waitForResponse((r) => r.url().includes("/inhalt"));
  await page.locator('.zv-export-zeit [role="radio"]', { hasText: "Woche" }).click();
  await wocheGeladen;
  await page.waitForTimeout(150);
  const wochenText = await page.locator(".zv-wochenfeld-text").innerText();
  pruefe(/^KW \d+/.test(wochenText.trim()), `Wochenfeld zeigt Kalenderwoche (${wochenText.replace(/\s+/g, " ").trim()})`);
  const titelWoche = await page.$$eval(".zv-export-titel", (t) => t.map((x) => x.textContent));
  pruefe(!titelWoche.some((t) => /^KW \d+ · /.test(t)), "In einer Woche keine KW-Unterordner");
  await bild(page, "umgesetzt-4-woche");

  // zurück auf Monat, Export
  const monatGeladen = page.waitForResponse((r) => r.url().includes("/inhalt"));
  await page.locator('.zv-export-zeit [role="radio"]', { hasText: "Monat" }).click();
  await monatGeladen;
  await page.waitForTimeout(150);
  const knopf = page.locator(".zv-export-knoepfe button", { hasText: "Exportieren" });
  pruefe(await knopf.isDisabled(), "Ohne Anlass ist „Exportieren“ gesperrt");
  await page.fill("#export-anlass", "Anfrage Jugendamt zum Hilfeplangespräch");
  pruefe(!(await knopf.isDisabled()), "Mit Anlass ist „Exportieren“ frei");
  await bild(page, "umgesetzt-5-bereit");
  const [download] = await Promise.all([page.waitForEvent("download"), knopf.click()]);
  const pfad = await download.path();
  const kopf = readFileSync(pfad).subarray(0, 2).toString("latin1");
  pruefe(kopf === "PK", `Download ist ZIP (${download.suggestedFilename()})`);
  pruefe(/^Akte_.*\.zip$/.test(download.suggestedFilename()), "Dateiname Akte_….zip");
  await page.waitForSelector(".zv-export", { state: "detached", timeout: 5000 }).catch(() => undefined);
  pruefe((await page.locator(".zv-export").count()) === 0, "Fenster schließt nach dem Export");
  await page.locator('[role="tab"]', { hasText: "Verlauf" }).first().click();
  await page.waitForTimeout(800);
  const verlauf = await page.locator(".zv-content").innerText();
  pruefe(verlauf.includes("Akte exportiert") && verlauf.includes("Anfrage Jugendamt"), "Verlauf zeigt „Akte exportiert“ mit Anlass");
  await context.close();
}

// ---- 6: Überlauf in 8 Kombinationen (+ Fotos)
for (const breite of [1440, 390]) {
  for (const design of ["classic", "modern"]) {
    for (const theme of ["hell", "dunkel"]) {
      const { context, page } = await anmelden(breite, design, theme);
      await fensterOeffnen(page);
      await allesAufklappen(page);
      const u = await ueberlaeufe(page);
      const name = `${breite} ${design} ${theme}`;
      pruefe(u.seite <= 0 && u.fenster <= 0, `${name}: kein Überlauf Seite/Fenster (${u.seite}/${u.fenster})`);
      pruefe(u.anzahl > 10 && u.zeilen === 0, `${name}: ${u.anzahl} Baumzeilen, keine ragt heraus (${u.zeilen})`);
      if ((breite === 390 && theme === "hell") || (design === "modern" && breite === 1440)) {
        await bild(page, `umgesetzt-${breite === 390 ? "handy" : "rechner"}-${design}-${theme}`);
      }
      await context.close();
    }
  }
}

async function bild(page, name) {
  if (!bildordner) return;
  // Das Fenster scrollt selbst (am Rechner als Seitenpanel in voller Höhe);
  // für das Foto das Fenster so hoch machen, dass alles hineinpasst.
  const alt = page.viewportSize();
  const hoehe = await page.evaluate(() => {
    const m = document.querySelector(".zv-modal");
    if (!m) return 0;
    m.scrollTop = 0;
    return m.scrollHeight;
  });
  if (hoehe > alt.height) await page.setViewportSize({ width: alt.width, height: hoehe + 40 });
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${bildordner}/${name}.png` });
  await page.setViewportSize(alt);
}

await browser.close();
console.log(`\n${messungen} Messungen, ${fehler.length} Fehler`);
if (messungen < ERWARTETE_MESSUNGEN) {
  console.error(`Zu wenige Messungen (${messungen} < ${ERWARTETE_MESSUNGEN})`);
  process.exit(1);
}
if (fehler.length) process.exit(1);
