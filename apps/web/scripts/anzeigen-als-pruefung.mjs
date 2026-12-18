/**
 * Browserpruefung Admin-Konsole + "Anzeigen als" (18.12.2026). Misst:
 *
 *   1 Leitung sieht die Gruppe "Admin-Konsole" mit "Account-Typen & Rechte"
 *     und "Anzeigen als…"; das Organigramm hat keine Ansicht "Account-Typen"
 *     und kein "Anzeigen als…" mehr, nur Spruenge in die Admin-Konsole.
 *   2 Betreuer sieht keine Admin-Konsole.
 *   3 "Ansehen" fuer "Familienhilfe" (nur eigene Klient:innen): nach dem
 *     Neuladen steht oben der Rahmen mit dem Typnamen, die Klientenliste ist
 *     leer (die Leitung selbst sieht 3), die Einstellungen zeigen keine
 *     Admin-Konsole.
 *   4 Ein Speicherversuch (Profil) wird abgelehnt.
 *   5 Das X beendet den Modus: kein Rahmen, zurueck in der Admin-Konsole
 *     unter "Anzeigen als…", Klientenliste wieder 3.
 *   6 Kein waagerechter Ueberlauf bei 390, 1440 und 1780 px, hell und dunkel.
 *
 * Bricht ab, wenn weniger Messungen als erwartet zustande kamen.
 *
 *   node scripts/anzeigen-als-pruefung.mjs <slug> <leitungEmail> <betreuerEmail> <passwort> [bildordner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, leitungEmail, betreuerEmail, passwort, bildordner] = process.argv;
if (!slug || !leitungEmail || !betreuerEmail || !passwort) {
  console.error("Nutzung: node anzeigen-als-pruefung.mjs <slug> <leitungEmail> <betreuerEmail> <passwort> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
const ERWARTETE_MESSUNGEN = 20;
const browser = await chromium.launch(process.env.CHROMIUM_PFAD ? { executablePath: process.env.CHROMIUM_PFAD } : {});
const fehler = [];
let messungen = 0;
function pruefe(bedingung, beschreibung) {
  messungen++;
  if (!bedingung) fehler.push(beschreibung);
  console.log(`${bedingung ? "OK  " : "FAIL"} ${beschreibung}`);
}
const bild = async (page, name) => bildordner && page.screenshot({ path: `${bildordner}/${name}.png` });
const ueberlauf = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function anmelden(email, breite, schema = "light") {
  const ctx = await browser.newContext({ viewport: { width: breite, height: 900 }, colorScheme: schema, deviceScaleFactor: bildordner ? 2 : 1 });
  const page = await ctx.newPage();
  await page.goto(BASIS, { waitUntil: "networkidle" });
  await page.fill("#mandantSlug", slug);
  await page.fill("#email", email);
  await page.fill("#passwort", passwort);
  await page.click('button[type="submit"]');
  await page.waitForSelector(".zv-content", { timeout: 10000 });
  await page.waitForTimeout(800);
  return page;
}

async function geheZu(page, titel) {
  await page.evaluate((t) => {
    const knopf = [...document.querySelectorAll(".zv-sidebar button, .zv-sidebar a")].find((b) => b.getAttribute("title") === t || b.textContent.trim() === t);
    knopf?.click();
  }, titel);
  // Kein networkidle: der Chat-Stream bleibt offen.
  await page.waitForTimeout(800);
}

async function einstellungen(page) {
  const rechte = page.waitForResponse((r) => r.url().includes("/mandant/me/einstellungen-rechte"));
  await page.click('.zv-sidebar-foot button[title="Einstellungen"]');
  await page.waitForSelector(".zv-einstellungen-menue");
  await rechte.catch(() => undefined);
  await page.waitForTimeout(200);
}

const klientenAnzahl = async (page) => {
  const res = await page.evaluate(async () => {
    const token = localStorage.getItem("zimmerakte_token") ?? localStorage.getItem("token");
    const roh = sessionStorage.getItem("zv-anzeigen-als");
    const h = { Authorization: `Bearer ${token}` };
    if (roh) h["X-Anzeigen-Als"] = JSON.parse(roh).id;
    const r = await fetch("/api/klienten", { headers: h });
    return r.ok ? (await r.json()).length : -r.status;
  });
  return res;
};

// 1 Leitung: Admin-Konsole
const page = await anmelden(leitungEmail, 1440);
await einstellungen(page);
const gruppen = await page.$$eval(".zv-einstellungen-menue .zv-gruppenlabel", (g) => g.map((x) => x.textContent.trim()));
pruefe(gruppen.some((g) => g.startsWith("Admin-Konsole")), `Gruppe Admin-Konsole da (${gruppen.join(" | ")})`);
const punkte = await page.$$eval(".zv-einstellungen-menue button", (b) => b.map((x) => x.textContent.trim()));
pruefe(punkte.includes("Account-Typen & Rechte"), "Bereich „Account-Typen & Rechte“ da");
pruefe(punkte.includes("Anzeigen als…"), "Bereich „Anzeigen als…“ da");
pruefe(punkte.includes("Einrichtungen") && punkte.includes("Typen & Listen"), `Sprünge nach Organisatorisch da (${punkte.join(", ")})`);
await page.click('.zv-einstellungen-menue button:has-text("Account-Typen & Rechte")');
await page.waitForSelector(".zv-einstellungen-inhalt .zv-karten-liste");
pruefe((await page.$$(".zv-einstellungen-inhalt .zv-info-karte")).length >= 2, "Account-Typen-Liste in den Einstellungen geladen");
await bild(page, "1-admin-konsole-account-typen-hell");
await page.click('.zv-einstellungen-menue button:has-text("Anzeigen als…")');
await page.waitForSelector('.zv-einstellungen-inhalt button:has-text("Ansehen")');
await bild(page, "2-anzeigen-als-auswahl-hell");

const ohneModus = await klientenAnzahl(page);
pruefe(ohneModus === 3, `Leitung sieht ohne Modus 3 Klient:innen (${ohneModus})`);

// 3 Modus starten
const karte = page.locator(".zv-einstellungen-inhalt .zv-info-karte", { hasText: "Familienhilfe" });
await Promise.all([page.waitForNavigation({ waitUntil: "networkidle" }), karte.locator('button:has-text("Ansehen")').click()]);
await page.waitForSelector(".zv-anzeigen-als-leiste");
const leiste = await page.$eval(".zv-anzeigen-als-leiste", (e) => e.textContent);
pruefe(leiste.includes("Familienhilfe"), `Rahmen oben nennt den Typ (${leiste.trim()})`);
const lage = await page.$eval(".zv-anzeigen-als-leiste", (e) => {
  const r = e.getBoundingClientRect();
  return { top: r.top, mitte: r.left + r.width / 2, breite: innerWidth };
});
pruefe(lage.top === 0 && Math.abs(lage.mitte - lage.breite / 2) < 2, `Leiste oben zentriert (top ${lage.top}, Mitte ${Math.round(lage.mitte)} von ${lage.breite})`);
const imModus = await klientenAnzahl(page);
pruefe(imModus === 0, `im Modus „Familienhilfe“ keine Klient:innen (${imModus})`);
await bild(page, "3-modus-heute-hell");
await geheZu(page, "Klienten");
await bild(page, "4-modus-klienten-hell");
await einstellungen(page);
const gruppenModus = await page.$$eval(".zv-einstellungen-menue .zv-gruppenlabel", (g) => g.map((x) => x.textContent.trim()));
pruefe(!gruppenModus.some((g) => g.startsWith("Admin-Konsole")), `im Modus keine Admin-Konsole (${gruppenModus.join(" | ")})`);

// 4 Speichern abgelehnt
const status = await page.evaluate(async () => {
  const token = localStorage.getItem("zimmerakte_token") ?? localStorage.getItem("token");
  const r = await fetch("/api/organigramm/account-typen", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "X-Anzeigen-Als": JSON.parse(sessionStorage.getItem("zv-anzeigen-als")).id },
    body: JSON.stringify({ name: "Darf nicht entstehen", kategorie: "intern" }),
  });
  return r.status;
});
pruefe(status === 403, `Speichern im Modus abgelehnt (${status})`);

// 5 Beenden
await Promise.all([page.waitForNavigation({ waitUntil: "load" }), page.click('.zv-anzeigen-als-leiste button[aria-label="Anzeigen als beenden"]')]);
await page.waitForSelector(".zv-einstellungen-menue");
await page.waitForTimeout(300);
pruefe((await page.$(".zv-anzeigen-als-leiste")) === null, "nach dem X kein Rahmen mehr");
const aktiv = await page.$eval(".zv-einstellungen-menue button.active", (b) => b.textContent.trim()).catch(() => "");
pruefe(aktiv === "Anzeigen als…", `zurück in „Anzeigen als…“ (${aktiv})`);
const danach = await klientenAnzahl(page);
pruefe(danach === 3, `danach wieder 3 Klient:innen (${danach})`);

// Organigramm ohne die alten Ansichten
await page.click('.zv-einstellungen-menue button:has-text("Account-Typen & Rechte")');
await geheZu(page, "Organigramm");
await page.waitForSelector(".zv-segmented");
const ansichten = await page.$$eval('.zv-segmented[aria-label="Ansicht"] button', (b) => b.map((x) => x.textContent.trim()));
pruefe(!ansichten.some((a) => a.includes("Account-Typen") || a.includes("Anzeigen")), `Organigramm-Ansichten nur noch ${ansichten.join(", ")}`);
pruefe((await page.$('.zv-seiten-kopf button:has-text("Anzeigen als…")')) !== null, "Organigramm verlinkt „Anzeigen als…“");
await page.context().close();

// 2 Betreuer
{
  const p = await anmelden(betreuerEmail, 1440);
  await einstellungen(p);
  const g = await p.$$eval(".zv-einstellungen-menue .zv-gruppenlabel", (x) => x.map((y) => y.textContent.trim()));
  pruefe(!g.some((x) => x.startsWith("Admin-Konsole")), `Betreuer ohne Admin-Konsole (${g.join(" | ")})`);
  await p.context().close();
}

// 6 Ueberlauf im Modus
for (const [breite, schema] of [[390, "light"], [1440, "dark"], [1780, "light"]]) {
  const p = await anmelden(leitungEmail, breite, schema);
  const typId = await p.evaluate(async () => {
    const token = localStorage.getItem("zimmerakte_token") ?? localStorage.getItem("token");
    const typen = await (await fetch("/api/organigramm/account-typen", { headers: { Authorization: `Bearer ${token}` } })).json();
    return typen.find((t) => t.name === "Familienhilfe").id;
  });
  await p.evaluate((id) => sessionStorage.setItem("zv-anzeigen-als", JSON.stringify({ id, name: "Familienhilfe" })), typId);
  await p.reload({ waitUntil: "load" });
  await p.waitForSelector(".zv-anzeigen-als-leiste");
  const ue = await ueberlauf(p);
  pruefe(ue === 0, `kein Überlauf im Modus bei ${breite} px ${schema} (${ue})`);
  if (breite === 390) await bild(p, "5-modus-handy-hell");
  if (breite === 1440) await bild(p, "6-modus-heute-dunkel");
  await p.context().close();
}

await browser.close();
if (messungen < ERWARTETE_MESSUNGEN) {
  console.error(`Nur ${messungen} von ${ERWARTETE_MESSUNGEN} Messungen -- Skript misst zu wenig.`);
  process.exit(1);
}
if (fehler.length) {
  console.error(`${fehler.length} Fehler`);
  process.exit(1);
}
console.log(`Alle ${messungen} Messungen in Ordnung.`);
