/**
 * Browserpruefung "Aufgaben an Einrichtung, Raum und Zimmer; Uhrzeit und
 * Wiederholung" (Migration 0089). Misst statt anzusehen:
 *   - Steckbrief einer Einrichtung hat den Reiter "Aufgaben" mit Zaehler,
 *     gruppiert nach Ebene, ohne waagerechten Ueberlauf (1440 px, dunkel);
 *   - Anlegen ueber "Wo genau" (Gemeinschaftsraum) mit Uhrzeit und
 *     Wiederholung kommt im Reiter an, der Zaehler steigt;
 *   - "Meine Aufgaben" einer Mitarbeiterin (390 px, hell) zeigt die ihr
 *     zugewiesene Einrichtungs-Aufgabe mit Ortsangabe und Uhrzeit, ohne
 *     Ueberlauf; Erledigen einer woechentlichen Aufgabe legt genau eine
 *     neue mit spaeterem Datum an;
 *   - Heute-Ansicht nennt den Ort ("Haus Linde · Küche").
 *
 * Voraussetzung: API + Dev-Server laufen; ein Traeger mit "Haus Linde"
 * (Gemeinschaftsraum "Küche", Zimmer), einer Leitung und einer
 * Mitarbeiterin, die nur Haus Linde sieht. Offen sein muessen: eine
 * Einrichtungs-Aufgabe "Brandschutzbegehung …" mit Uhrzeit, der
 * Mitarbeiterin zugewiesen, und eine woechentliche Kuechen-Aufgabe
 * "Kühlschrank …", ebenfalls ihr zugewiesen. Das Skript aendert Daten.
 *
 * Nutzung: node scripts/aufgaben-orte-pruefung.mjs <slug> <leitungEmail> <mitarbeiterEmail> <passwort> [bildordner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
import { konsoleBereich } from "./konsole-weg.mjs";

const [, , slug, leitungEmail, mitarbeiterEmail, passwort, bildordner] = process.argv;
if (!slug || !leitungEmail || !mitarbeiterEmail || !passwort) {
  console.error("Nutzung: node scripts/aufgaben-orte-pruefung.mjs <slug> <leitungEmail> <mitarbeiterEmail> <passwort> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
// Ein Pruefskript, das nichts misst, muss fehlschlagen (CLAUDE.md).
const ERWARTETE_MESSUNGEN = 14;
const browser = await chromium.launch(process.env.CHROMIUM_PFAD ? { executablePath: process.env.CHROMIUM_PFAD } : {});
const fehler = [];
let messungen = 0;
function pruefe(bedingung, beschreibung) {
  messungen++;
  if (!bedingung) fehler.push(beschreibung);
  console.log(`${bedingung ? "OK  " : "FAIL"} ${beschreibung}`);
}
// Seite UND jede Aufgabenkarte: eine Karte kann Inhalt abschneiden, ohne
// dass die Seite breiter wird (so war "Jede Woche" bei 390 px abgeschnitten).
const ueberlauf = (page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth > document.documentElement.clientWidth ||
      [...document.querySelectorAll(".zv-info-karte .zv-liste-zelle")].some((z) => {
        const k = z.closest(".zv-info-karte").getBoundingClientRect();
        return [...z.querySelectorAll("*")].some((e) => e.getBoundingClientRect().right > k.right + 0.5);
      })
  );
const bild = async (page, name, fullPage = true) => bildordner && page.screenshot({ path: `${bildordner}/${name}.png`, fullPage });

async function anmelden(email, viewport, colorScheme) {
  const page = await browser.newPage({ viewport, colorScheme, deviceScaleFactor: bildordner ? 2 : 1 });
  await page.goto(BASIS, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    try {
      localStorage.setItem("zimmerakte_sidebar_organisatorisch_aufgeklappt", "1");
    } catch {
      /* egal */
    }
  });
  await page.fill("#mandantSlug", slug);
  await page.fill("#email", email);
  await page.fill("#passwort", passwort);
  await page.click('button[type="submit"]');
  await page.waitForSelector(".zv-content", { timeout: 10000 });
  return page;
}

async function reiterZaehler(page) {
  const text = (await page.getByRole("tab", { name: /Aufgaben/ }).innerText()).replace(/\s+/g, " ");
  return Number(text.match(/(\d+)/)?.[1] ?? 0);
}

// --- Leitung, breit, dunkel: Reiter in der Einrichtung ----------------------
{
  const page = await anmelden(leitungEmail, { width: 1440, height: 1000 }, "dark");
  await konsoleBereich(page, "Einrichtungen");
  await page.locator(".zv-standorte-liste .zv-info-karte", { hasText: "Haus Linde" }).first().click();
  await page.waitForSelector(".zv-steckbrief .zv-akte-kopf");
  await page.waitForFunction(() => /Aufgaben\s*\d/.test(document.querySelector('[role="tablist"]')?.textContent ?? ""));
  const vorher = await reiterZaehler(page);
  pruefe(vorher >= 3, `Reiter "Aufgaben" zählt offene Aufgaben (${vorher})`);
  await page.getByRole("tab", { name: /Aufgaben/ }).click();
  await page.waitForSelector(".zv-standort-aufgaben-gruppe");
  // textContent statt innerText: die Ueberschrift steht per CSS in Versalien.
  const gruppen = await page.locator(".zv-standort-aufgaben-gruppe h4").allTextContents();
  pruefe(
    ["Ganze Einrichtung", "Gemeinschaftsräume", "Zimmer und Wohnungen"].every((g) => gruppen.some((t) => t.startsWith(g))),
    `drei Ebenen als Gruppen: ${gruppen.join(" | ")}`
  );
  pruefe(!(await ueberlauf(page)), "Reiter Aufgaben 1440 px: kein waagerechter Überlauf");
  await bild(page, "umgesetzt-1-einrichtung-aufgaben-dunkel");

  await page.click('.zv-standort-aufgaben button:has-text("Neue Aufgabe")');
  const neuerTitel = `Vorräte prüfen ${Date.now() % 100000}`;
  await page.fill("#aufgabe-titel", neuerTitel);
  await page.waitForFunction(() => (document.querySelector("#aufgabe-ort")?.querySelectorAll("option").length ?? 0) > 2);
  const kueche = await page.locator('#aufgabe-ort option:has-text("Küche")').getAttribute("value");
  await page.selectOption("#aufgabe-ort", kueche);
  const heute = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date());
  const [j, m, t] = heute.split("-");
  await page.fill("#aufgabe-faelligkeit", `${t}.${m}.${j}`);
  await page.press("#aufgabe-faelligkeit", "Tab");
  await page.waitForFunction(() => !document.querySelector("#aufgabe-uhrzeit")?.hasAttribute("disabled"));
  await page.fill("#aufgabe-uhrzeit", "18:00");
  await page.selectOption("#aufgabe-wiederholung", "woechentlich");
  pruefe(await page.locator("#aufgabe-intervall").isVisible(), "Intervall-Feld erscheint mit Wiederholung");
  await bild(page, "umgesetzt-2-neue-aufgabe-dunkel", false);
  await page.click('.zv-modal button[type="submit"]');
  await page.waitForSelector(".zv-modal", { state: "detached" });
  const neueZeile = page.locator(".zv-info-karte", { hasText: neuerTitel });
  await neueZeile.waitFor();
  const neuText = await neueZeile.innerText();
  pruefe(/Küche/.test(neuText) && /18:00/.test(neuText) && /Jede Woche/.test(neuText), "neue Aufgabe zeigt Küche, 18:00 und \"Jede Woche\"");
  await page.waitForFunction((v) => {
    const t = document.querySelector('[role="tablist"]')?.textContent ?? "";
    return new RegExp(`Aufgaben\\s*${v + 1}`).test(t);
  }, vorher);
  pruefe((await reiterZaehler(page)) === vorher + 1, "Zähler am Reiter steigt um eins");
  void heute;
  await page.close();
}

// --- Mitarbeiterin, Handy, hell: Meine Aufgaben -----------------------------
{
  const page = await anmelden(mitarbeiterEmail, { width: 390, height: 844 }, "light");
  // Heute-Ansicht zuerst: sie ist die Startseite.
  await page.waitForSelector("text=Brandschutzbegehung", { timeout: 10000 });
  const heuteText = await page.locator(".zv-content").innerText();
  pruefe(/Haus Linde · Küche/.test(heuteText), "Heute-Ansicht nennt den Ort \"Haus Linde · Küche\"");

  // Auf dem Handy liegt "Aufgaben" unter "Mehr" in der unteren Leiste.
  await page.click('.zv-tabbar-app button:has-text("Mehr")');
  await page.locator("#zv-sammelmenue-panel button:visible", { hasText: /^\s*Aufgaben/ }).first().click();
  await page.waitForSelector(".zv-info-karte");
  const brandschutz = page.locator(".zv-info-karte", { hasText: "Brandschutzbegehung" });
  pruefe((await brandschutz.count()) === 1, "zugewiesene Einrichtungs-Aufgabe steht in Meine Aufgaben");
  const bText = await brandschutz.innerText();
  pruefe(/Haus Linde/.test(bText) && /10:00 Uhr/.test(bText), "mit Ort und Uhrzeit");
  pruefe(!(await ueberlauf(page)), "Meine Aufgaben 390 px: kein waagerechter Überlauf");
  await bild(page, "umgesetzt-3-meine-aufgaben-handy-hell");

  const kuehl = page.locator(".zv-info-karte", { hasText: "Kühlschrank" });
  pruefe((await kuehl.locator(".zv-aufgabe-wiederholung").innerText()).includes("Jede Woche"), "wöchentliche Aufgabe zeigt \"Jede Woche\"");
  const vorherText = await kuehl.innerText();
  await kuehl.getByRole("button", { name: "Erledigen" }).click();
  await page.waitForFunction((alt) => {
    const k = [...document.querySelectorAll(".zv-info-karte")].filter((e) => e.textContent?.includes("Kühlschrank"));
    return k.length === 1 && k[0].innerText !== alt;
  }, vorherText);
  const nachher = page.locator(".zv-info-karte", { hasText: "Kühlschrank" });
  pruefe((await nachher.count()) === 1, "nach Erledigen genau eine Kühlschrank-Aufgabe");
  pruefe(/fällig am/.test(await nachher.innerText()), "die neue hat einen späteren Termin");
  pruefe(!(await ueberlauf(page)), "nach Erledigen kein Überlauf");
  await page.close();
}

await browser.close();
if (messungen < ERWARTETE_MESSUNGEN) {
  console.error(`Nur ${messungen} von ${ERWARTETE_MESSUNGEN} Messungen -- Skript misst nicht, was es soll.`);
  process.exit(1);
}
if (fehler.length > 0) {
  console.error(`\n${fehler.length} Fehler`);
  process.exit(1);
}
console.log(`\nAlle ${messungen} Messungen in Ordnung.`);
