import type {
  ArbeitszeitHinweisStufe,
  ArbeitszeitMinutenDto,
  ArbeitszeitRegelwerkWerte,
  ArbeitszeitZeitart,
  ArbeitszeitZuschlagArt,
} from "@zimmerakte/shared";
import { feiertagName, ortszeit, tagePlus, uhrzeitMinuten, berlinDatum } from "./zeit";

/**
 * Reine Rechnung, keine Datenbank: aus den gueltigen Abschnitten eines Dienstes
 * werden Minuten je Art, Zuschlaege und Hinweise nach dem Arbeitszeitgesetz.
 *
 * Gerechnet wird minutengenau (Zeitpunkte auf die Minute gerundet) mit einer
 * Minutenschleife statt Intervallarithmetik: Ueberlagerungen (Pause in der
 * Bereitschaft, Einsatz in der Bereitschaft), Mitternacht, Zeitumstellung und
 * Zuschlagsfenster sind so jeweils eine Zeile statt eines Sonderfalls. Ein
 * Dienst hat hoechstens rund 1.500 Minuten; das ist billig.
 *
 * Ueberlagern sich Abschnitte, gilt die hoehere Stufe: Pause vor Einsatz vor
 * Arbeit vor Bereitschaft vor Rufbereitschaft. Damit ist "Pause in der
 * Bereitschaft genommen" einfach ein Pausenabschnitt, der in der Bereitschaft
 * liegt -- niemand muss die Bereitschaft dafuer zerschneiden.
 */

export interface RohAbschnitt {
  zeitart: ArbeitszeitZeitart;
  beginn: number;
  ende: number | null;
}

export interface DienstartRegel {
  bereitschaftVon: string | null;
  bereitschaftBis: string | null;
  rufbereitschaftIstArbeitszeit: boolean;
}

export interface LokalerHinweis {
  regel: string;
  stufe: ArbeitszeitHinweisStufe;
  text: string;
  grundlage: string;
}

export interface DienstErgebnis {
  beginn: number;
  ende: number;
  datum: string;
  /** Erste und letzte Minute mit ArbZG-Arbeitszeit (fuer die Ruhezeit), null ohne Arbeitszeit. */
  arbzgBeginn: number | null;
  arbzgEnde: number | null;
  minuten: ArbeitszeitMinutenDto;
  zuschlaege: Map<ArbeitszeitZuschlagArt, number>;
  /** ArbZG-Minuten je Ortsdatum (fuer freie Sonntage und den Wochenschnitt). */
  arbzgJeDatum: Map<string, number>;
  aktuelleZeitart: ArbeitszeitZeitart | null;
  hinweise: LokalerHinweis[];
}

const STUFE: Record<ArbeitszeitZeitart, number> = {
  pause: 5,
  bereitschaft_einsatz: 4,
  ruf_einsatz: 4,
  arbeit: 3,
  bereitschaft: 2,
  rufbereitschaft: 1,
};

const MIN = 60_000;

export function imFenster(minuteDesTages: number, von: string, bis: string): boolean {
  const v = uhrzeitMinuten(von);
  const b = uhrzeitMinuten(bis === "24:00" ? "00:00" : bis);
  if (v === b) return true;
  return v < b ? minuteDesTages >= v && minuteDesTages < b : minuteDesTages >= v || minuteDesTages < b;
}

/**
 * Teilt einen Arbeitsabschnitt nach dem Bereitschaftsfenster der Dienstart in
 * Arbeit und Bereitschaft. Wird beim Beenden eines live erfassten Abschnitts
 * gespeichert (Quelle "automatik") und fuer den noch laufenden nur angezeigt.
 */
export function teileNachBereitschaft(beginn: number, ende: number, von: string, bis: string): RohAbschnitt[] {
  const teile: RohAbschnitt[] = [];
  let start = beginn;
  let art: ArbeitszeitZeitart | null = null;
  const schritt = (t: number): ArbeitszeitZeitart => (imFenster(ortszeit(t).minute, von, bis) ? "bereitschaft" : "arbeit");
  // Minutengrenzen; ein Wechsel kann nur an einer vollen Minute liegen.
  for (let t = beginn; t < ende; t = Math.min(ende, (Math.floor(t / MIN) + 1) * MIN)) {
    const a = schritt(t);
    if (art === null) art = a;
    else if (a !== art) {
      teile.push({ zeitart: art, beginn: start, ende: t });
      start = t;
      art = a;
    }
  }
  if (art !== null) teile.push({ zeitart: art, beginn: start, ende });
  return teile;
}

export interface Rechenoptionen {
  regel: ArbeitszeitRegelwerkWerte;
  dienstart: DienstartRegel | null;
  jugendlich: boolean;
  jetzt: number;
}

export function berechneDienst(abschnitte: RohAbschnitt[], o: Rechenoptionen): DienstErgebnis {
  const { regel, dienstart, jugendlich, jetzt } = o;
  const rund = (ms: number) => Math.round(ms / MIN);
  // Laufende Abschnitte enden fuer die Rechnung jetzt; ein laufender
  // Arbeitsabschnitt wird mit dem Bereitschaftsfenster angezeigt (siehe oben).
  const offen = abschnitte.find((a) => a.ende === null) ?? null;
  const geschlossen: RohAbschnitt[] = [];
  for (const a of abschnitte) {
    const ende = a.ende ?? Math.max(jetzt, a.beginn);
    if (a.ende === null && a.zeitart === "arbeit" && dienstart?.bereitschaftVon && dienstart.bereitschaftBis && ende > a.beginn) {
      geschlossen.push(...teileNachBereitschaft(a.beginn, ende, dienstart.bereitschaftVon, dienstart.bereitschaftBis));
    } else {
      geschlossen.push({ ...a, ende });
    }
  }
  let aktuelleZeitart: ArbeitszeitZeitart | null = null;
  if (offen) {
    aktuelleZeitart = offen.zeitart;
    if (offen.zeitart === "arbeit" && dienstart?.bereitschaftVon && dienstart.bereitschaftBis && imFenster(ortszeit(jetzt).minute, dienstart.bereitschaftVon, dienstart.bereitschaftBis)) {
      aktuelleZeitart = "bereitschaft";
    }
  }

  const startMin = Math.min(...geschlossen.map((a) => rund(a.beginn)));
  const endeMin = Math.max(...geschlossen.map((a) => rund(a.ende!)));
  const laenge = Math.max(0, endeMin - startMin);
  const belegung: (ArbeitszeitZeitart | null)[] = new Array(laenge).fill(null);
  for (const a of geschlossen) {
    const von = rund(a.beginn) - startMin;
    const bis = rund(a.ende!) - startMin;
    for (let i = von; i < bis; i++) {
      const vorher = belegung[i];
      if (vorher === null || STUFE[a.zeitart] > STUFE[vorher]) belegung[i] = a.zeitart;
    }
  }

  const rufIstArbeit = dienstart?.rufbereitschaftIstArbeitszeit === true;
  const istArbzg = (z: ArbeitszeitZeitart | null) =>
    z === "arbeit" || z === "bereitschaft" || z === "bereitschaft_einsatz" || z === "ruf_einsatz" || (z === "rufbereitschaft" && rufIstArbeit);
  const istVoll = (z: ArbeitszeitZeitart | null) => z === "arbeit" || z === "bereitschaft_einsatz" || z === "ruf_einsatz";

  const m = { arbzg: 0, vollarbeit: 0, pause: 0, bereitschaft: 0, rufbereitschaft: 0, nacht: 0, sonnFeiertag: 0 };
  const zuschlaege = new Map<ArbeitszeitZuschlagArt, number>();
  const arbzgJeDatum = new Map<string, number>();
  let arbzgErste: number | null = null;
  let arbzgLetzte: number | null = null;
  let jugendNacht = 0;

  // Pausenregel (§ 4 ArbZG): nur Pausen ab 15 Minuten zaehlen, und nicht
  // laenger als 6 Stunden am Stueck ohne Pause. Luecken ohne Abschnitt zaehlen
  // wie eine Pause gleicher Laenge -- wer nicht im Dienst ist, arbeitet nicht.
  let pausenAnrechenbar = 0;
  let strecke = 0;
  let laengsteStrecke = 0;
  let ruheBlock = 0;
  let ruheBlockIstPause = false;
  const ruheEnde = () => {
    if (ruheBlock >= 15) {
      if (ruheBlockIstPause) pausenAnrechenbar += ruheBlock;
      strecke = 0;
    }
    ruheBlock = 0;
    ruheBlockIstPause = false;
  };

  for (let i = 0; i < laenge; i++) {
    const z = belegung[i];
    const ms = (startMin + i) * MIN;
    if (istArbzg(z)) {
      ruheEnde();
      const ort = ortszeit(ms);
      m.arbzg++;
      strecke++;
      if (strecke > laengsteStrecke) laengsteStrecke = strecke;
      if (arbzgErste === null) arbzgErste = ms;
      arbzgLetzte = ms + MIN;
      arbzgJeDatum.set(ort.datum, (arbzgJeDatum.get(ort.datum) ?? 0) + 1);
      if (ort.minute >= 23 * 60 || ort.minute < 6 * 60) m.nacht++;
      if (jugendlich && (ort.minute >= 20 * 60 || ort.minute < 6 * 60)) jugendNacht++;
      const feiertag = feiertagName(ort.datum, regel.bundesland);
      if (ort.wochentag === 0 || feiertag) m.sonnFeiertag++;
      if (z === "bereitschaft" || (z === "rufbereitschaft" && rufIstArbeit)) m.bereitschaft++;
      if (istVoll(z)) {
        m.vollarbeit++;
        for (const zu of regel.zuschlaege) {
          if (!imFenster(ort.minute, zu.von, zu.bis)) continue;
          const passt =
            zu.art === "nacht" ||
            (zu.art === "samstag" && ort.wochentag === 6) ||
            (zu.art === "sonntag" && ort.wochentag === 0) ||
            (zu.art === "feiertag" && feiertag !== null);
          if (passt) zuschlaege.set(zu.art, (zuschlaege.get(zu.art) ?? 0) + 1);
        }
      }
    } else {
      if (z === "pause") {
        m.pause++;
        ruheBlockIstPause = true;
      }
      if (z === "rufbereitschaft") m.rufbereitschaft++;
      ruheBlock++;
    }
  }
  ruheEnde();

  const bereitschaftBewertet = Math.round((m.bereitschaft * regel.bereitschaftBewertungProzent) / 100);
  const rufbereitschaftBewertet = Math.round((m.rufbereitschaft * regel.rufbereitschaftBewertungProzent) / 100);
  const minuten: ArbeitszeitMinutenDto = {
    ...m,
    bereitschaftBewertet,
    rufbereitschaftBewertet,
    bewertet: m.vollarbeit + bereitschaftBewertet + rufbereitschaftBewertet,
  };

  const hinweise: LokalerHinweis[] = [];
  const std = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")} Std.`;
  const tarifErlaubtUeber10 = regel.ueber10StundenMitBereitschaft && !!regel.tarifGrundlage && m.bereitschaft > 0;
  if (jugendlich && m.arbzg > 8 * 60) {
    hinweise.push({ regel: "hoechstarbeitszeit", stufe: "verstoss", text: `${std(m.arbzg)} Arbeitszeit, für Jugendliche höchstens 8 Std.`, grundlage: "§ 8 JArbSchG" });
  } else if (m.arbzg > 10 * 60 && !tarifErlaubtUeber10) {
    hinweise.push({ regel: "hoechstarbeitszeit", stufe: "verstoss", text: `${std(m.arbzg)} Arbeitszeit, höchstens 10 Std. erlaubt`, grundlage: "§ 3 ArbZG" });
  } else if (m.arbzg > 24 * 60) {
    hinweise.push({ regel: "hoechstarbeitszeit", stufe: "verstoss", text: `${std(m.arbzg)} Arbeitszeit, mehr als 24 Std.`, grundlage: "§ 7 Abs. 1 ArbZG" });
  }

  const pflichtPause = jugendlich
    ? m.arbzg > 6 * 60 ? 60 : m.arbzg > 4.5 * 60 ? 30 : 0
    : m.arbzg > 9 * 60 ? 45 : m.arbzg > 6 * 60 ? 30 : 0;
  // Fuer einen noch laufenden Dienst keine Pausenmeldung: die Pause kann noch
  // kommen. Die Vorwarnung am Handy rechnet die Oberflaeche selbst.
  if (!offen && pflichtPause > 0 && pausenAnrechenbar < pflichtPause) {
    hinweise.push({
      regel: "pause",
      stufe: "verstoss",
      text: `${std(m.arbzg)} Arbeitszeit, ${pausenAnrechenbar} von ${pflichtPause} Min. Pause`,
      grundlage: jugendlich ? "§ 11 JArbSchG" : "§ 4 ArbZG",
    });
  }
  const maxStrecke = jugendlich ? 4.5 * 60 : 6 * 60;
  if (!offen && laengsteStrecke > maxStrecke) {
    hinweise.push({
      regel: "pause_strecke",
      stufe: "verstoss",
      text: `${std(laengsteStrecke)} am Stück ohne Pause`,
      grundlage: jugendlich ? "§ 11 JArbSchG" : "§ 4 ArbZG",
    });
  }
  if (jugendNacht > 0) {
    hinweise.push({ regel: "jugend_nacht", stufe: "verstoss", text: `${std(jugendNacht)} zwischen 20 und 6 Uhr`, grundlage: "§ 14 JArbSchG" });
  }
  if (offen && jetzt - offen.beginn > 16 * 3_600_000) {
    hinweise.push({ regel: "offen", stufe: "hinweis", text: "Läuft seit mehr als 16 Std., Ende vergessen?", grundlage: "Erfassung" });
  }

  const beginn = Math.min(...abschnitte.map((a) => a.beginn));
  return {
    beginn,
    ende: endeMin * MIN,
    datum: berlinDatum(beginn),
    arbzgBeginn: arbzgErste,
    arbzgEnde: arbzgLetzte,
    minuten,
    zuschlaege,
    arbzgJeDatum,
    aktuelleZeitart,
    hinweise,
  };
}

/**
 * Ruhezeit zwischen zwei Diensten (§ 5 ArbZG, § 13 JArbSchG). Gemessen von der
 * letzten bis zur ersten Minute mit ArbZG-Arbeitszeit -- Rufbereitschaft ohne
 * Einsatz unterbricht die Ruhezeit nicht.
 */
export function ruhezeitHinweis(
  vorherEnde: number,
  jetztBeginn: number,
  regel: ArbeitszeitRegelwerkWerte,
  jugendlich: boolean
): LokalerHinweis | null {
  const minuten = Math.round((jetztBeginn - vorherEnde) / MIN);
  const std = `${Math.floor(minuten / 60)}:${String(minuten % 60).padStart(2, "0")} Std.`;
  if (jugendlich) {
    return minuten < 12 * 60 ? { regel: "ruhezeit", stufe: "verstoss", text: `Ruhezeit ${std}, mindestens 12 Std.`, grundlage: "§ 13 JArbSchG" } : null;
  }
  if (minuten >= 11 * 60) return null;
  if (regel.ruhezeitVerkuerzung && minuten >= 10 * 60) {
    return {
      regel: "ruhezeit",
      stufe: "hinweis",
      text: `Ruhezeit ${std}: innerhalb von 4 Wochen durch eine Ruhezeit von mindestens 12 Std. ausgleichen`,
      grundlage: "§ 5 Abs. 2 ArbZG",
    };
  }
  return { regel: "ruhezeit", stufe: "verstoss", text: `Ruhezeit ${std}, mindestens ${regel.ruhezeitVerkuerzung ? 10 : 11} Std.`, grundlage: "§ 5 ArbZG" };
}

/** Montag der ISO-Woche eines Datums. */
export function wochenMontag(datum: string): string {
  const w = new Date(`${datum}T00:00:00Z`).getUTCDay();
  return tagePlus(datum, w === 0 ? -6 : 1 - w);
}
