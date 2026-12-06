/**
 * Browserpruefung "Aufgaben nach Regeln, Stufe 2" (Migration 0097). Misst:
 *   - Organisatorisch → Aufgabenregeln gibt es nur mit dem Recht (Leitung ja,
 *     Mitarbeiterin nein);
 *   - Vorlage oeffnet den Editor ausgefuellt, der Satz rechts sagt die Regel,
 *     Speichern legt sie AUSGESCHALTET an, der Schalter schaltet sie ein;
 *   - Akte: "Auszug geplant" eintragen legt sofort die Aufgaben an; die Karte
 *     zeigt, was hecaso von selbst macht; die Aufgabe steht mit Kennzeichen
 *     "Regel" und Schritten unter "Offene Aufgaben";
 *   - einen Schritt abhaken zaehlt hoch (Person und Zeit vom Server);
 *   - kein waagerechter Ueberlauf: Editor und Liste (1440 und 390 px), Akte,
 *     Aufgabenliste am Handy (dunkel).
 *
 * Voraussetzung: API + Dev-Server laufen; Traeger mit Leitung (Recht
 * aufgaben/regeln-verwalten), Mitarbeiterin, die Bezugsbetreuerin von
 * "Mara Sommer" ist; eine Einrichtungsleitung am Standort. Aendert Daten,
 * laeuft aber mehrfach (vorhandene Regeln werden wiederverwendet).
 *
 * Nutzung: node scripts/aufgaben-regeln-pruefung.mjs <slug> <leitungEmail> <mitarbeiterEmail> <passwort> [bildordner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, leitungEmail, mitarbeiterEmail, passwort, bildordner] = process.argv;
if (!slug || !leitungEmail || !mitarbeiterEmail || !passwort) {
  console.error("Nutzung: node scripts/aufgaben-regeln-pruefung.mjs <slug> <leitungEmail> <mitarbeiterEmail> <passwort> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
// Ein Pruefskript, das nichts misst, muss fehlschlagen (CLAUDE.md).
const ERWARTETE_MESSUNGEN = 18;
const browser = await chromium.launch(process.env.CHROMIUM_PFAD ? { executablePath: process.env.CHROMIUM_PFAD } : {});
const fehler = [];
let messungen = 0;
function pruefe(bedingung, beschreibung) {
  messungen++;
  if (!bedingung) fehler.push(beschreibung);
  console.log(`${bedingung ? "OK  " : "FAIL"} ${beschreibung}`);
}
/** Seite breiter als das Fenster, oder ein Kind ragt aus seiner Karte. */
const ueberlauf = (page, karten = ".zv-card, .zv-regel-karte, .zv-info-karte, .zv-ueberblick-auszug") =>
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

/** Regel aus Vorlage anlegen und einschalten -- oder die vorhandene nehmen. */
async function regelAusVorlage(page, name) {
  const vorhanden = page.locator(".zv-regel-karte", { hasText: name });
  if (await vorhanden.count()) {
    const schalter = vorhanden.locator('input[role="switch"]');
    if (!(await schalter.isChecked())) await schalter.click();
    return false;
  }
  await page.locator(".zv-regel-vorlage", { hasText: name }).click();
  await page.waitForSelector(".zv-regel-editor");
  await page.getByRole("button", { name: "Speichern" }).click();
  await page.locator(".zv-regel-editor-kopf .zv-schalter input").waitFor();
  await page.locator(".zv-regel-editor-kopf .zv-schalter input").click();
  await page.locator(".zv-schalter-mit-text", { hasText: "Aktiv" }).waitFor();
  await page.locator(".zv-regel-editor > .zv-link-btn").first().click();
  await page.waitForSelector(".zv-regel-liste");
  return true;
}

const plusTage = (n) => {
  const d = new Date(Date.now() + n * 86_400_000);
  return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`;
};

// --- Leitung, breit, hell: Editor und Liste --------------------------------------
{
  const page = await anmelden(leitungEmail, { width: 1440, height: 1000 }, "light");
  await regelnOeffnen(page, false);
  // Editor aus der Vorlage, nur ansehen und messen.
  await page.locator(".zv-regel-vorlage", { hasText: "Auszug: Daueraufträge stoppen" }).click();
  await page.waitForSelector(".zv-regel-editor");
  const satz = await page.locator(".zv-regel-satz").innerText();
  pruefe(
    satz.startsWith("1 Monat vor dem geplanten Auszug bekommen Bezugsbetreuer:in und Einrichtungsleitung gemeinsam die Aufgabe „Daueraufträge stoppen: Klient:in“"),
    `Satz: ${satz}`,
  );
  pruefe((await page.locator("#regel-schritte").inputValue()) === "Dauerauftrag Miete gekündigt", "Vorlage füllt die Schritte");
  // Erst messen, wenn der Probelauf geantwortet hat (nicht bei "Rechnet…").
  await page.waitForFunction(() => ![...document.querySelectorAll(".zv-regel-seite p.zv-sub")].some((p) => p.textContent === "Rechnet…"));
  const u1 = await ueberlauf(page);
  pruefe(!u1, `Editor 1440 px: kein Überlauf${u1 ? ` (${u1})` : ""}`);
  await bild(page, "stufe2-1-editor-classic-hell");
  await page.locator(".zv-regel-editor > .zv-link-btn").first().click();

  const neu1 = await regelAusVorlage(page, "Auszug vorbereiten");
  const neu2 = await regelAusVorlage(page, "Auszug: Daueraufträge stoppen");
  const karten = page.locator(".zv-regel-karte");
  pruefe((await karten.count()) >= 2, `Liste: ${await karten.count()} Regeln (neu angelegt: ${[neu1, neu2].filter(Boolean).length})`);
  const an = await page.locator(".zv-regel-karte", { hasText: "Daueraufträge" }).locator('input[role="switch"]').isChecked();
  pruefe(an, "Daueraufträge-Regel ist eingeschaltet");
  const u2 = await ueberlauf(page);
  pruefe(!u2, `Liste 1440 px: kein Überlauf${u2 ? ` (${u2})` : ""}`);
  await bild(page, "stufe2-2-liste-classic-hell");
  await page.close();
}

// --- Mitarbeiterin: kein Menüpunkt; Akte mit Auszug geplant ----------------------
{
  const page = await anmelden(mitarbeiterEmail, { width: 1440, height: 1000 }, "light", "modern");
  if (await page.locator(".zv-aktenlippe-lasche").count()) await page.locator(".zv-aktenlippe-lasche").click();
  pruefe((await page.locator("#zv-organisatorisch button", { hasText: "Aufgabenregeln" }).count()) === 0, "Mitarbeiterin sieht keinen Menüpunkt Aufgabenregeln");
  await page.locator("button", { has: page.locator('.zv-sidebar-label:text-is("Klienten")') }).first().click();
  await page.locator("text=Sommer").first().click();
  const karte = page.locator(".zv-ueberblick-auszug");
  await karte.waitFor({ timeout: 10000 });
  await karte.getByRole("button", { name: /Datum (eintragen|ändern)/ }).click();
  await page.locator("#auszug-geplant").fill(plusTage(20));
  await page.locator("#auszug-geplant").press("Tab");
  await karte.getByRole("button", { name: "Speichern" }).click();
  await karte.locator(".zv-auszug-plan li").first().waitFor({ timeout: 10000 });
  const plan = await karte.locator(".zv-auszug-plan li").allInnerTexts();
  pruefe(plan.length >= 2, `Akte: ${plan.length} Einträge unter „Das macht hecaso von selbst“`);
  pruefe(plan.some((p) => /Daueraufträge/.test(p) && /offen/.test(p) && /Gemeinsame Aufgabe/.test(p)), "Daueraufträge: offen, gemeinsame Aufgabe");
  const aufgabe = page.locator(".zv-ueberblick-aufgaben li", { hasText: "Daueraufträge stoppen: Mara Sommer" }).filter({ has: page.locator(".zv-aufgabe-regel") });
  await aufgabe.first().waitFor({ timeout: 10000 });
  pruefe((await aufgabe.count()) === 1, "Aufgabe aus der Regel steht mit Kennzeichen „Regel“ unter Offene Aufgaben");
  const summary = aufgabe.locator(".zv-aufgabe-schritte summary");
  const wartenAuf = (n) => page.waitForFunction((k) => {
    const s = [...document.querySelectorAll(".zv-ueberblick-aufgaben .zv-aufgabe-schritte summary")].map((x) => x.textContent);
    return s.some((t) => t.startsWith(`${k} von`));
  }, n);
  let [, vorher, gesamt] = (await summary.innerText()).match(/^(\d+) von (\d+)/).map(Number);
  // Ein früherer Lauf hat womöglich schon alles abgehakt: dann erst einen Haken
  // zurücknehmen, damit das Skript ohne frischen Seed wiederholbar bleibt.
  if (vorher === gesamt) {
    await aufgabe.locator('.zv-aufgabe-schritte input[type="checkbox"]:checked').last().uncheck();
    vorher -= 1;
    await wartenAuf(vorher);
  }
  const offen = aufgabe.locator('.zv-aufgabe-schritte input[type="checkbox"]:not(:checked)').first();
  await offen.check();
  await page.waitForFunction((n) => {
    const s = [...document.querySelectorAll(".zv-ueberblick-aufgaben .zv-aufgabe-schritte summary")].map((x) => x.textContent);
    return s.some((t) => t.startsWith(`${n} von`));
  }, vorher + 1);
  pruefe(true, `Schritt abgehakt: ${vorher} → ${vorher + 1} erledigt`);
  // Person und Zeit kommen mit der Antwort des Servers (der Haken selbst sofort).
  const person = await aufgabe.locator(".zv-aufgabe-schritte li .zv-sub-inline", { hasText: "Anna Berger" }).first().waitFor({ timeout: 5000 }).then(() => true, () => false);
  pruefe(person, "Haken nennt die Person");
  const u3 = await ueberlauf(page);
  pruefe(!u3, `Akte 1440 px Modern: kein Überlauf${u3 ? ` (${u3})` : ""}`);
  // Die Akte hat oben eine feste Kopfzeile: etwas Luft lassen, sonst liegt die
  // Überschrift „Auszug geplant“ darunter.
  await karte.evaluate((e) => {
    e.scrollIntoView({ block: "start" });
    let p = e.parentElement;
    while (p && p.scrollHeight <= p.clientHeight) p = p.parentElement;
    if (p) p.scrollTop -= 90;
  });
  await bild(page, "stufe2-3-akte-auszug-modern-hell", false);
  await page.close();
}

// --- Mitarbeiterin, Handy, dunkel: Aufgabenliste mit Schritten ---------------------
{
  const page = await anmelden(mitarbeiterEmail, { width: 390, height: 844 }, "dark");
  await page.click('.zv-tabbar-app button:has-text("Mehr")');
  await page.locator("#zv-sammelmenue-panel button:visible", { hasText: /^\s*Aufgaben/ }).first().click();
  const karte = page.locator(".zv-info-karte", { hasText: "Daueraufträge stoppen: Mara Sommer" }).filter({ has: page.locator(".zv-aufgabe-regel") });
  await karte.first().waitFor({ timeout: 10000 });
  pruefe((await karte.locator(".zv-aufgabe-schritte li").count()) === 3, "Handy: drei Schritte an der Aufgabe");
  const u4 = await ueberlauf(page);
  pruefe(!u4, `Aufgaben 390 px dunkel: kein Überlauf${u4 ? ` (${u4})` : ""}`);
  await karte.first().evaluate((e) => e.scrollIntoView({ block: "start" }));
  await bild(page, "stufe2-4-aufgaben-handy-dunkel", false);
  await page.close();
}

// --- Leitung, Handy, hell: Liste und Editor ---------------------------------------
{
  const page = await anmelden(leitungEmail, { width: 390, height: 844 }, "light", "modern");
  await regelnOeffnen(page, true);
  const u5 = await ueberlauf(page);
  pruefe(!u5, `Regelliste 390 px: kein Überlauf${u5 ? ` (${u5})` : ""}`);
  await page.locator(".zv-regel-karte", { hasText: "Daueraufträge" }).getByRole("button", { name: "Bearbeiten" }).click();
  await page.waitForSelector(".zv-regel-treffer li");
  const treffer = await page.locator(".zv-regel-treffer li", { hasText: "Mara Sommer" }).innerText();
  pruefe(/angelegt/.test(treffer), `Probelauf kennt den angelegten Fall: ${treffer.replace(/\s+/g, " ")}`);
  const u6 = await ueberlauf(page);
  pruefe(!u6, `Editor 390 px Modern: kein Überlauf${u6 ? ` (${u6})` : ""}`);
  await bild(page, "stufe2-5-editor-handy-modern");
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
