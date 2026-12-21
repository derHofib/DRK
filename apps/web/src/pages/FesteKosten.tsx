import { CSSProperties, FormEvent, useEffect, useState } from "react";
import {
  FESTE_KOSTEN_GILT_FUER_LABEL,
  prozentText,
  verwendungVonTyp,
  type FesteKostenArt,
  type FesteKostenBetragDto,
  type FesteKostenBetragEingabe,
  type FesteKostenDto,
  type FesteKostenGiltFuer,
  type FesteKostenVorschauDto,
  type KassenbuchungTypDto,
  type StandortDto,
} from "@zimmerakte/shared";
import { api } from "../api/client";
import { formatBetrag, heuteBerlin } from "../format";
import { Modal } from "../components/Modal";
import { Monatsfeld } from "../components/Datumsfeld";
import { centAusEingabe } from "../components/kassenbuch/kassenbuch-logik";
import { IAbbrechen, IAktivieren, IBearbeiten, IDeaktivieren, IFehler, IHauskonto, IInfo, ILoeschen, INeu, ISpartopf, ISpeichern } from "../components/icons";

/** "5" oder "5,5" -> Basispunkte (500, 550). NaN bei ungueltiger Eingabe. */
export function bpAusEingabe(text: string): number {
  const t = text.trim().replace("%", "").replace(",", ".").trim();
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(t)) return Number.NaN;
  return Math.round(Number(t) * 100);
}

export function betragText(b: { art: FesteKostenArt; betragCent: number | null; prozentBp: number | null }): string {
  return b.art === "euro" ? formatBetrag(b.betragCent ?? 0) : `${prozentText(b.prozentBp ?? 0)} vom Monatsbetrag`;
}

function monatKurz(iso: string): string {
  return `${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

function monatLang(monat: string): string {
  const [j, m] = monat.split("-").map(Number);
  return new Date(Date.UTC(j, m - 1, 1)).toLocaleDateString("de-DE", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** Der Betrag, der im laufenden Monat gilt, und der naechste angekuendigte -- je Traeger oder Haus. */
function aktuellUndKuenftig(betraege: FesteKostenBetragDto[], standortId: string | null, monat: string) {
  const eigene = betraege.filter((b) => b.standortId === standortId).sort((a, b) => b.giltAb.localeCompare(a.giltAb));
  const aktuell = eigene.find((b) => b.giltAb.slice(0, 7) <= monat) ?? null;
  const kuenftig = eigene.filter((b) => b.giltAb.slice(0, 7) > monat).reverse()[0] ?? null;
  return { aktuell, kuenftig };
}

/** Euro oder Prozent mit Eingabefeld -- an zwei Stellen gebraucht (Traeger und Akte). */
export function BetragEingabe({
  id,
  art,
  setArt,
  wert,
  setWert,
}: {
  id: string;
  art: FesteKostenArt;
  setArt: (a: FesteKostenArt) => void;
  wert: string;
  setWert: (w: string) => void;
}) {
  return (
    <div className="zv-fk-betrag">
      <div className="zv-segmented" role="radiogroup" aria-label="Euro oder Prozent">
        {(
          [
            ["euro", "Euro im Monat"],
            ["prozent", "Prozent"],
          ] as const
        ).map(([w, l]) => (
          <button key={w} type="button" role="radio" aria-checked={art === w} className={art === w ? "active" : ""} onClick={() => setArt(w)}>
            {l}
          </button>
        ))}
      </div>
      <div className="zv-field">
        <label htmlFor={id}>{art === "euro" ? "Betrag (€)" : "Prozent vom Monatsbetrag (%)"}</label>
        <input id={id} className="zv-mono zv-kb-betrag-eingabe" inputMode="decimal" placeholder={art === "euro" ? "30,00" : "5"} value={wert} onChange={(e) => setWert(e.target.value)} />
      </div>
      {art === "prozent" && <small className="zv-sub">Prozent rechnet vom Monatsbetrag der Auszahlungsregel. Ohne Regel wird ein Prozent-Abzug nicht gebucht.</small>}
    </div>
  );
}

/** Wert aus BetragEingabe -> Eingabe fuer die API, oder eine Fehlermeldung. */
export function betragWerte(art: FesteKostenArt, wert: string): { betragCent: number | null; prozentBp: number | null } | string {
  if (art === "euro") {
    const c = centAusEingabe(wert);
    return Number.isFinite(c) && c > 0 ? { betragCent: c, prozentBp: null } : "Bitte einen Betrag wie 30,00 eingeben.";
  }
  const bp = bpAusEingabe(wert);
  return Number.isFinite(bp) && bp > 0 && bp < 10000 ? { betragCent: null, prozentBp: bp } : "Bitte einen Prozentsatz wie 5 oder 2,5 eingeben.";
}

/**
 * Feste Kosten (Migration 0116; Wunsch Dennis 19.12.2026: "allgemeine Kosten
 * einstellen, was automatisch vom HZL abgezogen wird, je nach Einstellung je
 * Klienten"). Ein Betrag gilt ab einem Monat; ein neuer Betrag wirkt
 * automatisch bei allen, die den Standard nutzen. Abweichungen je Person
 * stehen in der Akte, abweichende Haeuser hier.
 */
export function FesteKosten() {
  const [liste, setListe] = useState<FesteKostenDto[] | null>(null);
  const [typen, setTypen] = useState<KassenbuchungTypDto[]>([]);
  const [standorte, setStandorte] = useState<StandortDto[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [einstellung, setEinstellung] = useState<FesteKostenDto | "neu" | null>(null);
  const [betragFuer, setBetragFuer] = useState<FesteKostenDto | null>(null);
  const monat = heuteBerlin().slice(0, 7);

  useEffect(() => {
    api.festeKosten().then(setListe).catch((e) => setFehler(e.message));
    api.kassenbuchungTypenListe().then(setTypen).catch(() => setTypen([]));
    api.standorteListe().then(setStandorte).catch(() => setStandorte([]));
  }, []);

  async function aktivSchalten(f: FesteKostenDto) {
    setFehler(null);
    try {
      setListe(await api.festeKostenAendern(f.id, { aktiv: !f.aktiv }));
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Ändern fehlgeschlagen.");
    }
  }

  const waehlbar = typen.filter((t) => {
    const v = verwendungVonTyp(t);
    return t.aktiv && t.alsAbzug && (v === "ansparen" || v === "einbehalten") && !liste?.some((f) => f.typId === t.id);
  });

  return (
    <div data-pruefung="feste-kosten">
      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler" role="alert">
          <IFehler />
          {fehler}
        </div>
      )}
      <div className="zv-seiten-kopf zv-seiten-kopf-ohne-titel">
        <button className="zv-btn" onClick={() => setEinstellung("neu")} disabled={waehlbar.length === 0}>
          <INeu />
          Neue feste Kosten
        </button>
      </div>
      <p className="zv-sub zv-kb-erklaerung">
        Was jeden Monat vom HZL abgezogen wird, z. B. Stromgeld oder Spargeld. Ein neuer Betrag gilt ab dem gewählten Monat bei allen, die den
        Standard nutzen. Einzelne Klient:innen bekommen in der Akte unter „Auszahlungsregel“ einen anderen Betrag oder keinen Abzug. Gebucht wird
        einmal im Monat mit der Monatsumbuchung im Kassenbuch.
      </p>
      {liste && liste.length === 0 && (
        <p className="zv-kb-hinweiszeile">
          Noch keine festen Kosten. Wählbar sind Buchungsarten zum Einbehalten oder Ansparen, bei denen „In der Auszahlungsregel als Abzug wählbar“
          an ist (Buchungsarten).
        </p>
      )}
      {liste && liste.length > 0 && (
        <div className="zv-karten-liste" style={{ "--zv-liste-spalten": "1.6fr 2fr 1.6fr 1fr 1.8fr" } as CSSProperties}>
          <div className="zv-liste-kopf">
            <span>Kosten</span>
            <span>Betrag im Monat</span>
            <span>Gilt für</span>
            <span>Betrifft</span>
            <span></span>
          </div>
          {liste.map((f) => {
            const { aktuell, kuenftig } = aktuellUndKuenftig(f.betraege, null, monat);
            const haeuser = [...new Set(f.betraege.filter((b) => b.standortId).map((b) => b.standortName))];
            return (
              <div key={f.id} className={`zv-info-karte${f.aktiv ? "" : " zv-fk-inaktiv"}`} data-pruefung="feste-kosten-zeile">
                <span className="zv-liste-zelle-titel">
                  {f.verwendung === "ansparen" ? <ISpartopf className="zv-kb-icon-inline" /> : <IHauskonto className="zv-kb-icon-inline" />}
                  {f.typBezeichnung}
                  <span className="zv-sub-inline">{f.verwendung === "ansparen" ? "in den Spartopf" : `aufs Hauskonto ${f.hauskontoBezeichnung ?? ""}`}</span>
                </span>
                <span className="zv-liste-zelle" data-label="Betrag im Monat">
                  <span className="zv-fk-stapel">
                    <span className="zv-mono">{aktuell ? betragText(aktuell) : "noch keiner"}</span>
                    {kuenftig && (
                      <span className="zv-kb-klein">
                        ab {monatKurz(kuenftig.giltAb)}: {betragText(kuenftig)}
                      </span>
                    )}
                    {haeuser.length > 0 && <span className="zv-kb-klein">eigener Betrag: {haeuser.join(", ")}</span>}
                  </span>
                </span>
                <span className="zv-liste-zelle" data-label="Gilt für">
                  <span className="zv-fk-stapel">
                    <span>
                      {f.giltFuer === "haeuser"
                        ? standorte.filter((s) => f.standortIds.includes(s.id)).map((s) => s.name).join(", ") || "Häuser"
                        : FESTE_KOSTEN_GILT_FUER_LABEL[f.giltFuer]}
                    </span>
                    <span className="zv-kb-klein">{f.ohneRegel ? "auch ohne Auszahlungsregel" : "nur mit Auszahlungsregel"}</span>
                  </span>
                </span>
                <span className="zv-liste-zelle" data-label="Betrifft">
                  {f.aktiv ? `${f.betroffen} ${f.betroffen === 1 ? "Person" : "Personen"}` : <span className="zv-pill zv-pill-neutral">Inaktiv</span>}
                </span>
                <span className="zv-liste-zelle-aktionen">
                  <button className="zv-link-btn" onClick={() => setBetragFuer(f)} disabled={!f.aktiv}>
                    <IBearbeiten />
                    Betrag ändern
                  </button>
                  <button className="zv-link-btn" onClick={() => setEinstellung(f)}>
                    Für wen
                  </button>
                  <button className="zv-link-btn" onClick={() => aktivSchalten(f)}>
                    {f.aktiv ? <IDeaktivieren /> : <IAktivieren />}
                    {f.aktiv ? "Beenden" : "Wieder aktivieren"}
                  </button>
                </span>
              </div>
            );
          })}
        </div>
      )}

      {einstellung && (
        <EinstellungDialog
          vorher={einstellung === "neu" ? null : einstellung}
          typen={waehlbar}
          standorte={standorte}
          onSchliessen={() => setEinstellung(null)}
          onGespeichert={(l) => {
            setListe(l);
            setEinstellung(null);
          }}
        />
      )}
      {betragFuer && (
        <BetragDialog
          f={liste?.find((x) => x.id === betragFuer.id) ?? betragFuer}
          standorte={standorte}
          onSchliessen={() => setBetragFuer(null)}
          onGespeichert={(l) => setListe(l)}
        />
      )}
    </div>
  );
}

function EinstellungDialog({
  vorher,
  typen,
  standorte,
  onSchliessen,
  onGespeichert,
}: {
  vorher: FesteKostenDto | null;
  typen: KassenbuchungTypDto[];
  standorte: StandortDto[];
  onSchliessen: () => void;
  onGespeichert: (l: FesteKostenDto[]) => void;
}) {
  const [typId, setTypId] = useState(typen[0]?.id ?? "");
  const [giltFuer, setGiltFuer] = useState<FesteKostenGiltFuer>(vorher?.giltFuer ?? "alle");
  const [haeuser, setHaeuser] = useState<string[]>(vorher?.standortIds ?? []);
  const [ohneRegel, setOhneRegel] = useState(vorher?.ohneRegel ?? true);
  const [art, setArt] = useState<FesteKostenArt>("euro");
  const [wert, setWert] = useState("");
  const [ab, setAb] = useState(heuteBerlin().slice(0, 7));
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  async function speichern(e: FormEvent) {
    e.preventDefault();
    setFehler(null);
    if (giltFuer === "haeuser" && haeuser.length === 0) return setFehler("Bitte mindestens ein Haus wählen.");
    setLaeuft(true);
    try {
      if (vorher) {
        onGespeichert(await api.festeKostenAendern(vorher.id, { giltFuer, standortIds: haeuser, ohneRegel }));
      } else {
        const w = betragWerte(art, wert);
        if (typeof w === "string") {
          setLaeuft(false);
          return setFehler(w);
        }
        if (!typId) {
          setLaeuft(false);
          return setFehler("Bitte eine Buchungsart wählen.");
        }
        onGespeichert(
          await api.festeKostenAnlegen({ typId, giltFuer, standortIds: haeuser, ohneRegel, betrag: { standortId: null, giltAb: `${ab}-01`, art, ...w } })
        );
      }
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Speichern fehlgeschlagen.");
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <Modal titel={vorher ? `${vorher.typBezeichnung}: für wen` : "Neue feste Kosten"} onClose={onSchliessen}>
      <form className="zv-kb-formular" onSubmit={speichern}>
        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler" role="alert">
            <IFehler />
            {fehler}
          </div>
        )}
        {!vorher && (
          <div className="zv-field">
            <label htmlFor="fk-typ">Buchungsart</label>
            <select id="fk-typ" value={typId} onChange={(e) => setTypId(e.target.value)}>
              {typen.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.bezeichnung} ({verwendungVonTyp(t) === "ansparen" ? "in den Spartopf" : `aufs Hauskonto ${t.hauskontoBezeichnung ?? ""}`})
                </option>
              ))}
            </select>
            <small className="zv-sub">Was mit dem Geld passiert, legt die Buchungsart fest.</small>
          </div>
        )}
        <fieldset className="zv-kb-feldgruppe">
          <legend>Gilt automatisch für</legend>
          <div className="zv-kb-chips" role="radiogroup" aria-label="Gilt automatisch für">
            {(Object.keys(FESTE_KOSTEN_GILT_FUER_LABEL) as FesteKostenGiltFuer[]).map((g) => (
              <button key={g} type="button" role="radio" aria-checked={giltFuer === g} className={giltFuer === g ? "zv-kb-chip active" : "zv-kb-chip"} onClick={() => setGiltFuer(g)}>
                {FESTE_KOSTEN_GILT_FUER_LABEL[g]}
              </button>
            ))}
          </div>
          {giltFuer === "haeuser" && (
            <div className="zv-fk-haeuser">
              {standorte.map((s) => (
                <label key={s.id} className="zv-checkbox-zeile">
                  <input
                    type="checkbox"
                    checked={haeuser.includes(s.id)}
                    onChange={(e) => setHaeuser((alt) => (e.target.checked ? [...alt, s.id] : alt.filter((x) => x !== s.id)))}
                  />
                  {s.name}
                </label>
              ))}
            </div>
          )}
          <small className="zv-sub">Maßgeblich ist das Zimmer am Monatsersten. In der Akte lässt sich jede Person einzeln zuordnen oder ausnehmen.</small>
        </fieldset>
        <label className="zv-checkbox-zeile">
          <input type="checkbox" checked={ohneRegel} onChange={(e) => setOhneRegel(e.target.checked)} />
          Auch bei Klient:innen ohne Auszahlungsregel abziehen
        </label>
        {!vorher && (
          <fieldset className="zv-kb-feldgruppe">
            <legend>Betrag</legend>
            <BetragEingabe id="fk-wert" art={art} setArt={setArt} wert={wert} setWert={setWert} />
            <div className="zv-field">
              <label id="fk-ab-label" htmlFor="fk-ab">Gilt ab</label>
              <Monatsfeld id="fk-ab" value={ab} onChange={setAb} min={heuteBerlin().slice(0, 7)} aria-labelledby="fk-ab-label" />
            </div>
          </fieldset>
        )}
        <div className="zv-vorschau-zeile zv-kb-formular-knoepfe">
          <button className="zv-btn" type="submit" disabled={laeuft}>
            <ISpeichern />
            {laeuft ? "Speichert …" : "Speichern"}
          </button>
          <button className="zv-btn zv-btn-still" type="button" onClick={onSchliessen}>
            <IAbbrechen />
            Abbrechen
          </button>
        </div>
      </form>
    </Modal>
  );
}

function BetragDialog({
  f,
  standorte,
  onSchliessen,
  onGespeichert,
}: {
  f: FesteKostenDto;
  standorte: StandortDto[];
  onSchliessen: () => void;
  onGespeichert: (l: FesteKostenDto[]) => void;
}) {
  const monat = heuteBerlin().slice(0, 7);
  const naechster = (() => {
    const [j, m] = monat.split("-").map(Number);
    return new Date(Date.UTC(j, m, 1)).toISOString().slice(0, 7);
  })();
  const [fuer, setFuer] = useState<string>("");
  const [ab, setAb] = useState(naechster);
  const [art, setArt] = useState<FesteKostenArt>("euro");
  const [wert, setWert] = useState("");
  const [vorschau, setVorschau] = useState<FesteKostenVorschauDto | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [gespeichert, setGespeichert] = useState(false);

  const eingabe = (): FesteKostenBetragEingabe | string => {
    const w = betragWerte(art, wert);
    return typeof w === "string" ? w : { standortId: fuer || null, giltAb: `${ab}-01`, art, ...w };
  };

  // Vorschau beim Tippen: dieselbe Ableitung wie beim Buchen, auf dem Server.
  useEffect(() => {
    const e = eingabe();
    if (typeof e === "string") {
      setVorschau(null);
      return;
    }
    let aktuell = true;
    const t = setTimeout(() => {
      api
        .festeKostenBetragVorschau(f.id, e)
        .then((v) => aktuell && setVorschau(v))
        .catch(() => aktuell && setVorschau(null));
    }, 300);
    return () => {
      aktuell = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fuer, ab, art, wert, f.id]);

  async function speichern(ev: FormEvent) {
    ev.preventDefault();
    setFehler(null);
    setGespeichert(false);
    const e = eingabe();
    if (typeof e === "string") return setFehler(e);
    setLaeuft(true);
    try {
      onGespeichert(await api.festeKostenBetragSetzen(f.id, e));
      setWert("");
      setGespeichert(true);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Speichern fehlgeschlagen.");
    } finally {
      setLaeuft(false);
    }
  }

  async function zuruecknehmen(b: FesteKostenBetragDto) {
    setFehler(null);
    try {
      onGespeichert(await api.festeKostenBetragZuruecknehmen(b.id));
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Zurücknehmen fehlgeschlagen.");
    }
  }

  const sortiert = [...f.betraege].sort((a, b) => (a.standortName ?? "").localeCompare(b.standortName ?? "") || b.giltAb.localeCompare(a.giltAb));

  return (
    <Modal titel={`${f.typBezeichnung}: Betrag`} onClose={onSchliessen}>
      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler" role="alert">
          <IFehler />
          {fehler}
        </div>
      )}
      {gespeichert && (
        <div className="zv-hinweis" role="status">
          <IInfo />
          Gespeichert. Der neue Betrag gilt ab dem gewählten Monat.
        </div>
      )}
      <table className="zv-table zv-kb-abschlag-tabelle" aria-label="Beträge">
        <thead>
          <tr>
            <th>Für</th>
            <th>Gilt ab</th>
            <th className="zv-num">Betrag</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {sortiert.map((b) => (
            <tr key={b.id}>
              <td>{b.standortName ?? "Träger (alle Häuser)"}</td>
              <td>{monatKurz(b.giltAb)}</td>
              <td className="zv-num">{betragText(b)}</td>
              <td>
                {b.giltAb.slice(0, 7) > monat && (
                  <button className="zv-link-btn" aria-label={`Betrag ab ${monatKurz(b.giltAb)} zurücknehmen`} onClick={() => zuruecknehmen(b)}>
                    <ILoeschen />
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <form className="zv-kb-formular" onSubmit={speichern}>
        <div className="zv-kb-zwei-spalten">
          <div className="zv-field">
            <label htmlFor="fk-fuer">Für</label>
            <select id="fk-fuer" value={fuer} onChange={(e) => setFuer(e.target.value)}>
              <option value="">Träger (alle Häuser ohne eigenen Betrag)</option>
              {standorte.map((s) => (
                <option key={s.id} value={s.id}>
                  nur {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="zv-field">
            <label id="fk-neu-ab-label" htmlFor="fk-neu-ab">Gilt ab</label>
            <Monatsfeld id="fk-neu-ab" value={ab} onChange={setAb} min={monat} aria-labelledby="fk-neu-ab-label" />
          </div>
        </div>
        <BetragEingabe id="fk-neu-wert" art={art} setArt={setArt} wert={wert} setWert={setWert} />
        {vorschau && (
          <div className={`zv-hinweis${vorschau.ohneRest.length ? " zv-hinweis-fehler" : ""}`} aria-live="polite" data-pruefung="fk-vorschau">
            <IInfo />
            <span>
              Betrifft {vorschau.betroffen} {vorschau.betroffen === 1 ? "Klient:in" : "Klient:innen"} ab {monatLang(vorschau.monat)}.
              {vorschau.mitAbweichung > 0 && ` ${vorschau.mitAbweichung} mit eigenem Betrag oder „entfällt“ bleiben, wie sie sind.`}
              {vorschau.ohneRest.length > 0 && ` Bei ${vorschau.ohneRest.join(", ")} bliebe nichts zum Auszahlen.`}
            </span>
          </div>
        )}
        <small className="zv-sub">
          Ein Haus mit eigenem Betrag behält ihn, bis es selbst einen neuen bekommt. Was schon umgebucht ist, bleibt, wie es gebucht wurde.
        </small>
        <div className="zv-vorschau-zeile zv-kb-formular-knoepfe">
          <button className="zv-btn" type="submit" disabled={laeuft}>
            <ISpeichern />
            {laeuft ? "Speichert …" : "Neuen Betrag speichern"}
          </button>
          <button className="zv-btn zv-btn-still" type="button" onClick={onSchliessen}>
            <IAbbrechen />
            Schließen
          </button>
        </div>
      </form>
    </Modal>
  );
}
