import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  alleBausteine,
  ausrichtungVon,
  BAUSTEIN_AUSRICHTUNG_LABEL,
  BAUSTEIN_AUSRICHTUNGEN,
  BAUSTEIN_BREITE_LABEL,
  BAUSTEIN_BREITEN,
  breiteVon,
  schluesselAusBeschriftung,
  beschriftungSichtbar,
  istEingabe,
  BAUSTEIN_LABEL,
  ZUORDNUNG_ERKLAERUNG,
  ZUORDNUNG_LABEL,
  zuordnungKenntKlient,
  zuordnungVon,
  type FormularZuordnung,
  pruefeVeroeffentlichung,
  type Baustein,
  type BausteinTyp,
  type EigenerBausteinDto,
  type FormularDefinition,
} from "@zimmerakte/shared";
import { api } from "../api/client";
import { Modal } from "./Modal";
import {
  IAusrichtungLinks,
  IAusrichtungMitte,
  IAusrichtungRechts,
  IAusschneiden,
  IBearbeiten,
  IEinfuegen,
  IFehler,
  IGemerkt,
  IKopieren,
  ILoeschen,
  IMehrAktionen,
  IMerken,
  INeu,
  IOrdner,
  IRegel,
  IRueckgaengig,
  ISichtbar,
  ISperre,
  IVerschiebenHoch,
  IVerschiebenRunter,
  IWiederholen,
} from "./icons";
import { KontextMenue, type KontextEintrag, type KontextPunkt } from "./KontextMenue";
import {
  KASTEN,
  type Ziel,
  breiteMoeglich,
  einfuegenHinter,
  einsetzen,
  platzieren,
  finde,
  kopieMitNeuenSchluesseln,
  holen,
  mitKindern,
  neuerBaustein,
  scrollbarerVorfahr,
  verweiseUmbenennen,
  zielBei,
} from "./formular-editor/baum";
import { BaumKnoten, type Zug } from "./formular-editor/BaumKnoten";
import { Ausprobieren } from "./formular-editor/Ausprobieren";
import { Eigenschaften, type Reiter } from "./formular-editor/Eigenschaften";

/**
 * Formular-Editor (Konzept Formulare, Abschnitt 5): links der Bausteinkasten,
 * in der Mitte der Aufbau (oder "Ausprobieren" wie beim Ausfuellen), rechts
 * die Eigenschaften des gewaehlten Bausteins.
 *
 * Gesteuert von aussen (definition/onAendern): die Seite speichert den
 * Entwurf automatisch und muss vor dem Veroeffentlichen sicher sein, dass der
 * letzte Stand auf dem Server liegt -- das geht nur, wenn sie ihn haelt.
 *
 * Logik wird nur aus Saetzen und einer festen Funktionsliste gebaut, nie als
 * freier Ausdruck: wer ein Formular baut, ist keine Programmierer:in, und der
 * Auswerter in packages/shared kennt ohnehin nur diese Formen.
 */

// ---------------------------------------------------------------------------
// Editor
// ---------------------------------------------------------------------------

export function FormularEditor({
  definition,
  frueher,
  onAendern: onAendernAussen,
  status,
}: {
  definition: FormularDefinition;
  /** Frueher veroeffentlichte Fassungen: ihre Schluessel und Optionen sind gesperrt. */
  frueher: FormularDefinition[];
  onAendern: (neu: FormularDefinition) => void;
  /** Speicherstand fuer die Kopfzeile ("Gespeichert 14:02"). */
  status: ReactNode;
}) {
  const [gewaehlt, setGewaehlt] = useState<string | null>(null);
  // Kennung der AUSWAHL, nicht des Schluessels: das Eigenschaften-Panel darf
  // nur neu aufgebaut werden, wenn jemand einen anderen Baustein waehlt. Am
  // Schluessel festgemacht (frueher key={auswahl.schluessel}) baute es sich
  // bei jedem Buchstaben neu auf, weil der Schluessel der Beschriftung folgt --
  // das Feld verlor nach einem Buchstaben den Fokus (Rueckmeldungen „Formular
  // Schlüssel“ und „beschriftung Skala fehlerhaft“, 21.11.2026).
  const [auswahlNr, setAuswahlNr] = useState(0);
  function waehlen(schluessel: string | null) {
    setGewaehlt(schluessel);
    setAuswahlNr((n) => n + 1);
  }
  const [ansicht, setAnsicht] = useState<"aufbau" | "ausprobieren">("aufbau");
  const [startReiter, setStartReiter] = useState<Reiter>("feld");

  // --- Rueckgaengig ---------------------------------------------------------
  // Im Editor selbst gehalten, nicht in der Seite: es betrifft nur diese
  // Sitzung, und der automatisch gespeicherte Entwurf ist ohnehin der letzte
  // Stand. Tippen in einem Feld erzeugt EINEN Schritt (zusammengefasst, solange
  // dazwischen weniger als eine Sekunde liegt) -- sonst muesste man fuer ein
  // Wort zwanzigmal zuruecknehmen.
  const verlauf = useRef<{ zurueck: FormularDefinition[]; vor: FormularDefinition[]; zuletzt: number; art: string }>({
    zurueck: [],
    vor: [],
    zuletzt: 0,
    art: "",
  });
  const [, setVerlaufStand] = useState(0);
  const aktuell = useRef(definition);
  aktuell.current = definition;
  const onAendern = useCallback(
    (neu: FormularDefinition, art = "") => {
      const v = verlauf.current;
      const jetzt = Date.now();
      if (!(art && art === v.art && jetzt - v.zuletzt < 1000)) {
        v.zurueck.push(aktuell.current);
        if (v.zurueck.length > 100) v.zurueck.shift();
      }
      v.vor = [];
      v.zuletzt = jetzt;
      v.art = art;
      setVerlaufStand((n) => n + 1);
      onAendernAussen(neu);
    },
    [onAendernAussen]
  );
  function zuruecknehmen() {
    const v = verlauf.current;
    const vorher = v.zurueck.pop();
    if (!vorher) return;
    v.vor.push(aktuell.current);
    v.art = "";
    setVerlaufStand((n) => n + 1);
    onAendernAussen(vorher);
  }
  function wiederholen() {
    const v = verlauf.current;
    const nach = v.vor.pop();
    if (!nach) return;
    v.zurueck.push(aktuell.current);
    v.art = "";
    setVerlaufStand((n) => n + 1);
    onAendernAussen(nach);
  }
  const kannZurueck = verlauf.current.zurueck.length > 0;
  const kannVor = verlauf.current.vor.length > 0;

  const gesperrt = useMemo(() => {
    const m = new Map<string, Baustein>();
    for (const d of frueher) for (const b of alleBausteine(d)) m.set(b.schluessel, b);
    return m;
  }, [frueher]);
  const hinweise = useMemo(() => pruefeVeroeffentlichung(definition, frueher), [definition, frueher]);
  const pfad = gewaehlt ? finde(definition.bausteine, gewaehlt) : null;
  const auswahl = pfad ? holen(definition.bausteine, pfad) : null;

  function hinzufuegen(typ: BausteinTyp) {
    const b = neuerBaustein(typ, new Set(alleBausteine(definition).map((x) => x.schluessel)));
    let bausteine: Baustein[];
    if (!pfad) {
      bausteine = [...definition.bausteine, b];
    } else if (auswahl?.typ === "abschnitt" && typ !== "abschnitt") {
      // In den gewaehlten Abschnitt hinein -- so baut man einen Abschnitt am schnellsten auf.
      bausteine = mitKindern(definition.bausteine, pfad, (k) => [...k, b]);
    } else {
      // Abschnitte liegen immer oben: nach dem aeussersten Elternteil einfuegen.
      const ziel = typ === "abschnitt" ? pfad.slice(0, 1) : pfad;
      const eltern = ziel.slice(0, -1);
      const i = ziel[ziel.length - 1];
      bausteine = mitKindern(definition.bausteine, eltern, (k) => [...k.slice(0, i + 1), b, ...k.slice(i + 1)]);
    }
    onAendern({ ...definition, bausteine });
    waehlen(b.schluessel);
    setAnsicht("aufbau");
  }

  function aendern(neu: Baustein) {
    if (!pfad || !auswahl) return;
    const eltern = pfad.slice(0, -1);
    const i = pfad[pfad.length - 1];
    let def: FormularDefinition = { ...definition, bausteine: mitKindern(definition.bausteine, eltern, (k) => k.map((b, j) => (j === i ? neu : b))) };
    if (neu.schluessel !== auswahl.schluessel) {
      def = verweiseUmbenennen(def, auswahl.schluessel, neu.schluessel);
      setGewaehlt(neu.schluessel);
    }
    // Zusammenfassen nur bei Textfeldern (Tippen); ein Schalter ist immer ein eigener Schritt.
    const tippen = document.activeElement instanceof HTMLInputElement && document.activeElement.type !== "checkbox" && document.activeElement.type !== "radio";
    onAendern(def, tippen || document.activeElement instanceof HTMLTextAreaElement ? `eig:${auswahlNr}:${(document.activeElement as HTMLElement).id}` : "");
  }

  function entfernen(schluessel = gewaehlt) {
    const pfad = schluessel ? finde(definition.bausteine, schluessel) : null;
    const auswahl = pfad ? holen(definition.bausteine, pfad) : null;
    if (!pfad || !auswahl) return;
    const eltern = pfad.slice(0, -1);
    const i = pfad[pfad.length - 1];
    const def = { ...definition, bausteine: mitKindern(definition.bausteine, eltern, (k) => k.filter((_, j) => j !== i)) };
    if (def.bezugsdatumFeld === auswahl.schluessel) delete def.bezugsdatumFeld;
    onAendern(def);
    waehlen(null);
  }

  function verschieben(richtung: -1 | 1, schluessel = gewaehlt) {
    const pfad = schluessel ? finde(definition.bausteine, schluessel) : null;
    if (!pfad) return;
    const auswahl = holen(definition.bausteine, pfad);
    const eltern = pfad.slice(0, -1);
    const i = pfad[pfad.length - 1];
    const geschwister = eltern.length ? (holen(definition.bausteine, eltern) as Extract<Baustein, { typ: "abschnitt" }>).kinder : definition.bausteine;
    const j = i + richtung;
    if (j < 0 || j >= geschwister.length) {
      // Am Rand eines Abschnitts: hinaus, vor bzw. hinter den Abschnitt.
      if (!eltern.length) return;
      const ohne = mitKindern(definition.bausteine, eltern, (k) => k.filter((_, x) => x !== i));
      const ep = eltern[eltern.length - 1] + (richtung === 1 ? 1 : 0);
      onAendern({ ...definition, bausteine: mitKindern(ohne, eltern.slice(0, -1), (k) => [...k.slice(0, ep), auswahl, ...k.slice(ep)]) });
      return;
    }
    onAendern({
      ...definition,
      bausteine: mitKindern(definition.bausteine, eltern, (k) => {
        const c = [...k];
        [c[i], c[j]] = [c[j], c[i]];
        return c;
      }),
    });
  }

  // Die Definition kann sich waehrend eines Zugs aendern (Speichern im
  // Hintergrund liefert eine neue Fassung) -- losgelassen wird auf die neueste.
  const definitionRef = useRef(definition);
  definitionRef.current = definition;
  const baumRef = useRef<HTMLUListElement>(null);
  const [zug, setZug] = useState<Zug | null>(null);

  function griffRunter(e: ReactPointerEvent<HTMLButtonElement>, b: Baustein) {
    if (e.button !== 0) return;
    // Sonst markiert die Maus Text bzw. der Finger scrollt die Seite.
    e.preventDefault();
    const griff = e.currentTarget;
    griff.setPointerCapture(e.pointerId);
    const startY = e.clientY;
    let y = startY;
    let x = e.clientX;
    let aktiv = false;
    let ziel: Ziel | null = null;
    let bild = 0;
    const scroller = scrollbarerVorfahr(griff);

    const messen = () => {
      ziel = baumRef.current ? zielBei(baumRef.current, x, y, { abschnitt: b.typ === "abschnitt", breiteMoeglich: breiteMoeglich(b) }) : null;
      // Ein Ziel, das nichts aendert, wird gar nicht erst angezeigt.
      if (ziel && !einsetzen(definitionRef.current.bausteine, b.schluessel, ziel)) ziel = null;
      setZug({ schluessel: b.schluessel, ziel, schild: schildText(b.beschriftung || BAUSTEIN_LABEL[b.typ], ziel, "verschieben") });
    };
    // Am Rand des sichtbaren Bereichs weiterscrollen, auch wenn der Zeiger
    // stillsteht -- sonst kaeme man in langen Formularen nicht ans Ende.
    const rand = () => {
      const r = scroller === document.scrollingElement ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
      const zone = 48;
      const schritt = y < r.top + zone ? -10 : y > r.bottom - zone ? 10 : 0;
      if (schritt) {
        scroller.scrollBy(0, schritt);
        messen();
      }
      bild = requestAnimationFrame(rand);
    };
    const bewegen = (ev: PointerEvent) => {
      y = ev.clientY;
      x = ev.clientX;
      if (!aktiv) {
        if (Math.abs(y - startY) < 4) return;
        aktiv = true;
        bild = requestAnimationFrame(rand);
      }
      messen();
    };
    const aufhoeren = (uebernehmen: boolean) => {
      cancelAnimationFrame(bild);
      griff.removeEventListener("pointermove", bewegen);
      griff.removeEventListener("pointerup", los);
      griff.removeEventListener("pointercancel", abbruch);
      window.removeEventListener("keydown", taste);
      setZug(null);
      if (!uebernehmen || !aktiv || !ziel) return;
      const def = definitionRef.current;
      const neu = einsetzen(def.bausteine, b.schluessel, ziel);
      if (neu) onAendern({ ...def, bausteine: neu });
    };
    const los = () => aufhoeren(true);
    const abbruch = () => aufhoeren(false);
    const taste = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") aufhoeren(false);
    };
    griff.addEventListener("pointermove", bewegen);
    griff.addEventListener("pointerup", los);
    griff.addEventListener("pointercancel", abbruch);
    window.addEventListener("keydown", taste);
  }

  // --- Aus dem Baukasten ziehen (Konzept 3.2) --------------------------------
  // Dieselben Pointer-Events wie am Griff, keine neue Abhaengigkeit. Wer nur
  // klickt (weniger als 4 px bewegt), fuegt wie bisher hinter der Auswahl ein --
  // das bleibt der Weg fuer Tastatur und Handy.
  const [geist, setGeist] = useState<{ x: number; y: number; text: string } | null>(null);
  const kastenGezogen = useRef(false);
  const mitteRef = useRef<HTMLElement>(null);

  /** Was aus dem Baukasten gezogen wird: ein neuer Baustein eines Typs oder ein eigener (Konzept 3.6). */
  type KastenQuelle = { probe: Baustein; name: string; setzen: (ziel: Ziel | null) => void };
  const ausTyp = (typ: BausteinTyp): KastenQuelle => ({ probe: neuerBaustein(typ, new Set()), name: BAUSTEIN_LABEL[typ], setzen: (z) => neuEinsetzen(typ, z) });
  const ausEigenem = (eb: EigenerBausteinDto): KastenQuelle => ({ probe: eb.baustein, name: eb.name, setzen: (z) => eigenenEinsetzen(eb, z) });

  function kastenRunter(e: ReactPointerEvent<HTMLButtonElement>, quelle: KastenQuelle) {
    if (e.button !== 0 || e.pointerType === "touch") return;
    const knopf = e.currentTarget;
    const start = { x: e.clientX, y: e.clientY };
    let punkt = start;
    let aktiv = false;
    let ziel: Ziel | null = null;
    let bild = 0;
    kastenGezogen.current = false;
    const { probe, name } = quelle;

    const imFormular = () => {
      const r = mitteRef.current?.getBoundingClientRect();
      return !!r && punkt.x >= r.left && punkt.x <= r.right && punkt.y >= r.top && punkt.y <= r.bottom;
    };
    const messen = () => {
      ziel = imFormular() && baumRef.current ? zielBei(baumRef.current, punkt.x, punkt.y, { abschnitt: probe.typ === "abschnitt", breiteMoeglich: breiteMoeglich(probe) }) : null;
      if (ziel && !platzieren(definitionRef.current.bausteine, probe, ziel)) ziel = null;
      setZug({ schluessel: "", ziel, schild: schildText(name, ziel, "einfuegen") });
      setGeist({ ...punkt, text: name });
    };
    const rand = () => {
      const zone = 48;
      const schritt = punkt.y < zone ? -10 : punkt.y > window.innerHeight - zone ? 10 : 0;
      if (schritt && imFormular()) {
        scrollbarerVorfahr(mitteRef.current!).scrollBy(0, schritt);
        messen();
      }
      bild = requestAnimationFrame(rand);
    };
    const bewegen = (ev: PointerEvent) => {
      punkt = { x: ev.clientX, y: ev.clientY };
      if (!aktiv) {
        if (Math.hypot(punkt.x - start.x, punkt.y - start.y) < 4) return;
        aktiv = true;
        kastenGezogen.current = true;
        knopf.setPointerCapture(ev.pointerId);
        bild = requestAnimationFrame(rand);
      }
      messen();
    };
    const aufhoeren = (uebernehmen: boolean) => {
      cancelAnimationFrame(bild);
      window.removeEventListener("pointermove", bewegen);
      window.removeEventListener("pointerup", los);
      window.removeEventListener("pointercancel", abbruch);
      window.removeEventListener("keydown", taste);
      setZug(null);
      setGeist(null);
      if (!uebernehmen || !aktiv) return;
      const def = definitionRef.current;
      // Leeres Formular: irgendwo in die Mitte fallen lassen genuegt.
      if (!ziel && !(def.bausteine.length === 0 && imFormular())) return;
      quelle.setzen(ziel);
    };
    const los = () => aufhoeren(true);
    const abbruch = () => aufhoeren(false);
    const taste = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") aufhoeren(false);
    };
    window.addEventListener("pointermove", bewegen);
    window.addEventListener("pointerup", los);
    window.addEventListener("pointercancel", abbruch);
    window.addEventListener("keydown", taste);
  }

  /** Neuer Baustein an ein Ziel (Ziehen oder „+“); ohne Ziel ans Ende. */
  function neuEinsetzen(typ: BausteinTyp, ziel: Ziel | null) {
    const def = definitionRef.current;
    const b = neuerBaustein(typ, new Set(alleBausteine(def).map((x) => x.schluessel)));
    // Abschnitt "in" einen Abschnitt geht nicht: dann wie beim Klick hinter den aeusseren.
    const bausteine = ziel ? platzieren(def.bausteine, b, ziel) ?? einfuegenHinter(def.bausteine, finde(def.bausteine, ziel.bezug), b) : [...def.bausteine, b];
    onAendern({ ...def, bausteine });
    setStartReiter("feld");
    waehlen(b.schluessel);
    setAnsicht("aufbau");
  }

  // --- Eigene Bausteine (Konzept 3.6) ---------------------------------------
  // Fuer den ganzen Traeger gemerkt; eingefuegt wird IMMER eine Kopie mit
  // freien Schluesseln. Aendert oder loescht jemand den gemerkten Baustein,
  // bleibt dieses Formular, wie es ist -- ein veroeffentlichtes Formular darf
  // sich nie still aendern.
  const [eigene, setEigene] = useState<EigenerBausteinDto[]>([]);
  const [merken, setMerken] = useState<Baustein | null>(null);
  const [eigenMenue, setEigenMenue] = useState<{ punkt: KontextPunkt; eb: EigenerBausteinDto } | null>(null);
  const eigenMenueSchliessen = useCallback(() => setEigenMenue(null), []);
  const [eigenFehler, setEigenFehler] = useState<string | null>(null);
  useEffect(() => {
    // Ohne Liste (offline, Fehler) bleibt der Baukasten wie bisher benutzbar.
    api.eigeneBausteine().then(setEigene).catch(() => undefined);
  }, []);

  function eigenenEinsetzen(eb: EigenerBausteinDto, ziel: Ziel | null, hinterAuswahl = false) {
    const def = definitionRef.current;
    const kopie = kopieMitNeuenSchluesseln(eb.baustein, new Set(alleBausteine(def).map((x) => x.schluessel)));
    const auswahlPfad = hinterAuswahl && gewaehlt ? finde(def.bausteine, gewaehlt) : null;
    const bausteine = ziel
      ? (platzieren(def.bausteine, kopie, ziel) ?? einfuegenHinter(def.bausteine, finde(def.bausteine, ziel.bezug), kopie))
      : einfuegenHinter(def.bausteine, auswahlPfad, kopie);
    onAendern({ ...def, bausteine });
    setStartReiter("feld");
    waehlen(kopie.schluessel);
    setAnsicht("aufbau");
  }

  async function eigenenLoeschen(eb: EigenerBausteinDto) {
    setEigenFehler(null);
    try {
      await api.eigenenBausteinLoeschen(eb.id);
      setEigene((l) => l.filter((x) => x.id !== eb.id));
    } catch (e) {
      setEigenFehler((e as Error).message);
    }
  }

  const [plus, setPlus] = useState<{ punkt: KontextPunkt; ziel: Ziel | null } | null>(null);
  const plusSchliessen = useCallback(() => setPlus(null), []);
  function plusEintraege(ziel: Ziel | null, ansEnde = false): KontextEintrag[] {
    const innen = ziel?.lage === "anfang" || (ziel ? (finde(definition.bausteine, ziel.bezug)?.length ?? 1) > 1 : false);
    const out: KontextEintrag[] = [];
    KASTEN.forEach((g, i) => {
      if (i > 0) out.push("trenner");
      for (const t of g.typen) {
        out.push({
          label: BAUSTEIN_LABEL[t],
          icon: <INeu size={15} />,
          // Ein Abschnitt in einem Abschnitt waere ein dritter Gliederungsgrad, den Ausfuellen und PDF nicht kennen.
          gesperrt: t === "abschnitt" && innen ? "Abschnitte liegen nie in einem anderen Abschnitt." : undefined,
          aktion: () => neuEinsetzen(t, ziel ?? (gewaehlt && !ansEnde ? zielHinter(gewaehlt) : null)),
        });
      }
    });
    if (eigene.length) {
      out.push("trenner");
      for (const eb of eigene) {
        out.push({
          label: eb.name,
          icon: <IGemerkt size={15} />,
          gesperrt: eb.baustein.typ === "abschnitt" && innen ? "Abschnitte liegen nie in einem anderen Abschnitt." : undefined,
          aktion: () => (ziel ? eigenenEinsetzen(eb, ziel) : eigenenEinsetzen(eb, null, !ansEnde)),
        });
      }
    }
    return out;
  }
  /** Ziel "hinter der Auswahl" wie beim Klick in den Baukasten (bei einem Abschnitt: darin am Ende). */
  function zielHinter(schluessel: string): Ziel | null {
    const p = finde(definition.bausteine, schluessel);
    if (!p) return null;
    const b = holen(definition.bausteine, p);
    if (b.typ === "abschnitt") return b.kinder.length ? { bezug: b.kinder[b.kinder.length - 1].schluessel, lage: "nach" } : { bezug: b.schluessel, lage: "anfang" };
    return { bezug: schluessel, lage: "nach" };
  }

  /** Umbenennen direkt im Baum: der Schluessel folgt wie im Eigenschaften-Panel, solange er nie veroeffentlicht war. */
  function beschriftungSetzen(schluessel: string, beschriftung: string) {
    const p = finde(definition.bausteine, schluessel);
    if (!p) return;
    const b = holen(definition.bausteine, p);
    const andere = new Set(alleBausteine(definition).filter((x) => x.schluessel !== schluessel).map((x) => x.schluessel));
    const automatisch = !gesperrt.has(schluessel) && b.schluessel === schluesselAusBeschriftung(b.beschriftung, andere);
    const neuSchluessel = automatisch ? schluesselAusBeschriftung(beschriftung, andere) : schluessel;
    const eltern = p.slice(0, -1);
    const i = p[p.length - 1];
    let def: FormularDefinition = {
      ...definition,
      bausteine: mitKindern(definition.bausteine, eltern, (k) => k.map((x, j) => (j === i ? ({ ...x, beschriftung, schluessel: neuSchluessel } as Baustein) : x))),
    };
    if (neuSchluessel !== schluessel) def = verweiseUmbenennen(def, schluessel, neuSchluessel);
    onAendern(def);
    if (gewaehlt === schluessel) waehlen(neuSchluessel);
  }

  /** Tastatur-Alternative am selben Griff: Pfeil hoch/runter. */
  function griffTaste(e: ReactKeyboardEvent<HTMLButtonElement>, schluessel: string) {
    const richtung = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
    if (!richtung) return;
    e.preventDefault();
    verschieben(richtung, schluessel);
    // Beim Wechsel in/aus einem Abschnitt wird die Zeile neu aufgebaut und
    // der Fokus ginge verloren.
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-fe-griff="${CSS.escape(schluessel)}"]`)?.focus());
  }

  function verlegen(abschnitt: string | "", schluessel = gewaehlt) {
    const pfad = schluessel ? finde(definition.bausteine, schluessel) : null;
    const auswahl = pfad ? holen(definition.bausteine, pfad) : null;
    if (!pfad || !auswahl) return;
    const eltern = pfad.slice(0, -1);
    const i = pfad[pfad.length - 1];
    const ohne = mitKindern(definition.bausteine, eltern, (k) => k.filter((_, x) => x !== i));
    const ziel = abschnitt ? finde(ohne, abschnitt) : null;
    onAendern({ ...definition, bausteine: ziel ? mitKindern(ohne, ziel, (k) => [...k, auswahl]) : [...ohne, auswahl] });
  }

  const abschnitte = definition.bausteine.filter((b) => b.typ === "abschnitt");

  // --- Kontextmenue, Zwischenablage, Tastatur ------------------------------
  const [menue, setMenue] = useState<{ punkt: KontextPunkt; schluessel: string | null } | null>(null);
  // Eigene Zwischenablage statt der des Systems: ein Baustein ist kein Text,
  // und die Systemablage zu lesen braucht eine Erlaubnis des Browsers.
  const [ablage, setAblage] = useState<Baustein | null>(null);
  const schliessen = useCallback(() => setMenue(null), []);

  function aendernBaustein(schluessel: string, fn: (b: Baustein) => Baustein) {
    const p = finde(definition.bausteine, schluessel);
    if (!p) return;
    const eltern = p.slice(0, -1);
    const i = p[p.length - 1];
    onAendern({ ...definition, bausteine: mitKindern(definition.bausteine, eltern, (k) => k.map((x, j) => (j === i ? fn(x) : x))) });
  }

  // Lag der Fokus auf einer Baumzeile, wandert er mit der Auswahl auf den neuen
  // Baustein. Sonst gilt das naechste Kuerzel (Entf!) weiter der fokussierten
  // ALTEN Zeile, waehrend die neue markiert ist -- geloescht wuerde das Original.
  function fokusMitnehmen(schluessel: string) {
    if (!document.activeElement?.closest("[data-fe-zeile]")) return;
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(`[data-fe-zeile="${CSS.escape(schluessel)}"] .zv-fe-zeile`)?.focus();
    });
  }

  function duplizieren(schluessel: string) {
    const p = finde(definition.bausteine, schluessel);
    if (!p) return;
    const kopie = kopieMitNeuenSchluesseln(holen(definition.bausteine, p), new Set(alleBausteine(definition).map((x) => x.schluessel)), "(Kopie)");
    // Direkt dahinter, auch bei Abschnitten (einfuegenHinter wuerde ein Feld IN einen gewaehlten Abschnitt legen).
    const eltern = p.slice(0, -1);
    const i = p[p.length - 1];
    onAendern({ ...definition, bausteine: mitKindern(definition.bausteine, eltern, (k) => [...k.slice(0, i + 1), kopie, ...k.slice(i + 1)]) });
    waehlen(kopie.schluessel);
    fokusMitnehmen(kopie.schluessel);
  }

  function ausschneiden(schluessel: string) {
    const p = finde(definition.bausteine, schluessel);
    if (!p) return;
    setAblage(holen(definition.bausteine, p));
    entfernen(schluessel);
  }

  function einfuegen(hinter: string | null) {
    if (!ablage) return;
    const vorhanden = new Set(alleBausteine(definition).map((x) => x.schluessel));
    // Nach Ausschneiden ist der Schluessel frei: dann ist Einfuegen ein Verschieben und
    // behaelt ihn (wichtig bei veroeffentlichten Feldern). Ein zweites Einfuegen kopiert.
    const frei = alleBausteine({ bausteine: [ablage] } as FormularDefinition).every((x) => !vorhanden.has(x.schluessel));
    const neu = frei ? ablage : kopieMitNeuenSchluesseln(ablage, vorhanden);
    const p = hinter ? finde(definition.bausteine, hinter) : null;
    onAendern({ ...definition, bausteine: einfuegenHinter(definition.bausteine, p, neu) });
    waehlen(neu.schluessel);
    fokusMitnehmen(neu.schluessel);
  }

  function umbenennen(schluessel: string) {
    setStartReiter("feld");
    if (schluessel !== gewaehlt) waehlen(schluessel);
    else setAuswahlNr((n) => n + 1);
    // Erst nach dem Neuaufbau des Panels gibt es das Feld.
    requestAnimationFrame(() => {
      const el = document.getElementById(`zv-fe-${schluessel}-beschriftung`) as HTMLInputElement | null;
      el?.focus();
      el?.select();
    });
  }

  function regelOeffnen(schluessel: string) {
    setStartReiter("logik");
    if (schluessel !== gewaehlt) waehlen(schluessel);
    else setAuswahlNr((n) => n + 1);
  }

  function aufloesen(schluessel: string) {
    const p = finde(definition.bausteine, schluessel);
    if (!p || p.length !== 1) return;
    const a = holen(definition.bausteine, p);
    if (a.typ !== "abschnitt") return;
    const i = p[0];
    onAendern({ ...definition, bausteine: [...definition.bausteine.slice(0, i), ...a.kinder, ...definition.bausteine.slice(i + 1)] });
    waehlen(a.kinder[0]?.schluessel ?? null);
  }

  function menueOeffnen(punkt: KontextPunkt, schluessel: string | null) {
    if (schluessel && schluessel !== gewaehlt) {
      setStartReiter("feld");
      waehlen(schluessel);
    }
    setMenue({ punkt, schluessel });
  }

  function eintraegeFuer(schluessel: string | null): KontextEintrag[] {
    const einfuegenEintrag: KontextEintrag = {
      label: "Einfügen",
      icon: <IEinfuegen size={15} />,
      neben: "⌘V",
      gesperrt: ablage ? undefined : "Erst einen Baustein ausschneiden.",
      aktion: () => einfuegen(schluessel),
    };
    if (!schluessel) {
      return [
        einfuegenEintrag,
        "trenner",
        { label: "Abschnitt hinzufügen", icon: <INeu size={15} />, aktion: () => neuEinsetzen("abschnitt", null) },
        // Auf freier Flaeche geklickt heisst: ans Ende, nicht hinter die letzte Auswahl.
        { label: "Baustein hinzufügen", icon: <INeu size={15} />, unter: plusEintraege(null, true) },
        { label: "Rückgängig", icon: <IRueckgaengig size={15} />, neben: "⌘Z", gesperrt: kannZurueck ? undefined : "Noch nichts geändert.", aktion: zuruecknehmen },
      ];
    }
    const p = finde(definition.bausteine, schluessel);
    if (!p) return [];
    const b = holen(definition.bausteine, p);
    const abschnitt = b.typ === "abschnitt";
    const out: KontextEintrag[] = [
      { label: "Umbenennen", icon: <IBearbeiten size={15} />, neben: "F2", aktion: () => umbenennen(schluessel) },
      { label: "Duplizieren", icon: <IKopieren size={15} />, neben: "⌘D", aktion: () => duplizieren(schluessel) },
      { label: "Ausschneiden", icon: <IAusschneiden size={15} />, neben: "⌘X", aktion: () => ausschneiden(schluessel) },
      einfuegenEintrag,
      "trenner",
    ];
    if (b.typ !== "hinweis") {
      out.push({
        label: abschnitt ? "Überschrift anzeigen" : "Beschriftung anzeigen",
        an: beschriftungSichtbar(b),
        icon: <ISichtbar size={15} />,
        aktion: () => aendernBaustein(schluessel, (x) => ({ ...x, beschriftungZeigen: beschriftungSichtbar(x) ? false : undefined }) as Baustein),
      });
    }
    if (istEingabe(b)) {
      const bedingt = b.pflicht !== undefined && b.pflicht !== true && b.pflicht !== false;
      out.push({
        label: "Pflichtfeld",
        an: b.pflicht === true || bedingt,
        gesperrt: bedingt ? "Pflicht hängt an einer Bedingung. Im Reiter Logik ändern." : undefined,
        aktion: () => aendernBaustein(schluessel, (x) => ({ ...x, pflicht: b.pflicht === true ? undefined : true }) as Baustein),
      });
      out.push({
        label: "Nur intern",
        an: !!b.intern,
        icon: <ISperre size={15} />,
        aktion: () => aendernBaustein(schluessel, (x) => ({ ...x, intern: b.intern ? undefined : true }) as Baustein),
      });
    }
    if (b.typ !== "unterschriften") {
      const icons = { links: <IAusrichtungLinks size={15} />, mitte: <IAusrichtungMitte size={15} />, rechts: <IAusrichtungRechts size={15} /> };
      out.push({
        label: "Ausrichtung",
        icon: icons[ausrichtungVon(b)],
        neben: BAUSTEIN_AUSRICHTUNG_LABEL[ausrichtungVon(b)],
        unter: BAUSTEIN_AUSRICHTUNGEN.map((a) => ({
          label: BAUSTEIN_AUSRICHTUNG_LABEL[a],
          an: ausrichtungVon(b) === a,
          aktion: () => aendernBaustein(schluessel, (x) => ({ ...x, ausrichtung: a === "links" ? undefined : a }) as Baustein),
        })),
      });
    }
    if (breiteMoeglich({ ...b, ausrichtung: undefined } as Baustein)) {
      out.push({
        label: "Breite",
        neben: BAUSTEIN_BREITE_LABEL[b.breite ?? "ganz"],
        gesperrt: ausrichtungVon(b) !== "links" ? "Mittig oder rechts steht ein Baustein immer allein in seiner Zeile." : undefined,
        unter: BAUSTEIN_BREITEN.map((w) => ({
          label: BAUSTEIN_BREITE_LABEL[w],
          an: (b.breite ?? "ganz") === w,
          aktion: () => aendernBaustein(schluessel, (x) => ({ ...x, breite: w === "ganz" ? undefined : w }) as Baustein),
        })),
      });
    }
    if (b.typ === "abschnitt" && b.kinder.some((k) => breiteMoeglich(k))) {
      // Konzept 3.5: am Abschnitt "Alle Felder: Breite Halb" -- der schnellste Weg zu einem zweispaltigen Block.
      const alleHalb = b.kinder.filter((k) => breiteMoeglich(k)).every((k) => breiteVon(k) === "halb");
      out.push({
        label: alleHalb ? "Alle Felder: Breite Ganz" : "Alle Felder: Breite Halb",
        aktion: () =>
          aendernBaustein(schluessel, (x) =>
            x.typ === "abschnitt" ? { ...x, kinder: x.kinder.map((k) => (breiteMoeglich(k) ? ({ ...k, breite: alleHalb ? undefined : "halb" } as Baustein) : k)) } : x
          ),
      });
    }
    out.push("trenner");
    if (!abschnitt) {
      const jetzt = p.length > 1 ? holen(definition.bausteine, p.slice(0, 1)).schluessel : "";
      out.push({
        label: "Verschieben in",
        icon: <IOrdner size={15} />,
        unter: [
          { label: "Ohne Abschnitt (unten)", an: jetzt === "", aktion: () => verlegen("", schluessel) },
          ...abschnitte.map((a) => ({ label: a.beschriftung || "Abschnitt", an: jetzt === a.schluessel, aktion: () => verlegen(a.schluessel, schluessel) })),
        ],
      });
    }
    out.push({ label: "Nach oben", icon: <IVerschiebenHoch size={15} />, aktion: () => verschieben(-1, schluessel) });
    out.push({ label: "Nach unten", icon: <IVerschiebenRunter size={15} />, aktion: () => verschieben(1, schluessel) });
    out.push({ label: "Nur zeigen, wenn …", icon: <IRegel size={15} />, neben: b.sichtbarWenn ? "Regel" : undefined, aktion: () => regelOeffnen(schluessel) });
    if (abschnitt) {
      out.push({
        label: "Abschnitt auflösen",
        icon: <IOrdner size={15} />,
        gesperrt: p.length === 1 ? undefined : "Nur für Abschnitte ganz oben.",
        aktion: () => aufloesen(schluessel),
      });
    }
    out.push({
      label: "Als eigenen Baustein merken",
      icon: <IMerken size={15} />,
      aktion: () => setMerken(b),
    });
    out.push("trenner");
    out.push({
      label: abschnitt ? "Abschnitt mit Feldern löschen" : "Löschen",
      icon: <ILoeschen size={15} />,
      neben: "Entf",
      gefahr: true,
      aktion: () => entfernen(schluessel),
    });
    return out;
  }

  // Tastenkuerzel nur, wenn der Fokus NICHT in einem Eingabefeld steht: dort
  // gehoeren ⌘Z und Entf dem Text, nicht dem Formular.
  const tastenRef = useRef<(e: KeyboardEvent) => void>(() => {});
  tastenRef.current = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest("input, textarea, select, [contenteditable=true], .zv-kontextmenue")) return;
    // Nach einem Klick auf freie Flaeche liegt der Fokus auf <body>: auch dann gilt es dem Editor.
    if (!t.closest(".zv-fe") && t !== document.body) return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    // Steht der Fokus auf einer Zeile (Tab, Pfeile am Griff), gilt die Taste DIESER Zeile,
    // nicht der zuletzt angeklickten -- sonst landet ⇧F10 oder Entf beim falschen Baustein.
    const ziel = t.closest("[data-fe-zeile]")?.getAttribute("data-fe-zeile") ?? gewaehlt;
    if (mod && k === "z") {
      e.preventDefault();
      if (e.shiftKey) wiederholen();
      else zuruecknehmen();
    } else if (mod && k === "y") {
      e.preventDefault();
      wiederholen();
    } else if (mod && k === "v" && ablage) {
      e.preventDefault();
      einfuegen(ziel);
    } else if (!ziel) {
      return;
    } else if (mod && k === "d") {
      e.preventDefault();
      duplizieren(ziel);
    } else if (mod && k === "x") {
      e.preventDefault();
      ausschneiden(ziel);
    } else if (e.key === "F2") {
      e.preventDefault();
      umbenennen(ziel);
    } else if (e.key === "Delete") {
      e.preventDefault();
      entfernen(ziel);
    } else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      e.preventDefault();
      const zeile = document.querySelector(`[data-fe-zeile="${CSS.escape(ziel)}"]`)?.getBoundingClientRect();
      if (zeile) menueOeffnen({ x: zeile.left + 24, y: zeile.bottom - 4 }, ziel);
    }
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => tastenRef.current(e);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  return (
    <div className="zv-fe">
      <aside className="zv-fe-kasten" aria-label="Bausteinkasten">
        {KASTEN.map((g) => (
          <div key={g.titel} className="zv-fe-kasten-gruppe">
            <div className="zv-gruppenlabel">{g.titel}</div>
            {g.typen.map((t) => (
              <button
                key={t}
                type="button"
                className="zv-fe-kasten-knopf"
                title="Klicken: hinter dem gewählten Baustein einfügen. Oder an die gewünschte Stelle ziehen."
                onPointerDown={(e) => kastenRunter(e, ausTyp(t))}
                onClick={() => {
                  if (kastenGezogen.current) {
                    kastenGezogen.current = false;
                    return;
                  }
                  hinzufuegen(t);
                }}
              >
                <INeu size={14} />
                {BAUSTEIN_LABEL[t]}
              </button>
            ))}
          </div>
        ))}
        <div className="zv-fe-kasten-gruppe zv-fe-eigene">
          <div className="zv-gruppenlabel">Eigene Bausteine</div>
          {eigene.map((eb) => (
            <div key={eb.id} className="zv-fe-eigen" data-eigener-baustein={eb.name}>
              <button
                type="button"
                className="zv-fe-kasten-knopf"
                title="Fügt eine Kopie ein. Spätere Änderungen am gemerkten Baustein wirken nicht in dieses Formular."
                onPointerDown={(e) => kastenRunter(e, ausEigenem(eb))}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setEigenMenue({ punkt: { x: e.clientX, y: e.clientY }, eb });
                }}
                onClick={() => {
                  if (kastenGezogen.current) {
                    kastenGezogen.current = false;
                    return;
                  }
                  eigenenEinsetzen(eb, null, true);
                }}
              >
                <IGemerkt size={14} />
                {eb.name}
              </button>
              <button
                type="button"
                className="zv-icon-btn zv-fe-eigen-mehr"
                aria-label={`Aktionen für ${eb.name}`}
                aria-haspopup="menu"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setEigenMenue({ punkt: { x: r.left, y: r.bottom + 2 }, eb });
                }}
              >
                <IMehrAktionen size={15} />
              </button>
            </div>
          ))}
          {eigene.length === 0 && <p className="zv-fe-kasten-tipp">Rechtsklick auf einen Baustein › „Als eigenen Baustein merken“. Er steht dann in jedem Formular zur Verfügung.</p>}
          {eigenFehler && (
            <p className="zv-hinweis zv-hinweis-fehler">
              <IFehler />
              {eigenFehler}
            </p>
          )}
        </div>
        <p className="zv-fe-kasten-tipp">
          Ziehen Sie einen Baustein an die Stelle, an die er soll. Ein Klick fügt ihn hinter dem gewählten Baustein ein, bei einem gewählten Abschnitt darin.
        </p>
      </aside>

      <section className="zv-fe-mitte" aria-label="Formular" ref={mitteRef}>
        <div className="zv-fe-mitte-kopf">
          <div className="zv-segmented" role="tablist" aria-label="Ansicht">
            <button type="button" role="tab" aria-selected={ansicht === "aufbau"} className={ansicht === "aufbau" ? "active" : ""} onClick={() => setAnsicht("aufbau")}>
              Aufbau
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={ansicht === "ausprobieren"}
              className={ansicht === "ausprobieren" ? "active" : ""}
              onClick={() => setAnsicht("ausprobieren")}
            >
              Ausprobieren
            </button>
          </div>
          {/* Am Handy ist links kein Platz fuer den Baukasten: er kommt als Bogen von unten (Konzept 5). */}
          <button
            type="button"
            className="zv-btn zv-btn-klein zv-fe-handy-neu"
            aria-haspopup="menu"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setPlus({ punkt: { x: r.left, y: r.bottom + 2 }, ziel: null });
            }}
          >
            <INeu size={14} />
            Baustein
          </button>
          <span className="zv-fe-kopf-rechts">
            <span className="zv-fe-status" aria-live="polite">
              {status}
            </span>
            <button type="button" className="zv-icon-btn" onClick={zuruecknehmen} disabled={!kannZurueck} aria-label="Rückgängig" title="Rückgängig (⌘Z)">
              <IRueckgaengig />
            </button>
            <button type="button" className="zv-icon-btn" onClick={wiederholen} disabled={!kannVor} aria-label="Wiederholen" title="Wiederholen (⇧⌘Z)">
              <IWiederholen />
            </button>
          </span>
        </div>
        {ansicht === "aufbau" ? (
          definition.bausteine.length === 0 ? (
            <div className={`zv-fe-leer${geist ? " zv-fe-leer-ziel" : ""}`}>Noch leer. Ziehen Sie links einen Baustein hierher oder klicken Sie ihn an, z. B. einen Abschnitt oder eine Frage.</div>
          ) : (
            <ul
              ref={baumRef}
              className={`zv-fe-baum${zug ? " zv-fe-baum-zug" : ""}`}
              onContextMenu={(e) => {
                // Auf freier Flaeche: Einfuegen und Abschnitt hinzufuegen. Auf einer Zeile faengt BaumKnoten es ab.
                if ((e.target as HTMLElement).closest("[data-fe-zeile]")) return;
                e.preventDefault();
                menueOeffnen({ x: e.clientX, y: e.clientY }, null);
              }}
            >
              {definition.bausteine.map((b) => (
                <BaumKnoten
                  key={b.schluessel}
                  b={b}
                  definition={definition}
                  gewaehlt={gewaehlt}
                  zug={zug}
                  onWaehlen={(s) => {
                    if (s === gewaehlt) return;
                    setStartReiter("feld");
                    waehlen(s);
                  }}
                  onGriff={griffRunter}
                  onGriffTaste={griffTaste}
                  onMenue={menueOeffnen}
                  onPlus={(punkt, ziel) => setPlus({ punkt, ziel })}
                  onUmbenennen={beschriftungSetzen}
                />
              ))}
            </ul>
          )
        ) : (
          <Ausprobieren definition={definition} />
        )}
        <KontextMenue
          punkt={menue?.punkt ?? null}
          titel={menue?.schluessel ? `Aktionen für ${auswahl?.beschriftung || "Baustein"}` : "Aktionen im Formular"}
          eintraege={menue ? eintraegeFuer(menue.schluessel) : []}
          onSchliessen={schliessen}
        />
        <KontextMenue punkt={plus?.punkt ?? null} titel="Baustein einfügen" eintraege={plus ? plusEintraege(plus.ziel) : []} onSchliessen={plusSchliessen} />
        <KontextMenue
          punkt={eigenMenue?.punkt ?? null}
          titel={`Aktionen für ${eigenMenue?.eb.name ?? "Baustein"}`}
          eintraege={
            eigenMenue
              ? [
                  { label: "Einfügen", icon: <INeu size={15} />, aktion: () => eigenenEinsetzen(eigenMenue.eb, null, true) },
                  "trenner",
                  {
                    label: "Aus dem Baukasten entfernen",
                    icon: <ILoeschen size={15} />,
                    gefahr: true,
                    aktion: () => void eigenenLoeschen(eigenMenue.eb),
                  },
                ]
              : []
          }
          onSchliessen={eigenMenueSchliessen}
        />
        {merken && (
          <BausteinMerken
            baustein={merken}
            onClose={() => setMerken(null)}
            onGemerkt={(eb) => {
              setEigene((l) => [...l, eb].sort((a, b) => a.name.localeCompare(b.name, "de")));
              setMerken(null);
            }}
          />
        )}
        {geist && (
          // Nur transform: der Geist folgt dem Zeiger ohne Layout-Arbeit (Regel "Bewegung nur über transform").
          <div className="zv-fe-geist" aria-hidden="true" style={{ transform: `translate(${geist.x + 12}px, ${geist.y + 8}px)` }}>
            <INeu size={14} />
            {geist.text}
          </div>
        )}
        {hinweise.length > 0 && (
          <div className="zv-fe-hinweise" role="status">
            <strong>Vor dem Veröffentlichen noch zu klären</strong>
            <ul>
              {hinweise.map((h) => (
                <li key={h}>{h}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <aside className="zv-fe-eigenschaften" aria-label="Eigenschaften">
        {auswahl && pfad ? (
          <Eigenschaften
            key={auswahlNr}
            startReiter={startReiter}
            b={auswahl}
            definition={definition}
            gesperrt={gesperrt.get(auswahl.schluessel) ?? null}
            abschnitte={abschnitte}
            inAbschnitt={pfad.length > 1 ? (holen(definition.bausteine, pfad.slice(0, 1)).schluessel) : ""}
            onAendern={aendern}
            onDefinition={onAendern}
            onEntfernen={() => entfernen()}
            onVerschieben={verschieben}
            onVerlegen={(a) => verlegen(a)}
          />
        ) : (
          <>
            <ZuordnungWahl definition={definition} gesperrt={frueher.length > 0} onAendern={onAendern} />
            <p className="zv-sub">Wählen Sie in der Mitte einen Baustein, um ihn zu bearbeiten.</p>
          </>
        )}
      </aside>
    </div>
  );
}

/**
 * "Als eigenen Baustein merken": nur der Name wird gefragt. Was gemerkt wird,
 * steht im Satz darunter -- vor allem, dass es eine Kopie ist.
 */
function BausteinMerken({ baustein, onClose, onGemerkt }: { baustein: Baustein; onClose: () => void; onGemerkt: (eb: EigenerBausteinDto) => void }) {
  const [name, setName] = useState(baustein.beschriftung || BAUSTEIN_LABEL[baustein.typ]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const anzahl = baustein.typ === "abschnitt" ? baustein.kinder.length : 0;
  async function speichern(e: React.FormEvent) {
    e.preventDefault();
    setLaeuft(true);
    setFehler(null);
    try {
      onGemerkt(await api.eigenenBausteinMerken(name.trim(), baustein));
    } catch (err) {
      setFehler((err as Error).message);
      setLaeuft(false);
    }
  }
  return (
    <Modal titel="Als eigenen Baustein merken" onClose={onClose}>
      <form onSubmit={speichern} className="zv-fe-merken">
        <div className="zv-field">
          <label htmlFor="zv-fe-merken-name">Name im Baukasten</label>
          <input id="zv-fe-merken-name" value={name} maxLength={120} required autoFocus onChange={(e) => setName(e.target.value)} />
        </div>
        <p className="zv-sub">
          {anzahl > 0 ? `Der Abschnitt mit ${anzahl === 1 ? "einem Feld" : `${anzahl} Feldern`}` : "Der Baustein"} steht danach im Baukasten jedes Formulars. Eingefügt wird
          immer eine Kopie: Wer den gemerkten Baustein später entfernt, ändert damit kein Formular.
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

/** Text am Einfuegeschild: sagt in Worten, was beim Loslassen passiert. */
function schildText(name: string, ziel: Ziel | null, art: "einfuegen" | "verschieben"): string {
  if (!ziel) return "";
  if (ziel.lage === "daneben") return `${name} daneben ${art === "einfuegen" ? "einfügen" : "stellen"}`;
  return `${name} hier ${art === "einfuegen" ? "einfügen" : "hin"}`;
}

/**
 * Wozu ein ausgefuelltes Formular gehoert (Konzept dokumentation-formulare,
 * Bild 3A). Steht hier im Aufbau statt in den Einstellungen, weil es Teil der
 * VERSION ist: es aendert, was beim Ausfuellen gefragt wird, und gilt erst ab
 * der naechsten Veroeffentlichung -- bereits ausgefuellte Dokumente behalten ihre.
 */
function ZuordnungWahl({
  definition,
  gesperrt,
  onAendern,
}: {
  definition: FormularDefinition;
  gesperrt: boolean;
  onAendern: (neu: FormularDefinition) => void;
}) {
  const aktuell = zuordnungVon(definition);
  return (
    <fieldset className="zv-fe-zuordnung">
      <legend>Zuordnung</legend>
      <p className="zv-sub">Wozu gehört ein ausgefülltes Dokument?</p>
      {(Object.keys(ZUORDNUNG_LABEL) as FormularZuordnung[]).map((z) => (
        <label key={z} className="zv-checkbox-zeile zv-fe-zuordnung-wahl">
          <input
            type="radio"
            name="zv-fe-zuordnung"
            checked={aktuell === z}
            onChange={() => {
              const neu = { ...definition };
              if (z === "klient") delete neu.zuordnung;
              else neu.zuordnung = z;
              onAendern(neu);
            }}
          />
          <span>
            <strong>{ZUORDNUNG_LABEL[z]}</strong>
            <span className="zv-sub">{ZUORDNUNG_ERKLAERUNG[z]}</span>
          </span>
        </label>
      ))}
      {gesperrt && <p className="zv-protokoll-hilfe">Gilt ab der nächsten veröffentlichten Version. Bereits ausgefüllte Dokumente behalten ihre Zuordnung.</p>}
      {!zuordnungKenntKlient(aktuell) && (
        <p className="zv-protokoll-hilfe">Ohne Klient:in gibt es keine Klienten- und Belegungsdaten zum Anzeigen oder Vorausfüllen.</p>
      )}
    </fieldset>
  );
}
