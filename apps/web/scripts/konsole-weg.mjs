/**
 * Weg in einen Bereich der Admin-Konsole fuer die Browser-Pruefskripte.
 * Seit 18.12.2026 stehen Einrichtungen und Typen & Listen dort statt unter
 * "Organisatorisch"; die aelteren Skripte gehen ueber diese eine Funktion,
 * damit ein weiterer Umzug nur hier nachgezogen werden muss.
 */
export async function konsoleBereich(page, label) {
  if (!(await page.$(".zv-konsole"))) {
    const knopf = page.locator('.zv-sidebar-foot button[title="Admin-Konsole"] >> visible=true');
    if (await knopf.count()) {
      await knopf.click();
    } else {
      await page.click('.zv-tabbar-app button:has-text("Mehr")');
      await page.waitForSelector("#zv-sammelmenue-panel");
      await page.click('#zv-sammelmenue-panel button:has-text("Admin-Konsole")');
    }
    await page.waitForSelector(".zv-konsole");
  }
  // Am Handy steht in einem Bereich die Liste nicht daneben: erst zurueck.
  const zurueck = page.locator(".zv-konsole .zv-einstellungen-zurueck >> visible=true");
  if (await zurueck.count()) await zurueck.click();
  await page.click(`.zv-konsole .zv-einstellungen-menue button:has-text("${label}")`);
  await page.waitForSelector(`.zv-konsole .zv-einstellungen-inhalt h2:has-text("${label}")`);
}
