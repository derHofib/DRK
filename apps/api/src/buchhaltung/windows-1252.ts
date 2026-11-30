/**
 * DATEV liest Buchungsstapel im Zeichensatz Windows-1252 (ANSI), nicht UTF-8.
 * Eigener Kodierer statt iconv-lite: es sind nur 27 Zeichen abweichend von
 * Latin-1, und eine Abhaengigkeit fuer eine Tabelle dieser Groesse lohnt nicht.
 *
 * Nicht darstellbare Zeichen (Ł, Ş, ř, Emoji) werden zuerst auf ihren
 * Grundbuchstaben zurueckgefuehrt (NFD ohne Akzente: ř -> r), erst danach zu
 * "?". Ein Name wie "Dvořák" soll in der Buchhaltung lesbar bleiben
 * ("Dvorák"), statt still zu verschwinden.
 */
const SONDERZEICHEN: Record<string, number> = {
  "€": 0x80, "‚": 0x82, "ƒ": 0x83, "„": 0x84, "…": 0x85, "†": 0x86, "‡": 0x87, "ˆ": 0x88,
  "‰": 0x89, "Š": 0x8a, "‹": 0x8b, "Œ": 0x8c, "Ž": 0x8e, "‘": 0x91, "’": 0x92, "“": 0x93,
  "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97, "˜": 0x98, "™": 0x99, "š": 0x9a, "›": 0x9b,
  "œ": 0x9c, "ž": 0x9e, "Ÿ": 0x9f,
};

// Buchstaben, die NFD nicht in Grundbuchstabe + Akzent zerlegt.
const ERSATZ: Record<string, string> = { "Ł": "L", "ł": "l", "Đ": "D", "đ": "d", "ı": "i" };

function einzeln(zeichen: string): number | null {
  const cp = zeichen.codePointAt(0)!;
  if (cp < 0x80 || (cp >= 0xa0 && cp <= 0xff)) return cp;
  return SONDERZEICHEN[zeichen] ?? null;
}

export function nachWindows1252(text: string): Buffer {
  const bytes: number[] = [];
  for (const zeichen of text) {
    const direkt = einzeln(zeichen);
    if (direkt !== null) {
      bytes.push(direkt);
      continue;
    }
    const ersatz = ERSATZ[zeichen] ?? zeichen.normalize("NFD").replace(/\p{M}/gu, "");
    let ok = ersatz.length > 0;
    const teil: number[] = [];
    for (const z of ersatz) {
      const b = einzeln(z);
      if (b === null) {
        ok = false;
        break;
      }
      teil.push(b);
    }
    bytes.push(...(ok ? teil : [0x3f]));
  }
  return Buffer.from(bytes);
}

/** Gegenrichtung, nur fuer Tests und die Vorschau. */
export function ausWindows1252(daten: Buffer): string {
  const rueck = new Map<number, string>(Object.entries(SONDERZEICHEN).map(([z, b]) => [b, z]));
  let text = "";
  for (const b of daten) text += rueck.get(b) ?? String.fromCharCode(b);
  return text;
}
