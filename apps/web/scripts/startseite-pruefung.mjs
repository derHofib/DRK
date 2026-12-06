/**
 * Browserpruefung "Startseite am Konto" (Konzept Dashboard, Stufe 1,
 * Migration 0099). Misst:
 *   - Vorgabe: die Leitung sieht alle 19 Widgets der Vorlage, die
 *     Mitarbeiterin ohne Koordinationsrecht weniger; ihre Galerie bietet
 *     "Aufgaben im Haus" nicht an und genau die Typen, die der Server meldet;
 *   - Bearbeiten: Leiste je Widget nur im Bearbeiten-Modus, nichts ragt aus
 *     seiner Kachel; Widget aus der Galerie hinzufuegen, auf S stellen,
 *     Schwelle und Titel im Zahnrad setzen, "Fertig" -- nach dem Neuladen
 *     steht es noch da, mit Einstellungszeile und derselben Zahl wie die
 *     Berichtszeilen in "Zu erledigen";
 *   - "Abbrechen" verwirft ein Entfernen;
 *   - Handy: Liste statt Raster, Hoch/Runter tauscht die Handy-Reihenfolge
 *     (gespeichert am Konto), kleine Kennzahlen stehen zu zweit in einer Reihe;
 *   - Uebernahme: eine fruehere Anpassung im localStorage (Sichtbarkeit,
 *     Abschnitte) wird beim ersten Oeffnen am Konto gespeichert;
 *   - kein waagerechter Ueberlauf: 1440, 1024 und 390 px, hell und dunkel,
 *     Classic und Modern.
 *
 * Voraussetzung: API + Dev-Server laufen; Traeger mit Leitung (alle
 * Rechte), Einrichtungsleitung und Mitarbeiterin (ohne aufgaben/koordinieren), mindestens zwei Haeuser. Setzt am Ende die
 * Startseiten aller drei Konten zurueck, laeuft also beliebig oft.
 *
 * Nutzung: node scripts/startseite-pruefung.mjs <slug> <leitung> <einrichtungsleitung> <mitarbeiterin> <passwort> [bildordner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, leitung, elEmail, maEmail, passwort, bildordner] = process.argv;
if (!slug || !leitung || !elEmail || !maEmail || !passwort) {
  console.error("Nutzung: node scripts/startseite-pruefung.mjs <slug> <leitung> <einrichtungsleitung> <mitarbeiterin> <passwort> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
// Ein Pruefskript, das nichts misst, muss fehlschlagen (CLAUDE.md).
const ERWARTETE_MESSUNGEN = 42;
const browser = await chromium.launch(process.env.CHROMIUM_PFAD ? { executablePath: process.env.CHROMIUM_PFAD } : {});
const fehler = [];
let messungen = 0;
function pruefe(bedingung, beschreibung) {
  messungen++;
  if (!bedingung) fehler.push(beschreibung);
  console.log(`${bedingung ? "OK  " : "FAIL"} ${beschreibung}`);
}

/** Seite breiter als das Fenster, oder ein sichtbares Kind ragt aus seiner Kachel. */
const ueberlauf = (page) =>
  page.evaluate(() => {
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth) return "Seite";
    for (const k of document.querySelectorAll(".zv-raster-kachel, .zv-handy-eintrag, .zv-startseite-leiste")) {
      const r = k.getBoundingClientRect();
      if (r.width === 0) continue;
      for (const e of k.querySelectorAll("*")) {
        const b = e.getBoundingClientRect();
        if (b.width === 0) continue;
        // Breite Tabellen und Filterknoepfe scrollen absichtlich in sich selbst.
        const scrollt = e.parentElement?.closest(".zv-karten-liste, .zv-segmented");
        if (scrollt && k.contains(scrollt)) continue;
        if (b.right > r.right + 0.5 || b.left < r.left - 0.5) return `${k.getAttribute("data-kachel") ?? k.className} > ${e.tagName}.${e.className}`;
      }
    }
    return null;
  });
const bild = async (page, name, fullPage = true) => bildordner && page.screenshot({ path: `${bildordner}/${name}.png`, fullPage });

async function anmelden(email, viewport = { width: 1440, height: 1000 }, vorher) {
  const context = await browser.newContext({ viewport, colorScheme: "light", deviceScaleFactor: bildordner ? 2 : 1 });
  const page = await context.newPage();
  page.on("pageerror", (e) => fehler.push(`Seitenfehler: ${e.message}`));
  await page.goto(BASIS, { waitUntil: "networkidle" });
  if (vorher) await page.evaluate(vorher);
  await page.fill("#mandantSlug", slug);
  await page.fill("#email", email);
  await page.fill("#passwort", passwort);
  await page.click('button[type="submit"]');
  await page.waitForSelector(".zv-content", { timeout: 10000 });
  return page;
}

const api = (page, pfad, methode = "GET") =>
  page.evaluate(
    async ([p, m]) => {
      const r = await fetch(`/api${p}`, { method: m, headers: { Authorization: `Bearer ${localStorage.getItem("zimmerakte_token")}` } });
      return r.ok ? r.json() : { status: r.status };
    },
    [pfad, methode],
  );

async function heuteBereit(page) {
  await page.waitForSelector(".zv-raster-kachel", { timeout: 10000 });
  // networkidle kommt nach dem Anmelden nie (Ereignisstrom fuer den Chat).
  await page.waitForTimeout(1500);
}

const kachelAnzahl = (page) => page.locator(".zv-raster-kachel").count();

// ---------------------------------------------------------------------------
// Leitung: Vorgabe, Bearbeiten, Speichern
// ---------------------------------------------------------------------------
{
  const page = await anmelden(leitung);
  await api(page, "/startseite", "DELETE");
  await page.reload({ waitUntil: "load" });
  await heuteBereit(page);
  pruefe((await kachelAnzahl(page)) === 19, `Leitung sieht die Vorlage mit 19 Widgets (${await kachelAnzahl(page)})`);
  pruefe((await page.locator(".zv-raster-werkzeuge").count()) === 0, "Ohne Bearbeiten keine Leiste und kein Griff");
  await bild(page, "startseite-1-heute-classic-hell");

  await page.click('button:has-text("Anpassen")');
  pruefe((await page.locator(".zv-raster-werkzeuge").count()) === 19, "Bearbeiten: jede Kachel hat ihre Leiste");
  pruefe((await ueberlauf(page)) === null, `Bearbeiten 1440: nichts ragt aus seiner Kachel (${await ueberlauf(page)})`);
  await bild(page, "startseite-2-bearbeiten-classic-hell", false);

  // Abbrechen verwirft ein Entfernen.
  await page.click('[data-kachel="std-termine"] button[aria-label$="entfernen"]');
  pruefe((await kachelAnzahl(page)) === 18, "Entfernen nimmt das Widget aus dem Entwurf");
  await page.click('.zv-startseite-leiste button:has-text("Abbrechen")');
  pruefe((await kachelAnzahl(page)) === 19, "Abbrechen stellt es wieder her");

  // Hinzufuegen, klein stellen, einstellen, speichern.
  await page.click('button:has-text("Anpassen")');
  await page.click('.zv-startseite-leiste button:has-text("Widget hinzufügen")');
  await page.waitForSelector('.zv-galerie-eintrag[data-typ="ohneTagesbericht"]');
  await bild(page, "startseite-3-galerie-classic-hell", false);
  await page.click('.zv-galerie-eintrag[data-typ="ohneTagesbericht"]');
  pruefe((await kachelAnzahl(page)) === 20, "Galerie fügt das Widget an");
  const neu = page.locator(".zv-raster-kachel").last();
  await neu.locator('.zv-widget-groessen button:has-text("S")').click();
  pruefe((await neu.getAttribute("data-halb")) !== null, "S-Knopf stellt auf klein (halb breit auf dem Handy)");
  await neu.locator('button[aria-label$="einstellen"]').click();
  await page.fill("#widget-titel", "Bericht älter 3 Tage");
  await page.selectOption("#widget-schwelle", "3");
  await bild(page, "startseite-4-einstellen-classic-hell", false);
  await page.click('.zv-seitenpanel button[aria-label="Schließen"]');
  const gespeichert = page.waitForResponse((r) => r.url().endsWith("/api/startseite") && r.request().method() === "PUT");
  await page.click('.zv-startseite-leiste button:has-text("Fertig")');
  pruefe((await gespeichert).ok(), "Fertig speichert am Konto");

  await page.reload({ waitUntil: "load" });
  await heuteBereit(page);
  const kachel = page.locator('.zv-raster-kachel:has-text("Bericht älter 3 Tage")');
  pruefe((await kachel.count()) === 1, "Nach dem Neuladen steht das neue Widget noch da");
  pruefe((await kachel.locator(".zv-kachel-zeile").innerText()).includes("älter als 3 Tage"), "Einstellungszeile nennt die Schwelle");
  const zahl = Number(await kachel.locator(".zv-stat-wert").innerText());
  const berichte = await page.locator('[data-kachel="std-zu-erledigen"] .zv-pill:text-is("Bericht")').count();
  // Im Dev-Seed liegen Berichte 1 oder 9 Tage zurueck: Schwelle 3 und 7 treffen dieselben.
  pruefe(zahl === berichte && zahl > 0, `Zahl im Widget (${zahl}) = Berichtszeilen in „Zu erledigen“ (${berichte})`);

  // Ueberlauf in drei Breiten, hell/dunkel, Classic/Modern -- auf derselben
  // Seite umgeschaltet, damit die Drossel (100 Anfragen/min) nicht greift.
  for (const breite of [1440, 1024, 390]) {
    await page.setViewportSize({ width: breite, height: 900 });
    for (const schema of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: schema });
      for (const design of ["classic", "modern"]) {
        await page.evaluate((d) => {
          if (d === "modern") document.documentElement.dataset.design = "modern";
          else delete document.documentElement.dataset.design;
        }, design);
        await page.waitForTimeout(100);
        const u = await ueberlauf(page);
        pruefe(u === null, `Heute ${breite}px ${schema} ${design}: kein Überlauf${u ? ` (${u})` : ""}`);
        if (breite !== 1024 && (schema === "light") === (design === "classic")) await bild(page, `startseite-5-heute-${breite}-${design}-${schema === "light" ? "hell" : "dunkel"}`);
      }
    }
  }

  // Handy: zwei kleine Kennzahlen nebeneinander, Liste statt Raster.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "light" });
  await page.evaluate(() => delete document.documentElement.dataset.design);
  const oben = async (id) => (await page.locator(`[data-kachel="${id}"]`).boundingBox()).y;
  pruefe(Math.abs((await oben("std-rechnungen")) - (await oben("std-storno"))) < 1, "Handy: Rechnungen und Storno-Anträge stehen in einer Reihe");
  await page.click('button:has-text("Anpassen")');
  pruefe(await page.locator(".zv-handy-liste").isVisible(), "Handy: Bearbeiten zeigt die Liste");
  pruefe(!(await page.locator(".zv-raster").isVisible()), "Handy: das Raster ist dabei ausgeblendet");
  pruefe((await ueberlauf(page)) === null, `Handy-Liste: kein Überlauf (${await ueberlauf(page)})`);
  await bild(page, "startseite-6-handy-liste-classic-hell", false);
  const vorher = await api(page, "/startseite");
  const zweiter = [...vorher.widgets].sort((a, b) => a.handy - b.handy)[1];
  await page.locator(".zv-handy-eintrag").nth(1).locator('button[aria-label$="nach oben"]').click();
  const handyGespeichert = page.waitForResponse((r) => r.url().endsWith("/api/startseite") && r.request().method() === "PUT");
  await page.click('.zv-startseite-leiste button:has-text("Fertig")');
  await handyGespeichert;
  const nachher = await api(page, "/startseite");
  pruefe([...nachher.widgets].sort((a, b) => a.handy - b.handy)[0].id === zweiter.id, "Hoch tauscht die Handy-Reihenfolge, am Konto gespeichert");
  const desktopGleich = vorher.widgets.every((w) => {
    const n = nachher.widgets.find((x) => x.id === w.id);
    return n && n.x === w.x && n.y === w.y;
  });
  pruefe(desktopGleich, "Die Anordnung am Rechner bleibt dabei unverändert");

  // Modern dunkel als Bild vom Bearbeiten am Rechner.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.evaluate(() => (document.documentElement.dataset.design = "modern"));
  await page.click('button:has-text("Anpassen")');
  pruefe((await ueberlauf(page)) === null, "Bearbeiten Modern dunkel: kein Überlauf");
  await bild(page, "startseite-7-bearbeiten-modern-dunkel", false);
  await page.click('.zv-startseite-leiste button:has-text("Abbrechen")');

  await api(page, "/startseite", "DELETE");
  await page.context().close();
}

// ---------------------------------------------------------------------------
// Mitarbeiterin: nur, wofuer das Recht da ist
// ---------------------------------------------------------------------------
{
  const page = await anmelden(maEmail);
  await api(page, "/startseite", "DELETE");
  await page.reload({ waitUntil: "load" });
  await heuteBereit(page);
  const n = await kachelAnzahl(page);
  pruefe(n < 19 && n > 0, `Mitarbeiterin sieht weniger Widgets als die Leitung (${n})`);
  pruefe((await page.locator('[data-kachel="std-im-haus"]').count()) === 0, "Ohne Koordinationsrecht keine „Aufgaben im Haus“");
  await page.click('button:has-text("Anpassen")');
  await page.click('.zv-startseite-leiste button:has-text("Widget hinzufügen")');
  await page.waitForSelector(".zv-galerie-eintrag");
  pruefe((await page.locator('.zv-galerie-eintrag[data-typ="aufgabenImHaus"]').count()) === 0, "Galerie bietet „Aufgaben im Haus“ nicht an");
  const angeboten = (await page.locator(".zv-galerie-eintrag").evaluateAll((l) => l.map((e) => e.dataset.typ))).sort().join(",");
  pruefe(angeboten === [...(await api(page, "/startseite")).verfuegbar].sort().join(","), "Galerie bietet genau die Typen an, für die der Server das Recht meldet");
  pruefe((await page.locator('.zv-galerie-eintrag[data-typ="meineAufgaben"]').count()) === 1, "Galerie bietet „Meine Aufgaben“ an");
  await page.context().close();
}

// ---------------------------------------------------------------------------
// Uebernahme der frueheren Anpassung aus dem localStorage
// ---------------------------------------------------------------------------
{
  const page = await anmelden(elEmail);
  await api(page, "/startseite", "DELETE");
  const ich = await api(page, "/benutzer/ich");
  await page.evaluate((id) => {
    localStorage.removeItem(`zimmerakte_startseite_uebernommen_${id}`);
    localStorage.setItem("zimmerakte_dashboard_sichtbarkeit", JSON.stringify({ kostenuebersicht: true, termine: false, tagesberichte: false }));
    localStorage.setItem(`zimmerakte_heute_abschnitte_${id}`, JSON.stringify([{ id: "abschnitt-meinhaus", titel: "Mein Haus" }]));
    localStorage.setItem(`zimmerakte_heute_layout_${id}_v2`, JSON.stringify({ "abschnitt-meinhaus": { x: 0, y: 0, w: 12, h: 3 }, kostenuebersicht: { x: 0, y: 3, w: 8, h: 16 } }));
  }, ich.id);
  await page.reload({ waitUntil: "load" });
  await heuteBereit(page);
  const s = await api(page, "/startseite");
  pruefe(s.angepasst === true, "Frühere Anpassung wurde am Konto gespeichert");
  pruefe(s.widgets.some((w) => w.typ === "kostenuebernahmen" && w.groesse === "L"), "Eingeblendete Kostenübernahmen sind übernommen (groß)");
  pruefe(!s.widgets.some((w) => w.typ === "termine"), "Ausgeblendete Termine bleiben weg");
  pruefe(s.widgets.some((w) => w.typ === "ueberschrift" && w.einstellungen.titel === "Mein Haus" && w.y === 0), "Eigener Abschnitt wird zur Überschrift oben");
  const z = s.widgets.find((w) => w.typ === "zuErledigen");
  pruefe(!!z && !(z.einstellungen.quellen ?? []).includes("tagesberichte") && (z.einstellungen.quellen ?? []).includes("hzl"), "Ausgeblendete Tagesberichte werden zur abgeschalteten Quelle in „Zu erledigen“");
  // Ein zweites Oeffnen uebernimmt nicht erneut (sonst kaeme ein Zuruecksetzen nie an).
  await api(page, "/startseite", "DELETE");
  await page.reload({ waitUntil: "load" });
  await heuteBereit(page);
  pruefe((await api(page, "/startseite")).angepasst === false, "Nach Zurücksetzen wird nicht erneut übernommen");
  await page.context().close();
}

await browser.close();
console.log(`\n${messungen} Messungen, ${fehler.length} Fehler`);
if (messungen < ERWARTETE_MESSUNGEN) {
  console.error(`Zu wenige Messungen: ${messungen} statt ${ERWARTETE_MESSUNGEN}`);
  process.exit(1);
}
if (fehler.length) {
  for (const f of fehler) console.error("FEHLER:", f);
  process.exit(1);
}
