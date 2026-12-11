/**
 * Browserpruefung "Aufgaben-Topf" (Migration 0101, Konzept vom 11.12.2026).
 * Misst statt anzusehen:
 *   - Leitung legt im Formular „In den Topf“ an (Vorgabe bei Aufgaben mit
 *     Ort); die Aufgabe steht danach im Reiter Topf, ohne Person;
 *   - Mitarbeiterin: Reiter Topf zaehlt so viel wie der Server (zaehler.topf),
 *     der Reiter „Im Team“ fehlt ohne Koordinationsrecht;
 *   - Uebernehmen: Hinweis „gehoert jetzt Ihnen“, Zahl Meine +1, Topf −1,
 *     Karte unter „Heute übernommen“; Rueckgaengig legt sie zurueck;
 *   - zwei Personen: wer zu spaet tippt, sieht „… war schneller“;
 *   - Kachel „Im Topf“ auf Heute (Standard-Startseite) mit Uebernehmen-Knopf;
 *   - kein waagerechter Ueberlauf (1440 px dunkel Modern, 390 px hell Classic).
 *
 * Voraussetzung: API + Dev-Server laufen; Traeger mit einer Einrichtungs-
 * leitung und zwei Mitarbeiterinnen in einer Einrichtung „Haus am Park“, im
 * Topf mindestens „Müll rausbringen“ und „Getränke für die Hausversammlung
 * einkaufen“ (frei). Das Skript aendert Daten.
 *
 * Nutzung: node scripts/aufgaben-topf-pruefung.mjs <slug> <leitungEmail> <mitarbeiterin1> <mitarbeiterin2> <passwort> [bildordner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, leitungEmail, ma1Email, ma2Email, passwort, bildordner] = process.argv;
if (!slug || !leitungEmail || !ma1Email || !ma2Email || !passwort) {
  console.error("Nutzung: node scripts/aufgaben-topf-pruefung.mjs <slug> <leitungEmail> <mitarbeiterin1> <mitarbeiterin2> <passwort> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
// Ein Pruefskript, das nichts misst, muss fehlschlagen (CLAUDE.md).
const ERWARTETE_MESSUNGEN = 19;
const browser = await chromium.launch(process.env.CHROMIUM_PFAD ? { executablePath: process.env.CHROMIUM_PFAD } : {});
const fehler = [];
let messungen = 0;
function pruefe(bedingung, beschreibung) {
  messungen++;
  if (!bedingung) fehler.push(beschreibung);
  console.log(`${bedingung ? "OK  " : "FAIL"} ${beschreibung}`);
}
const ueberlauf = (page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth > document.documentElement.clientWidth ||
      [...document.querySelectorAll(".zv-info-karte .zv-liste-zelle")].some((z) => {
        const k = z.closest(".zv-info-karte").getBoundingClientRect();
        return [...z.querySelectorAll("*")].some((e) => e.getBoundingClientRect().right > k.right + 0.5);
      }),
  );
const bild = async (page, name, fullPage = true) => bildordner && page.screenshot({ path: `${bildordner}/${name}.png`, fullPage });

async function anmelden(email, viewport, colorScheme, design = "classic") {
  const page = await browser.newPage({ viewport, colorScheme, deviceScaleFactor: bildordner ? 2 : 1 });
  await page.goto(BASIS, { waitUntil: "networkidle" });
  await page.evaluate((d) => {
    try {
      localStorage.setItem("zimmerakte_design", d);
    } catch {
      /* egal */
    }
  }, design);
  await page.fill("#mandantSlug", slug);
  await page.fill("#email", email);
  await page.fill("#passwort", passwort);
  await page.click('button[type="submit"]');
  await page.waitForSelector(".zv-content", { timeout: 10000 });
  return page;
}

const zaehlerVomServer = (page) =>
  page.evaluate(async () => {
    const token = localStorage.getItem("zimmerakte_token");
    const r = await fetch("/api/aufgaben/zaehler", { headers: { Authorization: `Bearer ${token}` } });
    return r.json();
  });
const topfListe = (page) =>
  page.evaluate(async () => {
    const token = localStorage.getItem("zimmerakte_token");
    const r = await fetch("/api/aufgaben?ansicht=topf&offen=true", { headers: { Authorization: `Bearer ${token}` } });
    return r.json();
  });
const reiterZahl = async (page, name) => Number((await page.getByRole("tab", { name }).innerText()).match(/\d+/)?.[0] ?? 0);

async function zuAufgaben(page) {
  const handy = (page.viewportSize()?.width ?? 1440) < 700;
  if (handy) {
    await page.getByRole("button", { name: /Mehr/ }).first().click();
    await page.getByRole("button", { name: /Aufgaben/ }).first().click();
  } else {
    await page.locator("button", { has: page.locator('.zv-sidebar-label:text-is("Aufgaben")') }).first().click();
  }
  await page.getByRole("tab", { name: /^Meine/ }).waitFor();
}

try {
  // --- Leitung, Rechner, dunkel, Modern: in den Topf legen ----------------
  const el = await anmelden(leitungEmail, { width: 1440, height: 900 }, "dark", "modern");
  await zuAufgaben(el);
  // Aus dem Reiter „Topf“ heraus: Haus und „In den Topf“ sind schon gewaehlt.
  await el.getByRole("tab", { name: /^Topf/ }).click();
  await el.getByRole("button", { name: "Neue Aufgabe" }).click();
  await el.fill("#aufgabe-titel", "Hof fegen");
  await el.waitForFunction(() => (document.querySelector("#aufgabe-einrichtung")?.value ?? "") !== "");
  const haus = await el.locator("#aufgabe-einrichtung option:checked").innerText();
  const topfWahl = el.getByRole("radio", { name: /In den Topf/ });
  pruefe(/Haus am Park/.test(haus) && (await topfWahl.getAttribute("aria-checked")) === "true", `Formular aus dem Topf: „${haus}“ und „In den Topf“ vorgewählt`);
  const [j, m, t] = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date()).split("-");
  await el.fill("#aufgabe-faelligkeit", `${t}.${m}.${j}`);
  await el.press("#aufgabe-faelligkeit", "Tab");
  await el.selectOption("#aufgabe-wiederholung", "woechentlich");
  const klartext = (await el.locator(".zv-topf-klartext").innerText()).replace(/\s+/g, " ");
  pruefe(/„Hof fegen“ im Topf/.test(klartext) && /Jeden \w+ liegt sie neu im Topf/.test(klartext), `Klartext: ${klartext}`);
  pruefe((await el.getByRole("button", { name: "In den Topf legen" }).count()) === 1, "Knopf heißt „In den Topf legen“");
  pruefe(!(await ueberlauf(el)), "Formular 1440 px dunkel: kein Überlauf");
  await bild(el, "umgesetzt-1-neue-aufgabe-modern-dunkel", false);
  // „Bestimmte Personen“ blendet Klartext und Topf-Knopf aus, zurueck stellt sie wieder her.
  await el.getByRole("radio", { name: /Bestimmte Personen/ }).click();
  pruefe((await el.locator(".zv-topf-klartext").count()) === 0 && (await el.getByRole("button", { name: "Anlegen" }).count()) === 1, "Bestimmte Personen: Knopf „Anlegen“, kein Topf-Satz");
  await topfWahl.click();
  await el.getByRole("button", { name: "In den Topf legen" }).click();
  await el.getByRole("tab", { name: /^Topf/ }).click();
  const hof = el.locator(".zv-info-karte", { hasText: "Hof fegen" });
  await hof.waitFor();
  pruefe((await hof.innerText()).includes("noch frei"), "neue Aufgabe steht im Topf, noch frei");
  pruefe(await el.getByRole("tab", { name: "Im Team" }).isVisible(), "Leitung behält den Reiter „Im Team“");
  pruefe(!(await ueberlauf(el)), "Topf 1440 px dunkel: kein Überlauf");
  await bild(el, "umgesetzt-2-topf-leitung-modern-dunkel");

  // --- Mitarbeiterin 1, Rechner, hell, Classic: uebernehmen -----------------
  const ma1 = await anmelden(ma1Email, { width: 1440, height: 900 }, "light", "classic");
  // Die Widgets laden nach dem Rahmen: erst auf die Kachel warten, sonst misst man die leere Seite.
  await ma1.locator(".zv-content").getByRole("button", { name: "Übernehmen" }).first().waitFor({ timeout: 15000 }).catch(() => {});
  const heuteText = await ma1.locator(".zv-content").innerText();
  pruefe(/Im Topf/i.test(heuteText) && (await ma1.locator(".zv-content").getByRole("button", { name: "Übernehmen" }).count()) > 0, "Heute: Kachel „Im Topf“ mit Übernehmen-Knopf");
  await bild(ma1, "umgesetzt-3-heute-kachel-classic-hell", false);
  await zuAufgaben(ma1);
  pruefe((await ma1.getByRole("tab", { name: "Im Team" }).count()) === 0, "ohne Koordinationsrecht kein Reiter „Im Team“");
  await ma1.getByRole("tab", { name: /^Topf/ }).click();
  const muell = ma1.locator(".zv-info-karte", { hasText: "Müll rausbringen" });
  await muell.waitFor();
  const z0 = await zaehlerVomServer(ma1);
  pruefe((await reiterZahl(ma1, /^Topf/)) === z0.topf && z0.topf >= 2, `Reiter Topf zählt ${z0.topf} wie der Server`);
  await bild(ma1, "umgesetzt-4-topf-mitarbeiterin-classic-hell");
  await muell.getByRole("button", { name: "Übernehmen" }).click();
  await ma1.locator(".zv-hinweis-erfolg", { hasText: "gehört jetzt Ihnen" }).waitFor();
  await muell.getByRole("button", { name: "Zurückgeben" }).waitFor();
  const z1 = await zaehlerVomServer(ma1);
  pruefe(z1.aufgaben === z0.aufgaben + 1 && z1.topf === z0.topf - 1, `Übernehmen: Meine ${z0.aufgaben} → ${z1.aufgaben}, Topf ${z0.topf} → ${z1.topf}`);
  const uebernommenGruppe = ma1.locator(".zv-aufgaben-gruppe", { hasText: "Heute übernommen" });
  pruefe((await uebernommenGruppe.locator(".zv-info-karte", { hasText: "Müll rausbringen" }).count()) === 1, "Karte steht unter „Heute übernommen“");
  await bild(ma1, "umgesetzt-5-nach-uebernehmen-classic-hell", false);
  await ma1.getByRole("button", { name: "Rückgängig" }).click();
  await muell.getByRole("button", { name: "Übernehmen" }).waitFor();
  const z2 = await zaehlerVomServer(ma1);
  pruefe(z2.topf === z0.topf && z2.aufgaben === z0.aufgaben, "Rückgängig legt sie zurück in den Topf");

  // --- Mitarbeiterin 2, Handy, hell: zu spaet getippt ------------------------
  const ma2 = await anmelden(ma2Email, { width: 390, height: 844 }, "light", "classic");
  await zuAufgaben(ma2);
  await ma2.getByRole("tab", { name: /^Topf/ }).click();
  const getraenke = ma2.locator(".zv-info-karte", { hasText: "Getränke für die Hausversammlung" });
  await getraenke.waitFor();
  pruefe(!(await ueberlauf(ma2)), "Topf 390 px hell: kein Überlauf");
  await bild(ma2, "umgesetzt-6-topf-handy-classic-hell");
  await ma2.getByRole("button", { name: "Neue Aufgabe" }).click();
  await ma2.fill("#aufgabe-titel", "Altglas wegbringen");
  await ma2.locator(".zv-topf-klartext").waitFor();
  pruefe(!(await ueberlauf(ma2)), "Formular auf dem Handy: kein Überlauf");
  await bild(ma2, "umgesetzt-8-neue-aufgabe-handy-classic-hell", false);
  await ma2.getByRole("button", { name: "Abbrechen" }).click();
  // Mitarbeiterin 1 ist schneller, die Liste auf dem Handy ist noch die alte.
  const id = (await topfListe(ma1)).find((a) => a.titel.startsWith("Getränke"))?.id;
  const schnell = await ma1.evaluate(async (aid) => {
    const token = localStorage.getItem("zimmerakte_token");
    return (await fetch(`/api/aufgaben/${aid}/uebernehmen`, { method: "POST", headers: { Authorization: `Bearer ${token}` } })).status;
  }, id);
  pruefe(schnell === 201, "Mitarbeiterin 1 übernimmt „Getränke“ zuerst");
  await getraenke.getByRole("button", { name: "Übernehmen" }).click();
  const meldung = ma2.locator(".zv-hinweis-fehler");
  await meldung.waitFor();
  pruefe(/war schneller/.test(await meldung.innerText()), `zu spät: „${(await meldung.innerText()).trim()}“`);
  pruefe(!(await ueberlauf(ma2)), "Handy mit Meldung: kein Überlauf");
  await bild(ma2, "umgesetzt-7-zu-spaet-handy-classic-hell");
} catch (err) {
  fehler.push(String(err));
  console.error(err);
} finally {
  await browser.close();
}

if (messungen < ERWARTETE_MESSUNGEN) fehler.push(`nur ${messungen} von ${ERWARTETE_MESSUNGEN} Messungen`);
console.log(`\n${messungen} Messungen, ${fehler.length} Fehler`);
if (fehler.length) {
  for (const f of fehler) console.log(" - " + f);
  process.exit(1);
}
