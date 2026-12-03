/**
 * Kassenbuch nach dem Umbau (03.12.2026) im echten Browser messen, nicht
 * ansehen. Ersetzt das alte Einmal-Pruefskript zum frueheren Redesign
 * (Kacheln, Tabelle), dessen Selektoren es nicht mehr gibt.
 *
 * Gemessen wird in fuenf Kombinationen (1440/1024/390 px, Classic/Modern,
 * hell/dunkel), in allen drei Ansichten und im Konto-Panel:
 *  - kein horizontaler Seitenueberlauf,
 *  - jeder Betrag liegt vollstaendig im Bild (der Fehler der alten Tabelle:
 *    958 px Inhalt in 356 px, Betrag erst nach Wischen sichtbar),
 *  - keine Ueberlappung innerhalb einer Zeile, kein Inhalt, der ueber seine
 *    Spalte ragt (so fiel das Typ-Etikett bei 1024 px auf),
 *  - Startansicht zeigt Buchungen (die letzten, kein Monat), Kopf
 *    „Konten der Klient:innen“ = Summe der Personenstaende, Stand im Konto
 *    = Stand nach der neuesten Zeile.
 * Bricht ab, wenn weniger als 50 Werte gemessen wurden. GEGENPROBE=1 setzt
 * das alte, zu starre Spaltenraster wieder ein -- dann muss es rot werden.
 *
 * Aufruf (aus apps/web, API + Dev-Server laufen, Monat davor hat Buchungen):
 *   node scripts/kassenbuch-pruefung.mjs <slug> <email> <passwort> [ausgabeordner]
 */
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";

const require = createRequire(import.meta.url);
function ladePlaywright() {
  for (const pfad of [
    process.env.PLAYWRIGHT_PFAD,
    "playwright",
    "/opt/node22/lib/node_modules/playwright",
  ].filter(Boolean)) {
    try {
      return require(pfad);
    } catch {
      /* naechster Kandidat */
    }
  }
  throw new Error("Playwright nicht gefunden (PLAYWRIGHT_PFAD setzen).");
}
const { chromium } = ladePlaywright();

const [, , SLUG, EMAIL, PASSWORT, ordner] = process.argv;
if (!SLUG || !EMAIL || !PASSWORT) {
  console.error(
    "Nutzung: node scripts/kassenbuch-pruefung.mjs <slug> <email> <passwort> [ausgabeordner]",
  );
  process.exit(1);
}
const BASIS = process.env.BASIS_URL || "http://localhost:5173";
const OUT = ordner || "kassenbuch-pruefung";
mkdirSync(OUT, { recursive: true });
const zahl = (t) => {
  t = t
    .replace(/\s|€|\u00a0/g, "")
    .replace("\u2212", "-")
    .replace(/\./g, "")
    .replace(",", ".");
  return Math.round(parseFloat(t) * 100);
};
const b = await chromium.launch().catch(() => chromium.launch({ executablePath: process.env.CHROMIUM_PFAD || "/opt/pw-browsers/chromium" }));
let messungen = 0,
  fehler = [];
const konf = [
  [1440, 1000, "classic", "light", "desk-classic-hell"],
  [1440, 1000, "modern", "dark", "desk-modern-dunkel"],
  [390, 844, "classic", "light", "handy-classic-hell"],
  [390, 844, "modern", "dark", "handy-modern-dunkel"],
  [1024, 800, "classic", "dark", "tablet-classic-dunkel"],
];
for (const [vw, vh, design, theme, name] of konf) {
  const c = await b.newContext({
    viewport: { width: vw, height: vh },
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    deviceScaleFactor: vw < 500 ? 2 : 1,
  });
  const p = await c.newPage();
  p.on("pageerror", (e) => fehler.push(name + " pageerror " + e.message));
  p.on("console", (m) => {
    if (m.type() === "error") fehler.push(name + " console " + m.text());
  });
  await p.goto(BASIS, { waitUntil: "networkidle" });
  await p.evaluate(
    ([d, t]) => {
      localStorage.setItem("zimmerakte_design", d);
      localStorage.setItem(
        "zimmerakte_theme",
        t === "dark" ? "dunkel" : "hell",
      );
    },
    [design, theme],
  );
  await p.reload({ waitUntil: "networkidle" });
  await p.fill("#mandantSlug", SLUG);
  await p.fill("#email", EMAIL);
  await p.fill("#passwort", PASSWORT);
  await p.click('button[type="submit"]');
  await p.waitForSelector(".zv-content", { timeout: 15000 });
  if (process.env.GEGENPROBE)
    await p.addStyleTag({
      content:
        '.zv-kb-zeile{grid-template-columns:4.5rem minmax(7rem,11rem) minmax(0,1fr) minmax(0,12rem) 7rem 2.5rem!important} @container (max-width: 48rem){.zv-kb-zeile{grid-template-areas:"beleg name zweck meta betrag menue"!important;grid-template-columns:4.5rem minmax(7rem,11rem) minmax(0,1fr) minmax(0,12rem) 7rem 2.5rem!important}} .zv-kb-zweck>.zv-pill{flex-shrink:0!important;overflow:visible!important}',
    });
  const seitenleiste = p.locator(
    '.zv-sidebar-label:text-is("Kassenbuch") >> visible=true',
  );
  if (await seitenleiste.count()) await seitenleiste.first().click();
  else {
    await p.locator('button:has-text("Mehr")').last().click();
    await p.waitForTimeout(400);
    await p
      .locator(':is(button,a):has-text("Kassenbuch") >> visible=true')
      .last()
      .click();
  }
  await p.waitForSelector(".zv-kb-liste", { timeout: 10000 });
  await p.waitForTimeout(800);
  const pruef = async (teil) => {
    const r = await p.evaluate(() => {
      const de = document.documentElement;
      const ue = de.scrollWidth - de.clientWidth;
      const betraege = [...document.querySelectorAll(".zv-kb-betrag")].filter(
        (e) => e.offsetParent,
      );
      const ausserhalb = betraege.filter((e) => {
        const r = e.getBoundingClientRect();
        return r.right > de.clientWidth + 0.5 || r.width < 10;
      }).length;
      // Inhalte einer Zeile, die sich ueberlagern
      let ueberlapp = 0;
      for (const z of document.querySelectorAll(".zv-kb-zeile")) {
        const kinder = [...z.children].filter(
          (k) => k.offsetParent && k.getBoundingClientRect().width > 0,
        );
        for (let i = 0; i < kinder.length; i++)
          for (let j = i + 1; j < kinder.length; j++) {
            const a = kinder[i].getBoundingClientRect(),
              bb = kinder[j].getBoundingClientRect();
            if (
              a.left < bb.right - 1 &&
              bb.left < a.right - 1 &&
              a.top < bb.bottom - 1 &&
              bb.top < a.bottom - 1
            )
              ueberlapp++;
          }
      }
      // Inhalt, der ueber seine Spalte hinausragt (z. B. Typ-Etikett im Zweck)
      const ragt = [
        ...document.querySelectorAll(".zv-kb-zweck, .zv-kb-meta, .zv-kb-name"),
      ].filter(
        (e) =>
          e.offsetParent &&
          e.scrollWidth > e.clientWidth + 1 &&
          getComputedStyle(e).overflow === "visible",
      ).length;
      const gekappt = [
        ...document.querySelectorAll(
          ".zv-kb-betrag, .zv-kb-rechnung dd.zv-mono, .zv-kb-stand-gross, .zv-kb-leiste .zv-segmented",
        ),
      ].filter(
        (e) => e.offsetParent && e.scrollWidth > e.clientWidth + 1,
      ).length;
      return {
        ue,
        betraege: betraege.length,
        ausserhalb,
        ueberlapp,
        gekappt,
        ragt,
      };
    });
    messungen += 1 + r.betraege;
    if (r.ue > 0 || r.ausserhalb || r.ueberlapp || r.gekappt || r.ragt)
      fehler.push(`${name}/${teil}: ${JSON.stringify(r)}`);
    console.log(name, teil, JSON.stringify(r));
  };
  await pruef("buchungen");
  // Startansicht = die letzten Buchungen, nicht ein Monat: es muessen
  // Zeilen da sein, auch Anfang des Monats (Wunsch 03.12.2026).
  const zeilenAnzahl = await p.locator(".zv-kb-liste .zv-kb-zeile").count();
  messungen++;
  if (zeilenAnzahl === 0) fehler.push(name + " Startansicht ohne Buchungen");
  await p.screenshot({
    path: `${OUT}/${name}-buchungen.png`,
    fullPage: vw >= 500,
  });
  await p.locator(".zv-kb-leiste [role=radio]").nth(1).click();
  await p.waitForTimeout(500);
  await pruef("personen");
  // Kopf „Konten der Klient:innen“ = Summe der Staende in der Personenliste
  const kopf = await p.evaluate(() => ({
    kopf: document.querySelector("[data-pruef=bestand-konten]")?.textContent ?? "",
    staende: [...document.querySelectorAll(".zv-kb-konto-stand")].map((e) => e.textContent),
  }));
  const kopfSumme = kopf.staende.map(zahl).reduce((a, x) => a + x, 0);
  messungen++;
  console.log(name, "bestand", zahl(kopf.kopf), "summe", kopfSumme, kopf.staende.length);
  if (zahl(kopf.kopf) !== kopfSumme || kopf.staende.length === 0) fehler.push(name + " Bestand passt nicht zur Personenliste");
  await p.screenshot({
    path: `${OUT}/${name}-personen.png`,
    fullPage: vw >= 500,
  });
  await p.locator(".zv-kb-konto-zeile .zv-kb-oeffnen").first().click();
  await p.waitForTimeout(1200);
  await pruef("konto");
  const panel = await p.evaluate(() => {
    const k = document.querySelector(".zv-kb-konto");
    return k
      ? {
          sw: k.scrollWidth,
          cw: k.clientWidth,
          stand: document.querySelector("[data-pruef=konto-stand]")
            ?.textContent,
        }
      : null;
  });
  // Stand oben = Stand nach der neuesten Buchung (erste Zeile)
  const ersterStand = await p.evaluate(
    () => document.querySelector(".zv-kb-konto .zv-kb-stand")?.textContent?.replace("Stand", "") ?? "",
  );
  messungen++;
  if (!panel || zahl(ersterStand) !== zahl(panel.stand)) fehler.push(name + " Konto: Stand oben passt nicht zur neuesten Zeile " + ersterStand);
  console.log(name, "konto", JSON.stringify(panel), "neueste Zeile", ersterStand);
  if (!panel || panel.sw > panel.cw + 1)
    fehler.push(name + " Konto-Panel ueberlaeuft " + JSON.stringify(panel));
  await p.screenshot({ path: `${OUT}/${name}-konto.png` });
  await p.keyboard.press("Escape");
  await p.waitForTimeout(400);
  await p.locator(".zv-kb-leiste [role=radio]").nth(2).click();
  await p.waitForTimeout(500);
  await pruef("hauskasse");
  await p.screenshot({
    path: `${OUT}/${name}-hauskasse.png`,
    fullPage: vw >= 500,
  });
  await p.locator(".zv-kb-leiste [role=radio]").nth(0).click();
  await p.waitForTimeout(300);
  await p
    .locator(".zv-kb-liste .zv-kb-oeffnen >> visible=true")
    .first()
    .click({ timeout: 5000 })
    .catch(async (e) => {
      await p.screenshot({ path: `${OUT}/${name}-FEHLER.png` });
      fehler.push(name + " Detail nicht erreichbar");
    });
  await p.waitForTimeout(1000);
  await p.screenshot({ path: `${OUT}/${name}-detail.png` });
  await p.keyboard.press("Escape");
  await p.waitForTimeout(400);
  const neu = p
    .locator('button:has-text("Buchung")')
    .filter({ hasNotText: "Buchungen" })
    .first();
  await neu.click();
  await p.waitForTimeout(800);
  await p.screenshot({ path: `${OUT}/${name}-formular.png` });
  await c.close();
}
await b.close();
console.log("Messungen", messungen);
if (messungen < 50) {
  console.log("ZU WENIG MESSUNGEN");
  process.exit(2);
}
if (fehler.length) {
  console.log("FEHLER\n" + fehler.join("\n"));
  process.exit(1);
}
console.log("OK");
