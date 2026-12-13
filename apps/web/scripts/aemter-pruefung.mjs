/**
 * Browserpruefung "Ämterliste" (Migration 0102, Konzept vom 13.12.2026).
 * Misst statt anzusehen:
 *   - „Neue Klient:in“: das Amt ist ein Auswahlfeld, kein Freitext; die Suche
 *     „jugendamt koeln“ findet „Jugendamt Köln“ unter „Passt wahrscheinlich“
 *     und bietet KEIN „Neu“ an (gleiche Schreibweise);
 *   - „Neu: Jugendamt Kölm“ fragt nach, ob „Jugendamt Köln“ gemeint ist;
 *     „… nehmen“ übernimmt es; die angelegte Klient:in hat genau diese amt_id;
 *   - ein wirklich neues Amt („Jugendamt Bonn“) entsteht einmal und steht
 *     danach in der Liste;
 *   - Typen & Listen → Ämter: „vermutlich dasselbe Amt“ zeigt die Paare,
 *     Zusammenführen senkt die Zahl der Ämter um 1 und hängt die
 *     Klient:innen um; die alte Bezeichnung bleibt als Schreibweise;
 *   - Stammdaten: Amt ändern schreibt einen Verlaufseintrag;
 *   - kein waagerechter Überlauf (1440 px dunkel Modern, 390 px hell Classic).
 *
 * Voraussetzung: API + Dev-Server laufen, Träger aus seed-aemter.ts
 * (Schreibvarianten von „Jugendamt Köln“, „JA Köln“, „Jugendamt Koln“).
 * Das Skript ändert Daten.
 *
 * Nutzung: node scripts/aemter-pruefung.mjs <slug> <leitungEmail> <passwort> [bildordner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, leitungEmail, passwort, bildordner] = process.argv;
if (!slug || !leitungEmail || !passwort) {
  console.error("Nutzung: node scripts/aemter-pruefung.mjs <slug> <leitungEmail> <passwort> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
// Ein Pruefskript, das nichts misst, muss fehlschlagen (CLAUDE.md).
const ERWARTETE_MESSUNGEN = 21;
const browser = await chromium.launch(process.env.CHROMIUM_PFAD ? { executablePath: process.env.CHROMIUM_PFAD } : {});
const fehler = [];
let messungen = 0;
function pruefe(bedingung, beschreibung) {
  messungen++;
  if (!bedingung) fehler.push(beschreibung);
  console.log(`${bedingung ? "OK  " : "FAIL"} ${beschreibung}`);
}
const ueberlauf = (page) =>
  page.evaluate(() => {
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth) return true;
    // Auch innerhalb von Modals: nichts ragt über den Rand seines Dialogs.
    return [...document.querySelectorAll(".zv-amt-auswahl, .zv-aemter-paar, .zv-typen-liste .zv-info-karte")].some((el) => {
      const r = el.getBoundingClientRect();
      return [...el.querySelectorAll("*")].some((k) => k.getBoundingClientRect().right > r.right + 0.5);
    });
  });
const bild = async (page, name, fullPage = false) => bildordner && page.screenshot({ path: `${bildordner}/${name}.png`, fullPage });
const api = (page, pfad, methode = "GET", body) =>
  page.evaluate(
    async ({ pfad, methode, body }) => {
      const r = await fetch(`/api${pfad}`, {
        method: methode,
        headers: { Authorization: `Bearer ${localStorage.getItem("zimmerakte_token")}`, "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: r.status, body: await r.json().catch(() => null) };
    },
    { pfad, methode, body },
  );

async function anmelden(viewport, colorScheme, design) {
  const page = await browser.newPage({ viewport, colorScheme, deviceScaleFactor: bildordner ? 2 : 1 });
  await page.goto(BASIS, { waitUntil: "networkidle" });
  await page.evaluate((d) => localStorage.setItem("zimmerakte_design", d), design);
  await page.fill("#mandantSlug", slug);
  await page.fill("#email", leitungEmail);
  await page.fill("#passwort", passwort);
  await page.click('button[type="submit"]');
  await page.waitForSelector(".zv-content", { timeout: 10000 });
  return page;
}

async function zu(page, label) {
  const sidebar = page.locator(`.zv-sidebar-nav button:has-text("${label}")`);
  const tabbar = page.locator(`.zv-tabbar-app button:has-text("${label}")`);
  if (await sidebar.first().isVisible().catch(() => false)) await sidebar.first().click();
  else if (await tabbar.first().isVisible().catch(() => false)) {
    // Auf dem Handy klappt „Klienten“ ein Untermenü (Klienten/Anwärter/Archiv) auf.
    await tabbar.first().click();
    const unter = page.locator(`button:visible:text-is("${label}")`).filter({ hasNot: page.locator(".zv-tabbar-app *") });
    await page.waitForTimeout(300);
    for (const b of await unter.all()) if (!(await b.evaluate((e) => !!e.closest(".zv-tabbar-app")))) { await b.click(); break; }
  }
  else {
    await page.click('.zv-tabbar-app button:has-text("Mehr")');
    await page.waitForSelector("#zv-sammelmenue-panel");
    await page.click(`#zv-sammelmenue-panel button:has-text("${label}")`);
  }
  await page.waitForSelector(`h2:has-text('${label}')`, { state: "attached" });
}

async function zuAemtern(page) {
  if (page.viewportSize().width > 900) {
    const lasche = page.locator(".zv-aktenlippe-lasche");
    await lasche.waitFor({ timeout: 10000 });
    if ((await lasche.getAttribute("aria-expanded")) === "false") await lasche.click();
    await page.locator("#zv-organisatorisch button:has-text('Typen & Listen')").click();
  } else {
    await page.click('.zv-tabbar-app button:has-text("Mehr")');
    await page.waitForSelector("#zv-sammelmenue-panel");
    await page.click('#zv-sammelmenue-panel button:has-text("Typen & Listen")');
  }
  await page.waitForSelector("h2:has-text('Typen & Listen')");
  await page.locator(".zv-typen-nav-punkt", { hasText: "Ämter" }).click();
  await page.waitForSelector("[data-testid=amt]");
}

try {
  // --- Rechner, dunkel, Modern: Neue Klient:in -----------------------------
  const page = await anmelden({ width: 1440, height: 1000 }, "dark", "modern");
  const vorher = (await api(page, "/aemter")).body;
  const koeln = vorher.find((a) => a.bezeichnung === "Jugendamt Köln");
  pruefe(!!koeln, "Seed: „Jugendamt Köln“ existiert");

  await zu(page, "Klienten");
  await page.getByRole("button", { name: "Neuer Klient" }).click();
  const dialog = page.locator(".zv-modal");
  pruefe((await dialog.locator('input[name="amt"]').count()) === 0, "Kein Freitextfeld „amt“ mehr im Dialog");
  await dialog.locator('input[name="vorname"]').fill("Ida");
  await dialog.locator('input[name="nachname"]').fill("Probe");
  await dialog.locator("#klient-neu-geburtsdatum").fill("01.02.2006");
  await dialog.locator('input[name="aktenzeichen"]').fill("BT-2026-099");
  await dialog.locator("#klient-neu-amt").click();
  await dialog.locator(".zv-amt-suche input").fill("jugendamt koeln");
  const gruppe = dialog.locator(".zv-amt-gruppe", { has: page.locator(".zv-amt-gruppe-titel", { hasText: "Passt wahrscheinlich" }) });
  pruefe((await gruppe.locator(".zv-amt-zeile", { hasText: "Jugendamt Köln" }).count()) === 1, "Suche „jugendamt koeln“ → „Jugendamt Köln“ unter „Passt wahrscheinlich“");
  pruefe((await dialog.locator(".zv-amt-zeile.neu").count()) === 0, "Bei gleicher Schreibweise kein „Neu“");
  await bild(page, "aemter-1-suche-modern-dunkel");

  await dialog.locator(".zv-amt-suche input").fill("Jugendamt Kölm");
  await dialog.locator(".zv-amt-zeile.neu").click();
  await dialog.locator(".zv-amt-warnung").waitFor();
  pruefe((await dialog.locator(".zv-amt-warnung").innerText()).includes("Jugendamt Köln"), "„Neu: Jugendamt Kölm“ fragt nach „Jugendamt Köln“");
  pruefe(await dialog.getByRole("button", { name: "Amt anlegen" }).isDisabled(), "Anlegen gesperrt, solange die Nachfrage offen ist");
  pruefe(!(await ueberlauf(page)), "1440 px Modern dunkel: kein Überlauf mit Nachfrage");
  await bild(page, "aemter-2-nachfrage-modern-dunkel");
  await dialog.getByRole("button", { name: /Jugendamt Köln nehmen/ }).click();
  pruefe((await dialog.locator("#klient-neu-amt").innerText()).includes("Jugendamt Köln"), "„nehmen“ setzt das vorhandene Amt");
  await dialog.getByRole("button", { name: "Anlegen" }).click();
  await dialog.waitFor({ state: "detached" });
  const klienten = (await api(page, "/klienten")).body;
  const ida = klienten.find((k) => k.aktenzeichen === "BT-2026-099");
  pruefe(ida?.amtId === koeln.id, "Angelegte Klient:in hat die amt_id von „Jugendamt Köln“");
  pruefe((await api(page, "/aemter")).body.length === vorher.length, "Kein zusätzliches Amt durch die Nachfrage");

  // --- Typen & Listen → Ämter: Doppelungen zusammenführen -----------------
  await zuAemtern(page);
  const paare = page.locator("[data-testid=amt-doppelung]");
  const anzahlPaare = await paare.count();
  pruefe(anzahlPaare >= 2, `Mindestens 2 vermutliche Doppelungen (JA Köln, Jugendamt Koln): ${anzahlPaare}`);
  pruefe(!(await ueberlauf(page)), "1440 px Modern dunkel: Ämterliste ohne Überlauf");
  await bild(page, "aemter-3-liste-modern-dunkel", true);
  const jaPaar = paare.filter({ hasText: "JA Köln" }).first();
  await jaPaar.getByRole("button", { name: "Zusammenführen" }).click();
  const zDialog = page.locator(".zv-modal");
  pruefe(await zDialog.getByRole("radio", { name: /Jugendamt Köln/ }).isChecked(), "Vorschlag: das Amt mit mehr Klient:innen bleibt");
  await bild(page, "aemter-4-zusammenfuehren-modern-dunkel");
  await zDialog.getByRole("button", { name: /zusammenführen/ }).click();
  await zDialog.waitFor({ state: "detached" });
  const nachher = (await api(page, "/aemter")).body;
  pruefe(nachher.length === vorher.length - 1, `Ein Amt weniger nach dem Zusammenführen (${vorher.length} → ${nachher.length})`);
  const koelnNeu = nachher.find((a) => a.id === koeln.id);
  pruefe(koelnNeu.schreibweisen.includes("JA Köln"), "„JA Köln“ bleibt als frühere Schreibweise");
  pruefe(koelnNeu.anzahlKlienten === koeln.anzahlKlienten + 2, `Klient:innen umgehängt (${koeln.anzahlKlienten} + Ida + JA → ${koelnNeu.anzahlKlienten})`);
  await page.close();

  // --- Handy, hell, Classic: Neues Amt und Stammdaten ----------------------
  const handy = await anmelden({ width: 390, height: 844 }, "light", "classic");
  await zu(handy, "Klienten");
  await handy.getByRole("button", { name: "Neuer Klient" }).click();
  const hd = handy.locator(".zv-modal");
  await hd.locator("#klient-neu-amt").click();
  await hd.locator(".zv-amt-suche input").fill("Köln");
  pruefe(!(await ueberlauf(handy)), "390 px Classic hell: Auswahlliste ohne Überlauf");
  await bild(handy, "aemter-5-handy-suche-classic-hell");
  await hd.locator(".zv-amt-suche input").fill("Jugendamt Bonn");
  await hd.locator(".zv-amt-zeile.neu").click();
  await hd.getByRole("button", { name: "Amt anlegen" }).waitFor();
  // „Jugendamt Koln“ (Tippfehler, noch nicht zusammengeführt) ist nur einen
  // Buchstaben entfernt -- die Nachfrage kommt also, „Trotzdem“ gibt frei.
  await hd.locator(".zv-amt-warnung").waitFor();
  pruefe(await hd.getByRole("button", { name: "Amt anlegen" }).isDisabled(), "Ähnliches Amt: Anlegen erst nach „Trotzdem neu anlegen“");
  await hd.getByRole("button", { name: "Trotzdem neu anlegen" }).click();
  await handy.waitForFunction(() => !document.querySelector(".zv-amt-neu button.zv-btn:disabled"));
  pruefe((await hd.locator("select").first().inputValue()) === "jugendamt", "Art aus dem Namen vermutet: Jugendamt");
  pruefe(!(await ueberlauf(handy)), "390 px Classic hell: „Neues Amt“ ohne Überlauf");
  await bild(handy, "aemter-6-handy-neu-classic-hell");
  await hd.getByRole("button", { name: "Amt anlegen" }).click();
  await handy.waitForFunction(() => document.querySelector("#klient-neu-amt")?.textContent?.includes("Jugendamt Bonn"));
  const mitBonn = (await api(handy, "/aemter")).body;
  pruefe(mitBonn.filter((a) => a.bezeichnung === "Jugendamt Bonn").length === 1, "„Jugendamt Bonn“ genau einmal angelegt");

  // Stammdaten: Amt nachträglich ändern -> Verlauf
  const aenderung = await api(handy, `/klienten/${ida.id}/zuordnung`, "PATCH", { amtId: mitBonn.find((a) => a.bezeichnung === "Jugendamt Bonn").id });
  const verlauf = (await api(handy, `/klienten/${ida.id}/verlauf?von=2000-01-01&bis=2100-01-01`)).body;
  const eintraege = Array.isArray(verlauf) ? verlauf : (verlauf?.zeilen ?? []);
  pruefe(aenderung.status === 200 && eintraege.some((e) => e.titel === "Zuständiges Amt geändert"), "Amt ändern schreibt „Zuständiges Amt geändert“ in den Verlauf");
} catch (e) {
  fehler.push(`Abbruch: ${e.message}`);
  console.error(e);
} finally {
  await browser.close();
}

if (messungen < ERWARTETE_MESSUNGEN) fehler.push(`Nur ${messungen} von ${ERWARTETE_MESSUNGEN} Messungen`);
console.log(`\n${messungen} Messungen, ${fehler.length} Fehler`);
if (fehler.length) {
  for (const f of fehler) console.log(` - ${f}`);
  process.exit(1);
}
