import { FormEvent, useEffect, useState } from "react";
import {
  auszahlungstermine,
  teilbetrag,
  verwendungVonTyp,
  WOCHENTAG_LABEL,
  type AbzugZeitpunkt,
  type AuszahlungsregelDto,
  type AuszahlungsRhythmus,
  type KassenbuchFuenfteWoche,
  type KassenbuchungTypDto,
  type KlientFesteKostenDto,
} from "@zimmerakte/shared";
import { api } from "../../api/client";
import { Modal } from "../Modal";
import { Monatsfeld } from "../Datumsfeld";
import { IAbbrechen, IAuszahlungsregel, IFehler, IHauskonto, IInfo, INeu, ISpartopf, ISpeichern } from "../icons";
import { formatBetrag, heuteBerlin } from "../../format";
import { centAusEingabe } from "./kassenbuch-logik";
import { FesteKostenAbschnitt } from "./FesteKostenAkte";

/** Feste Kosten, die in einem Monat zusaetzlich zur Regel abgezogen werden (Migration 0116). */
function festeAbzuege(fk: KlientFesteKostenDto | null) {
  return (fk?.positionen ?? []).filter((p) => p.wirkt && p.quelle !== "regel" && p.abzugCent !== null);
}

const RHYTHMUS: { wert: AuszahlungsRhythmus; label: string; anteil: number }[] = [
  { wert: "woechentlich", label: "wöchentlich, je ¼", anteil: 4 },
  { wert: "zweiwoechentlich", label: "alle 2 Wochen, je ½", anteil: 2 },
  { wert: "monatlich", label: "einmal im Monat", anteil: 1 },
];

function monatText(monat: string): string {
  const [j, m] = monat.split("-").map(Number);
  return new Date(Date.UTC(j, m - 1, 1)).toLocaleDateString("de-DE", { month: "long", year: "numeric", timeZone: "UTC" });
}
function tagKurz(iso: string): string {
  return `${WOCHENTAG_LABEL[new Date(`${iso}T00:00:00Z`).getUTCDay() || 7].slice(0, 2)} ${iso.slice(8, 10)}.${iso.slice(5, 7)}.`;
}
function datumDe(iso: string): string {
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
}
function monatsEnde(monat: string): string {
  const [j, m] = monat.split("-").map(Number);
  return new Date(Date.UTC(j, m, 0)).toISOString().slice(0, 10);
}
/** Wie oft der ISO-Wochentag (1 = Montag) im Monat vorkommt. */
function tageImMonatAnzahl(monat: string, wochentag: number): number {
  const [j, m] = monat.split("-").map(Number);
  let n = 0;
  for (let d = 1; d <= new Date(Date.UTC(j, m, 0)).getUTCDate(); d++) {
    if ((new Date(Date.UTC(j, m - 1, d)).getUTCDay() || 7) === wochentag) n++;
  }
  return n;
}
function naechsterMonat(monat: string): string {
  const [j, m] = monat.split("-").map(Number);
  const d = new Date(Date.UTC(j, m, 1));
  return d.toISOString().slice(0, 7);
}

/**
 * Auszahlungsregel in der Akte (Teil 5, Migration 0095; Wunsch Dennis
 * 05.12.2026): ein fester Monatsbetrag fuer einen Zeitraum, davon monatliche
 * Abzuege (Spargeld, Stromgeld), der Rest in 4 (2, 1) Teilen. Die Rechnung
 * hier ist DIESELBE Funktion wie auf dem Server (shared/auszahlungstermine),
 * damit Vorschau und HZL-Woche nie auseinanderlaufen.
 *
 * Aendern heisst: neue Regel ab einem Monat -- die alte endet am Vortag. So
 * bleibt sichtbar, nach welcher Regel ein vergangener Monat lief.
 */
export function AuszahlungsregelKarte({ klientId }: { klientId: string }) {
  const [regeln, setRegeln] = useState<AuszahlungsregelDto[] | null>(null);
  const [typen, setTypen] = useState<KassenbuchungTypDto[]>([]);
  const [fuenfte, setFuenfte] = useState<KassenbuchFuenfteWoche>("verschieben");
  const [dialog, setDialog] = useState(false);
  const [sichtbar, setSichtbar] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const heute = heuteBerlin();
  const [vorschauMonat, setVorschauMonat] = useState(heute.slice(0, 7));
  const [fkHeute, setFkHeute] = useState<KlientFesteKostenDto | null>(null);
  const [fkVorschau, setFkVorschau] = useState<KlientFesteKostenDto | null>(null);

  // Nach jeder Aenderung (Regel, Eintrag der Person) neu, weil die festen
  // Kosten vom Monatsbetrag (Prozent) und von der Regel (eigener Abzug) abhaengen.
  const [stand, setStand] = useState(0);
  useEffect(() => {
    api.klientFesteKosten(klientId, heute.slice(0, 7)).then(setFkHeute).catch(() => setFkHeute(null));
  }, [klientId, heute, stand]);
  useEffect(() => {
    api.klientFesteKosten(klientId, vorschauMonat).then(setFkVorschau).catch(() => setFkVorschau(null));
  }, [klientId, vorschauMonat, stand]);

  useEffect(() => {
    api
      .auszahlungsregeln(klientId)
      .then(setRegeln)
      .catch(() => setSichtbar(false));
    api.kassenbuchungTypenListe().then(setTypen).catch(() => setTypen([]));
    api
      .kassenbuchEinstellung()
      .then((e) => setFuenfte(e.fuenfteWoche))
      .catch(() => undefined);
  }, [klientId]);

  if (!sichtbar || regeln === null) return null;
  const gueltige = regeln.filter((r) => !r.aufgehobenAm);
  const imMonat = (monat: string) => gueltige.find((r) => r.giltAb.slice(0, 7) <= monat && (!r.giltBis || r.giltBis.slice(0, 7) >= monat));
  const aktuell = imMonat(heute.slice(0, 7)) ?? gueltige.find((r) => r.giltAb > heute) ?? null;
  const vorschau = imMonat(vorschauMonat);
  const termine = vorschau ? auszahlungstermine(vorschauMonat, vorschau, fuenfte) : [];
  const frueher = regeln.filter((r) => r !== aktuell);
  const festeHeute = festeAbzuege(fkHeute);
  const festeVorschau = festeAbzuege(fkVorschau);
  const restHeute = aktuell ? aktuell.restCent - festeHeute.reduce((s, p) => s + (p.abzugCent ?? 0), 0) : 0;
  const restVorschau = vorschau ? Math.max(0, vorschau.restCent - festeVorschau.reduce((s, p) => s + (p.abzugCent ?? 0), 0)) : 0;
  const festeTypIds = new Set((fkHeute?.positionen ?? []).map((p) => p.typId));

  async function aufheben(r: AuszahlungsregelDto) {
    setFehler(null);
    try {
      setRegeln(await api.auszahlungsregelAufheben(r.id));
      setStand((x) => x + 1);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Die Regel konnte nicht aufgehoben werden.");
    }
  }

  return (
    <div className="zv-kb-regel" data-pruefung="auszahlungsregel">
      <div className="zv-kb-abschnitt-kopf">
        <span className="zv-kb-plan-titel">
          <IAuszahlungsregel className="zv-kb-icon-inline" />
          Auszahlungsregel
        </span>
        <button type="button" className="zv-link-btn" onClick={() => setDialog(true)}>
          <INeu />
          {aktuell ? "Neue Regel ab …" : "Regel anlegen"}
        </button>
      </div>
      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler" role="alert">
          <IFehler />
          {fehler}
        </div>
      )}
      {!aktuell ? (
        <p className="zv-kb-hinweiszeile">
          Keine Regel: Auszahlungen laufen nach dem Auszahlungsplan oder werden einzeln gebucht. Mit einer Regel schlägt die HZL-Woche den Anteil vor.
          Feste Kosten des Trägers werden einmal im Monat umgebucht, ohne Regel nur, wo der Träger es eingestellt hat.
        </p>
      ) : (
        <>
          <p className="zv-kb-hinweiszeile">
            Gilt {datumDe(aktuell.giltAb)}–{aktuell.giltBis ? datumDe(aktuell.giltBis) : "offen"} ·{" "}
            {RHYTHMUS.find((x) => x.wert === aktuell.rhythmus)?.label}, {WOCHENTAG_LABEL[aktuell.auszahlungstag]} · Abzüge{" "}
            {aktuell.abzugZeitpunkt === "monatsanfang" ? "am 1. des Monats" : "mit dem Eingang"}
          </p>
          <ul className="zv-kb-art-liste" aria-label="Auszahlungsregel">
            <li className="zv-kb-art-zeile">
              <span>Monatsbetrag</span>
              <span className="zv-mono">{formatBetrag(aktuell.monatsbetragCent)}</span>
            </li>
            {aktuell.abzuege.map((a) => (
              <li key={a.typId} className="zv-kb-art-zeile">
                <span>
                  − {a.typBezeichnung}
                  <span className="zv-kb-klein"> · {a.verwendung === "ansparen" ? "in den Spartopf" : `aufs Hauskonto ${a.hauskontoBezeichnung ?? ""}`}</span>
                </span>
                <span className="zv-mono">{formatBetrag(a.betragCent)}</span>
              </li>
            ))}
            {festeHeute.map((p) => (
              <li key={p.festeKostenId} className="zv-kb-art-zeile">
                <span>
                  − {p.typBezeichnung}
                  <span className="zv-kb-klein"> · feste Kosten</span>
                </span>
                <span className="zv-mono">{formatBetrag(p.abzugCent ?? 0)}</span>
              </li>
            ))}
            <li className="zv-kb-art-zeile zv-kb-teile-summe">
              <span>Wird ausgezahlt{festeHeute.length ? " (dieser Monat)" : ""}</span>
              <span className="zv-mono">{formatBetrag(restHeute)}</span>
            </li>
          </ul>
        </>
      )}

      {fkHeute && (
        <FesteKostenAbschnitt
          klientId={klientId}
          daten={fkHeute}
          onGeaendert={() => setStand((x) => x + 1)}
        />
      )}

      {vorschau && (
        <div className="zv-kb-regel-vorschau">
          <div className="zv-kb-abschnitt-kopf">
            <span id="regel-vorschau-label" className="zv-kb-klein">
              So läuft {monatText(vorschauMonat)} (Vorschau, noch nichts gebucht)
            </span>
            <Monatsfeld id="regel-vorschau" value={vorschauMonat} onChange={setVorschauMonat} aria-labelledby="regel-vorschau-label" />
          </div>
          <ul className="zv-kb-art-liste">
            {vorschau.abzuege.map((a) => (
              <li key={a.typId} className="zv-kb-art-zeile">
                <span>
                  {a.verwendung === "ansparen" ? <ISpartopf className="zv-kb-icon-inline" /> : <IHauskonto className="zv-kb-icon-inline" />}
                  {a.typBezeichnung} <span className="zv-kb-klein">· Umbuchung</span>
                </span>
                <span className="zv-mono">−{formatBetrag(a.betragCent)}</span>
              </li>
            ))}
            {festeVorschau.map((p) => (
              <li key={p.festeKostenId} className="zv-kb-art-zeile">
                <span>
                  {p.verwendung === "ansparen" ? <ISpartopf className="zv-kb-icon-inline" /> : <IHauskonto className="zv-kb-icon-inline" />}
                  {p.typBezeichnung} <span className="zv-kb-klein">· Umbuchung, feste Kosten</span>
                </span>
                <span className="zv-mono">−{formatBetrag(p.abzugCent ?? 0)}</span>
              </li>
            ))}
            {termine.map((t) => (
              <li key={t.nr} className="zv-kb-art-zeile">
                <span>
                  {tagKurz(t.zahltag)} · Teil {t.nr} von {termine.length}
                  {t.zahltag.slice(0, 7) < vorschauMonat && <span className="zv-kb-klein"> · Vorgriff</span>}
                  <span className="zv-kb-klein"> · KW {t.deckt.woche}</span>
                </span>
                <span className="zv-mono">−{formatBetrag(teilbetrag(restVorschau, t.nr, termine.length))}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {frueher.length > 0 && (
        <details className="zv-kb-regel-frueher">
          <summary>Weitere Regeln ({frueher.length})</summary>
          <ul>
            {frueher.map((r) => (
              <li key={r.id}>
                {datumDe(r.giltAb)}–{r.giltBis ? datumDe(r.giltBis) : "offen"} · {formatBetrag(r.monatsbetragCent)} im Monat, ausgezahlt{" "}
                {formatBetrag(r.restCent)}
                {r.aufgehobenAm ? " · aufgehoben" : ""} · angelegt {datumDe(r.angelegtAm.slice(0, 10))}
                {r.angelegtVonName ? ` von ${r.angelegtVonName}` : ""}
                {!r.aufgehobenAm && r.giltAb > heute && (
                  <button type="button" className="zv-link-btn" onClick={() => aufheben(r)}>
                    Aufheben
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {aktuell && aktuell.giltAb > heute && (
        <button type="button" className="zv-link-btn" onClick={() => aufheben(aktuell)}>
          <IAbbrechen />
          Regel aufheben (sie beginnt erst am {datumDe(aktuell.giltAb)})
        </button>
      )}

      {dialog && (
        <RegelDialog
          klientId={klientId}
          vorher={aktuell}
          abzugTypen={typen.filter((t) => t.aktiv && t.alsAbzug && !festeTypIds.has(t.id))}
          festeTypIds={festeTypIds}
          fuenfte={fuenfte}
          onSchliessen={() => setDialog(false)}
          onGespeichert={(neu) => {
            setRegeln(neu);
            setDialog(false);
            setStand((x) => x + 1);
          }}
        />
      )}
    </div>
  );
}

interface AbzugZeile {
  typId: string;
  betrag: string;
}

function RegelDialog({
  klientId,
  vorher,
  abzugTypen,
  festeTypIds,
  fuenfte,
  onSchliessen,
  onGespeichert,
}: {
  klientId: string;
  vorher: AuszahlungsregelDto | null;
  abzugTypen: KassenbuchungTypDto[];
  festeTypIds: Set<string>;
  fuenfte: KassenbuchFuenfteWoche;
  onSchliessen: () => void;
  onGespeichert: (r: AuszahlungsregelDto[]) => void;
}) {
  const heute = heuteBerlin().slice(0, 7);
  const euro = (c: number) => (c / 100).toFixed(2).replace(".", ",");
  const [ab, setAb] = useState(vorher ? naechsterMonat(heute) : heute);
  const [mitEnde, setMitEnde] = useState(true);
  const [bis, setBis] = useState(() => {
    const [j, m] = ab.split("-").map(Number);
    return new Date(Date.UTC(j, m + 4, 1)).toISOString().slice(0, 7);
  });
  const [betrag, setBetrag] = useState(vorher ? euro(vorher.monatsbetragCent) : "");
  // Arten, die inzwischen feste Kosten des Traegers sind, gehoeren nicht mehr
  // in die Regel (der Server lehnt sie ab): sie kommen jetzt von dort.
  const [abzuege, setAbzuege] = useState<AbzugZeile[]>(
    vorher ? vorher.abzuege.filter((a) => !festeTypIds.has(a.typId)).map((a) => ({ typId: a.typId, betrag: euro(a.betragCent) })) : []
  );
  const [rhythmus, setRhythmus] = useState<AuszahlungsRhythmus>(vorher?.rhythmus ?? "woechentlich");
  const [tag, setTag] = useState(vorher?.auszahlungstag ?? 1);
  const [zeitpunkt, setZeitpunkt] = useState<AbzugZeitpunkt>(vorher?.abzugZeitpunkt ?? "monatsanfang");
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  const monatCent = centAusEingabe(betrag);
  const abzugCent = abzuege.map((a) => centAusEingabe(a.betrag));
  // Feste Kosten im ersten Monat der neuen Regel, vom Server so gerechnet,
  // als gaelte die Regel schon (Prozent braucht den Monatsbetrag).
  const [feste, setFeste] = useState<KlientFesteKostenDto | null>(null);
  useEffect(() => {
    let aktuell = true;
    const t = setTimeout(() => {
      api
        .klientFesteKosten(klientId, ab, Number.isFinite(monatCent) && monatCent > 0 ? monatCent : undefined)
        .then((d) => aktuell && setFeste(d))
        .catch(() => aktuell && setFeste(null));
    }, 250);
    return () => {
      aktuell = false;
      clearTimeout(t);
    };
  }, [klientId, ab, monatCent]);
  const festeWirkend = festeAbzuege(feste);
  const festeCent = festeWirkend.map((p) => p.abzugCent ?? 0);
  const rest =
    (Number.isFinite(monatCent) ? monatCent : 0) -
    abzugCent.reduce((s, c) => s + (Number.isFinite(c) ? c : 0), 0) -
    festeCent.reduce((s, c) => s + c, 0);
  const anteil = RHYTHMUS.find((r) => r.wert === rhythmus)!.anteil;
  // Naechster Monat mit 5 Auszahlungstagen: dort greift die Traeger-Einstellung.
  let fuenfterMonat: string | null = null;
  for (let m = ab, i = 0; i < 14 && !fuenfterMonat; m = naechsterMonat(m), i++) {
    if (tageImMonatAnzahl(m, tag) >= 5) fuenfterMonat = m;
  }

  async function speichern(e: FormEvent) {
    e.preventDefault();
    setFehler(null);
    if (!Number.isFinite(monatCent) || monatCent <= 0) return setFehler("Bitte den Monatsbetrag eingeben, z. B. 449,00.");
    if (abzuege.some((a, i) => !a.typId || !Number.isFinite(abzugCent[i]) || abzugCent[i] <= 0)) return setFehler("Bitte für jeden Abzug Art und Betrag angeben.");
    if (rest <= 0) return setFehler("Die Abzüge sind so hoch wie der Monatsbetrag. Es bliebe nichts zum Auszahlen.");
    if (mitEnde && bis < ab) return setFehler("Das Ende liegt vor dem Beginn.");
    setLaeuft(true);
    try {
      onGespeichert(
        await api.auszahlungsregelAnlegen(klientId, {
          giltAb: `${ab}-01`,
          giltBis: mitEnde ? monatsEnde(bis) : null,
          monatsbetragCent: monatCent,
          rhythmus,
          auszahlungstag: tag,
          abzugZeitpunkt: zeitpunkt,
          abzuege: abzuege.map((a, i) => ({ typId: a.typId, betragCent: abzugCent[i] })),
        })
      );
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Die Regel konnte nicht gespeichert werden.");
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <Modal titel="Auszahlungsregel" onClose={onSchliessen}>
      <form className="zv-kb-formular" onSubmit={speichern}>
        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler" role="alert">
            <IFehler />
            {fehler}
          </div>
        )}
        {vorher && <p className="zv-kb-hinweiszeile">Die laufende Regel endet am Tag vor dem Beginn der neuen.</p>}
        <div className="zv-kb-zwei-spalten">
          <div className="zv-field">
            <label id="regel-ab-label" htmlFor="regel-ab">Gilt ab</label>
            <Monatsfeld id="regel-ab" value={ab} onChange={setAb} aria-labelledby="regel-ab-label" />
          </div>
          <div className="zv-field">
            <label id="regel-bis-label" htmlFor="regel-bis">Gilt bis (einschließlich)</label>
            {mitEnde ? <Monatsfeld id="regel-bis" value={bis} onChange={setBis} min={ab} aria-labelledby="regel-bis-label" /> : <p className="zv-kb-klein">offen</p>}
            <label className="zv-checkbox-zeile">
              <input type="checkbox" checked={!mitEnde} onChange={(e) => setMitEnde(!e.target.checked)} />
              Ohne Ende
            </label>
          </div>
        </div>
        <div className="zv-field">
          <label htmlFor="regel-betrag">1 · Monatsbetrag (Grundlage)</label>
          <input id="regel-betrag" className="zv-mono zv-kb-betrag-eingabe" inputMode="decimal" placeholder="449,00" value={betrag} onChange={(e) => setBetrag(e.target.value)} required />
          <small className="zv-sub">Fest für den Zeitraum. Vier Wochen vor Ablauf erinnert das Kassenbuch an eine neue Regel.</small>
        </div>

        <fieldset className="zv-kb-feldgruppe">
          <legend>2 · Monatliche Abzüge</legend>
          {festeWirkend.length > 0 && (
            <ul className="zv-kb-art-liste" aria-label="Feste Kosten des Trägers" data-pruefung="regel-feste-kosten">
              {festeWirkend.map((p) => (
                <li key={p.festeKostenId} className="zv-kb-art-zeile">
                  <span className="zv-fk-stapel">
                    <span>{p.typBezeichnung}</span>
                    <span className="zv-kb-klein">
                      feste Kosten · {p.quelle === "person" ? "eigener Betrag" : p.quelle === "haus" ? "Betrag des Hauses" : "Standard des Trägers"}
                      {p.art === "prozent" && p.hinweis ? ` · ${p.hinweis}` : ""}
                    </span>
                  </span>
                  <span className="zv-mono">−{formatBetrag(p.abzugCent ?? 0)}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="zv-kb-teile">
            {abzuege.map((a, i) => {
              const t = abzugTypen.find((x) => x.id === a.typId);
              return (
                <div className="zv-kb-teil" key={i}>
                  <div className="zv-field">
                    <label htmlFor={`abzug-typ-${i}`}>Abzug {i + 1}</label>
                    <select id={`abzug-typ-${i}`} value={a.typId} onChange={(e) => setAbzuege((alt) => alt.map((z, j) => (j === i ? { ...z, typId: e.target.value } : z)))}>
                      <option value="">Art wählen</option>
                      {abzugTypen.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.bezeichnung}
                        </option>
                      ))}
                    </select>
                  </div>
                  <span className="zv-kb-klein zv-kb-teil-zweck">
                    {t ? (verwendungVonTyp(t) === "ansparen" ? "in den Spartopf" : `aufs Hauskonto ${t.hauskontoBezeichnung ?? ""}`) : ""}
                  </span>
                  <div className="zv-field">
                    <label htmlFor={`abzug-betrag-${i}`}>Betrag (€)</label>
                    <input
                      id={`abzug-betrag-${i}`}
                      className="zv-mono"
                      inputMode="decimal"
                      placeholder="0,00"
                      value={a.betrag}
                      onChange={(e) => setAbzuege((alt) => alt.map((z, j) => (j === i ? { ...z, betrag: e.target.value } : z)))}
                    />
                  </div>
                  <button type="button" className="zv-icon-btn" aria-label={`Abzug ${i + 1} entfernen`} onClick={() => setAbzuege((alt) => alt.filter((_, j) => j !== i))}>
                    <IAbbrechen />
                  </button>
                </div>
              );
            })}
            {abzuege.length < 9 && (
              <button type="button" className="zv-link-btn" onClick={() => setAbzuege((alt) => [...alt, { typId: "", betrag: "" }])}>
                <INeu />
                Abzug hinzufügen
              </button>
            )}
          </div>
          <small className="zv-sub">
            {festeWirkend.length > 0 ? "Feste Kosten kommen vom Träger und werden unter „Anpassen“ in der Akte geändert. " : ""}
            Weitere Abzüge: wählbar sind die Arten, bei denen „In der Auszahlungsregel als Abzug wählbar“ an ist (Typen &amp; Listen).
          </small>
        </fieldset>

        <fieldset className="zv-kb-feldgruppe">
          <legend>Abzüge buchen</legend>
          <div className="zv-segmented" role="radiogroup" aria-label="Abzüge buchen">
            {(
              [
                ["monatsanfang", "Am 1. des Monats"],
                ["eingang", "Mit dem Eingang"],
              ] as const
            ).map(([w, l]) => (
              <button key={w} type="button" role="radio" aria-checked={zeitpunkt === w} className={zeitpunkt === w ? "active" : ""} onClick={() => setZeitpunkt(w)}>
                {l}
              </button>
            ))}
          </div>
          <small className="zv-sub">Einmal im Monat als Umbuchung. Sie bestätigen die Umbuchungen gesammelt im Kassenbuch.</small>
        </fieldset>

        <fieldset className="zv-kb-feldgruppe">
          <legend>3 · Der Rest wird ausgezahlt</legend>
          <div className="zv-kb-chips" role="radiogroup" aria-label="Rhythmus">
            {RHYTHMUS.map((r) => (
              <button key={r.wert} type="button" role="radio" aria-checked={rhythmus === r.wert} className={rhythmus === r.wert ? "zv-kb-chip active" : "zv-kb-chip"} onClick={() => setRhythmus(r.wert)}>
                {r.label}
              </button>
            ))}
          </div>
          <div className="zv-field">
            <label htmlFor="regel-tag">Auszahlungstag</label>
            <select id="regel-tag" value={tag} onChange={(e) => setTag(Number(e.target.value))}>
              {[1, 2, 3, 4, 5, 6, 7].map((t) => (
                <option key={t} value={t}>
                  {WOCHENTAG_LABEL[t]}
                </option>
              ))}
            </select>
          </div>
        </fieldset>

        <div className="zv-kb-regel-rechnung" aria-live="polite">
          <span className="zv-mono">
            {formatBetrag(Number.isFinite(monatCent) ? monatCent : 0)}
            {[...festeCent, ...abzugCent].map((c) => ` − ${formatBetrag(Number.isFinite(c) ? c : 0)}`).join("")} = {formatBetrag(rest)}
            {anteil > 1 ? ` ÷ ${anteil}` : ""}
          </span>
          <strong>
            {formatBetrag(rest > 0 ? Math.floor(rest / anteil) : 0)} {anteil === 4 ? "je Woche" : anteil === 2 ? "alle 2 Wochen" : "im Monat"}
          </strong>
        </div>
        {anteil === 4 && (
          <div className="zv-hinweis">
            <IInfo />
            <span>
              Jeder Monat hat genau 4 Auszahlungen
              {fuenfterMonat ? ` (nächster Monat mit 5 ${WOCHENTAG_LABEL[tag]}en: ${monatText(fuenfterMonat)})` : ""}. Den 5. {WOCHENTAG_LABEL[tag]}{" "}
              {fuenfte === "verschieben" ? "verschiebt der Träger auf den 1. des Folgemonats" : "zahlt der Träger als Vorgriff auf den Folgemonat aus"} (Einstellungen →
              Kassenbuch). Der letzte Teil gleicht Cent-Reste aus.
            </span>
          </div>
        )}
        <button type="submit" className="zv-btn zv-btn-block" disabled={laeuft}>
          <ISpeichern />
          {laeuft ? "Speichert …" : "Regel speichern"}
        </button>
      </form>
    </Modal>
  );
}
