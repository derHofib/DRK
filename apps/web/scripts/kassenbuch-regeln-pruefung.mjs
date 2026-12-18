/**
 * Kassenbuch Teil 5 (Migration 0095, 05.12.2026) im echten Browser:
 * Buchungsarten mit Regel, Hauskonten mit Abschlag, Häuser-Übersicht,
 * Auszahlungsregel in der Akte, Vorschlag in der HZL-Woche,
 * Monatsumbuchungen, Belege an einer Buchung, Einstellung "5. Woche" --
 * und kein waagerechter Überlauf am Rechner und am Handy.
 *
 * Erwartet den Beispieltraeger aus /mnt/project-files/kassenbuch-quittung/
 * quelle/beispieldaten (neu.sh <slug>) und legt die Teil-5-Daten selbst per
 * API an (Regel bei Noah und Emma, Abschlag, Bankzahlung, Beleg). Bucht
 * wirklich -- nur gegen eine Dev-Datenbank und einmal je frischem Seed.
 *
 * Bricht ab, wenn weniger als 35 Pruefungen liefen. GEGENPROBE=1 blendet
 * den Regel-Hinweis der HZL-Woche per CSS aus -- dann muss es rot werden.
 *
 *   node scripts/kassenbuch-regeln-pruefung.mjs <slug> <email> <passwort> [bildordner]
 */
import { createRequire } from "node:module";
import { konsoleBereich } from "./konsole-weg.mjs";
import { mkdirSync } from "node:fs";

const require = createRequire(import.meta.url);
const { chromium } = (() => {
  for (const p of [process.env.PLAYWRIGHT_PFAD, "playwright", "/opt/node22/lib/node_modules/playwright"].filter(Boolean)) {
    try {
      return require(p);
    } catch {
      /* naechster */
    }
  }
  throw new Error("Playwright nicht gefunden (PLAYWRIGHT_PFAD setzen).");
})();

const [, , SLUG, EMAIL, PASSWORT, ordner] = process.argv;
if (!SLUG || !EMAIL || !PASSWORT) {
  console.error("Nutzung: node scripts/kassenbuch-regeln-pruefung.mjs <slug> <email> <passwort> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL || "http://localhost:5173";
const API = process.env.API_URL || "http://localhost:3000";
if (ordner) mkdirSync(ordner, { recursive: true });

let messungen = 0;
const fehler = [];
function pruefe(ok, text) {
  messungen++;
  if (!ok) fehler.push(text);
  console.log(`${ok ? "OK  " : "FAIL"} ${text}`);
}

// ------------------------------------------------ Daten per API (einmal) ----
// Der Login ist auf 10 je Minute begrenzt: ein Token fuer alles.
const token = (await (await fetch(`${API}/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ mandantSlug: SLUG, email: EMAIL, passwort: PASSWORT }),
})).json()).accessToken;
async function api(pfad, methode = "GET", body, kopf = {}) {
  const r = await fetch(API + pfad, {
    method: methode,
    headers: { authorization: `Bearer ${token}`, "idempotency-key": crypto.randomUUID(), ...(body && !(body instanceof Uint8Array) ? { "content-type": "application/json" } : {}), ...kopf },
    body: body instanceof Uint8Array ? body : body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${methode} ${pfad}: ${r.status} ${text}`);
  return text ? JSON.parse(text) : null;
}
const klienten = await api("/klienten");
const kid = (vorname) => klienten.find((k) => k.vorname === vorname).id;
const typen = await api("/kassenbuchungstypen");
const typId = (n) => typen.find((t) => t.bezeichnung === n).id;
const standorte = await api("/standorte");
const park = standorte.find((s) => s.name === "Haus am Park").id;
const hauskonten = await api("/kassenbuchungen/hauskonten");
const strom = hauskonten.find((h) => h.bezeichnung === "Strom").id;

const schonVorbereitet = (await api(`/kassenbuchungen/klient/${kid("Noah")}/auszahlungsregeln`)).length > 0;
let ausgabe = null;
if (!schonVorbereitet) {
await api(`/kassenbuchungen/klient/${kid("Noah")}/auszahlungsregeln`, "POST", {
  giltAb: "2026-11-01", giltBis: "2027-06-30", monatsbetragCent: 44900, rhythmus: "woechentlich", auszahlungstag: 1, abzugZeitpunkt: "monatsanfang",
  abzuege: [{ typId: typId("Spargeld"), betragCent: 2000 }, { typId: typId("Stromgeld"), betragCent: 3000 }],
});
await api(`/kassenbuchungen/klient/${kid("Emma")}/auszahlungsregeln`, "POST", {
  giltAb: "2026-10-01", giltBis: "2026-12-31", monatsbetragCent: 40000, rhythmus: "zweiwoechentlich", auszahlungstag: 3, abzugZeitpunkt: "eingang",
  abzuege: [{ typId: typId("Stromgeld"), betragCent: 3000 }],
});
const gemeinschaft = (await api("/kassenbuchungen/hauskonten", "POST", { bezeichnung: "Gemeinschaft", beschreibung: "Haushaltsgeld, Putzmittel" })).find((h) => h.bezeichnung === "Gemeinschaft").id;
await api("/kassenbuchungstypen", "POST", { bezeichnung: "Haushaltsgeld", kommentarPflicht: false, verwendung: "einbehalten", hauskontoArtId: gemeinschaft, alsAbzug: true, belegNoetig: false });
await api("/kassenbuchungen/hauskonto-abschlaege", "POST", { standortId: park, hauskontoArtId: strom, betragCent: 18500, giltAb: "2026-01-01" });
for (const monat of ["2026-10", "2026-11"]) {
  await api("/kassenbuchungen", "POST", { standortId: park, datum: `${monat}-15`, betragCent: -18500, typId: typId("Sonstiges"), verwendungszweck: `Abschlag Stadtwerke ${monat}`, zahlungsweg: "ueberweisung", hauskontoArtId: strom });
}
for (const vorname of ["Jonas", "Mia", "Leon"]) {
  await api("/kassenbuchungen", "POST", { klientId: kid(vorname), datum: "2026-11-02", betragCent: -3000, typId: typId("Stromgeld"), verwendungszweck: "Strom November" });
}
await api("/kassenbuchungen/monatsumbuchungen", "POST", { eintraege: [{ klientId: kid("Noah"), monat: "2026-11" }] });
ausgabe = await api("/kassenbuchungen", "POST", { standortId: park, datum: "2026-12-03", betragCent: -2380, typId: typId("Sonstiges"), verwendungszweck: "Putzmittel Drogerie", zahlungsweg: "bar", unterschriftBase64: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==" }).catch(() => null);
if (ausgabe) {
  const pdf = new TextEncoder().encode("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
  await api(`/kassenbuchungen/${ausgabe.id}/belege?name=Kassenbon-Drogerie.pdf`, "POST", pdf, { "content-type": "application/pdf" });
}
} else {
  ausgabe = (await api("/kassenbuchungen?anzahl=200")).find((b) => b.verwendungszweck === "Putzmittel Drogerie") ?? null;
}

// ----------------------------------------------------------- Browser ----
const browser = await chromium.launch().catch(() => chromium.launch({ executablePath: process.env.CHROMIUM_PFAD || "/opt/pw-browsers/chromium" }));
let anmeldung = null;
async function fenster(breite, design, theme) {
  const mobil = breite < 700;
  const context = await browser.newContext({
    viewport: { width: breite, height: mobil ? 844 : 1000 },
    deviceScaleFactor: ordner ? 2 : 1,
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    hasTouch: mobil,
    isMobile: mobil,
    ...(anmeldung ? { storageState: anmeldung } : {}),
  });
  await context.addInitScript(([d, t]) => {
    localStorage.setItem("zimmerakte_design", d);
    localStorage.setItem("zimmerakte_theme", t);
  }, [design, theme]);
  const page = await context.newPage();
  page.on("pageerror", (e) => fehler.push(`pageerror ${e.message}`));
  await page.goto(BASIS, { waitUntil: anmeldung ? "load" : "networkidle" });
  if (!anmeldung) {
    await page.fill("#mandantSlug", SLUG);
    await page.fill("#email", EMAIL);
    await page.fill("#passwort", PASSWORT);
    await page.click('button[type="submit"]');
  }
  await page.waitForSelector(".zv-content", { timeout: 15000 });
  anmeldung ??= await context.storageState();
  if (process.env.GEGENPROBE) await page.addStyleTag({ content: ".zv-kb-regel-hinweis{display:none!important}" });
  return { context, page };
}

async function gehe(page, label) {
  const imMenue = () => page.locator(`:is(.zv-sidebar, .zv-sammelmenue, .zv-tabbar) :is(button,a):has-text("${label}") >> visible=true`);
  // Bis zu drei Anlaeufe: Organisatorisch/„Mehr“ klappen auf und zu, und ein
  // Punkt mit Unterpunkten (Klienten, Kassenbuch) oeffnet am Handy zuerst
  // nur seine Gruppe.
  for (let i = 0; i < 4 && !(await imMenue().count()); i++) {
    const org = page.locator('button:has-text("Organisatorisch") >> visible=true');
    const mehr = page.locator('button:has-text("Mehr") >> visible=true');
    const eltern = page.locator('.zv-sammelmenue :is(button,a):has-text("Kassenbuch") >> visible=true');
    if (["HZL", "DATEV-Export"].includes(label) && (await eltern.count())) await eltern.first().click();
    else if (i % 2 === 0 && (await org.count())) await org.first().click();
    else if (await mehr.count()) await mehr.first().click();
    await page.waitForTimeout(400);
  }
  await imMenue().first().click();
  await page.waitForTimeout(500);
  if (await page.locator(".zv-sammelmenue >> visible=true").count()) {
    const nochmal = page.locator(`.zv-sammelmenue :is(button,a):has-text("${label}") >> visible=true`);
    if (await nochmal.count()) await nochmal.first().click();
  }
  await page.waitForTimeout(800);
}
async function ohneUeberlauf(page, wo) {
  const u = await page.evaluate(() => {
    const de = document.documentElement;
    const modal = document.querySelector(".zv-modal");
    return { seite: de.scrollWidth - de.clientWidth, modal: modal ? modal.scrollWidth - modal.clientWidth : 0 };
  });
  pruefe(u.seite <= 0 && u.modal <= 0, `${wo}: kein waagerechter Überlauf (Seite ${u.seite}, Fenster ${u.modal})`);
}
const bild = async (page, name, ganz = false) => ordner && page.screenshot({ path: `${ordner}/${name}.png`, fullPage: ganz });
const sichtbar = (page, sel) => page.locator(`${sel} >> visible=true`).count();

async function zurAkte(page, vorname) {
  await gehe(page, "Klienten");
  await page.locator(".zv-kl-karte", { hasText: vorname }).first().click();
  await page.waitForTimeout(800);
  await page.locator('[role="tab"], .zv-reiter button', { hasText: /^Akte$/ }).first().click();
  await page.waitForTimeout(800);
}

for (const [breite, design, theme, name] of [
  [1440, "classic", "hell", "rechner"],
  [1440, "modern", "dunkel", "rechner-modern"],
  [390, "classic", "hell", "handy"],
]) {
  const { context, page } = await fenster(breite, design, theme);
  const voll = name === "rechner";

  // ---- Typen & Listen: Buchungsarten mit Regel, Hauskonten ----
  await konsoleBereich(page, "Typen & Listen");
  await page.locator(".zv-typen-nav-punkt", { hasText: "Buchungsarten" }).click();
  await page.waitForTimeout(600);
  const stromZeile = await page.locator(".zv-info-karte", { hasText: "Stromgeld" }).first().innerText();
  pruefe(/Einbehalten, Hauskonto Strom/.test(stromZeile), `${name}: Buchungsart Stromgeld zeigt „Einbehalten, Hauskonto Strom“`);
  await ohneUeberlauf(page, `${name} Buchungsarten`);
  await page.locator(".zv-info-karte", { hasText: "Stromgeld" }).first().locator("button", { hasText: "Bearbeiten" }).click();
  await page.waitForSelector(".zv-modal");
  pruefe((await page.locator(".zv-modal .zv-kb-art-wahl").count()) === 4, `${name}: vier Kacheln „Was passiert mit dem Geld?“`);
  pruefe((await page.locator(".zv-modal .zv-kb-art-wahl.active").innerText()).includes("Einbehalten"), `${name}: Kachel „Einbehalten“ gewählt`);
  pruefe((await page.$eval("#typ-hauskonto", (s) => s.selectedOptions[0]?.textContent)) === "Strom", `${name}: Hauskonto Strom gewählt`);
  await ohneUeberlauf(page, `${name} Buchungsart bearbeiten`);
  await bild(page, `umgesetzt-${name}-buchungsart`);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);

  await page.locator(".zv-typen-nav-punkt", { hasText: "Hauskonten" }).click();
  await page.waitForTimeout(600);
  const strZeile = await page.locator(".zv-info-karte", { hasText: "Strom" }).first().innerText();
  pruefe(strZeile.includes("Stromgeld"), `${name}: Hauskonto Strom „gespeist aus Stromgeld“`);
  pruefe((await page.locator(".zv-info-karte", { hasText: "Gemeinschaft" }).count()) === 1, `${name}: Hauskonto Gemeinschaft gelistet`);
  await ohneUeberlauf(page, `${name} Hauskonten`);
  await bild(page, `umgesetzt-${name}-hauskonten`);

  // ---- Kassenbuch: Wartet auf Sie, Monatsumbuchungen, Häuser ----
  await gehe(page, "Kassenbuch");
  await page.waitForSelector(".zv-kb-liste", { timeout: 8000 }).catch(async (e) => {
    await page.screenshot({ path: "/tmp/fehlerbild.png" });
    throw e;
  });
  const wartet = await page.locator(".zv-kb-wartet").innerText();
  pruefe(/Monatsumbuchung/.test(wartet), `${name}: „Wartet auf Sie“ nennt die Monatsumbuchung`);
  pruefe(/Auszahlungsregel endet:.*Emma/.test(wartet), `${name}: „Wartet auf Sie“ nennt Emmas auslaufende Regel`);
  if (voll) {
    await bild(page, `umgesetzt-${name}-wartet`);
  }
  await page.locator('[data-pruefung="wartet-umbuchung"] button').click();
  await page.waitForSelector('[data-pruefung="monatsumbuchungen"]');
  await page.waitForTimeout(600);
  const umb = await page.locator('[data-pruefung="monatsumbuchungen"]').innerText();
  pruefe(/Noah Fischer · Dezember 2026/.test(umb), `${name}: Noahs Dezember ist fällig`);
  pruefe(!/Noah Fischer · November 2026/.test(umb), `${name}: Noahs November ist schon gebucht und fehlt`);
  pruefe(/Spargeld\s20,00\s€/.test(umb) && /Stromgeld\s30,00\s€/.test(umb), `${name}: Abzüge Spargeld 20 € und Stromgeld 30 €`);
  await ohneUeberlauf(page, `${name} Monatsumbuchungen`);
  await bild(page, `umgesetzt-${name}-monatsumbuchung`);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);

  await page.locator(".zv-kb-leiste [role=radio]", { hasText: "Häuser" }).click();
  await page.waitForSelector('[data-pruefung="haeuser"]');
  await page.waitForTimeout(800);
  const parkKarte = await page.locator(".zv-kb-haus-karte", { hasText: "Haus am Park" }).innerText();
  pruefe(/Strom/.test(parkKarte) && /Hauskasse/.test(parkKarte) && /Klient:innen/.test(parkKarte), `${name}: Haus am Park zeigt Hauskasse, Strom, Klient:innen`);
  await ohneUeberlauf(page, `${name} Häuser`);
  await page.locator(".zv-kb-haus-karte", { hasText: "Haus am Park" }).locator("button", { hasText: "Übersicht" }).click();
  await page.waitForSelector('[data-pruefung="haus-detail"] .zv-kb-saeulen');
  await page.waitForTimeout(600);
  pruefe((await page.locator(".zv-kb-saeulen-monat").count()) === 12, `${name}: 12 Monate im Strom-Diagramm`);
  const hoehe = await page.locator(".zv-kb-saeule-abschlag").nth(10).evaluate((e) => e.getBoundingClientRect().height);
  pruefe(hoehe > 20, `${name}: Abschlag-Säule November sichtbar (${Math.round(hoehe)} px)`);
  const posten = await page.locator(".zv-kb-posten").innerText();
  pruefe(/Stromgeld/.test(posten) && /Sonstiges/.test(posten), `${name}: Einnahmen/Ausgaben nennen Stromgeld und die Bankzahlung`);
  await ohneUeberlauf(page, `${name} Haus am Park`);
  await bild(page, `umgesetzt-${name}-haus`, true);

  // ---- HZL-Woche: Anteil aus der Regel ----
  await gehe(page, "HZL");
  await page.waitForTimeout(1000);
  // KW 49 hat Noah im Beispiel schon bekommen; KW 50 (7.12.) ist Dezember-Termin 2.
  await page.selectOption('select[aria-label="Kalenderwoche"]', "50");
  await page.waitForTimeout(1200);
  const noahZeile = page.locator("tr", { hasText: "Noah" }).first();
  const zeilenText = await noahZeile.innerText();
  pruefe((await sichtbar(page, '[data-pruefung="regel-hinweis"]')) > 0, `${name}: HZL-Woche zeigt den Regel-Hinweis`);
  pruefe(/99,75/.test(zeilenText), `${name}: Vorschlag für Noah 99,75 € (${zeilenText.replace(/\s+/g, " ").slice(0, 90)})`);
  await ohneUeberlauf(page, `${name} HZL`);
  if (voll) await bild(page, `umgesetzt-${name}-hzl`);

  // ---- Akte: Auszahlungsregel ----
  await zurAkte(page, "Noah");
  const karte = page.locator('[data-pruefung="auszahlungsregel"]');
  await karte.scrollIntoViewIfNeeded();
  const karteText = await karte.innerText();
  pruefe(/Wird ausgezahlt\s*399,00/.test(karteText), `${name}: Akte: 449 − 20 − 30 = 399,00 € werden ausgezahlt`);
  pruefe((karteText.match(/Teil \d von 4/g) ?? []).length === 4, `${name}: Akte: Vorschau mit 4 Terminen`);
  await ohneUeberlauf(page, `${name} Akte Regel`);
  await bild(page, `umgesetzt-${name}-akte-regel`);
  await karte.locator("button", { hasText: "Neue Regel" }).click();
  await page.waitForSelector(".zv-kb-regel-rechnung");
  pruefe(/99,75\s€\sje Woche/.test(await page.locator(".zv-kb-regel-rechnung").innerText()), `${name}: Regel-Dialog rechnet 99,75 € je Woche`);
  await ohneUeberlauf(page, `${name} Regel-Dialog`);
  if (voll) await bild(page, `umgesetzt-${name}-regel-dialog`);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);

  // ---- Beleg an einer Buchung ----
  if (ausgabe) {
    await gehe(page, "Kassenbuch");
    await page.waitForSelector(".zv-kb-liste");
    await page.locator(".zv-kb-leiste [role=radio]", { hasText: "Häuser" }).click();
    await page.waitForTimeout(800);
    await page.locator(".zv-kb-oeffnen", { hasText: "Putzmittel" }).first().click();
    await page.waitForSelector('[data-pruefung="belege"] .zv-kb-beleg');
    pruefe((await page.locator('[data-pruefung="belege"] .zv-kb-beleg').count()) === 1, `${name}: Buchung zeigt 1 Beleg`);
    pruefe((await page.locator('[data-pruefung="belege"] button', { hasText: "Beleg fotografieren" }).count()) === 1, `${name}: „Beleg fotografieren“ vorhanden`);
    await ohneUeberlauf(page, `${name} Buchung mit Beleg`);
    await bild(page, `umgesetzt-${name}-beleg`);
  }
  await context.close();
}

// ---- Einstellungen: 5. Auszahlungstag (einmal, Rechner) ----
{
  const { context, page } = await fenster(1440, "classic", "hell");
  // Seit 18.12.2026 in der Admin-Konsole statt in den Einstellungen.
  await konsoleBereich(page, "Kassenbuch & DATEV");
  await page.waitForTimeout(800);
  const radios = await page.locator('[data-pruefung="fuenfte-woche"] input[type=radio]').count();
  pruefe(radios === 2, `Einstellungen: zwei Wahlen für den 5. Auszahlungstag (${radios})`);
  pruefe(await page.locator('[data-pruefung="fuenfte-woche"] input[type=radio]').first().isChecked(), "Einstellungen: Vorgabe „verschieben“");
  await bild(page, "umgesetzt-einstellungen-fuenfte-woche");
  await context.close();
}

await browser.close();
console.log(`\n${messungen} Prüfungen, ${fehler.length} Fehler`);
if (messungen < 35) {
  console.error("Zu wenige Prüfungen -- das Skript hat nicht gemessen, was es soll.");
  process.exit(1);
}
if (fehler.length) {
  console.error(fehler.join("\n"));
  process.exit(1);
}
