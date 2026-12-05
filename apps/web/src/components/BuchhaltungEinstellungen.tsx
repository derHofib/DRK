import { useEffect, useState } from "react";
import {
  DATEV_KONTENRAHMEN_LABEL,
  type DatevEinstellungDto,
  type DatevEinstellungenDto,
  type DatevKontenrahmen,
  type DatevNamensregel,
} from "@zimmerakte/shared";
import { api } from "../api/client";
import { IFehler, IInfo, ISpeichern } from "./icons";
import { Datumsfeld } from "./Datumsfeld";

/**
 * Einstellungen → Träger → Buchhaltung (DATEV), Konzept datev-export
 * (Marken A bis E). Ein Formular, ein Speichern: Nummern, Kassenkonten und
 * Gegenkonten gehören fachlich zusammen, ein halb gespeicherter Stand (neue
 * Kontenlänge, alte Konten) wäre schlimmer als gar keiner.
 *
 * Konten werden als Text bearbeitet und erst beim Speichern zu Zahlen: so
 * bleibt ein angefangenes "16" stehen, statt beim Tippen zu springen.
 */

const NAMENSREGELN: { wert: DatevNamensregel; titel: string; text: string }[] = [
  { wert: "aktenzeichen", titel: "Nur Aktenzeichen", text: "Empfohlen. Bei Nachfragen findet die Leitung die Person über das Aktenzeichen." },
  { wert: "initialen", titel: "Initialen und Aktenzeichen", text: "Zum Beispiel „M. K. · BW-2026-014“." },
  { wert: "name", titel: "Voller Name", text: "Nur wählen, wenn die Buchhaltung Personenkonten je Klient:in führt." },
];

const MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

function zahlOderNull(text: string): number | null | "fehler" {
  const t = text.trim();
  if (!t) return null;
  if (!/^\d{1,9}$/.test(t)) return "fehler";
  const n = Number(t);
  return n >= 1 ? n : "fehler";
}

export function BuchhaltungEinstellungen() {
  const [daten, setDaten] = useState<DatevEinstellungenDto | null>(null);
  const [e, setE] = useState<DatevEinstellungDto | null>(null);
  const [berater, setBerater] = useState("");
  const [mandant, setMandant] = useState("");
  const [bankkonto, setBankkonto] = useState("");
  const [klientgeldKonto, setKlientgeldKonto] = useState("");
  const [kassen, setKassen] = useState<Record<string, string>>({});
  const [typen, setTypen] = useState<Record<string, { konto: string; bu: string }>>({});
  const [fehler, setFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);
  const [gespeichert, setGespeichert] = useState(false);

  function uebernehmen(d: DatevEinstellungenDto) {
    setDaten(d);
    setE(d.einstellung);
    setBerater(d.einstellung.beraternummer?.toString() ?? "");
    setMandant(d.einstellung.mandantennummer?.toString() ?? "");
    setBankkonto(d.einstellung.bankkonto?.toString() ?? "");
    setKlientgeldKonto(d.einstellung.klientgeldKonto?.toString() ?? "");
    setKassen(Object.fromEntries(d.kassen.map((k) => [k.standortId, k.konto?.toString() ?? ""])));
    setTypen(Object.fromEntries(d.typen.map((t) => [t.typId, { konto: t.gegenkonto?.toString() ?? "", bu: t.buSchluessel ?? "" }])));
  }

  useEffect(() => {
    api
      .datevEinstellungen()
      .then(uebernehmen)
      .catch((err) => setFehler(err instanceof Error ? err.message : "Laden fehlgeschlagen."));
  }, []);

  if (!daten || !e) {
    return fehler ? (
      <div className="zv-hinweis zv-hinweis-fehler" role="alert">
        <IFehler />
        {fehler}
      </div>
    ) : (
      <p className="zv-sub">Lädt…</p>
    );
  }

  const aendern = (patch: Partial<DatevEinstellungDto>) => {
    setE({ ...e, ...patch });
    setGespeichert(false);
  };

  async function speichern() {
    if (!e || !daten) return;
    setFehler(null);
    const b = zahlOderNull(berater);
    const m = zahlOderNull(mandant);
    if (b === "fehler" || m === "fehler") {
      setFehler("Berater- und Mandantennummer bestehen nur aus Ziffern.");
      return;
    }
    const bank = zahlOderNull(bankkonto);
    const klientgeld = zahlOderNull(klientgeldKonto);
    if (bank === "fehler" || klientgeld === "fehler") {
      setFehler("Das Bankkonto besteht nur aus Ziffern.");
      return;
    }
    const kassenWerte = daten.kassen.map((k) => ({ standortId: k.standortId, konto: zahlOderNull(kassen[k.standortId] ?? "") }));
    const typWerte = daten.typen.map((t) => ({
      typId: t.typId,
      gegenkonto: zahlOderNull(typen[t.typId]?.konto ?? ""),
      buSchluessel: typen[t.typId]?.bu.trim() || null,
    }));
    if (kassenWerte.some((k) => k.konto === "fehler") || typWerte.some((t) => t.gegenkonto === "fehler")) {
      setFehler("Kontonummern bestehen nur aus Ziffern.");
      return;
    }
    setSpeichert(true);
    try {
      const neu = await api.datevEinstellungenSpeichern({
        einstellung: { ...e, beraternummer: b, mandantennummer: m, bankkonto: bank, klientgeldKonto: klientgeld, datevAb: e.datevAb || null, diktatkuerzel: e.diktatkuerzel?.trim() || null },
        kassen: kassenWerte as { standortId: string; konto: number | null }[],
        typen: typWerte as { typId: string; gegenkonto: number | null; buSchluessel: string | null }[],
      });
      uebernehmen(neu);
      setGespeichert(true);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Speichern fehlgeschlagen.");
    } finally {
      setSpeichert(false);
    }
  }

  const beispielPerson =
    e.namensregel === "aktenzeichen" ? "BW-2026-014" : e.namensregel === "initialen" ? "M. K. · BW-2026-014" : "Maria Keller";

  return (
    <>
      <section className="zv-einstellungen-abschnitt">
        <h3>Verbindung zum DATEV-Bestand</h3>
        <p className="zv-sub">Steht im Kopf jedes Buchungsstapels. Die Nummern bekommt ihr von eurer Steuerkanzlei.</p>
        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="datev-berater">Beraternummer</label>
            <input id="datev-berater" inputMode="numeric" autoComplete="off" value={berater} maxLength={7} onChange={(ev) => { setBerater(ev.target.value); setGespeichert(false); }} placeholder="4 bis 7 Ziffern" />
          </div>
          <div className="zv-field">
            <label htmlFor="datev-mandant">Mandantennummer</label>
            <input id="datev-mandant" inputMode="numeric" autoComplete="off" value={mandant} maxLength={5} onChange={(ev) => { setMandant(ev.target.value); setGespeichert(false); }} placeholder="1 bis 5 Ziffern" />
          </div>
          <div className="zv-field">
            <label htmlFor="datev-kontenrahmen">Kontenrahmen</label>
            <select id="datev-kontenrahmen" value={e.kontenrahmen} onChange={(ev) => aendern({ kontenrahmen: ev.target.value as DatevKontenrahmen })}>
              {(Object.keys(DATEV_KONTENRAHMEN_LABEL) as DatevKontenrahmen[]).map((k) => (
                <option key={k} value={k}>
                  {DATEV_KONTENRAHMEN_LABEL[k]}
                </option>
              ))}
            </select>
          </div>
          <div className="zv-field">
            <label htmlFor="datev-laenge">Länge der Sachkonten</label>
            <select id="datev-laenge" value={e.sachkontenlaenge} onChange={(ev) => aendern({ sachkontenlaenge: Number(ev.target.value) })}>
              {[4, 5, 6, 7, 8].map((n) => (
                <option key={n} value={n}>
                  {n} Stellen
                </option>
              ))}
            </select>
          </div>
          <div className="zv-field">
            <label htmlFor="datev-wj">Wirtschaftsjahr beginnt am 1.</label>
            <select id="datev-wj" value={e.wjBeginnMonat} onChange={(ev) => aendern({ wjBeginnMonat: Number(ev.target.value) })}>
              {MONATE.map((name, i) => (
                <option key={name} value={i + 1}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <div className="zv-field">
            <label htmlFor="datev-kuerzel">Kürzel (optional)</label>
            <input id="datev-kuerzel" value={e.diktatkuerzel ?? ""} maxLength={2} onChange={(ev) => aendern({ diktatkuerzel: ev.target.value })} placeholder="z. B. HC" />
          </div>
        </div>
        <p className="zv-sub">Der Kontenrahmen steht nur im Dateikopf. Jedes Konto bleibt frei eintragbar, viele Verbände haben eigene Kontenpläne.</p>
      </section>

      <section className="zv-einstellungen-abschnitt">
        <h3>Was die Buchhaltung über Klient:innen erfährt</h3>
        <p className="zv-sub">Gilt für Buchungstext und Belege. Für die Kasse braucht die Buchhaltung keine Namen.</p>
        <div className="zv-datev-wahl" role="radiogroup" aria-label="Angaben zu Klient:innen">
          {NAMENSREGELN.map((r) => (
            <label key={r.wert} className={`zv-datev-wahl-option${e.namensregel === r.wert ? " zv-datev-wahl-aktiv" : ""}`}>
              <input type="radio" name="datev-namensregel" checked={e.namensregel === r.wert} onChange={() => aendern({ namensregel: r.wert })} />
              <span>
                <strong>{r.titel}</strong>
                <span className="zv-sub">{r.text}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="zv-field">
          <span className="zv-datev-label">So sieht ein Buchungstext aus (höchstens 60 Zeichen)</span>
          <code className="zv-datev-vorschau">HZL KW 48 · {beispielPerson}</code>
        </div>
        <label className="zv-checkbox-zeile">
          <input type="checkbox" checked={e.kost2Aktenzeichen} onChange={(ev) => aendern({ kost2Aktenzeichen: ev.target.checked })} />
          Aktenzeichen zusätzlich als Kostenträger (KOST2)
        </label>
        <label className="zv-checkbox-zeile" style={{ marginTop: "var(--zv-space-2)" }}>
          <input type="checkbox" checked={e.festschreiben} onChange={(ev) => aendern({ festschreiben: ev.target.checked })} />
          Stapel in DATEV festschreiben
        </label>
        <p className="zv-sub">Festgeschriebene Buchungen kann die Kanzlei nicht mehr ändern (GoBD). Korrekturen laufen in hecaso über Nachträge.</p>
      </section>

      <section className="zv-einstellungen-abschnitt zv-einstellungen-abschnitt-breit">
        <h3>Kassen je Standort</h3>
        <p className="zv-sub">Jede Standortkasse ist in der Buchhaltung ein eigenes Kassenkonto. Die Kostenstelle kommt aus dem Steckbrief des Standorts.</p>
        <div className="zv-table" role="region" aria-label="Kassenkonten je Standort" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th>Standort</th>
                <th>Kassenkonto</th>
                <th>Kostenstelle (KOST1)</th>
              </tr>
            </thead>
            <tbody>
              {daten.kassen.map((k) => (
                <tr key={k.standortId}>
                  <td>{k.standortName}</td>
                  <td>
                    <input
                      className="zv-datev-konto"
                      inputMode="numeric"
                      aria-label={`Kassenkonto ${k.standortName}`}
                      value={kassen[k.standortId] ?? ""}
                      maxLength={9}
                      onChange={(ev) => { setKassen({ ...kassen, [k.standortId]: ev.target.value }); setGespeichert(false); }}
                    />
                  </td>
                  <td>{k.kostenstelle ?? <span className="zv-pill zv-pill-frist">im Steckbrief ergänzen</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="zv-einstellungen-abschnitt">
        <h3>Überweisungen und Übernahme</h3>
        <p className="zv-sub">
          Eine Auszahlung per Überweisung geht nicht durch die Kasse, sondern vom Trägerkonto. In DATEV steht sie deshalb auf diesem Bankkonto statt
          auf dem Kassenkonto. Ohne Bankkonto sperrt die Vorprüfung den Export, sobald im Monat eine Überweisung vorkommt.
        </p>
        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="datev-bank">Bankkonto (Sachkonto)</label>
            <input
              id="datev-bank"
              className="zv-datev-konto"
              inputMode="numeric"
              maxLength={9}
              placeholder="z. B. 1800"
              value={bankkonto}
              onChange={(ev) => {
                setBankkonto(ev.target.value);
                setGespeichert(false);
              }}
            />
          </div>
          <div className="zv-field">
            <label htmlFor="datev-klientgeld">Klientgeld (einbehalten)</label>
            <input
              id="datev-klientgeld"
              className="zv-datev-konto"
              inputMode="numeric"
              maxLength={9}
              placeholder="z. B. 1590"
              value={klientgeldKonto}
              onChange={(ev) => {
                setKlientgeldKonto(ev.target.value);
                setGespeichert(false);
              }}
            />
          </div>
          <div className="zv-field">
            <label htmlFor="datev-ab">Importierte Buchungen an DATEV ab</label>
            <Datumsfeld id="datev-ab" value={e.datevAb ?? ""} onChange={(v) => aendern({ datevAb: v || null })} />
          </div>
        </div>
        <p className="zv-sub">
          Buchungen aus einem Import, die vor diesem Tag liegen, hat die Kanzlei schon aus dem Vorsystem. Leer: alle importierten Buchungen gehen mit, die
          Vorprüfung weist darauf hin. Startwerte und Umbuchungen in den Spartopf gehen nie an DATEV. Einbehaltenes Geld (z. B. Stromgeld) steht auf dem Konto
          „Klientgeld“ gegen das Erlöskonto der Buchungsart; Bankzahlungen eines Hauskontos gehen nicht an DATEV. Beide Konten bitte mit der Kanzlei
          abstimmen.
        </p>
      </section>

      <section className="zv-einstellungen-abschnitt zv-einstellungen-abschnitt-breit">
        <h3>Gegenkonten je Buchungstyp</h3>
        <p className="zv-sub">Kommt Geld in die Kasse oder geht es hinaus, bucht hecaso gegen dieses Konto. Ein Typ ohne Gegenkonto sperrt den Export, sobald er im Monat vorkommt.</p>
        <div className="zv-table" role="region" aria-label="Gegenkonten je Buchungstyp" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th>Buchungstyp</th>
                <th>Gegenkonto</th>
                <th>Steuerschlüssel (optional)</th>
              </tr>
            </thead>
            <tbody>
              {daten.typen.map((t) => (
                <tr key={t.typId}>
                  <td>
                    {t.bezeichnung}
                    {t.istHzl && <span className="zv-pill" style={{ marginLeft: "var(--zv-space-2)" }}>Systemtyp</span>}
                    {!t.aktiv && <span className="zv-pill" style={{ marginLeft: "var(--zv-space-2)" }}>ausgeblendet</span>}
                  </td>
                  <td>
                    <input
                      className="zv-datev-konto"
                      inputMode="numeric"
                      aria-label={`Gegenkonto ${t.bezeichnung}`}
                      value={typen[t.typId]?.konto ?? ""}
                      maxLength={9}
                      onChange={(ev) => { setTypen({ ...typen, [t.typId]: { konto: ev.target.value, bu: typen[t.typId]?.bu ?? "" } }); setGespeichert(false); }}
                    />
                  </td>
                  <td>
                    <input
                      className="zv-datev-konto zv-datev-konto-kurz"
                      inputMode="numeric"
                      aria-label={`Steuerschlüssel ${t.bezeichnung}`}
                      value={typen[t.typId]?.bu ?? ""}
                      maxLength={4}
                      onChange={(ev) => { setTypen({ ...typen, [t.typId]: { konto: typen[t.typId]?.konto ?? "", bu: ev.target.value } }); setGespeichert(false); }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="zv-hinweis zv-hinweis-info" style={{ marginTop: "var(--zv-space-3)" }}>
          <IInfo />
          Welche Konten richtig sind, legt eure Buchhaltung fest. Wichtig ist vor allem, ob das HZL-Geld den Klient:innen gehört
          (dann meist ein Verrechnungskonto) oder dem Träger.
        </div>
      </section>

      <div className="zv-einstellungen-abschnitt-breit zv-datev-speichern">
        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler" role="alert">
            <IFehler />
            {fehler}
          </div>
        )}
        <button type="button" className="zv-btn" disabled={speichert} onClick={() => void speichern()}>
          <ISpeichern />
          {speichert ? "Speichert…" : gespeichert ? "Gespeichert" : "Speichern"}
        </button>
      </div>
    </>
  );
}
