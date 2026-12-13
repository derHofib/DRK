/**
 * Browserpruefung "Neues Zimmer" (Konzept 13.12.2026, Stufe 1+2).
 * Misst statt anzusehen:
 *   - ein Dialog mit den Abschnitten Grunddaten, Ausstattung, Inventar und
 *     Schlüssel, Fotos, Hinweise -- auf der Zimmerseite UND im Raumplan;
 *   - doppelte Nummer („Zi. 102“ = „102“) wird beim Tippen gemeldet, Anlegen
 *     ist gesperrt; bei einer deaktivierten Nummer steht „Wieder aktivieren“;
 *   - nach dem Anlegen stimmen Fläche, Merkmale, Inventar, Schlüssel und
 *     Fotos laut Server, und der Steckbrief im Panel zeigt sie (Fotos geladen);
 *   - Ausmustern nimmt einen Gegenstand aus dem Steckbrief;
 *   - Wohnung: Anschrift Pflicht, Zähler mit Anfangsstand, Miete in Cent;
 *   - Serie legt an und überspringt vorhandene Nummern;
 *   - „Wieder aktivieren“ macht das deaktivierte Zimmer sichtbar;
 *   - Zimmer-Merkmale unter Typen & Listen; Filter „Merkmal“ in der Liste;
 *   - kein waagerechter Überlauf (Dialog und Panel, 1440 und 390 px, beide Stile).
 *
 * Voraussetzung: API + Dev-Server laufen, Träger aus seed-zimmer.ts
 * (Haus am Park mit 101 belegt, 102, 103, 104 deaktiviert; Einzelwohnen Süd).
 * Das Skript ändert Daten; für einen zweiten Lauf neu seeden.
 *
 * Nutzung: node scripts/zimmer-anlage-pruefung.mjs <slug> <leitungEmail> <passwort> [bildordner]
 */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
// sharp gehoert der API; nur fuer zwei Testbilder ohne Menschen darauf.
const sharp = createRequire(fileURLToPath(new URL("../../api/package.json", import.meta.url)))("sharp");

const [, , slug, leitungEmail, passwort, bildordner] = process.argv;
if (!slug || !leitungEmail || !passwort) {
  console.error("Nutzung: node scripts/zimmer-anlage-pruefung.mjs <slug> <leitungEmail> <passwort> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL ?? "http://localhost:5173";
const ERWARTETE_MESSUNGEN = 39;
const browser = await chromium.launch(process.env.CHROMIUM_PFAD ? { executablePath: process.env.CHROMIUM_PFAD } : {});
const fehler = [];
let messungen = 0;
function pruefe(bedingung, beschreibung) {
  messungen++;
  if (!bedingung) fehler.push(beschreibung);
  console.log(`${bedingung ? "OK  " : "FAIL"} ${beschreibung}`);
}
/** Seite UND jedes Kind des Dialogs bzw. Panels innerhalb seines Rahmens. */
const ueberlauf = (page, selektor) =>
  page.evaluate((selektor) => {
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth) return "Seite";
    const rahmen = document.querySelector(selektor);
    if (!rahmen) return "fehlt";
    const r = rahmen.getBoundingClientRect();
    const raus = [...rahmen.querySelectorAll("*")].find((k) => {
      const kr = k.getBoundingClientRect();
      return kr.width > 0 && kr.right > r.right + 0.5;
    });
    return raus ? `${raus.tagName}.${raus.className}` : null;
  }, selektor);
const bild = async (page, name, fullPage = false) => bildordner && page.screenshot({ path: `${bildordner}/${name}.png`, fullPage });
const api = (page, pfad) =>
  page.evaluate(async (pfad) => {
    const r = await fetch(`/api${pfad}`, { headers: { Authorization: `Bearer ${localStorage.getItem("zimmerakte_token")}` } });
    return r.json();
  }, pfad);

async function testbild(farbe) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="${farbe}"/><rect x="80" y="320" width="320" height="200" fill="#8d6e63"/><rect x="480" y="80" width="220" height="260" fill="#bbdefb" stroke="#fff" stroke-width="12"/></svg>`;
  return { name: `zimmer-${farbe.slice(1)}.png`, mimeType: "image/png", buffer: await sharp(Buffer.from(svg)).png().toBuffer() };
}

async function anmelden(viewport, colorScheme, design) {
  const page = await browser.newPage({ viewport, colorScheme, deviceScaleFactor: bildordner ? 2 : 1 });
  await page.goto(BASIS, { waitUntil: "networkidle" });
  await page.evaluate((d) => localStorage.setItem("zimmerakte_design", d), design);
  await page.fill("#mandantSlug", slug);
  await page.fill("#email", leitungEmail);
  await page.fill("#passwort", passwort);
  await page.click('button[type="submit"]');
  await page.waitForSelector(".zv-content", { timeout: 10000 });
  return page;
}

async function zuZimmern(page) {
  await page.getByRole("button", { name: /^Standorte/ }).first().click();
  await page.locator('button:has-text("Verwalten")').first().click();
  await page.waitForSelector(".zv-room-card-knopf");
}

const karte = (page, nummer) => page.locator(".zv-room-card-knopf").filter({ has: page.locator(".zv-room-nummer", { hasText: new RegExp(`^${nummer}$`) }) });

async function dialogOeffnen(page) {
  await page.locator(".zv-seiten-kopf").getByRole("button", { name: "Neues Zimmer" }).first().click();
  await page.waitForSelector(".zv-zimmer-formular");
  return page.locator(".zv-modal");
}

async function standortWaehlen(dialog, name) {
  const auswahl = dialog.locator("#zf-standort");
  if (await auswahl.count()) await auswahl.selectOption({ label: name });
}

async function abschnittOeffnen(dialog, text) {
  const d = dialog.locator(`details.zv-klient-neu-gruppe:has(> summary:has-text("${text}"))`);
  if ((await d.getAttribute("open")) === null) await d.locator("summary").click();
  return d;
}

// --- Desktop 1440, Classic hell -------------------------------------------
{
  const page = await anmelden({ width: 1440, height: 1000 }, "light", "classic");
  await zuZimmern(page);
  const merkmale = await api(page, "/zimmer/merkmale");
  pruefe(merkmale.length === 7, `Startliste hat 7 Merkmale (${merkmale.length})`);

  let dialog = await dialogOeffnen(page);
  const abschnitte = (await dialog.locator(".zv-klient-neu-abschnitt").allTextContents()).map((t) => t.replace(/\(.*\)/, "").trim());
  pruefe(
    ["Grunddaten", "Ausstattung", "Inventar und Schlüssel", "Fotos", "Hinweise"].every((a) => abschnitte.some((x) => x.startsWith(a))),
    `Dialog hat die Abschnitte Grunddaten, Ausstattung, Inventar und Schlüssel, Fotos, Hinweise (${abschnitte.join(" | ")})`,
  );
  pruefe((await dialog.locator("details:has-text('Zähler')").count()) === 0, "Bei Art „Zimmer“ gibt es keinen Abschnitt Zähler/Miete");
  await standortWaehlen(dialog, "Haus am Park");
  await bild(page, "umgesetzt-1-dialog-classic-hell");

  await dialog.locator("#zf-nummer").fill("Zi. 102");
  await dialog.locator("#zf-nummer-treffer").waitFor({ timeout: 4000 }).catch(() => {});
  pruefe((await dialog.locator("#zf-nummer-treffer").textContent())?.includes("gibt es an diesem Standort schon"), "„Zi. 102“ wird als vorhandenes Zimmer 102 erkannt");
  pruefe(await dialog.locator('button[type="submit"]').isDisabled(), "Anlegen ist bei doppelter Nummer gesperrt");

  await dialog.locator("#zf-nummer").fill("104");
  await dialog.getByRole("button", { name: "Wieder aktivieren" }).waitFor({ timeout: 4000 }).catch(() => {});
  pruefe(await dialog.getByRole("button", { name: "Wieder aktivieren" }).isVisible(), "Deaktivierte Nummer 104: „Wieder aktivieren“ wird angeboten");

  await dialog.locator("#zf-nummer").fill("105");
  await page.waitForTimeout(700);
  pruefe((await dialog.locator("#zf-nummer-treffer").count()) === 0, "Neue Nummer 105 ohne Hinweis");
  await dialog.locator("#zf-bezeichnung").fill("Eckzimmer mit Balkon");
  await abschnittOeffnen(dialog, "Ausstattung");
  await dialog.locator("#zf-flaeche").fill("18,5");
  await dialog.locator("#zf-barrierefrei").selectOption("teilweise");
  await dialog.locator("#zf-barrierefrei-hinweis").fill("bodengleiche Dusche");
  const chips = dialog.locator(".zv-regel-chips .zv-regel-chip");
  await chips.nth(0).click();
  await chips.nth(1).click();
  pruefe((await dialog.locator('.zv-regel-chip[aria-pressed="true"]').count()) === 2, "Zwei Merkmale gewählt (aria-pressed)");
  await abschnittOeffnen(dialog, "Inventar");
  await dialog.getByRole("button", { name: "Gegenstand hinzufügen" }).click();
  await dialog.getByRole("button", { name: "Gegenstand hinzufügen" }).click();
  await dialog.getByLabel("Gegenstand 1", { exact: true }).fill("Bett");
  await dialog.getByLabel("Gegenstand 2", { exact: true }).fill("Stuhl");
  await dialog.getByLabel("Anzahl Gegenstand 2").fill("2");
  await dialog.locator("#zf-schluessel-anzahl").fill("2");
  await dialog.locator("#zf-schluessel-kennung").fill("S-105");
  await abschnittOeffnen(dialog, "Fotos");
  await dialog.locator("#zf-fotos").setInputFiles([await testbild("#e8d5b7"), await testbild("#cfd8dc")]);
  await abschnittOeffnen(dialog, "Hinweise");
  await dialog.locator("#zf-hinweise").fill("Fenster klemmt im Winter.");
  const klartext = (await dialog.locator("[data-testid=zimmer-neu-klartext]").textContent()) ?? "";
  pruefe(klartext.includes("105 (Zimmer)") && klartext.includes("Haus am Park") && klartext.includes("2 Merkmale") && klartext.includes("2 Gegenstände"), `Klartext nennt Nummer, Standort, Merkmale, Inventar („${klartext.trim()}“)`);
  const u1 = await ueberlauf(page, ".zv-modal");
  pruefe(u1 === null, `Dialog 1440 Classic: kein Überlauf (${u1})`);
  await bild(page, "umgesetzt-2-dialog-ausgefuellt-classic-hell", true);
  await dialog.locator('button[type="submit"]').click();
  await page.waitForSelector("[data-testid=zimmer-steckbrief] .zv-zimmer-fakten", { timeout: 10000 });

  const liste = await api(page, "/zimmer");
  const z105 = liste.find((z) => z.nummer === "105");
  const s = z105 && (await api(page, `/zimmer/${z105.id}/steckbrief`));
  pruefe(s && s.flaecheQm === 18.5 && s.barrierefreiheit === "teilweise" && s.merkmale.length === 2, "Server: Fläche 18,5, teilweise barrierefrei, 2 Merkmale");
  pruefe(s && s.inventar.length === 2 && s.inventar.some((i) => i.bezeichnung === "Stuhl" && i.anzahl === 2), "Server: Inventar Bett + 2 × Stuhl");
  pruefe(s && s.schluesselAnzahl === 2 && s.schluesselKennung === "S-105" && s.hinweise === "Fenster klemmt im Winter.", "Server: Schlüssel 2 / S-105 und Hinweis");
  pruefe(s && s.fotos.length === 2, `Server: 2 Fotos (${s?.fotos.length})`);
  const steck = page.locator("[data-testid=zimmer-steckbrief]");
  await page.waitForFunction(() => [...document.querySelectorAll(".zv-zimmer-foto img")].filter((i) => i.complete && i.naturalWidth > 0).length === 2, null, { timeout: 8000 }).catch(() => {});
  const geladen = await page.evaluate(() => [...document.querySelectorAll(".zv-zimmer-foto img")].filter((i) => i.complete && i.naturalWidth > 0).length);
  pruefe(geladen === 2, `Steckbrief zeigt 2 geladene Fotos (${geladen})`);
  const fakten = (await steck.locator(".zv-zimmer-fakten").textContent()) ?? "";
  pruefe(fakten.includes("18,5 m²") && /teilweise/i.test(fakten) && (await steck.locator(".zv-zimmer-merkmale li").count()) === 2, `Steckbrief: Fakten und 2 Merkmale („${fakten}“)`);
  const u2 = await ueberlauf(page, ".zv-zimmer-panel");
  pruefe(u2 === null, `Panel 1440 Classic: kein Überlauf (${u2})`);
  // Kein fullPage: das Panel ist fest positioniert und wuerde beim Strecken der Seite abgeschnitten.
  await steck.scrollIntoViewIfNeeded();
  await bild(page, "umgesetzt-3-steckbrief-classic-hell");

  await steck.locator(".zv-zimmer-liste li", { hasText: "Bett" }).getByRole("button", { name: "Ausmustern" }).click();
  await page.waitForTimeout(500);
  pruefe((await api(page, `/zimmer/${z105.id}/steckbrief`)).inventar.length === 1 && (await steck.locator(".zv-zimmer-liste li", { hasText: "Bett" }).count()) === 0, "Ausmustern nimmt das Bett aus dem Steckbrief");

  // Wohnung im Einzelwohnen
  await page.keyboard.press("Escape");
  dialog = await dialogOeffnen(page);
  await standortWaehlen(dialog, "Einzelwohnen Süd");
  await dialog.getByRole("button", { name: "Wohnung", exact: true }).click();
  pruefe((await dialog.locator("#zf-anschrift").getAttribute("required")) !== null, "Wohnung: Anschrift ist Pflicht");
  await dialog.locator("#zf-nummer").fill("W-1");
  await dialog.locator("#zf-anschrift").fill("Lindenweg 4, 50667 Köln");
  const wohnteil = await abschnittOeffnen(dialog, "Zähler");
  pruefe((await wohnteil.locator("summary").textContent())?.includes("Miete"), "Wohnung mit Recht: Abschnitt „Zähler und Miete“");
  await dialog.getByRole("button", { name: "Zähler hinzufügen" }).click();
  await dialog.getByLabel("Zählernummer 1").fill("1ESY1160");
  await dialog.getByLabel(/Stand Zähler 1/).fill("1.234,5");
  await dialog.locator("#zf-kalt").fill("420,00");
  await dialog.locator("#zf-nk").fill("110");
  await dialog.locator("#zf-vermieter").fill("Wohnbau Köln");
  const u3 = await ueberlauf(page, ".zv-modal");
  pruefe(u3 === null, `Dialog Wohnung 1440: kein Überlauf (${u3})`);
  await bild(page, "umgesetzt-4-wohnung-classic-hell", true);
  await dialog.locator('button[type="submit"]').click();
  await page.waitForSelector("[data-testid=zimmer-miete]", { timeout: 10000 }).catch(() => {});
  const w1 = (await api(page, "/zimmer")).find((z) => z.nummer === "W-1");
  const sw = w1 && (await api(page, `/zimmer/${w1.id}/steckbrief`));
  pruefe(sw && sw.art === "wohnung" && sw.anschrift === "Lindenweg 4, 50667 Köln", "Server: Wohnung W-1 mit Anschrift");
  pruefe(sw && sw.zaehler.length === 1 && sw.zaehler[0].staende[0]?.stand === 1234.5 && sw.zaehler[0].staende[0]?.anlass === "anfang", "Server: Stromzähler mit Anfangsstand 1234,5");
  pruefe(sw && sw.miete?.kaltmieteCent === 42000 && sw.miete?.nebenkostenCent === 11000, "Server: Miete 42000 + 11000 Cent");
  const mieteText = (await page.locator("[data-testid=zimmer-miete]").textContent()) ?? "";
  pruefe(mieteText.includes("420,00") && mieteText.includes("110,00"), `Steckbrief zeigt die Miete („${mieteText.trim()}“)`);
  await page.locator("[data-testid=zimmer-miete]").scrollIntoViewIfNeeded();
  await bild(page, "umgesetzt-5-steckbrief-wohnung-classic-hell");

  // Serie
  await page.keyboard.press("Escape");
  dialog = await dialogOeffnen(page);
  await dialog.getByRole("button", { name: "Mehrere (Serie)" }).click();
  pruefe((await dialog.getByRole("button", { name: "Wohnung", exact: true }).count()) === 0, "Serie bietet keine Wohnung an");
  await standortWaehlen(dialog, "Haus am Park");
  await dialog.locator("#zf-von").fill("201");
  await dialog.locator("#zf-bis").fill("205");
  await dialog.locator("#zf-etage").fill("2. OG");
  pruefe(((await dialog.locator("[data-testid=zimmer-neu-klartext]").textContent()) ?? "").includes("5 Zimmer"), "Serie: Klartext nennt 5 Zimmer");
  await dialog.locator('button[type="submit"]').click();
  await page.waitForSelector("[data-testid=zimmer-serie-ergebnis]");
  pruefe(((await page.locator("[data-testid=zimmer-serie-ergebnis]").textContent()) ?? "").includes("5 Zimmer"), "Serie 201–205: 5 angelegt");
  await page.getByRole("button", { name: "Fertig" }).click();
  dialog = await dialogOeffnen(page);
  await dialog.getByRole("button", { name: "Mehrere (Serie)" }).click();
  await standortWaehlen(dialog, "Haus am Park");
  await dialog.locator("#zf-von").fill("204");
  await dialog.locator("#zf-bis").fill("207");
  await dialog.locator('button[type="submit"]').click();
  await page.waitForSelector("[data-testid=zimmer-serie-ergebnis]");
  const serie2 = (await page.locator("[data-testid=zimmer-serie-ergebnis]").textContent()) ?? "";
  pruefe(serie2.includes("2 Zimmer") && serie2.includes("Übersprungen") && serie2.includes("204") && serie2.includes("205"), `Serie 204–207: 2 angelegt, 204 und 205 übersprungen („${serie2.trim()}“)`);
  await bild(page, "umgesetzt-6-serie-ergebnis-classic-hell");
  await page.getByRole("button", { name: "Fertig" }).click();

  // Wieder aktivieren
  dialog = await dialogOeffnen(page);
  await standortWaehlen(dialog, "Haus am Park");
  await dialog.locator("#zf-nummer").fill("104");
  await dialog.getByRole("button", { name: "Wieder aktivieren" }).click();
  await page.waitForSelector(".zv-zimmer-panel");
  pruefe((await api(page, "/zimmer")).some((z) => z.nummer === "104") && (await karte(page, "104").count()) === 1, "„Wieder aktivieren“: Zimmer 104 ist wieder in der Liste");

  // Filter Merkmal
  await page.keyboard.press("Escape");
  // Zusatzfilter stehen hinter „Filter“; erst dort eingeblendet oeffnet die Pille ihre Liste.
  await page.locator(".zv-filterleiste").getByRole("button", { name: /Filter hinzufügen|^Filter$/ }).first().click();
  const filterEintrag = page.getByRole("menuitem", { name: /Merkmal/ });
  pruefe(await filterEintrag.isVisible(), "Filterleiste bietet „Merkmal“ an");
  await filterEintrag.click();
  await page.getByRole("option", { name: s.merkmale[0].bezeichnung }).click();
  await page.waitForTimeout(300);
  const sichtbar = await page.locator(".zv-room-card-knopf").count();
  pruefe(sichtbar === 1 && (await karte(page, "105").count()) === 1, `Filter Merkmal „${s.merkmale[0].bezeichnung}“ zeigt nur Zimmer 105 (${sichtbar})`);

  // Raumplan nutzt denselben Dialog
  await page.locator('[role=radio]:has-text("Zeitleiste"), button:has-text("Zeitleiste")').first().click();
  await page.locator(".zv-seiten-kopf").getByRole("button", { name: "Neues Zimmer" }).first().click();
  pruefe(await page.locator(".zv-zimmer-formular").isVisible(), "Raumplan öffnet denselben Dialog (.zv-zimmer-formular)");
  await page.keyboard.press("Escape");

  // Typen & Listen
  const lasche = page.locator(".zv-aktenlippe-lasche");
  await lasche.waitFor({ timeout: 10000 });
  if ((await lasche.getAttribute("aria-expanded")) === "false") await lasche.click();
  await page.locator("#zv-organisatorisch button:has-text('Typen & Listen')").click();
  await page.locator(".zv-typen-nav-punkt", { hasText: "Zimmer-Merkmale" }).click();
  await page.waitForSelector("[data-testid=zimmer-merkmal]");
  const zeilen = await page.locator("[data-testid=zimmer-merkmal]").count();
  const benutzt = (await page.locator("[data-testid=zimmer-merkmal]").first().textContent()) ?? "";
  pruefe(zeilen === 7 && benutzt.includes("1 Zimmer"), `Typen & Listen: 7 Merkmale, das erste an 1 Zimmer (${zeilen}, „${benutzt}“)`);
  await bild(page, "umgesetzt-7-merkmale-classic-hell");
  await page.context().close();
}

// --- Modern dunkel 1440 und Handy 390 --------------------------------------
for (const [design, colorScheme, breite] of [
  ["modern", "dark", 1440],
  ["modern", "dark", 390],
  ["classic", "light", 390],
]) {
  const page = await anmelden({ width: 1440, height: 1000 }, colorScheme, design);
  await zuZimmern(page);
  await page.setViewportSize({ width: breite, height: breite === 390 ? 844 : 1000 });
  await page.waitForTimeout(300);
  const dialog = await dialogOeffnen(page);
  await standortWaehlen(dialog, "Einzelwohnen Süd");
  await dialog.getByRole("button", { name: "Wohnung", exact: true }).click();
  for (const t of ["Ausstattung", "Inventar", "Zähler", "Fotos", "Hinweise"]) await abschnittOeffnen(dialog, t);
  await dialog.getByRole("button", { name: "Gegenstand hinzufügen" }).click();
  await dialog.getByRole("button", { name: "Zähler hinzufügen" }).click();
  await dialog.locator("#zf-kalt").fill("400");
  const u = await ueberlauf(page, ".zv-modal");
  pruefe(u === null, `Dialog ${breite} ${design} ${colorScheme}: kein Überlauf (${u})`);
  await bild(page, `umgesetzt-8-dialog-${design}-${colorScheme === "dark" ? "dunkel" : "hell"}-${breite}`, breite !== 390);
  await page.keyboard.press("Escape");
  if (breite === 390) {
    await karte(page, "105").click();
    await page.waitForSelector("[data-testid=zimmer-steckbrief] .zv-zimmer-fakten");
    await page.locator("[data-testid=zimmer-steckbrief]").scrollIntoViewIfNeeded();
    await page.waitForTimeout(600);
    const up = await ueberlauf(page, ".zv-zimmer-panel");
    pruefe(up === null, `Panel ${breite} ${design}: kein Überlauf (${up})`);
    await bild(page, `umgesetzt-9-steckbrief-${design}-${colorScheme === "dark" ? "dunkel" : "hell"}-${breite}`);
  }
  await page.context().close();
}

await browser.close();
console.log(`\n${messungen} Messungen, ${fehler.length} Fehler`);
if (messungen < ERWARTETE_MESSUNGEN) {
  console.error(`Zu wenige Messungen (${messungen} < ${ERWARTETE_MESSUNGEN}) -- das Skript ist irgendwo stehen geblieben.`);
  process.exit(1);
}
if (fehler.length) process.exit(1);
