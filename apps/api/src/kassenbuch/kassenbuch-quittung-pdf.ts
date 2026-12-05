import { rgb } from "pdf-lib";
import { Blatt, BREITE, datumDe, euro, GRAU, neuesBlatt, RAND } from "../buchhaltung/datev-pdf";

/**
 * Quittung, Auszahlungsbeleg und Sammelquittung HZL (Konzept Teil 1, 2, 4).
 * Nie gespeichert: jedes Mal neu aus den unveraenderlichen Buchungen erzeugt,
 * deshalb sieht ein Nachdruck genauso aus wie das Original -- bis auf "Kopie"
 * im Fuss, das der Service aus dem Audit-Log zaehlt. Der volle Name steht
 * drauf, weil die Quittung fuer die Person selbst und die Akte ist; fuer die
 * Kanzlei bleibt der DATEV-Beleg mit Namensregel.
 *
 * Bewusst nicht ueber den freien PDF-Designer: eine Quittung braucht feste
 * Pflichtangaben (Betrag in Ziffern und Worten, Empfaenger:in, Datum,
 * Unterschrift), die kein Layout weglassen darf.
 */

const EINER = ["", "ein", "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun", "zehn", "elf", "zwölf", "dreizehn", "vierzehn", "fünfzehn", "sechzehn", "siebzehn", "achtzehn", "neunzehn"];
const ZEHNER = ["", "", "zwanzig", "dreißig", "vierzig", "fünfzig", "sechzig", "siebzig", "achtzig", "neunzig"];

function unterTausend(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  let t = h > 0 ? `${EINER[h]}hundert` : "";
  if (r < 20) t += EINER[r];
  else {
    const e = r % 10;
    t += `${e > 0 ? `${EINER[e]}und` : ""}${ZEHNER[Math.floor(r / 10)]}`;
  }
  return t;
}

/** Ganze Zahl in deutschen Worten, wie auf einer Quittung üblich ("einhundertfünfzig"). */
export function zahlInWorten(n: number): string {
  if (n === 0) return "null";
  if (n === 1) return "eins";
  const mio = Math.floor(n / 1_000_000);
  const tsd = Math.floor((n % 1_000_000) / 1000);
  const rest = n % 1000;
  let t = "";
  if (mio > 0) t += mio === 1 ? "einemillion" : `${unterTausend(mio)}millionen`;
  if (tsd > 0) t += `${unterTausend(tsd)}tausend`;
  if (rest > 0) t += unterTausend(rest);
  return t;
}

/** "fünfundsiebzig Euro und fünfzig Cent" -- Betrag immer positiv. */
export function betragInWorten(cent: number): string {
  const a = Math.abs(cent);
  const euroTeil = Math.floor(a / 100);
  const centTeil = a % 100;
  const e = `${zahlInWorten(euroTeil)} Euro`;
  return centTeil > 0 ? `${e} und ${zahlInWorten(centTeil)} Cent` : e;
}

export interface QuittungTeil {
  pos: number;
  typ: string;
  zweck: string;
  betragCent: number;
  /** Spargeld: geht in den Spartopf, nicht bar an die Person. */
  angespart: boolean;
  /** Vom Haus einbehalten (z. B. Stromgeld): Name des Hauskontos. Bewegt kein Bargeld. */
  einbehalten: string | null;
}

export interface QuittungInput {
  traegerName: string;
  traegerAnschrift: string | null;
  standortName: string | null;
  standortAdresse: string | null;
  belegnummer: string;
  datum: string;
  erfasstAm: string;
  zahlungsweg: "bar" | "ueberweisung";
  zahlungsvermerk: string | null;
  /** Empfänger:in bzw. Einzahler:in (voller Name) oder Hauskasse. */
  person: string;
  aktenzeichen: string | null;
  kontoinhaber: string | null;
  ibanKurz: string | null;
  fachkraft: string | null;
  /** Ausgabe (an die Person) oder Einnahme (von der Person). */
  richtung: "ausgabe" | "einnahme";
  teile: QuittungTeil[];
  /** Auszahlung aus dem Spartopf: Anschaffung und Stand vorher/nachher. */
  spartopf: { anschaffung: string; vorherCent: number; nachherCent: number } | null;
  /** Stand des Spartopfs nach dieser Buchung, wenn angespart wurde. */
  angespartDanachCent: number | null;
  storniert: { am: string; grund: string } | null;
  unterschriftPng: Buffer | null;
  unterschriftHash: string | null;
  druckNummer: number;
  gedrucktVon: string | null;
}

function unterschriftZeichnen(blatt: Blatt, png: Buffer | null, beschriftung: string): Promise<void> | void {
  blatt.platz(120);
  blatt.y -= 14;
  if (!png) {
    // Ohne Unterschrift auf dem Gerät: leere Linie zum Unterschreiben auf Papier.
    blatt.y -= 50;
    blatt.seite.drawLine({ start: { x: RAND, y: blatt.y }, end: { x: RAND + 240, y: blatt.y }, thickness: 0.7, color: rgb(0, 0, 0) });
    blatt.y -= 12;
    blatt.text(beschriftung, RAND, 8.5, blatt.normal, GRAU);
    blatt.y -= 16;
    return;
  }
  return (async () => {
    try {
      const bild = await blatt.doc.embedPng(png);
      const massstab = Math.min(240 / bild.width, 80 / bild.height, 1);
      const w = bild.width * massstab;
      const h = bild.height * massstab;
      blatt.y -= h;
      blatt.seite.drawImage(bild, { x: RAND, y: blatt.y, width: w, height: h });
    } catch {
      blatt.text("(Unterschriftenbild nicht lesbar)", RAND, 9, blatt.normal, GRAU);
    }
    blatt.y -= 4;
    blatt.seite.drawLine({ start: { x: RAND, y: blatt.y }, end: { x: RAND + 240, y: blatt.y }, thickness: 0.7, color: rgb(0, 0, 0) });
    blatt.y -= 12;
    blatt.text(beschriftung, RAND, 8.5, blatt.normal, GRAU);
    blatt.y -= 16;
  })();
}

function kopf(blatt: Blatt, q: { traegerName: string; traegerAnschrift: string | null; standortName: string | null; standortAdresse: string | null }) {
  blatt.text(q.traegerName, RAND, 11, blatt.fett);
  blatt.y -= 14;
  const zeile = [q.standortName, q.standortAdresse ?? q.traegerAnschrift].filter(Boolean).join(" · ");
  if (zeile) {
    blatt.text(zeile, RAND, 9, blatt.normal, GRAU);
    blatt.y -= 14;
  }
  blatt.y -= 14;
}

export async function quittungPdf(q: QuittungInput): Promise<Buffer> {
  const ueberweisung = q.zahlungsweg === "ueberweisung";
  const titel = q.spartopf
    ? "Auszahlung aus Erspartem"
    : ueberweisung
      ? "Auszahlungsbeleg"
      : "Quittung";
  const blatt = await neuesBlatt(`${titel} ${q.belegnummer}`);
  kopf(blatt, q);
  blatt.text(titel, RAND, 18, blatt.fett);
  blatt.rechts(`Nr. ${q.belegnummer}`, BREITE - RAND, 11, blatt.fett);
  blatt.y -= 30;

  // Bar erhalten = Summe ohne angesparte und einbehaltene Teile; beide bewegen kein Bargeld.
  const ausgezahlt = q.teile.filter((t) => !t.angespart && !t.einbehalten).reduce((s, t) => s + Math.abs(t.betragCent), 0);
  const angespart = q.teile.filter((t) => t.angespart).reduce((s, t) => s + Math.abs(t.betragCent), 0);
  const einbehaltenTeile = q.teile.filter((t) => t.einbehalten);
  const einbehalten = einbehaltenTeile.reduce((s, t) => s + Math.abs(t.betragCent), 0);
  const gesamt = ausgezahlt + angespart + einbehalten;
  const anzeigeBetrag = ausgezahlt > 0 ? ausgezahlt : gesamt;

  blatt.text("Betrag", RAND, 9, blatt.normal, GRAU);
  blatt.y -= 22;
  blatt.text(euro(anzeigeBetrag), RAND, 22, blatt.fett);
  blatt.y -= 16;
  blatt.text(`in Worten: ${betragInWorten(anzeigeBetrag)}`, RAND, 10, blatt.normal, GRAU);
  blatt.y -= 26;

  const ausgabe = q.richtung === "ausgabe";
  blatt.angaben([
    ["Datum", datumDe(q.datum)],
    [ausgabe ? "Empfänger:in" : "Eingezahlt von", q.person + (q.aktenzeichen ? ` (${q.aktenzeichen})` : "")],
    [ausgabe ? "Ausgezahlt von" : "Angenommen von", [q.traegerName, q.standortName, q.fachkraft].filter(Boolean).join(" · ")],
    ["Zahlungsweg", ueberweisung ? "Überweisung" : "Bar"],
    ...(ueberweisung
      ? ([
          ["Konto", [q.kontoinhaber, q.ibanKurz ? `IBAN …${q.ibanKurz}` : null].filter(Boolean).join(" · ") || "nicht hinterlegt"],
          ...(q.zahlungsvermerk ? [["Vermerk", q.zahlungsvermerk]] : []),
        ] as [string, string][])
      : []),
    ...(q.spartopf
      ? ([
          ["Anschaffung", q.spartopf.anschaffung],
          ["Angespart vorher", euro(q.spartopf.vorherCent)],
          ["Angespart danach", euro(q.spartopf.nachherCent)],
        ] as [string, string][])
      : []),
  ]);

  if (q.teile.length > 1 || angespart > 0 || einbehalten > 0) {
    blatt.y -= 8;
    blatt.text("Besteht aus", RAND, 10, blatt.fett);
    blatt.y -= 16;
    blatt.tabelle(
      [
        { titel: "Teil", x: RAND, bis: RAND + 75 },
        { titel: "Art", x: RAND + 75, bis: RAND + 220 },
        { titel: "Zweck", x: RAND + 220, bis: BREITE - RAND - 110 },
        { titel: "Betrag", x: BREITE - RAND - 110, bis: BREITE - RAND, rechts: true },
      ],
      [
        ...q.teile.map((t) => [
          q.teile.length > 1 ? `${q.belegnummer}-${t.pos}` : q.belegnummer,
          t.angespart ? `${t.typ} (angespart)` : t.einbehalten ? `${t.typ} (einbehalten)` : t.typ,
          t.zweck || "–",
          euro(Math.abs(t.betragCent)),
        ]),
        ["", "Summe", "", euro(gesamt)],
      ]
    );
  }

  blatt.y -= 10;
  if (q.storniert) {
    blatt.text(`STORNIERT am ${datumDe(q.storniert.am)}: ${q.storniert.grund}`, RAND, 11, blatt.fett);
    blatt.y -= 20;
  }
  if (ueberweisung) {
    blatt.text("Nachweis der Zahlung ist der Kontoauszug des Trägers. Keine Unterschrift erforderlich.", RAND, 10, blatt.normal, GRAU);
    blatt.y -= 18;
  } else {
    const satz = ausgabe
      ? `Den Betrag von ${euro(anzeigeBetrag)} habe ich heute bar erhalten.`
      : `Den Betrag von ${euro(anzeigeBetrag)} habe ich heute bar eingezahlt.`;
    blatt.text(satz, RAND, 10.5, blatt.normal);
    blatt.y -= 16;
    if (angespart > 0 && ausgezahlt > 0) {
      const danach = q.angespartDanachCent !== null ? ` · angespart danach ${euro(q.angespartDanachCent)}` : "";
      blatt.text(`${euro(angespart)} wurden für mich angespart und liegen auf dem Trägerkonto${danach}.`, RAND, 10, blatt.normal, GRAU);
      blatt.y -= 16;
    }
    if (einbehalten > 0 && ausgezahlt > 0) {
      const konten = [...new Set(einbehaltenTeile.map((t) => t.einbehalten))].join(", ");
      blatt.text(`${euro(einbehalten)} wurden für das Haus einbehalten (Hauskonto ${konten}).`, RAND, 10, blatt.normal, GRAU);
      blatt.y -= 16;
    }
    await unterschriftZeichnen(blatt, q.unterschriftPng, `Unterschrift ${q.person}`);
  }

  const fuss = [
    `Kassenbuch hecaso · Buchung ${q.belegnummer}, erfasst ${datumDe(q.erfasstAm)}`,
    q.unterschriftHash ? `Prüfwert Unterschrift ${q.unterschriftHash.slice(0, 16)}` : null,
    `gedruckt von ${q.gedrucktVon ?? "–"}`,
    q.druckNummer > 1 ? `KOPIE (${q.druckNummer}. Druck)` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  blatt.fusszeile(fuss);
  return Buffer.from(await blatt.doc.save());
}

export interface SammelquittungZeile {
  belegnummer: string;
  person: string;
  zahlungsweg: "bar" | "ueberweisung";
  /** Betrag je Art (Spalte), positiv. */
  jeArt: Record<string, number>;
  summeCent: number;
  unterschriftPng: Buffer | null;
  storniert: boolean;
}

export interface SammelquittungInput {
  traegerName: string;
  standortName: string;
  standortAdresse: string | null;
  isoJahr: number;
  isoWoche: number;
  arten: string[];
  zeilen: SammelquittungZeile[];
  gedrucktVon: string | null;
  heute: string;
}

/** Sammelquittung HZL je Woche und Haus -- für die Akte des Hauses und Nachfragen vom Amt. */
export async function sammelquittungPdf(s: SammelquittungInput): Promise<Buffer> {
  const blatt = await neuesBlatt(`Sammelquittung KW ${s.isoWoche}/${s.isoJahr}`);
  kopf(blatt, { traegerName: s.traegerName, traegerAnschrift: null, standortName: s.standortName, standortAdresse: s.standortAdresse });
  blatt.titel(`Sammelquittung HZL · KW ${s.isoWoche}/${s.isoJahr}`, `${s.standortName} · ${s.zeilen.length} Auszahlungen`);

  // Spalten: Beleg, Person, Weg, je Art eine, Summe, Unterschrift.
  const artBreite = 58;
  const xArten = RAND + 230;
  const spalten: { titel: string; x: number; bis: number; rechts?: boolean }[] = [
    { titel: "Beleg", x: RAND, bis: RAND + 62 },
    { titel: "Person", x: RAND + 62, bis: RAND + 180 },
    { titel: "Weg", x: RAND + 180, bis: RAND + 230 },
    ...s.arten.map((a, i) => ({ titel: a, x: xArten + i * artBreite, bis: xArten + (i + 1) * artBreite - 4, rechts: true })),
    { titel: "Summe", x: xArten + s.arten.length * artBreite, bis: xArten + s.arten.length * artBreite + 60, rechts: true },
  ];
  const zeilenH = 30;
  const kopfZeile = () => {
    for (const sp of spalten) {
      if (sp.rechts) blatt.rechts(blatt.kuerzen(sp.titel, blatt.fett, 8, sp.bis - sp.x), sp.bis, 8, blatt.fett, GRAU);
      else blatt.text(sp.titel, sp.x, 8, blatt.fett, GRAU, sp.bis - sp.x);
    }
    blatt.text("Unterschrift", BREITE - RAND - 80, 8, blatt.fett, GRAU);
    blatt.y -= 6;
    blatt.linie();
    blatt.y -= 14;
  };
  kopfZeile();
  const summen = { bar: 0, ueberweisung: 0 };
  for (const z of s.zeilen) {
    if (blatt.y - zeilenH < RAND + 80) {
      blatt.neueSeite();
      kopfZeile();
    }
    const farbe = z.storniert ? GRAU : rgb(0, 0, 0);
    blatt.text(z.belegnummer, spalten[0].x, 8.5, blatt.normal, farbe, 60);
    blatt.text(z.storniert ? `${z.person} (storniert)` : z.person, spalten[1].x, 8.5, blatt.normal, farbe, 116);
    blatt.text(z.zahlungsweg === "bar" ? "bar" : "Überw.", spalten[2].x, 8.5, blatt.normal, farbe, 48);
    s.arten.forEach((a, i) => {
      const v = z.jeArt[a];
      if (v) blatt.rechts(euro(v), spalten[3 + i].bis, 8.5, blatt.normal, farbe);
    });
    blatt.rechts(euro(z.summeCent), spalten[spalten.length - 1].bis, 8.5, blatt.fett, farbe);
    if (z.unterschriftPng) {
      try {
        const bild = await blatt.doc.embedPng(z.unterschriftPng);
        const m = Math.min(76 / bild.width, 24 / bild.height, 1);
        blatt.seite.drawImage(bild, { x: BREITE - RAND - 80, y: blatt.y - 8, width: bild.width * m, height: bild.height * m });
      } catch {
        /* Bild nicht lesbar: Feld bleibt leer, der Hash in der Datenbank bleibt Nachweis. */
      }
    } else if (z.zahlungsweg === "ueberweisung") {
      blatt.text("Kontoauszug", BREITE - RAND - 80, 8, blatt.normal, GRAU);
    }
    if (!z.storniert) summen[z.zahlungsweg] += z.summeCent;
    blatt.y -= zeilenH;
  }
  blatt.linie();
  blatt.y -= 16;
  blatt.angaben([
    ["Summe bar", euro(summen.bar)],
    ["Summe Überweisung", euro(summen.ueberweisung)],
    ["Gesamt", euro(summen.bar + summen.ueberweisung)],
  ]);
  blatt.y -= 30;
  blatt.platz(60);
  blatt.seite.drawLine({ start: { x: RAND, y: blatt.y }, end: { x: RAND + 240, y: blatt.y }, thickness: 0.7, color: rgb(0, 0, 0) });
  blatt.y -= 12;
  blatt.text("Datum, Unterschrift ausgebende Fachkraft", RAND, 8.5, blatt.normal, GRAU);
  blatt.fusszeile(`Kassenbuch hecaso · Sammelquittung erstellt ${datumDe(s.heute)} von ${s.gedrucktVon ?? "–"}`);
  return Buffer.from(await blatt.doc.save());
}

export interface NachArtPdfInput {
  traegerName: string;
  person: string;
  aktenzeichen: string | null;
  zeitraum: string;
  arten: { bezeichnung: string; ausgabenCent: number; vortragCent: number }[];
  ausgabenCent: number;
  einnahmenCent: number;
  angespartCent: number;
  hinweis: string | null;
  heute: string;
  gedrucktVon: string | null;
}

/** „Ausgezahlt nach Art“ als Blatt, z. B. für das Amt oder das Hilfeplangespräch. */
export async function nachArtPdf(n: NachArtPdfInput): Promise<Buffer> {
  const blatt = await neuesBlatt(`Ausgezahlt nach Art ${n.person}`);
  blatt.titel("Ausgezahlt nach Art", `${n.traegerName} · ${n.person}${n.aktenzeichen ? ` (${n.aktenzeichen})` : ""} · ${n.zeitraum}`);
  blatt.tabelle(
    [
      { titel: "Art", x: RAND, bis: RAND + 250 },
      { titel: "davon Vortrag", x: RAND + 250, bis: RAND + 370, rechts: true },
      { titel: "Ausgezahlt", x: RAND + 370, bis: BREITE - RAND, rechts: true },
    ],
    [
      ...n.arten.map((a) => [a.bezeichnung, a.vortragCent ? euro(a.vortragCent) : "", euro(a.ausgabenCent + a.vortragCent)]),
    ]
  );
  blatt.y -= 10;
  blatt.angaben([
    ["Ausgaben gesamt", euro(n.ausgabenCent)],
    ["Einnahmen", euro(n.einnahmenCent)],
    ["Angespart im Zeitraum", euro(n.angespartCent)],
  ]);
  if (n.hinweis) {
    blatt.y -= 6;
    blatt.text(n.hinweis, RAND, 9, blatt.normal, GRAU);
  }
  blatt.fusszeile(`Kassenbuch hecaso · erstellt ${datumDe(n.heute)} von ${n.gedrucktVon ?? "–"} · Stornierte Buchungen zählen nicht, Teile von Sammelbuchungen einzeln bei ihrer Art.`);
  return Buffer.from(await blatt.doc.save());
}
