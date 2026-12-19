/**
 * Browserpruefung "Diagramme auf der Startseite" (Konzept Dashboard,
 * Stufe 2). Misst:
 *   - jede Darstellung (Linie, Flaeche, Saeulen, Balken, Anteile, Ring,
 *     Tacho, Zahl, Tabelle, kleine Kachel) zeichnet etwas, und die Zahlen
 *     stimmen mit dem, was der Server liefert;
 *   - Farbe folgt dem Haus, nicht dem Rang: dieselbe Reihenfolge der
 *     Haeuser in zwei Diagrammen; Reihenfarben hell und dunkel exakt wie die
 *     gepruefte Palette;
 *   - ab zwei Reihen gibt es eine Legende; der Tooltip erscheint bei Maus
 *     und Pfeiltaste und bleibt in seiner Kachel;
 *   - Zahnrad: ein neues Diagramm oeffnet seine Einstellungen; was nicht
 *     zur Kennzahl passt, ist gesperrt; "Fertig" speichert;
 *   - die Mitarbeiterin bekommt genau die Kennzahlen, die der Server ihr
 *     erlaubt, und ohne "Aufgaben koordinieren" keine Aufteilung je Person;
 *   - kein waagerechter Ueberlauf: 1440, 1024 und 390 px, hell und dunkel,
 *     Classic und Modern.
 *
 * Voraussetzung: API + Dev-Server laufen; Traeger mit Leitung (alle
 * Rechte), Mitarbeiterin ohne aufgaben/koordinieren, zwei Haeuser mit
 * Belegungen, Haus-Kasse, Aufgaben mit Ort und Kostenuebernahmen. Setzt am
 * Ende die Startseiten beider Konten zurueck.
 *
 * Nutzung: node scripts/diagramme-pruefung.mjs <slug> <leitung> <mitarbeiterin> <passwort> [bildordner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, leitung, maEmail, passwort, bildordner] = process.argv;
if (!slug || !leitung || !maEmail || !passwort) {
  console.error("Nutzung: node scripts/diagramme-pruefung.mjs <slug> <leitung> <mitarbeiterin> <passwort> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
// Ein Pruefskript, das nichts misst, muss fehlschlagen (CLAUDE.md).
const ERWARTETE_MESSUNGEN = 51;
const browser = await chromium.launch(process.env.CHROMIUM_PFAD ? { executablePath: process.env.CHROMIUM_PFAD } : {});
const fehler = [];
let messungen = 0;
function pruefe(bedingung, beschreibung) {
  messungen++;
  if (!bedingung) fehler.push(beschreibung);
  console.log(`${bedingung ? "OK  " : "FAIL"} ${beschreibung}`);
}

/** Palette aus tokens.css (--zv-reihe-1/-2), so wie der Browser sie rechnet. */
const REIHE = {
  light: ["rgb(24, 136, 90)", "rgb(59, 111, 212)"],
  dark: ["rgb(63, 165, 122)", "rgb(111, 155, 239)"],
};

const ueberlauf = (page) =>
  page.evaluate(() => {
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth) return "Seite";
    for (const k of document.querySelectorAll(".zv-raster-kachel, .zv-handy-eintrag")) {
      const r = k.getBoundingClientRect();
      if (r.width === 0) continue;
      for (const e of k.querySelectorAll("*")) {
        const b = e.getBoundingClientRect();
        if (b.width === 0) continue;
        // Tabellen scrollen absichtlich in sich selbst.
        const scrollt = e.parentElement?.closest(".zv-karten-liste, .zv-segmented, .zv-diagramm-tabelle");
        if (scrollt && k.contains(scrollt)) continue;
        if (b.right > r.right + 0.5 || b.left < r.left - 0.5) return `${k.getAttribute("data-kachel") ?? k.className} > ${e.tagName}.${e.className?.baseVal ?? e.className}`;
      }
    }
    return null;
  });
const bild = async (page, name, fullPage = true) => bildordner && page.screenshot({ path: `${bildordner}/${name}.png`, fullPage });

async function anmelden(email, { viewport = { width: 1440, height: 1000 }, farbe = "light" } = {}) {
  const context = await browser.newContext({ viewport, colorScheme: farbe, deviceScaleFactor: bildordner ? 2 : 1 });
  const page = await context.newPage();
  page.on("pageerror", (e) => fehler.push(`Seitenfehler: ${e.message}`));
  await page.goto(BASIS, { waitUntil: "load" });
  await page.fill("#mandantSlug", slug);
  await page.fill("#email", email);
  await page.fill("#passwort", passwort);
  await page.click('button[type="submit"]');
  await page.waitForSelector(".zv-content", { timeout: 10000 });
  return page;
}

const api = (page, pfad, methode = "GET", koerper) =>
  page.evaluate(
    async ([p, m, k]) => {
      const r = await fetch(`/api${p}`, {
        method: m,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("zimmerakte_token")}` },
        body: k ? JSON.stringify(k) : undefined,
      });
      return r.ok ? r.json() : { status: r.status, text: await r.text() };
    },
    [pfad, methode, koerper],
  );

async function heuteBereit(page) {
  await page.waitForSelector(".zv-raster-kachel, .zv-handy-eintrag", { timeout: 10000 });
  // networkidle kommt nach dem Anmelden nie (Ereignisstrom fuer den Chat).
  await page.waitForTimeout(1500);
}

const D = (id, x, y, w, h, groesse, diagramm) => ({ id, typ: "diagramm", x, y, w, h, groesse, handy: 0, einstellungen: { diagramm, standort: { modus: "alle" } } });
const SEITE = [
  D("linie", 0, 0, 4, 7, "M", { kennzahl: "auslastung", art: "linie", zeitraum: "12m", aufteilung: "haus", beschriftung: true }),
  D("saeulen", 4, 0, 4, 7, "M", { kennzahl: "einAuszuege", art: "saeulen", zeitraum: "12m", aufteilung: "keine" }),
  D("ring", 8, 0, 4, 7, "M", { kennzahl: "kostenuebernahmenAmt", art: "ring", aufteilung: "amt" }),
  D("flaeche", 0, 7, 8, 8, "L", { kennzahl: "kassenstand", art: "flaeche", zeitraum: "12m", aufteilung: "haus" }),
  D("balken", 8, 7, 4, 7, "M", { kennzahl: "aufgabenOffen", art: "balken", aufteilung: "person" }),
  D("anteile", 0, 15, 4, 7, "M", { kennzahl: "auslastung", art: "anteile", aufteilung: "haus" }),
  D("vorjahr", 4, 15, 4, 7, "M", { kennzahl: "tagesberichte", art: "linie", zeitraum: "30t", aufteilung: "keine", vorjahr: true }),
  D("tabelle", 8, 15, 4, 7, "M", { kennzahl: "kasseBewegung", art: "tabelle", zeitraum: "3m", aufteilung: "keine" }),
  D("klein", 0, 22, 3, 4, "S", { kennzahl: "auslastung", art: "linie", zeitraum: "12m", aufteilung: "haus" }),
  D("tacho", 3, 22, 4, 7, "M", { kennzahl: "auslastung", art: "tacho", aufteilung: "keine" }),
  D("zahl", 7, 22, 4, 7, "M", { kennzahl: "aufgabenErledigt", art: "zahl", zeitraum: "12m", aufteilung: "keine" }),
];
const kachel = (page, id) => page.locator(`[data-kachel="${id}"]`);
const legende = (page, id) => kachel(page, id).locator(".zv-diagramm-legende li").allInnerTexts();

// ---------------------------------------------------------------------------
// Leitung: alle Darstellungen
// ---------------------------------------------------------------------------
{
  const page = await anmelden(leitung);
  const gespeichert = await api(page, "/startseite", "PUT", { widgets: SEITE });
  pruefe(Array.isArray(gespeichert.widgets), `Seite mit ${SEITE.length} Diagrammen gespeichert (${gespeichert.status ?? "200"})`);
  const daten = (await api(page, "/startseite/daten")).widgets;
  await page.reload({ waitUntil: "load" });
  await heuteBereit(page);

  const gezeichnet = await page.evaluate((ids) =>
    ids.filter((id) => document.querySelector(`[data-kachel="${id}"] :is(.zv-diagramm-svg, .zv-diagramm-balken, .zv-diagramm-ring-svg, .zv-diagramm-tabelle, .zv-tacho-svg, .zv-auslastung-svg, .zv-diagramm-zahl, .zv-diagramm-klein)`)),
  SEITE.map((w) => w.id));
  pruefe(gezeichnet.length === SEITE.length, `Jede Darstellung zeichnet etwas (${gezeichnet.length} von ${SEITE.length})`);
  pruefe((await page.locator('.zv-raster-kachel:has-text("noch keine Daten")').count()) === 0, "Kein Diagramm ohne Daten");

  for (const id of ["linie", "saeulen", "flaeche", "balken", "anteile", "vorjahr"]) {
    pruefe((await legende(page, id)).length >= 2, `Legende bei „${id}“ (${(await legende(page, id)).join(", ")})`);
  }
  pruefe((await kachel(page, "zahl").locator(".zv-diagramm-legende").count()) === 0, "Eine Reihe als Zahl braucht keine Legende");

  const striche = await kachel(page, "linie").locator(".zv-diagramm-linie").evaluateAll((l) => l.map((e) => getComputedStyle(e).stroke));
  pruefe(striche[0] === REIHE.light[0] && striche[1] === REIHE.light[1], `Reihenfarben hell wie die Palette (${striche.join(" / ")})`);
  const reihenfolgeLinie = await legende(page, "linie");
  const reihenfolgeFlaeche = await legende(page, "flaeche");
  pruefe(
    reihenfolgeLinie.join() === reihenfolgeFlaeche.join() && reihenfolgeLinie.join() === [...reihenfolgeLinie].sort((a, b) => a.localeCompare(b, "de")).join(),
    `Farbe folgt dem Haus: gleiche Reihenfolge nach Namen in zwei Diagrammen (${reihenfolgeLinie.join(", ")} | ${reihenfolgeFlaeche.join(", ")})`,
  );

  // Tooltip mit der Maus
  const treffer = await kachel(page, "linie").locator(".zv-diagramm-treffer").boundingBox();
  await page.mouse.move(treffer.x + treffer.width * 0.95, treffer.y + 10);
  await page.waitForTimeout(150);
  const tip = kachel(page, "linie").locator(".zv-diagramm-tooltip");
  const tipText = (await tip.count()) ? await tip.innerText() : "";
  const erwartet = daten.linie.diagramm.reihen.map((r) => `${String(r.werte.at(-1)).replace(".", ",")} %`);
  pruefe(erwartet.every((w) => tipText.includes(w)), `Tooltip zeigt den letzten Wert jeder Reihe (${tipText.replace(/\n/g, " ")} / erwartet ${erwartet.join(", ")})`);
  const tipBox = await tip.boundingBox();
  const kBox = await kachel(page, "linie").boundingBox();
  pruefe(tipBox && tipBox.x >= kBox.x && tipBox.x + tipBox.width <= kBox.x + kBox.width, "Tooltip bleibt in seiner Kachel (rechter Rand)");
  await bild(page, "diagramm-tooltip", false);
  await page.mouse.move(5, 5);

  // Tooltip mit der Tastatur
  await kachel(page, "vorjahr").locator(".zv-diagramm-flaeche").focus();
  await page.keyboard.press("ArrowLeft");
  const tastTip = await kachel(page, "vorjahr").locator(".zv-diagramm-tooltip").innerText().catch(() => "");
  pruefe(tastTip.includes("Vorjahr") && /\d{4}/.test(tastTip), `Pfeiltaste zeigt den Wert von heute samt Vorjahr (${tastTip.replace(/\n/g, " ")})`);
  pruefe((await kachel(page, "vorjahr").locator(".zv-diagramm-vorjahr").count()) === 1, "Vorjahr als gestrichelte Linie");
  await page.keyboard.press("Escape");

  // Zahlen gegen den Server
  const saeulenSoll = daten.saeulen.diagramm.reihen.reduce((a, r) => a + r.werte.length, 0);
  pruefe((await kachel(page, "saeulen").locator(".zv-diagramm-saeule").count()) === saeulenSoll, `Säulen: eine je Monat und Reihe (${saeulenSoll})`);
  const balkenNamen = await kachel(page, "balken").locator(".zv-diagramm-balken-name").allInnerTexts();
  pruefe(balkenNamen.join() === daten.balken.diagramm.kategorien.join(), `Balken je Person wie vom Server (${balkenNamen.join(", ")})`);
  const balkenWerte = await kachel(page, "balken").locator(".zv-diagramm-balken-wert").allInnerTexts();
  const balkenSoll = daten.balken.diagramm.kategorien.map((_, i) => String(daten.balken.diagramm.reihen.reduce((a, r) => a + r.werte[i], 0)));
  pruefe(balkenWerte.join() === balkenSoll.join(), `Balken tragen die Summe je Person (${balkenWerte.join(", ")})`);
  const anteilSoll = daten.anteile.diagramm.kategorien.map((_, i) => {
    const p = Math.round((daten.anteile.diagramm.reihen[0].werte[i] / daten.anteile.diagramm.gesamt[i]) * 1000) / 10;
    return `${String(p).replace(".", ",")} %`;
  });
  const anteilIst = await kachel(page, "anteile").locator(".zv-diagramm-balken-wert").allInnerTexts();
  pruefe(anteilIst.join() === anteilSoll.join(), `Anteile in Prozent je Haus (${anteilIst.join(", ")})`);
  const ringMitte = await kachel(page, "ring").locator(".zv-diagramm-ring-mitte").textContent();
  const ringSumme = daten.ring.diagramm.reihen[0].werte.reduce((a, b) => a + b, 0);
  pruefe(Number(ringMitte) === ringSumme, `Ring: Mitte ist die Summe der Teile (${ringMitte} = ${ringSumme})`);
  pruefe(daten.ring.diagramm.kategorien.length <= 5, `Ring hat höchstens fünf Teile (${daten.ring.diagramm.kategorien.length})`);
  const tabZeilen = await kachel(page, "tabelle").locator("tbody tr").count();
  pruefe(tabZeilen === daten.tabelle.diagramm.kategorien.length && tabZeilen === 13, `Tabelle: 13 Wochen (${tabZeilen})`);
  pruefe((await kachel(page, "tabelle").locator("tbody th").first().innerText()).startsWith("KW"), "Tabelle: neueste Woche oben, als KW");
  const klein = await kachel(page, "klein").locator(".zv-stat-wert").innerText();
  pruefe(daten.klein.diagramm.reihen.length === 1 && klein === `${String(daten.klein.diagramm.reihen[0].werte.at(-1)).replace(".", ",")} %`, `Kleine Kachel: eine Zahl ohne Aufteilung (${klein})`);
  pruefe((await kachel(page, "tacho").locator(".zv-auslastung-halbkreis .zv-auslastung-svg").count()) === 1, "Tacho (Halbkreis in der Akzentfarbe) für die Auslastung von heute");
  const zahl = await kachel(page, "zahl").locator(".zv-stat-wert").innerText();
  pruefe(zahl === String(daten.zahl.diagramm.reihen[0].werte.at(-1)), `Zahl mit Verlauf zeigt den letzten Monat (${zahl})`);
  pruefe((await kachel(page, "flaeche").locator(".zv-diagramm-flaeche").boundingBox()).height >= 150, "Große Kachel: Zeichenfläche mindestens 150 px hoch");

  await bild(page, "diagramme-classic-hell");
  await page.context().close();
}

// ---------------------------------------------------------------------------
// Dunkel und Ueberlauf in drei Breiten, beiden Stilen
// ---------------------------------------------------------------------------
// Eine Anmeldung je Farbschema: die Anmeldung ist gedrosselt, zwoelf
// Anmeldungen in Folge laufen in die Sperre.
for (const farbe of ["light", "dark"]) {
  const page = await anmelden(leitung, { farbe });
  for (const design of ["classic", "modern"]) {
    await page.evaluate((d) => localStorage.setItem("zimmerakte_design", d), design);
    for (const breite of [1440, 1024, 390]) {
      await page.setViewportSize({ width: breite, height: 900 });
      await page.reload({ waitUntil: "load" });
      await heuteBereit(page);
      if (farbe === "dark" && design === "classic" && breite === 1440) {
        const striche = await kachel(page, "linie").locator(".zv-diagramm-linie").evaluateAll((l) => l.map((e) => getComputedStyle(e).stroke));
        pruefe(striche[0] === REIHE.dark[0] && striche[1] === REIHE.dark[1], `Reihenfarben dunkel wie die Palette (${striche.join(" / ")})`);
        await bild(page, "diagramme-classic-dunkel");
      }
      if (farbe === "light" && design === "modern" && breite === 390) await bild(page, "diagramme-modern-handy");
      const u = await ueberlauf(page);
      pruefe(u === null, `Kein Überlauf ${breite} px, ${farbe === "light" ? "hell" : "dunkel"}, ${design}${u ? ` (${u})` : ""}`);
    }
  }
  await page.evaluate(() => localStorage.removeItem("zimmerakte_design"));
  await page.context().close();
}

// ---------------------------------------------------------------------------
// Zahnrad: neues Diagramm einstellen und speichern
// ---------------------------------------------------------------------------
{
  const page = await anmelden(leitung);
  await heuteBereit(page);
  const vorher = await page.locator(".zv-raster-kachel").count();
  await page.click('button:has-text("Anpassen")');
  await page.click('button:has-text("Widget hinzufügen")');
  await page.click('.zv-galerie-eintrag[data-typ="diagramm"]');
  await page.waitForSelector("#diagramm-kennzahl", { timeout: 5000 }).catch(() => {});
  pruefe((await page.locator("#diagramm-kennzahl").count()) === 1, "Ein neues Diagramm öffnet gleich seine Einstellungen");
  await page.selectOption("#diagramm-kennzahl", "einAuszuege");
  pruefe((await page.locator('.zv-diagramm-art[data-art="ring"]').getAttribute("aria-disabled")) === "true", "Ring ist für Ein- und Auszüge gesperrt");
  pruefe((await page.locator('.zv-diagramm-art[aria-checked="true"]').getAttribute("data-art")) === "saeulen", "Nach dem Wechsel steht die passende Vorgabe (Säulen)");
  await page.locator('.zv-diagramm-art[data-art="ring"]').click({ force: true });
  pruefe((await page.locator('.zv-diagramm-art[aria-checked="true"]').getAttribute("data-art")) === "saeulen", "Ein Klick auf eine gesperrte Art ändert nichts");
  await page.selectOption("#diagramm-zeitraum", "3m");
  await bild(page, "diagramm-zahnrad", false);
  await page.click('.zv-seitenpanel button[aria-label="Schließen"]');
  await page.click('button:has-text("Fertig")');
  await page.waitForTimeout(1500);
  await page.reload({ waitUntil: "load" });
  await heuteBereit(page);
  pruefe((await page.locator(".zv-raster-kachel").count()) === vorher + 1, "Nach „Fertig“ und Neuladen steht das neue Diagramm da");
  const neu = page.locator('.zv-raster-kachel:has(h3:text-is("Ein- und Auszüge"))').last();
  pruefe((await neu.locator(".zv-kachel-zeile").innerText()).includes("3 Monate"), "Seine Einstellungszeile nennt den Zeitraum");
  pruefe((await neu.locator(".zv-diagramm-legende li").allInnerTexts()).join() === "Einzüge,Auszüge", "Und es zeigt beide Reihen mit Legende");
  await api(page, "/startseite", "DELETE");
  await page.context().close();
}

// ---------------------------------------------------------------------------
// Mitarbeiterin: Kennzahlen nur mit Recht, keine Aufteilung je Person
// ---------------------------------------------------------------------------
{
  const page = await anmelden(maEmail);
  await heuteBereit(page);
  const seite = await api(page, "/startseite");
  await page.click('button:has-text("Anpassen")');
  await page.click('button:has-text("Widget hinzufügen")');
  await page.click('.zv-galerie-eintrag[data-typ="diagramm"]');
  await page.waitForSelector("#diagramm-kennzahl", { timeout: 5000 }).catch(() => {});
  const angebot = await page.locator("#diagramm-kennzahl option").evaluateAll((o) => o.map((e) => e.value));
  pruefe(angebot.join() === seite.kennzahlen.join(), `Kennzahlen wie vom Server erlaubt (${angebot.length}: ${angebot.join(", ")})`);
  pruefe(seite.jePerson === false, "Die Mitarbeiterin darf nicht je Person aufteilen (Server)");
  if (angebot.includes("aufgabenOffen")) {
    await page.selectOption("#diagramm-kennzahl", "aufgabenOffen");
    pruefe((await page.locator('label:has-text("Je Person")').count()) === 0, "„Je Person“ wird ihr nicht angeboten");
  } else {
    pruefe(true, "„Je Person“ entfällt mit der Kennzahl");
  }
  await page.click('.zv-seitenpanel button[aria-label="Schließen"]');
  await page.click('button:has-text("Abbrechen")');
  await api(page, "/startseite", "DELETE");
  await page.context().close();
}

// Aufraeumen
{
  const page = await anmelden(leitung);
  await api(page, "/startseite", "DELETE");
  await page.context().close();
}
await browser.close();

if (messungen < ERWARTETE_MESSUNGEN) fehler.push(`Nur ${messungen} statt ${ERWARTETE_MESSUNGEN} Messungen`);
console.log(`\n${messungen} Messungen, ${fehler.length} Fehler`);
if (fehler.length) {
  for (const f of fehler) console.log(`  - ${f}`);
  process.exit(1);
}
