import { deflateRawSync } from "node:zlib";

/**
 * Minimaler ZIP-Schreiber (Deflate, keine Verschluesselung, kein ZIP64).
 * Eigene 80 Zeilen statt einer Bibliothek: gebraucht wird nur "Dateien in
 * ein Paket", und node:zlib liefert Deflate schon mit. Grenzen: < 4 GB,
 * < 65535 Dateien -- ein Monatsstapel liegt bei wenigen MB.
 *
 * Das Datum jeder Datei ist fest (das des Exports, vom Aufrufer), nicht
 * "jetzt": derselbe Inhalt soll dieselben Bytes ergeben.
 */
export interface ZipDatei {
  name: string;
  inhalt: Buffer;
}

const CRC_TABELLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(daten: Buffer): number {
  let c = 0xffffffff;
  for (const b of daten) c = CRC_TABELLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosZeit(d: Date): { zeit: number; datum: number } {
  return {
    zeit: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | Math.floor(d.getUTCSeconds() / 2),
    datum: ((d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
  };
}

export function erzeugeZip(dateien: ZipDatei[], zeitpunkt: Date): Buffer {
  const { zeit, datum } = dosZeit(zeitpunkt);
  const lokal: Buffer[] = [];
  const zentral: Buffer[] = [];
  let versatz = 0;
  for (const d of dateien) {
    const name = Buffer.from(d.name, "utf8");
    const gepackt = deflateRawSync(d.inhalt, { level: 9 });
    const crc = crc32(d.inhalt);
    // Bit 11: Dateiname ist UTF-8 (Umlaute in Standortnamen).
    const flags = 0x0800;

    const kopf = Buffer.alloc(30);
    kopf.writeUInt32LE(0x04034b50, 0);
    kopf.writeUInt16LE(20, 4);
    kopf.writeUInt16LE(flags, 6);
    kopf.writeUInt16LE(8, 8);
    kopf.writeUInt16LE(zeit, 10);
    kopf.writeUInt16LE(datum, 12);
    kopf.writeUInt32LE(crc, 14);
    kopf.writeUInt32LE(gepackt.length, 18);
    kopf.writeUInt32LE(d.inhalt.length, 22);
    kopf.writeUInt16LE(name.length, 26);
    kopf.writeUInt16LE(0, 28);
    lokal.push(kopf, name, gepackt);

    const z = Buffer.alloc(46);
    z.writeUInt32LE(0x02014b50, 0);
    z.writeUInt16LE(20, 4);
    z.writeUInt16LE(20, 6);
    z.writeUInt16LE(flags, 8);
    z.writeUInt16LE(8, 10);
    z.writeUInt16LE(zeit, 12);
    z.writeUInt16LE(datum, 14);
    z.writeUInt32LE(crc, 16);
    z.writeUInt32LE(gepackt.length, 20);
    z.writeUInt32LE(d.inhalt.length, 24);
    z.writeUInt16LE(name.length, 28);
    z.writeUInt32LE(versatz, 42);
    zentral.push(z, name);

    versatz += kopf.length + name.length + gepackt.length;
  }
  const zentralGroesse = zentral.reduce((s, b) => s + b.length, 0);
  const ende = Buffer.alloc(22);
  ende.writeUInt32LE(0x06054b50, 0);
  ende.writeUInt16LE(dateien.length, 8);
  ende.writeUInt16LE(dateien.length, 10);
  ende.writeUInt32LE(zentralGroesse, 12);
  ende.writeUInt32LE(versatz, 16);
  return Buffer.concat([...lokal, ...zentral, ende]);
}
