import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { AMT_ART_LABEL, aemterAehnlich, amtSchluessel, amtTreffer, type AmtArt, type AmtDto, type AmtTrefferDto } from "@zimmerakte/shared";
import { api } from "../api/client";
import { IAbbrechen, IAmt, IAufklappen, IBestaetigen, IFehler, INeu, ISuche } from "./icons";

/**
 * Amt aus der Ämterliste wählen (migrations/0102) -- statt Freitext, damit
 * nicht dasselbe Amt in fünf Schreibweisen entsteht.
 *
 * Getippt wird zum SUCHEN; die Suche kennt auch frühere Schreibweisen
 * ("JA Köln" findet "Jugendamt Köln"). Ganz unten steht immer "Neu: …".
 * Wer das wählt, bekommt Bezeichnung und Art im selben Dialog -- und eine
 * Nachfrage, wenn es schon ein ähnliches Amt gibt. Gleiche Schreibweisen
 * weist ohnehin die Datenbank ab; die Nachfrage fängt die ähnlichen.
 *
 * Bewusst inline aufklappend statt schwebend: das Feld steht in Modals und
 * Seitenpanels, die selbst scrollen -- ein schwebendes Popover würde dort
 * abgeschnitten oder müsste mitwandern.
 */

let cache: Promise<AmtDto[]> | null = null;
/** Nach Anlegen/Zusammenführen neu laden; die Liste ist klein. */
export function aemterNeuLaden() {
  cache = null;
}
function aemterLaden() {
  cache ??= api.aemter().catch((e) => {
    cache = null;
    throw e;
  });
  return cache;
}

export function useAemter() {
  const [aemter, setAemter] = useState<AmtDto[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  useEffect(() => {
    let aktiv = true;
    aemterLaden()
      .then((l) => aktiv && setAemter(l))
      .catch((e) => aktiv && setFehler(e instanceof Error ? e.message : "Ämter konnten nicht geladen werden."));
    return () => {
      aktiv = false;
    };
  }, []);
  return { aemter, fehler, setAemter };
}

function artVermuten(name: string): AmtArt {
  const s = amtSchluessel(name);
  if (/jugendamt|\bja\b/.test(s)) return "jugendamt";
  if (/sozialamt|sozialhilfe/.test(s)) return "sozialamt";
  if (/jobcenter|\bjc\b/.test(s)) return "jobcenter";
  if (/eingliederung|\blvr\b|\blwl\b|bezirk/.test(s)) return "eingliederungshilfe";
  return "sonstiges";
}

type Zeile = { art: "amt"; amt: AmtDto; untertitel: string } | { art: "neu"; text: string };

export function AmtAuswahl({
  id,
  name = "amtId",
  wert,
  onWaehlen,
  required,
  autoFocus,
}: {
  id?: string;
  /** Name des versteckten Felds für FormData. */
  name?: string;
  wert: string | null;
  onWaehlen: (amt: AmtDto) => void;
  required?: boolean;
  autoFocus?: boolean;
}) {
  const eigeneId = useId();
  const feldId = id ?? eigeneId;
  const { aemter, fehler, setAemter } = useAemter();
  const [offen, setOffen] = useState(false);
  const [suche, setSuche] = useState("");
  const [markiert, setMarkiert] = useState(0);
  const [neu, setNeu] = useState<{ bezeichnung: string; art: AmtArt } | null>(null);
  const [aehnliche, setAehnliche] = useState<AmtTrefferDto[] | null>(null);
  const [trotzdem, setTrotzdem] = useState(false);
  const [neuFehler, setNeuFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);
  const sucheRef = useRef<HTMLInputElement>(null);

  const gewaehlt = aemter?.find((a) => a.id === wert) ?? null;

  useEffect(() => {
    if (offen) sucheRef.current?.focus();
  }, [offen]);

  const zeilen = useMemo<{ gruppe: string; zeilen: Zeile[] }[]>(() => {
    const waehlbar = (aemter ?? []).filter((a) => !a.ausgeblendet);
    const unter = (a: AmtDto) => AMT_ART_LABEL[a.art];
    const neuZeile: Zeile[] = suche.trim() ? [{ art: "neu", text: suche.trim() }] : [];
    if (!suche.trim()) {
      return [{ gruppe: "", zeilen: [...waehlbar].sort((x, y) => y.anzahlKlienten - x.anzahlKlienten || x.bezeichnung.localeCompare(y.bezeichnung, "de")).map((amt) => ({ art: "amt" as const, amt, untertitel: unter(amt) })) }];
    }
    const s = amtSchluessel(suche);
    const treffer = amtTreffer(waehlbar, suche);
    const passend = treffer.filter((t) => t.grund !== "aehnlich");
    const genutzt = new Set(passend.map((t) => t.amt.id));
    // Teilwort-Suche ("köln") und Ähnliches: was den Suchtext enthält oder ihm ähnelt.
    const weitere = waehlbar.filter(
      (a) => !genutzt.has(a.id) && [a.bezeichnung, ...a.schreibweisen].some((n) => amtSchluessel(n).includes(s) || aemterAehnlich(n, suche))
    );
    const gruppen: { gruppe: string; zeilen: Zeile[] }[] = [];
    if (passend.length)
      gruppen.push({
        gruppe: "Passt wahrscheinlich",
        zeilen: passend.map((t) => ({ art: "amt" as const, amt: t.amt, untertitel: t.ueber ? `gefunden über die frühere Schreibweise „${t.ueber}“` : unter(t.amt) })),
      });
    if (weitere.length) gruppen.push({ gruppe: passend.length ? "Ähnlich" : "Gefunden", zeilen: weitere.map((amt) => ({ art: "amt" as const, amt, untertitel: unter(amt) })) });
    // "Neu" nur, wenn es diese Schreibweise nicht schon gibt.
    if (!treffer.some((t) => t.grund === "gleich")) gruppen.push({ gruppe: "", zeilen: neuZeile });
    return gruppen;
  }, [aemter, suche]);

  const flach = zeilen.flatMap((g) => g.zeilen);

  function schliessen() {
    setOffen(false);
    setSuche("");
    setMarkiert(0);
  }

  function waehle(z: Zeile) {
    if (z.art === "amt") {
      onWaehlen(z.amt);
      schliessen();
      return;
    }
    setNeu({ bezeichnung: z.text, art: artVermuten(z.text) });
    setAehnliche(null);
    setTrotzdem(false);
    setNeuFehler(null);
    setOffen(false);
    // Die Nachfrage fragt den Server: dort zählen auch ausgeblendete Ämter mit.
    api.aemterAehnlich(z.text).then(setAehnliche).catch(() => setAehnliche([]));
  }

  async function neuAnlegen() {
    if (!neu) return;
    setSpeichert(true);
    setNeuFehler(null);
    try {
      const amt = await api.amtAnlegen({ bezeichnung: neu.bezeichnung, art: neu.art });
      aemterNeuLaden();
      setAemter((l) => [...(l ?? []), amt]);
      onWaehlen(amt);
      setNeu(null);
      setSuche("");
    } catch (e) {
      setNeuFehler(e instanceof Error ? e.message : "Amt konnte nicht angelegt werden.");
    } finally {
      setSpeichert(false);
    }
  }

  function taste(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      e.stopPropagation();
      e.preventDefault();
      schliessen();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setMarkiert((m) => Math.min(m + 1, flach.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setMarkiert((m) => Math.max(m - 1, 0));
    } else if (e.key === "Enter") {
      // Enter darf das umgebende Formular nicht abschicken.
      e.preventDefault();
      if (flach[markiert]) waehle(flach[markiert]);
    }
  }

  const neuWarnung = !trotzdem && aehnliche?.length ? aehnliche[0] : null;

  return (
    <div className="zv-amt-auswahl">
      <input type="hidden" name={name} value={wert ?? ""} />
      {neu ? (
        <div className="zv-amt-neu">
          <div className="zv-amt-neu-kopf">
            <strong>
              <INeu /> Neues Amt anlegen
            </strong>
            <button type="button" className="zv-link-btn" onClick={() => setNeu(null)}>
              <IAbbrechen /> Doch aus der Liste wählen
            </button>
          </div>
          {neuWarnung && (
            <div className="zv-amt-warnung" role="alert">
              <p>
                <IFehler />
                <span>
                  Es gibt schon <strong>{neuWarnung.amt.bezeichnung}</strong> ({neuWarnung.amt.anzahlKlienten}{" "}
                  {neuWarnung.amt.anzahlKlienten === 1 ? "Klient:in" : "Klient:innen"}).{" "}
                  {neuWarnung.grund === "aehnlich" ? "Die Schreibweise ist fast gleich." : "Es ist unter dieser Schreibweise bekannt."} Meinen Sie dieses Amt?
                </span>
              </p>
              <div className="zv-amt-warnung-knoepfe">
                <button
                  type="button"
                  className="zv-btn zv-btn-klein"
                  disabled={neuWarnung.amt.ausgeblendet}
                  onClick={() => {
                    onWaehlen(neuWarnung.amt);
                    setNeu(null);
                  }}
                >
                  <IBestaetigen /> {neuWarnung.amt.ausgeblendet ? "ist ausgeblendet" : `${neuWarnung.amt.bezeichnung} nehmen`}
                </button>
                {neuWarnung.grund === "aehnlich" && (
                  <button type="button" className="zv-btn zv-btn-sekundaer zv-btn-klein" onClick={() => setTrotzdem(true)}>
                    Trotzdem neu anlegen
                  </button>
                )}
              </div>
            </div>
          )}
          <div className="zv-field-row">
            <div className="zv-field">
              <label htmlFor={`${feldId}-bez`}>Bezeichnung</label>
              <input id={`${feldId}-bez`} value={neu.bezeichnung} maxLength={200} onChange={(e) => setNeu({ ...neu, bezeichnung: e.target.value })} />
            </div>
            <div className="zv-field">
              <label htmlFor={`${feldId}-art`}>Art</label>
              <select id={`${feldId}-art`} value={neu.art} onChange={(e) => setNeu({ ...neu, art: e.target.value as AmtArt })}>
                {(Object.keys(AMT_ART_LABEL) as AmtArt[]).map((a) => (
                  <option key={a} value={a}>
                    {AMT_ART_LABEL[a]}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {neuFehler && (
            <div className="zv-hinweis-fehler">
              <IFehler />
              {neuFehler}
            </div>
          )}
          <div className="zv-amt-neu-fuss">
            <small>Adresse, Telefon und E-Mail lassen sich später unter Typen &amp; Listen → Ämter ergänzen.</small>
            <button
              type="button"
              className="zv-btn zv-btn-klein"
              // Bei „ähnlich“ erst nach „Trotzdem neu anlegen“ -- sonst übersieht man die Nachfrage.
              disabled={speichert || !amtSchluessel(neu.bezeichnung) || aehnliche === null || neuWarnung !== null}
              onClick={neuAnlegen}
            >
              <INeu /> Amt anlegen
            </button>
          </div>
        </div>
      ) : offen ? (
        <>
          <div className="zv-amt-suche">
            <ISuche />
            <input
              ref={sucheRef}
              id={feldId}
              role="combobox"
              aria-expanded="true"
              aria-controls={`${feldId}-liste`}
              aria-activedescendant={flach[markiert] ? `${feldId}-z${markiert}` : undefined}
              autoComplete="off"
              placeholder="Amt suchen …"
              value={suche}
              onChange={(e) => {
                setSuche(e.target.value);
                setMarkiert(0);
              }}
              onKeyDown={taste}
            />
            <button type="button" className="zv-amt-zu" aria-label="Auswahl schließen" onClick={schliessen}>
              <IAbbrechen />
            </button>
          </div>
          <div className="zv-amt-liste" id={`${feldId}-liste`} role="listbox">
            {aemter === null && <div className="zv-amt-leer">{fehler ?? "Lädt …"}</div>}
            {aemter !== null && flach.length === 0 && <div className="zv-amt-leer">Noch keine Ämter. Tippen Sie den Namen, um eines anzulegen.</div>}
            {(() => {
              let i = -1;
              return zeilen.map((g, gi) => (
                <div key={gi} className="zv-amt-gruppe">
                  {g.gruppe && <div className="zv-amt-gruppe-titel">{g.gruppe}</div>}
                  {g.zeilen.map((z) => {
                    i += 1;
                    const nr = i;
                    return (
                      <div
                        key={z.art === "amt" ? z.amt.id : "neu"}
                        id={`${feldId}-z${nr}`}
                        role="option"
                        aria-selected={nr === markiert}
                        className={`zv-amt-zeile${nr === markiert ? " markiert" : ""}${z.art === "neu" ? " neu" : ""}`}
                        onMouseEnter={() => setMarkiert(nr)}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => waehle(z)}
                      >
                        {z.art === "amt" ? <IAmt /> : <INeu />}
                        <span className="zv-amt-zeile-text">
                          <strong>{z.art === "amt" ? z.amt.bezeichnung : `Neu: „${z.text}“`}</strong>
                          <small>{z.art === "amt" ? z.untertitel : "als eigenes Amt anlegen"}</small>
                        </span>
                        {z.art === "amt" && (
                          <span className="zv-amt-zahl">
                            {z.amt.anzahlKlienten} {z.amt.anzahlKlienten === 1 ? "Klient:in" : "Klient:innen"}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              ));
            })()}
          </div>
        </>
      ) : (
        <button
          type="button"
          id={feldId}
          className={`zv-amt-feld${gewaehlt ? "" : " leer"}`}
          autoFocus={autoFocus}
          aria-haspopup="listbox"
          aria-required={required}
          onClick={() => setOffen(true)}
        >
          <IAmt />
          <span>{gewaehlt ? gewaehlt.bezeichnung : wert && aemter === null ? "…" : "Amt wählen …"}</span>
          <IAufklappen />
        </button>
      )}
    </div>
  );
}
