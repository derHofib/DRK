import { FormEvent, useCallback, useEffect, useState } from "react";
import type {
  KassenbuchEinstellungDto,
  KassenbuchImportDto,
  KassenbuchImportEingabe,
  KassenbuchImportPruefungDto,
  KassenbuchUebernahmeDto,
  KassenbuchUebernahmeZeileDto,
  KassenbuchungTypDto,
} from "@zimmerakte/shared";
import { api } from "../../api/client";
import { Datumsfeld } from "../Datumsfeld";
import { GrundAbfrage } from "../GrundAbfrage";
import { Modal } from "../Modal";
import { IFehler, IHochladen, IInfo, INeu, ISErledigt, ISOffen, ISpeichern, IStornieren } from "../icons";
import { formatBetrag, formatDatum, heuteBerlin } from "../../format";
import { centAusEingabe } from "./kassenbuch-logik";
import { dateiLesen, type ImportTabelle } from "./import-datei";

/**
 * Einstellungen → Kassenbuch (Konzept Teile 3 und 4, 05.12.2026):
 *  - Freigabe fuer Auszahlungen aus dem Spartopf (Vorgabe: an),
 *  - „Übernahme aus dem Vorsystem“: wer hat einen Startwert, wer nicht,
 *  - Import von Buchungen aus CSV/Excel mit Pruefung vor dem Buchen.
 * Wer was darf, prueft der Server (Recht kassenbuch.startwert bzw.
 * typen-verwalten); hier wird nur nicht angeboten, was sicher scheitert.
 */
export function KassenbuchEinstellungen() {
  const [einstellung, setEinstellung] = useState<KassenbuchEinstellungDto | null>(null);
  const [uebernahme, setUebernahme] = useState<KassenbuchUebernahmeDto | null>(null);
  const [typen, setTypen] = useState<KassenbuchungTypDto[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [startwertFuer, setStartwertFuer] = useState<KassenbuchUebernahmeZeileDto | null>(null);
  const [importOffen, setImportOffen] = useState(false);
  const [stornoFuer, setStornoFuer] = useState<KassenbuchImportDto | null>(null);

  const laden = useCallback(() => {
    api.kassenbuchEinstellung().then(setEinstellung).catch((err) => setFehler(err.message));
    api.kassenbuchUebernahme().then(setUebernahme).catch((err) => setFehler(err.message));
  }, []);
  useEffect(() => {
    laden();
    api.kassenbuchungTypenListe().then(setTypen).catch(() => setTypen([]));
  }, [laden]);

  async function setzen(e: Partial<KassenbuchEinstellungDto>) {
    setFehler(null);
    try {
      setEinstellung(await api.kassenbuchEinstellungSetzen(e));
      if (e.uebernahmeStichtag !== undefined) laden();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Speichern fehlgeschlagen.");
    }
  }

  const stichtag = einstellung?.uebernahmeStichtag ?? null;
  const zeilen = uebernahme?.zeilen ?? [];
  // „Fehlt“ nur, wo es vor dem Stichtag schon Geld gab: wer danach
  // aufgenommen wurde, beginnt ohnehin bei null.
  const fehlt = (z: KassenbuchUebernahmeZeileDto) =>
    !z.startwert && z.importierteBuchungen === 0 && (z.art === "hauskasse" || !stichtag || !z.aufnahme || z.aufnahme < stichtag);
  const offen = zeilen.filter(fehlt).length;

  return (
    <>
      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler zv-einstellungen-abschnitt-breit" role="alert">
          <IFehler />
          {fehler}
        </div>
      )}
      <section className="zv-einstellungen-abschnitt">
        <h3>Spartopf</h3>
        <p className="zv-sub">
          Spargeld bleibt auf dem Trägerkonto. Klient:innen können sich davon Anschaffungen auszahlen lassen. Mit Freigabe muss eine Leitung jede
          Auszahlung vorher freigeben, und zwar nicht die Person, die sie beantragt hat.
        </p>
        <label className="zv-checkbox-zeile">
          <input
            type="checkbox"
            checked={einstellung?.spartopfFreigabe ?? true}
            disabled={!einstellung}
            onChange={(e) => void setzen({ spartopfFreigabe: e.target.checked })}
          />
          Auszahlungen aus dem Spartopf brauchen die Freigabe einer Leitung
        </label>
      </section>

      <section className="zv-einstellungen-abschnitt" data-pruefung="fuenfte-woche">
        <h3>Auszahlungsregel: Monate mit 5 Auszahlungstagen</h3>
        <p className="zv-sub">
          Jeder Monat hat genau 4 Auszahlungen. Fällt ein 5. Auszahlungstag an (z. B. der 5. Montag), deckt er schon die erste Auszahlung des
          Folgemonats.
        </p>
        <div className="zv-datev-wahl" role="radiogroup" aria-label="Fünfter Auszahlungstag">
          {(
            [
              ["verschieben", "Auf den 1. des Folgemonats verschieben", "Die Auszahlung kommt am 1., aus dem Geld des neuen Monats."],
              ["vorgriff", "Am Tag selbst als Vorgriff auszahlen", "Ausgezahlt wird am 5. Auszahlungstag, angerechnet auf den Folgemonat."],
            ] as const
          ).map(([wert, titel, text]) => (
            <label key={wert} className={`zv-datev-wahl-option${(einstellung?.fuenfteWoche ?? "verschieben") === wert ? " zv-datev-wahl-aktiv" : ""}`}>
              <input
                type="radio"
                name="fuenfte-woche"
                checked={(einstellung?.fuenfteWoche ?? "verschieben") === wert}
                disabled={!einstellung}
                onChange={() => void setzen({ fuenfteWoche: wert })}
              />
              <span>
                <strong>{titel}</strong>
                <span className="zv-sub">{text}</span>
              </span>
            </label>
          ))}
        </div>
      </section>

      <section className="zv-einstellungen-abschnitt">
        <h3>Stichtag der Übernahme</h3>
        <p className="zv-sub">
          Ab diesem Tag führen Sie das Kassenbuch in hecaso. Was vorher war, kommt als Startwert (Stand am Stichtag) oder als Import herein. Er ist
          die Vorgabe für neue Startwerte.
        </p>
        <div className="zv-field">
          <label htmlFor="kb-stichtag">Stichtag</label>
          <Datumsfeld id="kb-stichtag" value={stichtag ?? ""} onChange={(v) => void setzen({ uebernahmeStichtag: v || null })} />
        </div>
      </section>

      <section className="zv-einstellungen-abschnitt zv-einstellungen-abschnitt-breit">
        <h3>Übernahme aus dem Vorsystem</h3>
        <p className="zv-sub">
          {uebernahme === null
            ? "Lädt …"
            : offen === 0
              ? "Für alle Konten ist ein Startwert gesetzt oder es gibt nichts zu übernehmen."
              : `${offen} ${offen === 1 ? "Konto hat" : "Konten haben"} noch keinen Startwert. Ohne Startwert beginnt der Stand bei 0,00 €.`}
        </p>
        <div className="zv-table" role="region" aria-label="Übernahme je Konto" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th>Konto</th>
                <th>Aufnahme</th>
                <th>Startwert</th>
                <th>Importiert</th>
                <th>
                  <span className="zv-sr-only">Aktion</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {zeilen.map((z) => (
                <tr key={`${z.art}-${z.id}`}>
                  <td>
                    {z.art === "hauskasse" ? `Hauskasse ${z.name}` : z.name}
                    {z.art === "klient" && z.standortName && <span className="zv-todo-meta"> · {z.standortName}</span>}
                  </td>
                  <td>{z.aufnahme ? formatDatum(z.aufnahme) : "–"}</td>
                  <td>
                    {z.startwert ? (
                      <span className="zv-pill zv-pill-ok">
                        <ISErledigt />
                        <span className="zv-mono">{formatBetrag(z.startwert.standCent)}</span> am {formatDatum(z.startwert.datum)}
                        {z.startwert.angespartCent > 0 ? ` · ${formatBetrag(z.startwert.angespartCent)} angespart` : ""}
                      </span>
                    ) : fehlt(z) ? (
                      <span className="zv-pill zv-pill-achtung">
                        <ISOffen />
                        fehlt
                      </span>
                    ) : (
                      <span className="zv-kb-klein">nicht nötig</span>
                    )}
                  </td>
                  <td className="zv-mono">{z.importierteBuchungen || "–"}</td>
                  <td>
                    {!z.startwert && (
                      <button type="button" className="zv-link-btn" onClick={() => setStartwertFuer(z)}>
                        <INeu />
                        Startwert
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="zv-kb-hinweiszeile">
          <IInfo /> Ein Startwert ist eine Buchung „Startwert“ am Stichtag: kein Geld fließt, nichts geht an DATEV. Korrigieren: im Kassenbuch
          stornieren und neu setzen.
        </p>
      </section>

      <section className="zv-einstellungen-abschnitt zv-einstellungen-abschnitt-breit">
        <h3>Buchungen importieren</h3>
        <p className="zv-sub">
          Aus einer Excel- oder CSV-Datei, z. B. dem bisherigen Kassenbuch. Die Datei wird in Ihrem Browser gelesen; an den Server gehen nur die
          Spalten, die Sie zuordnen. Vor dem Buchen sehen Sie jede Zeile geprüft.
        </p>
        <div className="zv-aktionen-reihe">
          <button type="button" className="zv-btn zv-btn-sekundaer" onClick={() => setImportOffen(true)}>
            <IHochladen />
            Datei importieren …
          </button>
        </div>
        {(uebernahme?.importe.length ?? 0) > 0 && (
          <ul className="zv-kb-art-liste" aria-label="Bisherige Importe" style={{ marginTop: "var(--zv-space-3)" }}>
            {uebernahme!.importe.map((i) => (
              <li key={i.id} className="zv-kb-art-zeile">
                <span>
                  <strong>{i.dateiname}</strong>
                  <span className="zv-kb-klein">
                    {" "}
                    · {i.importiert} von {i.zeilen} Zeilen · {i.vonName ?? "unbekannt"}, {formatDatum(i.am.slice(0, 10))}
                  </span>
                  {i.storniertAm && <span className="zv-pill zv-pill-vergeben">storniert</span>}
                </span>
                {!i.storniertAm && (
                  <button
                    type="button"
                    className="zv-link-btn"
                    disabled={i.anDatev}
                    title={i.anDatev ? "Teile sind schon an DATEV gegangen: nur noch Buchung für Buchung stornierbar." : undefined}
                    onClick={() => setStornoFuer(i)}
                  >
                    <IStornieren />
                    Ganzen Import stornieren
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {startwertFuer && (
        <StartwertDialog
          zeile={startwertFuer}
          stichtag={stichtag}
          typen={typen}
          onSchliessen={() => setStartwertFuer(null)}
          onGespeichert={() => {
            setStartwertFuer(null);
            laden();
          }}
        />
      )}
      {importOffen && (
        <ImportAssistent
          typen={typen}
          onSchliessen={() => setImportOffen(false)}
          onImportiert={() => {
            laden();
          }}
        />
      )}
      {stornoFuer && (
        <GrundAbfrage
          titel="Import stornieren"
          label={`Grund für den Storno aller ${stornoFuer.importiert} Buchungen aus „${stornoFuer.dateiname}“`}
          bestaetigenText="Import stornieren"
          onAbbrechen={() => setStornoFuer(null)}
          onBestaetigen={async (grund) => {
            const i = stornoFuer;
            setStornoFuer(null);
            try {
              await api.kassenbuchImportStornieren(i.id, grund);
              laden();
            } catch (err) {
              setFehler(err instanceof Error ? err.message : "Der Import konnte nicht storniert werden.");
            }
          }}
        />
      )}
    </>
  );
}

function StartwertDialog({
  zeile,
  stichtag,
  typen,
  onSchliessen,
  onGespeichert,
}: {
  zeile: KassenbuchUebernahmeZeileDto;
  stichtag: string | null;
  typen: KassenbuchungTypDto[];
  onSchliessen: () => void;
  onGespeichert: () => void;
}) {
  const istKlient = zeile.art === "klient";
  const [datum, setDatum] = useState(stichtag ?? heuteBerlin());
  const [stand, setStand] = useState("");
  const [angespart, setAngespart] = useState("");
  const [herkunft, setHerkunft] = useState("");
  const [vortrag, setVortrag] = useState<Record<string, string>>({});
  const [vortragOffen, setVortragOffen] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const arten = typen.filter((t) => t.aktiv && t.spartopf !== "auszahlen");

  function standLesen(text: string): number {
    const t = text.trim();
    if (!t) return Number.NaN;
    const neg = t.startsWith("-") || t.startsWith("−");
    const c = centAusEingabe(t.replace(/^[-−]/, ""));
    return neg ? -c : c;
  }

  async function speichern(e: FormEvent) {
    e.preventDefault();
    setFehler(null);
    const standCent = standLesen(stand);
    const angespartCent = angespart.trim() ? centAusEingabe(angespart) : 0;
    if (!Number.isFinite(standCent)) return setFehler("Bitte den Stand am Stichtag eingeben, z. B. 42,50 oder -10,00.");
    if (!Number.isFinite(angespartCent)) return setFehler("Bitte beim Spartopf einen Betrag wie 120,00 eingeben.");
    if (!herkunft.trim()) return setFehler("Bitte angeben, woher der Wert stammt.");
    const v = Object.entries(vortrag)
      .map(([typId, text]) => ({ typId, seit: zeile.aufnahme ?? datum, betragCent: centAusEingabe(text) }))
      .filter((x) => x.betragCent > 0);
    if (Object.values(vortrag).some((t) => t.trim() && !Number.isFinite(centAusEingabe(t)))) return setFehler("Bitte im Vortrag nur Beträge wie 1.200,00 eingeben.");
    setLaeuft(true);
    try {
      await api.kassenbuchStartwert({
        klientId: istKlient ? zeile.id : undefined,
        standortId: istKlient ? undefined : zeile.id,
        stichtag: datum,
        standCent,
        angespartCent: istKlient ? angespartCent : undefined,
        herkunftText: herkunft.trim(),
        vortrag: istKlient && v.length > 0 ? v : undefined,
      });
      onGespeichert();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Der Startwert konnte nicht gespeichert werden.");
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <Modal titel={`Startwert · ${istKlient ? zeile.name : `Hauskasse ${zeile.name}`}`} onClose={onSchliessen}>
      <form className="zv-kb-formular" onSubmit={speichern}>
        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler" role="alert">
            <IFehler />
            {fehler}
          </div>
        )}
        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="sw-datum">Stichtag</label>
            <Datumsfeld id="sw-datum" required value={datum} onChange={setDatum} />
          </div>
          <div className="zv-field">
            <label htmlFor="sw-stand">Stand am Stichtag (€)</label>
            <input id="sw-stand" className="zv-kb-betrag-eingabe" inputMode="decimal" placeholder="0,00" required value={stand} onChange={(e) => setStand(e.target.value)} />
          </div>
        </div>
        {istKlient && (
          <div className="zv-field">
            <label htmlFor="sw-angespart">Davon unabhängig: angespart auf dem Trägerkonto (€, optional)</label>
            <input id="sw-angespart" className="zv-mono" inputMode="decimal" placeholder="0,00" value={angespart} onChange={(e) => setAngespart(e.target.value)} />
          </div>
        )}
        <div className="zv-field">
          <label htmlFor="sw-herkunft">Woher stammt der Wert?</label>
          <input id="sw-herkunft" required maxLength={200} placeholder="z. B. Kassenbuch Excel, Stand 30.11." value={herkunft} onChange={(e) => setHerkunft(e.target.value)} />
        </div>
        {istKlient && (
          <>
            <button type="button" className="zv-link-btn" onClick={() => setVortragOffen((o) => !o)}>
              {vortragOffen ? "Vortrag für die Statistik ausblenden" : "Vortrag für die Statistik (optional) …"}
            </button>
            {vortragOffen && (
              <div className="zv-kb-teile">
                <p className="zv-kb-hinweiszeile">
                  Was bis zum Stichtag schon ausgezahlt wurde, je Art. Erscheint nur unter „Ausgezahlt nach Art · Seit Aufnahme“, ist keine Buchung.
                </p>
                {arten.map((t) => (
                  <div key={t.id} className="zv-field-row">
                    <div className="zv-field">
                      <label htmlFor={`sw-v-${t.id}`}>{t.bezeichnung} (€)</label>
                      <input
                        id={`sw-v-${t.id}`}
                        className="zv-mono"
                        inputMode="decimal"
                        placeholder="0,00"
                        value={vortrag[t.id] ?? ""}
                        onChange={(e) => setVortrag({ ...vortrag, [t.id]: e.target.value })}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
        <button type="submit" className="zv-btn zv-btn-block" disabled={laeuft}>
          <ISpeichern />
          {laeuft ? "Speichert …" : "Startwert setzen"}
        </button>
      </form>
    </Modal>
  );
}

const FELDER: { feld: keyof Omit<KassenbuchImportEingabe["zeilen"][number], "zeile">; label: string; pflicht: boolean; hinweise: RegExp }[] = [
  { feld: "datum", label: "Datum", pflicht: true, hinweise: /datum|tag/i },
  { feld: "person", label: "Person / Haus", pflicht: true, hinweise: /name|person|klient|bewohner|konto|haus/i },
  { feld: "art", label: "Art (Buchungstyp)", pflicht: true, hinweise: /art|typ|kategorie/i },
  { feld: "betrag", label: "Betrag", pflicht: true, hinweise: /betrag|summe|euro|€/i },
  { feld: "zweck", label: "Zweck", pflicht: false, hinweise: /zweck|text|bemerkung|beschreibung|verwendung/i },
  { feld: "zahlungsweg", label: "Zahlungsweg", pflicht: false, hinweise: /zahlungsweg|bar|überweisung|weg/i },
];

type Schritt = "datei" | "spalten" | "pruefung" | "fertig";

function ImportAssistent({ typen, onSchliessen, onImportiert }: { typen: KassenbuchungTypDto[]; onSchliessen: () => void; onImportiert: () => void }) {
  const [schritt, setSchritt] = useState<Schritt>("datei");
  const [dateiname, setDateiname] = useState("");
  const [tabelle, setTabelle] = useState<ImportTabelle | null>(null);
  const [spalten, setSpalten] = useState<Record<string, string>>({});
  const [artZuordnung, setArtZuordnung] = useState<Record<string, string>>({});
  const [zahlungswegFest, setZahlungswegFest] = useState<"bar" | "ueberweisung">("bar");
  const [positivIstAusgabe, setPositivIstAusgabe] = useState(false);
  const [pruefung, setPruefung] = useState<KassenbuchImportPruefungDto | null>(null);
  const [ergebnis, setErgebnis] = useState<KassenbuchImportDto | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [gemerkt, setGemerkt] = useState<{ spalten: Record<string, string>; artZuordnung: Record<string, string> } | null>(null);

  useEffect(() => {
    api.kassenbuchImportZuordnung().then(setGemerkt).catch(() => setGemerkt(null));
  }, []);

  async function dateiGewaehlt(datei: File | undefined) {
    if (!datei) return;
    setFehler(null);
    try {
      const t = await dateiLesen(datei);
      setTabelle(t);
      setDateiname(datei.name);
      // Vorbelegung: was beim letzten Import zugeordnet war, sonst nach Spaltennamen raten.
      const vorschlag: Record<string, string> = {};
      for (const f of FELDER) {
        const alt = gemerkt?.spalten[f.feld];
        const treffer = alt && t.kopf.includes(alt) ? alt : t.kopf.find((k) => f.hinweise.test(k));
        if (treffer) vorschlag[f.feld] = treffer;
      }
      setSpalten(vorschlag);
      setArtZuordnung(gemerkt?.artZuordnung ?? {});
      setSchritt("spalten");
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Die Datei konnte nicht gelesen werden.");
    }
  }

  function eingabe(): KassenbuchImportEingabe {
    const idx = (feld: string) => (spalten[feld] ? tabelle!.kopf.indexOf(spalten[feld]) : -1);
    const i = Object.fromEntries(FELDER.map((f) => [f.feld, idx(f.feld)]));
    return {
      dateiname,
      zeilen: tabelle!.zeilen.map((z, n) => ({
        // +2: Kopfzeile und Zaehlung ab 1, damit die Nummer der Zeile in Excel entspricht.
        zeile: n + 2,
        datum: z[i.datum] ?? "",
        person: z[i.person] ?? "",
        art: z[i.art] ?? "",
        betrag: z[i.betrag] ?? "",
        zweck: i.zweck >= 0 ? z[i.zweck] : undefined,
        zahlungsweg: i.zahlungsweg >= 0 ? z[i.zahlungsweg] : undefined,
      })),
      artZuordnung,
      zahlungswegFest,
      spalten,
      positivIstAusgabe,
    };
  }

  async function pruefen() {
    setFehler(null);
    if (FELDER.some((f) => f.pflicht && !spalten[f.feld])) return setFehler("Bitte Datum, Person, Art und Betrag einer Spalte zuordnen.");
    setLaeuft(true);
    try {
      setPruefung(await api.kassenbuchImportPruefen(eingabe()));
      setSchritt("pruefung");
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Die Prüfung ist fehlgeschlagen.");
    } finally {
      setLaeuft(false);
    }
  }

  async function importieren() {
    setFehler(null);
    setLaeuft(true);
    try {
      setErgebnis(await api.kassenbuchImportieren(eingabe()));
      setSchritt("fertig");
      onImportiert();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Der Import ist fehlgeschlagen.");
    } finally {
      setLaeuft(false);
    }
  }

  const schritte: [Schritt, string][] = [
    ["datei", "1 · Datei"],
    ["spalten", "2 · Spalten"],
    ["pruefung", "3 · Prüfen"],
    ["fertig", "4 · Gebucht"],
  ];
  const typenAktiv = typen.filter((t) => t.aktiv && !t.spartopf);

  return (
    <Modal titel="Buchungen importieren" onClose={onSchliessen} breit>
      <div className="zv-kb-formular">
        <ol className="zv-kb-import-schritte" aria-label="Schritte">
          {schritte.map(([s, text]) => (
            <li key={s} aria-current={schritt === s ? "step" : undefined} className={schritt === s ? "active" : ""}>
              {text}
            </li>
          ))}
        </ol>
        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler" role="alert">
            <IFehler />
            {fehler}
          </div>
        )}

        {schritt === "datei" && (
          <div className="zv-field">
            <label htmlFor="kb-import-datei">Excel (.xlsx) oder CSV-Datei</label>
            <input id="kb-import-datei" type="file" accept=".csv,.txt,.xlsx" onChange={(e) => void dateiGewaehlt(e.target.files?.[0])} />
            <span className="zv-kb-hinweiszeile">Erste Zeile = Spaltennamen. Erstes Tabellenblatt.</span>
          </div>
        )}

        {schritt === "spalten" && tabelle && (
          <>
            <p className="zv-kb-hinweiszeile">
              {dateiname}: {tabelle.zeilen.length} Zeilen. Welche Spalte enthält was?
            </p>
            <div className="zv-kb-import-zuordnung">
              {FELDER.map((f) => (
                <div className="zv-field" key={f.feld}>
                  <label htmlFor={`imp-${f.feld}`}>
                    {f.label}
                    {f.pflicht ? "" : " (optional)"}
                  </label>
                  <select id={`imp-${f.feld}`} value={spalten[f.feld] ?? ""} onChange={(e) => setSpalten({ ...spalten, [f.feld]: e.target.value })}>
                    <option value="">{f.pflicht ? "Spalte wählen" : "keine"}</option>
                    {tabelle.kopf.map((k) => (
                      <option key={k} value={k}>
                        {k} {tabelle.zeilen[0]?.[tabelle.kopf.indexOf(k)] ? `(z. B. ${tabelle.zeilen[0][tabelle.kopf.indexOf(k)].slice(0, 24)})` : ""}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
            {!spalten.zahlungsweg && (
              <div className="zv-field">
                <label htmlFor="imp-weg">Zahlungsweg für alle Zeilen</label>
                <select id="imp-weg" value={zahlungswegFest} onChange={(e) => setZahlungswegFest(e.target.value as "bar" | "ueberweisung")}>
                  <option value="bar">Bar</option>
                  <option value="ueberweisung">Überweisung</option>
                </select>
              </div>
            )}
            <label className="zv-checkbox-zeile">
              <input type="checkbox" checked={positivIstAusgabe} onChange={(e) => setPositivIstAusgabe(e.target.checked)} />
              Auszahlungen stehen in der Datei ohne Minus (positive Beträge sind Ausgaben)
            </label>
            <div className="zv-aktionen-reihe">
              <button type="button" className="zv-btn zv-btn-sekundaer" onClick={() => setSchritt("datei")}>
                Andere Datei
              </button>
              <button type="button" className="zv-btn" disabled={laeuft} onClick={() => void pruefen()}>
                {laeuft ? "Prüft …" : "Prüfen"}
              </button>
            </div>
          </>
        )}

        {schritt === "pruefung" && pruefung && (
          <>
            <p className="zv-kb-hinweiszeile">
              <span className="zv-pill zv-pill-ok">{pruefung.gruen} in Ordnung</span>{" "}
              <span className="zv-pill zv-pill-achtung">{pruefung.gelb} mit Hinweis</span>{" "}
              <span className="zv-pill zv-pill-vergeben">{pruefung.rot} nicht importierbar</span>
            </p>
            {pruefung.unbekannteArten.length > 0 && (
              <div className="zv-kb-box zv-kb-box-achtung">
                <p>
                  <strong>Unbekannte Arten aus der Datei</strong> · bitte einem Buchungstyp zuordnen, dann erneut prüfen.
                </p>
                {pruefung.unbekannteArten.map((a) => (
                  <div className="zv-field" key={a}>
                    <label htmlFor={`imp-art-${a}`}>„{a}“</label>
                    <select id={`imp-art-${a}`} value={artZuordnung[a] ?? ""} onChange={(e) => setArtZuordnung({ ...artZuordnung, [a]: e.target.value })}>
                      <option value="">nicht zuordnen (Zeile wird nicht importiert)</option>
                      {typenAktiv.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.bezeichnung}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            )}
            <div className="zv-table zv-kb-import-tabelle" role="region" aria-label="Geprüfte Zeilen" tabIndex={0}>
              <table>
                <thead>
                  <tr>
                    <th>Zeile</th>
                    <th>Datum</th>
                    <th>Konto</th>
                    <th>Art</th>
                    <th>Betrag</th>
                    <th>Prüfung</th>
                  </tr>
                </thead>
                <tbody>
                  {pruefung.zeilen.map((z) => (
                    <tr key={z.zeile} className={z.status === "rot" ? "zv-kb-import-zeile-rot" : undefined}>
                      <td className="zv-mono">{z.zeile}</td>
                      <td>{z.datum ? formatDatum(z.datum) : "–"}</td>
                      <td>{z.klientName ?? "–"}</td>
                      <td>{z.typBezeichnung ?? "–"}</td>
                      <td className="zv-mono">{z.betragCent !== null ? formatBetrag(z.betragCent) : "–"}</td>
                      <td>
                        <span className={`zv-pill ${z.status === "gruen" ? "zv-pill-ok" : z.status === "gelb" ? "zv-pill-achtung" : "zv-pill-vergeben"}`}>
                          {z.status === "gruen" ? "ok" : z.status === "gelb" ? "Hinweis" : "nicht importierbar"}
                        </span>
                        {z.meldung && <span className="zv-kb-klein"> {z.meldung}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="zv-kb-hinweiszeile">
              Importiert werden {pruefung.gruen + pruefung.gelb} Zeilen in einem Schritt, mit dem Schild „Import“ und ohne Unterschrift. Rote Zeilen
              bleiben draußen. Der ganze Import lässt sich später auf einmal stornieren.
            </p>
            <div className="zv-aktionen-reihe">
              <button type="button" className="zv-btn zv-btn-sekundaer" onClick={() => setSchritt("spalten")}>
                Zurück
              </button>
              <button type="button" className="zv-btn zv-btn-sekundaer" disabled={laeuft} onClick={() => void pruefen()}>
                Erneut prüfen
              </button>
              <button type="button" className="zv-btn" disabled={laeuft || pruefung.gruen + pruefung.gelb === 0} onClick={() => void importieren()}>
                {laeuft ? "Importiert …" : `${pruefung.gruen + pruefung.gelb} Buchungen importieren`}
              </button>
            </div>
          </>
        )}

        {schritt === "fertig" && ergebnis && (
          <>
            <div className="zv-hinweis zv-hinweis-erfolg" role="status">
              <ISErledigt />
              {ergebnis.importiert} Buchungen aus „{ergebnis.dateiname}“ importiert.
            </div>
            <button type="button" className="zv-btn zv-btn-block" onClick={onSchliessen}>
              Fertig
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}
