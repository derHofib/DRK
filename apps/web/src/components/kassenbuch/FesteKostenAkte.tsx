import { FormEvent, useState } from "react";
import {
  prozentText,
  type FesteKostenArt,
  type FesteKostenImMonatDto,
  type FesteKostenPersonDto,
  type FesteKostenWirkung,
  type KlientFesteKostenDto,
} from "@zimmerakte/shared";
import { api } from "../../api/client";
import { Modal } from "../Modal";
import { Monatsfeld } from "../Datumsfeld";
import { formatBetrag, heuteBerlin } from "../../format";
import { BetragEingabe, betragText, betragWerte } from "../../pages/FesteKosten";
import { IAbbrechen, IBearbeiten, IFehler, IHauskonto, ILoeschen, ISpartopf, ISpeichern } from "../icons";

const QUELLE: Record<FesteKostenImMonatDto["quelle"], string> = {
  traeger: "Standard des Trägers",
  haus: "Betrag des Hauses",
  person: "eigener Betrag",
  regel: "aus der Auszahlungsregel",
};

function monatKurz(iso: string): string {
  return `${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

/** Betrag, wie er bei der Person wirkt, oder der Standard, der (noch) nicht wirkt. */
function betragAnzeige(p: FesteKostenImMonatDto): string {
  if (p.abzugCent !== null) return formatBetrag(p.abzugCent);
  if (p.art === "prozent" && p.prozentBp) return prozentText(p.prozentBp);
  return p.betragCent ? formatBetrag(p.betragCent) : "–";
}

/**
 * Feste Kosten in der Akte (Migration 0116): welche Abzuege des Traegers in
 * einem Monat bei dieser Person wirken, woher der Betrag kommt -- und mit dem
 * Recht kassenbuch.feste-kosten: anderer Betrag oder "entfaellt", mit Grund
 * und ab einem Monat.
 */
export function FesteKostenAbschnitt({
  klientId,
  daten,
  onGeaendert,
}: {
  klientId: string;
  daten: KlientFesteKostenDto;
  onGeaendert: (d: KlientFesteKostenDto) => void;
}) {
  const [anpassen, setAnpassen] = useState<FesteKostenImMonatDto | null>(null);
  if (daten.positionen.length === 0) return null;
  return (
    <div className="zv-fk-akte" data-pruefung="feste-kosten-akte">
      <span className="zv-kb-klein">Feste Kosten des Trägers{daten.standortName ? ` · ${daten.standortName}` : ""}</span>
      <ul className="zv-kb-art-liste" aria-label="Feste Kosten">
        {daten.positionen.map((p) => (
          <li key={p.festeKostenId} className={`zv-kb-art-zeile${p.wirkt ? "" : " zv-fk-wirkt-nicht"}`}>
            <span className="zv-fk-stapel">
              <span>
                {p.verwendung === "ansparen" ? <ISpartopf className="zv-kb-icon-inline" /> : <IHauskonto className="zv-kb-icon-inline" />}
                {p.typBezeichnung} <span className="zv-kb-klein">· {QUELLE[p.quelle]}</span>
              </span>
              {p.hinweis && <span className="zv-kb-klein">{p.hinweis}</span>}
            </span>
            <span className="zv-fk-zeile-rechts">
              <span className="zv-mono">{p.wirkt ? `−${betragAnzeige(p)}` : betragAnzeige(p)}</span>
              {daten.darfAendern && (
                <button type="button" className="zv-link-btn" onClick={() => setAnpassen(p)} aria-label={`${p.typBezeichnung} anpassen`}>
                  <IBearbeiten />
                  Anpassen
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {anpassen && (
        <PersonDialog
          klientId={klientId}
          p={anpassen}
          eintraege={daten.eintraege.filter((e) => e.festeKostenId === anpassen.festeKostenId)}
          onSchliessen={() => setAnpassen(null)}
          onGespeichert={(d) => {
            onGeaendert(d);
            setAnpassen(null);
          }}
        />
      )}
    </div>
  );
}

const WIRKUNG: { wert: FesteKostenWirkung; label: string }[] = [
  { wert: "standard", label: "Standard nutzen" },
  { wert: "betrag", label: "Anderer Betrag" },
  { wert: "entfaellt", label: "Entfällt" },
];

function PersonDialog({
  klientId,
  p,
  eintraege,
  onSchliessen,
  onGespeichert,
}: {
  klientId: string;
  p: FesteKostenImMonatDto;
  eintraege: FesteKostenPersonDto[];
  onSchliessen: () => void;
  onGespeichert: (d: KlientFesteKostenDto) => void;
}) {
  const monat = heuteBerlin().slice(0, 7);
  const [wirkung, setWirkung] = useState<FesteKostenWirkung>(p.person?.wirkung === "standard" || !p.person ? "betrag" : p.person.wirkung);
  const [art, setArt] = useState<FesteKostenArt>(p.person?.art ?? "euro");
  const [wert, setWert] = useState("");
  const [grund, setGrund] = useState("");
  const [ab, setAb] = useState(monat);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  async function speichern(e: FormEvent) {
    e.preventDefault();
    setFehler(null);
    let werte: { art: FesteKostenArt | null; betragCent: number | null; prozentBp: number | null } = { art: null, betragCent: null, prozentBp: null };
    if (wirkung === "betrag") {
      const w = betragWerte(art, wert);
      if (typeof w === "string") return setFehler(w);
      werte = { art, ...w };
    }
    if (wirkung !== "standard" && grund.trim().length < 3) return setFehler("Bitte kurz begründen, warum es bei dieser Person anders ist.");
    setLaeuft(true);
    try {
      onGespeichert(await api.klientFesteKostenEintragen(klientId, p.festeKostenId, { giltAb: `${ab}-01`, wirkung, ...werte, grund: grund.trim() || null }));
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Speichern fehlgeschlagen.");
    } finally {
      setLaeuft(false);
    }
  }

  async function zuruecknehmen(id: string) {
    setFehler(null);
    try {
      onGespeichert(await api.klientFesteKostenZuruecknehmen(id));
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Zurücknehmen fehlgeschlagen.");
    }
  }

  return (
    <Modal titel={`${p.typBezeichnung} bei dieser Person`} onClose={onSchliessen}>
      <form className="zv-kb-formular" onSubmit={speichern}>
        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler" role="alert">
            <IFehler />
            {fehler}
          </div>
        )}
        <div className="zv-kb-chips" role="radiogroup" aria-label="Wie bei dieser Person">
          {WIRKUNG.map((w) => (
            <button key={w.wert} type="button" role="radio" aria-checked={wirkung === w.wert} className={wirkung === w.wert ? "zv-kb-chip active" : "zv-kb-chip"} onClick={() => setWirkung(w.wert)}>
              {w.label}
            </button>
          ))}
        </div>
        <small className="zv-sub">
          {wirkung === "standard"
            ? "Der Betrag des Trägers oder des Hauses gilt. Ändert der Träger ihn, gilt die Änderung auch hier. Bei Kosten „nur wem es zugeordnet wird“ ordnet das die Person zu."
            : wirkung === "betrag"
              ? "Dieser Betrag gilt bei der Person, auch wenn der Träger seinen ändert."
              : "Bei dieser Person wird nichts abgezogen."}
        </small>
        {wirkung === "betrag" && <BetragEingabe id="fk-person-wert" art={art} setArt={setArt} wert={wert} setWert={setWert} />}
        {wirkung !== "standard" && (
          <div className="zv-field">
            <label htmlFor="fk-person-grund">Grund</label>
            <input id="fk-person-grund" value={grund} onChange={(e) => setGrund(e.target.value)} maxLength={300} placeholder="z. B. eigener Stromzähler" />
          </div>
        )}
        <div className="zv-field">
          <label id="fk-person-ab-label" htmlFor="fk-person-ab">Gilt ab</label>
          <Monatsfeld id="fk-person-ab" value={ab} onChange={setAb} min={monat} aria-labelledby="fk-person-ab-label" />
        </div>
        {eintraege.length > 0 && (
          <details className="zv-kb-regel-frueher" open>
            <summary>Bisher bei dieser Person ({eintraege.length})</summary>
            <ul>
              {eintraege.map((e) => (
                <li key={e.id}>
                  ab {monatKurz(e.giltAb)} ·{" "}
                  {e.wirkung === "standard" ? "Standard" : e.wirkung === "entfaellt" ? "entfällt" : betragText({ art: e.art!, betragCent: e.betragCent, prozentBp: e.prozentBp })}
                  {e.grund ? ` · ${e.grund}` : ""}
                  {e.angelegtVonName ? ` · ${e.angelegtVonName}` : ""}
                  {e.giltAb.slice(0, 7) > monat && (
                    <button type="button" className="zv-link-btn" onClick={() => zuruecknehmen(e.id)} aria-label={`Eintrag ab ${monatKurz(e.giltAb)} zurücknehmen`}>
                      <ILoeschen />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </details>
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
