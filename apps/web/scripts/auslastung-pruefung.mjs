/**
 * Browserpruefung "Auslastung in der Akzentfarbe + anklickbare Kacheln"
 * (Wunsch Dennis, 19.12.2026). Misst:
 *   - jede Darstellung (Ring, Halbkreis, Balken, Plaetze, Ampel-Halbkreis) zeichnet,
 *     was sie soll, und nennt dem Screenreader dieselbe Zahl wie der Server;
 *   - die Fuellung hat GENAU die Akzentfarbe (kein Gruen-Rot mehr), hell und
 *     dunkel;
 *   - "Einstellen" bietet die fuenf Darstellungen mit Vorschau an, die Wahl
 *     wirkt sofort und bleibt nach "Fertig";
 *   - kleine Kacheln fuehren per Klick auf ihre Seite, unter "Anpassen" nicht;
 *     der Titel einer grossen Kachel fuehrt dorthin wie der Link rechts;
 *   - kein waagerechter Ueberlauf: 1440 und 390 px, hell und dunkel, Classic
 *     und Modern.
 *
 * Voraussetzung: API + Dev-Server laufen; Traeger mit einer Leitung (alle
 * Rechte) und einem Haus mit Belegungen. Setzt die Startseite am Ende zurueck.
 *
 * Nutzung: node scripts/auslastung-pruefung.mjs <slug> <leitung> <passwort> [bildordner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, leitung, passwort, bildordner] = process.argv;
if (!slug || !leitung || !passwort) {
  console.error("Nutzung: node scripts/auslastung-pruefung.mjs <slug> <leitung> <passwort> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
// Ein Pruefskript, das nichts misst, muss fehlschlagen (CLAUDE.md).
const ERWARTETE_MESSUNGEN = 36;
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
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth) return "Seite";
    for (const k of document.querySelectorAll(".zv-raster-kachel, .zv-handy-eintrag, .zv-auslastung-wahl-option")) {
      const r = k.getBoundingClientRect();
      if (r.width === 0) continue;
      for (const e of k.querySelectorAll("*")) {
        const b = e.getBoundingClientRect();
        if (b.width === 0) continue;
        if (b.right > r.right + 0.5 || b.left < r.left - 0.5) return `${k.getAttribute("data-kachel") ?? k.className} > ${e.tagName}.${e.className?.baseVal ?? e.className}`;
      }
    }
    return null;
  });
const bild = async (page, name, fullPage = false) => bildordner && page.screenshot({ path: `${bildordner}/${name}.png`, fullPage });

async function anmelden({ viewport = { width: 1440, height: 1000 }, farbe = "light", design = "classic" } = {}) {
  const context = await browser.newContext({ viewport, colorScheme: farbe, deviceScaleFactor: bildordner ? 2 : 1 });
  await context.addInitScript((d) => {
    if (d === "modern") localStorage.setItem("zimmerakte_design", "modern");
  }, design);
  const page = await context.newPage();
  page.on("pageerror", (e) => fehler.push(`Seitenfehler: ${e.message}`));
  await page.goto(BASIS, { waitUntil: "load" });
  await page.fill("#mandantSlug", slug);
  await page.fill("#email", leitung);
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

const A = (id, x, y, darstellung, handy) => ({
  id,
  typ: "auslastung",
  x,
  y,
  w: 4,
  h: 4,
  groesse: "M",
  handy,
  einstellungen: { titel: `Auslastung ${id}`, standort: { modus: "alle" }, ...(darstellung ? { darstellung } : {}) },
});
const S = (id, typ, x, handy) => ({ id, typ, x, y: 12, w: 2, h: 4, groesse: "S", handy, einstellungen: {} });
const SEITE = [
  A("ring", 0, 0, undefined, 0),
  A("halbkreis", 4, 0, "halbkreis", 1),
  A("balken", 8, 0, "balken", 2),
  A("plaetze", 0, 4, "plaetze", 3),
  A("ampel", 4, 4, "ampel", 4),
  { id: "kasse", typ: "hauskasse", x: 8, y: 4, w: 4, h: 6, groesse: "M", handy: 5, einstellungen: {} },
  S("freigaben", "freigaben", 0, 6),
  S("hzl", "hzl", 2, 7),
  S("auslastungKlein", "auslastung", 4, 8),
  S("rechnungen", "rechnungen", 6, 9),
];
const kachel = (page, id) => page.locator(`[data-kachel="${id}"]`);
const seitentitel = (page) => page.locator(".zv-content h2").first().innerText();

// ---------------------------------------------------------------------------
// Darstellungen, Farbe, Klick
// ---------------------------------------------------------------------------
{
  const page = await anmelden();
  const gespeichert = await api(page, "/startseite", "PUT", { widgets: SEITE });
  pruefe(Array.isArray(gespeichert.widgets), `Seite mit fünf Darstellungen gespeichert (${gespeichert.status ?? "200"})`);
  const daten = (await api(page, "/startseite/daten")).widgets;
  const z = daten.ring.zimmer;
  const prozent = z.gesamt === 0 ? 0 : Math.round(((z.gesamt - z.frei) / z.gesamt) * 100);
  pruefe(z.gesamt > 0 && z.frei < z.gesamt, `Testdaten: ${z.gesamt - z.frei} von ${z.gesamt} Plätzen belegt`);
  await page.reload({ waitUntil: "load" });
  await heuteBereit(page);

  pruefe((await kachel(page, "ring").locator(".zv-auslastung-ring .zv-auslastung-bogen").count()) === 1, "Ohne Einstellung: Ring");
  pruefe((await kachel(page, "halbkreis").locator(".zv-auslastung-halbkreis .zv-auslastung-bogen").count()) === 1, "Halbkreis");
  pruefe((await kachel(page, "balken").locator(".zv-auslastung-fuellung").count()) === 1, "Balken");
  pruefe((await kachel(page, "plaetze").locator(".zv-auslastung-punkte li").count()) === z.gesamt, `Plätze: ${z.gesamt} Punkte`);
  pruefe((await kachel(page, "plaetze").locator(".zv-auslastung-punkte li.zv-auslastung-belegt").count()) === z.gesamt - z.frei, "Plätze: belegte Punkte = belegte Plätze");
  pruefe(
    (await kachel(page, "ampel").locator(".zv-auslastung-halbkreis.zv-auslastung-ampel .zv-ampel-segment").count()) > 0 &&
      (await kachel(page, "ampel").locator(".zv-tacho-strich").count()) === 0,
    "Ampel: Halbkreis mit Farbskala, ohne Zeiger",
  );
  const labels = await page.locator('.zv-raster-kachel [role="img"][aria-label^="Auslastung"]').evaluateAll((l) => l.map((e) => e.getAttribute("aria-label")));
  pruefe(labels.length === 5 && labels.every((l) => l.startsWith(`Auslastung ${prozent} %`)), `Alle fünf nennen ${prozent} % (${labels.length})`);
  const breite = await kachel(page, "balken").locator(".zv-auslastung-fuellung").evaluate((e) => e.getBoundingClientRect().width / e.parentElement.getBoundingClientRect().width);
  pruefe(Math.abs(breite - prozent / 100) < 0.02, `Balken ist ${Math.round(breite * 100)} % breit`);

  // Farbe: Fuellung = Akzent, Spur = weiche Akzentflaeche. Rechnet der
  // Browser, damit ein Tippfehler im Token nicht als "passt" durchgeht.
  for (const farbe of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: farbe });
    const f = await page.evaluate(() => {
      const probe = (wert) => {
        const p = document.createElement("span");
        p.style.color = wert;
        document.body.append(p);
        const c = getComputedStyle(p).color;
        p.remove();
        return c;
      };
      const bogen = document.querySelector('[data-kachel="ring"] .zv-auslastung-bogen');
      const spur = document.querySelector('[data-kachel="ring"] .zv-auslastung-bogen-spur');
      return {
        bogen: getComputedStyle(bogen).stroke,
        spur: getComputedStyle(spur).stroke,
        akzent: probe("var(--zv-accent)"),
        weich: probe("var(--zv-accent-soft-strong)"),
        balken: getComputedStyle(document.querySelector('[data-kachel="balken"] .zv-auslastung-fuellung')).backgroundColor,
      };
    });
    pruefe(f.bogen === f.akzent && f.balken === f.akzent, `${farbe}: Füllung in der Akzentfarbe (${f.bogen})`);
    pruefe(f.spur === f.weich, `${farbe}: Spur in der weichen Akzentfläche (${f.spur})`);
  }
  await page.emulateMedia({ colorScheme: "light" });

  // Klick: kleine Kachel -> Seite; zurueck auf Heute ueber die Navigation.
  const heute = await seitentitel(page);
  const zurueck = async () => {
    await page.locator('nav :is(button, a):has-text("Heute")').first().click();
    await heuteBereit(page);
  };
  await kachel(page, "freigaben").locator(".zv-kachel-deckel").click();
  await page.waitForTimeout(600);
  const nachFreigaben = await seitentitel(page);
  pruefe(nachFreigaben !== heute && /Aufgaben/i.test(nachFreigaben), `Klick auf „Freigaben“ öffnet ${nachFreigaben}`);
  await zurueck();
  await kachel(page, "hzl").locator(".zv-kachel-deckel").click();
  await page.waitForTimeout(600);
  const nachHzl = await seitentitel(page);
  pruefe(/HZL/i.test(nachHzl), `Klick auf „HZL“ öffnet ${nachHzl}`);
  await zurueck();
  await kachel(page, "ring").locator(".zv-kachel-deckel").click({ position: { x: 60, y: 120 } });
  await page.waitForTimeout(600);
  const nachRing = await seitentitel(page);
  pruefe(nachRing !== heute, `Klick auf die Grafik der Auslastung öffnet ${nachRing}`);
  await zurueck();
  await kachel(page, "kasse").locator(".zv-kachel-titel-link").click();
  await page.waitForTimeout(600);
  const nachKasse = await seitentitel(page);
  pruefe(/Kassenbuch/i.test(nachKasse), `Titel „Hauskasse“ öffnet ${nachKasse}`);
  await zurueck();
  pruefe((await kachel(page, "rechnungen").locator(".zv-kachel-deckel").count()) === 0, "Offene Rechnungen: kein Ziel, also nicht anklickbar");
  // Der Link rechts liegt ueber dem Deckel und bleibt fuer sich klickbar.
  const oben = await kachel(page, "ring").locator(".zv-kachel-kopf .zv-link-btn").evaluate((b) => {
    const r = b.getBoundingClientRect();
    return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === b;
  });
  pruefe(oben, "„Belegung“-Link liegt über dem Deckel");
  // Tastatur: der Deckel ist erreichbar und hat einen Namen.
  pruefe(
    (await kachel(page, "freigaben").locator(".zv-kachel-deckel").getAttribute("aria-label")) === "Freigaben: Freigaben öffnen",
    "Deckel hat einen Namen für den Screenreader",
  );

  // Anpassen: kein Deckel, Einstellen bietet die Auswahl mit Vorschau.
  await page.click('button:has-text("Anpassen")');
  await page.waitForTimeout(300);
  pruefe((await page.locator(".zv-kachel-deckel").count()) === 0, "Unter „Anpassen“ führt keine Kachel weg");
  await kachel(page, "ring").locator('button[aria-label="Auslastung ring einstellen"]').click();
  await page.waitForSelector(".zv-auslastung-wahl", { timeout: 5000 }).catch(() => {});
  pruefe((await page.locator(".zv-auslastung-wahl-option").count()) === 5, "Fünf Darstellungen zur Wahl");
  pruefe((await page.locator(".zv-auslastung-wahl-bild :is(svg, .zv-auslastung-spur, .zv-auslastung-punkte)").count()) === 5, "Jede mit Vorschau");
  pruefe((await page.locator('.zv-auslastung-wahl-option:has(input:checked)').innerText()).trim() === "Ring", "Gewählt ist der Ring");
  pruefe((await ueberlauf(page)) === null, "Auswahl läuft nicht über");
  await page.waitForTimeout(600); // Seitenpanel faehrt herein
  await bild(page, "auswahl-darstellung-hell");
  await page.locator('.zv-auslastung-wahl-option:has-text("Balken") input').check();
  await page.waitForTimeout(200);
  pruefe((await kachel(page, "ring").locator(".zv-auslastung-fuellung").count()) === 1, "Die Wahl wirkt sofort in der Kachel");
  await page.click('.zv-seitenpanel button[aria-label="Schließen"]');
  await page.click('button:has-text("Fertig")');
  await page.waitForTimeout(1500);
  const nachher = await api(page, "/startseite");
  pruefe(nachher.widgets.find((w) => w.id === "ring")?.einstellungen.darstellung === "balken", "Nach „Fertig“ gespeichert");
  // Zurueck auf Ring fuer die Bilder.
  await api(page, "/startseite", "PUT", { widgets: SEITE });
  await page.context().close();
}

// ---------------------------------------------------------------------------
// Ueberlauf und Bilder: Breiten, hell/dunkel, Classic/Modern
// ---------------------------------------------------------------------------
for (const [breite, hoehe] of [
  [1440, 1000],
  [390, 844],
]) {
  for (const farbe of ["light", "dark"]) {
    for (const design of ["classic", "modern"]) {
      const page = await anmelden({ viewport: { width: breite, height: hoehe }, farbe, design });
      await heuteBereit(page);
      const u = await ueberlauf(page);
      pruefe(u === null, `${breite} px ${farbe} ${design}: kein Überlauf${u ? ` (${u})` : ""}`);
      if ((farbe === "dark") === (design === "modern")) await bild(page, `heute-${breite}-${design}-${farbe === "light" ? "hell" : "dunkel"}`, breite === 390);
      await page.context().close();
    }
  }
}

// Aufraeumen
{
  const page = await anmelden();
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
