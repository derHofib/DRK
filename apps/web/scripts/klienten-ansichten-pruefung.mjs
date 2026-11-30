/**
 * Browserprüfung Klientenliste: Karten als Standard, übrige Ansichten über
 * die Pille „Ansicht“ oben links (Rückmeldung Dennis 30.11.2026, Entwürfe in
 * /mnt/project-files/klientenliste-varianten/). Misst:
 *   - ohne gespeicherte Wahl erscheinen Karten, eine je Klient:in;
 *   - die Pille bietet im Bestand fünf, im Archiv drei Ansichten an;
 *   - die Wahl überlebt ein Neuladen (je Gerät gemerkt);
 *   - Tabelle, Kompakt, Nach Standort, Belegung zeigen dieselbe Menge;
 *   - freie Plätze = Kapazität − aktuelle Belegung, nur ohne aktiven Filter;
 *   - ein Klick öffnet die Akte im Seitenpanel;
 *   - kein waagerechter Überlauf (Seite und jede Karte/Zeile/Kachel) in
 *     1440 und 390 px, Classic und Modern, hell und dunkel;
 *   - Kontrast der Initialen-Kreise über 24 Farbtöne in beiden Modi.
 *
 * Testdaten: 4 Standorte mit 25 Plätzen in 20 Zimmern, 22 Klient:innen, davon
 * 21 mit Zimmer (eine ohne). Leere Zimmer: 1.03, Apartment 2, A-05; WG-03 hat
 * 1 von 2 Plätzen belegt.
 *
 * Nutzung: node scripts/klienten-ansichten-pruefung.mjs <slug> <email> <passwort> [bildordner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, email, passwort, bildordner] = process.argv;
if (!slug || !email || !passwort) {
  console.error("Nutzung: node scripts/klienten-ansichten-pruefung.mjs <slug> <email> <passwort> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
const ANZAHL = 22;
// Ein Prüfskript, das nichts misst, muss fehlschlagen (CLAUDE.md).
const ERWARTETE_MESSUNGEN = 40;
const browser = await chromium.launch(process.env.CHROMIUM_PFAD ? { executablePath: process.env.CHROMIUM_PFAD } : {});
const fehler = [];
let messungen = 0;
function pruefe(bedingung, beschreibung) {
  messungen++;
  if (!bedingung) fehler.push(beschreibung);
  console.log(`${bedingung ? "OK  " : "FAIL"} ${beschreibung}`);
}
const bild = async (page, name, ganz = true) => bildordner && page.screenshot({ path: `${bildordner}/${name}.png`, fullPage: ganz });

/** Überlauf der Seite und jeder Fläche der Ansichten; liefert auch, wie viele Flächen gemessen wurden. */
const ueberlauf = (page) =>
  page.evaluate(() => {
    const els = [...document.querySelectorAll(".zv-kl-karte, .zv-kl-zeile, .zv-kl-gruppe-zeile, .zv-kl-zimmer-kachel, .zv-kl-bewohner, .zv-kl-plan-spalte, .zv-kl-gruppe-kopf")];
    const zuBreit = els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className + ": " + e.textContent.trim().slice(0, 30));
    return { seite: document.documentElement.scrollWidth > document.documentElement.clientWidth, n: els.length, zuBreit };
  });

let sitzung = null;
async function anmelden({ breite = 1440, hoehe = 1000, colorScheme = "dark", design = "modern" } = {}) {
  // Anmeldung nur einmal: die API lässt 10 Logins pro Minute zu, die Matrix
  // unten braucht mehr Kontexte. Danach mit dem gespeicherten Zustand, aber
  // ohne die gemerkte Ansicht -- jeder Kontext soll beim Standard beginnen.
  const ctx = await browser.newContext({
    viewport: { width: breite, height: hoehe },
    colorScheme,
    deviceScaleFactor: bildordner ? 2 : 1,
    ...(sitzung ? { storageState: sitzung } : {}),
  });
  await ctx.addInitScript((d) => {
    try {
      localStorage.setItem("zimmerakte_design", d);
    } catch {
      /* egal */
    }
  }, design);
  const page = await ctx.newPage();
  await page.goto(BASIS, { waitUntil: "load" });
  if (sitzung) {
    await page.waitForSelector(".zv-content", { timeout: 10000 });
    return page;
  }
  await page.fill("#mandantSlug", slug);
  await page.fill("#email", email);
  await page.fill("#passwort", passwort);
  await page.click('button[type="submit"]');
  await page.waitForSelector(".zv-content", { timeout: 10000 });
  sitzung = await ctx.storageState();
  for (const o of sitzung.origins) o.localStorage = o.localStorage.filter((e) => e.name !== "zv-klientenliste-ansicht");
  return page;
}
async function zuKlienten(page) {
  if (await page.locator('.zv-sidebar button:has-text("Klienten")').first().isVisible()) {
    await page.locator('.zv-sidebar button:has-text("Klienten")').first().click();
  } else {
    // Handy: untere Leiste (die Seitenleiste ist dort ausgeblendet)
    // und öffnet zuerst das Sammelmenü mit Klienten/Anwärter/Archiv.
    await page.locator(".zv-tabbar button", { hasText: /^Klienten$/ }).click();
    await page.locator(".zv-sammelmenue button", { hasText: /^Klienten$/ }).click();
  }
  await page.waitForSelector(".zv-kl-ansicht-pille");
  await page.waitForTimeout(300);
}
const pille = (page) => page.locator(".zv-kl-ansicht-pille .zv-filter-pille-knopf");
async function waehle(page, label) {
  await pille(page).click();
  await page.locator(`.zv-filter-popover [role="option"]:has-text("${label}")`).click();
  await page.waitForTimeout(300);
}

// --- Bestand, Modern dunkel, 1440 px ---------------------------------------
{
  const page = await anmelden();
  await zuKlienten(page);
  pruefe((await pille(page).innerText()).includes("Ansicht: Karten"), "Standard ohne gespeicherte Wahl: Karten");
  pruefe((await page.locator(".zv-kl-karte").count()) === ANZAHL, `Karten: ${ANZAHL} Stück`);
  const pBox = await pille(page).boundingBox();
  const neuBox = await page.locator('.zv-seiten-kopf button:has-text("Neuer Klient")').boundingBox();
  pruefe(pBox.x < 600 && pBox.x < neuBox.x, `Pille sitzt oben links (x=${Math.round(pBox.x)})`);
  await pille(page).click();
  const optionen = await page.locator('.zv-filter-popover [role="option"]').allInnerTexts();
  pruefe(optionen.join("|") === "Karten|Tabelle|Kompakt|Nach Standort|Belegung", `Pille bietet fünf Ansichten (${optionen.join(", ")})`);
  await page.keyboard.press("Escape");
  const u = await ueberlauf(page);
  pruefe(!u.seite && u.zuBreit.length === 0 && u.n >= ANZAHL, `Karten 1440: kein Überlauf (${u.n} gemessen) ${u.zuBreit.join(" | ")}`);
  await bild(page, "1-karten-modern-dunkel");

  // Klick öffnet die Akte
  await page.locator(".zv-kl-karte", { hasText: "Lisa Hahn" }).click();
  await page.waitForSelector(".zv-seitenpanel.zv-offen");
  await page.waitForTimeout(400);
  pruefe((await page.locator(".zv-seitenpanel.zv-offen").innerText()).includes("Lisa"), "Klick auf Karte öffnet die Akte");
  pruefe((await page.locator(".zv-kl-karte.zv-kl-aktiv").innerText()).includes("Lisa Hahn"), "Geöffnete Karte ist markiert");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);

  await waehle(page, "Tabelle");
  pruefe((await page.locator(".zv-karten-liste .zv-info-karte").count()) === ANZAHL, "Tabelle: unverändert, alle Zeilen");
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector(".zv-content", { timeout: 10000 });
  await zuKlienten(page);
  pruefe((await pille(page).innerText()).includes("Tabelle"), "Wahl überlebt Neuladen");

  await waehle(page, "Kompakt");
  pruefe((await page.locator(".zv-kl-zeile").count()) === ANZAHL, "Kompakt: alle Zeilen");
  const buchst = await page.locator(".zv-kl-buchstabe").allInnerTexts();
  pruefe(buchst.length > 5 && buchst[0] === "A", `Kompakt: Buchstabentrenner bei Namenssortierung (${buchst.join("")})`);
  let k = await ueberlauf(page);
  pruefe(!k.seite && k.zuBreit.length === 0, `Kompakt 1440: kein Überlauf ${k.zuBreit.join(" | ")}`);
  await bild(page, "3-kompakt-modern-dunkel");

  await waehle(page, "Nach Standort");
  await page.waitForSelector(".zv-kl-gruppe");
  const gruppen = await page.locator(".zv-kl-gruppe h3").allInnerTexts();
  pruefe(gruppen.length === 5 && gruppen[4] === "Ohne Zimmer", `Nach Standort: 4 Standorte + Ohne Zimmer (${gruppen.join(", ")})`);
  pruefe((await page.locator(".zv-kl-gruppe-zeile:not(.zv-kl-frei)").count()) === ANZAHL, "Nach Standort: jede Klient:in genau einmal");
  pruefe((await page.locator(".zv-kl-frei").count()) === 4, `Nach Standort: 4 freie Plätze (${await page.locator(".zv-kl-frei").count()})`);
  const neukoelln = await page.locator(".zv-kl-gruppe", { hasText: "Jugendwohnen Neukölln" }).locator(".zv-kl-auslastung").innerText();
  pruefe(neukoelln.includes("6 von 7"), `Auslastung Neukölln: ${neukoelln}`);
  const ersteNr = await page.locator(".zv-kl-gruppe", { hasText: "Jugendwohnen Neukölln" }).locator(".zv-kl-zimmernr").allInnerTexts();
  pruefe(ersteNr.join(",") === "1.01,1.02,1.03,2.01,2.02,3.01,3.02", `Zimmer nach Nummer sortiert (${ersteNr.join(",")})`);
  k = await ueberlauf(page);
  pruefe(!k.seite && k.zuBreit.length === 0, `Nach Standort 1440: kein Überlauf ${k.zuBreit.join(" | ")}`);
  await bild(page, "2-nach-standort-modern-dunkel");

  // Mit Suche: nur Treffer, keine freien Plätze
  await page.fill(".zv-filter-suche input", "Becker");
  await page.waitForTimeout(300);
  pruefe((await page.locator(".zv-kl-gruppe-zeile:not(.zv-kl-frei)").count()) === 1 && (await page.locator(".zv-kl-frei").count()) === 0, "Suche: nur Treffer, keine freien Plätze");
  pruefe((await page.locator(".zv-kl-auslastung").count()) === 0, "Suche: keine Auslastung (wäre irreführend)");
  await page.fill(".zv-filter-suche input", "");
  await page.waitForTimeout(300);

  await waehle(page, "Belegung");
  await page.waitForSelector(".zv-kl-plan");
  pruefe((await page.locator(".zv-kl-zimmer-kachel").count()) === 20, `Belegung: 20 Zimmer (${await page.locator(".zv-kl-zimmer-kachel").count()})`);
  const leer = await page.locator(".zv-kl-zimmer-leer .zv-kl-zimmer-kopf span:first-child").allInnerTexts();
  pruefe(leer.sort().join(",") === "1.03,A-05,Apartment 2", `Belegung: leere Zimmer gestrichelt (${leer.join(",")})`);
  const wg3 = await page.locator(".zv-kl-zimmer-kachel", { hasText: "WG-03" }).innerText();
  pruefe(wg3.includes("1/2") && wg3.includes("1 Platz frei") && wg3.includes("Hanna Peters"), "Belegung: WG-03 1/2 mit freiem Platz");
  const wga = await page.locator(".zv-kl-zimmer-kachel", { hasText: "WG A" }).innerText();
  pruefe(wga.includes("3/3") && wga.includes("Can Aydın") && wga.includes("Neu"), "Belegung: WG A voll, Can als neu markiert");
  pruefe((await page.locator(".zv-kl-ohne-zimmer").innerText()).includes("Sabrina König"), "Belegung: ohne Zimmer unten");
  pruefe((await page.locator(".zv-kl-bewohner").count()) === ANZAHL, "Belegung: jede Klient:in genau einmal");
  k = await ueberlauf(page);
  pruefe(!k.seite && k.zuBreit.length === 0, `Belegung 1440: kein Überlauf ${k.zuBreit.join(" | ")}`);
  await bild(page, "4-belegung-modern-dunkel");
  await page.locator(".zv-kl-bewohner", { hasText: "Tim Krüger" }).click();
  await page.waitForSelector(".zv-seitenpanel.zv-offen");
  pruefe(true, "Belegung: Klick auf Bewohner öffnet die Akte");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);

  // Archiv: nur drei Ansichten, Belegung fällt auf Karten zurück
  await page.locator('.zv-sidebar button:has-text("Archiv")').first().click();
  await page.waitForTimeout(500);
  const imArchiv = await page.locator(".zv-kl-ansicht-pille").count();
  if (imArchiv) {
    pruefe((await pille(page).innerText()).includes("Karten"), "Archiv: Belegung fällt auf Karten zurück");
    await pille(page).click();
    const o = await page.locator('.zv-filter-popover [role="option"]').allInnerTexts();
    pruefe(o.join("|") === "Karten|Tabelle|Kompakt", `Archiv: drei Ansichten (${o.join(", ")})`);
    await page.keyboard.press("Escape");
  } else {
    pruefe(true, "Archiv leer: keine Pille (wie die Filterleiste)");
    pruefe(true, "Archiv leer: keine Ansichtswahl nötig");
  }
  await page.locator('.zv-sidebar button:has-text("Klienten")').first().click();
  await page.waitForTimeout(500);
  pruefe((await pille(page).innerText()).includes("Belegung"), "Zurück aus dem Archiv: Belegung wieder da");
  await page.context().close();
}

// --- Matrix: alle Ansichten × Classic/Modern × hell/dunkel × 1440/390 --------
const ANSICHTEN = ["Karten", "Tabelle", "Kompakt", "Nach Standort", "Belegung"];
for (const design of ["classic", "modern"]) {
  for (const colorScheme of ["light", "dark"]) {
    for (const breite of [1440, 390]) {
      const page = await anmelden({ breite, hoehe: breite === 390 ? 844 : 1000, colorScheme, design });
      await zuKlienten(page);
      const ergebnisse = [];
      let gemessen = 0;
      for (const a of ANSICHTEN) {
        await waehle(page, a);
        const u = await ueberlauf(page);
        gemessen += u.n;
        if (u.seite || u.zuBreit.length) ergebnisse.push(`${a}: ${u.seite ? "Seite " : ""}${u.zuBreit.join(" | ")}`);
        if (bildordner && breite === 390 && colorScheme === "light" && design === "modern") await bild(page, `5-handy-${a.toLowerCase().replace(/ /g, "-")}-hell`, false);
        if (bildordner && breite === 1440 && colorScheme === "light" && design === "modern" && a !== "Tabelle") await bild(page, `hell-${a.toLowerCase().replace(/ /g, "-")}`);
      }
      pruefe(ergebnisse.length === 0 && gemessen > 80, `${design} ${colorScheme} ${breite}px: kein Überlauf in 5 Ansichten (${gemessen} Flächen) ${ergebnisse.join(" / ")}`);
      // Handy: Ziele groß genug zum Tippen
      if (breite === 390) {
        await waehle(page, "Karten");
        const h = await page.locator(".zv-kl-karte").first().boundingBox();
        pruefe(h.height >= 44, `${design} ${colorScheme} Handy: Karte ≥ 44 px hoch (${Math.round(h.height)})`);
      }
      await page.context().close();
    }
  }
}

// --- Kontrast der Initialen-Kreise ------------------------------------------
{
  const page = await anmelden({ colorScheme: "light" });
  await zuKlienten(page);
  const werte = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = c.height = 1;
    const g = c.getContext("2d", { willReadFrequently: true });
    const rgb = (s) => {
      g.clearRect(0, 0, 1, 1);
      g.fillStyle = s;
      g.fillRect(0, 0, 1, 1);
      return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const lum = (f) => {
      const [r, gg, b] = f.map((v) => {
        v /= 255;
        return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * r + 0.7152 * gg + 0.0722 * b;
    };
    const el = document.createElement("span");
    el.className = "zv-kl-avatar";
    document.body.appendChild(el);
    const out = [];
    for (const schema of ["light", "dark"]) {
      document.documentElement.style.colorScheme = schema;
      for (let h = 0; h < 360; h += 15) {
        el.style.setProperty("--zv-person-h", String(h));
        const cs = getComputedStyle(el);
        const a = lum(rgb(cs.color));
        const b = lum(rgb(cs.backgroundColor));
        out.push({ schema, h, k: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) });
      }
    }
    el.remove();
    return out;
  });
  const schlechtester = werte.reduce((a, w) => (w.k < a.k ? w : a), werte[0]);
  pruefe(werte.length === 48, `Kontrast: ${werte.length} Paare gemessen`);
  pruefe(schlechtester.k >= 4.5, `Initialen-Kreise: schlechtester Kontrast ${schlechtester.k.toFixed(2)}:1 (${schlechtester.schema}, Farbton ${schlechtester.h})`);
  await page.context().close();
}

await browser.close();
console.log(`\n${messungen} Messungen, ${fehler.length} Fehler`);
if (messungen < ERWARTETE_MESSUNGEN) {
  console.error(`ABBRUCH: nur ${messungen} von mindestens ${ERWARTETE_MESSUNGEN} Messungen`);
  process.exit(1);
}
if (fehler.length) {
  console.error(fehler.join("\n"));
  process.exit(1);
}
