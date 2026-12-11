/**
 * Browserpruefung "Aufgaben Stufe 1" (Migration 0096, Konzept Aufgaben nach
 * Regeln vom 05.12.2026). Misst statt anzusehen:
 *   - die Zahl am Menuepunkt ist genau eigene offene Aufgaben + Freigaben
 *     laut /aufgaben/zaehler, auch nach Uebernehmen und Erledigen;
 *   - Reiter Meine / Freigaben / Im Team / Erledigt; der Reiter Freigaben
 *     zaehlt so viele Karten, wie er zeigt;
 *   - "Prüfen" einer Kapazitaets-Freigabe fuehrt in die Belegung;
 *   - Uebernehmen aus dem Topf (frueher "Im Team") verschiebt die Aufgabe nach "Meine";
 *   - Kachel "Meine Aufgaben" auf Heute zeigt dieselben Zahlen;
 *   - Akte: Abschnitt "Offene Aufgaben" mit den Aufgaben zur Person;
 *   - kein waagerechter Ueberlauf (1440 px dunkel, 390 px hell), weder auf
 *     der Seite noch in einer Karte.
 *
 * Voraussetzung: API + Dev-Server laufen; ein Traeger mit einer Leitung, die
 * genau drei Freigaben offen hat (Storno, Spartopf, Kapazitaet, von jemand
 * anderem beantragt), und einer Mitarbeiterin in "Haus Linde" mit eigenen
 * Aufgaben, mindestens einer Team-Aufgabe ohne Zustaendige und einer
 * Klientin "Mara Sommer" mit zwei offenen Aufgaben. Das Skript aendert Daten.
 *
 * Nutzung: node scripts/aufgaben-zustaendige-pruefung.mjs <slug> <leitungEmail> <mitarbeiterEmail> <passwort> [bildordner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, leitungEmail, mitarbeiterEmail, passwort, bildordner] = process.argv;
if (!slug || !leitungEmail || !mitarbeiterEmail || !passwort) {
  console.error("Nutzung: node scripts/aufgaben-zustaendige-pruefung.mjs <slug> <leitungEmail> <mitarbeiterEmail> <passwort> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
// Ein Pruefskript, das nichts misst, muss fehlschlagen (CLAUDE.md).
const ERWARTETE_MESSUNGEN = 17;
const browser = await chromium.launch(process.env.CHROMIUM_PFAD ? { executablePath: process.env.CHROMIUM_PFAD } : {});
const fehler = [];
let messungen = 0;
function pruefe(bedingung, beschreibung) {
  messungen++;
  if (!bedingung) fehler.push(beschreibung);
  console.log(`${bedingung ? "OK  " : "FAIL"} ${beschreibung}`);
}
const ueberlauf = (page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth > document.documentElement.clientWidth ||
      [...document.querySelectorAll(".zv-info-karte .zv-liste-zelle")].some((z) => {
        const k = z.closest(".zv-info-karte").getBoundingClientRect();
        return [...z.querySelectorAll("*")].some((e) => e.getBoundingClientRect().right > k.right + 0.5);
      }),
  );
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

/** Zahl vom Server, mit dem Token der angemeldeten Seite geholt. */
const zaehlerVomServer = (page) =>
  page.evaluate(async () => {
    const token = localStorage.getItem("zimmerakte_token");
    const r = await fetch("/api/aufgaben/zaehler", { headers: { Authorization: `Bearer ${token}` } });
    return r.json();
  });

const menueZahlDesktop = async (page) => {
  const badge = page.locator(".zv-sidebar-gruppe-zeile button, nav button", { hasText: /^\s*Aufgaben/ }).first().locator(".zv-nav-badge");
  return (await badge.count()) ? Number(await badge.innerText()) : 0;
};

async function aufgabenSeite(page, mobil) {
  if (mobil) {
    await page.click('.zv-tabbar-app button:has-text("Mehr")');
    await page.locator("#zv-sammelmenue-panel button:visible", { hasText: /^\s*Aufgaben/ }).first().click();
  } else {
    await page.locator("button", { has: page.locator('.zv-sidebar-label:text-is("Aufgaben")') }).first().click();
  }
  await page.waitForSelector('[role="tab"]:has-text("Freigaben")');
}

// --- Leitung, breit, dunkel: Freigaben ---------------------------------------
{
  const page = await anmelden(leitungEmail, { width: 1440, height: 1000 }, "dark");
  await page.waitForTimeout(800);
  const z = await zaehlerVomServer(page);
  pruefe((await menueZahlDesktop(page)) === z.aufgaben + z.freigaben, `Menüzahl = Aufgaben ${z.aufgaben} + Freigaben ${z.freigaben}`);
  await aufgabenSeite(page, false);
  await page.getByRole("tab", { name: /Freigaben/ }).click();
  await page.waitForSelector(".zv-karten-liste .zv-info-karte");
  const karten = await page.locator(".zv-karten-liste .zv-info-karte").count();
  const reiterText = await page.getByRole("tab", { name: /Freigaben/ }).innerText();
  pruefe(karten === z.freigaben && karten >= 3 && reiterText.includes(String(karten)), `Reiter Freigaben zählt ${reiterText.replace(/\s+/g, " ")}, zeigt ${karten} Karten`);
  const arten = await page.locator(".zv-karten-liste .zv-info-karte .zv-pill").allInnerTexts();
  pruefe(["Storno", "Spartopf", "Kapazität"].every((a) => arten.includes(a)), `Arten: ${arten.join(", ")}`);
  pruefe(!(await ueberlauf(page)), "Freigaben 1440 px dunkel: kein Überlauf");
  await bild(page, "umgesetzt-1-freigaben-dunkel");
  await page.locator(".zv-info-karte", { hasText: "Kapazität" }).getByRole("button", { name: "Prüfen" }).click();
  await page.waitForTimeout(600);
  pruefe(!(await page.locator('[role="tab"]:has-text("Freigaben")').count()), "„Prüfen“ bei Kapazität verlässt die Aufgaben-Seite (Belegung)");
  await page.close();
}

// --- Mitarbeiterin, Handy, hell: Meine, Team, Heute, Akte ----------------------
{
  const page = await anmelden(mitarbeiterEmail, { width: 390, height: 844 }, "light");
  await page.waitForSelector(".zv-aufgaben-kachel-zahlen", { timeout: 10000 });
  const z0 = await zaehlerVomServer(page);
  const kachel = Object.fromEntries(
    await page.locator(".zv-aufgaben-kachel-zahlen > div").evaluateAll((divs) => divs.map((d) => [d.querySelector("dt").textContent, Number(d.querySelector("dd").textContent)])),
  );
  pruefe(kachel["Überfällig"] === z0.ueberfaellig && kachel["Heute"] === z0.heute && kachel["Freigaben"] === z0.freigaben, `Kachel Meine Aufgaben = Server (${JSON.stringify(kachel)})`);
  pruefe(!(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)), "Heute 390 px: kein Überlauf");
  await bild(page, "umgesetzt-2-heute-kachel-handy", false);

  await aufgabenSeite(page, true);
  await page.waitForSelector(".zv-info-karte");
  const meine = await page.locator(".zv-karten-liste .zv-info-karte").count();
  pruefe(meine >= z0.aufgaben, `Meine: ${meine} Karten, davon ${z0.aufgaben} mit eigener Zuständigkeit`);
  const gemeinsam = await page.locator(".zv-info-karte", { hasText: "Daueraufträge stoppen" }).innerText();
  pruefe(/Mara Sommer/.test(gemeinsam), "gemeinsame Aufgabe nennt die Klientin");
  pruefe(!(await ueberlauf(page)), "Meine 390 px: kein Überlauf");
  await bild(page, "umgesetzt-3-meine-handy");

  // Seit dem Topf (0101) steht, was niemand hat, im Reiter "Topf"; nach
  // dem Übernehmen bleibt die Karte dort unter "Heute übernommen".
  await page.getByRole("tab", { name: /^Topf/ }).click();
  const teamKarte = page.locator(".zv-info-karte", { hasText: "Heizkörper" });
  await teamKarte.waitFor();
  pruefe(!(await ueberlauf(page)), "Topf 390 px: kein Überlauf");
  await bild(page, "umgesetzt-4-team-handy");
  await teamKarte.getByRole("button", { name: "Übernehmen" }).click();
  await teamKarte.getByRole("button", { name: "Zurückgeben" }).waitFor();
  await page.waitForTimeout(400);
  const z1 = await zaehlerVomServer(page);
  pruefe(z1.aufgaben === z0.aufgaben + 1, `Übernehmen: eigene Aufgaben ${z0.aufgaben} → ${z1.aufgaben}`);
  await page.getByRole("tab", { name: /Meine/ }).click();
  await page.locator(".zv-info-karte", { hasText: "Heizkörper" }).waitFor();
  pruefe(true, "übernommene Aufgabe steht jetzt unter Meine");
  const reiterMeine = Number((await page.getByRole("tab", { name: /Meine/ }).innerText()).match(/\d+/)?.[0] ?? -1);
  pruefe(reiterMeine === z1.aufgaben, `Reiter Meine zählt ${reiterMeine} (Server ${z1.aufgaben}), ohne Neuladen`);

  await page.locator(".zv-info-karte", { hasText: "Heizkörper" }).getByRole("button", { name: "Erledigen" }).click();
  await page.locator(".zv-info-karte", { hasText: "Heizkörper" }).waitFor({ state: "detached" });
  await page.waitForTimeout(400);
  const z2 = await zaehlerVomServer(page);
  pruefe(z2.aufgaben === z0.aufgaben, `Erledigen: eigene Aufgaben zurück auf ${z2.aufgaben}`);
  await page.getByRole("tab", { name: "Erledigt" }).click();
  await page.locator(".zv-info-karte", { hasText: "Heizkörper" }).waitFor();
  pruefe(true, "erledigte Aufgabe steht unter Erledigt");
  await page.close();
}

// --- Akte, breit, hell, Stil Modern: Offene Aufgaben ---------------------------
{
  const page = await anmelden(mitarbeiterEmail, { width: 1440, height: 1000 }, "light", "modern");
  await page.locator("button", { has: page.locator('.zv-sidebar-label:text-is("Klienten")') }).first().click();
  await page.locator("text=Sommer").first().click();
  const abschnitt = page.locator(".zv-ueberblick-aufgaben");
  await abschnitt.waitFor({ timeout: 10000 });
  const zeilen = await abschnitt.locator("li.zv-aufgabe-kompakt").count();
  pruefe(zeilen === 2, `Akte Mara Sommer: ${zeilen} offene Aufgaben im Überblick`);
  await bild(page, "umgesetzt-5-akte-aufgaben-modern", false);
  await page.close();
}

await browser.close();
if (messungen < ERWARTETE_MESSUNGEN) {
  console.error(`Nur ${messungen} von ${ERWARTETE_MESSUNGEN} Messungen -- Skript misst zu wenig.`);
  process.exit(1);
}
if (fehler.length) {
  console.error(`\n${fehler.length} Fehler`);
  process.exit(1);
}
console.log(`\nAlle ${messungen} Prüfungen bestanden.`);
