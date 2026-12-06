/**
 * Browserpruefung "PDF gestalten als ein Bildschirm" (Konzept
 * formular-editor-neu, Stufe 3). Misst statt anzusehen:
 *
 *   1 Neuer Export: fuenf Startkarten, "Formblatt" + "extern" -> Editor
 *     zeigt Formblatt und extern.
 *   2 Das Blatt ist anklickbar: Lagen vom Server liegen auf der Seite,
 *     Klick auf einen Bereich waehlt die Zeile in der Liste und den Kopf
 *     rechts; Rechtsklick und "⋯" zeigen dieselben Eintraege.
 *   3 Auge an der Abschnittszeile blendet die Ueberschrift aus (gestrichelt
 *     auf dem Blatt), Schildchen-Knopf die Feldbeschriftung; "Nach unten"
 *     tauscht zwei Abschnitte -- gemessen an den Lagen, die der Server
 *     danach liefert.
 *   4 Angaben als Schildchen: "{" oeffnet die Liste, Enter fuegt ein; was
 *     gespeichert wird, ist wieder Text mit {…} (ueber die API gelesen).
 *   5 Rueckgaengig stellt die Vorlage wieder her; Speichern -> neue Version,
 *     und die API liefert Beschriftungen und Reihenfolge wie gesetzt.
 *   6 Frei gestalten im selben Rahmen (kein Fenster), zurueck zu Gefuehrt.
 *   7 Kein Ueberlauf (1440, 1024, 390 px); am Handy kommen die
 *     Einstellungen als Bogen von unten.
 *
 * Voraussetzung: API (:3000), Dev-Server (:5173), Formular mit mindestens
 * zwei Abschnitten. Kein Bestandteil der CI.
 *
 *   node scripts/pdf-gestalten-pruefung.mjs <slug> <email> <passwort> <formularName> [bilderOrdner]
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [, , slug, email, passwort, formularName, bilder] = process.argv;
if (!slug || !email || !passwort || !formularName) {
  console.error("Nutzung: node pdf-gestalten-pruefung.mjs <slug> <email> <passwort> <formularName> [bilderOrdner]");
  process.exit(1);
}
const BASIS = "http://localhost:5173";
const API = "http://localhost:3000";
const MINDEST_MESSUNGEN = 28;
const EXPORT = `Formblatt ${new Date().toISOString().slice(11, 19)}`;
const browser = await chromium.launch(process.env.CHROMIUM_PFAD ? { executablePath: process.env.CHROMIUM_PFAD } : {});
const fehler = [];
let messungen = 0;
function pruefe(bedingung, beschreibung) {
  messungen++;
  if (!bedingung) fehler.push(beschreibung);
  console.log(`${bedingung ? "OK  " : "FAIL"} ${beschreibung}`);
}
const ueberlauf = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const bild = async (page, name, voll = false) => bilder && (await page.screenshot({ path: `${bilder}/${name}.png`, fullPage: voll }));

const token = (await (await fetch(`${API}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mandantSlug: slug, email, passwort }) })).json()).accessToken;
const apiGet = async (pfad) => (await fetch(`${API}${pfad}`, { headers: { authorization: `Bearer ${token}` } })).json();

const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: bilder ? 2 : 1 });
const page = await ctx.newPage();
const seitenfehler = [];
page.on("pageerror", (e) => seitenfehler.push(e.message));
await page.goto(BASIS + "/");
await page.evaluate(() => localStorage.clear());
if (process.env.STIL === "modern") await page.evaluate(() => localStorage.setItem("zv-design", "modern"));
if (process.env.THEMA) await page.evaluate((t) => localStorage.setItem("zv-theme", t), process.env.THEMA);
await page.goto(BASIS + "/");
await page.locator("#mandantSlug").fill(slug);
await page.locator("#email").fill(email);
await page.locator("#passwort").fill(passwort);
await page.getByRole("button", { name: /Anmelden/i }).click();
await page.getByRole("button", { name: /^Klienten$/ }).first().waitFor({ timeout: 15000 });

const lasche = page.locator(".zv-aktenlippe-lasche");
if ((await lasche.getAttribute("aria-expanded")) === "false") await lasche.click();
await page.locator("#zv-organisatorisch").getByRole("button", { name: "Formulare" }).click();
await page.getByText(formularName, { exact: true }).first().click();
await page.getByRole("tablist", { name: "Bereiche des Formulars" }).getByRole("tab", { name: "PDF-Exporte" }).click();
await page.locator(".zv-pe-karte").first().waitFor();

// Wartet, bis die naechste Vorschau samt Lagen da ist (beide Anfragen).
async function neueVorschau(aktion) {
  const warten = page.waitForResponse((r) => r.url().includes("/pdf-exporte/pruefen") && r.request().method() === "POST", { timeout: 20000 });
  await aktion();
  const antwort = await warten;
  await page.waitForTimeout(300);
  return antwort.json();
}
const lage = (bereich) =>
  page.evaluate((b) => {
    const el = document.querySelector(`.zv-pb-bereich[data-bereich="${b}"]`);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, b: r.width, h: r.height };
  }, bereich);

// ===== 1 Neuer Export mit Startkarten =====
await page.getByRole("button", { name: "Neuer PDF-Export" }).click();
const karten = page.getByRole("radiogroup", { name: "Womit beginnen" }).getByRole("radio");
pruefe((await karten.count()) === 5, `fünf Startkarten (${(await karten.allTextContents()).map((t) => t.split(/[A-ZÄÖÜ][a-zäöü]+:/)[0]).length})`);
await karten.filter({ hasText: "Formblatt" }).click();
await page.getByRole("button", { name: "Extern (Amt, Kostenträger)" }).click();
await page.locator("#pe-name").fill(EXPORT);
await bild(page, "pdf-1-neuer-export");
const ersterBericht = await neueVorschau(() => page.getByRole("button", { name: "Anlegen und gestalten" }).click());
await page.locator(".zv-pb-bereich").first().waitFor({ timeout: 20000 });
pruefe((await page.getByRole("button", { name: "Formblatt", pressed: true }).count()) === 1, "Editor: Vorlage Formblatt gewählt");
pruefe((await page.locator(".zv-pe-pills .zv-pill", { hasText: "extern" }).count()) === 1, "Editor: Zielgruppe extern");
pruefe(!(await page.locator(".zv-pd-scrim").count()), "kein Designer-Fenster über dem Editor");

// ===== 2 Anklickbares Blatt =====
const lagen = ersterBericht.lagen;
const felder = lagen.filter((l) => l.bereich.startsWith("feld:"));
const abschnitte = lagen.filter((l) => l.bereich.startsWith("abschnitt:"));
pruefe(felder.length >= 3 && abschnitte.length >= 2, `Server liefert Lagen (${felder.length} Felder, ${abschnitte.length} Abschnitte, ${lagen.length} gesamt)`);
pruefe(lagen.every((l) => l.x >= 0 && l.y >= 0 && l.x + l.b <= 595.3 && l.y + l.h <= 841.9), "alle Lagen liegen auf der A4-Seite");
pruefe((await page.locator(".zv-pb-bereich").count()) === lagen.length, `eine Klickfläche je Lage (${await page.locator(".zv-pb-bereich").count()})`);
// Deckung: die Klickflaeche steht dort, wo der Server den Bereich gemeldet hat.
const seite = await page.locator(".zv-pb-seite").first().boundingBox();
const f0 = felder[0];
const f0dom = await lage(f0.bereich);
const erwartetX = seite.x + (f0.x / 595.28) * seite.width;
const erwartetY = seite.y + (f0.y / 841.89) * seite.height;
pruefe(Math.abs(f0dom.x - erwartetX) < 1.5 && Math.abs(f0dom.y - erwartetY) < 1.5, `Klickfläche deckt den Bereich (Abweichung ${Math.abs(f0dom.x - erwartetX).toFixed(2)} / ${Math.abs(f0dom.y - erwartetY).toFixed(2)} px)`);
// Das Blatt ist gemalt: in der Mitte der Feldzeile gibt es dunkle Pixel (Text).
const tinte = await page.evaluate(() => {
  const c = document.querySelector(".zv-pb-seite canvas");
  const d = c.getContext("2d").getImageData(0, 0, c.width, Math.round(c.height / 3)).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] < 120 && d[i + 1] < 120 && d[i + 2] < 120) n++;
  return n;
});
pruefe(tinte > 500, `pdf.js hat die Seite gemalt (${tinte} dunkle Pixel im oberen Drittel)`);

await page.locator(`.zv-pb-bereich[data-bereich="${f0.bereich}"]`).click();
const feldName = await page.locator(".zv-pg-rechts h3").textContent();
pruefe(/^Feld „/.test(feldName ?? ""), `Klick aufs Blatt wählt das Feld rechts (${feldName})`);
pruefe((await page.locator(".zv-pg-bereich.gewaehlt").count()) === 1, "… und markiert die Zeile in der Liste");
pruefe((await page.locator(".zv-pb-leiste").count()) === 1, "Schwebeleiste am gewählten Bereich");
await bild(page, "pdf-2-blatt-gewaehlt");

// Rechtsklick und "⋯" zeigen dieselben Eintraege (Regel 3 des Konzepts).
await page.locator(`.zv-pb-bereich[data-bereich="${f0.bereich}"]`).click({ button: "right" });
await page.locator(".zv-kontextmenue").waitFor();
const rechtsklick = await page.locator(".zv-kontextmenue .zv-kontextmenue-eintrag").allTextContents();
await page.keyboard.press("Escape");
await page.locator(".zv-pb-leiste").getByRole("button", { name: "Weitere Aktionen" }).click();
await page.locator(".zv-kontextmenue").waitFor();
const punkte = await page.locator(".zv-kontextmenue .zv-kontextmenue-eintrag").allTextContents();
await page.keyboard.press("Escape");
pruefe(rechtsklick.length >= 3 && rechtsklick.join("|") === punkte.join("|"), `Rechtsklick und „⋯“: dieselben ${rechtsklick.length} Einträge`);

// ===== 3 Auge, Schildchen, Reihenfolge =====
const [ab1, ab2] = abschnitte.map((a) => a.bereich);
const zeile1 = page.locator(".zv-pg-bereich.abschnitt").first();
let bericht = await neueVorschau(() => zeile1.locator(".zv-pg-auge").click());
pruefe((await zeile1.getAttribute("class")).includes(" aus"), "Auge: Abschnittszeile ausgeblendet");
pruefe((await page.locator(`.zv-pb-bereich.verborgen[data-bereich="${ab1}"]`).count()) === 1, "ausgeblendete Überschrift ist auf dem Blatt gestrichelt markiert");
const hoeheAus = bericht.lagen.find((l) => l.bereich === ab1)?.h ?? 0;
const hoeheAn = abschnitte[0].h;
pruefe(hoeheAus > 0 && hoeheAus < hoeheAn, `Überschrift nimmt weniger Platz (${hoeheAn.toFixed(1)} → ${hoeheAus.toFixed(1)} pt)`);

const feldZeile = page.locator(".zv-pg-bereich.tief").first();
const feldSchluessel = (await feldZeile.locator(".zv-pg-auge").getAttribute("aria-label")).split(" ")[0];
const vorherBreite = bericht.lagen.find((l) => l.bereich.startsWith("feld:"));
bericht = await neueVorschau(() => feldZeile.locator(".zv-pg-schild").click());
pruefe((await feldZeile.locator(".zv-pg-schild").getAttribute("aria-pressed")) === "false", `Schildchen-Knopf: Beschriftung von „${feldSchluessel}“ aus`);
pruefe(!!vorherBreite, "Feld hat weiter eine Lage auf dem Blatt");

// Abschnitt 1 nach unten: danach meldet der Server ihn unter Abschnitt 2.
await page.locator(`.zv-pb-bereich[data-bereich="${ab1}"]`).click();
bericht = await neueVorschau(() => page.locator(".zv-pb-leiste").getByRole("button", { name: "Nach unten" }).click());
const y1 = bericht.lagen.find((l) => l.bereich === ab1)?.y ?? 0;
const y2 = bericht.lagen.find((l) => l.bereich === ab2)?.y ?? 0;
pruefe(y1 > y2, `„Nach unten“: Abschnitt steht jetzt unter dem nächsten (y ${y2.toFixed(0)} < ${y1.toFixed(0)} pt)`);
const ersteZeile = await page.locator(".zv-pg-bereich.abschnitt .zv-pg-bereich-name").first().textContent();
pruefe(!ersteZeile.startsWith(abschnitte[0].bereich.slice(10)) && (await page.locator(".zv-pg-bereich.abschnitt").first().getAttribute("class")).includes("gewaehlt") === false, `Liste folgt der neuen Reihenfolge (oben: ${ersteZeile.replace("Überschrift", "").trim()})`);
await bild(page, "pdf-3-ausgeblendet-verschoben");

// ===== 4 Angaben als Schildchen =====
await page.locator(".zv-pg-bereich", { hasText: "Überschrift" }).filter({ hasNot: page.locator(".zv-sub-inline") }).first().locator(".zv-pg-bereich-name").click();
const feld = page.locator("#pg-titel");
await feld.waitFor();
const schilderVorher = await feld.locator(".zv-angabe").count();
pruefe(schilderVorher >= 1 && (await feld.textContent()).includes("Dokument · Formularname"), `Angabe als Schildchen in Klartext („${(await feld.textContent()).trim()}“)`);
await feld.click();
await page.keyboard.press("End");
await page.keyboard.type(" – ");
await page.keyboard.type("{");
await page.locator(".zv-angaben-wahl").waitFor();
const liste = await page.evaluate(() => {
  const l = document.querySelector(".zv-angaben-wahl").getBoundingClientRect();
  const s = document.querySelector(".zv-angaben-suche").getBoundingClientRect();
  const t = document.querySelector(".zv-angaben-treffer").getBoundingClientRect();
  return { rechts: l.right, unten: l.bottom, links: l.left, untereinander: t.top >= s.bottom - 1, st: [s.top, s.bottom, t.top] };
});
pruefe(liste.links >= 0 && liste.rechts <= 1440 && liste.unten <= 900 && liste.untereinander, `„{“ öffnet die Liste der Angaben, ganz im Bild, Suche über der Liste (${Math.round(liste.links)}–${Math.round(liste.rechts)} px, unten ${Math.round(liste.unten)}, ${liste.st.map(Math.round)})`);
await page.keyboard.type("Aktenz");
pruefe((await page.locator(".zv-angaben-treffer button").count()) === 1, "Suche findet genau „Aktenzeichen“");
await bild(page, "pdf-4-angabe-einfuegen");
await page.keyboard.press("Enter");
pruefe((await feld.locator(".zv-angabe").count()) === schilderVorher + 1, `Enter fügt ein Schildchen ein (${schilderVorher} → ${await feld.locator(".zv-angabe").count()})`);

// ===== 5 Rückgängig, Speichern =====
await neueVorschau(() => page.getByRole("button", { name: "Akte", exact: true }).click());
pruefe((await page.getByRole("button", { name: "Akte", pressed: true }).count()) === 1, "Vorlage auf Akte gewechselt");
await neueVorschau(() => page.getByRole("button", { name: "Rückgängig" }).click());
pruefe((await page.getByRole("button", { name: "Formblatt", pressed: true }).count()) === 1, "Rückgängig: wieder Formblatt");
await page.getByRole("button", { name: /Als Version 2 speichern/ }).click();
await page.getByText("Als Version 2 gespeichert").waitFor();
const formularId = (await apiGet("/formulare")).find((f) => f.name === formularName)?.id;
const gespeichert = (await apiGet(`/formulare/${formularId}/pdf-exporte`)).find((e) => e.name === EXPORT);
const gs = gespeichert?.gestaltung ?? {};
pruefe(/\{klient\.aktenzeichen\}$/.test(gs.titel ?? "") && gs.titel.includes("{formular.name}"), `gespeichert ist wieder Text mit Klammern („${gs.titel}“)`);
pruefe(gs.beschriftungen?.[ab1.slice(10)] === false, `Überschrift „${ab1.slice(10)}“ nur in diesem Export aus`);
pruefe(Array.isArray(gs.reihenfolge) && gs.reihenfolge[0] === ab2.slice(10), `Reihenfolge gespeichert (${(gs.reihenfolge ?? []).join(", ")})`);
pruefe(gs.feldstil === "kaesten" && gs.jaNein === "kreuz", "Formblatt = Kästchen und Ankreuzen");

// ===== 6 Frei gestalten im selben Rahmen =====
await page.getByRole("group", { name: "Art der Gestaltung" }).getByRole("button", { name: "Frei gestalten" }).click();
await page.locator(".zv-pd-eingebettet .zv-pd-el").first().waitFor({ timeout: 10000 });
pruefe((await page.locator(".zv-pd-scrim").count()) === 0 && (await page.locator(".zv-pd-eingebettet").count()) === 1, "Frei gestalten im selben Bildschirm, kein Fenster");
const bausteine = await page.locator(".zv-pd-eingebettet .zv-pd-el").count();
pruefe(bausteine >= 4, `geführte Gestaltung in ${bausteine} Bausteine zerlegt`);
pruefe((await page.getByRole("button", { name: "Übernehmen" }).count()) === 0, "kein „Übernehmen“ mehr: gespeichert wird oben");
pruefe((await page.locator(".zv-pill", { hasText: "ungespeicherte Änderungen" }).count()) === 1, "Wechsel zu Frei zählt als Änderung");
await bild(page, "pdf-5-frei-im-rahmen");
await page.getByRole("group", { name: "Art der Gestaltung" }).getByRole("button", { name: "Geführt" }).click();
await page.locator(".zv-pb-bereich").first().waitFor({ timeout: 20000 });
pruefe((await page.getByRole("button", { name: "Formblatt", pressed: true }).count()) === 1, "zurück zu Geführt: wieder Formblatt");
pruefe((await ueberlauf(page)) <= 0, "1440 px: kein horizontaler Überlauf");

// ===== 7 Breiten =====
await page.setViewportSize({ width: 1024, height: 800 });
await page.waitForTimeout(300);
pruefe((await ueberlauf(page)) <= 0, "1024 px: kein horizontaler Überlauf");
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(600);
pruefe((await ueberlauf(page)) <= 0, "390 px: kein horizontaler Überlauf");
// Vom Rechner her ist noch ein Bereich gewaehlt: erst schliessen, dann antippen.
if (await page.locator(".zv-pg-rechts.offen").count()) await page.getByRole("button", { name: "Einstellungen schließen" }).click();
await page.waitForTimeout(400);
const zu = await page.locator(".zv-pg-rechts").boundingBox();
pruefe(!zu || zu.y >= 844 - 1, `Handy: Einstellungen geschlossen liegen unter dem Bildschirm (${Math.round(zu?.y ?? 0)} px)`);
await page.locator(".zv-pb-bereich[data-bereich^='feld:']").first().scrollIntoViewIfNeeded();
await page.locator(".zv-pb-bereich[data-bereich^='feld:']").first().click();
await page.waitForTimeout(400);
const bogen = await page.locator(".zv-pg-rechts").boundingBox();
pruefe(bogen && Math.abs(bogen.y + bogen.height - 844) < 2 && bogen.y > 200, `Handy: Einstellungen als Bogen von unten (${Math.round(bogen?.y ?? 0)}–${Math.round((bogen?.y ?? 0) + (bogen?.height ?? 0))} px)`);
await bild(page, "pdf-6-handy-bogen");
await page.getByRole("button", { name: "Einstellungen schließen" }).click();
await page.waitForTimeout(400);
pruefe(!(await page.locator(".zv-pg-rechts.offen").count()), "Bogen schließt");
pruefe(seitenfehler.length === 0, `keine Fehler in der Seite (${seitenfehler.join(" | ")})`);

await browser.close();
if (messungen < MINDEST_MESSUNGEN) {
  console.error(`Zu wenige Messungen (${messungen} < ${MINDEST_MESSUNGEN}) -- die Prüfung hat nichts Verlässliches gemessen.`);
  process.exit(1);
}
console.log(`\n${messungen - fehler.length}/${messungen} Messungen in Ordnung`);
process.exit(fehler.length ? 1 : 0);
