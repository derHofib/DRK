/**
 * Browserpruefung "Aufnahme-Vorlagen" (Migration 0103, Konzept 13.12.2026 Stufe 3).
 * Misst statt anzusehen:
 *   - Typen & Listen → Aufnahme-Vorlagen: Vorlage im Editor anlegen, sie steht
 *     danach mit Einrichtung in der Liste;
 *   - Dialog „Neuer Klient“: Vorlagen-Zeile mit „Ohne Vorlage“; die Vorlage
 *     setzt Amt, Zimmer, Stunden, HZL, Auszahlung (je „aus Vorlage“) und zeigt
 *     die Zusatzfelder; „Ohne Vorlage“ nimmt die Vorbelegung zurück;
 *   - nach dem Anlegen: Zusatzfelder in den Stammdaten, Formular als Entwurf;
 *   - kein waagerechter Überlauf (1440 px Modern hell, 390 px Classic dunkel).
 *
 * Voraussetzung: API + Dev-Server laufen, Träger aus seed-aemter.ts (frisch,
 * ohne Vorlagen). Das Skript legt per API ein Formular „Aufnahmebogen“ an
 * und ändert Daten.
 *
 * Nutzung: node scripts/aufnahme-vorlagen-pruefung.mjs <slug> <leitungEmail> <passwort> [bildordner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, leitungEmail, passwort, bildordner] = process.argv;
if (!slug || !leitungEmail || !passwort) {
  console.error("Nutzung: node scripts/aufnahme-vorlagen-pruefung.mjs <slug> <leitungEmail> <passwort> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
const ERWARTETE_MESSUNGEN = 13;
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
    return [...form.querySelectorAll("*")].some((k) => k.getBoundingClientRect().right > r.right + 0.5);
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
      return r.json().catch(() => null);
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

async function zuKlienten(page) {
  const sidebar = page.locator('.zv-sidebar-nav button:has-text("Klienten")');
  if (await sidebar.first().isVisible().catch(() => false)) await sidebar.first().click();
  else {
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

try {
  const page = await anmelden({ width: 1440, height: 1000 }, "light", "modern");
  // Formular per API: der Formular-Editor hat eigene Prüfskripte.
  const f = await api(page, "/formulare", "POST", { name: "Aufnahmebogen" });
  await api(page, `/formulare/${f.id}/entwurf`, "PUT", { definition: { bausteine: [{ typ: "kurztext", schluessel: "anlass", beschriftung: "Anlass", pflicht: false }] } });
  await api(page, `/formulare/${f.id}/veroeffentlichen`, "POST");

  // --- Typen & Listen → Aufnahme-Vorlagen ----------------------------------
  const lasche = page.locator(".zv-aktenlippe-lasche");
  await lasche.waitFor({ timeout: 10000 });
  if ((await lasche.getAttribute("aria-expanded")) === "false") await lasche.click();
  await page.locator("#zv-organisatorisch button:has-text('Typen & Listen')").click();
  await page.locator(".zv-typen-nav-punkt", { hasText: "Aufnahme-Vorlagen" }).click();
  await page.waitForSelector(".zv-typen-inhalt h3:has-text('Aufnahme-Vorlagen')");
  await page.getByRole("button", { name: "Neue Vorlage" }).click();
  const ed = page.locator(".zv-modal");
  await ed.locator("#kv-bezeichnung").fill("Jugendwohngruppe");
  await ed.locator("#kv-standort").selectOption({ label: "Haus am Park" });
  await ed.locator("#kv-stunden").fill("5");
  await ed.locator("#kv-amt").click();
  await ed.locator(".zv-amt-suche input").fill("Jugendamt Köln");
  await ed.locator(".zv-amt-zeile", { hasText: "Jugendamt Köln" }).first().click();
  await ed.locator("#kv-hzl").selectOption("woechentlich");
  await ed.locator("#kv-auszahlung").selectOption("bar");
  await ed.getByLabel("Sorgeberechtigt", { exact: true }).check();
  await ed.getByLabel("Schule", { exact: true }).check();
  await ed.getByLabel("Aufnahmebogen").check();
  await bild(page, "vorlagen-1-editor-modern-hell", true);
  await ed.getByRole("button", { name: "Vorlage anlegen" }).click();
  await ed.waitFor({ state: "detached" });
  const zeile = page.locator("[data-testid=aufnahme-vorlage]");
  pruefe((await zeile.count()) === 1 && /Haus am Park/.test(await zeile.innerText()), "Vorlage steht mit Einrichtung in der Liste");

  // --- Dialog „Neuer Klient“ mit Vorlage ---------------------------------
  await zuKlienten(page);
  await page.getByRole("button", { name: "Neuer Klient" }).click();
  const d = page.locator(".zv-modal");
  await d.locator(".zv-vorlage-chip").first().waitFor();
  const chips = await d.locator(".zv-vorlage-chip").allInnerTexts();
  pruefe(chips.length === 2 && chips[0].includes("Ohne Vorlage"), `Vorlagen-Zeile: ${chips.join(" | ")}`);
  await d.locator(".zv-vorlage-chip", { hasText: "Jugendwohngruppe" }).click();
  pruefe((await d.locator("#kn-amt").innerText()).includes("Jugendamt Köln"), "Vorlage setzt das Amt");
  const zimmerText = await d.locator("#kn-zimmer option:checked").innerText();
  pruefe(/P-2|P-3/.test(zimmerText), `Vorlage schlägt ein freies Zimmer in Haus am Park vor (${zimmerText})`);
  pruefe((await d.locator("#kn-stunden").inputValue()) === "5", "Vorlage setzt Stunden je Woche");
  const badges = await d.locator(".zv-aus-vorlage").count();
  pruefe(badges === 5, `„aus Vorlage“ an 5 Feldern (Amt, Zimmer, Stunden, HZL, Auszahlung): ${badges}`);
  pruefe((await d.locator("#kn-z-sorgeberechtigt").count()) === 1 && (await d.locator("#kn-z-schule").count()) === 1, "Zusatzfelder Sorgeberechtigt und Schule erscheinen");

  await d.locator(".zv-vorlage-chip", { hasText: "Ohne Vorlage" }).click();
  pruefe((await d.locator(".zv-aus-vorlage").count()) === 0 && (await d.locator("#kn-stunden").inputValue()) === "" && (await d.locator("#kn-z-schule").count()) === 0, "„Ohne Vorlage“ nimmt die Vorbelegung zurück");
  await d.locator(".zv-vorlage-chip", { hasText: "Jugendwohngruppe" }).click();

  await d.locator("#kn-vorname").fill("Noah");
  await d.locator("#kn-nachname").fill("Becker");
  await d.locator("#kn-geburtsdatum").fill("03.05.2010");
  await d.locator("#kn-aktenzeichen").fill("51.2-2026-0412");
  await d.locator("#kn-z-sorgeberechtigt").fill("Mutter");
  await d.locator("#kn-z-schule").fill("Gesamtschule Nord, 10. Klasse");
  pruefe(/Aufnahmebogen/.test(await d.locator("[data-testid=klient-neu-klartext]").innerText()), "Klartext nennt das angeheftete Formular");
  pruefe(!(await ueberlauf(page)), "1440 px Modern hell: Dialog ohne Überlauf");
  await bild(page, "vorlagen-2-dialog-modern-hell", true);
  await d.getByRole("button", { name: "Anlegen" }).click();
  await d.waitFor({ state: "detached" });
  const noah = (await api(page, "/klienten")).find((k) => k.aktenzeichen === "51.2-2026-0412");
  const detail = await api(page, `/klienten/${noah.id}`);
  pruefe(detail.stammdaten?.sorgeberechtigt === "Mutter" && /Gesamtschule/.test(detail.stammdaten?.schule ?? ""), "Zusatzfelder in den Stammdaten");
  const protokolle = await api(page, `/protokolle?klientId=${noah.id}`);
  const liste = Array.isArray(protokolle) ? protokolle : (protokolle?.eintraege ?? protokolle?.protokolle ?? []);
  pruefe(liste.some((p) => /Aufnahmebogen/.test(p.formularName ?? p.name ?? JSON.stringify(p)) && !p.abgeschlossenAm), "Aufnahmebogen hängt als Entwurf an der Akte");
  await page.close();

  // --- Handy, dunkel, Classic ---------------------------------------------
  const handy = await anmelden({ width: 390, height: 844 }, "dark", "classic");
  await zuKlienten(handy);
  await handy.getByRole("button", { name: "Neuer Klient" }).click();
  const h = handy.locator(".zv-modal");
  await h.locator(".zv-vorlage-chip", { hasText: "Jugendwohngruppe" }).click();
  pruefe(!(await ueberlauf(handy)), "390 px Classic dunkel: Dialog mit Vorlage ohne Überlauf");
  await bild(handy, "vorlagen-3-handy-classic-dunkel");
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
