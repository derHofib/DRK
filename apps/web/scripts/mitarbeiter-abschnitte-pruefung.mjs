/**
 * Browserpruefung "Neuer Mitarbeiter mit Abschnitten" (Konzept
 * mitarbeiter-anlage Stufe 2, Migration 0106). Misst statt anzusehen:
 *   - mit Rang-Recht: Abschnitte Rang/„Arbeitet an“/Arbeitszeit sind da,
 *     Vollzugriff steht nicht in der Rang-Auswahl;
 *   - Eintrittsdatum fehlt bei ausgefuellter Arbeitszeit -> Knopf gesperrt;
 *   - Anlegen schreibt Rang, Einrichtung und Vertrag in einem Schritt (per
 *     API nachgelesen);
 *   - ohne Rang-Recht (Einrichtungsleitung): kein Rang-Feld, Hinweis statt;
 *   - Name aendern: neuer Name in der Liste, alter im Verlauf;
 *   - kein waagerechter Ueberlauf (1440 hell Classic, 1440 dunkel Modern,
 *     390 Handy mit zugeklappter Arbeitszeit).
 *
 * Voraussetzung: API + Dev-Server; Traeger mit Vollzugriff-Konto, mind. zwei
 * Einrichtungen, Account-Typ „Mitarbeiter (Testkonto)“. Optional eine
 * Einrichtungsleitung (PRUEF_EL_EMAIL, gleiches Passwort). Legt Konten an.
 *
 * Nutzung: node scripts/mitarbeiter-abschnitte-pruefung.mjs <slug> <gfEmail> <passwort> [bildordner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, leitungEmail, passwort, bildordner] = process.argv;
if (!slug || !leitungEmail || !passwort) {
  console.error("Nutzung: node scripts/mitarbeiter-abschnitte-pruefung.mjs <slug> <gfEmail> <passwort> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
const EL_EMAIL = process.env.PRUEF_EL_EMAIL;
// Ein Pruefskript, das nichts misst, muss fehlschlagen (CLAUDE.md).
const ERWARTETE_MESSUNGEN = EL_EMAIL ? 17 : 15;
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

try {
  // --- Rechner, hell, Classic: alles in einem Schritt ---------------------
  const gf = await anmelden({ width: 1440, height: 900 }, "light", "classic");
  await zuMitarbeitenden(gf);
  const mail = `nora.${stempel}@beispieltraeger.de`;
  await anlegen(gf, `Nora Brandt ${stempel}`, mail);
  await gf.locator("#ma-rang").waitFor({ timeout: 5000 });
  const optionen = await gf.locator("#ma-rang option").allInnerTexts();
  pruefe(optionen.some((o) => /Mitarbeiter/.test(o)), `Rang-Auswahl hat „Mitarbeiter“ (${optionen.join(" | ")})`);
  const typen = (await api(gf, "/organigramm/account-typen")).body ?? [];
  const vollNamen = typen.filter((t) => t.istVollzugriff).map((t) => t.name);
  pruefe(vollNamen.length > 0 && !optionen.some((o) => vollNamen.includes(o)), `Vollzugriff steht nicht zur Wahl (${vollNamen.join(", ")})`);
  await gf.selectOption("#ma-rang", { label: optionen.find((o) => /^Mitarbeiter/.test(o)) });
  const haken = gf.locator(".zv-ma-einrichtungen input[type=checkbox]");
  const anzahl = await haken.count();
  pruefe(anzahl >= 2, `„Arbeitet an“ zeigt die Einrichtungen (${anzahl})`);
  await haken.nth(1).check();
  const einrichtungName = (await gf.locator(".zv-ma-einrichtungen label").nth(1).innerText()).trim();
  pruefe(/arbeitszeit/i.test(await gf.locator(".zv-ma-aufklapp summary").innerText()), "Abschnitt Arbeitszeit ist da");
  await gf.fill("#ma-stunden", "19,5");
  await gf.fill("#ma-personalnummer", "P-4711");
  const knopf = gf.getByRole("button", { name: "Anlegen und einladen" });
  pruefe(await knopf.isDisabled(), "ohne Eintrittsdatum ist „Anlegen“ gesperrt");
  await gf.fill("#ma-eintritt", "2027-01-04");
  pruefe(!(await knopf.isDisabled()), "mit Eintrittsdatum wieder frei");
  pruefe((await ueberlauf(gf, ".zv-ma-anlage")) === null, `Dialog 1440 hell Classic ohne Überlauf (${await ueberlauf(gf, ".zv-ma-anlage")})`);
  await bild(gf, "abschnitte-1-dialog-classic-hell");
  await knopf.click();
  await gf.locator(".zv-einladung-qr-bild img").waitFor();
  const liste = (await api(gf, "/benutzer")).body ?? [];
  const nora = liste.find((b) => b.email === mail);
  pruefe(nora?.positionen?.some((p) => /Mitarbeiter/.test(p.accountTypName)), `Rang gespeichert (${nora?.positionen?.map((p) => p.accountTypName).join(", ")})`);
  const einheiten = (await api(gf, "/organigramm/org-units")).body ?? [];
  const namen = (nora?.einheitIds ?? []).map((id) => einheiten.find((u) => u.id === id)?.name);
  pruefe(namen.length === 1 && namen[0] === einrichtungName, `„Arbeitet an“ gespeichert (${namen.join(", ")} = ${einrichtungName})`);
  const vertraege = nora ? (await api(gf, `/arbeitszeit/vertraege/${nora.id}`)).body ?? [] : [];
  pruefe(vertraege.length === 1 && vertraege[0].wochenminuten === 1170 && vertraege[0].giltAb === "2027-01-04" && vertraege[0].personalnummer === "P-4711",
    `Vertrag gespeichert (${JSON.stringify(vertraege.map((v) => [v.giltAb, v.wochenminuten, v.personalnummer]))})`);
  await gf.getByRole("button", { name: "Fertig" }).click();

  // --- Name aendern ---------------------------------------------------------
  const zeile = gf.locator(".zv-info-karte", { hasText: mail });
  await zeile.getByRole("button", { name: /Aktionen für/ }).click();
  await gf.getByRole("menuitem", { name: "Name ändern" }).click();
  await gf.fill("#name-neu", `Nora Weiß ${stempel}`);
  await gf.getByRole("button", { name: "Speichern" }).click();
  await gf.locator(".zv-info-karte", { hasText: `Nora Weiß ${stempel}` }).waitFor();
  pruefe(true, "neuer Name steht in der Liste");
  await gf.locator(".zv-info-karte", { hasText: mail }).getByRole("button", { name: /Aktionen für/ }).click();
  await gf.getByRole("menuitem", { name: "Name ändern" }).click();
  await gf.locator(".zv-ma-namensverlauf li").first().waitFor();
  const verlauf = await gf.locator(".zv-ma-namensverlauf").innerText();
  pruefe(verlauf.includes(`Nora Brandt ${stempel}`), "alter Name steht unter „Frühere Namen“");
  await bild(gf, "abschnitte-4-name-classic-hell");

  // --- Rechner, dunkel, Modern --------------------------------------------
  const dunkel = await anmelden({ width: 1440, height: 900 }, "dark", "modern");
  await zuMitarbeitenden(dunkel);
  await anlegen(dunkel, "Kai Lorenz", `kai.${stempel}@beispieltraeger.de`);
  await dunkel.locator("#ma-rang").waitFor();
  await dunkel.selectOption("#ma-rang", { index: 1 });
  pruefe((await ueberlauf(dunkel, ".zv-ma-anlage")) === null, `Dialog 1440 dunkel Modern ohne Überlauf (${await ueberlauf(dunkel, ".zv-ma-anlage")})`);
  await bild(dunkel, "abschnitte-2-dialog-modern-dunkel");

  // --- Handy ----------------------------------------------------------------
  const handy = await anmelden({ width: 390, height: 844 }, "light", "classic");
  await zuMitarbeitenden(handy);
  await anlegen(handy, "Paula Schmitt", `paula.${stempel}@beispieltraeger.de`);
  await handy.locator(".zv-ma-aufklapp").waitFor();
  pruefe(!(await handy.locator(".zv-ma-aufklapp").evaluate((d) => d.open)), "Handy: Arbeitszeit ist zugeklappt");
  pruefe((await ueberlauf(handy, ".zv-ma-anlage")) === null, `Dialog 390 px ohne Überlauf (${await ueberlauf(handy, ".zv-ma-anlage")})`);
  await bild(handy, "abschnitte-3-handy-classic-hell");

  // --- Einrichtungsleitung ohne Rang-Recht ------------------------------------
  if (EL_EMAIL) {
    const el = await anmelden({ width: 1440, height: 900 }, "light", "classic", EL_EMAIL);
    await zuMitarbeitenden(el);
    await anlegen(el, "Tim Ohne", `tim.${stempel}@beispieltraeger.de`);
    await el.locator(".zv-hinweis-zeile", { hasText: "Den Rang vergibt die Geschäftsführung" }).waitFor({ timeout: 5000 }).catch(() => {});
    pruefe((await el.locator("#ma-rang").count()) === 0, "Einrichtungsleitung: kein Rang-Feld");
    pruefe((await el.locator(".zv-hinweis-zeile", { hasText: "Den Rang vergibt die Geschäftsführung" }).count()) === 1, "Einrichtungsleitung: Hinweis auf die Geschäftsführung");
  }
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
