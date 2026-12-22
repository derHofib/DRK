import { BadRequestException } from "@nestjs/common";
import sharp from "sharp";

/** Laengste Kante nach dem Verkleinern -- fuer Grundriss + Karten darueber reichlich. */
export const MAX_BILD_KANTE = 4000;

/**
 * Obergrenze fuer das, was ueberhaupt dekodiert wird. Schuetzt vor
 * "Dekompressionsbomben" (ein paar MB PNG, die zu Dutzenden Gigapixeln
 * aufgehen). Bewusst grosszuegig: der gemessene Fall war ein A2-Plan mit
 * 35640 x 25200 px (900 MP, 2,9 MB), den der Server in ~8 s bei ~360 MB
 * Spitzenspeicher auf 4000 px verkleinert.
 */
const MAX_EINGABE_PIXEL = 1_200_000_000;

// Hintereinander statt gleichzeitig: ein grosses Bild belegt Sekunden und
// einige hundert MB -- mehrere parallel wuerden den API-Prozess ausbremsen.
let warteschlange: Promise<unknown> = Promise.resolve();

/**
 * Verkleinert ein zu grosses Bild auf hoechstens MAX_BILD_KANTE Pixel (gleiches
 * Format, kein Hochskalieren) und kodiert JEDES Bild neu, auch ein kleines.
 *
 * Bis zur Sicherheitspruefung vom 22.12.2026 blieben Bilder bis 4000 px
 * bytegenau -- samt EXIF, also oft mit GPS-Position, Kameramodell und
 * Aufnahmezeit (Chatfotos, Grundrisse). sharp schreibt ohne withMetadata()
 * keine Metadaten; deshalb dreht rotate() vorher auf die tatsaechliche
 * Ausrichtung, sonst stuende ein Hochkantfoto ohne die Angabe quer.
 * JPEG/WebP mit Qualitaet 90 sieht man nicht an, PNG bleibt verlustfrei.
 */
export function verkleinereBild(
  inhalt: Buffer,
  mimeType: "image/jpeg" | "image/png" | "image/webp"
): Promise<{ inhalt: Buffer; verkleinert: boolean }> {
  const lauf = warteschlange.then(() => verkleinereBildJetzt(inhalt, mimeType));
  warteschlange = lauf.catch(() => undefined);
  return lauf;
}

async function verkleinereBildJetzt(
  inhalt: Buffer,
  mimeType: "image/jpeg" | "image/png" | "image/webp"
): Promise<{ inhalt: Buffer; verkleinert: boolean }> {
  try {
    const meta = await sharp(inhalt, { limitInputPixels: false }).metadata();
    const breite = meta.width ?? 0;
    const hoehe = meta.height ?? 0;
    if (!breite || !hoehe) throw new Error("Abmessungen unbekannt");
    if (breite * hoehe > MAX_EINGABE_PIXEL) {
      throw new BadRequestException(
        `Das Bild ist mit ${breite} × ${hoehe} Pixeln zu groß, um es zu verarbeiten. Bitte mit höchstens etwa 20000 Pixeln Kantenlänge exportieren.`
      );
    }
    const zuGross = Math.max(breite, hoehe) > MAX_BILD_KANTE;

    // PNG ist zeilenweise lesbar (geringer Speicher), JPEG braucht wegen
    // rotate() wahlfreien Zugriff -- dort spart ohnehin das Verkleinern
    // beim Laden (JPEG-Shrink-on-load) den Speicher.
    let bild = sharp(inhalt, { limitInputPixels: MAX_EINGABE_PIXEL, sequentialRead: mimeType === "image/png" });
    if (mimeType === "image/jpeg") bild = bild.rotate();
    if (zuGross) bild = bild.resize({ width: MAX_BILD_KANTE, height: MAX_BILD_KANTE, fit: "inside", withoutEnlargement: true });
    const ausgabe =
      mimeType === "image/png"
        ? bild.png({ compressionLevel: 9 })
        : mimeType === "image/webp"
          ? bild.webp({ quality: 90 })
          : bild.jpeg({ quality: 90 });
    return { inhalt: await ausgabe.toBuffer(), verkleinert: zuGross };
  } catch (err) {
    if (err instanceof BadRequestException) throw err;
    throw new BadRequestException("Das Bild konnte nicht verarbeitet werden. Ist die Datei beschädigt?");
  }
}

/** Kantenlaenge des gespeicherten Profilbilds: reicht fuer die groesste Anzeige (96 px) auf 3x-Displays. */
export const PROFILBILD_KANTE = 320;

/**
 * Handyfotos haben heute bis ~200 MP (Spitzenmodelle). Mehr braucht ein
 * Profilbild nie, und die Grenze haelt Dekompressionsbomben klein.
 */
const MAX_PROFILBILD_EINGABE_PIXEL = 250_000_000;

/**
 * Macht aus einem hochgeladenen Foto das, was gespeichert wird: richtig
 * gedreht, quadratisch zugeschnitten, als WebP NEU KODIERT. Anders als
 * verkleinereBild() wird hier IMMER neu kodiert -- das ist der Punkt: sharp
 * schreibt ohne withMetadata() keine Metadaten, damit fallen GPS-Position,
 * Geraet und Aufnahmezeit eines Handyfotos weg. Ein Original mit diesen
 * Angaben wird nie gespeichert.
 *
 * "attention" waehlt den Ausschnitt mit dem meisten Bildinhalt (Haut, Kanten)
 * -- bei einem Hochkant-Portraet liegt das Gesicht selten genau in der Mitte.
 */
export function profilbildAufbereiten(inhalt: Buffer): Promise<Buffer> {
  const lauf = warteschlange.then(async () => {
    try {
      return await sharp(inhalt, { limitInputPixels: MAX_PROFILBILD_EINGABE_PIXEL })
        .rotate()
        .resize({ width: PROFILBILD_KANTE, height: PROFILBILD_KANTE, fit: "cover", position: sharp.strategy.attention })
        .webp({ quality: 82 })
        .toBuffer();
    } catch {
      throw new BadRequestException("Das Bild konnte nicht verarbeitet werden. Ist die Datei beschädigt oder zu groß?");
    }
  });
  warteschlange = lauf.catch(() => undefined);
  return lauf;
}

/** Laengste Kante eines gespeicherten Zimmerfotos: scharf genug fuer die Grossansicht, klein genug fuer die Datenbank. */
export const ZIMMERFOTO_KANTE = 1600;

/**
 * Wie profilbildAufbereiten(), aber ohne Zuschnitt: ein Zimmerfoto zeigt den
 * ganzen Raum. IMMER neu kodiert -- das entfernt GPS-Position, Geraet und
 * Aufnahmezeit (migrations/0111, zimmer_foto). Ein Original wird nie
 * gespeichert.
 */
export function zimmerFotoAufbereiten(inhalt: Buffer): Promise<Buffer> {
  const lauf = warteschlange.then(async () => {
    try {
      return await sharp(inhalt, { limitInputPixels: MAX_PROFILBILD_EINGABE_PIXEL })
        .rotate()
        .resize({ width: ZIMMERFOTO_KANTE, height: ZIMMERFOTO_KANTE, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer();
    } catch {
      throw new BadRequestException("Das Foto konnte nicht verarbeitet werden. Ist die Datei beschädigt oder zu groß?");
    }
  });
  warteschlange = lauf.catch(() => undefined);
  return lauf;
}
