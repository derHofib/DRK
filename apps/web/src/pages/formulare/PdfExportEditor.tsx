import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  alleBausteine,
  istEingabe,
  pdfBeschriftungZeigen,
  pdfFreiAusGestaltung,
  pdfGestaltungVorgabe,
  pdfIstFormblatt,
  pdfMitAnschriftfeld,
  pdfReihenfolge,
  pdfStartGestaltung,
  PDF_FELDSTIL_LABEL,
  PDF_LEERE_FELDER_LABEL,
  PDF_PLATZHALTER,
  PDF_PLATZHALTER_NAME,
  PDF_SCHRIFT_LABEL,
  PDF_START_LABEL,
  PDF_UEBERSCHRIFTEN_LABEL,
  type Baustein,
  type FormularDefinition,
  type FormularDetailDto,
  type PdfExportDto,
  type PdfFeldstil,
  type PdfGestaltung,
  type PdfLage,
  type PdfLeereFelder,
  type PdfLogoPosition,
  type PdfSchrift,
  type PdfStart,
  type PdfUeberschriften,
  type PdfZielgruppe,
  type ProtokollKurzDto,
  type TraegerDateiDto,
} from "@zimmerakte/shared";
import { api, type PdfExportSpeichernEingabe } from "../../api/client";
import { AngabenFeld, type Angabe } from "../../components/AngabenFeld";
import { KontextMenue, type KontextEintrag, type KontextPunkt } from "../../components/KontextMenue";
import {
  IAbbrechen,
  IEinstellungen,
  IErfolg,
  IFehler,
  IInfo,
  IMehrAktionen,
  IMerken,
  IRueckgaengig,
  ISichtbar,
  ISpeichern,
  ITag,
  IVerborgen,
  IVerschiebenHoch,
  IVerschiebenRunter,
  IWiederholen,
  IZurueck,
} from "../../components/icons";
import { formatDatum } from "../../format";
import { Modal } from "../../components/Modal";
import { PdfBlatt } from "./PdfBlatt";
import { PdfDesigner } from "./PdfDesigner";

/**
 * PDF gestalten als EIN Bildschirm (Konzept formular-editor-neu, Abschnitt 4):
 * oben Geführt / Frei gestalten, darunter
 *  - Geführt: links Vorlage und „Was steht auf dem Blatt“, in der Mitte das
 *    echte, anklickbare Blatt, rechts nur die Einstellungen des gewählten
 *    Bereichs (nichts gewählt: Schrift, Farbe, Darstellung);
 *  - Frei: der Designer im selben Rahmen statt als Fenster darüber.
 * Gespeichert wird wie bisher jede Änderung als neue Version.
 */

type VorschauDaten = "beispiel" | "echt";
const SCHMAL = "(max-width: 900px)";
type Stand = PdfExportSpeichernEingabe;

/** Bereiche, deren Text man per Auge leert und wiederherstellt. */
const TEXTBEREICH: Record<string, keyof PdfGestaltung> = {
  rechtsoben: "textRechts",
  ruecksende: "ruecksendezeile",
  datum: "datumszeile",
  infospalte: "infospalte",
  titel: "titel",
  untertitel: "unterTitel",
  anrede: "anrede",
  einleitung: "einleitung",
  gruss: "gruss",
};

interface BereichZeile {
  id: string;
  name: string;
  an: boolean;
  /** Feldzeile: Beschriftung gezeigt? (Schildchen-Knopf) */
  beschriftung?: boolean;
  tief?: boolean;
  abschnitt?: boolean;
  /** Grund, warum das Auge gesperrt ist. */
  gesperrt?: string;
  intern?: boolean;
}

export function vorgabeFuer(g: PdfGestaltung): PdfGestaltung {
  return pdfIstFormblatt(g) ? pdfStartGestaltung("formblatt") : pdfGestaltungVorgabe(g.vorlage);
}

function startVon(g: PdfGestaltung): PdfStart {
  return g.vorlage === "frei" ? "frei" : pdfIstFormblatt(g) ? "formblatt" : g.vorlage;
}

export function PdfExportEditor({
  formular,
  definition,
  exp,
  onZurueck,
  onGespeichert,
}: {
  formular: FormularDetailDto;
  definition: FormularDefinition;
  exp: PdfExportDto;
  onZurueck: () => void;
  onGespeichert: (e: PdfExportDto) => void;
}) {
  const ausgang = useMemo<Stand>(() => ({ name: exp.name, zielgruppe: exp.zielgruppe, logoId: exp.logoId, gestaltung: exp.gestaltung }), [exp]);
  const [stand, setStandRoh] = useState<Stand>(ausgang);
  const [version, setVersion] = useState(exp.versionNummer);
  const [gespeichert, setGespeichert] = useState(ausgang);
  const [fehler, setFehler] = useState<string | null>(null);
  const [erfolg, setErfolg] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);
  const [startvorlageName, setStartvorlageName] = useState<string | null>(null);
  const [logos, setLogos] = useState<TraegerDateiDto[]>([]);
  const [daten, setDaten] = useState<VorschauDaten>("beispiel");
  const [protokolle, setProtokolle] = useState<ProtokollKurzDto[]>([]);
  const [protokollId, setProtokollId] = useState("");
  const [empfaenger, setEmpfaenger] = useState("Bezirksamt Beispiel\nTeilhabefachdienst\nMusterstraße 1\n10000 Berlin");
  const [pdf, setPdf] = useState<Blob | null>(null);
  const [lagen, setLagen] = useState<PdfLage[]>([]);
  const [seiten, setSeiten] = useState(0);
  const [vorschauFehler, setVorschauFehler] = useState<string | null>(null);
  const [vorschauLaeuft, setVorschauLaeuft] = useState(false);
  const [gewaehlt, setGewaehlt] = useState<string | null>(null);
  const [bogen, setBogen] = useState(false);
  const [menue, setMenue] = useState<{ punkt: KontextPunkt; bereich: string } | null>(null);
  const [freiFrage, setFreiFrage] = useState(false);
  // Am Handy ist die rechte Spalte ein Bogen von unten. Er haengt dann am
  // <body>: im Inhaltsbereich laege er unter der Tab-Leiste (eigener
  // Stapelkontext), egal welcher z-index.
  const [schmal, setSchmal] = useState(() => window.matchMedia(SCHMAL).matches);
  useEffect(() => {
    const m = window.matchMedia(SCHMAL);
    const f = () => setSchmal(m.matches);
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, []);
  // Der Designer haelt seinen Stand selbst; nach Verwerfen/Rueckgaengig von
  // aussen beginnt er mit diesem Schluessel neu.
  const [designerNr, setDesignerNr] = useState(0);
  // Was ein Auge ausgeschaltet hat, kommt beim Einschalten genau so wieder.
  const merker = useRef<Record<string, Partial<Stand & PdfGestaltung>>>({});
  // Letzte geführte Vorlage: "Frei" → "Geführt" kehrt dorthin zurück.
  const letzteGefuehrt = useRef<PdfGestaltung | null>(exp.gestaltung.vorlage === "frei" ? null : exp.gestaltung);

  // --- Verlauf (Rückgängig) ---------------------------------------------------
  // Tippen in einem Feld zählt als EIN Schritt, solange es dasselbe Feld ist
  // und keine Pause über 1,5 s entsteht -- sonst wäre jeder Buchstabe einer.
  const standRef = useRef(stand);
  standRef.current = stand;
  const verlauf = useRef<{ zurueck: Stand[]; vor: Stand[]; gruppe: string | null; zeit: number }>({ zurueck: [], vor: [], gruppe: null, zeit: 0 });
  const [, setVerlaufStand] = useState(0);
  const setStand = useCallback((neu: Stand | ((s: Stand) => Stand), gruppe: string | null = null) => {
    const alt = standRef.current;
    const n = typeof neu === "function" ? neu(alt) : neu;
    if (JSON.stringify(n) === JSON.stringify(alt)) return;
    const v = verlauf.current;
    const jetzt = Date.now();
    const zusammen = gruppe !== null && v.gruppe === gruppe && jetzt - v.zeit < 1500;
    verlauf.current = { zurueck: zusammen ? v.zurueck : [...v.zurueck, alt].slice(-100), vor: [], gruppe, zeit: jetzt };
    standRef.current = n;
    setStandRoh(n);
    setErfolg(null);
    setVerlaufStand((x) => x + 1);
  }, []);
  const rueckgaengig = useCallback(() => {
    const v = verlauf.current;
    const vorher = v.zurueck[v.zurueck.length - 1];
    if (!vorher) return;
    verlauf.current = { zurueck: v.zurueck.slice(0, -1), vor: [...v.vor, standRef.current], gruppe: null, zeit: 0 };
    standRef.current = vorher;
    setStandRoh(vorher);
    setVerlaufStand((x) => x + 1);
  }, []);
  const wiederholen = useCallback(() => {
    const v = verlauf.current;
    const nach = v.vor[v.vor.length - 1];
    if (!nach) return;
    verlauf.current = { zurueck: [...v.zurueck, standRef.current], vor: v.vor.slice(0, -1), gruppe: null, zeit: 0 };
    standRef.current = nach;
    setStandRoh(nach);
    setVerlaufStand((x) => x + 1);
  }, []);

  const g = stand.gestaltung;
  const istFrei = g.vorlage === "frei";
  const brief = g.vorlage === "brief";
  const geaendert = JSON.stringify(stand) !== JSON.stringify(gespeichert);
  const setG = useCallback((teil: Partial<PdfGestaltung>, gruppe: string | null = null) => setStand((s) => ({ ...s, gestaltung: { ...s.gestaltung, ...teil } }), gruppe), [setStand]);

  useEffect(() => {
    if (!istFrei) letzteGefuehrt.current = g;
  }, [g, istFrei]);

  useEffect(() => {
    api.traegerDateien().then(setLogos).catch(() => undefined);
    api
      .protokolle()
      .then((l) => setProtokolle(l.filter((p) => p.formularId === formular.id && p.abgeschlossen)))
      .catch(() => undefined);
  }, [formular.id]);

  // ⌘Z ausserhalb von Textfeldern: dort gehört die Taste dem Feld selbst.
  useEffect(() => {
    if (istFrei) return;
    function taste(e: KeyboardEvent) {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable='true']")) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) wiederholen();
        else rueckgaengig();
      } else if (e.key === "Escape" && gewaehlt) {
        setGewaehlt(null);
        setBogen(false);
      }
    }
    window.addEventListener("keydown", taste);
    return () => window.removeEventListener("keydown", taste);
  }, [istFrei, rueckgaengig, wiederholen, gewaehlt]);

  // Vorschau und Lagen: dieselbe Rendermaschine wie der echte Export,
  // verzögert, damit nicht jeder Tastendruck zwei PDFs anfordert.
  useEffect(() => {
    if (istFrei) return;
    const t = window.setTimeout(async () => {
      setVorschauLaeuft(true);
      const eingabe = {
        ...stand,
        protokollId: daten === "echt" && protokollId ? protokollId : null,
        empfaenger: pdfMitAnschriftfeld(stand.gestaltung) ? empfaenger : null,
      };
      try {
        const [blob, bericht] = await Promise.all([api.pdfExportVorschau(formular.id, eingabe), api.pdfExportPruefen(formular.id, { ...eingabe, laengste: false })]);
        setPdf(blob);
        setLagen(bericht.lagen);
        setSeiten(bericht.seiten);
        setVorschauFehler(null);
      } catch (e) {
        setVorschauFehler((e as Error).message);
      } finally {
        setVorschauLaeuft(false);
      }
    }, 500);
    return () => window.clearTimeout(t);
  }, [formular.id, stand, daten, protokollId, empfaenger, istFrei]);

  async function speichern() {
    setSpeichert(true);
    setFehler(null);
    try {
      const neu = await api.pdfExportSpeichern(exp.id, stand);
      const neuStand = { name: neu.name, zielgruppe: neu.zielgruppe, logoId: neu.logoId, gestaltung: neu.gestaltung };
      standRef.current = neuStand;
      setStandRoh(neuStand);
      setGespeichert(neuStand);
      setVersion(neu.versionNummer);
      onGespeichert(neu);
      setErfolg(`Als Version ${neu.versionNummer} gespeichert. Ab jetzt erzeugte PDFs sehen so aus.`);
    } catch (e) {
      setFehler((e as Error).message);
    } finally {
      setSpeichert(false);
    }
  }

  // --- Bausteine des Formulars ------------------------------------------------

  // Unterschriften stehen in der Feldauswahl mit drin: der Server wählt sie
  // über dieselbe Liste ab (pdfBloecke).
  const auswaehlbar = useMemo(
    () => alleBausteine(definition).filter((b) => istEingabe(b) || b.typ === "anzeige" || b.typ === "berechnung" || b.typ === "unterschriften"),
    [definition]
  );
  const auswahlSchluessel = useMemo(() => new Set(auswaehlbar.map((b) => b.schluessel)), [auswaehlbar]);
  const bausteinMap = useMemo(() => new Map(alleBausteine(definition).map((b) => [b.schluessel, b])), [definition]);
  const oben = useMemo(() => pdfReihenfolge(definition.bausteine, g.reihenfolge), [definition, g.reihenfolge]);
  const obereAbschnitte = useMemo(() => oben.filter((b) => b.typ === "abschnitt").map((b) => b.schluessel), [oben]);

  const angaben = useMemo<Angabe[]>(
    () => [
      ...PDF_PLATZHALTER.map((p) => ({ schluessel: p.schluessel, gruppe: p.gruppe, name: PDF_PLATZHALTER_NAME[p.schluessel] ?? p.schluessel, beispiel: p.beispiel })),
      ...auswaehlbar
        .filter((b) => b.typ !== "unterschriften")
        .map((b) => ({ schluessel: `feld.${b.schluessel}`, gruppe: `Formular ${formular.name}`, name: b.beschriftung || b.schluessel, beispiel: "Wert aus dem Protokoll" })),
    ],
    [auswaehlbar, formular.name]
  );

  const imPdf = (schluessel: string) => g.felder === "alle" || g.felder.includes(schluessel);
  const feldImPdfSetzen = (schluesselListe: string[], an: boolean) => {
    const aktuell = g.felder === "alle" ? auswaehlbar.map((b) => b.schluessel) : g.felder;
    const weg = new Set(schluesselListe);
    const neu = an ? [...new Set([...aktuell, ...schluesselListe])] : aktuell.filter((k) => !weg.has(k));
    // Wieder alle drin: zurück zu "alle", damit künftige Felder auch erscheinen.
    const alle = auswaehlbar.every((b) => neu.includes(b.schluessel));
    setG({ felder: alle ? "alle" : auswaehlbar.map((b) => b.schluessel).filter((k) => neu.includes(k)) });
  };
  const beschriftungSetzen = (b: Baustein, an: boolean) => {
    const rest = { ...g.beschriftungen };
    delete rest[b.schluessel];
    const ausFormular = pdfBeschriftungZeigen({ ...g, beschriftungen: {} }, b);
    // Nur speichern, was vom Formular abweicht -- sonst käme eine spätere
    // Änderung am Formular in diesem Export still nicht mehr an.
    setG({ beschriftungen: an === ausFormular ? rest : { ...rest, [b.schluessel]: an } });
  };
  const verschieben = (schluessel: string, um: -1 | 1) => {
    const l = [...obereAbschnitte];
    const i = l.indexOf(schluessel);
    const j = i + um;
    if (i < 0 || j < 0 || j >= l.length) return;
    [l[i], l[j]] = [l[j], l[i]];
    const formularReihe = definition.bausteine.filter((b) => b.typ === "abschnitt").map((b) => b.schluessel);
    setG({ reihenfolge: l.join() === formularReihe.join() ? [] : l });
  };

  // --- Bereiche ("Was steht auf dem Blatt") -----------------------------------

  const vorgabe = vorgabeFuer(g);
  const textAn = (k: keyof PdfGestaltung) => String(g[k] ?? "").trim() !== "";
  const kopfAn = !!stand.logoId || g.textNebenLogo.trim() !== "";

  const bereiche = useMemo<BereichZeile[]>(() => {
    const l: BereichZeile[] = [{ id: "kopf", name: "Kopf und Logo", an: kopfAn }];
    if (!brief) l.push({ id: "rechtsoben", name: "Block rechts oben", an: textAn("textRechts") });
    if (brief) {
      l.push({ id: "ruecksende", name: "Rücksendezeile", an: textAn("ruecksendezeile") });
      l.push({ id: "anschrift", name: "Anschriftfeld", an: g.anschriftfeld });
      l.push({ id: "infospalte", name: "Infospalte", an: textAn("infospalte") });
      l.push({ id: "datum", name: "Datum", an: textAn("datumszeile") });
    }
    l.push({ id: "titel", name: brief ? "Betreff" : "Überschrift", an: textAn("titel") });
    l.push({ id: "untertitel", name: "Zeile darunter", an: textAn("unterTitel") });
    if (brief || textAn("anrede")) l.push({ id: "anrede", name: "Anrede", an: textAn("anrede") });
    if (brief || textAn("einleitung")) l.push({ id: "einleitung", name: "Einleitung", an: textAn("einleitung") });
    const lauf = (liste: Baustein[], tief: boolean) => {
      for (const b of liste) {
        if (b.typ === "abschnitt") {
          const vorher = l.length;
          lauf(b.kinder, true);
          if (l.length > vorher) l.splice(vorher, 0, { id: `abschnitt:${b.schluessel}`, name: b.beschriftung, an: pdfBeschriftungZeigen(g, b), abschnitt: true });
          continue;
        }
        if (!auswahlSchluessel.has(b.schluessel)) continue;
        const intern = "intern" in b && !!b.intern;
        const gesperrt = intern && stand.zielgruppe === "extern" ? "Felder „nur intern“ fehlen in externen Exporten immer." : undefined;
        l.push({ id: `feld:${b.schluessel}`, name: b.beschriftung || b.schluessel, an: !gesperrt && imPdf(b.schluessel), beschriftung: pdfBeschriftungZeigen(g, b), tief, gesperrt, intern });
      }
    };
    lauf(oben, false);
    if (brief || textAn("gruss")) l.push({ id: "gruss", name: "Gruß", an: textAn("gruss") });
    if (brief || g.unterschrift !== "keine") l.push({ id: "unterschrift", name: "Unterschrift", an: g.unterschrift !== "keine" });
    l.push({ id: "fuss", name: "Fußzeile und Seitenzahl", an: textAn("fusszeileLinks") || textAn("fusszeileRechts") });
    return l;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g, stand.logoId, stand.zielgruppe, oben, auswahlSchluessel, brief, kopfAn]);

  const bereichName = useCallback(
    (id: string) => {
      const z = bereiche.find((x) => x.id === id);
      if (z) return id.startsWith("abschnitt:") ? `Überschrift „${z.name}“` : id.startsWith("feld:") ? `Feld „${z.name}“` : z.name;
      return id;
    },
    [bereiche]
  );

  /** Auge: Bereich an- oder ausschalten. */
  function schalten(id: string, an: boolean) {
    const z = bereiche.find((x) => x.id === id);
    if (!z || z.gesperrt) return;
    if (id.startsWith("feld:")) return feldImPdfSetzen([id.slice(5)], an);
    if (id.startsWith("abschnitt:")) {
      const b = bausteinMap.get(id.slice(10));
      if (b) beschriftungSetzen(b, an);
      return;
    }
    const m = merker.current;
    if (id === "kopf") {
      if (!an) {
        m.kopf = { logoId: stand.logoId, textNebenLogo: g.textNebenLogo };
        setStand((s) => ({ ...s, logoId: null, gestaltung: { ...s.gestaltung, textNebenLogo: "" } }));
      } else {
        const alt = m.kopf;
        const logoId = alt?.logoId ?? logos[0]?.id ?? null;
        const text = alt?.textNebenLogo || vorgabe.textNebenLogo || (logoId ? "" : "**{traeger.name}**");
        setStand((s) => ({ ...s, logoId, gestaltung: { ...s.gestaltung, textNebenLogo: text } }));
      }
      return;
    }
    if (id === "anschrift") return setG({ anschriftfeld: an });
    if (id === "unterschrift") {
      if (!an) m.unterschrift = { unterschrift: g.unterschrift };
      return setG({ unterschrift: an ? (m.unterschrift?.unterschrift ?? (vorgabe.unterschrift !== "keine" ? vorgabe.unterschrift : "name")) : "keine" });
    }
    if (id === "fuss") {
      if (!an) {
        m.fuss = { fusszeileLinks: g.fusszeileLinks, fusszeileRechts: g.fusszeileRechts };
        return setG({ fusszeileLinks: "", fusszeileRechts: "" });
      }
      return setG({ fusszeileLinks: m.fuss?.fusszeileLinks || vorgabe.fusszeileLinks, fusszeileRechts: m.fuss?.fusszeileRechts || vorgabe.fusszeileRechts || "Seite {seite} von {seiten}" });
    }
    const k = TEXTBEREICH[id];
    if (!k) return;
    if (!an) {
      m[id] = { [k]: g[k] } as Partial<PdfGestaltung>;
      return setG({ [k]: "" } as Partial<PdfGestaltung>);
    }
    const zurueck = (m[id]?.[k] as string | undefined) || (vorgabe[k] as string);
    if (zurueck) setG({ [k]: zurueck } as Partial<PdfGestaltung>);
    // Ohne Vorgabe (z. B. Einleitung): Bereich wählen, damit man gleich tippen kann.
    else waehlen(id);
  }

  function waehlen(id: string | null) {
    setGewaehlt(id);
    setBogen(id !== null);
  }

  // --- Vorlage und Modus ------------------------------------------------------

  function vorlageWaehlen(start: Exclude<PdfStart, "frei">) {
    if (start === startVon(g)) return;
    const neu = pdfStartGestaltung(start);
    const formblattWechsel = start === "formblatt" || pdfIstFormblatt(g);
    // Kopf und Texte der neuen Vorlage; was das Formular betrifft (Felder,
    // Beschriftungen, Reihenfolge) und die Farbe bleiben.
    setG({
      ...neu,
      felder: g.felder,
      farbe: g.farbe,
      beschriftungen: g.beschriftungen,
      reihenfolge: g.reihenfolge,
      frei: g.frei,
      ...(formblattWechsel ? {} : { feldstil: g.feldstil, ueberschriften: g.ueberschriften, jaNein: g.jaNein }),
    });
  }

  function modus(frei: boolean) {
    if (frei === istFrei) return;
    if (!frei) {
      const zurueck = letzteGefuehrt.current ?? pdfGestaltungVorgabe("akte");
      setG({ ...zurueck, vorlage: zurueck.vorlage === "frei" ? "akte" : zurueck.vorlage, frei: g.frei });
      return;
    }
    // Schon einmal frei gestaltet: fragen, ob das bleibt oder neu zerlegt wird.
    if (g.frei.erste.length > 0) return setFreiFrage(true);
    setG({ vorlage: "frei", frei: pdfFreiAusGestaltung(g) });
  }

  // --- Menü (Rechtsklick, „⋯“) ------------------------------------------------

  function menueEintraege(id: string): KontextEintrag[] {
    const z = bereiche.find((x) => x.id === id);
    if (!z) return [];
    const l: KontextEintrag[] = [
      {
        label: z.an ? (z.abschnitt ? "Überschrift ausblenden" : "Ausblenden") : z.abschnitt ? "Überschrift anzeigen" : "Anzeigen",
        icon: z.an ? <IVerborgen /> : <ISichtbar />,
        gesperrt: z.gesperrt,
        aktion: () => schalten(id, !z.an),
      },
    ];
    const b = id.startsWith("feld:") ? bausteinMap.get(id.slice(5)) : undefined;
    if (b) l.push({ label: "Beschriftung anzeigen", icon: <ITag />, an: z.beschriftung, aktion: () => beschriftungSetzen(b, !z.beschriftung) });
    const k = id.startsWith("abschnitt:") ? id.slice(10) : null;
    if (k && obereAbschnitte.includes(k)) {
      const i = obereAbschnitte.indexOf(k);
      l.push("trenner");
      l.push({ label: "Nach oben", icon: <IVerschiebenHoch />, gesperrt: i === 0 ? "Steht schon oben." : undefined, aktion: () => verschieben(k, -1) });
      l.push({ label: "Nach unten", icon: <IVerschiebenRunter />, gesperrt: i === obereAbschnitte.length - 1 ? "Steht schon unten." : undefined, aktion: () => verschieben(k, 1) });
    }
    if (k) {
      const kinder = kinderFelder(bausteinMap.get(k));
      const alleDrin = kinder.every(imPdf);
      l.push({ label: alleDrin ? "Ganzen Abschnitt aus dem PDF nehmen" : "Ganzen Abschnitt zeigen", aktion: () => feldImPdfSetzen(kinder, !alleDrin) });
    }
    l.push("trenner");
    l.push({ label: "Einstellungen", icon: <IEinstellungen />, aktion: () => waehlen(id) });
    return l;
  }

  function kinderFelder(b: Baustein | undefined): string[] {
    if (!b || b.typ !== "abschnitt") return [];
    return alleBausteine({ bausteine: b.kinder }).filter((x) => auswahlSchluessel.has(x.schluessel)).map((x) => x.schluessel);
  }

  function menueAuf(id: string, e: MouseEvent) {
    setMenue({ punkt: { x: e.clientX, y: e.clientY }, bereich: id });
  }

  const gewaehltZeile = bereiche.find((x) => x.id === gewaehlt) ?? null;
  const verborgen = useMemo(() => new Set(bereiche.filter((b) => b.abschnitt && !b.an).map((b) => b.id)), [bereiche]);

  const leiste = gewaehltZeile && (
    <div className="zv-pb-leiste-innen" role="toolbar" aria-label={`Aktionen für ${bereichName(gewaehltZeile.id)}`}>
      <span className="zv-pb-leiste-name">{bereichName(gewaehltZeile.id)}</span>
      <button
        type="button"
        className="zv-icon-btn"
        aria-label={gewaehltZeile.an ? "Ausblenden" : "Anzeigen"}
        title={gewaehltZeile.an ? "Ausblenden" : "Anzeigen"}
        disabled={!!gewaehltZeile.gesperrt}
        onClick={() => schalten(gewaehltZeile.id, !gewaehltZeile.an)}
      >
        {gewaehltZeile.an ? <ISichtbar /> : <IVerborgen />}
      </button>
      {gewaehltZeile.abschnitt && obereAbschnitte.includes(gewaehltZeile.id.slice(10)) && (
        <>
          <button type="button" className="zv-icon-btn" aria-label="Nach oben" title="Nach oben" disabled={obereAbschnitte[0] === gewaehltZeile.id.slice(10)} onClick={() => verschieben(gewaehltZeile.id.slice(10), -1)}>
            <IVerschiebenHoch />
          </button>
          <button type="button" className="zv-icon-btn" aria-label="Nach unten" title="Nach unten" disabled={obereAbschnitte[obereAbschnitte.length - 1] === gewaehltZeile.id.slice(10)} onClick={() => verschieben(gewaehltZeile.id.slice(10), 1)}>
            <IVerschiebenRunter />
          </button>
        </>
      )}
      <button
        type="button"
        className="zv-icon-btn"
        aria-label="Weitere Aktionen"
        title="Weitere Aktionen"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setMenue({ punkt: { x: r.left, y: r.bottom + 4 }, bereich: gewaehltZeile.id });
        }}
      >
        <IMehrAktionen />
      </button>
    </div>
  );

  const rechts = (
          <aside className={`zv-fo-karte zv-pg-rechts${bogen ? " offen" : ""}`} aria-label="Einstellungen">
            <div className="zv-pg-rechts-kopf">
              <h3>{gewaehltZeile ? bereichName(gewaehltZeile.id) : "Ganzes Blatt"}</h3>
              {gewaehltZeile && (
                <button type="button" className="zv-link-btn zv-pg-zum-blatt" onClick={() => setGewaehlt(null)}>
                  Ganzes Blatt
                </button>
              )}
              <button type="button" className="zv-icon-btn zv-pg-bogen-zu" aria-label="Einstellungen schließen" onClick={() => setBogen(false)}>
                <IAbbrechen />
              </button>
            </div>
            <BereichEinstellungen
              id={gewaehlt}
              zeile={gewaehltZeile}
              stand={stand}
              setStand={setStand}
              setG={setG}
              logos={logos}
              angaben={angaben}
              baustein={gewaehlt?.startsWith("feld:") ? bausteinMap.get(gewaehlt.slice(5)) : gewaehlt?.startsWith("abschnitt:") ? bausteinMap.get(gewaehlt.slice(10)) : undefined}
              schalten={schalten}
              beschriftungSetzen={beschriftungSetzen}
              feldImPdfSetzen={feldImPdfSetzen}
              kinderFelder={kinderFelder}
              imPdf={imPdf}
              auswaehlbar={auswaehlbar}
              empfaenger={empfaenger}
              setEmpfaenger={setEmpfaenger}
            />
          </aside>
  );

  return (
    <div className="zv-pe-editor">
      <div className="zv-pe-editor-kopf">
        <div>
          <button type="button" className="zv-link-btn" onClick={onZurueck}>
            <IZurueck />
            {formular.name} › PDF-Exporte
          </button>
          <div className="zv-pe-pills">
            <strong className="zv-pg-exportname">{stand.name || "Ohne Namen"}</strong>
            <span className={stand.zielgruppe === "extern" ? "zv-pill zv-pill-frist" : "zv-pill"}>{stand.zielgruppe}</span>
            <span className="zv-pill zv-pill-ok">
              Version {version}
              {exp.anzahlErzeugt > 0 ? " · in Benutzung" : ""}
            </span>
            {geaendert && <span className="zv-pill zv-pill-frist">ungespeicherte Änderungen</span>}
          </div>
        </div>
        <div className="zv-segmented zv-pg-modus" role="group" aria-label="Art der Gestaltung">
          <button type="button" className={!istFrei ? "active" : ""} aria-pressed={!istFrei} onClick={() => modus(false)}>
            Geführt
          </button>
          <button type="button" className={istFrei ? "active" : ""} aria-pressed={istFrei} onClick={() => modus(true)}>
            Frei gestalten
          </button>
        </div>
        <div className="zv-aktionen-reihe">
          {!istFrei && (
            <>
              <button type="button" className="zv-icon-btn" title="Rückgängig (⌘Z)" aria-label="Rückgängig" disabled={verlauf.current.zurueck.length === 0} onClick={rueckgaengig}>
                <IRueckgaengig />
              </button>
              <button type="button" className="zv-icon-btn" title="Wiederholen (⇧⌘Z)" aria-label="Wiederholen" disabled={verlauf.current.vor.length === 0} onClick={wiederholen}>
                <IWiederholen />
              </button>
            </>
          )}
          {/* Gemerkt wird der GESPEICHERTE Stand (der Server liest die Version) --
              deshalb erst nach dem Speichern, sonst landete etwas anderes in der Vorlage, als man sieht. */}
          <button
            type="button"
            className="zv-icon-btn"
            aria-label="Als Startvorlage merken"
            title={geaendert ? "Erst speichern, dann als Startvorlage merken." : "Als Startvorlage merken: Kopf, Logo, Infospalte, Fuß, Schrift und Farbe für neue Exporte anderer Formulare."}
            disabled={geaendert}
            onClick={() => setStartvorlageName(stand.name)}
          >
            <IMerken />
          </button>
          <button type="button" className="zv-btn zv-btn-still" disabled={!geaendert} onClick={() => (setStand(gespeichert), setDesignerNr((n) => n + 1))}>
            Verwerfen
          </button>
          <button type="button" className="zv-btn" disabled={!geaendert || speichert || !stand.name.trim()} onClick={speichern}>
            <ISpeichern />
            {speichert ? "Speichert…" : `Als Version ${version + 1} speichern`}
          </button>
        </div>
      </div>
      {startvorlageName !== null && (
        <StartvorlageMerken
          exportId={exp.id}
          vorschlag={startvorlageName}
          onClose={() => setStartvorlageName(null)}
          onGemerkt={(n) => {
            setStartvorlageName(null);
            setErfolg(`Als Startvorlage „${n}“ gemerkt. Sie steht bei „Neuer PDF-Export“ in jedem Formular zur Wahl.`);
          }}
        />
      )}
      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler">
          <IFehler />
          {fehler}
        </div>
      )}
      {erfolg && !geaendert && (
        <div className="zv-hinweis zv-hinweis-erfolg">
          <IErfolg />
          {erfolg}
        </div>
      )}
      {freiFrage && (
        <div className="zv-pe-frei-frage" role="group" aria-label="Womit soll das freie Gestalten beginnen?">
          <strong>Womit soll das freie Gestalten beginnen?</strong>
          <button
            type="button"
            className="zv-btn"
            onClick={() => {
              setG({ vorlage: "frei" });
              setFreiFrage(false);
            }}
          >
            Mit der früheren freien Gestaltung
          </button>
          <button
            type="button"
            className="zv-btn zv-btn-still"
            onClick={() => {
              setG({ vorlage: "frei", frei: pdfFreiAusGestaltung(g) });
              setFreiFrage(false);
            }}
          >
            Aus der geführten Gestaltung neu zerlegen
          </button>
          <button type="button" className="zv-link-btn" onClick={() => setFreiFrage(false)}>
            Abbrechen
          </button>
        </div>
      )}

      {istFrei ? (
        <>
          <p className="zv-pe-designer-schmal zv-hinweis zv-hinweis-info">
            <IInfo />
            Frei gestalten braucht mindestens 1200 px Breite. Am Handy oder Tablet bitte „Geführt“ wählen oder am Rechner weiterarbeiten.
          </p>
          <div className="zv-pe-designer-knopf zv-pg-frei">
            <PdfDesigner
              key={designerNr}
              formularId={formular.id}
              formularName={formular.name}
              exportName={stand.name}
              definition={definition}
              gestaltung={g}
              zielgruppe={stand.zielgruppe}
              logoId={stand.logoId}
              eingebettet
              onAendern={(frei) => setG({ frei }, "frei")}
              onUebernehmen={() => undefined}
              onSchliessen={() => undefined}
            />
          </div>
        </>
      ) : (
        <div className="zv-pg">
          <aside className="zv-fo-karte zv-pg-links" aria-label="Vorlage und Bereiche">
            <div className="zv-gruppenlabel">Vorlage</div>
            <div className="zv-pg-vorlagen" role="group" aria-label="Vorlage">
              {(["akte", "brief", "formblatt"] as const).map((v) => (
                <button key={v} type="button" className={`zv-pg-vorlage${startVon(g) === v ? " active" : ""}`} aria-pressed={startVon(g) === v} onClick={() => vorlageWaehlen(v)}>
                  <ExportSkizze g={pdfStartGestaltung(v)} />
                  <span>{PDF_START_LABEL[v].titel}</span>
                </button>
              ))}
            </div>
            <div className="zv-gruppenlabel">Was steht auf dem Blatt</div>
            <ul className="zv-pg-bereiche">
              {bereiche.map((z) => {
                const b = z.id.startsWith("feld:") ? bausteinMap.get(z.id.slice(5)) : undefined;
                return (
                  <li
                    key={z.id}
                    className={`zv-pg-bereich${z.tief ? " tief" : ""}${z.abschnitt ? " abschnitt" : ""}${z.an ? "" : " aus"}${gewaehlt === z.id ? " gewaehlt" : ""}`}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setGewaehlt(z.id);
                      menueAuf(z.id, e);
                    }}
                  >
                    <button type="button" className="zv-pg-bereich-name" aria-pressed={gewaehlt === z.id} onClick={() => waehlen(gewaehlt === z.id ? null : z.id)}>
                      {z.name}
                      {z.abschnitt && <span className="zv-sub-inline"> Überschrift</span>}
                      {z.intern && <span className="zv-pill">nur intern</span>}
                    </button>
                    {b && b.typ !== "unterschriften" && (
                      <button
                        type="button"
                        className={`zv-icon-btn zv-pg-schild${z.beschriftung ? "" : " aus"}`}
                        aria-pressed={z.beschriftung}
                        aria-label={`Beschriftung von ${z.name} ${z.beschriftung ? "ausblenden" : "anzeigen"}`}
                        title={z.beschriftung ? "Beschriftung ausblenden" : "Beschriftung anzeigen"}
                        disabled={!z.an}
                        onClick={() => beschriftungSetzen(b, !z.beschriftung)}
                      >
                        <ITag />
                      </button>
                    )}
                    <button
                      type="button"
                      className="zv-icon-btn zv-pg-auge"
                      aria-pressed={z.an}
                      aria-label={`${z.abschnitt ? `Überschrift ${z.name}` : z.name} ${z.an ? "ausblenden" : "anzeigen"}`}
                      title={z.gesperrt ?? (z.an ? "Ausblenden" : "Anzeigen")}
                      disabled={!!z.gesperrt}
                      onClick={() => schalten(z.id, !z.an)}
                    >
                      {z.an ? <ISichtbar /> : <IVerborgen />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </aside>

          <div className="zv-pg-mitte">
            <div className="zv-pe-vorschau-leiste">
              <div className="zv-segmented" role="group" aria-label="Daten der Vorschau">
                <button type="button" className={daten === "beispiel" ? "active" : ""} onClick={() => setDaten("beispiel")}>
                  Beispieldaten
                </button>
                <button type="button" className={daten === "echt" ? "active" : ""} disabled={protokolle.length === 0} onClick={() => setDaten("echt")}>
                  Echtes Protokoll
                </button>
              </div>
              {daten === "echt" && (
                <select aria-label="Protokoll" value={protokollId} onChange={(e) => setProtokollId(e.target.value)}>
                  <option value="">Protokoll wählen …</option>
                  {protokolle.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.klientName} · {formatDatum(p.bezugsdatum)}
                    </option>
                  ))}
                </select>
              )}
              <button type="button" className="zv-btn zv-btn-still zv-btn-klein zv-pg-ganz" onClick={() => (setGewaehlt(null), setBogen(true))}>
                <IEinstellungen />
                Schrift und Darstellung
              </button>
              <span className="zv-sub-inline" aria-live="polite">
                {vorschauLaeuft ? "aktualisiert …" : seiten ? `${seiten} Seite${seiten === 1 ? "" : "n"}` : ""}
              </span>
            </div>
            {vorschauFehler && (
              <div className="zv-hinweis zv-hinweis-fehler">
                <IFehler />
                {vorschauFehler}
              </div>
            )}
            <div className="zv-pe-papier zv-pg-papier">
              {pdf ? (
                <PdfBlatt pdf={pdf} lagen={lagen} gewaehlt={gewaehlt} verborgen={verborgen} namen={bereichName} onWaehlen={waehlen} onKontext={menueAuf} leiste={leiste} />
              ) : (
                <span className="zv-sub">Vorschau wird erzeugt …</span>
              )}
            </div>
            <p className="zv-sub-inline">
              Aufs Blatt klicken wählt einen Bereich, Rechtsklick zeigt alle Aktionen. Gleiche Erzeugung wie beim echten Export.{" "}
              {daten === "beispiel" ? "Beispieldaten statt echter Personen." : "Nichts wird gespeichert oder protokolliert."}
            </p>
          </div>

          {schmal ? createPortal(<>{bogen && <div className="zv-pg-schleier" onClick={() => setBogen(false)} aria-hidden="true" />}{rechts}</>, document.body) : rechts}
        </div>
      )}
      <KontextMenue
        punkt={menue?.punkt ?? null}
        titel={menue ? `Aktionen für ${bereichName(menue.bereich)}` : ""}
        eintraege={menue ? menueEintraege(menue.bereich) : []}
        onSchliessen={() => setMenue(null)}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Rechte Spalte: nur der gewählte Bereich
// ---------------------------------------------------------------------------

function BereichEinstellungen({
  id,
  zeile,
  stand,
  setStand,
  setG,
  logos,
  angaben,
  baustein,
  schalten,
  beschriftungSetzen,
  feldImPdfSetzen,
  kinderFelder,
  imPdf,
  auswaehlbar,
  empfaenger,
  setEmpfaenger,
}: {
  id: string | null;
  zeile: BereichZeile | null;
  stand: Stand;
  setStand: (s: Stand | ((s: Stand) => Stand), gruppe?: string | null) => void;
  setG: (teil: Partial<PdfGestaltung>, gruppe?: string | null) => void;
  logos: TraegerDateiDto[];
  angaben: Angabe[];
  baustein: Baustein | undefined;
  schalten: (id: string, an: boolean) => void;
  beschriftungSetzen: (b: Baustein, an: boolean) => void;
  feldImPdfSetzen: (k: string[], an: boolean) => void;
  kinderFelder: (b: Baustein | undefined) => string[];
  imPdf: (k: string) => boolean;
  auswaehlbar: Baustein[];
  empfaenger: string;
  setEmpfaenger: (s: string) => void;
}) {
  const g = stand.gestaltung;
  const text = (feld: keyof PdfGestaltung, label: string, mehrzeilig = false, zeilen = 3, hinweis?: string) => (
    <AngabenFeld
      key={feld}
      id={`pg-${feld}`}
      label={label}
      wert={String(g[feld] ?? "")}
      mehrzeilig={mehrzeilig}
      zeilen={zeilen}
      hinweis={hinweis}
      angaben={angaben}
      onAendern={(w) => setG({ [feld]: w } as Partial<PdfGestaltung>, feld)}
    />
  );
  const anzeigen = zeile && (
    <label className="zv-checkbox-zeile">
      <input type="checkbox" checked={zeile.an} disabled={!!zeile.gesperrt} onChange={(e) => schalten(zeile.id, e.target.checked)} />
      {zeile.abschnitt ? "Überschrift anzeigen" : "Auf dem Blatt"}
    </label>
  );

  if (!id || !zeile) return <GanzesBlatt stand={stand} setStand={setStand} setG={setG} auswaehlbar={auswaehlbar} />;

  if (id === "kopf") {
    return (
      <div className="zv-pg-felder">
        {anzeigen}
        <div className="zv-field">
          <label htmlFor="pg-logo">Logo</label>
          <select id="pg-logo" value={stand.logoId ?? ""} onChange={(e) => setStand((s) => ({ ...s, logoId: e.target.value || null }))}>
            <option value="">ohne Logo</option>
            {logos.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
          {logos.length === 0 && <span className="zv-sub-inline">Logos laden Sie unter Einstellungen › Angaben für Dokumente hoch.</span>}
        </div>
        <Segment<PdfLogoPosition>
          label="Position"
          wert={g.logoPosition}
          optionen={[
            ["links", "links"],
            ["mitte", "Mitte"],
            ["rechts", "rechts"],
          ]}
          onWahl={(logoPosition) => setG({ logoPosition })}
        />
        <ZahlFeld id="pg-logo-hoehe" label="Höhe (mm)" wert={g.logoHoehe} min={5} max={30} schritt={1} onAendern={(logoHoehe) => setG({ logoHoehe }, "logoHoehe")} />
        {text("textNebenLogo", "Text neben dem Logo", true, 2, "**Text** = fett.")}
        <label className="zv-checkbox-zeile">
          <input type="checkbox" checked={g.trennstrich} onChange={(e) => setG({ trennstrich: e.target.checked })} />
          Trennstrich zwischen Logo und Text
        </label>
        <ZahlFeld id="pg-folge-logo" label="Logo auf Folgeseiten (mm, 0 = aus)" wert={g.folgeseitenLogoHoehe} min={0} max={20} schritt={1} onAendern={(folgeseitenLogoHoehe) => setG({ folgeseitenLogoHoehe }, "folgeLogo")} />
      </div>
    );
  }
  if (id === "anschrift") {
    return (
      <div className="zv-pg-felder">
        {anzeigen}
        <p className="zv-sub">Der Empfänger wird beim Exportieren eingetragen. Hier nur für die Vorschau:</p>
        <div className="zv-field">
          <label htmlFor="pg-empf">Empfänger für die Vorschau</label>
          <textarea id="pg-empf" rows={4} value={empfaenger} onChange={(e) => setEmpfaenger(e.target.value)} />
        </div>
      </div>
    );
  }
  if (id === "unterschrift") {
    return (
      <div className="zv-pg-felder">
        <Segment<PdfGestaltung["unterschrift"]>
          label="Unterschrift"
          wert={g.unterschrift}
          optionen={[
            ["name", "Name"],
            ["linie", "Linie"],
            ["keine", "keine"],
          ]}
          onWahl={(unterschrift) => setG({ unterschrift })}
        />
        <span className="zv-sub-inline">„Name“ setzt den Namen der Person, die das PDF erzeugt. Eigene Unterschriftsplätze legen Sie im Formular an.</span>
      </div>
    );
  }
  if (id === "fuss") {
    return (
      <div className="zv-pg-felder">
        {anzeigen}
        {text("fusszeileLinks", "Fußzeile links", true, 2)}
        {text("fusszeileRechts", "Fußzeile rechts", false, 1, "Seitenzahl nur hier.")}
        <ZahlFeld id="pg-g-fuss" label="Schriftgröße (pt)" wert={g.groesseFuss} min={6} max={12} schritt={0.5} onAendern={(groesseFuss) => setG({ groesseFuss }, "groesseFuss")} />
      </div>
    );
  }
  if (TEXTBEREICH[id]) {
    const k = TEXTBEREICH[id];
    const mehr = id === "infospalte" || id === "einleitung" || id === "rechtsoben";
    return (
      <div className="zv-pg-felder">
        {text(
          k,
          zeile.name,
          mehr,
          id === "infospalte" ? 12 : 4,
          id === "infospalte" || id === "einleitung" || id === "rechtsoben" ? "Leere Zeile = Absatz, **Text** = fett. Zeilen mit leerer Angabe entfallen." : undefined
        )}
        {!zeile.an && <span className="zv-sub-inline">Leer = steht nicht auf dem Blatt.</span>}
        {id === "titel" && (
          <ZahlFeld id="pg-g-ueb" label="Schriftgröße Überschrift (pt)" wert={g.groesseUeberschrift} min={7} max={28} schritt={0.5} onAendern={(groesseUeberschrift) => setG({ groesseUeberschrift }, "groesseUeb")} />
        )}
      </div>
    );
  }
  if (id.startsWith("abschnitt:") && baustein) {
    const kinder = kinderFelder(baustein);
    const drin = kinder.filter(imPdf).length;
    const eigen = typeof g.beschriftungen[baustein.schluessel] === "boolean";
    return (
      <div className="zv-pg-felder">
        {anzeigen}
        {eigen && <span className="zv-sub-inline">Weicht vom Formular ab und gilt nur für diesen Export.</span>}
        <div className="zv-field">
          <label htmlFor="pg-ueb">Aussehen aller Überschriften</label>
          <select id="pg-ueb" value={g.ueberschriften} onChange={(e) => setG({ ueberschriften: e.target.value as PdfUeberschriften })}>
            {(Object.keys(PDF_UEBERSCHRIFTEN_LABEL) as PdfUeberschriften[]).map((s) => (
              <option key={s} value={s}>
                {PDF_UEBERSCHRIFTEN_LABEL[s]}
              </option>
            ))}
          </select>
        </div>
        <p className="zv-sub">
          {drin} von {kinder.length} Feldern dieses Abschnitts stehen im PDF.
        </p>
        <button type="button" className="zv-btn zv-btn-still zv-btn-klein" onClick={() => feldImPdfSetzen(kinder, drin < kinder.length)}>
          {drin < kinder.length ? "Alle Felder zeigen" : "Ganzen Abschnitt aus dem PDF nehmen"}
        </button>
      </div>
    );
  }
  if (id.startsWith("feld:") && baustein) {
    const eigen = typeof g.beschriftungen[baustein.schluessel] === "boolean";
    return (
      <div className="zv-pg-felder">
        {anzeigen}
        {zeile.gesperrt && <span className="zv-sub-inline">{zeile.gesperrt}</span>}
        {baustein.typ !== "unterschriften" && (
          <label className="zv-checkbox-zeile">
            <input type="checkbox" checked={!!zeile.beschriftung} disabled={!zeile.an} onChange={(e) => beschriftungSetzen(baustein, e.target.checked)} />
            Beschriftung anzeigen
          </label>
        )}
        {eigen && <span className="zv-sub-inline">Weicht vom Formular ab und gilt nur für diesen Export.</span>}
        <span className="zv-sub-inline">Ohne Beschriftung steht nur der Wert da, über die ganze Breite. Breite und Reihenfolge der Felder legt das Formular fest.</span>
        <div className="zv-field">
          <label htmlFor="pg-feldstil">Darstellung aller Felder</label>
          <select id="pg-feldstil" value={g.feldstil} onChange={(e) => setG({ feldstil: e.target.value as PdfFeldstil })}>
            {(Object.keys(PDF_FELDSTIL_LABEL) as PdfFeldstil[]).map((s) => (
              <option key={s} value={s}>
                {PDF_FELDSTIL_LABEL[s].name}
              </option>
            ))}
          </select>
        </div>
      </div>
    );
  }
  return <GanzesBlatt stand={stand} setStand={setStand} setG={setG} auswaehlbar={auswaehlbar} />;
}

function GanzesBlatt({
  stand,
  setStand,
  setG,
  auswaehlbar,
}: {
  stand: Stand;
  setStand: (s: Stand | ((s: Stand) => Stand), gruppe?: string | null) => void;
  setG: (teil: Partial<PdfGestaltung>, gruppe?: string | null) => void;
  auswaehlbar: Baustein[];
}) {
  const g = stand.gestaltung;
  const intern = auswaehlbar.filter((b) => "intern" in b && b.intern);
  return (
    <div className="zv-pg-felder">
      <div className="zv-field">
        <label htmlFor="pg-name">Name des Exports</label>
        <input id="pg-name" value={stand.name} maxLength={120} onChange={(e) => setStand((s) => ({ ...s, name: e.target.value }), "name")} />
      </div>
      <Segment<PdfZielgruppe>
        label="Für wen"
        wert={stand.zielgruppe}
        optionen={[
          ["intern", "intern"],
          ["extern", "extern"],
        ]}
        onWahl={(z) => setStand((s) => ({ ...s, zielgruppe: z }))}
      />
      <span className="zv-sub-inline">
        {stand.zielgruppe === "extern"
          ? `Extern: Felder „nur intern“ fehlen immer${intern.length ? ` (${intern.map((b) => b.beschriftung).join(", ")})` : ""}. Erzeugen darf nur, wer „PDF für Externe“ hat.`
          : "Intern: für die Ablage, alle ausgewählten Felder."}
      </span>
      <div className="zv-field">
        <label htmlFor="pg-schrift">Schrift</label>
        <select id="pg-schrift" value={g.schrift} onChange={(e) => setG({ schrift: e.target.value as PdfSchrift })}>
          {(Object.keys(PDF_SCHRIFT_LABEL) as PdfSchrift[]).map((s) => (
            <option key={s} value={s}>
              {PDF_SCHRIFT_LABEL[s].name} ({PDF_SCHRIFT_LABEL[s].hinweis})
            </option>
          ))}
        </select>
      </div>
      <div className="zv-pe-zwei">
        <ZahlFeld id="pg-g-text" label="Text (pt)" wert={g.groesseText} min={7} max={16} schritt={0.5} onAendern={(groesseText) => setG({ groesseText }, "groesseText")} />
        <ZahlFeld id="pg-g-ueb2" label="Überschrift (pt)" wert={g.groesseUeberschrift} min={7} max={28} schritt={0.5} onAendern={(groesseUeberschrift) => setG({ groesseUeberschrift }, "groesseUeb")} />
      </div>
      <div className="zv-field">
        <span className="zv-pe-label">Farbe für Linien und Überschriften</span>
        <label className="zv-checkbox-zeile">
          <input type="checkbox" checked={g.farbe === null} onChange={(e) => setG({ farbe: e.target.checked ? null : "#e60005" })} />
          Trägerfarbe verwenden
        </label>
        {g.farbe !== null && <input type="color" aria-label="Eigene Farbe" value={g.farbe} onChange={(e) => setG({ farbe: e.target.value }, "farbe")} className="zv-pe-farbe" />}
        <span className="zv-sub-inline">Überschriften werden so weit abgedunkelt, dass sie auf Papier lesbar bleiben, auch bei Gelb.</span>
      </div>
      <div className="zv-field">
        <label htmlFor="pg-feldstil2">Darstellung der Felder</label>
        <select id="pg-feldstil2" value={g.feldstil} onChange={(e) => setG({ feldstil: e.target.value as PdfFeldstil })}>
          {(Object.keys(PDF_FELDSTIL_LABEL) as PdfFeldstil[]).map((s) => (
            <option key={s} value={s}>
              {PDF_FELDSTIL_LABEL[s].name}
            </option>
          ))}
        </select>
        <span className="zv-sub-inline">{PDF_FELDSTIL_LABEL[g.feldstil].hinweis}</span>
      </div>
      <div className="zv-field">
        <label htmlFor="pg-leer">Leere Felder</label>
        <select id="pg-leer" value={g.leereFelder} onChange={(e) => setG({ leereFelder: e.target.value as PdfLeereFelder })}>
          {(Object.keys(PDF_LEERE_FELDER_LABEL) as PdfLeereFelder[]).map((s) => (
            <option key={s} value={s}>
              {PDF_LEERE_FELDER_LABEL[s]}
            </option>
          ))}
        </select>
      </div>
      <div className="zv-field">
        <label htmlFor="pg-ueb-alle">Abschnittsüberschriften</label>
        <select id="pg-ueb-alle" value={g.ueberschriften} onChange={(e) => setG({ ueberschriften: e.target.value as PdfUeberschriften })}>
          {(Object.keys(PDF_UEBERSCHRIFTEN_LABEL) as PdfUeberschriften[]).map((s) => (
            <option key={s} value={s}>
              {PDF_UEBERSCHRIFTEN_LABEL[s]}
            </option>
          ))}
        </select>
      </div>
      <Segment<PdfGestaltung["jaNein"]>
        label="Ja/Nein-Felder"
        wert={g.jaNein}
        optionen={[
          ["wort", "als Wort"],
          ["kreuz", "als Kästchen"],
        ]}
        onWahl={(jaNein) => setG({ jaNein })}
      />
      <label className="zv-checkbox-zeile">
        <input type="checkbox" checked={g.felder === "alle"} onChange={(e) => setG({ felder: e.target.checked ? "alle" : auswaehlbar.map((b) => b.schluessel) })} />
        Künftig hinzukommende Felder automatisch zeigen
      </label>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Kleine Bausteine (auch von der Exportliste genutzt)
// ---------------------------------------------------------------------------

/**
 * Schematische Seite statt gerendertem PDF: eine Liste mit mehreren
 * Exporten soll nicht für jede Karte ein PDF vom Server holen. Die Skizze
 * folgt den echten Einstellungen (Logo-Position, Infospalte, Anschriftfeld).
 */
export function ExportSkizze({ g }: { g: PdfGestaltung }) {
  if (g.vorlage === "frei") {
    return (
      <span className="zv-pe-skizze zv-pe-skizze-frei" aria-hidden="true">
        {g.frei.erste.map((e) => (
          <span
            key={e.id}
            className={`zv-pe-skizze-el zv-pe-skizze-el-${e.art}`}
            style={{ left: `${(e.x / 210) * 100}%`, top: `${(e.y / 297) * 100}%`, width: `${(e.b / 210) * 100}%`, height: `${(e.h / 297) * 100}%` }}
          />
        ))}
      </span>
    );
  }
  const brief = g.vorlage === "brief";
  const formblatt = pdfIstFormblatt(g);
  return (
    <span className={`zv-pe-skizze zv-pe-skizze-${brief ? "brief" : "akte"}${formblatt ? " zv-pe-skizze-formblatt" : ""}`} aria-hidden="true">
      <span className={`zv-pe-skizze-logo zv-pe-skizze-logo-${g.logoPosition}`} />
      {brief && g.anschriftfeld && <span className="zv-pe-skizze-anschrift" />}
      {brief && g.infospalte.trim() && <span className="zv-pe-skizze-info" />}
      <span className="zv-pe-skizze-titel" />
      {Array.from({ length: brief ? 6 : formblatt ? 7 : 9 }, (_, i) => (
        <span key={i} className="zv-pe-skizze-zeile" />
      ))}
      <span className="zv-pe-skizze-fuss" />
    </span>
  );
}

function Segment<T extends string>({ label, wert, optionen, onWahl }: { label: string; wert: T; optionen: [T, string][]; onWahl: (w: T) => void }) {
  return (
    <div className="zv-field">
      <span className="zv-pe-label">{label}</span>
      <div className="zv-segmented" role="group" aria-label={label}>
        {optionen.map(([w, l]) => (
          <button key={w} type="button" className={w === wert ? "active" : ""} aria-pressed={w === wert} onClick={() => onWahl(w)}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

function ZahlFeld({
  id,
  label,
  wert,
  min,
  max,
  schritt,
  onAendern,
}: {
  id: string;
  label: string;
  wert: number;
  min: number;
  max: number;
  schritt: number;
  onAendern: (w: number) => void;
}): ReactNode {
  return (
    <div className="zv-field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="number"
        min={min}
        max={max}
        step={schritt}
        value={wert}
        onChange={(e) => {
          const n = Number(e.target.value);
          // Außerhalb der Grenzen nimmt der Server nicht an; hier gleich begrenzen.
          if (Number.isFinite(n)) onAendern(Math.min(max, Math.max(min, n)));
        }}
      />
    </div>
  );
}

/**
 * "Als Startvorlage merken" (Konzept 4.6). Nur der Name wird gefragt; was
 * uebernommen wird und was nicht, steht im Satz -- vor allem, dass die Felder
 * dieses Formulars NICHT mitkommen und es eine Kopie ist.
 */
function StartvorlageMerken({ exportId, vorschlag, onClose, onGemerkt }: { exportId: string; vorschlag: string; onClose: () => void; onGemerkt: (name: string) => void }) {
  const [name, setName] = useState(vorschlag);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  async function merken(e: React.FormEvent) {
    e.preventDefault();
    setLaeuft(true);
    setFehler(null);
    try {
      onGemerkt((await api.pdfAlsStartvorlage(exportId, name.trim())).name);
    } catch (err) {
      setFehler((err as Error).message);
      setLaeuft(false);
    }
  }
  return (
    <Modal titel="Als Startvorlage merken" onClose={onClose}>
      <form onSubmit={merken} className="zv-fe-merken">
        <div className="zv-field">
          <label htmlFor="zv-pe-startvorlage-name">Name der Startvorlage</label>
          <input id="zv-pe-startvorlage-name" value={name} maxLength={120} required autoFocus onChange={(e) => setName(e.target.value)} />
        </div>
        <p className="zv-sub">
          Übernommen werden Kopf, Logo, Infospalte, Fuß, Schrift und Farbe, nicht die Felder dieses Formulars. Ein neuer Export aus der Startvorlage ist eine Kopie:
          Spätere Änderungen hier wirken dort nicht.
        </p>
        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler">
            <IFehler />
            {fehler}
          </div>
        )}
        <div className="zv-protokoll-leiste">
          <button type="button" className="zv-btn zv-btn-still" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="zv-btn" disabled={laeuft || !name.trim()}>
            <IMerken />
            Merken
          </button>
        </div>
      </form>
    </Modal>
  );
}
