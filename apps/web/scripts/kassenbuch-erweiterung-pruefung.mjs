/**
 * Kassenbuch-Erweiterung (Migration 0094, 05.12.2026) im echten Browser:
 * Zahlungsweg mit Vorgabe aus der Akte, Sammelbuchung aus dem
 * Auszahlungsplan, Quittung als PDF, Spartopf mit Freigabe und Auszahlung,
 * HZL-Woche getrennt nach bar/Überweisung, Akte (HZL-Auszahlung + Plan),
 * Einstellungen (Startwert, Import aus CSV) -- und kein waagerechter
 * Überlauf am Rechner und am Handy.
 *
 * Erwartet den Beispieltraeger aus /mnt/project-files/kassenbuch-quittung/
 * quelle/seed.ts + api-phase.mjs (Leitung Lea, Plan bei Jonas und Mia,
 * Leon per Ueberweisung, Spartopf-Antrag von Tom fuer Jonas, Ali und Sofia
 * ohne Buchungen). Bucht wirklich -- nur gegen eine Dev-Datenbank laufen
 * lassen, und nur einmal je frischem Seed.
 *
 * Bricht ab, wenn weniger als 40 Pruefungen liefen. GEGENPROBE=1 blendet
 * den Zahlungsweg-Block per CSS aus -- dann muss es rot werden.
 *
 *   node scripts/kassenbuch-erweiterung-pruefung.mjs <slug> <email> <passwort> [bildordner]
 */
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";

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
  console.error("Nutzung: node scripts/kassenbuch-erweiterung-pruefung.mjs <slug> <email> <passwort> [bildordner]");
  process.exit(1);
}
const BASIS = process.env.BASIS_URL || "http://localhost:5173";
if (ordner) mkdirSync(ordner, { recursive: true });
const browser = await chromium.launch().catch(() => chromium.launch({ executablePath: process.env.CHROMIUM_PFAD || "/opt/pw-browsers/chromium" }));

let messungen = 0;
const fehler = [];
function pruefe(ok, text) {
  messungen++;
  if (!ok) fehler.push(text);
  console.log(`${ok ? "OK  " : "FAIL"} ${text}`);
}
const zahl = (t) => Math.round(parseFloat(t.replace(/[\s€ ]/g, "").replace("−", "-").replace(/\./g, "").replace(",", ".")) * 100);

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
  page.on("console", (m) => process.env.DEBUG && console.log("  [browser]", m.text()));
  await page.goto(BASIS, { waitUntil: anmeldung ? "load" : "networkidle" });
  if (!anmeldung) {
    await page.fill("#mandantSlug", SLUG);
    await page.fill("#email", EMAIL);
    await page.fill("#passwort", PASSWORT);
    await page.click('button[type="submit"]');
  }
  await page.waitForSelector(".zv-content", { timeout: 15000 });
  anmeldung ??= await context.storageState();
  if (process.env.GEGENPROBE) await page.addStyleTag({ content: ".zv-kb-weg{display:none!important}" });
  return { context, page };
}

async function gehe(page, label) {
  const s = page.locator(`.zv-sidebar-label:text-is("${label}") >> visible=true`);
  if (await s.count()) await s.first().click();
  else {
    await page.locator('button:has-text("Mehr")').last().click();
    await page.waitForTimeout(400);
    await page.locator(`:is(button,a):has-text("${label}") >> visible=true`).last().click();
  }
  await page.waitForTimeout(900);
}

const ueberlauf = (page) =>
  page.evaluate(() => {
    const de = document.documentElement;
    const modal = document.querySelector(".zv-modal");
    return {
      seite: de.scrollWidth - de.clientWidth,
      modal: modal ? modal.scrollWidth - modal.clientWidth : 0,
    };
  });
async function ohneUeberlauf(page, wo) {
  const u = await ueberlauf(page);
  pruefe(u.seite <= 0 && u.modal <= 0, `${wo}: kein waagerechter Überlauf (Seite ${u.seite}, Fenster ${u.modal})`);
}
const bild = async (page, name, ganz = false) => ordner && page.screenshot({ path: `${ordner}/${name}.png`, fullPage: ganz });

async function unterschreiben(page) {
  const c = page.locator(".zv-modal canvas.zv-signature-canvas").first();
  // Im langen Formular liegt das Feld unter dem Fensterrand; Mausereignisse
  // ausserhalb des Sichtfensters kommen nicht an.
  await c.scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  const r = await c.boundingBox();
  await page.mouse.move(r.x + 20, r.y + r.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(r.x + 20 + i * 15, r.y + r.height / 2 + (i % 2 ? -14 : 14));
  await page.mouse.up();
}

async function formularOeffnen(page, person) {
  await page.locator('button:has-text("Neue Buchung")').first().click();
  await page.waitForSelector(".zv-kb-formular");
  const wert = await page.$eval("#kb-konto-person", (s, p) => [...s.options].find((o) => o.textContent.startsWith(p))?.value ?? "", person);
  await page.selectOption("#kb-konto-person", wert);
  // Vorgabe und Plan kommen per Anfrage nach der Wahl der Person.
  await page.waitForResponse((r) => r.url().includes("/vorgabe")).catch(() => undefined);
  await page.waitForTimeout(400);
}

// =========================================================== Rechner ====
{
  const { context, page } = await fenster(1440, "classic", "hell");
  await gehe(page, "Kassenbuch");
  await page.waitForSelector(".zv-kb-liste");

  // Kopf: Spartoepfe und „Wartet auf Sie“
  const spar = await page.locator("[data-pruef=bestand-spartoepfe]").textContent().catch(() => "");
  pruefe(zahl(spar) === 2000, `Kopf zeigt Spartöpfe 20,00 € (gemessen ${spar})`);
  pruefe(await page.locator(".zv-kb-wartet", { hasText: "Spartopf" }).isVisible(), "„Wartet auf Sie“ nennt den Spartopf-Antrag");

  // Sammelbuchung in der Liste: eine Zeile, „2 Teile“ klappt auf
  const knopf = page.locator(".zv-kb-teile-knopf").first();
  pruefe(await knopf.isVisible(), "Sammelbuchung hat den Knopf „Teile“");
  await knopf.click();
  const teilzeilen = await page.locator(".zv-kb-teilzeile").count();
  pruefe(teilzeilen === 2, `aufgeklappt 2 Teilzeilen (Stromgeld, Spargeld) – gemessen ${teilzeilen}`);
  await bild(page, "umgesetzt-1-liste-sammelbuchung");
  await page.locator(".zv-kb-zeile", { hasText: "Stromgeld" }).first().locator(".zv-kb-oeffnen").first().click();
  await page.waitForSelector(".zv-kb-detail");
  pruefe(await page.locator(".zv-kb-detail", { hasText: "Besteht aus 2 Teilen" }).isVisible(), "Detail zeigt „Besteht aus 2 Teilen“");
  pruefe(await page.locator('.zv-kb-detail button:has-text("Quittung")').isVisible(), "Detail hat den Knopf „Quittung“");
  const quittungAntwort = page.waitForResponse((r) => r.url().includes("/quittung"));
  const popup = context.waitForEvent("page").catch(() => null);
  await page.locator('.zv-kb-detail button:has-text("Quittung")').click();
  const qa = await quittungAntwort;
  pruefe(qa.status() === 200 && (qa.headers()["content-type"] ?? "").includes("pdf"), `Quittung kommt als PDF (${qa.status()}, ${qa.headers()["content-type"]})`);
  if (ordner) writeFileSync(`${ordner}/quittung-sammel.pdf`, await qa.body());
  (await popup)?.close();
  await bild(page, "umgesetzt-2-detail-teile");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);

  // Neue Buchung fuer Mia: Plan der Akte ist vorbelegt (3 Teile, 50 €)
  await formularOeffnen(page, "Mia");
  const teile = await page.locator(".zv-kb-teil").count();
  pruefe(teile === 3, `Plan vorbelegt: 3 Teile (gemessen ${teile})`);
  const summe = await page.locator(".zv-kb-teile-summe .zv-mono").first().textContent();
  pruefe(zahl(summe) === 5000, `Summe der Teile 50,00 € (${summe})`);
  pruefe(await page.locator(".zv-kb-formular", { hasText: "in den Spartopf" }).isVisible(), "Hinweis: 5,00 € gehen in den Spartopf");
  pruefe(await page.locator(".zv-kb-weg").first().isVisible(), "Zahlungsweg-Kacheln sichtbar");
  const bar = await page.locator('.zv-kb-weg [role=radio][aria-checked=true]').textContent();
  pruefe(/Bar/.test(bar ?? ""), `Zahlungsweg Bar aus der Akte vorgewählt (${bar?.trim().slice(0, 20)})`);
  pruefe(await page.locator(".zv-modal canvas.zv-signature-canvas").isVisible(), "bar: Unterschriftsfeld da");
  await unterschreiben(page);
  await bild(page, "umgesetzt-3-formular-teile");
  await ohneUeberlauf(page, "Formular mit Teilen 1440");
  await page.locator('.zv-modal button[type=submit]').click();
  await page
    .waitForSelector('.zv-modal:has-text("Gebucht als")', { timeout: 10000 })
    .catch(async (e) => {
      console.log("Formularfehler:", await page.locator(".zv-modal .zv-hinweis-fehler").textContent().catch(() => "keiner"));
      throw e;
    });
  pruefe(await page.locator('.zv-modal button:has-text("Quittung öffnen")').isVisible(), "nach dem Buchen: „Quittung öffnen“");
  const q2 = page.waitForResponse((r) => r.url().includes("/quittung"));
  const popup2 = context.waitForEvent("page").catch(() => null);
  await page.locator('.zv-modal button:has-text("Quittung öffnen")').click();
  const q2a = await q2;
  pruefe(q2a.status() === 200, `Quittung direkt nach dem Buchen (${q2a.status()})`);
  if (ordner) writeFileSync(`${ordner}/quittung-mia.pdf`, await q2a.body());
  (await popup2)?.close();
  await bild(page, "umgesetzt-4-gebucht");
  await page.locator('.zv-modal button:has-text("Fertig")').click();
  await page.waitForTimeout(800);

  // Leon: Vorgabe Ueberweisung, keine Unterschrift, IBAN-Ende sichtbar
  await formularOeffnen(page, "Leon");
  pruefe(await page.locator(".zv-kb-weg").first().isVisible(), "Leon: Zahlungsweg-Kacheln sichtbar");
  const weg = await page.locator('.zv-kb-weg [role=radio][aria-checked=true]').textContent();
  pruefe(/Überweisung/.test(weg ?? ""), `Leon: Überweisung aus der Akte vorgewählt (${weg?.trim().slice(0, 20)})`);
  pruefe((await page.locator(".zv-modal canvas.zv-signature-canvas").count()) === 0, "Überweisung: kein Unterschriftsfeld");
  pruefe(await page.locator(".zv-kb-konto-box", { hasText: "3000" }).isVisible(), "Konto-Box zeigt das IBAN-Ende aus der Akte");
  await bild(page, "umgesetzt-5-formular-ueberweisung");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);

  // Konto Jonas: Toepfe, Spartopf-Antrag freigeben und auszahlen, nach Art
  await page.locator(".zv-kb-leiste [role=radio]").nth(1).click();
  await page.locator(".zv-kb-oeffnen", { hasText: "Jonas" }).first().click();
  await page.waitForSelector(".zv-kb-spartopf");
  await page.waitForTimeout(800);
  const angespart = await page.locator("[data-pruef=konto-angespart]").textContent();
  pruefe(zahl(angespart) === 2000, `Konto: angespart 20,00 € (${angespart})`);
  pruefe(await page.locator(".zv-kb-spartopf", { hasText: "Winterjacke" }).isVisible(), "Antrag „Winterjacke“ steht im Spartopf");
  await page.locator('.zv-kb-spartopf button:has-text("Freigeben")').click();
  await page.waitForSelector('.zv-kb-spartopf button:has-text("Jetzt auszahlen")');
  pruefe(true, "Leitung gibt frei, „Jetzt auszahlen“ erscheint");
  await page.locator('.zv-kb-spartopf button:has-text("Jetzt auszahlen")').click();
  await page.waitForSelector(".zv-modal canvas.zv-signature-canvas");
  await unterschreiben(page);
  await bild(page, "umgesetzt-6-spartopf-auszahlen");
  await page.locator(".zv-modal button[type=submit]").click();
  await page.waitForSelector(".zv-modal", { state: "detached", timeout: 10000 });
  await page.waitForTimeout(1000);
  const nachher = await page.locator("[data-pruef=konto-angespart]").textContent();
  pruefe(zahl(nachher) === 500, `nach der Auszahlung angespart 5,00 € (${nachher})`);
  const arten = await page.locator(".zv-kb-nach-art .zv-kb-art-zeile").allTextContents();
  pruefe(arten.some((a) => a.includes("Stromgeld")) && arten.some((a) => a.includes("Anschaffung")), `„Ausgezahlt nach Art“ zeigt Stromgeld und Anschaffung (${arten.length} Arten)`);
  pruefe(!arten.some((a) => /^Spargeld/.test(a)), "Spargeld zählt nicht als ausgezahlt");
  await bild(page, "umgesetzt-7-konto-spartopf", true);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);

  // HZL-Woche KW 50: getrennt bar / Ueberweisung, Ueberweisungen gesammelt buchen
  await gehe(page, "HZL");
  await page.locator('button[aria-label="Naechste Kalenderwoche"]').click();
  await page.waitForTimeout(900);
  const gruppen = await page.locator(".zv-kb-hzl-gruppe h4").allTextContents();
  pruefe(gruppen.length === 2 && /Bar/.test(gruppen[0]) && /Überweisung/.test(gruppen[1]), `HZL-Woche getrennt: ${gruppen.join(" | ")}`);
  const uebKnopf = page.locator('button:has-text("Überweisung buchen"), button:has-text("Überweisungen buchen")').first();
  pruefe(await uebKnopf.isVisible(), "Knopf „Überweisungen buchen“ da");
  await uebKnopf.click();
  await page.waitForSelector(".zv-modal");
  await bild(page, "umgesetzt-8-ueberweisungen-buchen");
  await page.locator(".zv-modal button.zv-btn-block").click();
  await page.waitForSelector('.zv-modal button:has-text("Fertig")', { timeout: 10000 });
  pruefe(true, "Überweisungen gebucht");
  await page.locator('.zv-modal button:has-text("Fertig")').click();
  await page.waitForTimeout(900);
  pruefe(await page.locator(".zv-kb-hzl-gruppe", { hasText: "Überwiesen" }).isVisible(), "Leon steht als „Überwiesen“");
  await bild(page, "umgesetzt-9-hzl-woche", true);

  // Akte Jonas: HZL-Auszahlung und Auszahlungsplan in „Weitere Informationen“
  await gehe(page, "Klienten");
  await page.locator(".zv-kl-karte", { hasText: "Jonas" }).first().click();
  await page.waitForSelector(".zv-akte-kopf");
  await page.waitForTimeout(1200);
  await page.locator('[role=tab]:has-text("Akte"), button:has-text("Akte") >> visible=true').first().click().catch(() => undefined);
  await page.waitForTimeout(600);
  const art = await page.locator("[data-pruef=hzl-auszahlungsart]").first().textContent().catch(() => "");
  pruefe(/Bar/.test(art), `Akte: HZL-Auszahlung „Bar“ (${art})`);
  const planZeilen = await page.locator(".zv-kb-plan .zv-kb-art-zeile").count();
  pruefe(planZeilen === 4, `Akte: Plan mit 3 Teilen + Summe (gemessen ${planZeilen} Zeilen)`);
  await page.locator(".zv-kb-plan").scrollIntoViewIfNeeded();
  await bild(page, "umgesetzt-10-akte-plan");

  // Einstellungen → Kassenbuch: Startwert fuer Ali, Import fuer Sofia
  await page.click('.zv-sidebar-foot button[title="Einstellungen"]');
  await page.waitForSelector(".zv-einstellungen-menue");
  await page.click('.zv-einstellungen-menue button:has-text("Kassenbuch")');
  await page.waitForSelector("text=Übernahme aus dem Vorsystem");
  await page.waitForTimeout(600);
  const fehlt = await page.locator('tr:has-text("Ali Demir") .zv-pill:has-text("fehlt")').count();
  pruefe(fehlt === 1, "Übernahme: Ali Demir ohne Startwert als „fehlt“");
  await page.locator('tr:has-text("Ali Demir") button:has-text("Startwert")').click();
  await page.fill("#sw-datum", "01.12.2026").catch(() => undefined);
  await page.fill("#sw-stand", "42,50");
  await page.fill("#sw-angespart", "120,00");
  await page.fill("#sw-herkunft", "Kassenbuch Excel, Stand 30.11.");
  await bild(page, "umgesetzt-11-startwert");
  await page.locator(".zv-modal button[type=submit]").click();
  await page.waitForSelector(".zv-modal", { state: "detached", timeout: 10000 });
  await page.waitForTimeout(600);
  const gesetzt = await page.locator('tr:has-text("Ali Demir") .zv-pill-ok').textContent().catch(() => "");
  pruefe(gesetzt.includes("42,50"), `Startwert gesetzt (${gesetzt.trim()})`);

  const csv = "Datum;Name;Art;Zweck;Betrag\n03.11.2026;Sofia Lang;Einzahlung;Eingang HZL November;220,00\n10.11.2026;Sofia Lang;HZL;HZL KW 46;-50,00\n12.11.2026;Sofia Lang;Friseur;Haare schneiden;-14,00\n15.11.2026;Niemand Bekannt;Sonstiges;?;-5,00\n";
  await page.locator('button:has-text("Datei importieren")').click();
  await page.setInputFiles("#kb-import-datei", { name: "kassenbuch-alt.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf-8") });
  await page.waitForSelector("#imp-datum");
  const zuordnung = await page.$$eval(".zv-kb-import-zuordnung select", (s) => s.map((x) => x.value));
  pruefe(zuordnung.slice(0, 4).every(Boolean), `Spalten nach Namen vorgeschlagen (${zuordnung.join(", ")})`);
  await page.locator('.zv-modal button:has-text("Prüfen")').click();
  await page.waitForSelector(".zv-kb-import-tabelle");
  const pillen = await page.locator(".zv-modal .zv-kb-hinweiszeile .zv-pill").allTextContents();
  pruefe(pillen.some((p) => p.includes("nicht importierbar") && !p.startsWith("0")), `Prüfung meldet rote Zeile (${pillen.join(" | ")})`);
  const unbekannt = await page.locator('.zv-modal select[id^="imp-art-"]').count();
  pruefe(unbekannt === 1, `unbekannte Art „Friseur“ zur Zuordnung angeboten (${unbekannt})`);
  if (unbekannt) {
    await page.locator('.zv-modal select[id^="imp-art-"]').first().selectOption({ label: "Sonstiges" });
    await page.locator('.zv-modal button:has-text("Erneut prüfen")').click();
    await page.waitForTimeout(800);
  }
  await bild(page, "umgesetzt-12-import-pruefen");
  await ohneUeberlauf(page, "Import-Prüfung 1440");
  await page.locator('.zv-modal button:has-text("Buchungen importieren")').click();
  await page.waitForSelector('.zv-modal:has-text("importiert.")', { timeout: 10000 });
  const erg = await page.locator(".zv-modal .zv-hinweis-erfolg").textContent();
  pruefe(/^3 Buchungen/.test(erg.trim()), `3 Buchungen importiert, rote Zeile draußen (${erg.trim()})`);
  await page.locator('.zv-modal button:has-text("Fertig")').click();
  await page.waitForTimeout(600);
  await bild(page, "umgesetzt-13-uebernahme", true);
  await ohneUeberlauf(page, "Einstellungen Kassenbuch 1440");
  await context.close();
}

// ============================================================= Handy ====
for (const [design, theme, name] of [
  ["classic", "hell", "handy-hell"],
  ["modern", "dunkel", "handy-modern-dunkel"],
]) {
  const { context, page } = await fenster(390, design, theme);
  await gehe(page, "Kassenbuch");
  await page.waitForSelector(".zv-kb-liste");
  await ohneUeberlauf(page, `${name} Kassenbuch`);
  await page.locator(".zv-kb-teile-knopf").first().click();
  await ohneUeberlauf(page, `${name} Teile aufgeklappt`);
  await bild(page, `umgesetzt-${name}-liste`);
  await formularOeffnen(page, "Jonas");
  await page.locator(".zv-kb-teil").first().scrollIntoViewIfNeeded();
  await ohneUeberlauf(page, `${name} Formular mit Teilen`);
  const teil = await page.locator(".zv-kb-teil").first().evaluate((e) => {
    const r = e.getBoundingClientRect();
    const raus = [...e.querySelectorAll("*")].filter((k) => k.getBoundingClientRect().right > r.right + 0.5);
    if (raus.length) console.log(raus.map((k) => k.tagName + "." + k.className + " " + (k.getBoundingClientRect().right - r.right)).join(", "));
    return Math.max(0, ...raus.map((k) => Math.round(k.getBoundingClientRect().right - r.right)));
  });
  pruefe(teil <= 0, `${name}: Teil-Zeile passt (${teil})`);
  await bild(page, `umgesetzt-${name}-formular`);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  await page.locator(".zv-kb-leiste [role=radio]").nth(1).click();
  await page.locator(".zv-kb-oeffnen", { hasText: "Jonas" }).first().click();
  await page.waitForSelector(".zv-kb-spartopf");
  await page.waitForTimeout(800);
  await ohneUeberlauf(page, `${name} Konto`);
  await page.locator(".zv-kb-nach-art").scrollIntoViewIfNeeded();
  await bild(page, `umgesetzt-${name}-konto`);
  await context.close();
}

await browser.close();
console.log(`\n${messungen} Prüfungen, ${fehler.length} Fehler`);
if (messungen < 40) {
  console.error("Zu wenige Prüfungen -- das Skript hat nicht gemessen, was es soll.");
  process.exit(1);
}
if (fehler.length) {
  console.error(fehler.join("\n"));
  process.exit(1);
}
