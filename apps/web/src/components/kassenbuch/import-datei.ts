/**
 * Liest eine CSV- oder Excel-Datei (xlsx) im Browser zu Zeilen aus Text.
 *
 * Warum im Browser und ohne Bibliothek: die Datei enthaelt Kontobewegungen
 * betreuter Menschen (Sozialdaten) und soll nicht als Ganzes auf den Server,
 * sondern nur die zugeordneten Spalten. Eine xlsx-Bibliothek (SheetJS u. a.)
 * waere mehrere hundert KB im Bundle fuer einen Vorgang, der einmal je
 * Traeger vorkommt; xlsx ist ein ZIP mit XML, und beides kann der Browser
 * selbst (DecompressionStream „deflate-raw“, DOMParser).
 */

export interface ImportTabelle {
  kopf: string[];
  zeilen: string[][];
}

export async function dateiLesen(datei: File): Promise<ImportTabelle> {
  const name = datei.name.toLowerCase();
  if (name.endsWith(".xlsx")) return xlsxLesen(await datei.arrayBuffer());
  if (name.endsWith(".xls")) throw new Error("Das alte Excel-Format (.xls) wird nicht gelesen. Bitte in Excel als .xlsx oder .csv speichern.");
  return csvLesen(textDekodieren(await datei.arrayBuffer()));
}

/** UTF-8, sonst Windows-1252 (Excel speichert CSV unter Windows so). */
function textDekodieren(puffer: ArrayBuffer): string {
  const utf8 = new TextDecoder("utf-8").decode(puffer);
  return utf8.includes("�") ? new TextDecoder("windows-1252").decode(puffer) : utf8.replace(/^﻿/, "");
}

export function csvLesen(text: string): ImportTabelle {
  const ersteZeile = text.split(/\r?\n/, 1)[0] ?? "";
  // Deutsches Excel trennt mit Semikolon, weil das Komma das Dezimalzeichen ist.
  const kandidaten = [";", "\t", ","];
  const trenner = kandidaten.reduce((best, t) => (ersteZeile.split(t).length > ersteZeile.split(best).length ? t : best), ";");
  const zeilen: string[][] = [];
  let feld = "";
  let zeile: string[] = [];
  let inAnfuehrung = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inAnfuehrung) {
      if (c === '"' && text[i + 1] === '"') {
        feld += '"';
        i++;
      } else if (c === '"') inAnfuehrung = false;
      else feld += c;
    } else if (c === '"') inAnfuehrung = true;
    else if (c === trenner) {
      zeile.push(feld);
      feld = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      zeile.push(feld);
      zeilen.push(zeile);
      zeile = [];
      feld = "";
    } else feld += c;
  }
  if (feld !== "" || zeile.length > 0) {
    zeile.push(feld);
    zeilen.push(zeile);
  }
  return aufteilen(zeilen);
}

function aufteilen(roh: string[][]): ImportTabelle {
  const nichtLeer = roh.filter((z) => z.some((f) => f.trim() !== ""));
  if (nichtLeer.length < 2) throw new Error("Die Datei enthält keine Buchungen (mindestens Kopfzeile und eine Zeile).");
  const breite = Math.max(...nichtLeer.map((z) => z.length));
  const kopf = Array.from({ length: breite }, (_, i) => nichtLeer[0][i]?.trim() || `Spalte ${i + 1}`);
  return { kopf, zeilen: nichtLeer.slice(1).map((z) => Array.from({ length: breite }, (_, i) => (z[i] ?? "").trim())) };
}

// ---------------------------------------------------------------- xlsx ----

interface ZipEintrag {
  name: string;
  methode: number;
  komprimiert: number;
  offset: number;
}

function zipVerzeichnis(daten: DataView): ZipEintrag[] {
  // Ende des zentralen Verzeichnisses von hinten suchen (Kommentar max. 64 KB).
  let ende = -1;
  for (let i = daten.byteLength - 22; i >= Math.max(0, daten.byteLength - 65557); i--) {
    if (daten.getUint32(i, true) === 0x06054b50) {
      ende = i;
      break;
    }
  }
  if (ende < 0) throw new Error("Die Datei ist keine gültige Excel-Datei.");
  const anzahl = daten.getUint16(ende + 10, true);
  let pos = daten.getUint32(ende + 16, true);
  const eintraege: ZipEintrag[] = [];
  const dec = new TextDecoder();
  for (let n = 0; n < anzahl; n++) {
    if (daten.getUint32(pos, true) !== 0x02014b50) break;
    const methode = daten.getUint16(pos + 10, true);
    const komprimiert = daten.getUint32(pos + 20, true);
    const nameLaenge = daten.getUint16(pos + 28, true);
    const extraLaenge = daten.getUint16(pos + 30, true);
    const kommentarLaenge = daten.getUint16(pos + 32, true);
    const offset = daten.getUint32(pos + 42, true);
    const name = dec.decode(new Uint8Array(daten.buffer, daten.byteOffset + pos + 46, nameLaenge));
    eintraege.push({ name, methode, komprimiert, offset });
    pos += 46 + nameLaenge + extraLaenge + kommentarLaenge;
  }
  return eintraege;
}

async function zipLesen(daten: DataView, e: ZipEintrag): Promise<string> {
  const nameLaenge = daten.getUint16(e.offset + 26, true);
  const extraLaenge = daten.getUint16(e.offset + 28, true);
  const start = e.offset + 30 + nameLaenge + extraLaenge;
  const roh = new Uint8Array(daten.buffer, daten.byteOffset + start, e.komprimiert);
  if (e.methode === 0) return new TextDecoder().decode(roh);
  if (e.methode !== 8) throw new Error("Diese Excel-Datei ist auf eine Art gepackt, die nicht gelesen werden kann.");
  const strom = new Blob([roh.slice()]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Response(strom).text();
}

function spalteNummer(ref: string): number {
  const buchstaben = /^[A-Z]+/.exec(ref)?.[0] ?? "A";
  let n = 0;
  for (const b of buchstaben) n = n * 26 + (b.charCodeAt(0) - 64);
  return n - 1;
}

/** Excel speichert ein Datum als Tage seit 30.12.1899 (mit dem 1900-Schaltjahrfehler eingerechnet). */
export function excelDatum(seriell: number): string {
  const ms = Date.UTC(1899, 11, 30) + Math.round(seriell) * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

async function xlsxLesen(puffer: ArrayBuffer): Promise<ImportTabelle> {
  const daten = new DataView(puffer);
  const eintraege = zipVerzeichnis(daten);
  const finde = (name: string) => eintraege.find((e) => e.name === name);
  const parser = new DOMParser();
  const xml = async (e: ZipEintrag) => parser.parseFromString(await zipLesen(daten, e), "application/xml");

  // Erstes Blatt in der Reihenfolge der Arbeitsmappe, nicht „sheet1.xml“:
  // nach Umsortieren in Excel ist das nicht mehr dasselbe.
  let blattPfad = "xl/worksheets/sheet1.xml";
  const mappe = finde("xl/workbook.xml");
  const rels = finde("xl/_rels/workbook.xml.rels");
  if (mappe && rels) {
    const erstes = (await xml(mappe)).getElementsByTagName("sheet")[0];
    const rid = erstes?.getAttribute("r:id") ?? erstes?.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
    for (const r of Array.from((await xml(rels)).getElementsByTagName("Relationship"))) {
      if (r.getAttribute("Id") === rid) {
        const ziel = r.getAttribute("Target") ?? "";
        blattPfad = ziel.startsWith("/") ? ziel.slice(1) : `xl/${ziel}`;
      }
    }
  }
  const blatt = finde(blattPfad);
  if (!blatt) throw new Error("In der Excel-Datei wurde kein Tabellenblatt gefunden.");

  const texte: string[] = [];
  const geteilt = finde("xl/sharedStrings.xml");
  if (geteilt) {
    for (const si of Array.from((await xml(geteilt)).getElementsByTagName("si"))) {
      texte.push(Array.from(si.getElementsByTagName("t")).map((t) => t.textContent ?? "").join(""));
    }
  }

  // Welche Zellformate Datumsformate sind, steht in styles.xml; ohne das
  // waere ein Datum nur eine Zahl wie 45627.
  const datumsStile = new Set<number>();
  const stile = finde("xl/styles.xml");
  if (stile) {
    const doc = await xml(stile);
    const eigene = new Map(Array.from(doc.getElementsByTagName("numFmt")).map((f) => [Number(f.getAttribute("numFmtId")), f.getAttribute("formatCode") ?? ""]));
    const xfs = doc.getElementsByTagName("cellXfs")[0];
    Array.from(xfs?.getElementsByTagName("xf") ?? []).forEach((xf, i) => {
      const id = Number(xf.getAttribute("numFmtId"));
      const code = eigene.get(id) ?? "";
      if ((id >= 14 && id <= 22) || (/[dmy]/i.test(code.replace(/\[[^\]]*\]|"[^"]*"/g, "")) && !/[hs]/i.test(code))) datumsStile.add(i);
    });
  }

  const roh: string[][] = [];
  for (const row of Array.from((await xml(blatt)).getElementsByTagName("row"))) {
    const zeile: string[] = [];
    for (const c of Array.from(row.getElementsByTagName("c"))) {
      const i = spalteNummer(c.getAttribute("r") ?? "A");
      const typ = c.getAttribute("t");
      const v = c.getElementsByTagName("v")[0]?.textContent ?? "";
      let wert: string;
      if (typ === "s") wert = texte[Number(v)] ?? "";
      else if (typ === "inlineStr") wert = Array.from(c.getElementsByTagName("t")).map((t) => t.textContent ?? "").join("");
      else if (typ === "b") wert = v === "1" ? "WAHR" : "FALSCH";
      else if (v !== "" && datumsStile.has(Number(c.getAttribute("s") ?? -1))) wert = excelDatum(Number(v));
      // Zahlen auf Cent runden: 12.1 kann als 12.0999999 gespeichert sein.
      else if (v !== "" && !Number.isNaN(Number(v)) && /\./.test(v)) wert = String(Math.round(Number(v) * 100) / 100);
      else wert = v;
      zeile[i] = wert;
    }
    roh.push(Array.from(zeile, (f) => f ?? ""));
  }
  return aufteilen(roh);
}
