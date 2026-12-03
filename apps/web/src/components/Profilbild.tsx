import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { api } from "../api/client";
import { IFehler, IHochladen, ILoeschen } from "./icons";

type Art = "benutzer" | "klient";

/*
 * Bilder kommen nur mit Token (Authorization-Header), ein <img src="/api/…">
 * ginge also nicht. Jedes Bild wird deshalb einmal je Sitzung als Blob
 * geholt und als Objekt-URL wiederverwendet -- die Klientenliste zeigt
 * dieselbe Person in mehreren Ansichten, der Akte-Kopf noch einmal.
 * Der Schluessel enthaelt die Version: ein ausgetauschtes Bild ist ein neuer
 * Eintrag, ein altes wird nie faelschlich wiederverwendet.
 */
const urlCache = new Map<string, Promise<string>>();

/*
 * Wer gerade ein Bild hochgeladen oder entfernt hat, soll es sofort ueberall
 * sehen (Menueband, Liste, Akte), nicht erst nach dem naechsten Laden der
 * jeweiligen Liste. Die neue Version gilt fuer diese Sitzung vor der, die
 * eine Liste mitbringt.
 */
const geaendert = new Map<string, string | null>();
const hoerer = new Set<() => void>();

export function profilbildGeaendert(art: Art, id: string, version: string | null): void {
  geaendert.set(`${art}:${id}`, version);
  hoerer.forEach((h) => h());
}

function abonnieren(h: () => void) {
  hoerer.add(h);
  return () => hoerer.delete(h);
}

function useAktuelleVersion(art: Art, id: string, version: string | null): string | null {
  const schluessel = `${art}:${id}`;
  return useSyncExternalStore(abonnieren, () => (geaendert.has(schluessel) ? geaendert.get(schluessel)! : version));
}

function useBildUrl(art: Art, id: string, version: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!version) return;
    const schluessel = `${art}:${id}:${version}`;
    let laden = urlCache.get(schluessel);
    if (!laden) {
      laden = api.profilbildUrl(art, id, version);
      urlCache.set(schluessel, laden);
      // Ein Fehler (z. B. gerade archiviert) soll beim naechsten Mal neu
      // versucht werden, nicht fuer die ganze Sitzung haengen bleiben.
      laden.catch(() => urlCache.delete(schluessel));
    }
    let aktiv = true;
    laden.then((u) => aktiv && setUrl(u)).catch(() => {});
    return () => {
      aktiv = false;
    };
  }, [art, id, version]);
  return url;
}

/**
 * Kachel oder Kreis mit Profilbild; ohne Bild (oder solange es laedt) stehen
 * die Initialen darin wie bisher. Die Form kommt weiter aus der jeweiligen
 * Klasse (className) -- das Bild fuellt sie nur aus (28-profilbild.css).
 * `zusatz` wird immer gezeigt, auch ueber dem Bild (Vertretungspunkt).
 */
export function Profilbild({
  art,
  id,
  version,
  className,
  style,
  children,
  zusatz,
}: {
  art: Art;
  id: string;
  version: string | null | undefined;
  className: string;
  style?: CSSProperties;
  children: ReactNode;
  zusatz?: ReactNode;
}) {
  const aktuell = useAktuelleVersion(art, id, version ?? null);
  const url = useBildUrl(art, id, aktuell);
  return (
    <span className={`${className} zv-profilbild`} style={style} aria-hidden="true" data-mit-bild={url ? "" : undefined}>
      {url ? <img src={url} alt="" draggable={false} /> : children}
      {zusatz}
    </span>
  );
}

/**
 * Foto waehlen, ersetzen, entfernen. Fuer das eigene Konto (Einstellungen ->
 * Profil) und fuer Klient:innen (Akte). Bei Klient:innen muss vorher
 * bestaetigt werden, dass die Person einverstanden ist -- der Server nimmt
 * das Bild sonst nicht an (api/src/profilbild).
 */
export function ProfilbildAuswahl({
  art,
  id,
  version,
  initialen,
  einwilligungNoetig = false,
  hinweis,
}: {
  art: Art;
  id: string;
  version: string | null;
  initialen: string;
  einwilligungNoetig?: boolean;
  hinweis?: ReactNode;
}) {
  const aktuell = useAktuelleVersion(art, id, version);
  const dateiFeld = useRef<HTMLInputElement>(null);
  const [einwilligung, setEinwilligung] = useState(false);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  async function gewaehlt(datei: File | undefined) {
    if (!datei) return;
    setFehler(null);
    setLaeuft(true);
    try {
      const { version: neu } =
        art === "klient" ? await api.klientProfilbildHochladen(id, datei) : await api.eigenesProfilbildHochladen(datei);
      profilbildGeaendert(art, id, neu);
      setEinwilligung(false);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Das Foto konnte nicht hochgeladen werden.");
    } finally {
      setLaeuft(false);
      if (dateiFeld.current) dateiFeld.current.value = "";
    }
  }

  async function entfernen() {
    setFehler(null);
    setLaeuft(true);
    try {
      if (art === "klient") await api.klientProfilbildEntfernen(id);
      else await api.eigenesProfilbildEntfernen();
      profilbildGeaendert(art, id, null);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Das Foto konnte nicht entfernt werden.");
    } finally {
      setLaeuft(false);
    }
  }

  const sperre = laeuft || (einwilligungNoetig && !einwilligung);
  return (
    <div className="zv-profilbild-auswahl">
      <Profilbild art={art} id={id} version={aktuell} className="zv-profilbild-gross">
        {initialen}
      </Profilbild>
      <div className="zv-profilbild-auswahl-text">
        {hinweis && <p className="zv-sub">{hinweis}</p>}
        {einwilligungNoetig && (
          <label className="zv-checkbox-zeile">
            <input type="checkbox" checked={einwilligung} onChange={(e) => setEinwilligung(e.target.checked)} />
            Die Person ist mit dem Foto in der Akte einverstanden.
          </label>
        )}
        <div className="zv-profilbild-auswahl-knoepfe">
          {/* Explizite Formate statt image/*: iOS wandelt HEIC dann beim
              Auswaehlen selbst in JPEG um, der Server nimmt nur JPG/PNG/WebP. */}
          <input
            ref={dateiFeld}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            hidden
            onChange={(e) => gewaehlt(e.target.files?.[0])}
          />
          <button type="button" className="zv-btn zv-btn-sekundaer zv-btn-klein" disabled={sperre} onClick={() => dateiFeld.current?.click()}>
            <IHochladen />
            {laeuft ? "Wird gespeichert…" : aktuell ? "Foto ersetzen" : "Foto wählen"}
          </button>
          {aktuell && (
            <button type="button" className="zv-btn zv-btn-still zv-btn-klein" disabled={laeuft} onClick={entfernen}>
              <ILoeschen />
              Entfernen
            </button>
          )}
        </div>
        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler" role="alert">
            <IFehler />
            {fehler}
          </div>
        )}
      </div>
    </div>
  );
}
