/**
 * Browserpruefung "Neue Klient:in in Abschnitten" (Konzept 13.12.2026, Stufe 2).
 * Misst statt anzusehen:
 *   - Dialog hat die Abschnitte Person, Zuständiges Amt, Wohnen, Betreuung;
 *   - die Zimmerauswahl zeigt nur Zimmer mit freiem Platz (P-1 ist belegt);
 *   - der Klartext nennt Name, Datum, Zimmer und Amt der Kostenübernahme;
 *   - nach „Anlegen“ hat die Klient:in laut Server Zimmer, Kostenübernahme
 *     ab Einzug, Bezugsbetreuer:in, Stunden und Auszahlung;
 *   - ohne Zimmer entsteht nur die Klient:in (keine Kostenübernahme);
 *   - kein waagerechter Überlauf (1440 px Modern dunkel, 390 px Classic hell).
 *
 * Voraussetzung: API + Dev-Server laufen, Träger aus seed-aemter.ts
 * (Haus am Park mit P-1 belegt, P-2 und P-3 frei). Das Skript ändert Daten.
 *
 * Nutzung: node scripts/klient-anlage-pruefung.mjs <slug> <leitungEmail> <passwort> [bildordner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, leitungEmail, passwort, bildordner] = process.argv;
if (!slug || !leitungEmail || !passwort) {
  console.error("Nutzung: node scripts/klient-anlage-pruefung.mjs <slug> <leitungEmail> <passwort> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
const ERWARTETE_MESSUNGEN = 14;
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
    const form = document.querySelector(".zv-klient-neu");
    if (!form) return false;
    const r = form.getBoundingClientRect();
    return form.scrollWidth > form.clientWidth || [...form.querySelectorAll("*")].some((k) => k.getBoundingClientRect().right > r.right + 0.5);
  });
const bild = async (page, name, fullPage = false) => bildordner && page.screenshot({ path: `${bildordner}/${name}.png`, fullPage });
const api = (page, pfad) =>
  page.evaluate(async (pfad) => {
    const r = await fetch(`/api${pfad}`, { headers: { Authorization: `Bearer ${localStorage.getItem("zimmerakte_token")}` } });
    return r.json();
  }, pfad);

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

async function zuKlienten(page) {
  const sidebar = page.locator('.zv-sidebar-nav button:has-text("Klienten")');
  if (await sidebar.first().isVisible().catch(() => false)) await sidebar.first().click();
  else {
    // Auf dem Handy klappt „Klienten“ ein Untermenü auf; der erste Eintrag ist die Liste.
    await page.locator('.zv-tabbar-app button:has-text("Klienten")').click();
    await page.waitForTimeout(300);
    for (const b of await page.locator('button:visible:text-is("Klienten")').all()) {
      if (!(await b.evaluate((e) => !!e.closest(".zv-tabbar-app")))) {
        await b.click();
        break;
      }
    }
  }
  await page.getByRole("button", { name: "Neuer Klient" }).waitFor();
}

async function amtWaehlen(dialog, name) {
  await dialog.locator("#kn-amt").click();
  await dialog.locator(".zv-amt-suche input").fill(name);
  await dialog.locator(".zv-amt-zeile", { hasText: name }).first().click();
}

try {
  const page = await anmelden({ width: 1440, height: 1000 }, "dark", "modern");
  await zuKlienten(page);
  await page.getByRole("button", { name: "Neuer Klient" }).click();
  const d = page.locator(".zv-modal");
  const abschnitte = await d.locator(".zv-klient-neu-abschnitt").allInnerTexts();
  pruefe(["Person", "Zuständiges Amt", "Wohnen", "Betreuung"].every((t) => abschnitte.some((a) => a.toLowerCase().includes(t.toLowerCase()))), `Abschnitte vorhanden: ${abschnitte.join(" | ")}`);

  const optionen = await d.locator("#kn-zimmer option").allInnerTexts();
  pruefe(!optionen.some((o) => o.includes("P-1")), "Belegtes Zimmer P-1 steht nicht zur Wahl");
  pruefe(optionen.some((o) => o.includes("P-2")) && optionen.some((o) => o.includes("P-3")), "Freie Zimmer P-2 und P-3 stehen zur Wahl");

  await d.locator("#kn-vorname").fill("Noah");
  await d.locator("#kn-nachname").fill("Becker");
  await d.locator("#kn-geburtsdatum").fill("03.05.2010");
  await amtWaehlen(d, "Jugendamt Köln");
  await d.locator("#kn-aktenzeichen").fill("51.2-2026-0412");
  await d.locator("#kn-sachbearbeitung").fill("Frau Peters");
  const p2 = (await d.locator("#kn-zimmer option", { hasText: "P-2" }).getAttribute("value")) ?? "";
  await d.locator("#kn-zimmer").selectOption(p2);
  await d.locator("#kn-bezug").selectOption({ label: "Tom Becker" });
  await d.locator("#kn-stunden").fill("5");
  await d.getByRole("button", { name: "Wöchentlich" }).click();
  await d.getByRole("button", { name: "Bar", exact: true }).click();
  const klartext = await d.locator("[data-testid=klient-neu-klartext]").innerText();
  pruefe(/Noah Becker/.test(klartext) && /Zimmer P-2/.test(klartext) && /Jugendamt Köln/.test(klartext), `Klartext nennt Name, Zimmer, Amt: „${klartext}“`);
  pruefe(!(await ueberlauf(page)), "1440 px Modern dunkel: Dialog ohne Überlauf");
  await bild(page, "anlage-1-dialog-modern-dunkel", true);

  await d.getByRole("button", { name: "Anlegen" }).click();
  await d.waitFor({ state: "detached" });
  const liste = await api(page, "/klienten");
  const noah = liste.find((k) => k.aktenzeichen === "51.2-2026-0412");
  pruefe(noah?.aktuellesZimmer?.nummer === "P-2", "Noah wohnt laut Server in P-2");
  const detail = await api(page, `/klienten/${noah.id}`);
  pruefe(detail.hzlRhythmus === "woechentlich", "HZL wöchentlich gespeichert");
  pruefe(detail.stammdaten?.betreuungsstunden === "5" && detail.stammdaten?.hzlAuszahlungsart === "bar" && detail.stammdaten?.jugendamtSachbearbeiter === "Frau Peters", "Stunden, Auszahlung, Sachbearbeiter:in gespeichert");
  pruefe(!!detail.stammdaten?.bezugsbetreuerId, "Bezugsbetreuer:in gespeichert");
  const ku = await api(page, `/kostenuebernahmen?klientId=${noah.id}`);
  pruefe(Array.isArray(ku) && ku.length === 1 && ku[0].von === noah.aktuellesZimmer.einzug && ku[0].amt === "Jugendamt Köln" && ku[0].bis === null, "Kostenübernahme ab Einzug, Ende offen, beim gewählten Amt");
  await page.locator("h2, h1", { hasText: "Noah Becker" }).first().waitFor({ timeout: 5000 }).catch(() => {});
  pruefe(await page.locator("h2, h1", { hasText: "Noah Becker" }).first().isVisible(), "Akte öffnet sich nach dem Anlegen");
  await page.close();

  // --- Handy, hell, Classic: ohne Zimmer -----------------------------------
  const handy = await anmelden({ width: 390, height: 844 }, "light", "classic");
  await zuKlienten(handy);
  await handy.getByRole("button", { name: "Neuer Klient" }).click();
  const h = handy.locator(".zv-modal");
  await h.locator("#kn-vorname").fill("Lina");
  await h.locator("#kn-nachname").fill("Ohnezimmer");
  await h.locator("#kn-geburtsdatum").fill("01.01.2009");
  await amtWaehlen(h, "Sozialamt Bonn");
  await h.locator("#kn-aktenzeichen").fill("SB-77");
  pruefe(/später zuweisen/.test(await h.locator("[data-testid=klient-neu-klartext]").innerText()), "Klartext ohne Zimmer: „später zuweisen“");
  pruefe(!(await ueberlauf(handy)), "390 px Classic hell: Dialog ohne Überlauf");
  await bild(handy, "anlage-2-handy-classic-hell", true);
  await h.getByRole("button", { name: "Anlegen" }).click();
  await h.waitFor({ state: "detached" });
  const lina = (await api(handy, "/klienten")).find((k) => k.aktenzeichen === "SB-77");
  const linaKu = await api(handy, `/kostenuebernahmen?klientId=${lina.id}`);
  pruefe(lina && lina.aktuellesZimmer === null && linaKu.length === 0, "Ohne Zimmer: nur die Klient:in, keine Kostenübernahme");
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
