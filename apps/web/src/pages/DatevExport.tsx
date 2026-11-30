import { useCallback, useEffect, useState } from "react";
import type { DatevPruefpunktDto, DatevVerlaufDto, DatevVorpruefungDto } from "@zimmerakte/shared";
import { api } from "../api/client";
import { formatBetrag as formatCent } from "../format";
import { IAbbrechen, IErfolg, IFehler, IHerunterladen, IInfo, ISperre, IUebertragen } from "../components/icons";

/**
 * Kassenbuch → DATEV-Export (Konzept datev-export, Marken G bis N).
 * Immer genau ein Monat. Ist der Monat schon exportiert, zeigt dieselbe
 * Seite den Nachtrag: nur, was seitdem dazukam oder storniert wurde. Was
 * hier in der Vorschau steht, ist exakt das, was der Export schreibt --
 * Vorpruefung und Export rechnen im Server mit derselben Funktion.
 */

const MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

function monatLesbar(monat: string): string {
  const [j, m] = monat.split("-");
  return `${MONATE[Number(m) - 1]} ${j}`;
}

function vormonat(): string {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function datumKurz(iso: string): string {
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.`;
}

function zeitpunkt(iso: string): string {
  return new Date(iso).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

const VORSCHAU_ZEILEN = 50;

function Pruefpunkt({ p, onEinstellungen }: { p: DatevPruefpunktDto; onEinstellungen?: () => void }) {
  const klasse = { fehler: "zv-hinweis-fehler", warnung: "zv-hinweis-achtung", info: "zv-hinweis-info", ok: "zv-hinweis-erfolg" }[p.stufe];
  const Icon = p.stufe === "ok" ? IErfolg : p.stufe === "info" ? IInfo : IFehler;
  return (
    <div className={`zv-hinweis ${klasse} zv-datev-punkt`}>
      <Icon />
      <div>
        <strong>{p.titel}</strong>
        <span>
          {p.text}
          {p.ziel === "einstellungen" && onEinstellungen && (
            <>
              {" "}
              <button type="button" className="zv-link-btn" onClick={onEinstellungen}>
                Konten einstellen
              </button>
            </>
          )}
        </span>
      </div>
    </div>
  );
}

export function DatevExport({ onEinstellungenOeffnen }: { onEinstellungenOeffnen?: () => void }) {
  const [verlauf, setVerlauf] = useState<DatevVerlaufDto | null>(null);
  const [monat, setMonat] = useState<string | null>(null);
  const [pruefung, setPruefung] = useState<DatevVorpruefungDto | null>(null);
  const [laedt, setLaedt] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [bestaetigen, setBestaetigen] = useState(false);
  const [exportiert, setExportiert] = useState(false);
  const [erfolg, setErfolg] = useState<string | null>(null);

  const ladeVerlauf = useCallback(async () => {
    const v = await api.datevVerlauf();
    setVerlauf(v);
    return v;
  }, []);

  useEffect(() => {
    ladeVerlauf()
      .then((v) => setMonat((m) => m ?? v.offeneNachtraege[0]?.monat ?? v.naechsterMonat ?? vormonat()))
      .catch((err) => setFehler(err instanceof Error ? err.message : "Laden fehlgeschlagen."));
  }, [ladeVerlauf]);

  useEffect(() => {
    if (!monat) return;
    let aktuell = true;
    setLaedt(true);
    setBestaetigen(false);
    api
      .datevVorpruefung(monat)
      .then((p) => aktuell && setPruefung(p))
      .catch((err) => aktuell && setFehler(err instanceof Error ? err.message : "Vorprüfung fehlgeschlagen."))
      .finally(() => aktuell && setLaedt(false));
    return () => {
      aktuell = false;
    };
  }, [monat]);

  async function exportieren() {
    if (!monat) return;
    setExportiert(true);
    setFehler(null);
    try {
      const neu = await api.datevExportieren(monat);
      setErfolg(`${neu.nummer} erstellt: ${neu.anzahlBuchungen} ${neu.anzahlBuchungen === 1 ? "Buchung" : "Buchungen"}. Die ZIP-Datei wird heruntergeladen.`);
      await api.datevExportHerunterladen(neu.id, neu.dateiname).catch(() => {});
      await ladeVerlauf();
      setPruefung(await api.datevVorpruefung(monat));
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Export fehlgeschlagen.");
    } finally {
      setExportiert(false);
      setBestaetigen(false);
    }
  }

  const schonExportiert = verlauf?.exporte.some((x) => x.monat === monat && x.art === "monat") ?? false;
  const neueZeilen = pruefung?.zeilen.filter((z) => z.art === "buchung").length ?? 0;
  const stornoZeilen = (pruefung?.zeilen.length ?? 0) - neueZeilen;

  return (
    <div className="zv-datev">
      <div className="zv-seiten-kopf">
        <div>
          <p className="zv-kontextzeile">Kassenbuch</p>
          <h2>DATEV-Export</h2>
          <p className="zv-sub" style={{ margin: "2px 0 0" }}>
            Buchungen eines Monats als Buchungsstapel für die Buchhaltung
          </p>
        </div>
      </div>

      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler" role="alert">
          <IFehler />
          {fehler}
        </div>
      )}
      {erfolg && (
        <div className="zv-hinweis zv-hinweis-erfolg" role="status">
          <IErfolg />
          {erfolg}
        </div>
      )}

      {verlauf?.offeneNachtraege
        .filter((o) => o.monat !== monat)
        .map((o) => (
          <div key={o.monat} className="zv-hinweis zv-hinweis-achtung zv-datev-nachtrag-hinweis">
            <IFehler />
            <div>
              <strong>{monatLesbar(o.monat)} hat sich nach dem Export geändert</strong>
              <span>
                {[o.neueBuchungen && `${o.neueBuchungen} ${o.neueBuchungen === 1 ? "Buchung" : "Buchungen"} nachgetragen`, o.stornos && `${o.stornos} übertragene ${o.stornos === 1 ? "Buchung" : "Buchungen"} storniert`]
                  .filter(Boolean)
                  .join(", ")}
                .
              </span>
            </div>
            <button type="button" className="zv-btn zv-btn-sekundaer zv-btn-klein" onClick={() => setMonat(o.monat)}>
              Nachtrag ansehen
            </button>
          </div>
        ))}

      <div className="zv-filterleiste" role="search" aria-label="Monat wählen">
        <label className="zv-datev-monat">
          <span>Monat</span>
          <input type="month" value={monat ?? ""} max={new Date().toISOString().slice(0, 7)} onChange={(ev) => ev.target.value && setMonat(ev.target.value)} />
        </label>
        {monat && (
          <span className="zv-sub" style={{ margin: 0 }}>
            {schonExportiert ? `${monatLesbar(monat)} ist exportiert. Hier steht, was seitdem dazukam.` : "Ein Export umfasst genau einen Monat."}
          </span>
        )}
      </div>

      <div className="zv-datev-raster">
        <div className="zv-datev-spalte">
          <section className="zv-card" aria-busy={laedt}>
            <h3 className="zv-datev-titel">{pruefung?.art === "nachtrag" ? "Vorprüfung Nachtrag" : "Vorprüfung"}</h3>
            {!pruefung && <p className="zv-sub">Lädt…</p>}
            {pruefung?.punkte.map((p) => <Pruefpunkt key={p.code + p.titel} p={p} onEinstellungen={onEinstellungenOeffnen} />)}
          </section>

          <section className="zv-card">
            <h3 className="zv-datev-titel">Was mitkommt</h3>
            <ul className="zv-datev-liste">
              <li>
                <strong>Buchungsstapel</strong> im DATEV-Format (CSV), das liest DATEV ein
              </li>
              <li>
                <strong>Ein Beleg je Buchung</strong> als PDF, mit Unterschrift, falls vorhanden
              </li>
              {pruefung?.art !== "nachtrag" && (
                <li>
                  <strong>Kassenbericht je Standort</strong>: Anfangsbestand, Ein- und Ausgaben, Endbestand
                </li>
              )}
              <li>
                <strong>Exportprotokoll</strong>: wer, wann, welche Buchungen, Prüfsumme
              </li>
            </ul>
            {!bestaetigen ? (
              <button type="button" className="zv-btn" disabled={!pruefung?.exportierbar || laedt} onClick={() => setBestaetigen(true)}>
                {pruefung?.exportierbar ? <IUebertragen /> : <ISperre />}
                {pruefung?.art === "nachtrag" ? "Nachtrag erstellen" : "Export erstellen"}
              </button>
            ) : (
              <div className="zv-datev-bestaetigen" role="group" aria-label="Export bestätigen">
                <p>
                  {monat && monatLesbar(monat)}: {neueZeilen} {neueZeilen === 1 ? "Buchung" : "Buchungen"}
                  {stornoZeilen > 0 && ` und ${stornoZeilen} ${stornoZeilen === 1 ? "Storno" : "Stornos"}`} gehen an die Buchhaltung. Das lässt
                  sich nicht zurücknehmen, spätere Änderungen laufen über Nachträge.
                </p>
                <div className="zv-datev-knoepfe">
                  <button type="button" className="zv-btn" disabled={exportiert} onClick={() => void exportieren()}>
                    <IUebertragen />
                    {exportiert ? "Wird erstellt…" : "Jetzt exportieren"}
                  </button>
                  <button type="button" className="zv-btn zv-btn-sekundaer" disabled={exportiert} onClick={() => setBestaetigen(false)}>
                    <IAbbrechen />
                    Abbrechen
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>

        <section className="zv-card zv-datev-vorschau-karte">
          <h3 className="zv-datev-titel">Vorschau, so wie DATEV es liest</h3>
          {pruefung && pruefung.kassen.length > 0 && (
            <div className="zv-datev-summen">
              {pruefung.kassen.map((k) => (
                <div key={k.standortId} className="zv-datev-summe">
                  <span className="zv-sub">
                    {k.standortName}
                    {k.konto ? ` · ${k.konto}` : ""}
                  </span>
                  <strong>{formatCent(k.endeCent)}</strong>
                  <span className="zv-sub">
                    +{formatCent(k.einnahmenCent)} / −{formatCent(k.ausgabenCent)}
                  </span>
                </div>
              ))}
            </div>
          )}
          {pruefung && pruefung.zeilen.length === 0 && <p className="zv-sub">Nichts zu übertragen.</p>}
          {pruefung && pruefung.zeilen.length > 0 && (
            <div className="zv-table" role="region" aria-label="Vorschau des Buchungsstapels" tabIndex={0}>
              <table>
                <thead>
                  <tr>
                    <th className="zv-num">Umsatz</th>
                    <th>S/H</th>
                    <th>Konto</th>
                    <th>Gegenkonto</th>
                    <th>Datum</th>
                    <th>Beleg</th>
                    <th>Buchungstext</th>
                    <th>KOST1</th>
                    <th>KOST2</th>
                  </tr>
                </thead>
                <tbody>
                  {pruefung.zeilen.slice(0, VORSCHAU_ZEILEN).map((z) => (
                    <tr key={z.kassenbuchungId + z.art}>
                      <td className="zv-num">{formatCent(z.umsatzCent).replace(/\s?€/, "")}</td>
                      <td>{z.sollHaben}</td>
                      <td className={z.konto === null ? "zv-datev-fehlt" : undefined}>{z.konto ?? "fehlt"}</td>
                      <td className={z.gegenkonto === null ? "zv-datev-fehlt" : undefined}>{z.gegenkonto ?? "fehlt"}</td>
                      <td>{datumKurz(z.datum)}</td>
                      <td>
                        {z.belegfeld1}
                        {z.art === "storno" && <span className="zv-pill zv-pill-frist" style={{ marginLeft: 6 }}>Storno</span>}
                      </td>
                      <td>{z.buchungstext}</td>
                      <td>{z.kost1 || "–"}</td>
                      <td>{z.kost2}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {pruefung && pruefung.zeilen.length > VORSCHAU_ZEILEN && (
            <p className="zv-sub">… und {pruefung.zeilen.length - VORSCHAU_ZEILEN} weitere</p>
          )}
          <p className="zv-sub">S = Geld kommt in die Kasse, H = Geld geht hinaus. Datum ist das Buchungsdatum, nicht der Erfassungstag.</p>
        </section>
      </div>

      <section className="zv-card">
        <h3 className="zv-datev-titel">Verlauf</h3>
        {verlauf && verlauf.exporte.length === 0 && <p className="zv-sub">Noch kein Export.</p>}
        {verlauf && verlauf.exporte.length > 0 && (
          <div className="zv-table" role="region" aria-label="Bisherige Exporte" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th>Nr.</th>
                  <th>Monat</th>
                  <th>Art</th>
                  <th className="zv-num">Buchungen</th>
                  <th className="zv-num">Umsatz</th>
                  <th>Erstellt</th>
                  <th>
                    <span className="zv-sr-only">Herunterladen</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {verlauf.exporte.map((x) => (
                  <tr key={x.id}>
                    <td>{x.nummer}</td>
                    <td>{monatLesbar(x.monat)}</td>
                    <td>
                      <span className={`zv-pill${x.art === "nachtrag" ? " zv-pill-info" : ""}`}>{x.art === "nachtrag" ? `Nachtrag ${x.nachtragNr}` : "Monat"}</span>
                    </td>
                    <td className="zv-num">{x.anzahlBuchungen}</td>
                    <td className="zv-num">{formatCent(x.umsatzCent)}</td>
                    <td>
                      {zeitpunkt(x.erstelltAm)}
                      {x.erstelltVonName ? ` · ${x.erstelltVonName}` : ""}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="zv-btn zv-btn-sekundaer zv-btn-klein"
                        title={`SHA-256 ${x.dateiHash}`}
                        onClick={() => api.datevExportHerunterladen(x.id, x.dateiname).catch((err) => setFehler(err instanceof Error ? err.message : "Download fehlgeschlagen."))}
                      >
                        <IHerunterladen />
                        ZIP
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="zv-sub">Exporte werden nie gelöscht. Ein erneuter Download liefert genau dieselbe Datei wie beim ersten Mal.</p>
      </section>
    </div>
  );
}
