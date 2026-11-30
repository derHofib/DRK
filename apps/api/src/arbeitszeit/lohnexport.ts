import type { ArbeitszeitLohnPersonDto } from "@zimmerakte/shared";

/**
 * Dateien fuer die Lohnabrechnung. Nur Summen je Person und Lohnart, keine
 * Einzelzeiten und keine Hinweise: das Lohnbuero braucht die Mengen, nicht den
 * Tagesablauf (Datenminimierung).
 */

function stunden(minuten: number): string {
  // Zwei Nachkommastellen, Dezimalkomma -- so lesen DATEV und Excel es ein.
  return (Math.round((minuten / 60) * 100) / 100).toFixed(2).replace(".", ",");
}

function monatsErster(monat: string, format: "DDMMJJJJ" | "TT.MM.JJJJ"): string {
  const [j, m] = monat.split("-");
  return format === "DDMMJJJJ" ? `01${m}${j}` : `01.${m}.${j}`;
}

/**
 * DATEV LODAS, ASCII-Import "Bewegungsdaten" (Satzart u_lod_bwd_buchung_standard):
 * je Person und Lohnart eine Zeile mit Abrechnungszeitraum, Personalnummer,
 * Lohnart und Stundenwert.
 *
 * bs_nr 1 = Bearbeitungsschluessel "Stunden". Satzaufbau nach der
 * DATEV-Schnittstellenbeschreibung fuer LODAS; vor dem ersten echten Lauf mit
 * dem Lohnbuero an einem Testmandanten einlesen (steht so auch in der
 * Oberflaeche). Zeichensatz: DATEV erwartet ANSI (Windows-1252); die Datei
 * enthaelt ausser dem Kommentar nur ASCII.
 */
export function lodasDatei(monat: string, beraternummer: string, mandantennummer: string, personen: ArbeitszeitLohnPersonDto[]): Buffer {
  const zeilen: string[] = [
    "[Allgemein]",
    "Ziel=LODAS",
    "Version_SST=1.0",
    `BeraterNr=${beraternummer}`,
    `MandantenNr=${mandantennummer}`,
    "Datumsangaben=DDMMJJJJ",
    "Feldtrennzeichen=;",
    "Zahlenkomma=,",
    "Kommentarzeichen=*",
    "",
    `* Arbeitszeit ${monat}, erzeugt von hecaso`,
    "",
    "[Satzbeschreibung]",
    "10;u_lod_bwd_buchung_standard;abrechnung_zeitraum#bwd;pnr#bwd;la_eigene#bwd;bs_nr#bwd;bs_wert_butab#bwd;",
    "",
    "[Bewegungsdaten]",
  ];
  for (const p of personen) {
    for (const z of p.zeilen) {
      zeilen.push(`10;${monatsErster(monat, "DDMMJJJJ")};${p.personalnummer};${z.lohnart};1;${stunden(z.minuten)};`);
    }
  }
  return Buffer.from(zeilen.join("\r\n") + "\r\n", "latin1");
}

/** Allgemeine CSV fuer andere Lohnprogramme. Semikolon und BOM, damit Excel Umlaute richtig zeigt. */
export function csvDatei(monat: string, personen: ArbeitszeitLohnPersonDto[]): Buffer {
  // Fuehrendes =, +, -, @ wuerde Excel als Formel ausfuehren (CSV-Injection
  // ueber einen Namen); ein vorangestelltes ' macht daraus Text.
  const feld = (roh: string) => {
    const s = /^[=+\-@]/.test(roh) ? `'${roh}` : roh;
    return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const zeilen = ["Personalnummer;Name;Abrechnungsmonat;Lohnart;Bezeichnung;Stunden"];
  for (const p of personen) {
    for (const z of p.zeilen) {
      zeilen.push([p.personalnummer ?? "", p.name, monatsErster(monat, "TT.MM.JJJJ"), z.lohnart, z.bezeichnung, stunden(z.minuten)].map(feld).join(";"));
    }
  }
  return Buffer.from("\uFEFF" + zeilen.join("\r\n") + "\r\n", "utf8");
}
