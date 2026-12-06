import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  alleBausteine,
  istEingabe,
  PDF_FELDSTIL_LABEL,
  PDF_SCHRIFT_LABEL,
  PDF_START_LABEL,
  pdfIstFormblatt,
  pdfStartGestaltung,
  type FormularDefinition,
  type FormularDetailDto,
  type FormularVerwaltungDto,
  type PdfExportDto,
  type PdfGestaltung,
  type PdfStart,
  type PdfStartvorlageDto,
  type PdfZielgruppe,
} from "@zimmerakte/shared";
import { api } from "../../api/client";
import { Modal } from "../../components/Modal";
import { IArchivieren, IBearbeiten, IEntarchivieren, IFehler, IKopieren, INeu } from "../../components/icons";
import { formatDatum } from "../../format";
import { aufbauVersionen } from "./FormularAufbau";
import { ExportSkizze, PdfExportEditor } from "./PdfExportEditor";

/**
 * Reiter „PDF-Exporte“ eines Formulars (Konzept /mnt/project-files/formular-pdf,
 * Fassung 2). Jeder Export hat sein EIGENES Design -- kein traegerweites
 * Briefpapier. Geteilt werden nur Daten (Logos, Traegerangaben, Standort)
 * ueber Platzhalter. Gespeichert wird jede Aenderung als neue Version; schon
 * erzeugte PDFs verweisen auf ihre Version und bleiben so reproduzierbar.
 */

function feldAnzahl(g: PdfGestaltung, definition: FormularDefinition): string {
  const eingaben = alleBausteine(definition).filter((b) => istEingabe(b) || b.typ === "anzeige" || b.typ === "berechnung");
  if (g.felder === "alle") return `alle ${eingaben.length} Felder`;
  return `${g.felder.length} von ${eingaben.length} Feldern`;
}

export function FormularPdfExporte({ d }: { d: FormularDetailDto }) {
  const [liste, setListe] = useState<PdfExportDto[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [bearbeiten, setBearbeiten] = useState<string | null>(null);
  const [neuOffen, setNeuOffen] = useState(false);
  const versionen = useMemo(() => aufbauVersionen(d), [d]);
  const definition = versionen[0]?.definition ?? { bausteine: [] };

  async function laden() {
    try {
      setListe(await api.pdfExporte(d.id));
    } catch (e) {
      setFehler((e as Error).message);
    }
  }

  useEffect(() => {
    void laden();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.id]);

  async function aktion(fn: () => Promise<unknown>) {
    setFehler(null);
    try {
      await fn();
      await laden();
    } catch (e) {
      setFehler((e as Error).message);
    }
  }

  const gewaehlt = liste?.find((e) => e.id === bearbeiten);
  if (gewaehlt) {
    return (
      <PdfExportEditor
        key={gewaehlt.id}
        formular={d}
        definition={definition}
        exp={gewaehlt}
        onZurueck={() => {
          setBearbeiten(null);
          void laden();
        }}
        onGespeichert={(neu) => setListe((l) => (l ?? []).map((x) => (x.id === neu.id ? neu : x)))}
      />
    );
  }

  const aktive = (liste ?? []).filter((e) => !e.stillgelegt);
  const stillgelegte = (liste ?? []).filter((e) => e.stillgelegt);

  return (
    <div className="zv-pe">
      <div className="zv-pe-kopf">
        <p className="zv-sub">
          Jeder PDF-Export dieses Formulars hat sein eigenes Design: Kopf, Logo, Schrift, Farben, Felder. Andere Formulare
          sind davon nicht betroffen. In der Klientenakte wählt man beim Exportieren eines Protokolls, welcher Export es sein soll.
        </p>
        <button type="button" className="zv-btn" onClick={() => setNeuOffen(true)}>
          <INeu />
          Neuer PDF-Export
        </button>
      </div>
      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler">
          <IFehler />
          {fehler}
        </div>
      )}
      <div className="zv-pe-raster">
        {aktive.map((e) => (
          <ExportKarte key={e.id} e={e} definition={definition} onGestalten={() => setBearbeiten(e.id)}>
            <button type="button" className="zv-btn zv-btn-sekundaer zv-btn-klein" onClick={() => setBearbeiten(e.id)}>
              <IBearbeiten />
              Gestalten
            </button>
            <button
              type="button"
              className="zv-btn zv-btn-sekundaer zv-btn-klein"
              onClick={() => aktion(() => api.pdfExportAnlegen(d.id, { name: `${e.name} (Kopie)`, kopieVon: e.id }))}
            >
              <IKopieren />
              Duplizieren
            </button>
            {!e.istStandard && (
              <>
                <button type="button" className="zv-btn zv-btn-still zv-btn-klein" onClick={() => aktion(() => api.pdfExportAlsStandard(e.id))}>
                  Als Standard
                </button>
                <button type="button" className="zv-btn zv-btn-still zv-btn-klein" onClick={() => aktion(() => api.pdfExportStilllegen(e.id, true))}>
                  <IArchivieren />
                  Stilllegen
                </button>
              </>
            )}
          </ExportKarte>
        ))}
        <aside className="zv-fo-karte zv-pe-angaben">
          <h3>Gemeinsame Angaben</h3>
          <p className="zv-sub">
            Nur Daten, kein Design: Logos und Trägerangaben pflegen Sie unter Einstellungen › Angaben für Dokumente,
            Anschrift und Telefon eines Hauses im Standort-Steckbrief. Jeder Export entscheidet selbst, ob und wo sie erscheinen.
          </p>
        </aside>
      </div>
      {stillgelegte.length > 0 && (
        <>
          <h3 className="zv-pe-zwischen">Stillgelegt</h3>
          <p className="zv-sub">Werden beim Exportieren nicht mehr angeboten. Schon erzeugte PDFs bleiben nachvollziehbar.</p>
          <div className="zv-pe-raster">
            {stillgelegte.map((e) => (
              <ExportKarte key={e.id} e={e} definition={definition} onGestalten={() => setBearbeiten(e.id)}>
                <button type="button" className="zv-btn zv-btn-sekundaer zv-btn-klein" onClick={() => aktion(() => api.pdfExportStilllegen(e.id, false))}>
                  <IEntarchivieren />
                  Wieder anbieten
                </button>
              </ExportKarte>
            ))}
          </div>
        </>
      )}
      {neuOffen && (
        <NeuerExport
          formular={d}
          exporte={liste ?? []}
          onClose={() => setNeuOffen(false)}
          onAngelegt={async (neu) => {
            setNeuOffen(false);
            await laden();
            setBearbeiten(neu.id);
          }}
        />
      )}
    </div>
  );
}

function ExportKarte({
  e,
  definition,
  onGestalten,
  children,
}: {
  e: PdfExportDto;
  definition: FormularDefinition;
  onGestalten: () => void;
  children: ReactNode;
}) {
  const g = e.gestaltung;
  return (
    <article className="zv-fo-karte zv-pe-karte">
      <button type="button" className="zv-pe-blatt" onClick={onGestalten} aria-label={`${e.name} gestalten`}>
        <ExportSkizze g={g} />
      </button>
      <h3>{e.name}</h3>
      <div className="zv-pe-pills">
        <span className={e.zielgruppe === "extern" ? "zv-pill zv-pill-frist" : "zv-pill"}>{e.zielgruppe}</span>
        {e.istStandard && <span className="zv-pill zv-pill-ok">Standard</span>}
        <span className="zv-pill">Version {e.versionNummer}</span>
      </div>
      <ul className="zv-pe-fakten">
        <li>
          {g.vorlage === "brief" ? "Brief nach DIN 5008" : g.vorlage === "frei" ? `Frei gestaltet, ${g.frei.erste.length} Bausteine` : pdfIstFormblatt(g) ? "Formblatt mit Kästchen" : "Akte, kompakter Kopf"}, {feldAnzahl(g, definition)}
        </li>
        <li>
          Schrift {PDF_SCHRIFT_LABEL[g.schrift].name}, {PDF_FELDSTIL_LABEL[g.feldstil].name}
        </li>
        <li>{e.anzahlErzeugt > 0 ? `${e.anzahlErzeugt}-mal erzeugt, zuletzt ${formatDatum(e.zuletztErzeugtAm!.slice(0, 10))}` : "noch nie erzeugt"}</li>
        {e.kopiertAus && <li>kopiert aus „{e.kopiertAus}“</li>}
      </ul>
      <div className="zv-aktionen-reihe">{children}</div>
    </article>
  );
}

function NeuerExport({
  formular,
  exporte,
  onClose,
  onAngelegt,
}: {
  formular: FormularDetailDto;
  exporte: PdfExportDto[];
  onClose: () => void;
  onAngelegt: (e: PdfExportDto) => void;
}) {
  // "sv:<id>" = eigene Startvorlage (Konzept 4.6).
  const [art, setArt] = useState<PdfStart | "kopie" | `sv:${string}`>("akte");
  const [startvorlagen, setStartvorlagen] = useState<PdfStartvorlageDto[]>([]);
  const [name, setName] = useState("");
  const [zielgruppe, setZielgruppe] = useState<PdfZielgruppe>("intern");
  const [zielgruppeGewaehlt, setZielgruppeGewaehlt] = useState(false);
  const [formulare, setFormulare] = useState<FormularVerwaltungDto[]>([]);
  const [quelleFormular, setQuelleFormular] = useState(formular.id);
  const [quellExporte, setQuellExporte] = useState<PdfExportDto[]>(exporte);
  const [quelle, setQuelle] = useState(exporte[0]?.id ?? "");
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  useEffect(() => {
    api.formulare().then(setFormulare).catch(() => undefined);
    api.pdfStartvorlagen().then(setStartvorlagen).catch(() => undefined);
  }, []);
  const sv = art.startsWith("sv:") ? startvorlagen.find((x) => `sv:${x.id}` === art) ?? null : null;

  async function startvorlageEntfernen(v: PdfStartvorlageDto) {
    setFehler(null);
    try {
      await api.pdfStartvorlageLoeschen(v.id);
      setStartvorlagen((l) => l.filter((x) => x.id !== v.id));
      setArt("akte");
    } catch (e) {
      setFehler((e as Error).message);
    }
  }

  useEffect(() => {
    if (quelleFormular === formular.id) {
      setQuellExporte(exporte);
      setQuelle(exporte[0]?.id ?? "");
      return;
    }
    api
      .pdfExporte(quelleFormular)
      .then((l) => {
        setQuellExporte(l);
        setQuelle(l[0]?.id ?? "");
      })
      .catch((e: Error) => setFehler(e.message));
  }, [quelleFormular, formular.id, exporte]);

  // Brief heisst fast immer: an ein Amt. Solange niemand selbst gewaehlt hat,
  // folgt "Für wen" der Karte; danach bleibt die eigene Wahl.
  function karte(a: PdfStart | "kopie" | `sv:${string}`) {
    setArt(a);
    if (zielgruppeGewaehlt) return;
    if (a.startsWith("sv:")) setZielgruppe(startvorlagen.find((x) => `sv:${x.id}` === a)?.vorlage === "brief" ? "extern" : "intern");
    else if (a === "kopie") setZielgruppe(quellExporte.find((x) => x.id === quelle)?.zielgruppe ?? "intern");
    else setZielgruppe(a === "brief" ? "extern" : "intern");
  }

  const vorschlag = sv ? sv.name : art === "kopie" ? `${quellExporte.find((x) => x.id === quelle)?.name ?? "Export"} (Kopie)` : art === "brief" ? "Bericht an das Amt" : PDF_START_LABEL[art as PdfStart].titel;

  async function anlegen() {
    setLaeuft(true);
    setFehler(null);
    const n = name.trim() || vorschlag;
    try {
      const neu = await api.pdfExportAnlegen(
        formular.id,
        sv ? { name: n, startvorlage: sv.id, zielgruppe } : art === "kopie" ? { name: n, kopieVon: quelle, zielgruppe } : { name: n, vorlage: art as PdfStart, zielgruppe }
      );
      onAngelegt(neu);
    } catch (e) {
      setFehler((e as Error).message);
      setLaeuft(false);
    }
  }

  const kopieQuelle = quellExporte.find((x) => x.id === quelle);
  const karten: { wert: PdfStart | "kopie"; titel: string; text: string; g: PdfGestaltung | null }[] = [
    ...(["akte", "brief", "formblatt", "frei"] as PdfStart[]).map((s) => ({ wert: s, ...PDF_START_LABEL[s], g: s === "frei" ? null : pdfStartGestaltung(s) })),
    { wert: "kopie", titel: "Kopie eines Exports", text: "Auch aus einem anderen Formular. Danach unabhängig.", g: kopieQuelle?.gestaltung ?? null },
  ];

  return (
    <Modal titel="Neuer PDF-Export" onClose={onClose} breit>
      <div className="zv-pe-neu">
        <div className="zv-gruppenlabel" id="pe-neu-womit">Womit beginnen</div>
        <div className="zv-pe-start" role="radiogroup" aria-labelledby="pe-neu-womit">
          {karten.map((k) => (
            <button key={k.wert} type="button" role="radio" aria-checked={art === k.wert} className={`zv-pe-start-karte${art === k.wert ? " active" : ""}`} onClick={() => karte(k.wert)}>
              <span className="zv-pe-start-bild">{k.g ? <ExportSkizze g={k.g} /> : <span className="zv-pe-skizze zv-pe-skizze-leer" aria-hidden="true" />}</span>
              <strong>{k.titel}</strong>
              <span className="zv-sub-inline">{k.text}</span>
            </button>
          ))}
        </div>
        <div className="zv-gruppenlabel" id="pe-neu-eigene">Eigene Startvorlagen</div>
        {startvorlagen.length > 0 ? (
          <div className="zv-pe-start" role="radiogroup" aria-labelledby="pe-neu-eigene">
            {startvorlagen.map((v) => (
              <button
                key={v.id}
                type="button"
                role="radio"
                aria-checked={art === `sv:${v.id}`}
                className={`zv-pe-start-karte${art === `sv:${v.id}` ? " active" : ""}`}
                onClick={() => karte(`sv:${v.id}`)}
              >
                <span className="zv-pe-start-bild">
                  {v.vorlage === "frei" ? <span className="zv-pe-skizze zv-pe-skizze-leer" aria-hidden="true" /> : <ExportSkizze g={v.gestaltung} />}
                </span>
                <strong>{v.name}</strong>
                <span className="zv-sub-inline">{v.kopiertAus ? `Aus ${v.kopiertAus}` : "Kopf, Logo, Fuß, Schrift und Farbe"}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="zv-sub">Noch keine. Im Editor eines Exports merkt „Als Startvorlage merken“ Kopf, Logo, Infospalte, Fuß, Schrift und Farbe für andere Formulare.</p>
        )}
        {sv && (
          <p className="zv-sub zv-pe-sv-info">
            Übernimmt Kopf, Logo, Infospalte, Fuß, Schrift und Farbe, die Felder kommen aus diesem Formular. Der neue Export ist eine Kopie.{" "}
            <button type="button" className="zv-link-btn" onClick={() => void startvorlageEntfernen(sv)}>
              Aus den Startvorlagen entfernen
            </button>
          </p>
        )}
        {art === "kopie" && (
          <div className="zv-pe-zwei">
            <div className="zv-field">
              <label htmlFor="pe-quelle-formular">Aus Formular</label>
              <select id="pe-quelle-formular" value={quelleFormular} onChange={(e) => setQuelleFormular(e.target.value)}>
                <option value={formular.id}>{formular.name} (dieses)</option>
                {formulare
                  .filter((f) => f.id !== formular.id)
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
              </select>
            </div>
            <div className="zv-field">
              <label htmlFor="pe-quelle">Export</label>
              <select id="pe-quelle" value={quelle} onChange={(e) => setQuelle(e.target.value)}>
                {quellExporte.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name} ({x.zielgruppe})
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
        <div className="zv-pe-zwei">
          <div className="zv-field">
            <label htmlFor="pe-name">Name des Exports</label>
            <input id="pe-name" value={name} placeholder={vorschlag} maxLength={120} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="zv-field">
            <span className="zv-pe-label" id="pe-fuer-wen">Für wen</span>
            <div className="zv-segmented" role="group" aria-labelledby="pe-fuer-wen">
              {(["intern", "extern"] as const).map((z) => (
                <button key={z} type="button" className={zielgruppe === z ? "active" : ""} aria-pressed={zielgruppe === z} onClick={() => (setZielgruppe(z), setZielgruppeGewaehlt(true))}>
                  {z === "intern" ? "Intern (Ablage)" : "Extern (Amt, Kostenträger)"}
                </button>
              ))}
            </div>
          </div>
        </div>
        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler">
            <IFehler />
            {fehler}
          </div>
        )}
        <div className="zv-protokoll-leiste">
          <button type="button" className="zv-btn zv-btn-still" onClick={onClose}>
            Abbrechen
          </button>
          <button type="button" className="zv-btn" disabled={laeuft || (art === "kopie" && !quelle)} onClick={anlegen}>
            <INeu />
            Anlegen und gestalten
          </button>
        </div>
      </div>
    </Modal>
  );
}
