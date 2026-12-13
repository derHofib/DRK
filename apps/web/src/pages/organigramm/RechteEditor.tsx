import { ComponentType, useEffect, useMemo, useState } from "react";
import type {
  AccountTypDto,
  AccountTypReichweite,
  BausteinStufe,
  PositionDto,
  RechteBaustein,
  RechteKategorie,
  RechteKategorieId,
  RechtKatalogEintrag,
  RechtRegistryEintragDto,
} from "@zimmerakte/shared";
import {
  bausteinStufeAbleiten,
  bausteinStufen,
  RECHTE_KATALOG,
  rechtSchluessel,
  rechteDerStufe,
  REICHWEITE_ERKLAERUNG,
  REICHWEITE_LABEL,
  STUFE_ERKLAERUNG,
  STUFE_LABEL,
} from "@zimmerakte/shared";
import { api } from "../../api/client";
import { Modal } from "../../components/Modal";
import {
  IArbeitszeit,
  IAufklappen,
  IEinstellungen,
  IErfolg,
  IFehler,
  IInfo,
  IKassenbuch,
  IKlienten,
  IMitarbeitende,
  ISicherheit,
  ISpeichern,
  ISuche,
  ITabelle,
  ITagesberichte,
  IUebersicht,
  IZimmer,
  IZuklappen,
  IZurueck,
} from "../../components/icons";

/**
 * Rechte-Einstellung eines Account-Typs nach dem Konzept vom 13.12.2026:
 * sieben Kategorien statt einer Liste mit 75 Zeilen, eine Stufe je Baustein,
 * besondere Rechte einzeln, und vor dem Speichern eine Zusammenfassung.
 *
 * Gespeichert wird unveraendert account_typ_recht ueber denselben PUT wie
 * vorher -- eine fehlende Zeile bleibt "kein Zugriff". Stufen und "Angepasst"
 * sind reine Lesart der Zeilen (packages/shared/src/index.ts, Abschnitt Rechte-Katalog).
 *
 * Bewusst OHNE Reichweite: die Rechte-Pruefung beantwortet heute jede Frage
 * mit Ja/Nein (rechte.service.ts::hatRecht, "unabhaengig vom Scope"), und
 * ermittleErlaubteOrgUnitIds() ruft kein Bereich auf. Was jemand sieht,
 * regelt sichtbare_standorte() (Migration 0084). Ein Auswahlfeld, das
 * nichts bewirkt, liesse eine Leitung glauben, sie habe jemanden
 * eingeschraenkt. Gespeicherte scope-Werte bleiben beim Speichern
 * unveraendert; neue Zeilen bekommen den haeufigsten Wert des Typs.
 */

export const KATEGORIE_ICON: Record<RechteKategorieId, ComponentType> = {
  akte: IKlienten,
  doku: ITagesberichte,
  wohnen: IZimmer,
  geld: IKassenbuch,
  zeit: IArbeitszeit,
  team: IMitarbeitende,
  traeger: IEinstellungen,
};

type Zeile = { scope: string; erlaubt: boolean };
type Filter = "alle" | "erlaubt" | "nicht" | "sensibel" | "geaendert";

function zeilenAus(typ: AccountTypDto): Map<string, Zeile> {
  return new Map(typ.rechte.map((r) => [rechtSchluessel(r), { scope: r.scope, erlaubt: r.erlaubt }]));
}

/** Menge der erlaubten Schluessel eines Typs; Vollzugriff = alle Katalogrechte. */
export function erlaubteSchluessel(typ: AccountTypDto): Set<string> {
  if (typ.istVollzugriff) return new Set(RECHTE_KATALOG.flatMap((k) => k.bausteine.flatMap((b) => b.rechte.map(rechtSchluessel))));
  return new Set(typ.rechte.filter((r) => r.erlaubt).map(rechtSchluessel));
}

/** Wer einen Account-Typ gerade traegt: je Person einmal, Namen nur mit Recht auf Personendaten. */
export function personenMitTyp(typId: string, positionen: PositionDto[]): { anzahl: number; namen: string[] } {
  const ids = new Set<string>();
  const namen = new Set<string>();
  let ohneId = 0;
  for (const p of positionen) {
    if (p.accountTypId !== typId || !p.aktiv) continue;
    for (const b of p.besetztMit) {
      if (b.benutzerId) ids.add(b.benutzerId);
      else ohneId++;
      if (b.benutzerName) namen.add(b.benutzerName);
    }
  }
  return { anzahl: ids.size + ohneId, namen: [...namen].sort((a, b) => a.localeCompare(b, "de")) };
}

const zaehle = (bausteine: RechteBaustein[], erlaubt: ReadonlySet<string>, sensibel: ReadonlySet<string>) => {
  let a = 0;
  let g = 0;
  let s = 0;
  for (const b of bausteine)
    for (const r of b.rechte) {
      g++;
      const k = rechtSchluessel(r);
      if (erlaubt.has(k)) {
        a++;
        if (sensibel.has(k)) s++;
      }
    }
  return { a, g, s };
};

function normal(text: string): string {
  return text.toLocaleLowerCase("de").normalize("NFD").replace(/[̀-ͯ]/g, "");
}

function StufenTag({ b, erlaubt }: { b: RechteBaustein; erlaubt: ReadonlySet<string> }) {
  const stufen = bausteinStufen(b);
  if (stufen.length === 0) {
    const n = b.rechte.filter((r) => erlaubt.has(rechtSchluessel(r))).length;
    return n ? <span className="zv-pill zv-pill-info">{`${n} von ${b.rechte.length}`}</span> : <span className="zv-rechte-kein">Kein Zugriff</span>;
  }
  const s = bausteinStufeAbleiten(b, erlaubt);
  if (s === "kein") return <span className="zv-rechte-kein">Kein Zugriff</span>;
  if (s === "angepasst") return <span className="zv-pill zv-pill-info">Angepasst</span>;
  return <span className={`zv-pill ${s === "verwalten" ? "zv-pill-ok" : ""}`}>{STUFE_LABEL[s]}</span>;
}

function BesondereZahl({ b, erlaubt }: { b: RechteBaustein; erlaubt: ReadonlySet<string> }) {
  if (bausteinStufen(b).length === 0) return null;
  const n = b.rechte.filter((r) => r.stufe === "besonders" && erlaubt.has(rechtSchluessel(r))).length;
  if (!n) return null;
  return <span className="zv-rechte-plus">{`+ ${n} ${n === 1 ? "besonderes" : "besondere"}`}</span>;
}

const SensibelTag = () => (
  <span className="zv-pill zv-pill-frist zv-rechte-sensibel">
    <ISicherheit />
    Sensibel
  </span>
);

/**
 * Kurzfassung eines Account-Typs: je Kategorie die hoechste Stufe und die
 * Zahl sensibler Rechte. Eigener Baustein, damit "Neuer Account-Typ" und
 * spaeter "Neuer Mitarbeiter" (Rang waehlen) dasselbe zeigen.
 */
export function RechteKurzfassung({ typ, registry }: { typ: AccountTypDto; registry: RechtRegistryEintragDto[] }) {
  const erlaubt = erlaubteSchluessel(typ);
  const sensibel = new Set(registry.filter((r) => r.sensibel).map(rechtSchluessel));
  return (
    <ul className="zv-rechte-kurz">
      {RECHTE_KATALOG.map((k) => {
        const Icon = KATEGORIE_ICON[k.id];
        const z = zaehle(k.bausteine, erlaubt, sensibel);
        const hoechste = k.bausteine
          .map((b) => bausteinStufeAbleiten(b, erlaubt))
          .reduce<BausteinStufe>((m, s) => {
            const rang = { kein: 0, ansehen: 1, mitarbeiten: 2, angepasst: 2, verwalten: 3 } as const;
            const ziel = s === "angepasst" ? "mitarbeiten" : s;
            return rang[ziel] > rang[m] ? ziel : m;
          }, "kein");
        return (
          <li key={k.id}>
            <Icon />
            <span>{k.titel}</span>
            <span className="zv-rechte-kurz-wert">
              {z.s > 0 && (
                <span className="zv-pill zv-pill-frist zv-rechte-sensibel" title={`${z.s} sensible Rechte`}>
                  <ISicherheit />
                  {z.s}
                </span>
              )}
              {z.a === 0 ? (
                <span className="zv-rechte-kein">Kein Zugriff</span>
              ) : z.a === z.g ? (
                <span className="zv-pill zv-pill-ok">Alles</span>
              ) : hoechste === "kein" ? (
                <span className="zv-pill">Einzelne Rechte</span>
              ) : (
                <span className={`zv-pill ${hoechste === "verwalten" ? "zv-pill-ok" : ""}`}>{`bis ${STUFE_LABEL[hoechste]}`}</span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function RechteEditor({
  accountTyp,
  alleTypen,
  registry,
  positionen,
  onZurueck,
  onAktualisiert,
}: {
  accountTyp: AccountTypDto;
  alleTypen: AccountTypDto[];
  registry: RechtRegistryEintragDto[];
  positionen: PositionDto[];
  onZurueck: () => void;
  onAktualisiert: () => void;
}) {
  const [arbeit, setArbeit] = useState<Map<string, Zeile>>(() => zeilenAus(accountTyp));
  const [ansicht, setAnsicht] = useState<"ueberblick" | RechteKategorieId>("ueberblick");
  const [offen, setOffen] = useState<Set<string>>(new Set());
  const [suche, setSuche] = useState("");
  const [filter, setFilter] = useState<Filter>("alle");
  const [pruefen, setPruefen] = useState(false);
  const [vergleichen, setVergleichen] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [wirdGespeichert, setWirdGespeichert] = useState(false);
  const [gespeichertMeldung, setGespeichertMeldung] = useState(false);

  useEffect(() => {
    setArbeit(zeilenAus(accountTyp));
    setFehler(null);
  }, [accountTyp.id, accountTyp.rechte]);

  const sensibel = useMemo(() => new Set(registry.filter((r) => r.sensibel).map(rechtSchluessel)), [registry]);
  const nieDelegierbar = useMemo(() => new Set(registry.filter((r) => r.nieDelegierbar).map(rechtSchluessel)), [registry]);
  const original = useMemo(() => erlaubteSchluessel(accountTyp), [accountTyp]);
  const erlaubt = useMemo(
    () => (accountTyp.istVollzugriff ? original : new Set([...arbeit].filter(([, z]) => z.erlaubt).map(([k]) => k))),
    [arbeit, accountTyp.istVollzugriff, original]
  );
  const geaendert = useMemo(() => {
    const s = new Set<string>();
    for (const k of erlaubt) if (!original.has(k)) s.add(k);
    for (const k of original) if (!erlaubt.has(k)) s.add(k);
    return s;
  }, [erlaubt, original]);

  const leseModus = accountTyp.istVollzugriff;
  const extern = accountTyp.kategorie === "extern";
  const personen = personenMitTyp(accountTyp.id, positionen);

  // Neue Zeilen: extern zwingend "assigned" (Trigger 0041), sonst der
  // haeufigste Wert des Typs -- die Reichweite wirkt heute nicht, soll beim
  // spaeteren Verdrahten aber nicht als bunte Mischung dastehen.
  const standardScope = useMemo(() => {
    if (extern) return "assigned";
    const zaehler = new Map<string, number>();
    for (const r of accountTyp.rechte) if (r.erlaubt) zaehler.set(r.scope, (zaehler.get(r.scope) ?? 0) + 1);
    return [...zaehler].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "tenant";
  }, [accountTyp.rechte, extern]);

  function setzen(schluessel: string, an: boolean, neu: Map<string, Zeile>) {
    const vorher = accountTyp.rechte.find((r) => rechtSchluessel(r) === schluessel);
    if (an) neu.set(schluessel, { scope: neu.get(schluessel)?.scope ?? vorher?.scope ?? standardScope, erlaubt: true });
    // Ein ausdrueckliches Verbot (erlaubt=false) aus der Datenbank bleibt
    // erhalten; der alte Editor hat es beim Speichern still verworfen.
    else if (vorher && !vorher.erlaubt) neu.set(schluessel, { scope: vorher.scope, erlaubt: false });
    else neu.delete(schluessel);
  }

  function schalten(r: RechtKatalogEintrag, an: boolean) {
    const neu = new Map(arbeit);
    setzen(rechtSchluessel(r), an, neu);
    setArbeit(neu);
  }

  function stufeSetzen(b: RechteBaustein, stufe: BausteinStufe) {
    const soll = new Set(rechteDerStufe(b, stufe).map(rechtSchluessel));
    const neu = new Map(arbeit);
    for (const r of b.rechte) if (r.stufe !== "besonders") setzen(rechtSchluessel(r), soll.has(rechtSchluessel(r)), neu);
    setArbeit(neu);
  }

  async function speichern() {
    setFehler(null);
    setWirdGespeichert(true);
    try {
      const rechte = [...arbeit].map(([k, z]) => {
        const [modul, aktion] = k.split(".");
        return { modul, aktion, scope: z.scope, erlaubt: z.erlaubt };
      });
      await api.organigrammAccountTypRechteSetzen(accountTyp.id, rechte);
      setPruefen(false);
      setGespeichertMeldung(true);
      onAktualisiert();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Rechte konnten nicht gespeichert werden.");
    } finally {
      setWirdGespeichert(false);
    }
  }

  const gesamt = zaehle(
    RECHTE_KATALOG.flatMap((k) => k.bausteine),
    erlaubt,
    sensibel
  );
  const sensibelGesamt = RECHTE_KATALOG.flatMap((k) => k.bausteine.flatMap((b) => b.rechte)).filter((r) => sensibel.has(rechtSchluessel(r))).length;

  const sucheAktiv = suche.trim() !== "" || filter !== "alle";
  const treffer = useMemo(() => {
    if (!sucheAktiv) return [];
    const n = normal(suche.trim());
    const passt = (r: RechtKatalogEintrag, b: RechteBaustein) => {
      const k = rechtSchluessel(r);
      if (filter === "erlaubt" && !erlaubt.has(k)) return false;
      if (filter === "nicht" && erlaubt.has(k)) return false;
      if (filter === "sensibel" && !sensibel.has(k)) return false;
      if (filter === "geaendert" && !geaendert.has(k)) return false;
      return !n || normal(`${r.bezeichnung} ${r.erklaerung} ${b.titel}`).includes(n);
    };
    return RECHTE_KATALOG.flatMap((kat) =>
      kat.bausteine
        .map((b) => ({ kat, b, rechte: b.rechte.filter((r) => passt(r, b)) }))
        .filter((g) => g.rechte.length > 0)
    );
  }, [sucheAktiv, suche, filter, erlaubt, sensibel, geaendert]);

  function rechtZeile(r: RechtKatalogEintrag) {
    const k = rechtSchluessel(r);
    const an = erlaubt.has(k);
    return (
      <li key={k} className={`zv-rechte-zeile${geaendert.has(k) ? " zv-rechte-zeile-geaendert" : ""}`} data-recht={k}>
        <label className="zv-schalter">
          <input
            type="checkbox"
            role="switch"
            checked={an}
            disabled={leseModus}
            onChange={(e) => schalten(r, e.target.checked)}
            aria-label={`${r.bezeichnung} ${an ? "nicht mehr erlauben" : "erlauben"}`}
          />
          <span aria-hidden="true" />
        </label>
        <div className="zv-rechte-zeile-text">
          <div className="zv-rechte-zeile-titel">
            <strong>{r.bezeichnung}</strong>
            {sensibel.has(k) && <SensibelTag />}
            {nieDelegierbar.has(k) && <span className="zv-pill">nie per Vertretung</span>}
            {r.ohneWirkung && (
              <span className="zv-pill zv-rechte-ohne-wirkung" title="Diese Einstellung wird gespeichert, aber die App prüft sie noch nirgends.">
                wirkt noch nicht
              </span>
            )}
            {geaendert.has(k) && <span className="zv-pill zv-pill-achtung">geändert</span>}
          </div>
          <span className="zv-rechte-zeile-erklaerung">{r.erklaerung}</span>
        </div>
      </li>
    );
  }

  function bausteinKarte(b: RechteBaustein) {
    const stufen = bausteinStufen(b);
    const aktuell = bausteinStufeAbleiten(b, erlaubt);
    const istOffen = offen.has(b.id);
    const besondere = b.rechte.filter((r) => r.stufe === "besonders");
    const besondereAn = besondere.filter((r) => erlaubt.has(rechtSchluessel(r)));
    return (
      <section key={b.id} className="zv-rechte-baustein" aria-labelledby={`baustein-${b.id}`}>
        <div className="zv-rechte-baustein-kopf">
          <div className="zv-rechte-baustein-name">
            <h4 id={`baustein-${b.id}`}>{b.titel}</h4>
            <span>{b.beschreibung}</span>
          </div>
          {stufen.length > 0 ? (
            <div className="zv-segmented zv-rechte-stufen" role="radiogroup" aria-label={`Stufe für ${b.titel}`}>
              {(["kein", ...stufen] as BausteinStufe[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={aktuell === s}
                  className={aktuell === s ? "active" : ""}
                  disabled={leseModus}
                  title={s === "kein" ? "Nichts aus diesem Baustein" : `${STUFE_LABEL[s]}: ${STUFE_ERKLAERUNG[s]}`}
                  onClick={() => stufeSetzen(b, s)}
                >
                  {STUFE_LABEL[s]}
                </button>
              ))}
              {aktuell === "angepasst" && (
                <button type="button" role="radio" aria-checked className="active" onClick={() => setOffen(new Set(offen).add(b.id))}>
                  Angepasst
                </button>
              )}
            </div>
          ) : (
            <span className="zv-rechte-nur-einzeln">nur einzelne Rechte</span>
          )}
          <button
            type="button"
            className="zv-icon-btn"
            aria-expanded={istOffen}
            aria-label={istOffen ? `${b.titel} zuklappen` : `${b.titel} aufklappen`}
            onClick={() => {
              const n = new Set(offen);
              if (istOffen) n.delete(b.id);
              else n.add(b.id);
              setOffen(n);
            }}
          >
            {istOffen ? <IZuklappen /> : <IAufklappen />}
          </button>
        </div>
        {!istOffen && besondereAn.length > 0 && stufen.length > 0 && (
          <div className="zv-rechte-zusaetzlich">
            <span>Zusätzlich erlaubt:</span>
            {besondereAn.map((r) => (
              <span key={rechtSchluessel(r)} className="zv-pill">
                {sensibel.has(rechtSchluessel(r)) && <ISicherheit />}
                {r.bezeichnung}
              </span>
            ))}
          </div>
        )}
        {istOffen && (
          <div className="zv-rechte-baustein-inhalt">
            {stufen.length > 0 && (
              <>
                <div className="zv-rechte-gruppe">
                  <span>In den Stufen enthalten</span>
                  <span>Die Stufe schaltet diese Rechte gemeinsam. Einzeln abwählen geht, dann steht oben „Angepasst“.</span>
                </div>
                <ul className="zv-rechte-liste">{b.rechte.filter((r) => r.stufe !== "besonders").map(rechtZeile)}</ul>
              </>
            )}
            {besondere.length > 0 && (
              <>
                <div className="zv-rechte-gruppe">
                  <span>Besondere Rechte</span>
                  <span>Stecken in keiner Stufe und werden immer einzeln erlaubt.</span>
                </div>
                <ul className="zv-rechte-liste">{besondere.map(rechtZeile)}</ul>
              </>
            )}
          </div>
        )}
      </section>
    );
  }

  function ueberblick() {
    return (
      <>
        <p className="zv-rechte-satz">
          <strong>{accountTyp.name}</strong>
          {leseModus ? (
            <>
              {" "}
              darf <strong>alles</strong>, trägerweit. Dieser Account-Typ ist der Vollzugriff für Geschäftsführung und Entwicklung
              und lässt sich nicht einschränken.
            </>
          ) : (
            <>
              {" "}
              darf <strong>{`${gesamt.a} von ${gesamt.g}`}</strong> Dingen, darunter <strong>{`${gesamt.s} sensible`}</strong>.
            </>
          )}
        </p>
        <div className="zv-rechte-raster">
          {RECHTE_KATALOG.map((k) => {
            const Icon = KATEGORIE_ICON[k.id];
            const z = zaehle(k.bausteine, erlaubt, sensibel);
            return (
              <button key={k.id} type="button" className="zv-rechte-kat-karte" onClick={() => setAnsicht(k.id)}>
                <span className="zv-rechte-kat-kopf">
                  <span className="zv-rechte-kat-icon">
                    <Icon />
                  </span>
                  <strong>{k.titel}</strong>
                  <span className="zv-rechte-zahl">{`${z.a} von ${z.g}`}</span>
                </span>
                <span className="zv-rechte-balken" aria-hidden="true">
                  <i style={{ width: `${Math.round((z.a / z.g) * 100)}%` }} />
                </span>
                <span className="zv-rechte-kat-bausteine">
                  {k.bausteine.map((b) => (
                    <span key={b.id} className="zv-rechte-kat-baustein">
                      <span>{b.titel}</span>
                      <span className="zv-rechte-kat-stufe">
                        <BesondereZahl b={b} erlaubt={erlaubt} />
                        <StufenTag b={b} erlaubt={erlaubt} />
                      </span>
                    </span>
                  ))}
                </span>
                {z.s > 0 && (
                  <span className="zv-pill zv-pill-frist zv-rechte-sensibel">
                    <ISicherheit />
                    {`${z.s} sensible ${z.s === 1 ? "Recht" : "Rechte"} erlaubt`}
                  </span>
                )}
              </button>
            );
          })}
          <div className="zv-rechte-legende">
            <strong>So liest man das</strong>
            <span>
              <strong>Ansehen</strong> heißt lesen. <strong>Mitarbeiten</strong> heißt zusätzlich eintragen und ändern.{" "}
              <strong>Verwalten</strong> heißt zusätzlich einrichten und entscheiden.
            </span>
            <span>
              <strong>Besondere Rechte</strong> (Freigaben, Exporte, Korrekturen an fremden Einträgen) stecken in keiner Stufe und
              werden immer einzeln erlaubt.
            </span>
          </div>
        </div>
      </>
    );
  }

  const kategorie: RechteKategorie | undefined = RECHTE_KATALOG.find((k) => k.id === ansicht);
  const vorher = useMemo(() => new Set(original), [original]);

  return (
    <div className="zv-rechte">
      <div className="zv-rechte-kopf">
        <div>
          <button type="button" className="zv-link-btn zv-rechte-zurueck" onClick={onZurueck}>
            <IZurueck />
            Alle Account-Typen
          </button>
          <h3 className="zv-rechte-titel">
            {accountTyp.name}
            <span className="zv-pill">{extern ? "Extern" : "Intern"}</span>
            <span className="zv-pill">{personen.anzahl === 1 ? "1 Person" : `${personen.anzahl} Personen`}</span>
          </h3>
        </div>
        <button type="button" className={`zv-btn zv-btn-sekundaer${vergleichen ? " active" : ""}`} onClick={() => setVergleichen(!vergleichen)}>
          <ITabelle />
          {vergleichen ? "Vergleich schließen" : "Vergleichen"}
        </button>
      </div>

      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler">
          <IFehler />
          {fehler}
        </div>
      )}
      {gespeichertMeldung && geaendert.size === 0 && (
        <div className="zv-hinweis zv-hinweis-erfolg" role="status">
          <IErfolg />
          Gespeichert. Die Rechte gelten ab sofort.
        </div>
      )}

      {vergleichen ? (
        <RechteVergleich typ={accountTyp} erlaubt={erlaubt} alleTypen={alleTypen} sensibel={sensibel} />
      ) : (
        <>
          <ReichweiteWahl accountTyp={accountTyp} personen={personen.anzahl} onGespeichert={onAktualisiert} />

          <div className="zv-rechte-werkzeuge">
            <label className="zv-rechte-suche">
              <ISuche />
              <input
                type="search"
                value={suche}
                onChange={(e) => setSuche(e.target.value)}
                placeholder="Recht suchen, z. B. „Storno“ oder „Export“"
                aria-label="Recht suchen"
              />
            </label>
            <div className="zv-rechte-filter" role="radiogroup" aria-label="Filter">
              {(
                [
                  ["alle", "Alle", gesamt.g],
                  ["erlaubt", "Erlaubt", gesamt.a],
                  ["nicht", "Nicht erlaubt", gesamt.g - gesamt.a],
                  ["sensibel", "Sensibel", sensibelGesamt],
                  ["geaendert", "Geändert", geaendert.size],
                ] as [Filter, string, number][]
              ).map(([f, t, n]) => (
                <button
                  key={f}
                  type="button"
                  role="radio"
                  aria-checked={filter === f}
                  className={`zv-rechte-chip${filter === f ? " active" : ""}`}
                  onClick={() => setFilter(f)}
                >
                  {f === "sensibel" && <ISicherheit />}
                  {t}
                  <em>{n}</em>
                </button>
              ))}
            </div>
          </div>

          <div className="zv-rechte-rahmen">
            <nav className="zv-rechte-nav" aria-label="Kategorien">
              <button
                type="button"
                className={!sucheAktiv && ansicht === "ueberblick" ? "active" : ""}
                aria-current={!sucheAktiv && ansicht === "ueberblick" ? "page" : undefined}
                onClick={() => {
                  setAnsicht("ueberblick");
                  setSuche("");
                  setFilter("alle");
                }}
              >
                <IUebersicht />
                <span>Überblick</span>
                <span className="zv-rechte-zahl">{`${gesamt.a}/${gesamt.g}`}</span>
              </button>
              {RECHTE_KATALOG.map((k) => {
                const Icon = KATEGORIE_ICON[k.id];
                const z = zaehle(k.bausteine, erlaubt, sensibel);
                const aktiv = !sucheAktiv && ansicht === k.id;
                return (
                  <button
                    key={k.id}
                    type="button"
                    className={aktiv ? "active" : ""}
                    aria-current={aktiv ? "page" : undefined}
                    onClick={() => {
                      setAnsicht(k.id);
                      setSuche("");
                      setFilter("alle");
                    }}
                  >
                    <Icon />
                    <span>{k.titel}</span>
                    <span className="zv-rechte-zahl">{`${z.a}/${z.g}`}</span>
                  </button>
                );
              })}
            </nav>

            <div className="zv-rechte-inhalt">
              {sucheAktiv ? (
                treffer.length === 0 ? (
                  <p className="zv-sub">Kein Recht passt zu Suche und Filter.</p>
                ) : (
                  <>
                    <p className="zv-sub">
                      {(() => {
                        const n = treffer.reduce((s, g) => s + g.rechte.length, 0);
                        const kats = new Set(treffer.map((g) => g.kat.id)).size;
                        return `${n} ${n === 1 ? "Treffer" : "Treffer"} in ${kats} ${kats === 1 ? "Kategorie" : "Kategorien"}.`;
                      })()}
                    </p>
                    <div className="zv-rechte-treffer">
                      {treffer.map((g) => {
                        const Icon = KATEGORIE_ICON[g.kat.id];
                        const s = bausteinStufeAbleiten(g.b, erlaubt);
                        return (
                          <section key={g.b.id}>
                            <div className="zv-rechte-gruppe zv-rechte-gruppe-kat">
                              <span>
                                <Icon />
                                {`${g.kat.titel} · ${g.b.titel}`}
                              </span>
                              {bausteinStufen(g.b).length > 0 && (
                                <span>{`Stufe ${s === "angepasst" ? "Angepasst" : STUFE_LABEL[s]}`}</span>
                              )}
                            </div>
                            <ul className="zv-rechte-liste">{g.rechte.map(rechtZeile)}</ul>
                          </section>
                        );
                      })}
                    </div>
                  </>
                )
              ) : kategorie ? (
                kategorie.bausteine.map(bausteinKarte)
              ) : (
                ueberblick()
              )}
            </div>
          </div>
        </>
      )}

      {!leseModus && geaendert.size > 0 && (
        <div className="zv-rechte-leiste" role="region" aria-label="Ungespeicherte Änderungen">
          <span>
            <strong>{geaendert.size === 1 ? "1 Änderung" : `${geaendert.size} Änderungen`}</strong> noch nicht gespeichert
          </span>
          <span className="zv-rechte-leiste-knoepfe">
            <button type="button" className="zv-btn zv-btn-sekundaer" onClick={() => setArbeit(zeilenAus(accountTyp))}>
              Verwerfen
            </button>
            <button
              type="button"
              className="zv-btn"
              onClick={() => {
                setGespeichertMeldung(false);
                setPruefen(true);
              }}
            >
              <IErfolg />
              Änderungen prüfen
            </button>
          </span>
        </div>
      )}

      {pruefen && (
        <Modal titel="Änderungen prüfen" onClose={() => setPruefen(false)} breit>
          <AenderungenPruefen
            typ={accountTyp}
            vorher={vorher}
            nachher={erlaubt}
            sensibel={sensibel}
            personen={personen}
            fehler={fehler}
            wirdGespeichert={wirdGespeichert}
            onZurueck={() => setPruefen(false)}
            onSpeichern={speichern}
          />
        </Modal>
      )}
    </div>
  );
}

function wo(k: string): { r: RechtKatalogEintrag; b: RechteBaustein } | null {
  for (const kat of RECHTE_KATALOG) for (const b of kat.bausteine) for (const r of b.rechte) if (rechtSchluessel(r) === k) return { r, b };
  return null;
}

function AenderungenPruefen({
  typ,
  vorher,
  nachher,
  sensibel,
  personen,
  fehler,
  wirdGespeichert,
  onZurueck,
  onSpeichern,
}: {
  typ: AccountTypDto;
  vorher: ReadonlySet<string>;
  nachher: ReadonlySet<string>;
  sensibel: ReadonlySet<string>;
  personen: { anzahl: number; namen: string[] };
  fehler: string | null;
  wirdGespeichert: boolean;
  onZurueck: () => void;
  onSpeichern: () => void;
}) {
  const reihenfolge = RECHTE_KATALOG.flatMap((k) => k.bausteine.flatMap((b) => b.rechte.map(rechtSchluessel)));
  const neu = reihenfolge.filter((k) => nachher.has(k) && !vorher.has(k));
  const weg = reihenfolge.filter((k) => vorher.has(k) && !nachher.has(k));
  const neuSensibel = neu.filter((k) => sensibel.has(k));
  const gruppe = (titel: string, art: "plus" | "minus", liste: string[]) =>
    liste.length > 0 && (
      <div className={`zv-rechte-aenderung zv-rechte-aenderung-${art}`}>
        <div className="zv-rechte-aenderung-kopf">
          <span aria-hidden="true">{art === "plus" ? "+" : "−"}</span>
          {titel}
        </div>
        <ul>
          {liste.map((k) => {
            const f = wo(k);
            return (
              <li key={k}>
                <strong>{f?.r.bezeichnung ?? k}</strong>
                {sensibel.has(k) && <SensibelTag />}
                {f?.r.ohneWirkung && <span className="zv-pill zv-rechte-ohne-wirkung">wirkt noch nicht</span>}
                <span className="zv-sub-inline">{f?.b.titel}</span>
              </li>
            );
          })}
        </ul>
      </div>
    );
  return (
    <div className="zv-rechte-pruefen">
      <p className="zv-rechte-betroffen">
        {personen.anzahl === 0 ? (
          <>Diesen Account-Typ trägt gerade niemand. Die Änderung gilt für alle, die ihn künftig bekommen.</>
        ) : (
          <>
            Gilt sofort für <strong>{personen.anzahl === 1 ? "1 Person" : `${personen.anzahl} Personen`}</strong>
            {personen.namen.length > 0 && `: ${personen.namen.join(", ")}`}.
          </>
        )}
      </p>
      {gruppe("Neu erlaubt", "plus", neu)}
      {gruppe("Nicht mehr erlaubt", "minus", weg)}
      {neuSensibel.length > 0 && (
        <div className="zv-hinweis zv-hinweis-achtung">
          <ISicherheit />
          <span>
            <strong>{neuSensibel.length === 1 ? "1 sensibles Recht kommt dazu." : `${neuSensibel.length} sensible Rechte kommen dazu.`}</strong>{" "}
            Bitte prüfen Sie, ob alle mit dem Account-Typ „{typ.name}“ das wirklich brauchen.
          </span>
        </div>
      )}
      <div className="zv-hinweis zv-hinweis-info">
        <IInfo />
        <span>Die Änderung steht danach mit Ihrem Namen im Änderungsprotokoll.</span>
      </div>
      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler">
          <IFehler />
          {fehler}
        </div>
      )}
      <div className="zv-rechte-pruefen-knoepfe">
        <button type="button" className="zv-btn zv-btn-sekundaer" onClick={onZurueck}>
          Zurück
        </button>
        <button type="button" className="zv-btn" disabled={wirdGespeichert} onClick={onSpeichern}>
          <ISpeichern />
          {wirdGespeichert ? "Speichert…" : neu.length + weg.length === 1 ? "1 Änderung speichern" : `${neu.length + weg.length} Änderungen speichern`}
        </button>
      </div>
    </div>
  );
}

function RechteVergleich({
  typ,
  erlaubt,
  alleTypen,
  sensibel,
}: {
  typ: AccountTypDto;
  erlaubt: ReadonlySet<string>;
  alleTypen: AccountTypDto[];
  sensibel: ReadonlySet<string>;
}) {
  const andere = alleTypen.filter((a) => a.id !== typ.id);
  const [mitId, setMitId] = useState(andere[0]?.id ?? "");
  const [nurUnterschiede, setNurUnterschiede] = useState(true);
  const mit = andere.find((a) => a.id === mitId) ?? null;
  const mitErlaubt = useMemo(() => (mit ? erlaubteSchluessel(mit) : new Set<string>()), [mit]);

  if (!mit) return <p className="zv-sub">Es gibt keinen anderen Account-Typ zum Vergleichen.</p>;

  let mehr = 0;
  let weniger = 0;
  for (const k of RECHTE_KATALOG.flatMap((x) => x.bausteine.flatMap((b) => b.rechte.map(rechtSchluessel)))) {
    if (erlaubt.has(k) && !mitErlaubt.has(k)) mehr++;
    if (!erlaubt.has(k) && mitErlaubt.has(k)) weniger++;
  }
  const zelle = (an: boolean) =>
    an ? (
      <span className="zv-rechte-v-ja">
        <IErfolg />
        erlaubt
      </span>
    ) : (
      <span className="zv-rechte-v-nein">nicht erlaubt</span>
    );

  return (
    <div className="zv-rechte-vergleich">
      <div className="zv-rechte-werkzeuge">
        <label className="zv-field zv-rechte-v-wahl">
          <span>Vergleichen mit</span>
          <select value={mitId} onChange={(e) => setMitId(e.target.value)}>
            {andere.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label className="zv-checkbox-zeile">
          <input type="checkbox" checked={nurUnterschiede} onChange={(e) => setNurUnterschiede(e.target.checked)} />
          Nur Unterschiede zeigen
        </label>
      </div>
      <p className="zv-rechte-satz">
        {mehr + weniger === 0 ? (
          <>
            <strong>Keine Unterschiede.</strong> Beide Account-Typen dürfen genau dasselbe.
          </>
        ) : (
          <>
            <strong>{mehr + weniger === 1 ? "1 Unterschied" : `${mehr + weniger} Unterschiede`}</strong>. {typ.name} darf{" "}
            <strong>{`${mehr} ${mehr === 1 ? "Ding" : "Dinge"}`}</strong>, die {mit.name} nicht darf, und {mit.name} darf{" "}
            <strong>{`${weniger} ${weniger === 1 ? "Ding" : "Dinge"}`}</strong>, die {typ.name} nicht darf.
          </>
        )}
      </p>
      <div className="zv-rechte-v-tabelle" role="table" aria-label={`Vergleich ${typ.name} und ${mit.name}`}>
        <div className="zv-rechte-v-zeile zv-rechte-v-kopf" role="row">
          <span role="columnheader">Recht</span>
          <span role="columnheader">{typ.name}</span>
          <span role="columnheader">{mit.name}</span>
        </div>
        {RECHTE_KATALOG.map((kat) => {
          const Icon = KATEGORIE_ICON[kat.id];
          const zeilen = kat.bausteine.flatMap((b) =>
            b.rechte
              .filter((r) => !nurUnterschiede || erlaubt.has(rechtSchluessel(r)) !== mitErlaubt.has(rechtSchluessel(r)))
              .map((r) => ({ r, b }))
          );
          if (zeilen.length === 0) return null;
          return (
            <div key={kat.id} role="rowgroup">
              <div className="zv-rechte-gruppe zv-rechte-gruppe-kat" role="row">
                <span role="cell">
                  <Icon />
                  {kat.titel}
                </span>
              </div>
              {zeilen.map(({ r, b }) => {
                const k = rechtSchluessel(r);
                return (
                  <div key={k} className="zv-rechte-v-zeile" role="row">
                    <span role="cell" className="zv-rechte-v-recht">
                      <strong>{r.bezeichnung}</strong>
                      {sensibel.has(k) && <SensibelTag />}
                      <span className="zv-sub-inline">{b.titel}</span>
                    </span>
                    <span role="cell">{zelle(erlaubt.has(k))}</span>
                    <span role="cell">{zelle(mitErlaubt.has(k))}</span>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Reichweite je Account-Typ (Migration 0113): WER sichtbar ist. Die Bausteine
 * darunter legen fest, WAS jemand mit diesen Klient:innen tun darf. Speichert
 * sofort und nicht ueber „Änderungen prüfen“: es ist eine einzige Wahl, deren
 * Folge hier schon im Text steht, und sie soll nicht mit halb fertigen
 * Rechte-Aenderungen zusammen in einem Schwung landen.
 */
function ReichweiteWahl({
  accountTyp,
  personen,
  onGespeichert,
}: {
  accountTyp: AccountTypDto;
  personen: number;
  onGespeichert: () => void;
}) {
  const [wert, setWert] = useState<AccountTypReichweite>(accountTyp.reichweite);
  const [wirdGespeichert, setWirdGespeichert] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  useEffect(() => setWert(accountTyp.reichweite), [accountTyp.reichweite]);

  const extern = accountTyp.kategorie === "extern";
  const fest = extern || accountTyp.istVollzugriff;

  async function setzen(neu: AccountTypReichweite) {
    if (neu === wert || fest) return;
    setFehler(null);
    setWirdGespeichert(true);
    try {
      await api.organigrammAccountTypAktualisieren(accountTyp.id, { reichweite: neu });
      setWert(neu);
      onGespeichert();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Die Reichweite konnte nicht gespeichert werden.");
    } finally {
      setWirdGespeichert(false);
    }
  }

  return (
    <section className="zv-rechte-reichweite" aria-labelledby="reichweite-titel">
      <div className="zv-rechte-reichweite-text">
        <h4 id="reichweite-titel">Wen sieht diese Person?</h4>
        <span>
          {accountTyp.istVollzugriff
            ? "Vollzugriff sieht alle Klient:innen des Trägers."
            : extern
              ? `${REICHWEITE_ERKLAERUNG.eigene}`
              : REICHWEITE_ERKLAERUNG[wert]}
        </span>
      </div>
      {!accountTyp.istVollzugriff && (
        <div className="zv-segmented" role="radiogroup" aria-label="Reichweite">
          {(["standort", "eigene"] as AccountTypReichweite[]).map((r) => (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={wert === r}
              className={wert === r ? "active" : ""}
              disabled={wirdGespeichert || (fest && r !== wert)}
              title={extern && r === "standort" ? "Externe Account-Typen sehen immer nur eigene Klient:innen." : REICHWEITE_ERKLAERUNG[r]}
              onClick={() => setzen(r)}
            >
              {REICHWEITE_LABEL[r]}
            </button>
          ))}
        </div>
      )}
      {!fest && personen > 0 && (
        <span className="zv-rechte-feldhinweis">
          Gilt sofort für {personen === 1 ? "1 Person" : `${personen} Personen`}. Wer zusätzlich einen anderen Rang hat, sieht, was der
          andere Rang erlaubt.
        </span>
      )}
      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler">
          <IFehler />
          {fehler}
        </div>
      )}
    </section>
  );
}
