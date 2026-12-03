import { Fragment, useState, type CSSProperties, type ReactNode } from "react";
import type { KlientListEintragDto, ZimmerListEintragDto } from "@zimmerakte/shared";
import { HZL_RHYTHMUS_LABEL } from "@zimmerakte/shared";
import { FilterAuswahl, FilterPille } from "../../components/Filterleiste";
import {
  IAnsichtBelegung,
  IAnsichtKarten,
  IAnsichtKompakt,
  IAnsichtStandort,
  IAuszahlen,
  IFehler,
  ITabelle,
  IZimmer,
} from "../../components/icons";
import { formatDatum, heuteBerlin } from "../../format";
import { farbtonAusIndex } from "../../personFarbe";
import { Profilbild } from "../../components/Profilbild";

/*
 * Ansichten der Klientenliste. Karten sind der Standard (Rückmeldung Dennis,
 * 30.11.2026, nach den Entwürfen in klientenliste-varianten); die übrigen
 * stecken hinter der Pille „Ansicht“ oben links, damit die Seite nicht von
 * fünf gleichrangigen Knöpfen beherrscht wird.
 *
 * Alle Ansichten bekommen dieselbe gefilterte und sortierte Liste. Filter,
 * Suche, Sortierung und Export gelten also überall gleich; eine Ansicht ist
 * nur eine andere Darstellung, nie eine andere Auswahl.
 */
export type ListenAnsicht = "karten" | "tabelle" | "kompakt" | "standort" | "belegung";

const ANSICHT_LABEL: Record<ListenAnsicht, string> = {
  karten: "Karten",
  tabelle: "Tabelle",
  kompakt: "Kompakt",
  standort: "Nach Standort",
  belegung: "Belegung",
};

const ANSICHT_ICON: Record<ListenAnsicht, ReactNode> = {
  karten: <IAnsichtKarten />,
  tabelle: <ITabelle />,
  kompakt: <IAnsichtKompakt />,
  standort: <IAnsichtStandort />,
  belegung: <IAnsichtBelegung />,
};

/** Im Archiv hat niemand ein Zimmer -- Standort und Belegung wären dort leer. */
const ANSICHTEN_ARCHIV: ListenAnsicht[] = ["karten", "tabelle", "kompakt"];
const ANSICHTEN_AKTIV: ListenAnsicht[] = ["karten", "tabelle", "kompakt", "standort", "belegung"];

/*
 * Je Gerät gemerkt wie Hell/Dunkel und Classic/Modern (theme/theme.ts): wer
 * am Rechner den Zimmerplan nutzt, will am Handy trotzdem Karten. Kein
 * Server-Feld -- es ist eine Bildschirmvorliebe, keine Fachangabe.
 */
const SPEICHER_KEY = "zv-klientenliste-ansicht";

function gespeicherteAnsicht(): ListenAnsicht {
  try {
    const wert = localStorage.getItem(SPEICHER_KEY);
    if (wert && wert in ANSICHT_LABEL) return wert as ListenAnsicht;
  } catch {
    // Privatmodus ohne localStorage -- dann eben der Standard.
  }
  return "karten";
}

export function useListenAnsicht(archiv: boolean): [ListenAnsicht, (a: ListenAnsicht) => void] {
  const [ansicht, setAnsicht] = useState<ListenAnsicht>(gespeicherteAnsicht);
  function waehlen(a: ListenAnsicht) {
    setAnsicht(a);
    try {
      localStorage.setItem(SPEICHER_KEY, a);
    } catch {
      // siehe oben
    }
  }
  // Nicht überschreiben, nur für das Archiv ausweichen: wer aus dem Archiv
  // zurückkommt, findet seinen Zimmerplan wieder.
  const wirksam = archiv && !ANSICHTEN_ARCHIV.includes(ansicht) ? "karten" : ansicht;
  return [wirksam, waehlen];
}

export function AnsichtPille({
  ansicht,
  archiv,
  onWaehlen,
}: {
  ansicht: ListenAnsicht;
  archiv: boolean;
  onWaehlen: (a: ListenAnsicht) => void;
}) {
  const moeglich = archiv ? ANSICHTEN_ARCHIV : ANSICHTEN_AKTIV;
  return (
    <span className="zv-kl-ansicht-pille">
      <FilterPille icon={ANSICHT_ICON[ansicht]} label={`Ansicht: ${ANSICHT_LABEL[ansicht]}`} wert={null}>
        {(schliessen) => (
          <FilterAuswahl
            optionen={moeglich.map((a) => ({ wert: a, label: ANSICHT_LABEL[a] }))}
            gewaehlt={ansicht}
            durchsuchbar={false}
            onWaehlen={(a) => {
              onWaehlen(a);
              schliessen();
            }}
          />
        )}
      </FilterPille>
    </span>
  );
}

/* ------------------------------------------------------------------ */

/**
 * Farbton je Standort, nach demselben goldenen Winkel wie die Personenfarben.
 * Reihenfolge = alphabetisch über alle Standorte der UNGEFILTERTEN Liste,
 * damit ein Standort beim Filtern nicht die Farbe wechselt.
 */
export function standortFarbtoene(klienten: KlientListEintragDto[], zimmer: ZimmerListEintragDto[] | null): Map<string, number> {
  const mitKlienten = [...new Set(klienten.map((k) => k.aktuellesZimmer?.standortName).filter((n): n is string => Boolean(n)))].sort(
    (a, b) => a.localeCompare(b, "de"),
  );
  // Standorte ohne Klient:innen (nur im Zimmerplan sichtbar) hinten anhängen,
  // damit sie die Farben der übrigen nicht verschieben.
  const nurZimmer = [...new Set((zimmer ?? []).map((z) => z.standortName))]
    .filter((n) => !mitKlienten.includes(n))
    .sort((a, b) => a.localeCompare(b, "de"));
  return new Map([...mitKlienten, ...nurZimmer].map((n, i) => [n, farbtonAusIndex(i)]));
}

type Gemeinsam = {
  klienten: KlientListEintragDto[];
  ausgewaehltId: string | null;
  onOeffnen: (id: string) => void;
  farbtoene: Map<string, number>;
};

function klickbar(id: string, onOeffnen: (id: string) => void) {
  return {
    role: "button" as const,
    tabIndex: 0,
    onClick: () => onOeffnen(id),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onOeffnen(id);
      }
    },
  };
}

function initialenVon(k: KlientListEintragDto): string {
  return `${k.vorname.trim().charAt(0)}${k.nachname.trim().charAt(0)}`.toUpperCase();
}

function Avatar({ k, farbtoene, klein }: { k: KlientListEintragDto; farbtoene: Map<string, number>; klein?: boolean }) {
  const ton = k.aktuellesZimmer ? farbtoene.get(k.aktuellesZimmer.standortName) : undefined;
  return (
    <Profilbild
      art="klient"
      id={k.id}
      version={k.bildVersion}
      className={`zv-kl-avatar${klein ? " zv-kl-avatar-klein" : ""}${ton === undefined ? " zv-kl-avatar-neutral" : ""}`}
      style={ton === undefined ? undefined : ({ "--zv-person-h": ton } as CSSProperties)}
    >
      {initialenVon(k)}
    </Profilbild>
  );
}

const MONATE = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
function monatJahr(iso: string): string {
  const [jahr, monat] = iso.split("-");
  return `${MONATE[Number(monat) - 1]} ${jahr}`;
}

/** Eingezogen in den letzten 30 Tagen -- abgeleitet aus dem Einzug, nicht gespeichert (CLAUDE.md, Regel 4). */
function istNeu(k: KlientListEintragDto, heute: string): boolean {
  const einzug = k.aktuellesZimmer?.einzug;
  if (!einzug || einzug > heute) return false;
  return (Date.parse(heute) - Date.parse(einzug)) / 864e5 <= 30;
}

function HzlPill({ k, kurz }: { k: KlientListEintragDto; kurz?: boolean }) {
  // Wöchentlich hervorgehoben: das ist der seltenere und arbeitsintensivere Fall.
  const woechentlich = k.hzlRhythmus === "woechentlich";
  return (
    <span className={`zv-pill ${woechentlich ? "zv-pill-info" : "zv-pill-vergeben"}`}>
      <IAuszahlen />
      {kurz ? (woechentlich ? "HZL wö." : "HZL mtl.") : `HZL ${HZL_RHYTHMUS_LABEL[k.hzlRhythmus].toLowerCase()}`}
    </span>
  );
}

function ZimmerPill({ k }: { k: KlientListEintragDto }) {
  if (!k.aktuellesZimmer)
    return (
      <span className="zv-pill zv-pill-frist">
        <IFehler />
        Kein Zimmer
      </span>
    );
  return (
    <span className="zv-pill zv-pill-vergeben" title={`${k.aktuellesZimmer.nummer} · ${k.aktuellesZimmer.standortName}`}>
      <IZimmer />
      <span className="zv-kl-abschneiden">
        {k.aktuellesZimmer.nummer} · {k.aktuellesZimmer.standortName}
      </span>
    </span>
  );
}

/* --- Karten (Standard) ------------------------------------------- */

export function KlientKarten({ klienten, ausgewaehltId, onOeffnen, farbtoene, archiv }: Gemeinsam & { archiv: boolean }) {
  const heute = heuteBerlin();
  return (
    <div className="zv-kl-raster">
      {klienten.map((k) => (
        <div
          key={k.id}
          className={`zv-kl-karte${ausgewaehltId === k.id ? " zv-kl-aktiv" : ""}`}
          {...klickbar(k.id, onOeffnen)}
        >
          <div className="zv-kl-karte-kopf">
            <Avatar k={k} farbtoene={farbtoene} />
            <div className="zv-kl-wer">
              <strong>
                {k.vorname} {k.nachname}
              </strong>
              <span className="zv-mono">{k.aktenzeichen}</span>
            </div>
          </div>
          <dl className="zv-kl-angaben">
            <dt>Amt</dt>
            <dd>{k.amt}</dd>
            {archiv ? (
              <>
                <dt>Archiviert</dt>
                <dd>{k.archiviertAm ? formatDatum(k.archiviertAm.slice(0, 10)) : "–"}</dd>
              </>
            ) : (
              <>
                <dt>Zimmer</dt>
                <dd title={k.aktuellesZimmer ? `${k.aktuellesZimmer.nummer} · ${k.aktuellesZimmer.standortName}` : undefined}>
                  {k.aktuellesZimmer ? `${k.aktuellesZimmer.nummer} · ${k.aktuellesZimmer.standortName}` : "–"}
                </dd>
                <dt>Einzug</dt>
                <dd>{k.aktuellesZimmer ? monatJahr(k.aktuellesZimmer.einzug) : "–"}</dd>
              </>
            )}
          </dl>
          <div className="zv-kl-chips">
            <HzlPill k={k} />
            {/* Mit Zimmer nur am Handy: dort fallen die Angaben oben weg (27-klienten-ansichten.css). */}
            {!archiv && (k.aktuellesZimmer ? <span className="zv-kl-nur-handy"><ZimmerPill k={k} /></span> : <ZimmerPill k={k} />)}
            {!archiv && istNeu(k, heute) && <span className="zv-pill zv-pill-ok">Neu eingezogen</span>}
          </div>
        </div>
      ))}
    </div>
  );
}

/* --- Kompakt ------------------------------------------------------ */

export function KlientKompakt({
  klienten,
  ausgewaehltId,
  onOeffnen,
  farbtoene,
  archiv,
  buchstaben,
}: Gemeinsam & { archiv: boolean; buchstaben: boolean }) {
  const heute = heuteBerlin();
  let letzter = "";
  return (
    <div className="zv-kl-kompakt">
      {klienten.map((k) => {
        const b = k.nachname.trim().charAt(0).toLocaleUpperCase("de");
        const neuerBuchstabe = buchstaben && b !== letzter;
        letzter = b;
        return (
          <Fragment key={k.id}>
            {neuerBuchstabe && (
              <div className="zv-kl-buchstabe" aria-hidden="true">
                {b}
              </div>
            )}
            <div className={`zv-kl-zeile${ausgewaehltId === k.id ? " zv-kl-aktiv" : ""}`} {...klickbar(k.id, onOeffnen)}>
              <div className="zv-kl-karte-kopf">
                <Avatar k={k} farbtoene={farbtoene} />
                <div className="zv-kl-wer">
                  <strong>
                    {k.vorname} {k.nachname}
                  </strong>
                  <span className="zv-mono">{k.aktenzeichen}</span>
                </div>
              </div>
              <div className="zv-kl-wer zv-kl-amt">
                <span>{k.amt}</span>
                <span className="zv-sub-inline">
                  {archiv
                    ? k.archiviertAm
                      ? `archiviert am ${formatDatum(k.archiviertAm.slice(0, 10))}`
                      : ""
                    : k.aktuellesZimmer
                      ? `seit ${monatJahr(k.aktuellesZimmer.einzug)}`
                      : "kein Einzug erfasst"}
                </span>
              </div>
              <div className="zv-kl-zimmer">{!archiv && <ZimmerPill k={k} />}</div>
              <div className="zv-kl-chips zv-kl-chips-rechts">
                {!archiv && istNeu(k, heute) && <span className="zv-pill zv-pill-ok">Neu eingezogen</span>}
                <HzlPill k={k} />
              </div>
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}

/* --- Gemeinsame Gruppierung für „Nach Standort“ und „Belegung“ ---- */

type Platz = { zimmerId: string; nummer: string; kapazitaet: number | null; klienten: KlientListEintragDto[]; belegt: number; frei: number };
type Standortgruppe = { name: string; plaetze: Platz[]; belegt: number; kapazitaet: number | null };

/*
 * Freie Plätze kommen aus der Zimmerliste (Kapazität minus aktuelle
 * Klient:innen), nicht aus einer gespeicherten Zahl. Ist ein Filter aktiv,
 * zeigen wir sie nicht: „Platz frei“ zwischen den Treffern einer Suche nach
 * „Becker“ wäre Rauschen. Lädt die Zimmerliste nicht (z. B. fehlende
 * Berechtigung), bleibt die Gruppierung aus den Klientendaten -- nur ohne
 * freie Plätze.
 */
function gruppieren(
  sichtbar: KlientListEintragDto[],
  alle: KlientListEintragDto[],
  zimmer: ZimmerListEintragDto[] | null,
  filterAktiv: boolean,
): { gruppen: Standortgruppe[]; ohneZimmer: KlientListEintragDto[] } {
  const proZimmer = new Map<string, KlientListEintragDto[]>();
  for (const k of sichtbar) {
    if (!k.aktuellesZimmer) continue;
    const l = proZimmer.get(k.aktuellesZimmer.id) ?? [];
    l.push(k);
    proZimmer.set(k.aktuellesZimmer.id, l);
  }
  const belegtGesamt = new Map<string, number>();
  for (const k of alle) if (k.aktuellesZimmer) belegtGesamt.set(k.aktuellesZimmer.id, (belegtGesamt.get(k.aktuellesZimmer.id) ?? 0) + 1);

  const standorte = new Map<string, Map<string, Platz>>();
  const platzHolen = (standort: string, id: string, nummer: string, kapazitaet: number | null) => {
    const s = standorte.get(standort) ?? new Map<string, Platz>();
    standorte.set(standort, s);
    const p = s.get(id) ?? { zimmerId: id, nummer, kapazitaet, klienten: [], belegt: 0, frei: 0 };
    s.set(id, p);
    return p;
  };
  if (zimmer && !filterAktiv) {
    for (const z of zimmer) platzHolen(z.standortName, z.id, z.nummer, z.kapazitaet);
  }
  const kapazitaetVon = new Map((zimmer ?? []).map((z) => [z.id, z.kapazitaet]));
  for (const k of sichtbar) {
    if (!k.aktuellesZimmer) continue;
    const p = platzHolen(k.aktuellesZimmer.standortName, k.aktuellesZimmer.id, k.aktuellesZimmer.nummer, kapazitaetVon.get(k.aktuellesZimmer.id) ?? null);
    p.klienten = proZimmer.get(k.aktuellesZimmer.id) ?? [];
  }

  const gruppen: Standortgruppe[] = [...standorte.entries()]
    .sort(([a], [b]) => a.localeCompare(b, "de"))
    .map(([name, plaetzeMap]) => {
      const plaetze = [...plaetzeMap.values()].sort((a, b) => a.nummer.localeCompare(b.nummer, "de", { numeric: true }));
      for (const p of plaetze) p.belegt = belegtGesamt.get(p.zimmerId) ?? 0;
      for (const p of plaetze) p.frei = filterAktiv || p.kapazitaet === null ? 0 : Math.max(0, p.kapazitaet - p.belegt);
      const mitKapazitaet = !filterAktiv && zimmer !== null && plaetze.every((p) => p.kapazitaet !== null);
      return {
        name,
        plaetze,
        belegt: plaetze.reduce((n, p) => n + p.belegt, 0),
        kapazitaet: mitKapazitaet ? plaetze.reduce((n, p) => n + (p.kapazitaet ?? 0), 0) : null,
      };
    });
  return { gruppen, ohneZimmer: sichtbar.filter((k) => !k.aktuellesZimmer) };
}

function Punkt({ ton }: { ton: number | undefined }) {
  return (
    <span
      className={`zv-kl-punkt${ton === undefined ? " zv-kl-punkt-neutral" : ""}`}
      style={ton === undefined ? undefined : ({ "--zv-person-h": ton } as CSSProperties)}
      aria-hidden="true"
    />
  );
}

function Auslastung({ g }: { g: Standortgruppe }) {
  if (g.kapazitaet === null || g.kapazitaet === 0) return null;
  return (
    <span className="zv-kl-auslastung">
      {g.belegt} von {g.kapazitaet} Plätzen belegt
      <span className="zv-kl-balken" aria-hidden="true">
        <i style={{ width: `${Math.min(100, (g.belegt / g.kapazitaet) * 100)}%` }} />
      </span>
    </span>
  );
}

type GruppenProps = Gemeinsam & { alle: KlientListEintragDto[]; zimmer: ZimmerListEintragDto[] | null; filterAktiv: boolean };

/* --- Nach Standort ------------------------------------------------ */

export function KlientNachStandort({ klienten, alle, zimmer, filterAktiv, ausgewaehltId, onOeffnen, farbtoene }: GruppenProps) {
  const heute = heuteBerlin();
  const { gruppen, ohneZimmer } = gruppieren(klienten, alle, zimmer, filterAktiv);
  const zeile = (k: KlientListEintragDto, nummer: string | null) => (
    <div key={k.id} className={`zv-kl-gruppe-zeile${ausgewaehltId === k.id ? " zv-kl-aktiv" : ""}`} {...klickbar(k.id, onOeffnen)}>
      <span className="zv-kl-zimmernr">
        {nummer !== null && <IZimmer />}
        {nummer ?? "–"}
      </span>
      <span className="zv-kl-name">
        <Avatar k={k} farbtoene={farbtoene} klein />
        <span className="zv-kl-abschneiden">
          {k.vorname} {k.nachname}
        </span>
        {istNeu(k, heute) && <span className="zv-pill zv-pill-ok">Neu</span>}
      </span>
      <span className="zv-mono zv-kl-nur-breit">{k.aktenzeichen}</span>
      <span className="zv-kl-abschneiden zv-kl-nur-breit">{k.amt}</span>
      <span className="zv-kl-hzl">
        <HzlPill k={k} />
      </span>
    </div>
  );
  return (
    <div className="zv-kl-gruppen">
      {gruppen.map((g) => (
        <section key={g.name} className="zv-kl-gruppe" aria-label={g.name}>
          <header className="zv-kl-gruppe-kopf">
            <Punkt ton={farbtoene.get(g.name)} />
            <h3>{g.name}</h3>
            <span className="zv-sub-inline">
              {g.plaetze.reduce((n, p) => n + p.klienten.length, 0)} Klient:innen
            </span>
            <Auslastung g={g} />
          </header>
          {g.plaetze.map((p) => (
            <Fragment key={p.zimmerId}>
              {p.klienten.map((k) => zeile(k, p.nummer))}
              {Array.from({ length: p.frei }, (_, i) => (
                <div key={`frei-${i}`} className="zv-kl-gruppe-zeile zv-kl-frei">
                  <span className="zv-kl-zimmernr">
                    <IZimmer />
                    {p.nummer}
                  </span>
                  <span>Platz frei</span>
                </div>
              ))}
            </Fragment>
          ))}
        </section>
      ))}
      {ohneZimmer.length > 0 && (
        <section className="zv-kl-gruppe" aria-label="Ohne Zimmer">
          <header className="zv-kl-gruppe-kopf">
            <Punkt ton={undefined} />
            <h3>Ohne Zimmer</h3>
            <span className="zv-sub-inline">
              {ohneZimmer.length} {ohneZimmer.length === 1 ? "Klient:in" : "Klient:innen"}
            </span>
          </header>
          {ohneZimmer.map((k) => zeile(k, null))}
        </section>
      )}
    </div>
  );
}

/* --- Belegung (Zimmerplan) ---------------------------------------- */

export function KlientBelegung({ klienten, alle, zimmer, filterAktiv, ausgewaehltId, onOeffnen, farbtoene }: GruppenProps) {
  const heute = heuteBerlin();
  const { gruppen, ohneZimmer } = gruppieren(klienten, alle, zimmer, filterAktiv);
  return (
    <>
      <div className="zv-kl-plan">
        {gruppen.map((g) => (
          <section key={g.name} className="zv-kl-plan-spalte" aria-label={g.name}>
            <header>
              <h3>
                <Punkt ton={farbtoene.get(g.name)} />
                {g.name}
              </h3>
              {g.kapazitaet !== null && (
                <span className="zv-sub-inline">
                  {g.belegt} von {g.kapazitaet} Plätzen belegt
                </span>
              )}
            </header>
            {g.plaetze.map((p) => (
              <div key={p.zimmerId} className={`zv-kl-zimmer-kachel${p.klienten.length === 0 ? " zv-kl-zimmer-leer" : ""}`}>
                <div className="zv-kl-zimmer-kopf">
                  <span>{p.nummer}</span>
                  {p.kapazitaet !== null && (
                    <span className="zv-sub-inline">
                      {p.belegt}/{p.kapazitaet}
                    </span>
                  )}
                </div>
                {p.klienten.map((k) => (
                  <div
                    key={k.id}
                    className={`zv-kl-bewohner${ausgewaehltId === k.id ? " zv-kl-aktiv" : ""}`}
                    {...klickbar(k.id, onOeffnen)}
                  >
                    <Avatar k={k} farbtoene={farbtoene} klein />
                    <span className="zv-kl-abschneiden">
                      {k.vorname} {k.nachname}
                    </span>
                    {istNeu(k, heute) ? (
                      <span className="zv-pill zv-pill-ok">Neu</span>
                    ) : (
                      k.hzlRhythmus === "woechentlich" && <HzlPill k={k} kurz />
                    )}
                  </div>
                ))}
                {p.frei > 0 && <span className="zv-sub-inline">{p.frei === 1 ? "1 Platz frei" : `${p.frei} Plätze frei`}</span>}
              </div>
            ))}
          </section>
        ))}
      </div>
      {ohneZimmer.length > 0 && (
        <section className="zv-kl-ohne-zimmer" aria-label="Ohne Zimmer">
          {ohneZimmer.map((k) => (
            <div key={k.id} className={`zv-kl-bewohner${ausgewaehltId === k.id ? " zv-kl-aktiv" : ""}`} {...klickbar(k.id, onOeffnen)}>
              <Avatar k={k} farbtoene={farbtoene} klein />
              <span className="zv-kl-abschneiden">
                <strong>
                  {k.vorname} {k.nachname}
                </strong>{" "}
                <span className="zv-sub-inline">
                  · {k.aktenzeichen} · {k.amt}
                </span>
              </span>
              <ZimmerPill k={k} />
            </div>
          ))}
        </section>
      )}
    </>
  );
}
