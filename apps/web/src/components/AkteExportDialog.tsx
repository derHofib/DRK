import { useEffect, useMemo, useRef, useState } from "react";
import type { KlientExportFormat, KlientExportInhaltDto, KlientExportKnotenDto } from "@zimmerakte/shared";
import { api } from "../api/client";
import { formatDatum, heuteBerlin } from "../format";
import { Modal } from "./Modal";
import { Monatsfeld, Wochenfeld, Zeitraumfeld, montagVon } from "./Datumsfeld";
import { monatVon, plusMonatAufMonat, plusTage } from "./datumsfeld-logik";
import { IAnhang, IAufklappen, IDokument, IFehler, IHerunterladen, IOrdner, IOrdnerOffen, ISicherheit, IVor } from "./icons";

type Art = "woche" | "monat" | "eigen" | "ganz";
const ARTEN: { wert: Art; label: string }[] = [
  { wert: "woche", label: "Woche" },
  { wert: "monat", label: "Monat" },
  { wert: "eigen", label: "Eigener Zeitraum" },
  { wert: "ganz", label: "Ganze Akte" },
];

function letzterTag(monat: string): string {
  return plusTage(`${plusMonatAufMonat(monat, 1)}-01`, -1);
}

function blaetterVon(k: KlientExportKnotenDto): KlientExportKnotenDto[] {
  return k.kinder ? k.kinder.flatMap(blaetterVon) : [k];
}

/**
 * Akte exportieren (Konzept klienten-export, 05.12.2026): Zeitraum, dann ein
 * aufklappbarer Ordnerbaum, in dem ganze Bereiche oder einzelne Dokumente
 * angekreuzt werden, dann Ausgabe und Anlass.
 *
 * Den Baum baut der Server (er weiss, was im Zeitraum liegt und was diese
 * Person lesen darf); hier wird nur angezeigt und angekreuzt. Die Auswahl
 * merkt sich, was abgewaehlt wurde, nicht was gewaehlt ist: wer den Monat
 * wechselt, behaelt "ohne Termine", und neue Dokumente im neuen Zeitraum sind
 * von selbst dabei.
 */
export function AkteExportDialog({
  klientId,
  klientName,
  onSchliessen,
  onExportiert,
}: {
  klientId: string;
  klientName: string;
  onSchliessen: () => void;
  onExportiert: () => void;
}) {
  const heute = heuteBerlin();
  const [art, setArt] = useState<Art>("monat");
  // Vorgabe letzter Monat: der haeufigste Anlass ist die Monatsanfrage vom Amt.
  const [monat, setMonat] = useState(() => plusMonatAufMonat(monatVon(heute), -1));
  const [woche, setWoche] = useState(() => plusTage(montagVon(heute), -7));
  const [eigen, setEigen] = useState<{ von: string; bis: string }>({ von: "", bis: "" });

  const zeitraum = useMemo((): { von: string | null; bis: string | null } | null => {
    if (art === "woche") return { von: woche, bis: plusTage(woche, 6) };
    if (art === "monat") return { von: `${monat}-01`, bis: letzterTag(monat) };
    if (art === "ganz") return { von: null, bis: null };
    return eigen.von && eigen.bis && eigen.von <= eigen.bis ? eigen : null;
  }, [art, woche, monat, eigen]);

  const [inhalt, setInhalt] = useState<KlientExportInhaltDto | null>(null);
  const [laedt, setLaedt] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [aus, setAus] = useState<Set<string>>(new Set());
  const [an, setAn] = useState<Set<string>>(new Set());
  const [offen, setOffen] = useState<Set<string>>(new Set());
  const [exportWahl, setExportWahl] = useState<Record<string, string>>({});
  const [format, setFormat] = useState<KlientExportFormat>("zip");
  const [mitAnhaengen, setMitAnhaengen] = useState(true);
  const [anlass, setAnlass] = useState("");
  const [laeuft, setLaeuft] = useState(false);

  useEffect(() => {
    if (!zeitraum) return;
    let aktuell = true;
    setLaedt(true);
    setFehler(null);
    api
      .klientExportInhalt(klientId, zeitraum.von, zeitraum.bis)
      .then((d) => aktuell && setInhalt(d))
      .catch((e) => aktuell && setFehler(e instanceof Error ? e.message : "Inhalt konnte nicht geladen werden."))
      .finally(() => aktuell && setLaedt(false));
    return () => {
      aktuell = false;
    };
  }, [klientId, zeitraum]);

  const gewaehlt = (b: KlientExportKnotenDto) => b.anzahl > 0 && (b.standardAus ? an.has(b.schluessel) : !aus.has(b.schluessel));
  const alleBlaetter = useMemo(() => (inhalt ? inhalt.baum.flatMap(blaetterVon) : []), [inhalt]);
  const auswahl = alleBlaetter.filter(gewaehlt);
  const anzahl = auswahl.reduce((s, b) => s + b.anzahl, 0);

  function setzen(blaetter: KlientExportKnotenDto[], wert: boolean) {
    setAus((alt) => {
      const neu = new Set(alt);
      for (const b of blaetter) if (!b.standardAus) (wert ? neu.delete(b.schluessel) : neu.add(b.schluessel));
      return neu;
    });
    setAn((alt) => {
      const neu = new Set(alt);
      for (const b of blaetter) if (b.standardAus) (wert ? neu.add(b.schluessel) : neu.delete(b.schluessel));
      return neu;
    });
  }

  function umschalten(k: KlientExportKnotenDto) {
    const blaetter = blaetterVon(k).filter((b) => b.anzahl > 0);
    setzen(blaetter, !blaetter.every(gewaehlt));
  }

  function aufklappen(schluessel: string) {
    setOffen((alt) => {
      const neu = new Set(alt);
      if (neu.has(schluessel)) neu.delete(schluessel);
      else neu.add(schluessel);
      return neu;
    });
  }

  function allesAufklappen() {
    if (!inhalt) return;
    const ordner: string[] = [];
    const gehe = (l: KlientExportKnotenDto[]) => l.forEach((k) => k.kinder && (ordner.push(k.schluessel), gehe(k.kinder)));
    gehe(inhalt.baum);
    const alleOffen = ordner.every((o) => offen.has(o));
    setOffen(alleOffen ? new Set() : new Set(ordner));
  }

  const zeitraumText = !zeitraum
    ? "Zeitraum wählen"
    : zeitraum.von && zeitraum.bis
      ? `${formatDatum(zeitraum.von)} – ${formatDatum(zeitraum.bis)}`
      : "Ganze Akte";
  const anlassOk = anlass.trim().length >= 3;
  const kannExportieren = !!zeitraum && !!inhalt && anzahl > 0 && anlassOk && !laeuft && !laedt;

  async function exportieren() {
    if (!zeitraum || !kannExportieren) return;
    setLaeuft(true);
    setFehler(null);
    try {
      await api.klientExportieren(
        klientId,
        {
          von: zeitraum.von,
          bis: zeitraum.bis,
          auswahl: auswahl.map((b) => b.schluessel),
          protokollExporte: exportWahl,
          mitAnhaengen,
          format,
          anlass: anlass.trim(),
        },
        `Akte_${klientName.replace(/\s+/g, "_")}.${format}`
      );
      onExportiert();
    } catch (e) {
      setFehler(e instanceof Error ? e.message : "Export fehlgeschlagen.");
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <Modal titel="Akte exportieren" onClose={onSchliessen} breit>
      <div className="zv-export">
        <p className="zv-sub zv-export-wer">{klientName}</p>

        <section className="zv-export-teil" aria-labelledby="export-zeitraum">
          <h4 id="export-zeitraum">Zeitraum</h4>
          <div className="zv-export-zeit">
            <div className="zv-segmented" role="radiogroup" aria-label="Art des Zeitraums">
              {ARTEN.map((a) => (
                <button key={a.wert} type="button" role="radio" aria-checked={art === a.wert} className={art === a.wert ? "active" : ""} onClick={() => setArt(a.wert)}>
                  {a.label}
                </button>
              ))}
            </div>
            {art === "woche" && <Wochenfeld id="export-woche" value={woche} onChange={setWoche} aria-labelledby="export-zeitraum" />}
            {art === "monat" && <Monatsfeld id="export-monat" value={monat} onChange={setMonat} aria-labelledby="export-zeitraum" />}
          </div>
          {art === "eigen" && (
            <div className="zv-field-row">
              <Zeitraumfeld
                von={{ id: "export-von", label: "Von" }}
                bis={{ id: "export-bis", label: "Bis" }}
                wertVon={eigen.von}
                wertBis={eigen.bis}
                onChange={(von, bis) => setEigen({ von, bis })}
              />
            </div>
          )}
        </section>

        <section className="zv-export-teil" aria-labelledby="export-inhalt">
          <div className="zv-export-teil-kopf">
            <h4 id="export-inhalt">Inhalt</h4>
            <span className="zv-export-links">
              <button type="button" className="zv-link-btn" onClick={allesAufklappen} disabled={!inhalt}>
                Alles auf-/zuklappen
              </button>
              <button type="button" className="zv-link-btn" onClick={() => setzen(alleBlaetter, true)} disabled={!inhalt}>
                Alle
              </button>
              <button type="button" className="zv-link-btn" onClick={() => setzen(alleBlaetter, false)} disabled={!inhalt}>
                Keine
              </button>
            </span>
          </div>
          <div className="zv-export-baum" aria-busy={laedt}>
            {!zeitraum && <p className="zv-sub zv-export-leer">Bitte Von und Bis wählen.</p>}
            {zeitraum && !inhalt && laedt && <p className="zv-sub zv-export-leer">Wird geladen …</p>}
            {inhalt && (
              <ul className="zv-export-ebene" role="group">
                {inhalt.baum.map((k) => (
                  <Knoten
                    key={k.schluessel}
                    k={k}
                    tiefe={0}
                    gewaehlt={gewaehlt}
                    offen={offen}
                    onUmschalten={umschalten}
                    onAufklappen={aufklappen}
                    exportWahl={exportWahl}
                    onExportWahl={(fid, eid) => setExportWahl((alt) => ({ ...alt, [fid]: eid }))}
                  />
                ))}
              </ul>
            )}
          </div>
          {inhalt && inhalt.anhaenge.anzahl > 0 && (
            <label className="zv-checkbox-zeile zv-export-anhaenge">
              <input type="checkbox" checked={mitAnhaengen} onChange={(e) => setMitAnhaengen(e.target.checked)} />
              <span>
                Anhänge im Original beilegen
                <small className="zv-sub">
                  Fotos und Scans aus Tagesberichten und Rechnungen ({inhalt.anhaenge.anzahl} {inhalt.anhaenge.anzahl === 1 ? "Datei" : "Dateien"},{" "}
                  {groesse(inhalt.anhaenge.bytes)})
                </small>
              </span>
            </label>
          )}
        </section>

        <section className="zv-export-teil" aria-labelledby="export-ausgabe">
          <h4 id="export-ausgabe">Ausgabe</h4>
          <div className="zv-export-format" role="radiogroup" aria-label="Format">
            {(
              [
                { wert: "zip", titel: "ZIP-Ordner", text: "Ordner wie oben, ein PDF je Dokument" },
                { wert: "pdf", titel: "Eine PDF-Datei", text: "Mit Deckblatt und Inhaltsverzeichnis, zum Ausdrucken" },
              ] as const
            ).map((f) => (
              <label key={f.wert} className={`zv-datev-wahl-option${format === f.wert ? " zv-datev-wahl-aktiv" : ""}`}>
                <input type="radio" name="export-format" checked={format === f.wert} onChange={() => setFormat(f.wert)} />
                <span>
                  <strong>{f.titel}</strong>
                  <span className="zv-sub">{f.text}</span>
                </span>
              </label>
            ))}
          </div>
          <div className="zv-field">
            <label htmlFor="export-anlass">Anlass (steht im Verlauf der Akte)</label>
            <input
              id="export-anlass"
              value={anlass}
              maxLength={300}
              placeholder="z. B. Anfrage Jugendamt zum Hilfeplangespräch"
              onChange={(e) => setAnlass(e.target.value)}
            />
          </div>
          <p className="zv-hinweis zv-hinweis-info zv-export-hinweis">
            <ISicherheit />
            Die Datei enthält Sozialdaten. Bitte nur verschlüsselt weitergeben, nicht per normaler E-Mail.
          </p>
        </section>

        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler" role="alert">
            <IFehler />
            {fehler}
          </div>
        )}

        <div className="zv-export-fuss">
          <div className="zv-export-summe" aria-live="polite">
            <strong>
              {anzahl} {anzahl === 1 ? "Eintrag" : "Einträge"}
            </strong>
            <span className="zv-sub">{zeitraumText}</span>
          </div>
          <div className="zv-export-knoepfe">
            <button type="button" className="zv-btn zv-btn-sekundaer" onClick={onSchliessen}>
              Abbrechen
            </button>
            <button type="button" className="zv-btn" onClick={exportieren} disabled={!kannExportieren} title={!anlassOk ? "Bitte einen Anlass angeben" : undefined}>
              <IHerunterladen />
              {laeuft ? "Wird erstellt …" : "Exportieren"}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function groesse(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
}

function Knoten({
  k,
  tiefe,
  gewaehlt,
  offen,
  onUmschalten,
  onAufklappen,
  exportWahl,
  onExportWahl,
}: {
  k: KlientExportKnotenDto;
  tiefe: number;
  gewaehlt: (b: KlientExportKnotenDto) => boolean;
  offen: Set<string>;
  onUmschalten: (k: KlientExportKnotenDto) => void;
  onAufklappen: (s: string) => void;
  exportWahl: Record<string, string>;
  onExportWahl: (formularId: string, exportId: string) => void;
}) {
  const box = useRef<HTMLInputElement>(null);
  const istOrdner = !!k.kinder;
  const blaetter = blaetterVon(k).filter((b) => b.anzahl > 0);
  const zahlGewaehlt = blaetter.filter(gewaehlt).length;
  const leer = blaetter.length === 0;
  const alle = !leer && zahlGewaehlt === blaetter.length;
  const teils = zahlGewaehlt > 0 && !alle;
  const istOffen = offen.has(k.schluessel);
  // "indeterminate" gibt es nur als Eigenschaft, nicht als Attribut.
  useEffect(() => {
    if (box.current) box.current.indeterminate = teils;
  }, [teils]);

  const summe = blaetter.reduce((s, b) => s + b.anzahl, 0);
  const summeGewaehlt = blaetter.filter(gewaehlt).reduce((s, b) => s + b.anzahl, 0);
  const zahl = leer ? null : teils ? `${summeGewaehlt} von ${summe}` : istOrdner || k.anzahl > 1 || k.schluessel.startsWith("bereich:") ? String(summe) : null;
  const formularId = k.schluessel.startsWith("formular:") ? k.schluessel.slice(9) : null;
  const id = `export-knoten-${k.schluessel.replace(/[^a-zA-Z0-9-]/g, "-")}`;

  return (
    <li className="zv-export-knoten-li">
      <div className={`zv-export-knoten${leer ? " zv-export-knoten-leer" : ""}`} style={{ "--tiefe": tiefe } as React.CSSProperties}>
        {istOrdner ? (
          <button
            type="button"
            className="zv-export-pfeil"
            aria-expanded={istOffen}
            aria-controls={`${id}-kinder`}
            aria-label={`${k.titel} ${istOffen ? "zuklappen" : "aufklappen"}`}
            onClick={() => onAufklappen(k.schluessel)}
            disabled={leer}
          >
            {istOffen ? <IAufklappen /> : <IVor />}
          </button>
        ) : (
          <span className="zv-export-pfeil" aria-hidden="true" />
        )}
        <input ref={box} id={id} type="checkbox" checked={alle} disabled={leer} onChange={() => onUmschalten(k)} />
        <label htmlFor={id} className="zv-export-name">
          {istOrdner ? istOffen ? <IOrdnerOffen /> : <IOrdner /> : <IDokument />}
          <span className={istOrdner ? "zv-export-titel zv-export-titel-ordner" : "zv-export-titel"}>{k.titel}</span>
          {k.zusatz && <span className="zv-export-zusatz">{k.zusatz}</span>}
        </label>
        <span className="zv-export-rechts">
          {formularId && k.exporte && k.exporte.length > 1 && (
            <select
              className="zv-export-wahl"
              aria-label={`PDF-Export für ${k.titel}`}
              value={exportWahl[formularId] ?? k.exporte[0].id}
              onChange={(e) => onExportWahl(formularId, e.target.value)}
            >
              {k.exporte.map((x) => (
                <option key={x.id} value={x.id}>
                  Export: {x.name}
                </option>
              ))}
            </select>
          )}
          {k.anhaenge > 0 && !istOrdner && (
            <span className="zv-export-anhang" title={`${k.anhaenge} Anhang`}>
              <IAnhang />
              {k.anhaenge}
            </span>
          )}
          {leer ? <span className="zv-export-zahl">nichts im Zeitraum</span> : zahl && <span className="zv-export-zahl">{zahl}</span>}
        </span>
      </div>
      {istOrdner && istOffen && (
        <ul className="zv-export-ebene" role="group" id={`${id}-kinder`}>
          {k.kinder!.map((c) => (
            <Knoten
              key={c.schluessel}
              k={c}
              tiefe={tiefe + 1}
              gewaehlt={gewaehlt}
              offen={offen}
              onUmschalten={onUmschalten}
              onAufklappen={onAufklappen}
              exportWahl={exportWahl}
              onExportWahl={onExportWahl}
            />
          ))}
        </ul>
      )}
    </li>
  );
}
