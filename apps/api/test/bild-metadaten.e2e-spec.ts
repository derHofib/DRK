/**
 * Bilder werden immer ohne Metadaten gespeichert (Sicherheitspruefung
 * 22.12.2026). Vorher blieben Chatfotos und Grundrisse bis 4000 px
 * bytegenau -- samt GPS-Position. Braucht keine Datenbank.
 */
import sharp from "sharp";
import { verkleinereBild } from "../src/common/bild";

async function fotoMitGps(format: "jpeg" | "webp" | "png"): Promise<Buffer> {
  const bild = sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 200, g: 120, b: 40 } } }).withMetadata({
    orientation: 6,
    exif: { IFD0: { Make: "Testkamera" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "52/1 31/1 0/1" } },
  });
  return (format === "jpeg" ? bild.jpeg() : format === "webp" ? bild.webp() : bild.png()).toBuffer();
}

describe("verkleinereBild entfernt Metadaten auch bei kleinen Bildern", () => {
  for (const [format, mime] of [["jpeg", "image/jpeg"], ["webp", "image/webp"], ["png", "image/png"]] as const) {
    it(`${format}: vorher EXIF, danach keins`, async () => {
      const roh = await fotoMitGps(format);
      expect((await sharp(roh).metadata()).exif).toBeDefined(); // Gegenprobe: das Testbild traegt wirklich EXIF.
      const { inhalt } = await verkleinereBild(roh, mime);
      const meta = await sharp(inhalt).metadata();
      expect(meta.exif).toBeUndefined();
      expect(inhalt.includes(Buffer.from("Testkamera"))).toBe(false);
    });
  }

  it("JPEG wird vorher gedreht: Hochkant bleibt hochkant", async () => {
    const { inhalt } = await verkleinereBild(await fotoMitGps("jpeg"), "image/jpeg");
    const meta = await sharp(inhalt).metadata();
    // orientation 6 = um 90 Grad gedreht: 64x48 wird zu 48x64.
    expect([meta.width, meta.height]).toEqual([48, 64]);
  });
});
