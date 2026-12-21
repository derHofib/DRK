/**
 * Feste Kosten (Migration 0116, 19.12.2026) im echten Browser: Seite
 * Typen & Listen -> Feste Kosten mit Betrag und Vorschau, Akte mit den
 * festen Kosten des Monats, „Anpassen“ je Person, Regel-Formular mit den
 * festen Kosten in der Rechnung -- und kein waagerechter Überlauf am Rechner
 * und am Handy, Classic und Modern, hell und dunkel.
 *
 * Erwartet den Beispieltraeger aus /mnt/project-files/kassenbuch-quittung/
 * quelle/beispieldaten (neu.sh <slug>) und legt die festen Kosten selbst per
 * API an. Nur gegen eine Dev-Datenbank und einmal je frischem Seed.
 *
 * Bricht ab, wenn weniger als 40 Pruefungen liefen. GEGENPROBE=1 blendet die
 * festen Kosten in der Akte per CSS aus -- dann muss es rot werden.
 *
 *   node scripts/feste-kosten-pruefung.mjs <slug> <email> <passwort> [bildordner]
 */
import { createRequire } from "node:module";
import { konsoleBereich } from "./konsole-weg.mjs";
import { mkdirSync } from "node:fs";

const require = createRequire(import.meta.url);
const { chromium } = (() => {
  for (const p of [process.env.PLAYWRIGHT_PFAD, "playwright", "/opt/node22/lib/node_modules/playwright"].filter(Boolean)) {
    try {
      return require(p);
    } catch {
      /* naechster */
    }
  }
  throw new Error("Playwright nicht gefunden (PLAYWRIGHT_PFAD setzen).");
})();

const [, , SLUG, EMAIL, PASSWORT, ordner] = process.argv;
if (!SLUG || !EMAIL || !PASSWORT) {
  console.error("Nutzung: node scripts/feste-kosten-pruefung.mjs <slug> <email> <passwort> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL || "http://localhost:5173";
const API = process.env.API_URL || "http://localhost:3000";
if (ordner) mkdirSync(ordner, { recursive: true });

let messungen = 0;
const fehler = [];
function pruefe(ok, text) {
  messungen++;
  if (!ok) fehler.push(text);
  console.log(`${ok ? "OK  " : "FAIL"} ${text}`);
}

// ------------------------------------------------ Daten per API (einmal) ----
const token = (await (await fetch(`${API}/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ mandantSlug: SLUG, email: EMAIL, passwort: PASSWORT }),
})).json()).accessToken;
async function api(pfad, methode = "GET", body) {
  const r = await fetch(API + pfad, {
    method: methode,
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${methode} ${pfad}: ${r.status} ${text}`);
  return text ? JSON.parse(text) : null;
}
const heute = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" }).slice(0, 7);
const naechster = (() => {
  const [j, m] = heute.split("-").map(Number);
  return new Date(Date.UTC(j, m, 1)).toISOString().slice(0, 7);
})();
const klienten = await api("/klienten");
const kid = (vorname) => klienten.find((k) => k.vorname === vorname).id;
const typen = await api("/kassenbuchungstypen");
const typId = (n) => typen.find((t) => t.bezeichnung === n).id;
const standorte = await api("/standorte");
const park = standorte.find((s) => s.name === "Haus am Park").id;

if ((await api("/kassenbuchungen/feste-kosten")).length === 0) {
  // Noah: Regel ohne eigene Abzuege, damit die festen Kosten sie speisen.
  await api(`/kassenbuchungen/klient/${kid("Noah")}/auszahlungsregeln`, "POST", {
    giltAb: `${heute}-01`, giltBis: null, monatsbetragCent: 44900, rhythmus: "woechentlich", auszahlungstag: 1, abzugZeitpunkt: "monatsanfang", abzuege: [],
  });
  const strom = (await api("/kassenbuchungen/feste-kosten", "POST", {
    typId: typId("Stromgeld"), giltFuer: "alle", standortIds: [], ohneRegel: true,
    betrag: { standortId: null, giltAb: `${heute}-01`, art: "euro", betragCent: 3000, prozentBp: null },
  })).find((f) => f.typId === typId("Stromgeld"));
  await api("/kassenbuchungen/feste-kosten", "POST", {
    typId: typId("Spargeld"), giltFuer: "alle", standortIds: [], ohneRegel: false,
    betrag: { standortId: null, giltAb: `${heute}-01`, art: "prozent", betragCent: null, prozentBp: 500 },
  });
  await api(`/kassenbuchungen/feste-kosten/${strom.id}/betraege`, "POST", { standortId: null, giltAb: `${naechster}-01`, art: "euro", betragCent: 3250, prozentBp: null });
  await api(`/kassenbuchungen/feste-kosten/${strom.id}/betraege`, "POST", { standortId: park, giltAb: `${naechster}-01`, art: "euro", betragCent: 2500, prozentBp: null });
  await api(`/kassenbuchungen/klient/${kid("Emma")}/feste-kosten/${strom.id}`, "POST", {
    giltAb: `${heute}-01`, wirkung: "entfaellt", art: null, betragCent: null, prozentBp: null, grund: "Eigener Stromzähler",
  });
}

// ----------------------------------------------------------- Browser ----
const browser = await chromium.launch().catch(() => chromium.launch({ executablePath: process.env.CHROMIUM_PFAD || "/opt/pw-browsers/chromium" }));
let anmeldung = null;
async function fenster(breite, design, theme) {
  const mobil = breite < 700;
  const context = await browser.newContext({
    viewport: { width: breite, height: mobil ? 844 : 1000 },
    deviceScaleFactor: ordner ? 2 : 1,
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
  page.on("pageerror", (e) => fehler.push(`pageerror ${e.message}`));
  await page.goto(BASIS, { waitUntil: anmeldung ? "load" : "networkidle" });
  if (!anmeldung) {
    await page.fill("#mandantSlug", SLUG);
    await page.fill("#email", EMAIL);
    await page.fill("#passwort", PASSWORT);
    await page.click('button[type="submit"]');
  }
  await page.waitForSelector(".zv-content", { timeout: 15000 });
  anmeldung ??= await context.storageState();
  if (process.env.GEGENPROBE) await page.addStyleTag({ content: '[data-pruefung="feste-kosten-akte"]{display:none!important}' });
  return { context, page };
}

async function gehe(page, label) {
  const imMenue = () => page.locator(`:is(.zv-sidebar, .zv-sammelmenue, .zv-tabbar) :is(button,a):has-text("${label}") >> visible=true`);
  // Bis zu drei Anlaeufe: Organisatorisch/„Mehr“ klappen auf und zu, und ein
  // Punkt mit Unterpunkten (Klienten, Kassenbuch) oeffnet am Handy zuerst
  // nur seine Gruppe.
  for (let i = 0; i < 4 && !(await imMenue().count()); i++) {
    const org = page.locator('button:has-text("Organisatorisch") >> visible=true');
    const mehr = page.locator('button:has-text("Mehr") >> visible=true');
    const eltern = page.locator('.zv-sammelmenue :is(button,a):has-text("Kassenbuch") >> visible=true');
    if (["HZL", "DATEV-Export"].includes(label) && (await eltern.count())) await eltern.first().click();
    else if (i % 2 === 0 && (await org.count())) await org.first().click();
    else if (await mehr.count()) await mehr.first().click();
    await page.waitForTimeout(400);
  }
  await imMenue().first().click();
  await page.waitForTimeout(500);
  if (await page.locator(".zv-sammelmenue >> visible=true").count()) {
    const nochmal = page.locator(`.zv-sammelmenue :is(button,a):has-text("${label}") >> visible=true`);
    if (await nochmal.count()) await nochmal.first().click();
  }
  await page.waitForTimeout(800);
}
async function ohneUeberlauf(page, wo) {
  const u = await page.evaluate(() => {
    const de = document.documentElement;
    const modal = document.querySelector(".zv-modal");
    return { seite: de.scrollWidth - de.clientWidth, modal: modal ? modal.scrollWidth - modal.clientWidth : 0 };
  });
  pruefe(u.seite <= 0 && u.modal <= 0, `${wo}: kein waagerechter Überlauf (Seite ${u.seite}, Fenster ${u.modal})`);
}
const bild = async (page, name, ganz = false) => ordner && page.screenshot({ path: `${ordner}/${name}.png`, fullPage: ganz });
// Die Akte ist selbst ein Seitenfenster: Escape wuerde sie mit schliessen.
const schliessen = async (page) => {
  await page.locator(".zv-modal").last().locator('button[aria-label="Schließen"]').first().click();
  await page.waitForTimeout(300);
};
const sichtbar = (page, sel) => page.locator(`${sel} >> visible=true`).count();

async function zurAkte(page, vorname) {
  await gehe(page, "Klienten");
  await page.locator(".zv-kl-karte", { hasText: vorname }).first().click();
  await page.waitForTimeout(800);
  await page.locator('[role="tab"], .zv-reiter button', { hasText: /^Akte$/ }).first().click();
  await page.waitForTimeout(800);
}

for (const [breite, design, theme, name] of [
  [1440, "classic", "hell", "rechner"],
  [1440, "modern", "dunkel", "rechner-modern"],
  [390, "classic", "hell", "handy"],
]) {
  const { context, page } = await fenster(breite, design, theme);

  // Rechte und Menue kommen nach dem Login nach: erst warten, bis der Weg
  // zur Admin-Konsole da ist, sonst greift konsoleBereich ins Leere.
  await page.waitForSelector('.zv-sidebar-foot button[title="Admin-Konsole"], .zv-tabbar-app', { state: "attached", timeout: 15000 });
  await page.waitForTimeout(1200);

  // ---- Typen & Listen -> Feste Kosten ----
  await konsoleBereich(page, "Typen & Listen");
  await page.locator(".zv-typen-nav-punkt", { hasText: "Feste Kosten" }).click();
  await page.waitForSelector('[data-pruefung="feste-kosten"]');
  await page.waitForTimeout(600);
  const zeilen = page.locator('[data-pruefung="feste-kosten-zeile"]');
  pruefe((await zeilen.count()) === 2, `${name}: zwei feste Kosten (${await zeilen.count()})`);
  const strom = await zeilen.filter({ hasText: "Stromgeld" }).innerText();
  pruefe(/30,00/.test(strom) && /32,50/.test(strom), `${name}: Stromgeld 30,00 € jetzt, 32,50 € angekündigt`);
  pruefe(/Haus am Park/.test(strom), `${name}: Haus am Park mit eigenem Betrag sichtbar`);
  const spar = await zeilen.filter({ hasText: "Spargeld" }).innerText();
  pruefe(/5,00 %/.test(spar) && /nur mit Auszahlungsregel/.test(spar), `${name}: Spargeld 5 %, nur mit Regel`);
  await ohneUeberlauf(page, `${name} Feste Kosten`);
  await bild(page, `${name}-1-feste-kosten`, true);

  await zeilen.filter({ hasText: "Stromgeld" }).locator("button", { hasText: "Betrag ändern" }).click();
  await page.waitForSelector(".zv-modal");
  pruefe((await page.locator(".zv-modal table tbody tr").count()) === 3, `${name}: drei Beträge in der Liste (Träger 2, Haus 1)`);
  await page.fill("#fk-neu-wert", "35");
  await page.waitForSelector('[data-pruefung="fk-vorschau"]', { timeout: 5000 }).catch(() => null);
  const vorschau = await page.locator('[data-pruefung="fk-vorschau"]').innerText().catch(() => "");
  pruefe(/Betrifft \d+ Klient/.test(vorschau), `${name}: Vorschau zeigt, wen es betrifft („${vorschau.slice(0, 60)}“)`);
  await ohneUeberlauf(page, `${name} Betrag ändern`);
  await bild(page, `${name}-2-betrag-aendern`);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);

  await zeilen.filter({ hasText: "Stromgeld" }).locator("button", { hasText: "Für wen" }).click();
  await page.waitForSelector(".zv-modal");
  pruefe((await page.locator('.zv-modal [role="radio"]').count()) === 3, `${name}: drei Wahlen „Gilt automatisch für“`);
  await page.locator('.zv-modal [role="radio"]', { hasText: "bestimmten Häusern" }).click();
  pruefe((await page.locator(".zv-modal .zv-fk-haeuser input[type=checkbox]").count()) >= 2, `${name}: Häuser zum Ankreuzen`);
  await ohneUeberlauf(page, `${name} Für wen`);
  await bild(page, `${name}-3-fuer-wen`);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);

  // ---- Akte Noah: Regel + feste Kosten ----
  // Die Admin-Konsole hat kein Hauptmenue: zurueck auf die Startseite.
  await page.goto(BASIS, { waitUntil: "load" });
  await page.waitForSelector(".zv-content", { timeout: 15000 });
  // Nach dem Neuladen ist der Gegenproben-Stil weg: noch einmal setzen.
  if (process.env.GEGENPROBE) await page.addStyleTag({ content: '[data-pruefung="feste-kosten-akte"]{display:none!important}' });
  await page.waitForTimeout(1200);
  await zurAkte(page, "Noah");
  const akte = page.locator('[data-pruefung="feste-kosten-akte"]');
  await akte.first().waitFor({ timeout: 8000 }).catch(() => null);
  pruefe((await sichtbar(page, '[data-pruefung="feste-kosten-akte"]')) === 1, `${name}: Akte zeigt die festen Kosten`);
  const akteText = await akte.innerText().catch(() => "");
  pruefe(/Stromgeld/.test(akteText) && /30,00/.test(akteText), `${name}: Akte Stromgeld 30,00 € (Standard des Trägers)`);
  pruefe(/Spargeld/.test(akteText) && /22,45/.test(akteText), `${name}: Akte Spargeld 22,45 € (5 % von 449,00 €)`);
  const regel = await page.locator('[data-pruefung="auszahlungsregel"]').innerText();
  pruefe(/396,55/.test(regel), `${name}: „Wird ausgezahlt“ 396,55 € (449 − 30 − 22,45)`);
  await akte.locator(".zv-kb-art-zeile", { hasText: "Stromgeld" }).scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => null);
  await ohneUeberlauf(page, `${name} Akte Noah`);
  await bild(page, `${name}-4-akte-noah`);
  // Ohne sichtbare Akte (Gegenprobe) gibt es nichts anzupassen -- dann zaehlt
  // die Pruefung als Fehler, statt das Skript an einem Klick abzubrechen.
  const anpassbar = (await sichtbar(page, '[data-pruefung="feste-kosten-akte"] button')) > 0;
  if (anpassbar) {
    await akte.locator("button", { hasText: "Anpassen" }).first().click();
    await page.waitForSelector(".zv-modal");
  }
  pruefe((await page.locator('.zv-modal').last().locator('.zv-kb-chips [role="radio"]').count()) === 3, `${name}: Anpassen bietet Standard / anderer Betrag / entfällt`);
  pruefe((await sichtbar(page, "#fk-person-grund")) === 1, `${name}: Grund-Feld bei „anderer Betrag“`);
  await ohneUeberlauf(page, `${name} Anpassen`);
  await bild(page, `${name}-5-anpassen`);
  if (anpassbar) await schliessen(page);
  await page.waitForTimeout(300);
  await page.locator('[data-pruefung="auszahlungsregel"] button', { hasText: "Neue Regel" }).click();
  await page.waitForSelector(".zv-modal");
  await page.waitForSelector('[data-pruefung="regel-feste-kosten"]', { timeout: 5000 }).catch(() => null);
  const regelFeste = await page.locator('[data-pruefung="regel-feste-kosten"]').innerText().catch(() => "");
  pruefe(/Stromgeld/.test(regelFeste) && /Spargeld/.test(regelFeste), `${name}: Regel-Formular rechnet die festen Kosten mit`);
  const rechnung = await page.locator(".zv-kb-regel-rechnung").innerText();
  pruefe(/449,00/.test(rechnung) && /25,00/.test(rechnung) && /401,55/.test(rechnung), `${name}: Rechnung nächster Monat mit 25,00 € Strom (Betrag von Haus am Park) („${rechnung.replace(/\s+/g, " ").slice(0, 70)}“)`);
  await ohneUeberlauf(page, `${name} Regel-Formular`);
  await bild(page, `${name}-6-regel-formular`);
  await schliessen(page);
  await page.waitForTimeout(300);

  // ---- Akte Emma: Stromgeld entfällt ----
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  await zurAkte(page, "Emma");
  const emma = await page.locator('[data-pruefung="feste-kosten-akte"]').innerText().catch(() => "");
  pruefe(/Entfällt: Eigener Stromzähler/.test(emma), `${name}: Emma Stromgeld „Entfällt: Eigener Stromzähler“`);
  await ohneUeberlauf(page, `${name} Akte Emma`);
  await context.close();
}

await browser.close();
console.log(`\n${messungen} Prüfungen, ${fehler.length} Fehler`);
if (messungen < 40) {
  console.error(`Zu wenig gemessen (${messungen} < 40).`);
  process.exit(1);
}
if (fehler.length) {
  for (const f of fehler) console.error("FEHLER:", f);
  process.exit(1);
}
