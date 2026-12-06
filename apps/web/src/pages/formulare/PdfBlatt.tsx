import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { PDF_SEITE_PT, type PdfLage } from "@zimmerakte/shared";

/**
 * Die echte Vorschau als anklickbares Blatt (Konzept formular-editor-neu 4.2 C).
 *
 * Bewusst pdf.js auf ein <canvas> statt des bisherigen <iframe>: ueber dem
 * eingebauten PDF-Betrachter laesst sich keine Ebene verlaesslich
 * deckungsgleich legen (eigener Zoom, eigene Raender, je Browser anders),
 * und headless Chromium zeigt ihn gar nicht -- dann waere das Blatt nicht
 * pruefbar. Gezeichnet wird weiter vom Server; pdf.js malt nur das fertige
 * PDF, und die Lagen der Bereiche kommen vom selben Renderer.
 *
 * pdf.js wird erst hier geladen (dynamischer Import), damit es nicht im
 * Haupt-Bundle landet: nur wer PDFs gestaltet, braucht es.
 */

type PdfJs = typeof import("pdfjs-dist");
let pdfjsLaden: Promise<PdfJs> | null = null;
function pdfjs(): Promise<PdfJs> {
  pdfjsLaden ??= Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]).then(([m, w]) => {
    m.GlobalWorkerOptions.workerSrc = w.default;
    return m;
  });
  return pdfjsLaden;
}

export function PdfBlatt({
  pdf,
  lagen,
  gewaehlt,
  verborgen,
  namen,
  onWaehlen,
  onKontext,
  leiste,
}: {
  pdf: Blob | null;
  lagen: PdfLage[];
  gewaehlt: string | null;
  /** Bereiche, die gerade ausgeblendet sind, aber Platz haben (ausgeblendete Ueberschrift): gestrichelt. */
  verborgen: Set<string>;
  namen: (bereich: string) => string;
  onWaehlen: (bereich: string | null) => void;
  onKontext: (bereich: string, e: MouseEvent) => void;
  /** Schwebeleiste am gewaehlten Bereich. */
  leiste?: ReactNode;
}) {
  const huelle = useRef<HTMLDivElement>(null);
  const [breite, setBreite] = useState(0);
  const [seiten, setSeiten] = useState(0);
  const [fehler, setFehler] = useState<string | null>(null);
  const leinwaende = useRef<(HTMLCanvasElement | null)[]>([]);
  const [gezeichnet, setGezeichnet] = useState(0);

  useEffect(() => {
    const el = huelle.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBreite(Math.round(el.clientWidth)));
    ro.observe(el);
    setBreite(Math.round(el.clientWidth));
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!pdf || breite < 50) return;
    let ab = false;
    (async () => {
      let laden: ReturnType<PdfJs["getDocument"]> | null = null;
      try {
        const lib = await pdfjs();
        laden = lib.getDocument({ data: new Uint8Array(await pdf.arrayBuffer()) });
        const doc = await laden.promise;
        if (ab) return;
        setSeiten(doc.numPages);
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        // Erst unsichtbar fertig malen, dann umkopieren: so flackert das Blatt
        // beim Tippen nicht weiss zwischen zwei Vorschauen.
        const bilder: HTMLCanvasElement[] = [];
        for (let n = 1; n <= doc.numPages; n++) {
          const seite = await doc.getPage(n);
          const vp = seite.getViewport({ scale: (breite / seite.view[2]) * dpr });
          const c = document.createElement("canvas");
          c.width = Math.round(vp.width);
          c.height = Math.round(vp.height);
          await seite.render({ canvas: c, canvasContext: c.getContext("2d")!, viewport: vp }).promise;
          if (ab) return;
          bilder.push(c);
        }
        await new Promise(requestAnimationFrame);
        bilder.forEach((bild, i) => {
          const ziel = leinwaende.current[i];
          if (!ziel) return;
          ziel.width = bild.width;
          ziel.height = bild.height;
          ziel.getContext("2d")!.drawImage(bild, 0, 0);
        });
        setFehler(null);
        setGezeichnet((n) => n + 1);
      } catch (e) {
        if (!ab) setFehler((e as Error).message);
      } finally {
        void laden?.destroy();
      }
    })();
    return () => {
      ab = true;
    };
  }, [pdf, breite]);

  const pro = (v: number, ges: number) => `${(v / ges) * 100}%`;
  // Grosse Bereiche zuerst: die kleineren (Felder im Abschnitt) liegen darueber und bleiben klickbar.
  const sortiert = [...lagen].sort((a, b) => b.b * b.h - a.b * a.h);
  const auswahl = lagen.find((l) => l.bereich === gewaehlt);

  return (
    <div className="zv-pb" ref={huelle} data-gezeichnet={gezeichnet}>
      {fehler && <p className="zv-sub-inline">Vorschau konnte nicht gezeichnet werden: {fehler}</p>}
      {Array.from({ length: Math.max(seiten, 1) }, (_, i) => (
        <div key={i} className="zv-pb-seite" style={{ aspectRatio: `${PDF_SEITE_PT.b} / ${PDF_SEITE_PT.h}` }}>
          <canvas ref={(c) => void (leinwaende.current[i] = c)} aria-label={`Seite ${i + 1} der Vorschau`} role="img" />
          {i === 0 && (
            <div
              className="zv-pb-ebene"
              onClick={(e) => {
                if (e.target === e.currentTarget) onWaehlen(null);
              }}
            >
              {sortiert.map((l) => (
                <div
                  key={l.bereich}
                  className={`zv-pb-bereich${l.bereich === gewaehlt ? " gewaehlt" : ""}${verborgen.has(l.bereich) ? " verborgen" : ""}`}
                  data-bereich={l.bereich}
                  title={namen(l.bereich)}
                  style={{ left: pro(l.x, PDF_SEITE_PT.b), top: pro(l.y, PDF_SEITE_PT.h), width: pro(l.b, PDF_SEITE_PT.b), height: pro(l.h, PDF_SEITE_PT.h) }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onWaehlen(l.bereich);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onWaehlen(l.bereich);
                    onKontext(l.bereich, e);
                  }}
                >
                  <span className="zv-pb-name">{namen(l.bereich)}</span>
                </div>
              ))}
              {auswahl && leiste && (
                <div
                  className={`zv-pb-leiste${auswahl.y < 40 ? " unten" : ""}`}
                  style={{ left: pro(auswahl.x, PDF_SEITE_PT.b), top: pro(auswahl.y < 40 ? auswahl.y + auswahl.h : auswahl.y, PDF_SEITE_PT.h) }}
                >
                  {leiste}
                </div>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
