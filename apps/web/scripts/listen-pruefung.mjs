/**
 * Browserpruefung "Leistungsarten und Abwesenheitsgruende" (migrations/0092,
 * Organisatorisch › Typen & Listen, Abwesenheit eintragen, Stunden buchen)
 * gegen laufende API + Dev-Server. Gemessen statt angesehen:
 *   - keine Liste ist mehr als Ganzes "fest"; gesperrt sind genau die
 *     Eintraege der API (Gruende 3, Leistungsarten 2), jede gesperrte Zeile
 *     traegt die Marke und hat KEIN "Bearbeiten", jede freie hat es;
 *   - ein eigener Grund laesst sich ueber den Dialog anlegen (4 Farben,
 *     2 Moeglichkeiten fuer das Arbeitszeitkonto) und erscheint im Dialog
 *     "Abwesenheit eintragen"; ausgeblendet verschwindet er dort wieder;
 *   - eine eigene Leistungsart erscheint im Buchungsformular der Stunden;
 *   - Kontrast der Sperr-Marke >= 4.5, kein horizontaler Ueberlauf bei
 *     1440 und 390 px, hell und dunkel; keine 5xx-Antworten.
 *
 * Voraussetzung: Mandant PRUEF_MANDANT, Konto PRUEF_LEITUNG mit
 * kalender.typen-verwalten und stunden.einstellungen-verwalten.
 * Aufruf aus apps/web:  node scripts/listen-pruefung.mjs
 * Ein Lauf, der nichts misst, schlaegt fehl (siehe unten).
 */
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
const require = createRequire(import.meta.url);
const { chromium } = (() => {
  for (const p of [process.env.PLAYWRIGHT_PFAD, "playwright", "/opt/node22/lib/node_modules/playwright"].filter(Boolean)) {
    try { return require(p); } catch { /* naechster */ }
  }
  throw new Error("Playwright nicht gefunden -- PLAYWRIGHT_PFAD setzen.");
})();

async function starteBrowser() {
  try { return await chromium.launch(); } catch (e) {
    const basis = "/opt/pw-browsers";
    const kandidaten = [process.env.CHROMIUM_PFAD, ...(existsSync(basis) ? readdirSync(basis) : []).filter((n) => n.startsWith("chromium-")).flatMap((n) => [`${basis}/${n}/chrome-linux64/chrome`, `${basis}/${n}/chrome-linux/chrome`]), `${basis}/chromium/chrome-linux/chrome`].filter(Boolean);
    for (const executablePath of kandidaten) if (existsSync(executablePath)) { try { return await chromium.launch({ executablePath }); } catch { /* naechster */ } }
    throw e;
  }
}

const URL = process.env.BASIS_URL ?? "http://localhost:5173";
const MANDANT = process.env.PRUEF_MANDANT ?? "demo";
const PW = process.env.PRUEF_PASSWORT ?? "demo-passwort-123";
const LEITUNG = process.env.PRUEF_LEITUNG ?? "voll@demo.test";
const BILDER = process.env.PRUEF_BILDER ?? "/tmp/listen-bilder";
mkdirSync(BILDER, { recursive: true });

const fehler = [];
let messungen = 0;
const ok = (b, m) => { messungen++; console.log(`  ${b ? "OK  " : "FEHL"}  ${m}`); if (!b) fehler.push(m); };

const browser = await starteBrowser();
const LAUF = Date.now().toString(36).slice(-4);

async function anmelden(page, email) {
  await page.goto(URL, { waitUntil: "networkidle" });
  await page.fill("#mandantSlug", MANDANT);
  await page.fill("#email", email);
  await page.fill("#passwort", PW);
  await page.click('button[type="submit"]');
  await page.waitForSelector(".zv-content", { timeout: 10000 });
}

async function zu(page, label) {
  const sidebar = page.locator(`.zv-sidebar-nav button:has-text("${label}")`);
  if (await sidebar.first().isVisible().catch(() => false)) await sidebar.first().click();
  else {
    await page.click('.zv-tabbar-app button:has-text("Mehr")');
    await page.waitForSelector("#zv-sammelmenue-panel");
    await page.click(`#zv-sammelmenue-panel button:has-text("${label}")`);
  }
  await page.waitForSelector(`h2:has-text('${label}')`);
}

const api = (page, pfad, methode = "GET", body) =>
  page.evaluate(async ({ pfad, methode, body }) => {
    const r = await fetch(`/api${pfad}`, {
      method: methode,
      headers: { Authorization: `Bearer ${localStorage.getItem("zimmerakte_token")}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, { pfad, methode, body });

const ueberlauf = (page) => page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));

/** WCAG-Kontrast, Farben ueber ein Canvas in sRGB aufgeloest (oklch() kann getComputedStyle nicht umrechnen). */
const kontrast = (page, selektor) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
    const rgb = (farbe) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = "#000"; ctx.fillStyle = farbe; ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3]]; };
    let hg = null;
    for (let e = el; e; e = e.parentElement) { const f = rgb(getComputedStyle(e).backgroundColor); if (f[3] > 250) { hg = f; break; } }
    hg ??= rgb(getComputedStyle(document.body).backgroundColor);
    const vg = rgb(getComputedStyle(el).color);
    const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    const [a, b] = [lum(vg), lum(hg)].sort((x, y) => y - x);
    return Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100;
  }, selektor);

async function oeffneListe(page, liste) {
  const lasche = page.locator(".zv-aktenlippe-lasche");
  if (page.viewportSize().width > 900) {
    await lasche.waitFor({ timeout: 10000 });
    if ((await lasche.getAttribute("aria-expanded")) === "false") await lasche.click();
    await page.locator("#zv-organisatorisch button:has-text('Typen & Listen')").click();
  } else {
    await page.click('.zv-tabbar-app button:has-text("Mehr")');
    await page.waitForSelector("#zv-sammelmenue-panel");
    await page.click('#zv-sammelmenue-panel button:has-text("Typen & Listen")');
  }
  await page.waitForSelector("h2:has-text('Typen & Listen')");
  await page.locator(".zv-typen-nav-punkt", { hasText: liste }).click();
  await page.waitForSelector(`.zv-typen-inhalt h3:has-text('${liste}')`);
  await page.waitForSelector(".zv-typen-liste .zv-info-karte");
}

/** Gesperrte Zeilen tragen die Marke und kein "Bearbeiten", freie umgekehrt. */
async function pruefeSperren(page, testid, apiListe, name) {
  const zeilen = page.locator(`[data-testid=${testid}]`);
  ok((await zeilen.count()) === apiListe.length, `${name}: alle ${apiListe.length} Einträge der API (${await zeilen.count()})`);
  let stimmt = true;
  for (const [i, e] of apiListe.entries()) {
    const z = zeilen.nth(i);
    const marke = (await z.locator(".zv-typen-gesperrt").count()) === 1;
    const bearbeiten = (await z.locator("button:has-text('Bearbeiten')").count()) === 1;
    if (marke !== e.gesperrt || bearbeiten === e.gesperrt || !(await z.textContent()).includes(e.bezeichnung)) stimmt = false;
  }
  ok(stimmt, `${name}: genau die gesperrten (${apiListe.filter((e) => e.gesperrt).map((e) => e.bezeichnung).join(", ")}) ohne „Bearbeiten“, alle anderen mit`);
}

async function durchlauf(breite, hoehe, schema, mitAnlegen) {
  const name = `${breite}-${schema}`;
  console.log(`\n${name}`);
  const ctx = await browser.newContext({ viewport: { width: breite, height: hoehe }, deviceScaleFactor: 2, colorScheme: schema === "dunkel" ? "dark" : "light" });
  const page = await ctx.newPage();
  const serverFehler = [];
  page.on("response", (r) => { if (r.status() >= 500) serverFehler.push(`${r.status()} ${r.url()}`); });
  await anmelden(page, LEITUNG);

  // --- Abwesenheitsgruende ---
  await oeffneListe(page, "Abwesenheitsgründe");
  const punkte = await page.locator(".zv-typen-nav-punkt").allTextContents();
  ok(!punkte.some((p) => p.includes("fest")), "Keine Liste als Ganzes „fest“");
  let gruende = (await api(page, "/kalender/abwesenheitsgruende")).body;
  ok(gruende.filter((g) => g.gesperrt).length === 3, "API: 3 gesperrte Gründe");
  await pruefeSperren(page, "abwesenheitsgrund", gruende, "Gründe");
  const k = await kontrast(page, ".zv-typen-gesperrt");
  ok(k !== null && k >= 4.5, `Kontrast Marke „gesperrt“ ${k} >= 4.5`);
  ok(await page.locator(".zv-typen-sperren li", { hasText: "Freizeitausgleich" }).isVisible(), "Sperrgrund von „frei“ ausgeschrieben");
  let u = await ueberlauf(page);
  ok(u.s <= u.c, `Gründe: kein horizontaler Ueberlauf (${u.s} <= ${u.c})`);
  await page.screenshot({ path: `${BILDER}/${name}-1-abwesenheitsgruende.png`, fullPage: breite < 600 });

  const kur = `Kur ${LAUF}`;
  if (mitAnlegen) {
    await page.locator("button:has-text('Neuer Grund')").click();
    const dlg = page.locator("form:has(#grund-bezeichnung)");
    await dlg.waitFor();
    ok((await dlg.locator("input[name=grund-farbe]").count()) === 4, "Dialog: 4 Farben der Abwesenheiten");
    ok((await dlg.locator("input[name=grund-gutschrift]").count()) === 2, "Dialog: 2 Möglichkeiten fürs Arbeitszeitkonto");
    await dlg.locator("#grund-bezeichnung").fill(kur);
    await dlg.locator("label:has(input[value=hellblau])").click();
    await dlg.locator("label.zv-typen-wahl-option", { hasText: "Keine Gutschrift" }).click();
    await page.screenshot({ path: `${BILDER}/${name}-2-neuer-grund.png` });
    await dlg.locator("button[type=submit]").click();
    await page.locator("[data-testid=abwesenheitsgrund]", { hasText: kur }).waitFor();
    gruende = (await api(page, "/kalender/abwesenheitsgruende")).body;
    const neu = gruende.find((g) => g.bezeichnung === kur);
    ok(neu && neu.farbe === "hellblau" && neu.gutschrift === false && !neu.gesperrt, `Über den Dialog angelegt: ${kur} (hellblau, keine Gutschrift)`);

    // Erscheint im Dialog "Abwesenheit eintragen" -- und nach dem Ausblenden nicht mehr.
    await zu(page, "Kalender");
    await page.locator("button.zv-btn-sekundaer:has-text('Abwesenheit')").first().click();
    const abw = page.locator("form:has(input[name=abw-art])");
    await abw.waitFor();
    const angebot = await abw.locator("label.zv-art-wahl-option").allTextContents();
    ok(angebot.includes(kur) && angebot.includes("krank") && angebot.includes("Urlaub"), `Eintragen bietet den neuen Grund an (${angebot.join(", ")})`);
    await page.screenshot({ path: `${BILDER}/${name}-3-abwesenheit-eintragen.png` });
    await page.keyboard.press("Escape");
    await api(page, `/kalender/abwesenheitsgruende/${neu.id}`, "PATCH", { aktiv: false });
    await page.reload({ waitUntil: "load" });
    await page.waitForSelector(".zv-content");
    await zu(page, "Kalender");
    await page.locator("button.zv-btn-sekundaer:has-text('Abwesenheit')").first().click();
    await abw.waitFor();
    ok(!(await abw.locator("label.zv-art-wahl-option").allTextContents()).includes(kur), "Ausgeblendet: nicht mehr wählbar");
    await page.keyboard.press("Escape");
    await api(page, `/kalender/abwesenheitsgruende/${neu.id}`, "DELETE");
    await page.reload({ waitUntil: "load" });
    await page.waitForSelector(".zv-content");
  }

  // --- Leistungsarten ---
  await oeffneListe(page, "Leistungsarten");
  let arten = (await api(page, "/leistungsarten")).body;
  ok(arten.filter((a) => a.gesperrt).map((a) => a.schluessel).join() === "einzelbetreuung,gruppenangebot", "API: Einzelbetreuung und Gruppenangebot gesperrt");
  await pruefeSperren(page, "leistungsart", arten, "Leistungsarten");
  u = await ueberlauf(page);
  ok(u.s <= u.c, `Leistungsarten: kein horizontaler Ueberlauf (${u.s} <= ${u.c})`);
  await page.screenshot({ path: `${BILDER}/${name}-4-leistungsarten.png`, fullPage: breite < 600 });

  if (mitAnlegen) {
    const neuArt = `Hausaufgabenhilfe ${LAUF}`;
    await page.locator("button:has-text('Neue Leistungsart')").click();
    const dlg = page.locator("form:has(#leistung-bezeichnung)");
    await dlg.locator("#leistung-bezeichnung").fill(neuArt);
    await dlg.locator("button[type=submit]").click();
    await page.locator("[data-testid=leistungsart]", { hasText: neuArt }).waitFor();
    ok(true, `Über den Dialog angelegt: ${neuArt}`);
    await zu(page, "Stunden");
    await page.locator("button:has-text('Stunden buchen')").first().click();
    await page.waitForSelector("#std-art");
    const optionen = await page.locator("#std-art option").allTextContents();
    ok(optionen.includes(neuArt) && optionen[0] === "Einzelbetreuung", `Buchungsformular bietet sie an (${optionen.length} Arten)`);
    u = await ueberlauf(page);
    ok(u.s <= u.c, `Buchungsformular: kein horizontaler Ueberlauf (${u.s} <= ${u.c})`);
    await page.keyboard.press("Escape");
    arten = (await api(page, "/leistungsarten")).body;
    await api(page, `/leistungsarten/${arten.find((a) => a.bezeichnung === neuArt).id}`, "DELETE");
  }
  ok(serverFehler.length === 0, `Keine 5xx-Antworten (${serverFehler.join(", ") || "keine"})`);
  await ctx.close();
}

await durchlauf(1440, 900, "dunkel", true);
await durchlauf(1440, 900, "hell", false);
await durchlauf(390, 844, "hell", false);
await browser.close();

// 1. Lauf 20 Messungen (mit Anlegen), danach je 12.
const ERWARTET = 20 + 2 * 12;
if (messungen < ERWARTET) {
  console.log(`\nNur ${messungen} von ${ERWARTET} Messungen -- Pruefung unvollstaendig.`);
  process.exit(1);
}
if (fehler.length > 0) {
  console.log(`\n${fehler.length} Fehler:`);
  for (const f of fehler) console.log(`  - ${f}`);
  process.exit(1);
}
console.log(`\nAlle ${messungen} Messungen in Ordnung. Bilder: ${BILDER}`);
