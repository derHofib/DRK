/**
 * Browserpruefung Menuegruppen (19.12.2026, Rueckmeldung Dennis: "datev
 * export und kassenbuch unter haus ist schwierig"). Misst:
 *
 *   1 Leitung: vier Gruppen in dieser Reihenfolge -- Mein Tag, Betreuung,
 *     Team, Finanzen -- mit genau den erwarteten Punkten; "Haus" gibt es
 *     nicht mehr. Kassenbuch hat keine Unterpunkte mehr.
 *   2 HZL und DATEV-Export oeffnen direkt aus der Gruppe Finanzen.
 *   3 Betreuer (ohne buchhaltung.datev-export): Finanzen ohne DATEV-Export,
 *     auch nicht in der Befehlspalette und nicht im Reihenfolge-Editor.
 *   4 Handy: "Mehr" enthaelt HZL (und DATEV nur mit Recht).
 *   5 Kein waagerechter Ueberlauf bei 390 und 1440 px, hell/dunkel,
 *     Classic/Modern.
 *
 * Bricht ab, wenn weniger Messungen als erwartet zustande kamen.
 *
 *   node scripts/menue-pruefung.mjs <slug> <leitungEmail> <betreuerEmail> <passwort> [bildordner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, leitungEmail, betreuerEmail, passwort, bildordner] = process.argv;
if (!slug || !leitungEmail || !betreuerEmail || !passwort) {
  console.error("Nutzung: node menue-pruefung.mjs <slug> <leitungEmail> <betreuerEmail> <passwort> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
const ERWARTET = {
  "Mein Tag": ["Heute", "Nachrichten", "Kalender", "Aufgaben"],
  Betreuung: ["Klienten", "Standorte", "Dokumentation", "Stunden"],
  Team: ["Mitarbeitende", "Arbeitszeit"],
  Finanzen: ["Kassenbuch", "HZL", "DATEV-Export"],
};
const ERWARTETE_MESSUNGEN = 1 + 4 + 1 + 2 + 3 + 2 + 8;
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
  // Traegerrechte (DATEV) laden nachgelagert; kein networkidle (Chat-Stream bleibt offen).
  await page.waitForTimeout(1200);
  return page;
}

/** { Gruppenlabel: [Punkte] } aus der Seitenleiste. */
const gruppenLesen = (page) =>
  page.$$eval(".zv-sidebar-nav-haupt .zv-sidebar-gruppenblock", (bloecke) =>
    Object.fromEntries(
      bloecke.map((b) => [
        b.querySelector(".zv-gruppenlabel").textContent.trim(),
        [...b.querySelectorAll(":scope > button[title], :scope > .zv-sidebar-gruppe > .zv-sidebar-gruppe-zeile > button[title]")].map((k) => k.getAttribute("title")).filter((t) => t !== "Einklappen" && t !== "Ausklappen"),
      ])
    )
  );

// ---- 1 Leitung ------------------------------------------------------------
const page = await anmelden(leitungEmail, 1440);
const gruppen = await gruppenLesen(page);
pruefe(JSON.stringify(Object.keys(gruppen)) === JSON.stringify(Object.keys(ERWARTET)), `Gruppen in Reihenfolge (${Object.keys(gruppen).join(" | ")})`);
for (const [g, punkte] of Object.entries(ERWARTET)) {
  pruefe(JSON.stringify(gruppen[g]) === JSON.stringify(punkte), `${g}: ${punkte.join(", ")} (gemessen: ${(gruppen[g] ?? []).join(", ")})`);
}
pruefe((await page.$('button[aria-label="Unterpunkte von Kassenbuch ausklappen"], button[aria-label="Unterpunkte von Kassenbuch einklappen"]')) === null, "Kassenbuch ohne Unterpunkte");
// Hoeher, damit alle vier Gruppen aufs Bild passen.
if (bildordner) {
  await page.setViewportSize({ width: 1440, height: 1500 });
  await page.waitForTimeout(300);
  await bild(page, "menue-1-leitung-classic-hell");
  await page.setViewportSize({ width: 1440, height: 900 });
}

// ---- 2 Direkt oeffnen -----------------------------------------------------
await page.click('.zv-sidebar-nav-haupt button[title="HZL"]');
await page.waitForTimeout(600);
pruefe((await page.$eval(".zv-content h2", (h) => h.textContent.trim()).catch(() => "")) === "HZL", "HZL öffnet direkt");
await page.click('.zv-sidebar-nav-haupt button[title="DATEV-Export"]');
await page.waitForTimeout(800);
pruefe(/DATEV/.test(await page.$eval(".zv-content h2", (h) => h.textContent.trim()).catch(() => "")), "DATEV-Export öffnet direkt");
await page.context().close();

// ---- 3 Betreuer -----------------------------------------------------------
const b = await anmelden(betreuerEmail, 1440);
const bg = await gruppenLesen(b);
pruefe(JSON.stringify(bg.Finanzen) === JSON.stringify(["Kassenbuch", "HZL"]), `Betreuer: Finanzen ohne DATEV (${(bg.Finanzen ?? []).join(", ")})`);
await b.keyboard.press("Control+k");
await b.waitForTimeout(400);
await b.keyboard.type("DATEV");
await b.waitForTimeout(400);
const treffer = await b.$$eval('[role="option"]', (o) => o.map((x) => x.textContent.trim()));
pruefe(!treffer.some((t) => t.includes("DATEV-Export")), `Betreuer: Befehlspalette ohne DATEV-Export (${treffer.join(", ") || "keine Treffer"})`);
await b.keyboard.press("Escape");
await b.click('.zv-sidebar-foot button[title="Einstellungen"]');
await b.waitForTimeout(500);
const darstellung = b.locator('.zv-einstellungen-menue button:has-text("Darstellung")');
if (await darstellung.count()) await darstellung.first().click();
await b.waitForSelector(".zv-reihenfolge-liste", { timeout: 5000 }).catch(() => {});
const editor = await b.$$eval(".zv-reihenfolge-liste li", (l) => l.map((x) => x.textContent.trim()));
pruefe(editor.length >= 10 && !editor.some((t) => t.includes("DATEV")), `Betreuer: Reihenfolge-Editor ohne DATEV (${editor.length} Einträge)`);
await b.context().close();

// ---- 4 Handy ----------------------------------------------------------------
for (const [email, mitDatev] of [[leitungEmail, true], [betreuerEmail, false]]) {
  const h = await anmelden(email, 390);
  await h.click('.zv-tabbar-app button[aria-controls="zv-sammelmenue-panel"]');
  await h.waitForTimeout(400);
  const mehr = await h.$$eval("#zv-sammelmenue-panel [role=menuitem]", (k) => k.map((x) => x.textContent.trim()));
  pruefe(mehr.includes("HZL") && mehr.includes("DATEV-Export") === mitDatev, `Handy ${mitDatev ? "Leitung" : "Betreuer"}: „Mehr“ mit HZL${mitDatev ? " und DATEV" : ", ohne DATEV"} (${mehr.join(", ")})`);
  if (mitDatev) await bild(h, "menue-3-handy-mehr-classic-hell");
  await h.context().close();
}

// ---- 5 Ueberlauf ------------------------------------------------------------
// Je Breite nur EINE Anmeldung (der Login ist gedrosselt); Theme und Stil
// wechseln per Medienabfrage bzw. localStorage und Neuladen.
for (const breite of [390, 1440]) {
  const p = await anmelden(leitungEmail, breite);
  for (const schema of ["light", "dark"]) {
    for (const design of ["classic", "modern"]) {
      await p.emulateMedia({ colorScheme: schema });
      await p.evaluate((d) => localStorage.setItem("zimmerakte_design", d), design);
      await p.reload({ waitUntil: "load" });
      await p.waitForSelector(".zv-content");
      await p.waitForTimeout(1000);
      const u = await ueberlauf(p);
      pruefe(u <= 0, `kein Überlauf ${breite}px ${schema} ${design} (${u})`);
      if (breite === 1440 && schema === "dark" && design === "modern" && bildordner) {
        await p.setViewportSize({ width: 1440, height: 1500 });
        await p.waitForTimeout(300);
        await bild(p, "menue-2-leitung-modern-dunkel");
        await p.setViewportSize({ width: 1440, height: 900 });
      }
    }
  }
  await p.context().close();
}

await browser.close();
console.log(`\n${messungen} Messungen, ${fehler.length} Fehler`);
if (messungen < ERWARTETE_MESSUNGEN) {
  console.error(`Zu wenige Messungen: ${messungen} statt ${ERWARTETE_MESSUNGEN}`);
  process.exit(1);
}
if (fehler.length) process.exit(1);
