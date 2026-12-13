/**
 * Browserpruefung "Mitarbeiter-Vorlagen" (Migration 0107, Konzept
 * mitarbeiter-anlage Stufe 3). Misst statt anzusehen:
 *   - Typen & Listen → Mitarbeiter-Vorlagen: Vollzugriff steht nicht zur
 *     Wahl; Vorlage anlegen mit „Leitungen dürfen den Rang vergeben“;
 *   - Leitung OHNE Rang-Recht: Vorlage waehlen → Rang gesperrt „aus Vorlage“,
 *     „Arbeitet an“ nur eigene Einrichtungen, Stunden vorbelegt; Anlegen
 *     speichert genau diesen Rang (per API nachgelesen);
 *   - Leitung ohne Vorlage → Konto ohne Rang → Geschaeftsfuehrung sieht
 *     „Rang für … vergeben“ unter Aufgaben/Freigaben;
 *   - kein waagerechter Ueberlauf (Liste, Vorlagen-Dialog, Anlegen-Dialog;
 *     hell Classic, dunkel Modern, Handy 390).
 *
 * Voraussetzung: wie mitarbeiter-abschnitte-pruefung.mjs, dazu eine
 * Einrichtungsleitung (PRUEF_EL_EMAIL, gleiches Passwort), die laut Rang an
 * mindestens einer Einrichtung arbeitet.
 *
 * Nutzung: PRUEF_EL_EMAIL=... node scripts/mitarbeiter-vorlagen-pruefung.mjs <slug> <gfEmail> <passwort> [bildordner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, leitungEmail, passwort, bildordner] = process.argv;
const EL_EMAIL = process.env.PRUEF_EL_EMAIL;
if (!slug || !leitungEmail || !passwort || !EL_EMAIL) {
  console.error("Nutzung: PRUEF_EL_EMAIL=<el> node scripts/mitarbeiter-vorlagen-pruefung.mjs <slug> <gfEmail> <passwort> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
// Ein Pruefskript, das nichts misst, muss fehlschlagen (CLAUDE.md).
const ERWARTETE_MESSUNGEN = 15;
const browser = await chromium.launch(process.env.CHROMIUM_PFAD ? { executablePath: process.env.CHROMIUM_PFAD } : {});
const fehler = [];
let messungen = 0;
function pruefe(bedingung, beschreibung) {
  messungen++;
  if (!bedingung) fehler.push(beschreibung);
  console.log(`${bedingung ? "OK  " : "FAIL"} ${beschreibung}`);
}
// Seite UND jedes Element im Dialog: nichts ragt ueber seinen Kasten hinaus.
// Das Seitenpanel schiebt sich per Animation herein; mitten in der
// Bewegung liegt es noch rechts ausserhalb und jede Messung luegt.
const ruhig = (page) => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
const ueberlauf = async (page, wurzel) => {
  await ruhig(page);
  return page.evaluate((sel) => {
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth) return "Seite";
    const w = sel ? document.querySelector(sel) : null;
    if (!w) return null;
    const k = w.getBoundingClientRect();
    const raus = [...w.querySelectorAll("*")].find((e) => {
      const r = e.getBoundingClientRect();
      // Ein Eingabefeld scrollt seinen Wert immer in sich (der lange Link);
      // fuer Felder zaehlt deshalb nur, ob sie selbst ueber den Rand ragen.
      const innen = e.tagName !== "INPUT" && e.scrollWidth > e.clientWidth + 1;
      return r.width > 0 && (r.right > k.right + 0.5 || r.right > window.innerWidth + 0.5 || innen) && getComputedStyle(e).overflowX !== "auto";
    });
    return raus ? `${raus.tagName}.${raus.className}: ${(raus.textContent ?? "").slice(0, 40)}` : null;
  }, wurzel);
};
const bild = async (page, name) => bildordner && (await ruhig(page), page.screenshot({ path: `${bildordner}/${name}.png`, fullPage: false }));
const stempel = Date.now().toString(36);

async function neueSeite(viewport, colorScheme, design) {
  const page = await browser.newPage({ viewport, colorScheme, deviceScaleFactor: bildordner ? 2 : 1 });
  await page.goto(BASIS, { waitUntil: "networkidle" });
  await page.evaluate((d) => localStorage.setItem("zimmerakte_design", d), design);
  await page.reload({ waitUntil: "networkidle" });
  return page;
}

async function anmelden(viewport, colorScheme, design, email = leitungEmail) {
  const page = await neueSeite(viewport, colorScheme, design);
  await page.fill("#mandantSlug", slug);
  await page.fill("#email", email);
  await page.fill("#passwort", passwort);
  await page.click('button[type="submit"]');
  await page.waitForSelector(".zv-content", { timeout: 10000 });
  return page;
}

async function zuMitarbeitenden(page) {
  if ((page.viewportSize()?.width ?? 1440) < 700) {
    await page.click('.zv-tabbar-app button:has-text("Mehr")');
    await page.locator("#zv-sammelmenue-panel button:visible", { hasText: "Mitarbeitende" }).first().click();
    // „Mitarbeitende“ ist auf dem Handy eine Gruppe (mit Vertretung und
    // Organigramm); sie oeffnet ein zweites Feld mit den Unterpunkten.
    await page.locator(".zv-sammelmenue:not(#zv-sammelmenue-panel) button", { hasText: "Mitarbeitende" }).first().click();
  } else {
    await page.locator("button", { has: page.locator('.zv-sidebar-label:text-is("Mitarbeitende")') }).first().click();
  }
  await page.getByRole("button", { name: "Neuer Mitarbeiter" }).waitFor();
}

async function anlegen(page, name, email) {
  await page.getByRole("button", { name: "Neuer Mitarbeiter" }).click();
  await page.fill("#ma-name", name);
  await page.fill("#ma-email", email);
}

const api = (page, pfad) =>
  page.evaluate(async (pfad) => {
    const r = await fetch(`/api${pfad}`, { headers: { Authorization: `Bearer ${localStorage.getItem("zimmerakte_token")}` } });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, pfad);


async function zuVorlagen(page) {
  const lasche = page.locator(".zv-aktenlippe-lasche");
  await lasche.waitFor({ timeout: 10000 });
  if ((await lasche.getAttribute("aria-expanded")) === "false") await lasche.click();
  await page.locator("#zv-organisatorisch button:has-text('Typen & Listen')").click();
  await page.waitForSelector("h2:has-text('Typen & Listen')");
  await page.locator(".zv-typen-nav-punkt", { hasText: "Mitarbeiter-Vorlagen" }).click();
  await page.waitForSelector("h3:has-text('Mitarbeiter-Vorlagen')");
}

try {
  // --- Geschaeftsfuehrung legt die Vorlage an ---------------------------------
  const gf = await anmelden({ width: 1440, height: 900 }, "light", "classic");
  await zuVorlagen(gf);
  await gf.getByRole("button", { name: "Neue Vorlage" }).click();
  const vorlageName = `Betreuung Teilzeit ${stempel}`;
  await gf.fill("#mv-name", vorlageName);
  const optionen = await gf.locator("#mv-rang option").allInnerTexts();
  const typen = (await api(gf, "/organigramm/account-typen")).body ?? [];
  const voll = typen.filter((t) => t.istVollzugriff).map((t) => t.name);
  pruefe(voll.length > 0 && !optionen.some((o) => voll.includes(o)), `Vollzugriff steht nicht zur Wahl (${optionen.join(" | ")})`);
  await gf.selectOption("#mv-rang", { label: optionen.find((o) => /^Mitarbeiter/.test(o)) });
  await gf.getByText("Leitungen dürfen diesen Rang mit der Vorlage vergeben").click();
  await gf.fill("#mv-stunden", "19,5");
  pruefe((await ueberlauf(gf, ".zv-modal")) === null, `Vorlagen-Dialog ohne Überlauf (${await ueberlauf(gf, ".zv-modal")})`);
  await bild(gf, "vorlagen-2-dialog-classic-hell");
  await gf.getByRole("button", { name: "Speichern" }).click();
  const zeile = gf.locator(".zv-info-karte", { hasText: vorlageName });
  await zeile.waitFor();
  const zeilenText = await zeile.innerText();
  pruefe(/Leitungen dürfen ihn vergeben/.test(zeilenText) && /19,5 Std/.test(zeilenText), `Liste zeigt Rang-Freigabe und Stunden (${zeilenText.replace(/\s+/g, " ")})`);
  pruefe((await ueberlauf(gf, ".zv-typen-inhalt")) === null, `Vorlagenliste ohne Überlauf (${await ueberlauf(gf, ".zv-typen-inhalt")})`);
  await bild(gf, "vorlagen-1-liste-classic-hell");

  // --- Einrichtungsleitung benutzt die Vorlage --------------------------------
  const el = await anmelden({ width: 1440, height: 900 }, "dark", "modern", EL_EMAIL);
  const eigene = ((await api(el, "/benutzer/anlegen-rechte")).body?.eigeneEinrichtungen ?? []).map((e) => e.name);
  pruefe(eigene.length > 0, `Leitung arbeitet laut Rang an Einrichtungen (${eigene.join(", ")})`);
  await zuMitarbeitenden(el);
  const mail = `tom.${stempel}@beispieltraeger.de`;
  await anlegen(el, `Tom Vorlage ${stempel}`, mail);
  await el.locator(".zv-ma-vorlage-wahl").waitFor({ timeout: 5000 });
  pruefe((await el.locator("#ma-rang").count()) === 0, "ohne Vorlage: kein Rang-Feld");
  await el.locator(".zv-ma-vorlage-wahl button", { hasText: vorlageName }).click();
  const gesperrt = await el.locator(".zv-ma-rang-gesperrt").innerText().catch(() => "");
  pruefe(/Mitarbeiter/.test(gesperrt) && /aus Vorlage/.test(gesperrt), `Rang gesperrt aus Vorlage (${gesperrt.replace(/\s+/g, " ")})`);
  const angeboten = (await el.locator(".zv-ma-einrichtungen label").allInnerTexts()).map((t) => t.trim());
  pruefe(angeboten.length === eigene.length && angeboten.every((n) => eigene.includes(n)), `„Arbeitet an“ nur eigene Einrichtungen (${angeboten.join(", ")})`);
  const angehakt = await el.locator(".zv-ma-einrichtungen input:checked").count();
  pruefe(angehakt === eigene.length, `„wie die anlegende Leitung“ hakt die eigenen an (${angehakt})`);
  const stundenFeld = await el.locator("#ma-stunden").count();
  pruefe(stundenFeld === 0 || (await el.locator("#ma-stunden").inputValue()) === "19,5", "Stunden aus der Vorlage (oder Abschnitt ohne Vertragsrecht verborgen)");
  pruefe((await ueberlauf(el, ".zv-ma-anlage")) === null, `Anlegen mit Vorlage, dunkel Modern ohne Überlauf (${await ueberlauf(el, ".zv-ma-anlage")})`);
  await bild(el, "vorlagen-3-leitung-modern-dunkel");
  await el.getByRole("button", { name: "Anlegen und einladen" }).click();
  await el.locator(".zv-einladung-qr-bild img").waitFor();
  const tom = ((await api(gf, "/benutzer")).body ?? []).find((b) => b.email === mail);
  pruefe(tom?.positionen?.length === 1 && /Mitarbeiter/.test(tom.positionen[0].accountTypName), `Rang gespeichert (${tom?.positionen?.map((p) => p.accountTypName).join(", ")})`);
  await el.getByRole("button", { name: "Fertig" }).click();

  // --- Ohne Vorlage: Freigabe bei der Geschaeftsfuehrung -----------------------
  const ohneMail = `ina.${stempel}@beispieltraeger.de`;
  await anlegen(el, `Ina Ohnerang ${stempel}`, ohneMail);
  await el.getByRole("button", { name: "Anlegen und einladen" }).click();
  await el.locator(".zv-einladung-qr-bild img").waitFor();
  const freigaben = (await api(gf, "/freigaben")).body ?? [];
  pruefe(freigaben.some((f) => f.art === "rang" && f.titel === `Rang für Ina Ohnerang ${stempel} vergeben`), "Geschäftsführung sieht „Rang für … vergeben“ unter Freigaben");
  const elFreigaben = (await api(el, "/freigaben")).body ?? [];
  pruefe(!elFreigaben.some((f) => f.art === "rang"), "die Leitung selbst sieht diese Freigabe nicht");

  // --- Handy --------------------------------------------------------------------
  const handy = await anmelden({ width: 390, height: 844 }, "light", "classic", EL_EMAIL);
  await zuMitarbeitenden(handy);
  await anlegen(handy, "Paula Schmitt", `paula.${stempel}@beispieltraeger.de`);
  await handy.locator(".zv-ma-vorlage-wahl button", { hasText: vorlageName }).click();
  pruefe((await ueberlauf(handy, ".zv-ma-anlage")) === null, `Handy 390 px mit Vorlage ohne Überlauf (${await ueberlauf(handy, ".zv-ma-anlage")})`);
  await bild(handy, "vorlagen-4-handy-classic-hell");
} catch (err) {
  fehler.push(`Abbruch: ${err instanceof Error ? err.message : String(err)}`);
  console.error(err);
} finally {
  await browser.close();
}

console.log(`\n${messungen} Messungen, ${fehler.length} Fehler`);
if (messungen < ERWARTETE_MESSUNGEN) {
  console.error(`ABBRUCH: nur ${messungen} von ${ERWARTETE_MESSUNGEN} Messungen`);
  process.exit(1);
}
for (const f of fehler) console.error(` - ${f}`);
process.exit(fehler.length ? 1 : 0);
