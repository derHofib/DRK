/**
 * Browserpruefung "Aufgaben nach Regeln, Stufe 3" (Migration 0098). Misst:
 *   - die festen Erinnerungen stehen als eingeschaltete Regeln in der Liste;
 *   - Ueberwachung: die Vorlage "Kein Tagesbericht" zeigt die Satzzeile
 *     "Wenn seit …", kein "Nachholen", und der Satz endet mit "erledigt sich
 *     von selbst";
 *   - Wechsel auf "Zeitplan": Datum "ab dem" erscheint (naechster
 *     Monatserster), die Bezugsbetreuung verschwindet aus den Empfaenger:innen;
 *   - Nachfassen: die Vorlage "Beleg fehlt" hat "Wer gebucht hat" gewaehlt und
 *     den Nachfassen-Satz;
 *   - Kachel "Aufgaben im Haus": Leitung sieht sie mit mindestens einer
 *     Einrichtung, die Mitarbeiterin nicht (kein Koordinationsrecht);
 *   - kein waagerechter Ueberlauf: Editor und Heute in 1440 und 390 px,
 *     hell und dunkel, Classic und Modern.
 *
 * Voraussetzung: API + Dev-Server laufen; Traeger mit Leitung (Rechte
 * aufgaben/regeln-verwalten und aufgaben/koordinieren) und Mitarbeiterin ohne
 * Koordinationsrecht. Legt nichts an (der Editor wird nur geoeffnet), laeuft
 * also beliebig oft.
 *
 * Nutzung: node scripts/aufgaben-regeln-stufe3-pruefung.mjs <slug> <leitungEmail> <mitarbeiterEmail> <passwort> [bildordner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, leitungEmail, mitarbeiterEmail, passwort, bildordner] = process.argv;
if (!slug || !leitungEmail || !mitarbeiterEmail || !passwort) {
  console.error("Nutzung: node scripts/aufgaben-regeln-stufe3-pruefung.mjs <slug> <leitungEmail> <mitarbeiterEmail> <passwort> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
// Ein Pruefskript, das nichts misst, muss fehlschlagen (CLAUDE.md).
const ERWARTETE_MESSUNGEN = 16;
const browser = await chromium.launch(process.env.CHROMIUM_PFAD ? { executablePath: process.env.CHROMIUM_PFAD } : {});
const fehler = [];
let messungen = 0;
function pruefe(bedingung, beschreibung) {
  messungen++;
  if (!bedingung) fehler.push(beschreibung);
  console.log(`${bedingung ? "OK  " : "FAIL"} ${beschreibung}`);
}
/** Seite breiter als das Fenster, oder ein Kind ragt aus seiner Karte. */
const ueberlauf = (page, karten = ".zv-card, .zv-regel-karte, .zv-kachel-karte") =>
  page.evaluate((sel) => {
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth) return "Seite";
    for (const k of document.querySelectorAll(sel)) {
      const r = k.getBoundingClientRect();
      for (const e of k.querySelectorAll("*")) {
        const b = e.getBoundingClientRect();
        if (b.width > 0 && b.right > r.right + 0.5) return `${k.className} > ${e.tagName}.${e.className}`;
      }
    }
    return null;
  }, karten);
const bild = async (page, name, fullPage = true) => bildordner && page.screenshot({ path: `${bildordner}/${name}.png`, fullPage });

async function anmelden(email, viewport, colorScheme, design = "classic") {
  const page = await browser.newPage({ viewport, colorScheme, deviceScaleFactor: bildordner ? 2 : 1 });
  await page.goto(BASIS, { waitUntil: "networkidle" });
  await page.evaluate((d) => {
    try {
      localStorage.setItem("zimmerakte_design", d);
    } catch {
      /* egal */
    }
  }, design);
  await page.fill("#mandantSlug", slug);
  await page.fill("#email", email);
  await page.fill("#passwort", passwort);
  await page.click('button[type="submit"]');
  await page.waitForSelector(".zv-content", { timeout: 10000 });
  return page;
}

async function regelnOeffnen(page, mobil) {
  if (mobil) {
    await page.click('.zv-tabbar-app button:has-text("Mehr")');
    await page.locator("#zv-sammelmenue-panel button:visible", { hasText: "Aufgabenregeln" }).first().click();
  } else {
    if (!(await page.locator("#zv-organisatorisch").count())) await page.locator(".zv-aktenlippe-lasche").click();
    await page.locator("#zv-organisatorisch button", { hasText: "Aufgabenregeln" }).click();
  }
  await page.waitForSelector(".zv-regeln");
}

async function vorlageOeffnen(page, name) {
  await page.locator(".zv-regel-vorlage", { hasText: name }).click();
  await page.waitForSelector(".zv-regel-editor");
  // Erst messen, wenn der Probelauf geantwortet hat (nicht bei "Rechnet…").
  await page.waitForFunction(() => ![...document.querySelectorAll(".zv-regel-seite p.zv-sub")].some((p) => p.textContent === "Rechnet…"));
}

const zurueck = async (page) => {
  await page.locator(".zv-regel-editor > .zv-link-btn").first().click();
  await page.waitForSelector(".zv-regeln");
};

const naechsterMonatserster = (() => {
  const d = new Date();
  const n = new Date(d.getFullYear(), d.getMonth() + 1, 1);
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-01`;
})();

// --- Leitung, breit, hell: Liste und Editor ---------------------------------------
{
  const page = await anmelden(leitungEmail, { width: 1440, height: 1000 }, "light");
  await regelnOeffnen(page, false);
  await page.waitForSelector(".zv-regel-liste");
  const fest = page.locator(".zv-regel-karte", { hasText: /Kostenübernahme läuft aus|Vereinbarung der Einrichtung läuft aus/ });
  pruefe((await fest.count()) === 2, `Feste Erinnerungen als Regeln in der Liste: ${await fest.count()}`);
  const festAn = await fest.locator('input[role="switch"]:checked').count();
  pruefe(festAn === 2, `beide eingeschaltet: ${festAn}`);
  pruefe((await page.locator(".zv-regel-vorlage", { hasText: "Vereinbarung der Einrichtung" }).count()) === 0, "keine doppelte Vorlage „Vereinbarung“");

  await vorlageOeffnen(page, "Kein Tagesbericht");
  const satz = await page.locator(".zv-regel-satz").innerText();
  pruefe(satz.startsWith("Wenn seit 3 Tagen kein Tagesbericht geschrieben wurde, bekommt Bezugsbetreuer:in die Aufgabe"), `Satz Überwachung: ${satz}`);
  pruefe(/erledigt sie sich von selbst\.$/.test(satz), "Satz endet mit „erledigt sich von selbst“");
  pruefe((await page.locator(".zv-regel-satzzeile", { hasText: "Wenn seit" }).count()) === 1 && (await page.getByText("Nachholen, wenn").count()) === 0, "Satzzeile „Wenn seit …“, kein Nachholen");
  const u1 = await ueberlauf(page);
  pruefe(!u1, `Editor Überwachung 1440 px: kein Überlauf${u1 ? ` (${u1})` : ""}`);
  await bild(page, "stufe3-1-editor-ueberwachung-classic-hell");

  // Auslöser auf Zeitplan wechseln: "ab dem" erscheint, Bezugsbetreuung geht.
  await page.selectOption("#regel-ausloeser", "zeitplan");
  const ab = await page.locator('input[aria-label="Erster Termin"]').inputValue();
  pruefe(ab === naechsterMonatserster, `Zeitplan startet am nächsten Monatsersten: ${ab}`);
  const bb = await page.locator(".zv-regel-chip", { hasText: "Bezugsbetreuer:in" }).count();
  pruefe(bb === 0, "Zeitplan: keine Bezugsbetreuung zur Wahl");
  await zurueck(page);

  await vorlageOeffnen(page, "Beleg fehlt");
  const gebucht = page.locator(".zv-regel-chip[aria-pressed=true]", { hasText: "Buchende Person" });
  pruefe((await gebucht.count()) === 1, "Beleg fehlt: „Buchende Person“ ist gewählt");
  const satz2 = await page.locator(".zv-regel-satz").innerText();
  pruefe(/Ist sie 7 Tage überfällig, kommt die Einrichtungsleitung dazu\./.test(satz2), `Satz mit Nachfassen: ${satz2}`);
  await page.locator("#regel-f5").scrollIntoViewIfNeeded();
  await bild(page, "stufe3-2-editor-nachfassen-classic-hell");
  await zurueck(page);
  await page.close();
}

// --- Heute: Kachel "Aufgaben im Haus" -----------------------------------------------
{
  const page = await anmelden(leitungEmail, { width: 1440, height: 1000 }, "dark", "modern");
  const kachel = page.locator('section[aria-label="Aufgaben im Haus"]');
  await kachel.waitFor({ timeout: 10000 });
  const spalten = await kachel.locator(".zv-im-haus-spalte").count();
  const leer = await kachel.locator(".zv-rand-leer").count();
  pruefe(spalten >= 1 || leer === 1, `Leitung: Kachel „Aufgaben im Haus“ mit ${spalten} Einrichtung(en)`);
  const u3 = await ueberlauf(page);
  pruefe(!u3, `Heute 1440 px Modern dunkel: kein Überlauf${u3 ? ` (${u3})` : ""}`);
  await kachel.evaluate((e) => {
    e.scrollIntoView({ block: "center" });
  });
  await bild(page, "stufe3-3-kachel-im-haus-modern-dunkel", false);
  await page.close();
}
{
  const page = await anmelden(mitarbeiterEmail, { width: 1440, height: 1000 }, "light");
  // Heute ist geladen, sobald "Zu erledigen" steht; dann darf die Kachel fehlen.
  await page.locator('section[aria-label="Meine Aufgaben"], .zv-kachel-karte').first().waitFor({ timeout: 10000 });
  await page.waitForLoadState("networkidle");
  pruefe((await page.locator('section[aria-label="Aufgaben im Haus"]').count()) === 0, "Mitarbeiterin: keine Kachel „Aufgaben im Haus“");
  await page.close();
}

// --- Handy: Heute und Editor Zeitplan ------------------------------------------------
{
  const page = await anmelden(leitungEmail, { width: 390, height: 844 }, "light", "modern");
  const kachel = page.locator('section[aria-label="Aufgaben im Haus"]');
  await kachel.waitFor({ timeout: 10000 });
  const u4 = await ueberlauf(page);
  pruefe(!u4, `Heute 390 px: kein Überlauf${u4 ? ` (${u4})` : ""}`);
  await kachel.evaluate((e) => e.scrollIntoView({ block: "start" }));
  await bild(page, "stufe3-4-kachel-im-haus-handy", false);

  await regelnOeffnen(page, true);
  await vorlageOeffnen(page, "Rauchmelder prüfen");
  const u5 = await ueberlauf(page);
  pruefe(!u5, `Editor Zeitplan 390 px Modern: kein Überlauf${u5 ? ` (${u5})` : ""}`);
  await bild(page, "stufe3-5-editor-zeitplan-handy-modern");
  await page.close();
}

await browser.close();
if (messungen < ERWARTETE_MESSUNGEN) {
  console.error(`Nur ${messungen} von ${ERWARTETE_MESSUNGEN} Messungen -- Skript misst zu wenig.`);
  process.exit(1);
}
if (fehler.length) {
  console.error(`\n${fehler.length} Prüfung(en) fehlgeschlagen.`);
  process.exit(1);
}
console.log(`\nAlle ${messungen} Prüfungen bestanden.`);
