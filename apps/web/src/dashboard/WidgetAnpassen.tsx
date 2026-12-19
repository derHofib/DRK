import { useState } from "react";
import {
  AUSLASTUNG_DARSTELLUNG_LABEL,
  AUSLASTUNG_DARSTELLUNGEN,
  DIAGRAMM_ART_LABEL,
  DIAGRAMM_ARTEN,
  DIAGRAMM_AUFTEILUNG_LABEL,
  DIAGRAMM_ZEITRAUM_LABEL,
  KENNZAHLEN,
  KU_ZEIGEN_LABEL,
  SCHWELLE_KOSTENUEBERNAHME,
  SCHWELLE_TAGESBERICHT,
  STARTSEITE_HOECHSTENS,
  TERMIN_ZEITRAUM_LABEL,
  WIDGET_GROESSE_LABEL,
  WIDGET_GRUPPE_LABEL,
  WIDGET_STANDORT_MODUS_LABEL,
  WIDGET_TYPEN,
  WIDGET_ZEILEN,
  WIDGETS,
  ZU_ERLEDIGEN_QUELLE_LABEL,
  ZU_ERLEDIGEN_QUELLEN,
  type DiagrammArt,
  type DiagrammAufteilung,
  type DiagrammEinstellung,
  type DiagrammKennzahl,
  type DiagrammZeitraum,
  type KuZeigen,
  type StandortDto,
  type StartseiteWidget,
  type StartseiteWidgetTyp,
  type TerminZeitraum,
  type WidgetEinstellungen,
  type WidgetGroesse,
  type WidgetGruppe,
  type WidgetStandortModus,
  type ZuErledigenQuelle,
} from "@zimmerakte/shared";
import { IAbbrechen, IEinstellungen, INeu, IVerschiebenHoch, IVerschiebenRunter } from "../components/icons";
import { widgetTitel } from "./widgets";
import { AuslastungAnzeige } from "./AuslastungAnzeige";

/**
 * Bedienteile des Bearbeiten-Modus (Konzept Dashboard, Abschnitt "Wie man
 * Widgets anpasst"): Leiste je Widget, Galerie, Daten-Einstellungen und die
 * Liste fuer das Handy. Alles aendert nur den Entwurf; gespeichert wird mit
 * "Fertig".
 */

const GROESSEN: WidgetGroesse[] = ["S", "M", "L"];

/** Leiste oben in jeder Kachel: S/M/L, Zahnrad, Entfernen. */
export function WidgetLeiste({
  widget: w,
  onGroesse,
  onEinstellungen,
  onEntfernen,
}: {
  widget: StartseiteWidget;
  onGroesse: (g: WidgetGroesse) => void;
  onEinstellungen: () => void;
  onEntfernen: () => void;
}) {
  const stufen = GROESSEN.filter((g) => WIDGETS[w.typ].groessen[g]);
  const titel = widgetTitel(w);
  return (
    <>
      {stufen.length > 1 && (
        <div className="zv-segmented zv-widget-groessen" role="group" aria-label={`Größe von ${titel}`}>
          {stufen.map((g) => (
            <button
              key={g}
              type="button"
              className={w.groesse === g ? "active" : ""}
              aria-pressed={w.groesse === g}
              title={WIDGET_GROESSE_LABEL[g]}
              onClick={() => onGroesse(g)}
            >
              {g}
            </button>
          ))}
        </div>
      )}
      <button type="button" className="zv-icon-btn" aria-label={`${titel} einstellen`} title="Einstellen" onClick={onEinstellungen}>
        <IEinstellungen />
      </button>
      <button type="button" className="zv-icon-btn" aria-label={`${titel} entfernen`} title="Entfernen" onClick={onEntfernen}>
        <IAbbrechen />
      </button>
    </>
  );
}

const GRUPPEN: WidgetGruppe[] = ["arbeit", "klienten", "haus", "geld", "team", "auswertung", "gestaltung"];

/**
 * Galerie statt Haken-Liste: Antippen haengt das Widget unten an. Dasselbe
 * Widget darf mehrfach stehen (z. B. Hauskasse je Haus), deshalb zeigt die
 * Galerie nur, wie oft es schon da ist, statt es auszugrauen. Nur Typen, fuer
 * die das Konto das Recht hat -- der Server prueft beim Speichern erneut.
 */
export function WidgetGalerie({
  verfuegbar,
  widgets,
  onHinzufuegen,
}: {
  verfuegbar: StartseiteWidgetTyp[];
  widgets: StartseiteWidget[];
  onHinzufuegen: (typ: StartseiteWidgetTyp) => void;
}) {
  const [suche, setSuche] = useState("");
  const q = suche.trim().toLocaleLowerCase("de");
  const voll = widgets.length >= STARTSEITE_HOECHSTENS;
  const passend = WIDGET_TYPEN.filter((t) => verfuegbar.includes(t)).filter(
    (t) => !q || WIDGETS[t].label.toLocaleLowerCase("de").includes(q) || WIDGETS[t].beschreibung.toLocaleLowerCase("de").includes(q),
  );
  return (
    <div className="zv-galerie">
      <h3>Widget hinzufügen</h3>
      <p className="zv-sub">
        {voll
          ? `Die Seite hat schon ${STARTSEITE_HOECHSTENS} Widgets. Entfernen Sie eines, um ein neues hinzuzufügen.`
          : "Antippen fügt das Widget unten an. Danach können Sie es verschieben und einstellen."}
      </p>
      <div className="zv-field">
        <input type="search" value={suche} onChange={(e) => setSuche(e.target.value)} placeholder="Widget suchen …" aria-label="Widgets durchsuchen" />
      </div>
      {passend.length === 0 && <p className="zv-rand-leer">Kein Widget gefunden.</p>}
      {GRUPPEN.map((g) => {
        const typen = passend.filter((t) => WIDGETS[t].gruppe === g);
        if (typen.length === 0) return null;
        return (
          <section key={g} className="zv-galerie-gruppe" aria-label={WIDGET_GRUPPE_LABEL[g]}>
            <h4 className="zv-gruppenlabel-inline">{WIDGET_GRUPPE_LABEL[g]}</h4>
            <ul>
              {typen.map((t) => {
                const anzahl = widgets.filter((w) => w.typ === t).length;
                return (
                  <li key={t}>
                    <button type="button" className="zv-galerie-eintrag" disabled={voll} onClick={() => onHinzufuegen(t)} data-typ={t}>
                      <span className="zv-galerie-text">
                        <span className="zv-galerie-titel">
                          {WIDGETS[t].label}
                          {anzahl > 0 && <span className="zv-pill">{anzahl === 1 ? "auf der Seite" : `${anzahl}× auf der Seite`}</span>}
                        </span>
                        <span className="zv-todo-meta">{WIDGETS[t].beschreibung}</span>
                      </span>
                      <INeu />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/**
 * Daten-Einstellungen eines Widgets. Jeder Typ zeigt nur die Bausteine, die
 * bei ihm etwas bewirken (WIDGETS[typ].einstellungen) -- der Server lehnt
 * andere ab.
 */
export function WidgetEinstellungenPanel({
  widget: w,
  standorte,
  verfuegbar,
  kennzahlen,
  jePerson,
  onAendern,
}: {
  widget: StartseiteWidget;
  standorte: StandortDto[];
  verfuegbar: StartseiteWidgetTyp[];
  kennzahlen: DiagrammKennzahl[];
  jePerson: boolean;
  onAendern: (einstellungen: WidgetEinstellungen) => void;
}) {
  const def = WIDGETS[w.typ];
  const e = w.einstellungen;
  const hat = (s: keyof WidgetEinstellungen) => def.einstellungen.includes(s);
  const setzen = <K extends keyof WidgetEinstellungen>(schluessel: K, wert: WidgetEinstellungen[K] | undefined) => {
    const naechste = { ...e };
    if (wert === undefined) delete naechste[schluessel];
    else naechste[schluessel] = wert;
    onAendern(naechste);
  };
  const standort = e.standort ?? { modus: "seite" as WidgetStandortModus };
  const schwellen: readonly number[] = w.typ === "kostenuebernahmen" ? SCHWELLE_KOSTENUEBERNAHME : SCHWELLE_TAGESBERICHT;
  const schwelleVorgabe = w.typ === "kostenuebernahmen" ? 90 : 7;
  // Quellen, fuer die das Recht fehlt, liefert der Server ohnehin nicht --
  // anbieten hiesse, einen Schalter ohne Wirkung zu zeigen.
  const quelleTyp: Record<ZuErledigenQuelle, StartseiteWidgetTyp> = {
    meineAufgaben: "meineAufgaben",
    ohneZustaendige: "aufgabenOhneZustaendige",
    freigaben: "freigaben",
    hzl: "hzl",
    tagesberichte: "ohneTagesbericht",
    kostenuebernahmen: "kostenuebernahmen",
  };
  const quellenAngebot = ZU_ERLEDIGEN_QUELLEN.filter((q) => verfuegbar.includes(quelleTyp[q]));
  const quellen = e.quellen ?? ZU_ERLEDIGEN_QUELLEN;
  const zeigen = e.zeigen ?? (["bald", "ohne", "laufend"] as KuZeigen[]);

  return (
    <div className="zv-widget-einstellungen">
      <h3>{widgetTitel(w)} einstellen</h3>
      <p className="zv-sub">{def.beschreibung}</p>

      {hat("titel") && (
        <div className="zv-field">
          <label htmlFor="widget-titel">{w.typ === "ueberschrift" ? "Text der Überschrift" : "Titel"}</label>
          <input
            id="widget-titel"
            type="text"
            maxLength={60}
            value={e.titel ?? ""}
            placeholder={w.typ === "diagramm" && e.diagramm ? KENNZAHLEN[e.diagramm.kennzahl].label : def.label}
            onChange={(ev) => setzen("titel", ev.target.value === "" ? undefined : ev.target.value)}
          />
        </div>
      )}

      {hat("diagramm") && e.diagramm && (
        <DiagrammEinstellungen
          d={e.diagramm}
          kennzahlen={kennzahlen}
          jePerson={jePerson}
          klein={w.groesse === "S"}
          onAendern={(d) => setzen("diagramm", d)}
        />
      )}

      {/* Auswahl mit Vorschau statt Wortliste: "Halbkreis" oder "Jeder Platz
          einzeln" versteht man erst, wenn man es sieht. Klein zeigt die
          Kachel ohnehin nur die Zahl, deshalb dort keine Auswahl. */}
      {hat("darstellung") && w.groesse !== "S" && (
        <fieldset className="zv-widget-feld">
          <legend>Darstellung</legend>
          <div className="zv-auslastung-wahl">
            {AUSLASTUNG_DARSTELLUNGEN.map((d) => (
              <label key={d} className="zv-auslastung-wahl-option">
                <input
                  type="radio"
                  name="widget-darstellung"
                  checked={(e.darstellung ?? "ring") === d}
                  onChange={() => setzen("darstellung", d === "ring" ? undefined : d)}
                />
                <span className="zv-auslastung-wahl-bild" aria-hidden="true">
                  <AuslastungAnzeige gesamt={10} frei={3} darstellung={d} vorschau />
                </span>
                <span className="zv-auslastung-wahl-name">{AUSLASTUNG_DARSTELLUNG_LABEL[d]}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {hat("standort") && (
        <fieldset className="zv-widget-feld">
          <legend>Standort</legend>
          {(Object.keys(WIDGET_STANDORT_MODUS_LABEL) as WidgetStandortModus[]).map((m) => (
            <label key={m} className="zv-checkbox-zeile">
              <input
                type="radio"
                name="widget-standort"
                checked={standort.modus === m}
                onChange={() => setzen("standort", m === "seite" ? undefined : m === "auswahl" ? { modus: m, ids: standort.ids ?? [] } : { modus: m })}
              />
              {WIDGET_STANDORT_MODUS_LABEL[m]}
              {m === "seite" && <span className="zv-todo-meta"> · folgt dem Filter oben</span>}
            </label>
          ))}
          {standort.modus === "auswahl" && (
            <div className="zv-widget-unterwahl">
              {standorte.length === 0 && <p className="zv-todo-meta">Keine Standorte sichtbar.</p>}
              {standorte.map((s) => {
                const ids = standort.ids ?? [];
                return (
                  <label key={s.id} className="zv-checkbox-zeile">
                    <input
                      type="checkbox"
                      checked={ids.includes(s.id)}
                      onChange={(ev) =>
                        setzen("standort", { modus: "auswahl", ids: ev.target.checked ? [...ids, s.id] : ids.filter((x) => x !== s.id) })
                      }
                    />
                    {s.name}
                  </label>
                );
              })}
            </div>
          )}
        </fieldset>
      )}

      {hat("zeigen") && (
        <fieldset className="zv-widget-feld">
          <legend>Zeigen</legend>
          {(Object.keys(KU_ZEIGEN_LABEL) as KuZeigen[]).map((z) => (
            <label key={z} className="zv-checkbox-zeile">
              <input
                type="checkbox"
                checked={zeigen.includes(z)}
                onChange={(ev) => {
                  const neu = ev.target.checked ? [...zeigen, z] : zeigen.filter((x) => x !== z);
                  setzen("zeigen", neu.length === 3 ? undefined : neu);
                }}
              />
              {KU_ZEIGEN_LABEL[z]}
            </label>
          ))}
        </fieldset>
      )}

      {hat("schwelleTage") && (
        <div className="zv-field">
          <label htmlFor="widget-schwelle">{w.typ === "kostenuebernahmen" ? "„Endet bald“ heißt: in höchstens" : "Ohne Bericht seit mindestens"}</label>
          <select
            id="widget-schwelle"
            value={e.schwelleTage ?? schwelleVorgabe}
            onChange={(ev) => setzen("schwelleTage", Number(ev.target.value) === schwelleVorgabe ? undefined : Number(ev.target.value))}
          >
            {schwellen.map((t) => (
              <option key={t} value={t}>
                {t} {t === 1 ? "Tag" : "Tagen"}
              </option>
            ))}
          </select>
        </div>
      )}

      {hat("zeitraum") && (
        <fieldset className="zv-widget-feld">
          <legend>Zeitraum</legend>
          {(Object.keys(TERMIN_ZEITRAUM_LABEL) as TerminZeitraum[]).map((z) => (
            <label key={z} className="zv-checkbox-zeile">
              <input type="radio" name="widget-zeitraum" checked={(e.zeitraum ?? "heute") === z} onChange={() => setzen("zeitraum", z === "heute" ? undefined : z)} />
              {TERMIN_ZEITRAUM_LABEL[z]}
            </label>
          ))}
        </fieldset>
      )}

      {hat("quellen") && (
        <fieldset className="zv-widget-feld">
          <legend>Was in der Liste steht</legend>
          {quellenAngebot.map((q) => (
            <label key={q} className="zv-checkbox-zeile">
              <input
                type="checkbox"
                checked={quellen.includes(q)}
                onChange={(ev) => {
                  const neu = ev.target.checked ? [...quellen, q] : quellen.filter((x) => x !== q);
                  setzen("quellen", ZU_ERLEDIGEN_QUELLEN.every((x) => neu.includes(x)) ? undefined : ZU_ERLEDIGEN_QUELLEN.filter((x) => neu.includes(x)));
                }}
              />
              {ZU_ERLEDIGEN_QUELLE_LABEL[q]}
            </label>
          ))}
        </fieldset>
      )}

      {hat("zeilen") && (
        <div className="zv-field">
          <label htmlFor="widget-zeilen">Höchstens so viele Zeilen</label>
          <select id="widget-zeilen" value={e.zeilen ?? ""} onChange={(ev) => setzen("zeilen", ev.target.value === "" ? undefined : Number(ev.target.value))}>
            <option value="">Alle</option>
            {WIDGET_ZEILEN.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
        </div>
      )}
      <p className="zv-todo-meta">Änderungen gelten nach „Fertig“ auf allen Ihren Geräten.</p>
    </div>
  );
}

/**
 * Kennzahl, Darstellung, Zeitraum, Aufteilung. Was nicht zu den Daten passt,
 * bleibt sichtbar, aber gestrichelt und mit Grund daneben -- so lernt man
 * den Katalog kennen, statt sich ueber fehlende Knoepfe zu wundern. Jede
 * Aenderung ergibt wieder eine Kombination, die der Server annimmt
 * (gleiche Regeln wie widgetSchema in startseite.service.ts).
 */
/** Nur hier ist die Beschriftung waehlbar; Balken, Ring und Zahl zeigen ihre Werte immer. */
const MIT_BESCHRIFTUNG: DiagrammArt[] = ["linie", "flaeche", "saeulen"];

function DiagrammEinstellungen({
  d,
  kennzahlen,
  jePerson,
  klein,
  onAendern,
}: {
  d: DiagrammEinstellung;
  kennzahlen: DiagrammKennzahl[];
  jePerson: boolean;
  klein: boolean;
  onAendern: (d: DiagrammEinstellung) => void;
}) {
  const k = KENNZAHLEN[d.kennzahl];
  const verlauf = k.form(d.art) === "verlauf";
  const summe = d.art === "zahl" || d.art === "tacho";
  const aufteilungen = k.aufteilungen.filter((a) => a !== "person" || jePerson);
  const aufteilung = d.aufteilung ?? k.aufteilungen[0];

  /** Bringt eine Auswahl in eine gueltige Form: was nicht mehr passt, faellt weg. */
  const ordnen = (n: DiagrammEinstellung): DiagrammEinstellung => {
    const kz = KENNZAHLEN[n.kennzahl];
    const art = kz.arten.includes(n.art) ? n.art : kz.arten[0];
    const istVerlauf = kz.form(art) === "verlauf";
    let auf = n.aufteilung && kz.aufteilungen.includes(n.aufteilung) ? n.aufteilung : kz.aufteilungen[0];
    if (auf === "person" && !jePerson) auf = kz.aufteilungen.find((a) => a !== "person") ?? auf;
    if ((art === "zahl" || art === "tacho") && kz.aufteilungen.includes("keine")) auf = "keine";
    const neu: DiagrammEinstellung = { kennzahl: n.kennzahl, art, aufteilung: auf };
    if (istVerlauf) neu.zeitraum = n.zeitraum ?? "12m";
    if (istVerlauf && auf === "keine" && n.vorjahr) neu.vorjahr = true;
    if (n.beschriftung && MIT_BESCHRIFTUNG.includes(art)) neu.beschriftung = true;
    return neu;
  };
  const aendern = (teil: Partial<DiagrammEinstellung>) => onAendern(ordnen({ ...d, ...teil }));

  return (
    <>
      <div className="zv-field">
        <label htmlFor="diagramm-kennzahl">Kennzahl</label>
        <select id="diagramm-kennzahl" value={d.kennzahl} onChange={(ev) => aendern({ kennzahl: ev.target.value as DiagrammKennzahl })}>
          {kennzahlen.map((kz) => (
            <option key={kz} value={kz}>
              {KENNZAHLEN[kz].label}
            </option>
          ))}
        </select>
        <p className="zv-todo-meta">{k.beschreibung}</p>
      </div>

      <fieldset className="zv-widget-feld">
        <legend>Darstellung</legend>
        {klein && <p className="zv-todo-meta">Die kleine Kachel zeigt immer die Zahl. Größer gestellt gilt diese Wahl.</p>}
        <div className="zv-diagramm-arten" role="radiogroup" aria-label="Darstellung">
          {DIAGRAMM_ARTEN.map((a) => {
            const passt = k.arten.includes(a);
            return (
              <button
                key={a}
                type="button"
                role="radio"
                aria-checked={d.art === a}
                aria-disabled={!passt}
                className={`zv-diagramm-art${d.art === a ? " zv-diagramm-art-aktiv" : ""}${passt ? "" : " zv-diagramm-art-passt-nicht"}`}
                onClick={() => passt && aendern({ art: a })}
                title={passt ? undefined : k.warumNicht}
                data-art={a}
              >
                {DIAGRAMM_ART_LABEL[a]}
              </button>
            );
          })}
        </div>
        {k.warumNicht && k.arten.length < DIAGRAMM_ARTEN.length && <p className="zv-todo-meta">Gestrichelt: {k.warumNicht}</p>}
      </fieldset>

      {verlauf && (
        <div className="zv-field">
          <label htmlFor="diagramm-zeitraum">Zeitraum</label>
          <select id="diagramm-zeitraum" value={d.zeitraum ?? "12m"} onChange={(ev) => aendern({ zeitraum: ev.target.value as DiagrammZeitraum })}>
            {(Object.keys(DIAGRAMM_ZEITRAUM_LABEL) as DiagrammZeitraum[]).map((z) => (
              <option key={z} value={z}>
                {DIAGRAMM_ZEITRAUM_LABEL[z]}
              </option>
            ))}
          </select>
        </div>
      )}

      {aufteilungen.length > 1 && !summe && (
        <fieldset className="zv-widget-feld">
          <legend>Aufteilung</legend>
          {aufteilungen.map((a) => (
            <label key={a} className="zv-checkbox-zeile">
              <input type="radio" name="diagramm-aufteilung" checked={aufteilung === a} onChange={() => aendern({ aufteilung: a as DiagrammAufteilung })} />
              {DIAGRAMM_AUFTEILUNG_LABEL[a]}
            </label>
          ))}
          {aufteilung === "haus" && <p className="zv-todo-meta">Höchstens vier Häuser einzeln, der Rest als „Übrige“.</p>}
        </fieldset>
      )}

      {((verlauf && aufteilung === "keine" && d.art !== "tabelle") || MIT_BESCHRIFTUNG.includes(d.art)) && (
        <fieldset className="zv-widget-feld">
          <legend>Anzeige</legend>
          {verlauf && aufteilung === "keine" && d.art !== "tabelle" && (
            <label className="zv-checkbox-zeile">
              <input type="checkbox" checked={!!d.vorjahr} onChange={(ev) => aendern({ vorjahr: ev.target.checked || undefined })} />
              Vorjahr gestrichelt dazu
            </label>
          )}
          {MIT_BESCHRIFTUNG.includes(d.art) && (
            <label className="zv-checkbox-zeile">
              <input type="checkbox" checked={!!d.beschriftung} onChange={(ev) => aendern({ beschriftung: ev.target.checked || undefined })} />
              Werte am Ende beschriften
            </label>
          )}
        </fieldset>
      )}
    </>
  );
}

/**
 * Auf dem Handy ist Ziehen im Raster unpraktisch: dort wird in einer Liste
 * angepasst. Die Reihenfolge ist eigenstaendig (Feld `handy`), damit Umbauen
 * am Rechner das Handy nicht durcheinanderbringt. Hoch/Runter statt Ziehen,
 * weil das mit dem Daumen und mit dem Screenreader gleich gut geht.
 */
export function HandyListe({
  widgets,
  onHoch,
  onRunter,
  onGroesse,
  onEinstellungen,
  onEntfernen,
  onHinzufuegen,
}: {
  widgets: StartseiteWidget[];
  onHoch: (id: string) => void;
  onRunter: (id: string) => void;
  onGroesse: (id: string, g: WidgetGroesse) => void;
  onEinstellungen: (id: string) => void;
  onEntfernen: (id: string) => void;
  onHinzufuegen: () => void;
}) {
  const sortiert = [...widgets].sort((a, b) => a.handy - b.handy);
  return (
    <div className="zv-handy-liste">
      <ol>
        {sortiert.map((w, i) => {
          const stufen = GROESSEN.filter((g) => WIDGETS[w.typ].groessen[g]);
          const titel = widgetTitel(w);
          return (
            <li key={w.id} className="zv-handy-eintrag" data-typ={w.typ}>
              <span className="zv-handy-pfeile">
                <button type="button" className="zv-icon-btn" aria-label={`${titel} nach oben`} disabled={i === 0} onClick={() => onHoch(w.id)}>
                  <IVerschiebenHoch />
                </button>
                <button type="button" className="zv-icon-btn" aria-label={`${titel} nach unten`} disabled={i === sortiert.length - 1} onClick={() => onRunter(w.id)}>
                  <IVerschiebenRunter />
                </button>
              </span>
              <span className="zv-handy-text">
                <span className="zv-todo-titel">{titel}</span>
                {stufen.length > 1 ? (
                  <select
                    className="zv-handy-groesse"
                    aria-label={`Größe von ${titel}`}
                    value={w.groesse ?? ""}
                    onChange={(e) => onGroesse(w.id, e.target.value as WidgetGroesse)}
                  >
                    {stufen.map((g) => (
                      <option key={g} value={g}>
                        {WIDGET_GROESSE_LABEL[g].toLocaleLowerCase("de")}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="zv-todo-meta">{w.groesse ? WIDGET_GROESSE_LABEL[w.groesse].toLocaleLowerCase("de") : "Überschrift"}</span>
                )}
              </span>
              <button type="button" className="zv-icon-btn" aria-label={`${titel} einstellen`} onClick={() => onEinstellungen(w.id)}>
                <IEinstellungen />
              </button>
              <button type="button" className="zv-icon-btn" aria-label={`${titel} entfernen`} onClick={() => onEntfernen(w.id)}>
                <IAbbrechen />
              </button>
            </li>
          );
        })}
      </ol>
      <button type="button" className="zv-btn zv-btn-sekundaer" onClick={onHinzufuegen}>
        <INeu />
        Widget hinzufügen
      </button>
    </div>
  );
}
