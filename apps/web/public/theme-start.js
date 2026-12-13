/*
 * Frueher inline in index.html. Seit der Content-Security-Policy
 * (nginx.conf, Pentest 13.12.2026) als eigene Datei: script-src 'self'
 * verbietet Inline-Skripte, und ein Hash in der Policy bricht still, sobald
 * jemand hier ein Zeichen aendert.
 *
 * Bewusst ein klassisches Skript ohne async/defer und ohne type="module",
 * eingebunden VOR dem Stylesheet: so blockiert es den Parser und laeuft vor
 * dem ersten Anstrich -- genau wie vorher inline. Ein Modul liefe erst
 * danach (siehe unten).
 */
/*
 * Muss synchron laufen und VOR dem Stylesheet stehen:
 * ein Modul-Import oder ein Aufruf aus dem Bundle liefe erst nach dem
 * ersten Anstrich -- der Nutzer saehe dann kurz das falsche Theme und
 * den falschen Akzent aufblitzen. Genau das prueft
 * scripts/design-pruefung.mjs (Punkt 5).
 */
(function () {
  try {
    var wurzel = document.documentElement;

    var theme = localStorage.getItem("zimmerakte_theme");
    if (theme === "hell" || theme === "dunkel") wurzel.dataset.theme = theme;

    /* Stil (Classic/Modern, siehe theme/theme.ts): aus demselben
       Grund hier -- sonst blitzt beim Laden kurz Classic auf. */
    if (localStorage.getItem("zimmerakte_design") === "modern") wurzel.dataset.design = "modern";

    /*
     * Der Akzent kommt eigentlich aus /mandant/me und damit
     * zwangslaeufig asynchron. Der zuletzt bekannte, BEREITS
     * ABGELEITETE Wert liegt deshalb als "H C" im localStorage --
     * dadurch braucht es hier keine Farbmathematik, nur zwei
     * setProperty-Aufrufe. Sobald die API antwortet, gleicht die
     * Shell ab. Die Akzentfarbe ist Corporate Branding, kein
     * Geheimnis; sie zu cachen ist unbedenklich.
     */
    var akzent = localStorage.getItem("zimmerakte_akzent_hc");
    if (akzent) {
      var teile = akzent.split(" ");
      if (teile.length === 2) {
        wurzel.style.setProperty("--zv-accent-h", teile[0]);
        wurzel.style.setProperty("--zv-accent-c", teile[1]);
      }
    }

    /*
     * Dieselbe Ueberbrueckung wie oben, fuer die dunkle Grundfarbe
     * (seit Migration 0029) -- unabhaengig vom Akzent, siehe
     * tokens.css / theme/farbe.ts::grundfarbeAbleiten().
     */
    var dunkel = localStorage.getItem("zimmerakte_dunkel_hc");
    if (dunkel) {
      var dTeile = dunkel.split(" ");
      if (dTeile.length === 2) {
        wurzel.style.setProperty("--zv-dunkel-h", dTeile[0]);
        wurzel.style.setProperty("--zv-dunkel-c", dTeile[1]);
      }
    }
  } catch (e) {
    /* Privatmodus ohne localStorage: dann eben Standardtheme. */
  }
})();
