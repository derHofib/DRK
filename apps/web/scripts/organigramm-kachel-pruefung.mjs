/**
 * Browserpruefung "Organigramm anpassen" (Wunsch Dennis, 19.12.2026,
 * migrations/0115): Kachel-Angaben, Anordnen im Raster, "Position darunter".
 * Misst, nicht ansehen:
 *  - jede Kachel-Auswahl in Classic und Modern: keine Karte schneidet Inhalt
 *    ab (scrollHeight <= clientHeight) und keine Karte ist mehr als eine
 *    Zeile zu hoch (kartenHoehe() in baum.ts rechnet die Hoehe vorher);
 *  - Anordnen: eine Karte per Maus auf einen freien Platz ziehen, eine per
 *    Pfeiltaste, auf eine belegte Stelle ziehen bleibt wirkungslos, "Fertig"
 *    speichert fuer alle (nach Neuladen und fuer ein zweites Konto gleich);
 *  - "Position darunter": der Knopf erscheint nur mit organigramm.bearbeiten
 *    und legt die neue Position unter der Kachel an (Linie im Baum).
 *
 * Voraussetzung: API + Dev-Server und ein Traeger mit
 *   Geschaeftsfuehrung (Vollzugriff, Konto gfEmail) und darunter mindestens
 *   drei Positionen, einem Konto maEmail mit organigramm.ansehen +
 *   personendaten-sehen, aber OHNE organigramm.bearbeiten.
 *
 * Nutzung: node scripts/organigramm-kachel-pruefung.mjs <slug> <passwort> <gfEmail> <maEmail> [bildordner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, passwort, gfEmail, maEmail, bildordner] = process.argv;
if (!maEmail) {
  console.error("Nutzung: node scripts/organigramm-kachel-pruefung.mjs <slug> <passwort> <gfEmail> <maEmail> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
// Ein Pruefskript, das nichts misst, muss fehlschlagen (CLAUDE.md).
const ERWARTETE_MESSUNGEN = 50;
const browser = await chromium.launch(process.env.CHROMIUM_PFAD ? { executablePath: process.env.CHROMIUM_PFAD } : {});
const fehler = [];
let messungen = 0;
function pruefe(bedingung, beschreibung) {
  messungen++;
  if (!bedingung) fehler.push(beschreibung);
  console.log(`${bedingung ? "OK  " : "FAIL"} ${beschreibung}`);
}
const bild = async (page, name) => bildordner && page.screenshot({ path: `${bildordner}/${name}.png` });

async function anmelden(email, { viewport = { width: 1440, height: 1000 }, colorScheme = "light", design = "classic" } = {}) {
  const page = await browser.newPage({ viewport, colorScheme, deviceScaleFactor: bildordner ? 2 : 1 });
  await page.addInitScript((d) => localStorage.setItem("zimmerakte_design", d), design);
  await page.goto(BASIS, { waitUntil: "networkidle" });
  await page.fill("#mandantSlug", slug);
  await page.fill("#email", email);
  await page.fill("#passwort", passwort);
  await page.click('button[type="submit"]');
  await page.waitForSelector(".zv-content", { timeout: 10000 });
  await organigrammOeffnen(page);
  return page;
}
async function organigrammOeffnen(page) {
  await page.evaluate(() => {
    const knopf = [...document.querySelectorAll(".zv-sidebar button")].find((b) => b.textContent.includes("Organigramm"));
    knopf?.click();
  });
  await page.waitForSelector(".zv-organigramm-knoten");
}
const api = (page, methode, pfad, body) =>
  page.evaluate(
    async ([m, p, b]) => {
      const res = await fetch(`/api${p}`, {
        method: m,
        headers: { Authorization: `Bearer ${localStorage.getItem("zimmerakte_token")}`, "Content-Type": "application/json" },
        body: b ? JSON.stringify(b) : undefined,
      });
      return { status: res.status, body: await res.json().catch(() => null) };
    },
    [methode, pfad, body],
  );
async function neuLaden(page) {
  await page.reload({ waitUntil: "load" });
  await organigrammOeffnen(page);
}
/** Je Karte: schneidet sie ab, und wie viel Luft bleibt unter dem Inhalt? */
const kartenMasse = (page) =>
  page.$$eval(".zv-organigramm-knoten", (els) =>
    els.map((el) => {
      const innen = [...el.children].filter((c) => getComputedStyle(c).position !== "absolute");
      const unten = Math.max(...innen.map((c) => c.getBoundingClientRect().bottom));
      const r = el.getBoundingClientRect();
      const polsterUnten = parseFloat(getComputedStyle(el).paddingBottom) + parseFloat(getComputedStyle(el).borderBottomWidth);
      return { ueber: el.scrollHeight - el.clientHeight, luft: r.bottom - polsterUnten - unten };
    }),
  );

const AUSWAHLEN = [
  ["Vorgabe", ["accountTyp", "status", "name"]],
  ["nur Titel", []],
  ["alles", ["accountTyp", "status", "bild", "name", "einheit", "seit", "email"]],
  ["Bild ohne Name", ["bild"]],
  ["Name, E-Mail", ["name", "email"]],
];

// 1. Kachel-Angaben: Hoehe passt in beiden Stilen (Zoom 100 %, damit gemessene Pixel echte sind).
for (const design of ["classic", "modern"]) {
  const page = await anmelden(gfEmail, { design });
  for (const [name, felder] of AUSWAHLEN) {
    pruefe((await api(page, "PUT", "/organigramm/ansicht/felder", { felder })).status === 200, `${design}, ${name}: gespeichert`);
    await neuLaden(page);
    const masse = await kartenMasse(page);
    const abgeschnitten = masse.filter((m) => m.ueber > 0).length;
    // Ueber 20 px Luft heisst: kartenHoehe() rechnet eine Zeile zu viel.
    const zuHoch = masse.filter((m) => m.luft > 20).length;
    pruefe(masse.length >= 5 && abgeschnitten === 0, `${design}, ${name}: ${masse.length} Karten, keine schneidet ab`);
    pruefe(zuHoch === 0, `${design}, ${name}: keine Karte mit mehr als 20 px Luft (max ${Math.round(Math.max(...masse.map((m) => m.luft)))} px)`);
    if (name === "alles") await bild(page, `angaben-alles-${design}`);
  }
  await api(page, "PUT", "/organigramm/ansicht/felder", { felder: ["accountTyp", "status", "name"] });
  await page.close();
}

// 2. Kachel-Angaben ueber die Oberflaeche: Haken setzen wirkt sofort und bleibt.
{
  const page = await anmelden(maEmail);
  // Ein abgebrochener frueherer Lauf kann eine Auswahl hinterlassen haben.
  await api(page, "PUT", "/organigramm/ansicht/felder", { felder: ["accountTyp", "status", "name"] });
  await neuLaden(page);
  pruefe((await page.locator(".zv-organigramm-knoten-bild").count()) === 0, "Mitarbeiterin: zu Beginn keine Bilder");
  await page.click("button:has-text('Kachel-Angaben')");
  await page.check("label.zv-organigramm-angabe:has-text('Profilbild') input");
  await page.waitForSelector(".zv-organigramm-knoten-bild");
  pruefe((await page.locator(".zv-organigramm-knoten-bild").count()) >= 5, "Haken „Profilbild“: Bilder sofort da");
  await bild(page, "angaben-dialog");
  await page.click("[role=dialog] button:has-text('Schließen')");
  await neuLaden(page);
  pruefe((await page.locator(".zv-organigramm-knoten-bild").count()) >= 5, "nach Neuladen: Bilder bleiben");
  pruefe((await page.locator("button:has-text('Anordnen')").count()) === 0, "ohne „Organigramm ändern“: kein Knopf „Anordnen“");
  pruefe((await page.locator(".zv-organigramm-darunter").count()) === 0, "ohne „Organigramm ändern“: kein Knopf „Position darunter“");
  const gf = await anmelden(gfEmail);
  pruefe((await gf.locator(".zv-organigramm-knoten-bild").count()) === 0, "Geschäftsführung: ihre Kacheln bleiben ohne Bild (Auswahl ist persönlich)");
  await gf.close();
  await api(page, "PUT", "/organigramm/ansicht/felder", { felder: ["accountTyp", "status", "name"] });
  await page.close();
}

// 3. Anordnen im Raster.
{
  const page = await anmelden(gfEmail);
  await api(page, "DELETE", "/organigramm/ansicht/anordnung");
  await neuLaden(page);
  // 100 %: Pixel im Raster = Pixel am Bildschirm, das Ziehen rechnet sonst durch den Zoom.
  await page.evaluate(() => {
    const leiste = document.querySelector(".zv-organigramm-zoom-wert");
    return leiste?.textContent;
  });
  const ort = async (titel) => {
    const el = page.locator(".zv-organigramm-platz", { has: page.locator(`.zv-organigramm-knoten-titel:text-is("${titel}")`) }).first();
    return el.boundingBox();
  };
  await page.click("button:has-text('Anordnen')");
  await page.waitForSelector(".zv-organigramm-leinwand-raster");
  pruefe((await page.locator(".zv-organigramm-rasterzeile").count()) >= 3, "Anordnen: Rasterzeilen sichtbar");
  pruefe((await page.locator(".zv-organigramm-darunter").count()) === 0, "Anordnen: keine Knöpfe „Position darunter“ im Weg");

  const verw = await ort("Verwaltung");
  const gfOrt = await ort("Geschäftsführung");
  // Verwaltung neben die Geschaeftsfuehrung (gleiche Zeile, weit rechts) ziehen.
  const zielX = gfOrt.x + gfOrt.width * 2.5;
  await page.mouse.move(verw.x + verw.width / 2, verw.y + 20);
  await page.mouse.down();
  await page.mouse.move(zielX, gfOrt.y + 20, { steps: 12 });
  pruefe((await page.locator(".zv-organigramm-zielplatz:not(.zv-organigramm-zielplatz-belegt)").count()) === 1, "Ziehen: freier Zielplatz markiert");
  await bild(page, "anordnen-ziehen");
  await page.mouse.up();
  const verwNeu = await ort("Verwaltung");
  pruefe(Math.abs(verwNeu.y - gfOrt.y) < 2, `Verwaltung steht jetzt in der Zeile der Geschäftsführung (Δy ${Math.round(verwNeu.y - gfOrt.y)})`);

  // Auf eine belegte Stelle (die Geschaeftsfuehrung selbst) ziehen: nichts passiert.
  const bb = await ort("Bereichsleitung Süd");
  await page.mouse.move(bb.x + bb.width / 2, bb.y + 20);
  await page.mouse.down();
  await page.mouse.move(gfOrt.x + gfOrt.width / 2, gfOrt.y + 20, { steps: 12 });
  pruefe((await page.locator(".zv-organigramm-zielplatz-belegt").count()) === 1, "Ziehen auf belegten Platz: rot markiert");
  await page.mouse.up();
  const bbNachher = await ort("Bereichsleitung Süd");
  pruefe(Math.abs(bbNachher.x - bb.x) < 2 && Math.abs(bbNachher.y - bb.y) < 2, "… und die Karte bleibt, wo sie war");

  // Tastatur: Hauswirtschaft eine Zeile nach unten.
  const hw = await ort("Hauswirtschaft");
  await page.locator(".zv-organigramm-platz", { has: page.locator('.zv-organigramm-knoten-titel:text-is("Hauswirtschaft")') }).locator(".zv-organigramm-knoten").first().focus();
  await page.keyboard.press("ArrowDown");
  const hwNeu = await ort("Hauswirtschaft");
  pruefe(hwNeu.y > hw.y + 40, `Pfeil runter: Hauswirtschaft eine Zeile tiefer (Δy ${Math.round(hwNeu.y - hw.y)})`);
  await page.keyboard.press("ArrowRight");
  const hwRechts = await ort("Hauswirtschaft");
  pruefe(hwRechts.x > hwNeu.x + 50, `Pfeil rechts: eine halbe Kachel weiter (Δx ${Math.round(hwRechts.x - hwNeu.x)})`);

  // Keine zwei Karten ueberlappen.
  const kaesten = await page.$$eval(".zv-organigramm-platz", (els) => els.map((e) => e.getBoundingClientRect().toJSON()));
  let ueberlappt = 0;
  for (let i = 0; i < kaesten.length; i++)
    for (let j = i + 1; j < kaesten.length; j++) {
      const a = kaesten[i], b = kaesten[j];
      if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) ueberlappt++;
    }
  pruefe(ueberlappt === 0, `Anordnen: keine Karten übereinander (${kaesten.length} Karten)`);
  await bild(page, "anordnen-raster");

  await page.click("button:has-text('Fertig')");
  await page.waitForSelector(".zv-organigramm-leinwand-raster", { state: "detached" });
  const gespeichert = (await api(page, "GET", "/organigramm/ansicht")).body.anordnung;
  pruefe(gespeichert && Object.keys(gespeichert).length >= 6, `Fertig: Anordnung gespeichert (${gespeichert ? Object.keys(gespeichert).length : 0} Kacheln)`);
  const vorNeuladen = await ort("Verwaltung");
  await neuLaden(page);
  const nachNeuladen = await ort("Verwaltung");
  pruefe(Math.abs(vorNeuladen.x - nachNeuladen.x) < 2 && Math.abs(vorNeuladen.y - nachNeuladen.y) < 2, "nach Neuladen: Verwaltung am selben Platz");
  await bild(page, "anordnen-gespeichert");

  const ma = await anmelden(maEmail);
  const maVerw = await ma.locator(".zv-organigramm-platz", { has: ma.locator('.zv-organigramm-knoten-titel:text-is("Verwaltung")') }).first().boundingBox();
  const maGf = await ma.locator(".zv-organigramm-platz", { has: ma.locator('.zv-organigramm-knoten-titel:text-is("Geschäftsführung")') }).first().boundingBox();
  pruefe(Math.abs(maVerw.y - maGf.y) < 2, "zweites Konto: sieht dieselbe Anordnung (Verwaltung neben der Geschäftsführung)");
  pruefe((await api(ma, "PUT", "/organigramm/ansicht/anordnung", { plaetze: {} })).status === 403, "zweites Konto: darf die Anordnung nicht ändern (403)");
  await ma.close();

  // 4. Position darunter.
  const knopf = page.locator(".zv-organigramm-platz", { has: page.locator('.zv-organigramm-knoten-titel:text-is("Bereichsleitung Süd")') }).locator(".zv-organigramm-darunter");
  pruefe((await knopf.count()) === 1, "mit „Organigramm ändern“: Knopf „Position darunter“ an der Kachel");
  await knopf.click();
  await page.fill("#position-titel", "Teamleitung Süd");
  await page.selectOption("#position-account-typ", { index: 1 });
  await bild(page, "darunter-dialog");
  await page.click("[role=dialog] button[type=submit]");
  await page.waitForSelector('.zv-organigramm-knoten-titel:text-is("Teamleitung Süd")');
  const positionen = (await api(page, "GET", "/organigramm/positions")).body;
  const sued = positionen.find((p) => p.titel === "Bereichsleitung Süd");
  const team = positionen.find((p) => p.titel === "Teamleitung Süd");
  pruefe(team && team.parentPositionId === sued.id, "neue Position hängt unter „Bereichsleitung Süd“");
  const suedOrt = await ort("Bereichsleitung Süd");
  const teamOrt = await ort("Teamleitung Süd");
  pruefe(teamOrt.y > suedOrt.y + suedOrt.height, "… und steht im Bild darunter, obwohl eine feste Anordnung gilt");
  await bild(page, "darunter-angelegt");

  // "Automatisch anordnen" + Fertig loescht die Anordnung wieder.
  await page.click("button:has-text('Anordnen')");
  await page.click("button:has-text('Automatisch anordnen')");
  await page.click("button:has-text('Fertig')");
  await page.waitForSelector(".zv-organigramm-leinwand-raster", { state: "detached" });
  pruefe((await api(page, "GET", "/organigramm/ansicht")).body.anordnung === null, "Automatisch anordnen + Fertig: keine feste Anordnung mehr");

  // Handy: nichts laeuft waagerecht aus der Seite.
  const handy = await anmelden(gfEmail, { viewport: { width: 390, height: 844 } });
  const ueberlauf = await handy.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  pruefe(ueberlauf <= 0, `Handy 390 px: kein waagerechter Überlauf (${ueberlauf} px)`);
  await bild(handy, "handy");
  await handy.close();

  // Aufraeumen: die angelegte Position wieder deaktivieren.
  if (team) await api(page, "PATCH", `/organigramm/positions/${team.id}/deaktivieren`);
  await page.close();
}

await browser.close();
if (messungen < ERWARTETE_MESSUNGEN) fehler.push(`nur ${messungen} von ${ERWARTETE_MESSUNGEN} Messungen`);
console.log(fehler.length ? `\n${fehler.length} Fehler` : `\nAlle ${messungen} Messungen bestanden.`);
process.exit(fehler.length ? 1 : 0);
