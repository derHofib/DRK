/**
 * Browserpruefung "Einladung statt Initialpasswort" (Migration 0105, Konzept
 * mitarbeiter-anlage Stufe 1). Misst statt anzusehen:
 *   - Neuer-Mitarbeiter-Dialog hat kein Passwortfeld mehr;
 *   - Name eines deaktivierten Kontos -> Hinweis „Altes Konto wieder aktivieren“;
 *   - Anlegen und einladen -> Fenster mit QR-Bild (echte Bildgroesse > 0) und
 *     Link mit ?einladung=; Liste zeigt „Eingeladen“;
 *   - Link in frischem Browser: Name und Traeger stehen da, Passwort,
 *     2FA-Code (aus dem angezeigten Geheimnis berechnet), Fertig-Seite mit
 *     Traeger-Kennung; die Anmeldung ist danach vorbelegt und verlangt 2FA;
 *   - derselbe Link ein zweites Mal: „ungültig“;
 *   - kein waagerechter Ueberlauf in Dialog, Fenster und Annehmen-Seite
 *     (1440 px hell Classic, 1440 px dunkel Modern, 390 px Handy).
 *
 * Voraussetzung: API + Dev-Server laufen; Traeger mit einer Leitung (Recht
 * mitarbeitende.anlegen) und einem DEAKTIVIERTEN Konto „Mira Hoffmann“.
 * 2FA-Pflicht beim Annehmen eingeschaltet (Standard). Das Skript legt Konten an.
 *
 * Nutzung: node scripts/einladung-pruefung.mjs <slug> <leitungEmail> <passwort> [bildordner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
// otplib liegt nur in der API -- von dort laden, nicht doppelt installieren.
const { NobleCryptoPlugin, ScureBase32Plugin, TOTP } = createRequire(new URL("../../api/package.json", import.meta.url))("otplib");

const [, , slug, leitungEmail, passwort, bildordner] = process.argv;
if (!slug || !leitungEmail || !passwort) {
  console.error("Nutzung: node scripts/einladung-pruefung.mjs <slug> <leitungEmail> <passwort> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
// Ein Pruefskript, das nichts misst, muss fehlschlagen (CLAUDE.md).
const ERWARTETE_MESSUNGEN = 24;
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

async function anmelden(viewport, colorScheme, design) {
  const page = await neueSeite(viewport, colorScheme, design);
  await page.fill("#mandantSlug", slug);
  await page.fill("#email", leitungEmail);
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

try {
  // --- Rechner, hell, Classic --------------------------------------------
  const leitung = await anmelden({ width: 1440, height: 900 }, "light", "classic");
  await zuMitarbeitenden(leitung);
  await anlegen(leitung, "mira hoffmann", `mira.neu.${stempel}@beispieltraeger.de`);
  pruefe((await leitung.locator('.zv-ma-anlage input[type="password"]').count()) === 0, "Dialog hat kein Passwortfeld mehr");
  await leitung.locator(".zv-ma-frueher").waitFor({ timeout: 5000 }).catch(() => {});
  const frueher = await leitung.locator(".zv-ma-frueher").innerText().catch(() => "");
  pruefe(/Mira Hoffmann/.test(frueher) && /deaktiviert seit/.test(frueher), "andere Schreibweise findet das deaktivierte Konto „Mira Hoffmann“ samt Datum");
  pruefe((await leitung.getByRole("button", { name: "Altes Konto wieder aktivieren" }).count()) === 1, "Knopf „Altes Konto wieder aktivieren“ da");
  pruefe((await ueberlauf(leitung, ".zv-ma-anlage")) === null, `Dialog 1440 hell Classic ohne Überlauf (${await ueberlauf(leitung, ".zv-ma-anlage")})`);
  await bild(leitung, "anlegen-1-wiederkehr-classic-hell");
  await leitung.getByRole("button", { name: "Andere Person, neu anlegen" }).click();
  pruefe((await leitung.locator(".zv-ma-frueher").count()) === 0, "„Andere Person“ blendet den Hinweis aus");

  await leitung.fill("#ma-name", "Jonas Weber");
  const jonasMail = `jonas.weber.${stempel}@beispieltraeger.de`;
  await leitung.fill("#ma-email", jonasMail);
  await leitung.getByRole("button", { name: "Anlegen und einladen" }).click();
  await leitung.locator(".zv-einladung-qr-bild img").waitFor({ timeout: 8000 });
  const qrBreite = await leitung.locator(".zv-einladung-qr-bild img").evaluate((i) => i.naturalWidth);
  pruefe(qrBreite >= 200, `QR-Code gerendert (${qrBreite} px)`);
  const link = await leitung.locator(".zv-einladung-link input").inputValue();
  pruefe(/\?einladung=[0-9a-f]{64}$/.test(link), "Link trägt ?einladung= mit 64-stelligem Token");
  pruefe((await ueberlauf(leitung, ".zv-modal")) === null, `Einladungsfenster ohne Überlauf (${await ueberlauf(leitung, ".zv-modal")})`);
  await bild(leitung, "einladung-1-fenster-classic-hell");
  await leitung.getByRole("button", { name: "Fertig" }).click();
  const zeile = leitung.locator(".zv-info-karte", { hasText: "Jonas Weber" });
  const status = await zeile.locator('[data-label="Status"]').innerText();
  pruefe(/Eingeladen/.test(status) && /Link gilt bis/.test(status), `Liste zeigt „Eingeladen“ mit Ablauf (${status.replace(/\s+/g, " ")})`);
  await zeile.getByRole("button", { name: /Aktionen für Jonas Weber/ }).click();
  const menue = await leitung.locator('[role="menu"]').innerText();
  pruefe(/Einladung erneuern/.test(menue) && /E-Mail korrigieren/.test(menue) && !/Passwort zurücksetzen/.test(menue), "Menü: Einladung erneuern + E-Mail korrigieren, kein Passwort-Reset");
  await leitung.keyboard.press("Escape");
  await bild(leitung, "liste-1-eingeladen-classic-hell");

  // --- Link in frischem Browser (Handy), Modern hell -----------------------
  const neu = await neueSeite({ width: 390, height: 844 }, "light", "modern");
  await neu.goto(link, { waitUntil: "networkidle" });
  const kopf = await neu.locator(".zv-card").innerText();
  pruefe(/Willkommen, Jonas/.test(kopf) && /Beispielträger|eingeladen/.test(kopf), "Annehmen-Seite nennt Vorname und Träger");
  pruefe((await neu.locator("#einladung-email").inputValue()) === jonasMail, "E-Mail steht schreibgeschützt da");
  await neu.fill("#einladung-passwort", "zu kurz");
  await neu.fill("#einladung-wiederholung", "zu kurz");
  await neu.getByRole("button", { name: "Weiter" }).click();
  pruefe(/mindestens 12 Zeichen/.test(await neu.locator(".zv-card").innerText()), "zu kurzes Passwort wird vor dem Absenden abgelehnt");
  const pw = "jonas eigenes langes passwort";
  await neu.fill("#einladung-passwort", pw);
  await neu.fill("#einladung-wiederholung", pw);
  await bild(neu, "annehmen-1-passwort-handy-modern-hell");
  await neu.getByRole("button", { name: "Weiter" }).click();
  await neu.locator(".zv-einladung-qr img").waitFor();
  const secret = (await neu.locator(".zv-einladung-qr .zv-mono").innerText()).trim();
  pruefe((await ueberlauf(neu, ".zv-card")) === null, `Annehmen-Seite 390 px ohne Überlauf (${await ueberlauf(neu, ".zv-card")})`);
  await bild(neu, "annehmen-2-zweifaktor-handy-modern-hell");
  await neu.fill("#einladung-code", "000000");
  await neu.getByRole("button", { name: /Fertig, zur Anmeldung/ }).click();
  await neu.locator(".zv-hinweis-fehler").waitFor();
  pruefe(/Code aus der App stimmt nicht/.test(await neu.locator(".zv-hinweis-fehler").innerText()), "falscher Code: verständliche Meldung");
  const code = await new TOTP({ secret, crypto: new NobleCryptoPlugin(), base32: new ScureBase32Plugin() }).generate();
  await neu.fill("#einladung-code", code);
  await neu.getByRole("button", { name: /Fertig, zur Anmeldung/ }).click();
  await neu.getByRole("button", { name: "Zur Anmeldung" }).waitFor();
  pruefe((await neu.locator(".zv-einladung-angaben").innerText()).includes(slug), "Fertig-Seite nennt die Träger-Kennung");
  await bild(neu, "annehmen-3-fertig-handy-modern-hell");
  await neu.getByRole("button", { name: "Zur Anmeldung" }).click();
  pruefe((await neu.inputValue("#mandantSlug")) === slug && (await neu.inputValue("#email")) === jonasMail, "Anmeldung mit Kennung und E-Mail vorbelegt");
  await neu.fill("#passwort", pw);
  await neu.click('button[type="submit"]');
  await neu.locator("#code").waitFor({ timeout: 8000 });
  pruefe(true, "Anmeldung mit eigenem Passwort verlangt den 2FA-Code");
  await neu.goto(link, { waitUntil: "networkidle" });
  await neu.locator(".zv-hinweis-fehler").waitFor();
  pruefe(/ungültig, abgelaufen oder schon benutzt/.test(await neu.locator(".zv-card").innerText()), "derselbe Link ein zweites Mal: ungültig");

  // --- Rechner, dunkel, Modern --------------------------------------------
  const dunkel = await anmelden({ width: 1440, height: 900 }, "dark", "modern");
  await zuMitarbeitenden(dunkel);
  await anlegen(dunkel, "Lena Brandt", `lena.brandt.${stempel}@beispieltraeger.de`);
  await dunkel.getByText("Erst später einladen").click();
  pruefe((await dunkel.getByRole("button", { name: /^Anlegen$/ }).count()) === 1, "„Erst später einladen“ macht aus dem Knopf „Anlegen“");
  pruefe((await ueberlauf(dunkel, ".zv-ma-anlage")) === null, `Dialog 1440 dunkel Modern ohne Überlauf (${await ueberlauf(dunkel, ".zv-ma-anlage")})`);
  await bild(dunkel, "anlegen-2-spaeter-modern-dunkel");
  await dunkel.getByRole("button", { name: /^Anlegen$/ }).click();
  const lena = dunkel.locator(".zv-info-karte", { hasText: "Lena Brandt" });
  await lena.waitFor();
  pruefe(/Noch nicht eingeladen/.test(await lena.locator('[data-label="Status"]').innerText()), "„Erst später“: Liste zeigt „Noch nicht eingeladen“");
  await lena.getByRole("button", { name: /Aktionen für Lena Brandt/ }).click();
  await dunkel.getByRole("menuitem", { name: "Einladen" }).click();
  await dunkel.locator(".zv-einladung-qr-bild img").waitFor();
  pruefe((await dunkel.locator(".zv-modal").innerText()).includes("Einladung für Lena Brandt"), "„Einladen“ zeigt das Einladungsfenster");
  await bild(dunkel, "einladung-2-fenster-modern-dunkel");

  // --- Handy: Dialog ------------------------------------------------------
  const handy = await anmelden({ width: 390, height: 844 }, "light", "classic");
  await zuMitarbeitenden(handy);
  await anlegen(handy, "Paula Schmitt", `paula.${stempel}@beispieltraeger.de`);
  pruefe((await ueberlauf(handy, ".zv-ma-anlage")) === null, `Dialog 390 px ohne Überlauf (${await ueberlauf(handy, ".zv-ma-anlage")})`);
  await bild(handy, "anlegen-3-handy-classic-hell");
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
if (fehler.length) {
  for (const f of fehler) console.error(" - " + f);
  process.exit(1);
}
