import { FormEvent, useEffect, useMemo, useState } from "react";
import type {
  StandortBarrierefreiheit,
  ZimmerAngabenEingabe,
  ZimmerArt,
  ZimmerInventarEingabe,
  ZimmerInventarZustand,
  ZimmerListEintragDto,
  ZimmerMerkmalDto,
  ZimmerMieteEingabe,
  ZimmerNummerTrefferDto,
  ZimmerSerieErgebnisDto,
  ZimmerVorlageDto,
  ZimmerZaehlerArt,
  ZimmerZaehlerEingabe,
} from "@zimmerakte/shared";
import {
  STANDORT_BARRIEREFREIHEIT_LABEL,
  ZIMMER_ART_LABEL,
  ZIMMER_INVENTAR_ZUSTAND_LABEL,
  ZIMMER_ZAEHLER_ART_LABEL,
  ZIMMER_ZAEHLER_EINHEIT,
  zimmerSerieNummern,
} from "@zimmerakte/shared";
import { api } from "../../api/client";
import { heuteBerlin } from "../../format";
import { Modal } from "../../components/Modal";
import { Datumsfeld } from "../../components/Datumsfeld";
import {
  IAbbrechen,
  IAktivieren,
  IBelegFoto,
  IBestaetigen,
  IFehler,
  IInfo,
  IInventar,
  IMiete,
  INeu,
  ISchluessel,
  IStandort,
  IZaehler,
  IZimmer,
  IBarrierefrei,
  INotiz,
} from "../../components/icons";

/** Sentinel-Wert im Standort-Select fuer "einen neuen Standort anlegen". */
export const NEUER_STANDORT = "__neu__";

/** Wie der Trigger in migrations/0111 -- hier nur, damit niemand neun Fotos auswaehlt und acht hochlaedt. */
const FOTOS_MAX = 8;

type InventarZeile = { schluessel: number; bezeichnung: string; anzahl: string; zustand: ZimmerInventarZustand };
type ZaehlerZeile = { schluessel: number; art: ZimmerZaehlerArt; nummer: string; stand: string };

let naechsterSchluessel = 1;

/** "1.234,5" und "1234.5" -> 1234.5; leer -> null. Ungueltiges wird NaN und vom Formular gemeldet. */
function zahlLesen(text: string): number | null {
  const t = text.trim().replace(/\s/g, "");
  if (!t) return null;
  const normal = t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t;
  return Number(normal);
}

/** Geld immer in Cent an den Server (migrations/0111) -- nie als Kommazahl, die beim Addieren rundet. */
function centLesen(text: string): number | null {
  const z = zahlLesen(text);
  return z === null || Number.isNaN(z) ? z : Math.round(z * 100);
}

function leerZuNull(text: string): string | null {
  const t = text.trim();
  return t ? t : null;
}

export type ZimmerFormularStandort = { id: string; name: string };

/**
 * „Neues Zimmer“ und „Zimmer bearbeiten“ in EINEM Formular (Konzept
 * 13.12.2026). Vorher gab es zwei getrennte Anlegen-Dialoge (Zimmerseite
 * und Raumplan), der zweite ohne Wohnanschrift -- jede neue Angabe haette
 * zweimal gebaut werden muessen und waere irgendwann nur in einem gelandet.
 *
 * Pflicht bleibt, was vorher Pflicht war (Standort, Nummer). Alles andere
 * ist optional und laesst sich im Steckbrief des Zimmers nachtragen.
 * Zaehler und Miete erscheinen nur bei „Wohnung“: in einem Wohnheimzimmer
 * gibt es keine eigenen Zaehler, und die Miete zahlt dort der Traeger.
 */
export function ZimmerFormular({
  zimmer,
  standorte,
  standardStandortId,
  standardEtage,
  neuerStandortErlaubt = false,
  etagenFuer,
  darfKostenSehen,
  onSchliessen,
  onGespeichert,
}: {
  /** Gesetzt = bearbeiten. Inventar, Zaehler, Miete und Fotos pflegt man dann im Steckbrief. */
  zimmer?: ZimmerListEintragDto;
  standorte: ZimmerFormularStandort[];
  standardStandortId?: string;
  standardEtage?: string;
  neuerStandortErlaubt?: boolean;
  /** Vorschlaege fuer das Etagenfeld; je Standort, weil der Raumplan sie so kennt. */
  etagenFuer?: (standortId: string) => string[];
  darfKostenSehen: boolean;
  onSchliessen: () => void;
  /** id des angelegten, bearbeiteten oder wieder aktivierten Zimmers; null nach einer Serie. */
  onGespeichert: (zimmerId: string | null) => void;
}) {
  const bearbeiten = zimmer !== undefined;
  const [serie, setSerie] = useState(false);
  const [standortId, setStandortId] = useState(
    zimmer?.standortId ??
      (standorte.some((s) => s.id === standardStandortId) ? standardStandortId! : standorte[0]?.id ?? NEUER_STANDORT),
  );
  const [neuerStandort, setNeuerStandort] = useState({ name: "", strasse: "", plz: "", ort: "" });

  const [art, setArt] = useState<ZimmerArt>(zimmer?.art ?? "zimmer");
  const [nummer, setNummer] = useState(zimmer?.nummer ?? "");
  const [von, setVon] = useState("");
  const [bis, setBis] = useState("");
  const [etage, setEtage] = useState(zimmer?.etage ?? standardEtage ?? "EG");
  const [kapazitaet, setKapazitaet] = useState("1");
  const [bezeichnung, setBezeichnung] = useState(zimmer?.bezeichnung ?? "");
  const [anschrift, setAnschrift] = useState(zimmer?.anschrift ?? "");

  const [flaeche, setFlaeche] = useState(zimmer?.flaecheQm != null ? String(zimmer.flaecheQm).replace(".", ",") : "");
  const [barrierefreiheit, setBarrierefreiheit] = useState<StandortBarrierefreiheit | "">(zimmer?.barrierefreiheit ?? "");
  const [barrierefreiheitHinweis, setBarrierefreiheitHinweis] = useState("");
  const [merkmalIds, setMerkmalIds] = useState<string[]>(zimmer?.merkmalIds ?? []);
  const [merkmale, setMerkmale] = useState<ZimmerMerkmalDto[]>([]);

  const [inventar, setInventar] = useState<InventarZeile[]>([]);
  const [inventarVorschlaege, setInventarVorschlaege] = useState<string[]>([]);
  const [schluesselAnzahl, setSchluesselAnzahl] = useState("");
  const [schluesselKennung, setSchluesselKennung] = useState("");

  const [zaehler, setZaehler] = useState<ZaehlerZeile[]>([]);
  const [zaehlerDatum, setZaehlerDatum] = useState(heuteBerlin());
  const [miete, setMiete] = useState({ kalt: "", nebenkosten: "", giltAb: heuteBerlin(), vermieter: "", kontakt: "" });

  const [fotos, setFotos] = useState<File[]>([]);
  const [hinweise, setHinweise] = useState("");
  const [vorlagen, setVorlagen] = useState<ZimmerVorlageDto[]>([]);
  const [vorlageId, setVorlageId] = useState<string | null>(null);

  const [treffer, setTreffer] = useState<ZimmerNummerTrefferDto | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);
  const [serienErgebnis, setSerienErgebnis] = useState<ZimmerSerieErgebnisDto | null>(null);
  // Bearbeiten: die Liste kennt Hinweise, Schluessel und den Barrierefreiheits-
  // Hinweis nicht (Listenantwort klein halten) -- erst aus dem Steckbrief laden,
  // sonst wuerde Speichern sie mit leeren Feldern ueberschreiben.
  const [steckbriefGeladen, setSteckbriefGeladen] = useState(!bearbeiten);

  useEffect(() => {
    api.zimmerMerkmale().then(setMerkmale).catch(() => setMerkmale([]));
    if (!bearbeiten) {
      api.zimmerInventarVorschlaege().then(setInventarVorschlaege).catch(() => {});
      api.zimmerVorlagen().then(setVorlagen).catch(() => {});
    }
    if (zimmer) {
      api
        .zimmerSteckbrief(zimmer.id)
        .then((s) => {
          setBarrierefreiheitHinweis(s.barrierefreiheitHinweis ?? "");
          setSchluesselAnzahl(s.schluesselAnzahl != null ? String(s.schluesselAnzahl) : "");
          setSchluesselKennung(s.schluesselKennung ?? "");
          setHinweise(s.hinweise ?? "");
          setSteckbriefGeladen(true);
        })
        .catch((err) => setFehler(err instanceof Error ? err.message : "Angaben konnten nicht geladen werden."));
    }
    // nur beim Oeffnen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Doppelte Nummer schon beim Tippen melden, nicht erst beim Speichern --
  // und bei einer deaktivierten gleich „wieder aktivieren“ anbieten, statt
  // eine Fehlermeldung ohne sichtbares Zimmer (Befund im Konzept).
  useEffect(() => {
    setTreffer(null);
    const n = nummer.trim();
    if (serie || !n || standortId === NEUER_STANDORT) return;
    if (zimmer && zimmer.standortId === standortId && n === zimmer.nummer) return;
    let abgebrochen = false;
    const t = setTimeout(() => {
      api
        .zimmerNummernPruefen(standortId, [n])
        .then((liste) => {
          if (abgebrochen) return;
          setTreffer(liste.find((x) => x.zimmerId !== zimmer?.id) ?? null);
        })
        .catch(() => {});
    }, 350);
    return () => {
      abgebrochen = true;
      clearTimeout(t);
    };
  }, [nummer, standortId, serie, zimmer]);

  const wohnung = art === "wohnung";
  // Dieselbe Rechnung wie in der API: Vorschau und Anlage meinen dieselben Nummern.
  const serienVorschau = von.trim() && bis.trim() ? zimmerSerieNummern(von, bis) : null;
  const serienNummern = serienVorschau && "nummern" in serienVorschau ? serienVorschau.nummern : [];
  const serienFehler = serienVorschau && "fehler" in serienVorschau ? serienVorschau.fehler : null;
  const serieAnzahl = serienNummern.length;
  const standortName = standortId === NEUER_STANDORT ? neuerStandort.name.trim() : standorte.find((s) => s.id === standortId)?.name;

  const sichtbareMerkmale = useMemo(
    () => merkmale.filter((m) => m.aktiv || merkmalIds.includes(m.id)),
    [merkmale, merkmalIds],
  );

  /**
   * Vorlage (migrations/0112) fuellt nur vor -- alles bleibt danach im Dialog
   * aenderbar, und das Zimmer merkt sich die Vorlage nicht. Ausgeblendete
   * Merkmale fallen weg, weil ein neues Zimmer sie nicht mehr bekommen darf.
   */
  function vorlageAnwenden(v: ZimmerVorlageDto) {
    setVorlageId(v.id);
    setArt(v.art);
    setKapazitaet(String(v.kapazitaet));
    setFlaeche(v.flaecheQm != null ? String(v.flaecheQm).replace(".", ",") : "");
    setBarrierefreiheit(v.barrierefreiheit ?? "");
    setSchluesselAnzahl(v.schluesselAnzahl != null ? String(v.schluesselAnzahl) : "");
    setMerkmalIds(v.merkmalIds.filter((id) => merkmale.some((m) => m.id === id && m.aktiv)));
    setInventar(v.inventar.map((i) => ({ schluessel: naechsterSchluessel++, bezeichnung: i.bezeichnung, anzahl: String(i.anzahl), zustand: i.zustand })));
  }

  function merkmalUmschalten(id: string) {
    setMerkmalIds((alt) => (alt.includes(id) ? alt.filter((x) => x !== id) : [...alt, id]));
  }

  function angaben(): ZimmerAngabenEingabe {
    const flaecheQm = zahlLesen(flaeche);
    if (flaecheQm !== null && (Number.isNaN(flaecheQm) || flaecheQm <= 0)) throw new Error("Bitte die Fläche als Zahl angeben, z. B. 18,5.");
    const schluessel = schluesselAnzahl.trim() ? Number(schluesselAnzahl) : null;
    if (schluessel !== null && (!Number.isInteger(schluessel) || schluessel < 0)) throw new Error("Bitte die Anzahl der Schlüssel als ganze Zahl angeben.");
    return {
      art,
      bezeichnung: leerZuNull(bezeichnung),
      flaecheQm,
      barrierefreiheit: barrierefreiheit || null,
      barrierefreiheitHinweis: leerZuNull(barrierefreiheitHinweis),
      schluesselAnzahl: schluessel,
      schluesselKennung: leerZuNull(schluesselKennung),
      hinweise: leerZuNull(hinweise),
      merkmalIds,
    };
  }

  function inventarEingabe(): ZimmerInventarEingabe[] {
    return inventar
      .filter((z) => z.bezeichnung.trim())
      .map((z) => {
        const anzahl = Number(z.anzahl || "1");
        if (!Number.isInteger(anzahl) || anzahl < 1) throw new Error(`Bitte bei „${z.bezeichnung.trim()}“ eine Anzahl ab 1 angeben.`);
        return { bezeichnung: z.bezeichnung.trim(), anzahl, zustand: z.zustand };
      });
  }

  function zaehlerEingabe(): ZimmerZaehlerEingabe[] {
    return zaehler.map((z) => {
      const stand = zahlLesen(z.stand);
      if (stand !== null && (Number.isNaN(stand) || stand < 0)) throw new Error(`Bitte beim Zähler ${ZIMMER_ZAEHLER_ART_LABEL[z.art]} einen Stand als Zahl angeben.`);
      return { art: z.art, nummer: leerZuNull(z.nummer), stand, abgelesenAm: stand !== null ? zaehlerDatum : null };
    });
  }

  function mieteEingabe(): ZimmerMieteEingabe | null {
    if (!darfKostenSehen || !miete.kalt.trim()) return null;
    const kalt = centLesen(miete.kalt);
    const nk = centLesen(miete.nebenkosten) ?? 0;
    if (kalt === null || Number.isNaN(kalt) || Number.isNaN(nk) || kalt < 0 || nk < 0) throw new Error("Bitte Kaltmiete und Nebenkosten als Betrag angeben, z. B. 420,00.");
    return { kaltmieteCent: kalt, nebenkostenCent: nk, giltAb: miete.giltAb, vermieter: leerZuNull(miete.vermieter), vermieterKontakt: leerZuNull(miete.kontakt) };
  }

  async function zielStandort(): Promise<string> {
    if (standortId !== NEUER_STANDORT) return standortId;
    const s = await api.standortAnlegen({
      name: neuerStandort.name.trim(),
      strasse: neuerStandort.strasse.trim(),
      plz: neuerStandort.plz.trim() || null,
      ort: neuerStandort.ort.trim() || null,
    });
    // Ab hier existiert der Standort: ein zweiter Versuch nach einem Fehler
    // beim Zimmer darf ihn nicht noch einmal anlegen.
    setStandortId(s.id);
    return s.id;
  }

  async function speichern(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFehler(null);
    if (treffer) {
      setFehler(treffer.aktiv ? `„${treffer.vorhandeneNummer}“ gibt es an diesem Standort schon.` : `„${treffer.vorhandeneNummer}“ ist deaktiviert. Bitte wieder aktivieren statt neu anlegen.`);
      return;
    }
    setSpeichert(true);
    try {
      const gemeinsam = angaben();
      if (zimmer) {
        await api.zimmerAktualisieren(zimmer.id, {
          ...gemeinsam,
          nummer: nummer.trim(),
          etage: etage.trim() || undefined,
          anschrift: leerZuNull(anschrift),
        });
        onGespeichert(zimmer.id);
        return;
      }
      if (serie) {
        if (!serieAnzahl) throw new Error(serienFehler ?? "Bitte „von“ und „bis“ angeben, z. B. 101 bis 112 oder 0.001 bis 0.012.");
        const ergebnis = await api.zimmerSerie({
          ...gemeinsam,
          standortId: await zielStandort(),
          von: von.trim(),
          bis: bis.trim(),
          etage: etage.trim() || undefined,
          kapazitaet: Number(kapazitaet) || 1,
          inventar: inventarEingabe(),
          vorlageId,
        });
        setSerienErgebnis(ergebnis);
        return;
      }
      const inv = inventarEingabe();
      const zae = wohnung ? zaehlerEingabe() : [];
      const mie = wohnung ? mieteEingabe() : null;
      const neu = await api.zimmerAnlegen({
        ...gemeinsam,
        standortId: await zielStandort(),
        nummer: nummer.trim(),
        etage: etage.trim() || undefined,
        kapazitaet: Number(kapazitaet) || 1,
        anschrift: leerZuNull(anschrift),
        inventar: inv,
        zaehler: zae,
        miete: mie,
        vorlageId,
      });
      // Fotos erst nach dem Zimmer: sie brauchen seine id, und ein
      // fehlgeschlagenes Foto soll das Zimmer nicht zuruecknehmen.
      const fehlgeschlagen: string[] = [];
      for (const datei of fotos.slice(0, FOTOS_MAX)) {
        try {
          await api.zimmerFotoHochladen(neu.id, datei, null);
        } catch {
          fehlgeschlagen.push(datei.name);
        }
      }
      if (fehlgeschlagen.length) {
        setFehler(`${neu.nummer} ist angelegt, aber ${fehlgeschlagen.length === 1 ? "ein Foto" : `${fehlgeschlagen.length} Fotos`} ließ sich nicht hochladen (${fehlgeschlagen.join(", ")}). Im Steckbrief erneut versuchen.`);
        setSerienErgebnis({ angelegt: [neu.nummer], uebersprungen: [] });
        return;
      }
      onGespeichert(neu.id);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Zimmer konnte nicht gespeichert werden.");
    } finally {
      setSpeichert(false);
    }
  }

  async function wiederAktivieren() {
    if (!treffer) return;
    setSpeichert(true);
    setFehler(null);
    try {
      await api.zimmerReaktivieren(treffer.zimmerId);
      onGespeichert(treffer.zimmerId);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Zimmer konnte nicht wieder aktiviert werden.");
      setSpeichert(false);
    }
  }

  if (serienErgebnis) {
    return (
      <Modal titel={serie ? "Zimmer angelegt" : `${serienErgebnis.angelegt[0]} angelegt`} onClose={() => onGespeichert(null)}>
        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler" role="alert">
            <IFehler />
            {fehler}
          </div>
        )}
        {serie && (
          <p className="zv-topf-klartext" data-testid="zimmer-serie-ergebnis">
            {serienErgebnis.angelegt.length === 0 ? (
              <>Kein Zimmer angelegt.</>
            ) : (
              <>
                <strong>{serienErgebnis.angelegt.length} Zimmer</strong> angelegt ({serienErgebnis.angelegt.join(", ")}).
              </>
            )}
            {serienErgebnis.uebersprungen.length > 0 && (
              <>
                {" "}Übersprungen, weil es sie schon gibt: {serienErgebnis.uebersprungen.join(", ")}.
              </>
            )}
          </p>
        )}
        <div className="zv-aufgabe-formular-fuss">
          <button type="button" className="zv-btn" onClick={() => onGespeichert(null)} autoFocus>
            <IBestaetigen />
            Fertig
          </button>
        </div>
      </Modal>
    );
  }

  const titel = bearbeiten ? `${zimmer.nummer} bearbeiten` : "Neues Zimmer";

  return (
    <Modal titel={titel} onClose={onSchliessen}>
      <form className="zv-klient-neu zv-zimmer-formular" onSubmit={speichern} aria-busy={!steckbriefGeladen}>
        <h3 className="zv-klient-neu-abschnitt">
          <IZimmer /> Grunddaten
        </h3>

        {!bearbeiten && (
          <div className="zv-segmented zv-zimmer-formular-wahl" role="group" aria-label="Wie viele Zimmer">
            {([false, true] as const).map((s) => (
              <button key={String(s)} type="button" className={serie === s ? "active" : undefined} aria-pressed={serie === s} onClick={() => setSerie(s)}>
                {s ? "Mehrere (Serie)" : "Ein Zimmer"}
              </button>
            ))}
          </div>
        )}

        {!bearbeiten && vorlagen.length > 0 && (
          <div className="zv-field">
            <span className="zv-field-label" id="zf-vorlage-label">Vorlage</span>
            <div className="zv-regel-chips" role="group" aria-labelledby="zf-vorlage-label">
              {vorlagen.map((v) => (
                <button key={v.id} type="button" className="zv-regel-chip" aria-pressed={vorlageId === v.id} onClick={() => vorlageAnwenden(v)}>
                  {vorlageId === v.id && <IBestaetigen />}
                  {v.name}
                </button>
              ))}
            </div>
          </div>
        )}

        {!bearbeiten && (standorte.length > 1 || neuerStandortErlaubt) && (
          <div className="zv-field">
            <label htmlFor="zf-standort">Standort</label>
            <select id="zf-standort" value={standortId} onChange={(e) => setStandortId(e.target.value)}>
              {standorte.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
              {neuerStandortErlaubt && <option value={NEUER_STANDORT}>+ Neuen Standort anlegen…</option>}
            </select>
          </div>
        )}
        {standortId === NEUER_STANDORT && !bearbeiten && (
          <>
            <div className="zv-field">
              <label htmlFor="zf-standort-name">Name des Standorts</label>
              <input id="zf-standort-name" value={neuerStandort.name} onChange={(e) => setNeuerStandort({ ...neuerStandort, name: e.target.value })} placeholder="z. B. Wohnheim Nordstraße" required autoFocus />
            </div>
            <div className="zv-field">
              <label htmlFor="zf-standort-strasse">Straße und Hausnummer</label>
              <input id="zf-standort-strasse" value={neuerStandort.strasse} onChange={(e) => setNeuerStandort({ ...neuerStandort, strasse: e.target.value })} autoComplete="street-address" required />
            </div>
            <div className="zv-field-row">
              <div className="zv-field">
                <label htmlFor="zf-standort-plz">PLZ</label>
                <input id="zf-standort-plz" value={neuerStandort.plz} onChange={(e) => setNeuerStandort({ ...neuerStandort, plz: e.target.value })} inputMode="numeric" pattern="[0-9]{5}" maxLength={5} required />
              </div>
              <div className="zv-field">
                <label htmlFor="zf-standort-ort">Ort</label>
                <input id="zf-standort-ort" value={neuerStandort.ort} onChange={(e) => setNeuerStandort({ ...neuerStandort, ort: e.target.value })} required />
              </div>
            </div>
          </>
        )}

        <div className="zv-field">
          <span className="zv-field-label" id="zf-art-label">Art</span>
          <div className="zv-segmented" role="group" aria-labelledby="zf-art-label">
            {(Object.keys(ZIMMER_ART_LABEL) as ZimmerArt[])
              // Wohnungen haben eigene Anschrift, Zaehler und Miete -- als Serie ergaebe das zwanzig gleiche Anschriften.
              .filter((a) => !(serie && a === "wohnung"))
              .map((a) => (
                <button key={a} type="button" className={art === a ? "active" : undefined} aria-pressed={art === a} onClick={() => setArt(a)}>
                  {ZIMMER_ART_LABEL[a]}
                </button>
              ))}
          </div>
        </div>

        {serie ? (
          <>
            <div className="zv-field-row">
              <div className="zv-field">
                <label htmlFor="zf-von">Beschriftung von</label>
                <input id="zf-von" value={von} onChange={(e) => setVon(e.target.value)} placeholder="z. B. 0.001" required aria-describedby="zf-serie-hinweis" />
              </div>
              <div className="zv-field">
                <label htmlFor="zf-bis">bis</label>
                <input id="zf-bis" value={bis} onChange={(e) => setBis(e.target.value)} placeholder="z. B. 0.012" required aria-describedby="zf-serie-hinweis" />
              </div>
            </div>
            <p id="zf-serie-hinweis" className="zv-sub">
              Gezählt wird die Zahl am Ende, der Anfang bleibt: 0.001 bis 0.012 ergibt 0.001, 0.002 … 0.012.
            </p>
          </>
        ) : (
          <div className="zv-field">
            <label htmlFor="zf-nummer">Beschriftung</label>
            <input
              id="zf-nummer"
              value={nummer}
              onChange={(e) => setNummer(e.target.value)}
              maxLength={80}
              placeholder={wohnung ? "z. B. Whg. 3 oder Mühlenweg 4" : "z. B. 0.001 oder 101"}
              required
              autoFocus={standortId !== NEUER_STANDORT}
              aria-describedby={treffer ? "zf-nummer-hinweis zf-nummer-treffer" : "zf-nummer-hinweis"}
              aria-invalid={treffer ? true : undefined}
            />
            <p id="zf-nummer-hinweis" className="zv-sub">
              Steht genau so in Listen, Raumplan und Akte, ohne „Zimmer“ davor.
            </p>
          </div>
        )}
        {treffer && (
          <div id="zf-nummer-treffer" className="zv-hinweis zv-hinweis-info zv-zimmer-treffer" role="status">
            <IInfo />
            <span>
              {treffer.aktiv ? (
                <>„{treffer.vorhandeneNummer}“ gibt es an diesem Standort schon.</>
              ) : (
                <>
                  „{treffer.vorhandeneNummer}“ gab es hier schon; es ist deaktiviert. Wieder aktivieren behält seine Belegungen und Aufgaben.
                </>
              )}
            </span>
            {!treffer.aktiv && !bearbeiten && (
              <button type="button" className="zv-btn zv-btn-klein zv-btn-sekundaer" onClick={wiederAktivieren} disabled={speichert}>
                <IAktivieren />
                Wieder aktivieren
              </button>
            )}
          </div>
        )}

        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="zf-etage">Etage</label>
            <input id="zf-etage" value={etage} onChange={(e) => setEtage(e.target.value)} list="zf-etagen" placeholder="z. B. EG" />
            <datalist id="zf-etagen">
              {(etagenFuer?.(standortId) ?? []).map((e) => (
                <option key={e} value={e} />
              ))}
            </datalist>
          </div>
          {!bearbeiten && (
            <div className="zv-field">
              <label htmlFor="zf-kapazitaet">Plätze</label>
              <input id="zf-kapazitaet" value={kapazitaet} onChange={(e) => setKapazitaet(e.target.value)} type="number" min={1} max={12} />
            </div>
          )}
        </div>

        <div className="zv-field">
          <label htmlFor="zf-bezeichnung">
            Bezeichnung <span className="zv-optional">(optional)</span>
          </label>
          <input id="zf-bezeichnung" value={bezeichnung} onChange={(e) => setBezeichnung(e.target.value)} maxLength={80} placeholder="z. B. Eckzimmer mit Balkon" />
        </div>

        {!serie && (
          <div className="zv-field">
            <label htmlFor="zf-anschrift">
              {wohnung ? "Anschrift der Wohnung" : "Eigene Wohnanschrift"} {!wohnung && <span className="zv-optional">(optional)</span>}
            </label>
            <input id="zf-anschrift" value={anschrift} onChange={(e) => setAnschrift(e.target.value)} placeholder="Straße Nr., PLZ Ort" required={wohnung} aria-describedby="zf-anschrift-hinweis" />
            <p id="zf-anschrift-hinweis" className="zv-sub">
              {wohnung ? "Wohnungen liegen meist nicht unter der Anschrift des Standorts." : "Nur wenn das Zimmer nicht unter der Anschrift des Standorts liegt."}
            </p>
          </div>
        )}

        <details className="zv-klient-neu-gruppe" open={bearbeiten || vorlageId ? true : undefined}>
          <summary className="zv-klient-neu-abschnitt">
            <IBarrierefrei /> Ausstattung <span className="zv-optional">(optional)</span>
          </summary>
          <div className="zv-field-row">
            <div className="zv-field">
              <label htmlFor="zf-flaeche">Fläche in m²</label>
              <input id="zf-flaeche" value={flaeche} onChange={(e) => setFlaeche(e.target.value)} inputMode="decimal" placeholder="z. B. 18,5" />
            </div>
            <div className="zv-field">
              <label htmlFor="zf-barrierefrei">Barrierefrei</label>
              <select id="zf-barrierefrei" value={barrierefreiheit} onChange={(e) => setBarrierefreiheit(e.target.value as StandortBarrierefreiheit | "")}>
                <option value="">Keine Angabe</option>
                {(Object.keys(STANDORT_BARRIEREFREIHEIT_LABEL) as StandortBarrierefreiheit[]).map((b) => (
                  <option key={b} value={b}>
                    {STANDORT_BARRIEREFREIHEIT_LABEL[b]}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {barrierefreiheit && barrierefreiheit !== "nicht" && (
            <div className="zv-field">
              <label htmlFor="zf-barrierefrei-hinweis">
                Was genau <span className="zv-optional">(optional)</span>
              </label>
              <input id="zf-barrierefrei-hinweis" value={barrierefreiheitHinweis} onChange={(e) => setBarrierefreiheitHinweis(e.target.value)} placeholder="z. B. bodengleiche Dusche, Tür 90 cm" />
            </div>
          )}
          <div className="zv-field">
            <span className="zv-field-label" id="zf-merkmale-label">Merkmale</span>
            {sichtbareMerkmale.length === 0 ? (
              <p className="zv-sub">Noch keine Merkmale. Die Liste pflegen Sie unter Typen &amp; Listen.</p>
            ) : (
              <div className="zv-regel-chips" role="group" aria-labelledby="zf-merkmale-label">
                {sichtbareMerkmale.map((m) => (
                  <button key={m.id} type="button" className="zv-regel-chip" aria-pressed={merkmalIds.includes(m.id)} onClick={() => merkmalUmschalten(m.id)}>
                    {merkmalIds.includes(m.id) && <IBestaetigen />}
                    {m.bezeichnung}
                  </button>
                ))}
              </div>
            )}
          </div>
        </details>

        <details className="zv-klient-neu-gruppe" open={bearbeiten || vorlageId ? true : undefined}>
          <summary className="zv-klient-neu-abschnitt">
            <IInventar /> {bearbeiten ? "Schlüssel" : "Inventar und Schlüssel"} <span className="zv-optional">(optional)</span>
          </summary>
          {!bearbeiten && (
            <>
              {inventar.length > 0 && (
                <ul className="zv-field zv-zimmer-inventar-zeilen" aria-label="Inventar">
                  {inventar.map((z, i) => (
                    <li key={z.schluessel} className="zv-zimmer-inventar-zeile">
                      <input
                        aria-label={`Gegenstand ${i + 1}`}
                        value={z.bezeichnung}
                        list="zf-inventar-vorschlaege"
                        placeholder="z. B. Bett"
                        onChange={(e) => setInventar(inventar.map((x) => (x.schluessel === z.schluessel ? { ...x, bezeichnung: e.target.value } : x)))}
                      />
                      <input
                        aria-label={`Anzahl Gegenstand ${i + 1}`}
                        value={z.anzahl}
                        type="number"
                        min={1}
                        max={999}
                        onChange={(e) => setInventar(inventar.map((x) => (x.schluessel === z.schluessel ? { ...x, anzahl: e.target.value } : x)))}
                      />
                      <select
                        aria-label={`Zustand Gegenstand ${i + 1}`}
                        value={z.zustand}
                        onChange={(e) => setInventar(inventar.map((x) => (x.schluessel === z.schluessel ? { ...x, zustand: e.target.value as ZimmerInventarZustand } : x)))}
                      >
                        {(Object.keys(ZIMMER_INVENTAR_ZUSTAND_LABEL) as ZimmerInventarZustand[]).map((zu) => (
                          <option key={zu} value={zu}>
                            {ZIMMER_INVENTAR_ZUSTAND_LABEL[zu]}
                          </option>
                        ))}
                      </select>
                      <button type="button" className="zv-icon-btn" aria-label={`Gegenstand ${i + 1} entfernen`} onClick={() => setInventar(inventar.filter((x) => x.schluessel !== z.schluessel))}>
                        <IAbbrechen />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <datalist id="zf-inventar-vorschlaege">
                {inventarVorschlaege.map((v) => (
                  <option key={v} value={v} />
                ))}
              </datalist>
              <button
                type="button"
                className="zv-link-btn zv-zimmer-formular-plus"
                onClick={() => setInventar([...inventar, { schluessel: naechsterSchluessel++, bezeichnung: "", anzahl: "1", zustand: "gut" }])}
              >
                <INeu />
                Gegenstand hinzufügen
              </button>
            </>
          )}
          <div className="zv-field-row">
            <div className="zv-field">
              <label htmlFor="zf-schluessel-anzahl">
                <ISchluessel className="zv-zimmer-label-icon" /> Schlüssel
              </label>
              <input id="zf-schluessel-anzahl" value={schluesselAnzahl} onChange={(e) => setSchluesselAnzahl(e.target.value)} type="number" min={0} max={99} placeholder="Anzahl" />
            </div>
            <div className="zv-field">
              <label htmlFor="zf-schluessel-kennung">Kennung</label>
              <input id="zf-schluessel-kennung" value={schluesselKennung} onChange={(e) => setSchluesselKennung(e.target.value)} placeholder="z. B. S-101" maxLength={80} aria-describedby="zf-schluessel-hinweis" />
            </div>
          </div>
          <p id="zf-schluessel-hinweis" className="zv-sub">
            Nur die Prägung oder Nummer. Tür-, Tresor- oder Alarmcodes gehören nicht hierher.
          </p>
        </details>

        {wohnung && !bearbeiten && (
          <details className="zv-klient-neu-gruppe">
            <summary className="zv-klient-neu-abschnitt">
              <IZaehler /> Zähler{darfKostenSehen ? " und Miete" : ""} <span className="zv-optional">(optional)</span>
            </summary>
            {zaehler.length > 0 && (
              <>
                <ul className="zv-field zv-zimmer-inventar-zeilen" aria-label="Zähler">
                  {zaehler.map((z, i) => (
                    <li key={z.schluessel} className="zv-zimmer-inventar-zeile zv-zimmer-zaehler-zeile">
                      <select
                        aria-label={`Art Zähler ${i + 1}`}
                        value={z.art}
                        onChange={(e) => setZaehler(zaehler.map((x) => (x.schluessel === z.schluessel ? { ...x, art: e.target.value as ZimmerZaehlerArt } : x)))}
                      >
                        {(Object.keys(ZIMMER_ZAEHLER_ART_LABEL) as ZimmerZaehlerArt[]).map((a) => (
                          <option key={a} value={a} disabled={a !== z.art && zaehler.some((x) => x.art === a)}>
                            {ZIMMER_ZAEHLER_ART_LABEL[a]}
                          </option>
                        ))}
                      </select>
                      <input aria-label={`Zählernummer ${i + 1}`} value={z.nummer} placeholder="Zählernummer" onChange={(e) => setZaehler(zaehler.map((x) => (x.schluessel === z.schluessel ? { ...x, nummer: e.target.value } : x)))} />
                      <input aria-label={`Stand Zähler ${i + 1} in ${ZIMMER_ZAEHLER_EINHEIT[z.art]}`} value={z.stand} inputMode="decimal" placeholder={`Stand (${ZIMMER_ZAEHLER_EINHEIT[z.art]})`} onChange={(e) => setZaehler(zaehler.map((x) => (x.schluessel === z.schluessel ? { ...x, stand: e.target.value } : x)))} />
                      <button type="button" className="zv-icon-btn" aria-label={`Zähler ${i + 1} entfernen`} onClick={() => setZaehler(zaehler.filter((x) => x.schluessel !== z.schluessel))}>
                        <IAbbrechen />
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="zv-field">
                  <label htmlFor="zf-zaehler-datum">Abgelesen am</label>
                  <Datumsfeld id="zf-zaehler-datum" value={zaehlerDatum} onChange={setZaehlerDatum} max={heuteBerlin()} />
                </div>
              </>
            )}
            {zaehler.length < Object.keys(ZIMMER_ZAEHLER_ART_LABEL).length && (
              <button
                type="button"
                className="zv-link-btn zv-zimmer-formular-plus"
                onClick={() => {
                  const frei = (Object.keys(ZIMMER_ZAEHLER_ART_LABEL) as ZimmerZaehlerArt[]).find((a) => !zaehler.some((x) => x.art === a))!;
                  setZaehler([...zaehler, { schluessel: naechsterSchluessel++, art: frei, nummer: "", stand: "" }]);
                }}
              >
                <INeu />
                Zähler hinzufügen
              </button>
            )}

            {darfKostenSehen && (
              <>
                <h4 className="zv-zimmer-formular-unterkopf">
                  <IMiete /> Miete
                </h4>
                <div className="zv-field-row">
                  <div className="zv-field">
                    <label htmlFor="zf-kalt">Kaltmiete in €</label>
                    <input id="zf-kalt" value={miete.kalt} onChange={(e) => setMiete({ ...miete, kalt: e.target.value })} inputMode="decimal" placeholder="z. B. 420,00" />
                  </div>
                  <div className="zv-field">
                    <label htmlFor="zf-nk">Nebenkosten in €</label>
                    <input id="zf-nk" value={miete.nebenkosten} onChange={(e) => setMiete({ ...miete, nebenkosten: e.target.value })} inputMode="decimal" placeholder="z. B. 110,00" />
                  </div>
                </div>
                {miete.kalt.trim() && (
                  <>
                    <div className="zv-field">
                      <label htmlFor="zf-miete-ab">Gilt ab</label>
                      <Datumsfeld id="zf-miete-ab" value={miete.giltAb} onChange={(v) => setMiete({ ...miete, giltAb: v })} required />
                    </div>
                    <div className="zv-field-row">
                      <div className="zv-field">
                        <label htmlFor="zf-vermieter">
                          Vermieter:in <span className="zv-optional">(optional)</span>
                        </label>
                        <input id="zf-vermieter" value={miete.vermieter} onChange={(e) => setMiete({ ...miete, vermieter: e.target.value })} />
                      </div>
                      <div className="zv-field">
                        <label htmlFor="zf-vermieter-kontakt">
                          Kontakt <span className="zv-optional">(optional)</span>
                        </label>
                        <input id="zf-vermieter-kontakt" value={miete.kontakt} onChange={(e) => setMiete({ ...miete, kontakt: e.target.value })} placeholder="Telefon oder E-Mail" />
                      </div>
                    </div>
                  </>
                )}
              </>
            )}
          </details>
        )}

        {!bearbeiten && !serie && (
          <details className="zv-klient-neu-gruppe">
            <summary className="zv-klient-neu-abschnitt">
              <IBelegFoto /> Fotos <span className="zv-optional">(optional, bis {FOTOS_MAX})</span>
            </summary>
            <div className="zv-field">
              <label htmlFor="zf-fotos">Fotos auswählen</label>
              <input
                id="zf-fotos"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                onChange={(e) => setFotos(Array.from(e.target.files ?? []).slice(0, FOTOS_MAX))}
                aria-describedby="zf-fotos-hinweis"
              />
              <p id="zf-fotos-hinweis" className="zv-sub">
                {fotos.length > 0 ? `${fotos.length} ${fotos.length === 1 ? "Foto" : "Fotos"} ausgewählt. ` : ""}
                Ort und Kameradaten werden beim Hochladen entfernt. Bitte keine Menschen fotografieren.
              </p>
            </div>
          </details>
        )}

        <details className="zv-klient-neu-gruppe" open={(bearbeiten && Boolean(hinweise)) || undefined}>
          <summary className="zv-klient-neu-abschnitt">
            <INotiz /> Hinweise <span className="zv-optional">(optional)</span>
          </summary>
          <div className="zv-field">
            <label htmlFor="zf-hinweise">Hinweise zum Zimmer</label>
            <textarea id="zf-hinweise" value={hinweise} onChange={(e) => setHinweise(e.target.value)} rows={3} maxLength={2000} placeholder="z. B. Fenster klemmt, Heizung im Winter entlüften" />
          </div>
        </details>

        {!bearbeiten && (standortName || serie) && (
          <p className="zv-topf-klartext" data-testid="zimmer-neu-klartext">
            <IStandort className="zv-zimmer-label-icon" />{" "}
            {serie ? (
              serieAnzahl > 0 ? (
                <>
                  <strong>
                    {serieAnzahl} {ZIMMER_ART_LABEL[art]}
                    {serieAnzahl === 1 ? "" : art === "zimmer" ? "" : "s"}
                  </strong>{" "}
                  ({serienNummern[0]}
                  {serieAnzahl > 1 ? <> bis {serienNummern[serieAnzahl - 1]}</> : null}) {standortName ? <>in {standortName}</> : null}
                  {etage.trim() ? <>, {etage.trim()}</> : null}. Vorhandene Nummern werden übersprungen.
                </>
              ) : (
                <>{serienFehler ?? "Bereich eingeben, z. B. 101 bis 112 oder 0.001 bis 0.012."}</>
              )
            ) : (
              <>
                <strong>{nummer.trim() || "…"}</strong> ({ZIMMER_ART_LABEL[art]}){" "}
                {standortName ? <>in {standortName}</> : null}
                {etage.trim() ? <>, {etage.trim()}</> : null}, {Number(kapazitaet) === 1 ? "1 Platz" : `${Number(kapazitaet) || 1} Plätze`}
                {merkmalIds.length > 0 ? <>, {merkmalIds.length} {merkmalIds.length === 1 ? "Merkmal" : "Merkmale"}</> : null}
                {inventar.filter((z) => z.bezeichnung.trim()).length > 0 ? <>, {inventar.filter((z) => z.bezeichnung.trim()).length} Gegenstände</> : null}.
              </>
            )}
          </p>
        )}

        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler" role="alert">
            <IFehler />
            {fehler}
          </div>
        )}
        <div className="zv-aufgabe-formular-fuss">
          <button type="button" className="zv-btn zv-btn-sekundaer" onClick={onSchliessen}>
            Abbrechen
          </button>
          <button type="submit" className="zv-btn" disabled={speichert || !steckbriefGeladen || Boolean(treffer)}>
            <IBestaetigen />
            {speichert ? "Speichert…" : bearbeiten ? "Speichern" : serie ? (serieAnzahl > 1 ? `${serieAnzahl} Zimmer anlegen` : "Anlegen") : "Anlegen"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
