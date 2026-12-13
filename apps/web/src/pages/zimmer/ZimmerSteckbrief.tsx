import { FormEvent, useEffect, useRef, useState } from "react";
import type {
  ZimmerFotoDto,
  ZimmerInventarZustand,
  ZimmerListEintragDto,
  ZimmerSteckbriefDto,
  ZimmerZaehlerDto,
  ZimmerZaehlerstandAnlass,
} from "@zimmerakte/shared";
import {
  STANDORT_BARRIEREFREIHEIT_LABEL,
  ZIMMER_ART_LABEL,
  ZIMMER_INVENTAR_ZUSTAND_LABEL,
  ZIMMER_ZAEHLER_ART_LABEL,
  ZIMMER_ZAEHLER_EINHEIT,
  ZIMMER_ZAEHLERSTAND_ANLASS_LABEL,
} from "@zimmerakte/shared";
import { api } from "../../api/client";
import { formatBetrag, formatDatum, heuteBerlin } from "../../format";
import { Datumsfeld } from "../../components/Datumsfeld";
import {
  IAbbrechen,
  IArchivieren,
  IBearbeiten,
  IBelegFoto,
  IFehler,
  IInventar,
  IMiete,
  INeu,
  ISchluessel,
  ISpeichern,
  IZaehler,
  ILoeschen,
} from "../../components/icons";

const FOTOS_MAX = 8;

function zahlLesen(text: string): number | null {
  const t = text.trim().replace(/\s/g, "");
  if (!t) return null;
  return Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
}

function formatZahl(n: number): string {
  return n.toLocaleString("de-DE", { maximumFractionDigits: 3 });
}

/**
 * Ein Foto; die Bild-URL wird mit Token geholt (blobUrl), weil Zimmerfotos
 * wie alles andere nur mit Anmeldung und Standort-Sicht ausgeliefert werden
 * -- ein <img src="/api/..."> haette keinen Authorization-Header.
 */
function ZimmerFotoBild({ zimmerId, foto, onEntfernen }: { zimmerId: string; foto: ZimmerFotoDto; onEntfernen: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let aktiv = true;
    let geladen: string | null = null;
    api
      .zimmerFotoUrl(zimmerId, foto.id, foto.version)
      .then((u) => {
        geladen = u;
        if (aktiv) setUrl(u);
        else URL.revokeObjectURL(u);
      })
      .catch(() => {});
    return () => {
      aktiv = false;
      if (geladen) URL.revokeObjectURL(geladen);
    };
  }, [zimmerId, foto.id, foto.version]);
  return (
    <li className="zv-zimmer-foto">
      {url ? <img src={url} alt={foto.beschriftung ?? "Foto des Zimmers"} /> : <span className="zv-zimmer-foto-platz" aria-hidden="true" />}
      <button type="button" className="zv-icon-btn zv-zimmer-foto-weg" aria-label={`Foto ${foto.beschriftung ?? ""} entfernen`.replace("  ", " ")} onClick={onEntfernen}>
        <ILoeschen />
      </button>
    </li>
  );
}

/**
 * Steckbrief im Zimmer-Panel (Konzept „Neues Zimmer“): was der Raum ist und
 * was drin steht. Eigener Baustein, weil das Panel in Zimmer.tsx schon die
 * Belegungslogik traegt. Inventar, Zaehlerstaende und Miete werden hier
 * gepflegt, nicht im Bearbeiten-Dialog: sie haben eigene Regeln (ausmustern
 * statt loeschen, Staende nur anhaengen) und eine Zeile je Aenderung.
 */
export function ZimmerSteckbrief({ zimmer, onBearbeiten }: { zimmer: ZimmerListEintragDto; onBearbeiten: () => void }) {
  const [s, setS] = useState<ZimmerSteckbriefDto | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [inventarNeu, setInventarNeu] = useState(false);
  const [standFuer, setStandFuer] = useState<string | null>(null);
  const [mieteNeu, setMieteNeu] = useState(false);
  const fotoEingabe = useRef<HTMLInputElement>(null);

  // zimmer.merkmalIds etc. im Schluessel: nach "Angaben bearbeiten" laedt die
  // Seite die Liste neu, und der Steckbrief soll dann nicht veraltet bleiben.
  const neuLadenSchluessel = [zimmer.id, zimmer.nummer, zimmer.art, zimmer.bezeichnung, zimmer.flaecheQm, zimmer.barrierefreiheit, zimmer.anschrift, zimmer.merkmalIds.join(",")].join("|");
  useEffect(() => {
    let abgebrochen = false;
    setFehler(null);
    api
      .zimmerSteckbrief(zimmer.id)
      .then((d) => !abgebrochen && setS(d))
      .catch((err) => !abgebrochen && setFehler(err instanceof Error ? err.message : "Steckbrief konnte nicht geladen werden."));
    return () => {
      abgebrochen = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [neuLadenSchluessel]);

  if (!s) {
    return (
      <section aria-label="Steckbrief" className="zv-zimmer-steckbrief">
        <div className="zv-abschnittskopf">
          <h3>Steckbrief</h3>
        </div>
        {fehler ? (
          <div className="zv-hinweis zv-hinweis-fehler">
            <IFehler />
            {fehler}
          </div>
        ) : (
          <p className="zv-rand-leer">Lädt …</p>
        )}
      </section>
    );
  }
  const steckbrief = s;

  async function ausfuehren(aktion: () => Promise<void>, ersatz: string) {
    setFehler(null);
    try {
      await aktion();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : ersatz);
    }
  }

  async function fotosHochladen(dateien: FileList | null) {
    if (!dateien?.length) return;
    const frei = FOTOS_MAX - steckbrief.fotos.length;
    await ausfuehren(async () => {
      let fotos = steckbrief.fotos;
      for (const d of Array.from(dateien).slice(0, Math.max(frei, 0))) fotos = await api.zimmerFotoHochladen(zimmer.id, d, null);
      setS({ ...steckbrief, fotos });
      if (dateien.length > frei) setFehler(`Höchstens ${FOTOS_MAX} Fotos je Zimmer; ${dateien.length - frei} nicht hochgeladen.`);
    }, "Foto konnte nicht hochgeladen werden.");
    if (fotoEingabe.current) fotoEingabe.current.value = "";
  }

  async function inventarAnlegen(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formElement = e.currentTarget;
    const f = new FormData(formElement);
    await ausfuehren(async () => {
      const inventar = await api.zimmerInventarHinzufuegen(zimmer.id, {
        bezeichnung: String(f.get("bezeichnung") ?? "").trim(),
        anzahl: Number(f.get("anzahl") || 1),
        zustand: String(f.get("zustand")) as ZimmerInventarZustand,
      });
      setS({ ...steckbrief, inventar });
      formElement.reset();
      setInventarNeu(false);
    }, "Gegenstand konnte nicht angelegt werden.");
  }

  async function standErfassen(e: FormEvent<HTMLFormElement>, z: ZimmerZaehlerDto) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const stand = zahlLesen(String(f.get("stand") ?? ""));
    if (stand === null || Number.isNaN(stand)) {
      setFehler("Bitte den Zählerstand als Zahl angeben.");
      return;
    }
    await ausfuehren(async () => {
      const zaehler = await api.zimmerZaehlerstandErfassen(zimmer.id, z.id, {
        stand,
        abgelesenAm: String(f.get("abgelesenAm") || heuteBerlin()),
        anlass: String(f.get("anlass")) as ZimmerZaehlerstandAnlass,
        bemerkung: String(f.get("bemerkung") ?? "").trim() || null,
      });
      setS({ ...steckbrief, zaehler });
      setStandFuer(null);
    }, "Zählerstand konnte nicht gespeichert werden.");
  }

  async function mieteErfassen(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const kalt = zahlLesen(String(f.get("kalt") ?? ""));
    const nk = zahlLesen(String(f.get("nk") ?? "")) ?? 0;
    if (kalt === null || Number.isNaN(kalt) || Number.isNaN(nk)) {
      setFehler("Bitte Kaltmiete und Nebenkosten als Betrag angeben, z. B. 420,00.");
      return;
    }
    await ausfuehren(async () => {
      setS(
        await api.zimmerMieteErfassen(zimmer.id, {
          kaltmieteCent: Math.round(kalt * 100),
          nebenkostenCent: Math.round(nk * 100),
          giltAb: String(f.get("giltAb") || heuteBerlin()),
          vermieter: String(f.get("vermieter") ?? "").trim() || null,
          vermieterKontakt: String(f.get("kontakt") ?? "").trim() || null,
        }),
      );
      setMieteNeu(false);
    }, "Miete konnte nicht gespeichert werden.");
  }

  const fakten = [
    ZIMMER_ART_LABEL[s.art],
    s.bezeichnung,
    s.flaecheQm != null ? `${formatZahl(s.flaecheQm)} m²` : null,
    s.barrierefreiheit ? `${STANDORT_BARRIEREFREIHEIT_LABEL[s.barrierefreiheit]}${s.barrierefreiheitHinweis ? ` (${s.barrierefreiheitHinweis})` : ""}` : null,
  ].filter(Boolean);
  const wohnung = s.art === "wohnung";

  return (
    <section aria-label="Steckbrief" className="zv-zimmer-steckbrief" data-testid="zimmer-steckbrief">
      <div className="zv-abschnittskopf">
        <h3>Steckbrief</h3>
        <button type="button" className="zv-link-btn" onClick={onBearbeiten}>
          <IBearbeiten />
          Angaben bearbeiten
        </button>
      </div>
      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler" role="alert">
          <IFehler />
          {fehler}
        </div>
      )}

      <p className="zv-zimmer-fakten">{fakten.join(" · ")}</p>
      {s.anschrift && <p className="zv-zimmer-meta">{s.anschrift}</p>}
      {s.merkmale.length > 0 && (
        <ul className="zv-zimmer-merkmale" aria-label="Merkmale">
          {s.merkmale.map((m) => (
            <li key={m.id} className="zv-regel-chip zv-regel-chip-klein">
              {m.bezeichnung}
            </li>
          ))}
        </ul>
      )}

      <div className="zv-zimmer-steckbrief-teil">
        <h4>
          <IBelegFoto /> Fotos <span className="zv-abschnitt-zaehler">{s.fotos.length} von {FOTOS_MAX}</span>
        </h4>
        {s.fotos.length > 0 && (
          <ul className="zv-zimmer-fotos">
            {s.fotos.map((f) => (
              <ZimmerFotoBild
                key={f.id}
                zimmerId={zimmer.id}
                foto={f}
                onEntfernen={() => ausfuehren(async () => setS({ ...steckbrief, fotos: await api.zimmerFotoEntfernen(zimmer.id, f.id) }), "Foto konnte nicht entfernt werden.")}
              />
            ))}
          </ul>
        )}
        {s.fotos.length < FOTOS_MAX && (
          <label className="zv-link-btn zv-zimmer-datei">
            <INeu />
            Foto hinzufügen
            <input ref={fotoEingabe} type="file" accept="image/jpeg,image/png,image/webp" multiple className="zv-sr-only" onChange={(e) => fotosHochladen(e.target.files)} />
          </label>
        )}
      </div>

      <div className="zv-zimmer-steckbrief-teil">
        <h4>
          <IInventar /> Inventar <span className="zv-abschnitt-zaehler">{s.inventar.length}</span>
        </h4>
        {s.inventar.length === 0 ? (
          <p className="zv-rand-leer">Noch nichts erfasst.</p>
        ) : (
          <ul className="zv-zimmer-liste">
            {s.inventar.map((i) => (
              <li key={i.id} className="zv-zimmer-zeile">
                <div className="zv-zimmer-person-text">
                  <strong>
                    {i.anzahl > 1 ? `${i.anzahl} × ` : ""}
                    {i.bezeichnung}
                  </strong>
                  <span className="zv-zimmer-meta">{ZIMMER_INVENTAR_ZUSTAND_LABEL[i.zustand]}</span>
                </div>
                <span className="zv-zimmer-zeilen-aktionen">
                  <select
                    aria-label={`Zustand ${i.bezeichnung}`}
                    value={i.zustand}
                    className="zv-zimmer-zustand"
                    onChange={(e) =>
                      ausfuehren(
                        async () => setS({ ...steckbrief, inventar: await api.zimmerInventarAendern(zimmer.id, i.id, { zustand: e.target.value as ZimmerInventarZustand }) }),
                        "Zustand konnte nicht geändert werden.",
                      )
                    }
                  >
                    {(Object.keys(ZIMMER_INVENTAR_ZUSTAND_LABEL) as ZimmerInventarZustand[]).map((z) => (
                      <option key={z} value={z}>
                        {ZIMMER_INVENTAR_ZUSTAND_LABEL[z]}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="zv-link-btn"
                    title="Ausmustern: bleibt in der Historie, steht aber nicht mehr im Zimmer"
                    onClick={() => ausfuehren(async () => setS({ ...steckbrief, inventar: await api.zimmerInventarAendern(zimmer.id, i.id, { ausmustern: true }) }), "Gegenstand konnte nicht ausgemustert werden.")}
                  >
                    <IArchivieren />
                    Ausmustern
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
        {inventarNeu ? (
          <form className="zv-zimmer-aufgabe-neu" onSubmit={inventarAnlegen}>
            <input name="bezeichnung" aria-label="Gegenstand" placeholder="z. B. Kleiderschrank" required autoFocus maxLength={80} />
            <input name="anzahl" aria-label="Anzahl" type="number" min={1} max={999} defaultValue={1} />
            <select name="zustand" aria-label="Zustand" defaultValue="gut">
              {(Object.keys(ZIMMER_INVENTAR_ZUSTAND_LABEL) as ZimmerInventarZustand[]).map((z) => (
                <option key={z} value={z}>
                  {ZIMMER_INVENTAR_ZUSTAND_LABEL[z]}
                </option>
              ))}
            </select>
            <button className="zv-btn zv-btn-klein" type="submit">
              <ISpeichern />
              Hinzufügen
            </button>
            <button className="zv-btn zv-btn-sekundaer zv-btn-klein" type="button" onClick={() => setInventarNeu(false)}>
              <IAbbrechen />
              Abbrechen
            </button>
          </form>
        ) : (
          <button type="button" className="zv-link-btn zv-zimmer-neu-link" onClick={() => setInventarNeu(true)}>
            <INeu />
            Gegenstand hinzufügen
          </button>
        )}
      </div>

      <div className="zv-zimmer-steckbrief-teil">
        <h4>
          <ISchluessel /> Schlüssel
        </h4>
        <p className="zv-zimmer-meta">
          {s.schluesselAnzahl != null || s.schluesselKennung
            ? [s.schluesselAnzahl != null ? `${s.schluesselAnzahl} ${s.schluesselAnzahl === 1 ? "Schlüssel" : "Schlüssel"}` : null, s.schluesselKennung ? `Kennung ${s.schluesselKennung}` : null]
                .filter(Boolean)
                .join(" · ")
            : "Keine Angabe."}
        </p>
      </div>

      {(wohnung || s.zaehler.length > 0) && (
        <div className="zv-zimmer-steckbrief-teil">
          <h4>
            <IZaehler /> Zähler
          </h4>
          {s.zaehler.length === 0 ? (
            <p className="zv-rand-leer">Keine Zähler erfasst. Zähler legen Sie beim Anlegen der Wohnung an.</p>
          ) : (
            <ul className="zv-zimmer-liste">
              {s.zaehler.map((z) => {
                const letzter = z.staende[0];
                return (
                  <li key={z.id} className="zv-zimmer-zeile zv-zimmer-zaehler">
                    <div className="zv-zimmer-person-text">
                      <strong>
                        {ZIMMER_ZAEHLER_ART_LABEL[z.art]}
                        {z.nummer ? ` · Nr. ${z.nummer}` : ""}
                      </strong>
                      <span className="zv-zimmer-meta">
                        {letzter
                          ? `${formatZahl(letzter.stand)} ${ZIMMER_ZAEHLER_EINHEIT[z.art]} am ${formatDatum(letzter.abgelesenAm)} (${ZIMMER_ZAEHLERSTAND_ANLASS_LABEL[letzter.anlass]})`
                          : "Noch kein Stand."}
                      </span>
                    </div>
                    <span className="zv-zimmer-zeilen-aktionen">
                      <button type="button" className="zv-link-btn" onClick={() => setStandFuer(standFuer === z.id ? null : z.id)}>
                        <INeu />
                        Stand
                      </button>
                    </span>
                    {standFuer === z.id && (
                      <form className="zv-zimmer-aufgabe-neu zv-zimmer-stand-neu" onSubmit={(e) => standErfassen(e, z)}>
                        <input name="stand" aria-label={`Stand in ${ZIMMER_ZAEHLER_EINHEIT[z.art]}`} inputMode="decimal" placeholder={`Stand (${ZIMMER_ZAEHLER_EINHEIT[z.art]})`} required autoFocus />
                        <Datumsfeld name="abgelesenAm" aria-label="Abgelesen am" groesse="kompakt" defaultValue={heuteBerlin()} max={heuteBerlin()} />
                        <select name="anlass" aria-label="Anlass" defaultValue="ablesung">
                          {(["ablesung", "einzug", "auszug", "korrektur"] as const).map((a) => (
                            <option key={a} value={a}>
                              {ZIMMER_ZAEHLERSTAND_ANLASS_LABEL[a]}
                            </option>
                          ))}
                        </select>
                        <input name="bemerkung" aria-label="Bemerkung (bei Korrektur Pflicht)" placeholder="Bemerkung" maxLength={300} />
                        <button className="zv-btn zv-btn-klein" type="submit">
                          <ISpeichern />
                          Speichern
                        </button>
                      </form>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {wohnung && s.darfKostenSehen && (
        <div className="zv-zimmer-steckbrief-teil">
          <h4>
            <IMiete /> Miete
          </h4>
          {s.miete ? (
            <p className="zv-zimmer-meta" data-testid="zimmer-miete">
              Kalt {formatBetrag(s.miete.kaltmieteCent)} · Nebenkosten {formatBetrag(s.miete.nebenkostenCent)} · gilt ab {formatDatum(s.miete.giltAb)}
              {s.miete.vermieter ? ` · ${s.miete.vermieter}` : ""}
              {s.miete.vermieterKontakt ? ` (${s.miete.vermieterKontakt})` : ""}
            </p>
          ) : (
            <p className="zv-rand-leer">Keine Miete erfasst.</p>
          )}
          {mieteNeu ? (
            <form className="zv-zimmer-aufgabe-neu" onSubmit={mieteErfassen}>
              <input name="kalt" aria-label="Kaltmiete in €" inputMode="decimal" placeholder="Kalt €" required autoFocus />
              <input name="nk" aria-label="Nebenkosten in €" inputMode="decimal" placeholder="Nebenkosten €" />
              <Datumsfeld name="giltAb" aria-label="Gilt ab" groesse="kompakt" defaultValue={heuteBerlin()} />
              <input name="vermieter" aria-label="Vermieter:in" placeholder="Vermieter:in" defaultValue={s.miete?.vermieter ?? ""} />
              <input name="kontakt" aria-label="Kontakt" placeholder="Kontakt" defaultValue={s.miete?.vermieterKontakt ?? ""} />
              <button className="zv-btn zv-btn-klein" type="submit">
                <ISpeichern />
                Speichern
              </button>
              <button className="zv-btn zv-btn-sekundaer zv-btn-klein" type="button" onClick={() => setMieteNeu(false)}>
                <IAbbrechen />
                Abbrechen
              </button>
            </form>
          ) : (
            <button type="button" className="zv-link-btn zv-zimmer-neu-link" onClick={() => setMieteNeu(true)}>
              <INeu />
              {s.miete ? "Neue Miete ab Datum" : "Miete erfassen"}
            </button>
          )}
        </div>
      )}

      {s.hinweise && (
        <div className="zv-zimmer-steckbrief-teil">
          <h4>Hinweise</h4>
          <p className="zv-zimmer-hinweise">{s.hinweise}</p>
        </div>
      )}
    </section>
  );
}
