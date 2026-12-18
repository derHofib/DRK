/**
 * Abschnitte der Traeger-Einstellungen (Farben, Loeschfristen, 2FA-Pflicht,
 * Rueckmeldungs-Weitergabe). Bis 18.12.2026 Teil von Einstellungen.tsx;
 * seit der eigenen Admin-Konsole (AdminKonsole.tsx) wohnen sie hier, weil
 * die Einstellungen nur noch "Mein Konto" zeigen.
 */
import { useEffect, useRef, useState } from "react";
import {
  AKZENTFARBE_MUSTER,
  CHAT_LOESCHFRIST_MAX_TAGE,
  CHAT_LOESCHFRIST_MIN_TAGE,
  DUNKEL_GRUNDFARBEN,
  KLIENT_LOESCHFRIST_MAX_TAGE,
  KLIENT_LOESCHFRIST_MIN_TAGE,
  PASTELL_PALETTEN,
  type MandantDto,
} from "@zimmerakte/shared";
import { api } from "../../api/client";
import { useTheme } from "../../theme/ThemeProvider";
import { IBestaetigen, IErfolg, IFehler, ISpeichern, IZuruecksetzen } from "../../components/icons";

export function Traegerfarbe({
  mandant,
  onMandantAktualisiert,
}: {
  mandant: MandantDto;
  onMandantAktualisiert: (m: MandantDto) => void;
}) {
  const { akzentVorschau, akzentUebernehmen } = useTheme();
  const [gewaehlt, setGewaehlt] = useState(mandant.akzentfarbe);
  const [hexFeld, setHexFeld] = useState(mandant.akzentfarbe);
  const [speichert, setSpeichert] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [erfolg, setErfolg] = useState<string | null>(null);
  // Zaehlt jeden angestossenen Speichern()-Aufruf durch. "disabled" auf dem
  // Knopf verhindert nur einen zweiten KLICK, nicht eine zweite Anfrage --
  // React setzt das disabled-Attribut erst beim naechsten Rendern, und
  // zwei Antworten vom Server muessen nicht in Sendereihenfolge zurueckkommen.
  // Ohne diesen Zaehler koennte eine spaete Antwort auf eine AELTERE Anfrage
  // eine bereits abgeschlossene NEUERE ueberschreiben. Nur die Antwort auf
  // die zuletzt gestellte Anfrage wird uebernommen.
  const laufendeAnfrage = useRef(0);

  // Wenn der Mandant nachgeladen wird, die Auswahl nachziehen.
  useEffect(() => {
    setGewaehlt(mandant.akzentfarbe);
    setHexFeld(mandant.akzentfarbe);
  }, [mandant.akzentfarbe]);

  const geaendert = gewaehlt.toLowerCase() !== mandant.akzentfarbe.toLowerCase();

  function waehle(hex: string) {
    setGewaehlt(hex);
    setHexFeld(hex);
    setFehler(null);
    setErfolg(null);
    // Live: faerbt die GANZE Anwendung sofort um, nicht nur die Kachel --
    // die ueberzeugendste Vorschau, die es gibt. Ohne den Kaltstart-Cache
    // zu verstellen, solange nicht gespeichert wurde.
    akzentVorschau(hex);
  }

  function hexGeaendert(wert: string) {
    setHexFeld(wert);
    if (AKZENTFARBE_MUSTER.test(wert)) waehle(wert);
  }

  async function speichern() {
    if (speichert) return;
    const angefordert = ++laufendeAnfrage.current;
    const ziel = gewaehlt;
    setSpeichert(true);
    setFehler(null);
    setErfolg(null);
    try {
      const aktualisiert = await api.mandantAkzentfarbeSetzen(ziel);
      if (laufendeAnfrage.current !== angefordert) return; // ueberholt -- eine neuere Anfrage zaehlt
      onMandantAktualisiert(aktualisiert);
      akzentUebernehmen(aktualisiert.akzentfarbe);
      setErfolg("Farbe gespeichert. Sie gilt ab sofort für alle Mitarbeitenden.");
    } catch (err) {
      if (laufendeAnfrage.current !== angefordert) return;
      // Faengt insbesondere ein 403 ab, falls die Rolle im Token nicht der
      // Wahrheit auf dem Server entspricht.
      setFehler(err instanceof Error ? err.message : "Speichern fehlgeschlagen.");
      akzentVorschau(mandant.akzentfarbe);
      setGewaehlt(mandant.akzentfarbe);
      setHexFeld(mandant.akzentfarbe);
    } finally {
      if (laufendeAnfrage.current === angefordert) setSpeichert(false);
    }
  }

  function zuruecksetzen() {
    waehle(mandant.akzentfarbe);
    setErfolg(null);
    setFehler(null);
  }

  return (
    <section className="zv-einstellungen-abschnitt">
      <h3>Trägerfarbe</h3>
      <p className="zv-sub">
        Akzentfarbe für Knöpfe, Markierungen und das aktive Menü, für alle Mitarbeitenden von {mandant.name}.
      </p>

      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler">
          <IFehler />
          {fehler}
        </div>
      )}
      {erfolg && (
        <div className="zv-hinweis zv-hinweis-erfolg">
          <IErfolg />
          {erfolg}
        </div>
      )}

      <div className="zv-field">
        <label id="farbwelt-label">Farbwelt</label>
        <div className="zv-swatch-grid" role="group" aria-labelledby="farbwelt-label">
          {PASTELL_PALETTEN.map((p) => (
            <button
              key={p.id}
              type="button"
              className="zv-swatch"
              style={{ background: p.hex }}
              aria-pressed={gewaehlt.toLowerCase() === p.hex.toLowerCase()}
              aria-label={p.name}
              title={p.name}
              onClick={() => waehle(p.hex)}
            >
              {gewaehlt.toLowerCase() === p.hex.toLowerCase() && <IBestaetigen />}
            </button>
          ))}
        </div>
      </div>

      <div className="zv-field">
        <label htmlFor="eigene-farbe">Eigene Farbe</label>
        <div className="zv-farbwahl-frei">
          <input
            id="eigene-farbe"
            type="color"
            value={AKZENTFARBE_MUSTER.test(hexFeld) ? hexFeld : gewaehlt}
            onChange={(e) => waehle(e.target.value)}
          />
          <input
            type="text"
            value={hexFeld}
            onChange={(e) => hexGeaendert(e.target.value)}
            aria-label="Farbwert als Hex"
            spellCheck={false}
            maxLength={7}
          />
          {!AKZENTFARBE_MUSTER.test(hexFeld) && (
            <span className="zv-sub-inline">Bitte im Format #2d6a4f.</span>
          )}
        </div>
      </div>

      <Vorschau />

      <div className="zv-vorschau-zeile" style={{ marginTop: 16 }}>
        <button className="zv-btn" onClick={speichern} disabled={!geaendert || speichert}>
          <ISpeichern />
          {speichert ? "Speichert…" : "Speichern"}
        </button>
        <button className="zv-btn zv-btn-still" onClick={zuruecksetzen} disabled={!geaendert}>
          <IZuruecksetzen />
          Zurücksetzen
        </button>
      </div>
    </section>
  );
}

/**
 * Grundfarbe (Hintergrund/Flaechen) im dunklen Design -- unabhaengig von der
 * Traegerfarbe (siehe migrations/0029). Baugleich zu Traegerfarbe() oben,
 * nur mit der kleineren, bewusst "dezenten" Palette DUNKEL_GRUNDFARBEN statt
 * PASTELL_PALETTEN und den dunkel*-Gegenstuecken aus dem Theme-Kontext.
 */
export function DunkleGrundfarbe({
  mandant,
  onMandantAktualisiert,
}: {
  mandant: MandantDto;
  onMandantAktualisiert: (m: MandantDto) => void;
}) {
  const { dunkelVorschau, dunkelUebernehmen } = useTheme();
  const [gewaehlt, setGewaehlt] = useState(mandant.dunkelGrundfarbe);
  const [hexFeld, setHexFeld] = useState(mandant.dunkelGrundfarbe);
  const [speichert, setSpeichert] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [erfolg, setErfolg] = useState<string | null>(null);
  // Siehe Traegerfarbe() oben fuer die Begruendung dieses Zaehlers.
  const laufendeAnfrage = useRef(0);

  useEffect(() => {
    setGewaehlt(mandant.dunkelGrundfarbe);
    setHexFeld(mandant.dunkelGrundfarbe);
  }, [mandant.dunkelGrundfarbe]);

  const geaendert = gewaehlt.toLowerCase() !== mandant.dunkelGrundfarbe.toLowerCase();

  function waehle(hex: string) {
    setGewaehlt(hex);
    setHexFeld(hex);
    setFehler(null);
    setErfolg(null);
    dunkelVorschau(hex);
  }

  function hexGeaendert(wert: string) {
    setHexFeld(wert);
    if (AKZENTFARBE_MUSTER.test(wert)) waehle(wert);
  }

  async function speichern() {
    if (speichert) return;
    const angefordert = ++laufendeAnfrage.current;
    const ziel = gewaehlt;
    setSpeichert(true);
    setFehler(null);
    setErfolg(null);
    try {
      const aktualisiert = await api.mandantDunkelGrundfarbeSetzen(ziel);
      if (laufendeAnfrage.current !== angefordert) return;
      onMandantAktualisiert(aktualisiert);
      dunkelUebernehmen(aktualisiert.dunkelGrundfarbe);
      setErfolg("Grundfarbe gespeichert. Sie gilt ab sofort für alle Mitarbeitenden.");
    } catch (err) {
      if (laufendeAnfrage.current !== angefordert) return;
      setFehler(err instanceof Error ? err.message : "Speichern fehlgeschlagen.");
      dunkelVorschau(mandant.dunkelGrundfarbe);
      setGewaehlt(mandant.dunkelGrundfarbe);
      setHexFeld(mandant.dunkelGrundfarbe);
    } finally {
      if (laufendeAnfrage.current === angefordert) setSpeichert(false);
    }
  }

  function zuruecksetzen() {
    waehle(mandant.dunkelGrundfarbe);
    setErfolg(null);
    setFehler(null);
  }

  return (
    <section className="zv-einstellungen-abschnitt">
      <h3>Grundfarbe des dunklen Designs</h3>
      <p className="zv-sub">
        Hintergrund und Flächen im dunklen Design, unabhängig von der Trägerfarbe oben. Gilt für alle
        Mitarbeitenden von {mandant.name}.
      </p>

      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler">
          <IFehler />
          {fehler}
        </div>
      )}
      {erfolg && (
        <div className="zv-hinweis zv-hinweis-erfolg">
          <IErfolg />
          {erfolg}
        </div>
      )}

      <div className="zv-field">
        <label id="grundfarbe-label">Grundton</label>
        <div className="zv-swatch-grid" role="group" aria-labelledby="grundfarbe-label">
          {DUNKEL_GRUNDFARBEN.map((p) => (
            <button
              key={p.id}
              type="button"
              className="zv-swatch"
              style={{ background: p.hex }}
              aria-pressed={gewaehlt.toLowerCase() === p.hex.toLowerCase()}
              aria-label={p.name}
              title={p.name}
              onClick={() => waehle(p.hex)}
            >
              {gewaehlt.toLowerCase() === p.hex.toLowerCase() && <IBestaetigen />}
            </button>
          ))}
        </div>
      </div>

      <div className="zv-field">
        <label htmlFor="eigene-grundfarbe">Eigene Farbe</label>
        <div className="zv-farbwahl-frei">
          <input
            id="eigene-grundfarbe"
            type="color"
            value={AKZENTFARBE_MUSTER.test(hexFeld) ? hexFeld : gewaehlt}
            onChange={(e) => waehle(e.target.value)}
          />
          <input
            type="text"
            value={hexFeld}
            onChange={(e) => hexGeaendert(e.target.value)}
            aria-label="Grundfarbe als Hex"
            spellCheck={false}
            maxLength={7}
          />
          {!AKZENTFARBE_MUSTER.test(hexFeld) && (
            <span className="zv-sub-inline">Bitte im Format #10131a.</span>
          )}
        </div>
      </div>

      <Vorschau />

      <div className="zv-vorschau-zeile" style={{ marginTop: 16 }}>
        <button className="zv-btn" onClick={speichern} disabled={!geaendert || speichert}>
          <ISpeichern />
          {speichert ? "Speichert…" : "Speichern"}
        </button>
        <button className="zv-btn zv-btn-still" onClick={zuruecksetzen} disabled={!geaendert}>
          <IZuruecksetzen />
          Zurücksetzen
        </button>
      </div>
    </section>
  );
}

/**
 * Zeigt dieselben Bedienelemente einmal hell und einmal dunkel. Moeglich
 * ohne jede Sonderlogik, weil data-vorschau in app.css color-scheme lokal
 * setzt -- dadurch loesen sich alle light-dark()-Tokens in diesem Teilbaum
 * neu auf. Die Leitung sieht so beide Themes, ohne selbst umzuschalten.
 */
function Vorschau() {
  return (
    <div className="zv-field">
      <label>Vorschau</label>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        {(["hell", "dunkel"] as const).map((variante) => (
          <div key={variante} className="zv-vorschau" data-vorschau={variante}>
            <strong style={{ fontSize: "var(--zv-text-s)", color: "var(--zv-text-muted)" }}>
              {variante === "hell" ? "Hell" : "Dunkel"}
            </strong>
            <div className="zv-vorschau-zeile">
              <button className="zv-btn zv-btn-klein" type="button" tabIndex={-1}>
                Aktion
              </button>
              <button className="zv-btn zv-btn-sekundaer zv-btn-klein" type="button" tabIndex={-1}>
                Zweitrangig
              </button>
            </div>
            <div className="zv-vorschau-zeile">
              <span className="zv-pill">Zugeordnet</span>
              <span className="zv-pill zv-pill-vergeben">Vergeben</span>
            </div>
            <span style={{ color: "var(--zv-accent)", fontSize: "var(--zv-text-s)", fontWeight: 600 }}>
              Beispiel-Verweis
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Trägerweite Datenschutzentscheidung (migrations/0061), deshalb neben den
 * eigenen Sicherheitseinstellungen und nicht unter "Darstellung". Ob die
 * Person sie ändern darf, entscheidet der Server (Recht
 * mandanten.datenschutz-bearbeiten); ohne dieses Recht blendet Einstellungen()
 * den ganzen Bereich aus. Eine Ablehnung erscheint trotzdem als Fehlermeldung,
 * falls das Recht waehrend der Sitzung wegfaellt.
 */
export function ChatLoeschfrist({
  mandant,
  onMandantAktualisiert,
}: {
  mandant: MandantDto;
  onMandantAktualisiert: (m: MandantDto) => void;
}) {
  const [feld, setFeld] = useState(String(mandant.chatLoeschfristTage));
  const [speichert, setSpeichert] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [erfolg, setErfolg] = useState<string | null>(null);

  useEffect(() => {
    setFeld(String(mandant.chatLoeschfristTage));
  }, [mandant.chatLoeschfristTage]);

  const tage = Number(feld);
  const gueltig = Number.isInteger(tage) && tage >= CHAT_LOESCHFRIST_MIN_TAGE && tage <= CHAT_LOESCHFRIST_MAX_TAGE;
  const geaendert = gueltig && tage !== mandant.chatLoeschfristTage;
  const kuerzer = geaendert && tage < mandant.chatLoeschfristTage;

  async function speichern() {
    if (speichert || !geaendert) return;
    setSpeichert(true);
    setFehler(null);
    setErfolg(null);
    try {
      const aktualisiert = await api.mandantChatLoeschfristSetzen(tage);
      onMandantAktualisiert(aktualisiert);
      setErfolg(`Löschfrist gespeichert: ${aktualisiert.chatLoeschfristTage} Tage.`);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Speichern fehlgeschlagen.");
    } finally {
      setSpeichert(false);
    }
  }

  return (
    <section className="zv-einstellungen-abschnitt">
      <h3>Löschfrist für Chatnachrichten</h3>
      <p className="zv-sub">
        Nachrichten, Bilder und beantwortete Gesprächsanfragen werden nach dieser Frist endgültig gelöscht, für alle
        Mitarbeitenden und Klient:innen von {mandant.name}. Was dokumentiert werden muss, gehört in die Akte, nicht in
        den Chat.
      </p>

      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler">
          <IFehler />
          {fehler}
        </div>
      )}
      {erfolg && (
        <div className="zv-hinweis zv-hinweis-erfolg">
          <IErfolg />
          {erfolg}
        </div>
      )}

      <div className="zv-field">
        <label htmlFor="chat-loeschfrist">Frist in Tagen</label>
        <input
          id="chat-loeschfrist"
          type="number"
          inputMode="numeric"
          min={CHAT_LOESCHFRIST_MIN_TAGE}
          max={CHAT_LOESCHFRIST_MAX_TAGE}
          step={1}
          value={feld}
          onChange={(e) => {
            setFeld(e.target.value);
            setErfolg(null);
          }}
        />
        {!gueltig && (
          <span className="zv-sub-inline">
            Bitte zwischen {CHAT_LOESCHFRIST_MIN_TAGE} und {CHAT_LOESCHFRIST_MAX_TAGE} Tagen.
          </span>
        )}
      </div>

      {kuerzer && (
        <div className="zv-hinweis zv-hinweis-fehler">
          <IFehler />
          Nachrichten, die älter als {tage} Tage sind, werden innerhalb der nächsten Stunde gelöscht. Das lässt sich
          nicht rückgängig machen.
        </div>
      )}

      <div className="zv-vorschau-zeile" style={{ marginTop: 16 }}>
        <button className="zv-btn" onClick={speichern} disabled={!geaendert || speichert}>
          <ISpeichern />
          {speichert ? "Speichert…" : "Speichern"}
        </button>
      </div>
    </section>
  );
}

/**
 * Automatische Anonymisierung archivierter Klient:innen (migrations/0070).
 * Leeres Feld = aus. Anders als bei der Chat-Frist braucht jedes Speichern
 * eine ausdrückliche Bestätigung: die Wirkung trifft Personen, nicht
 * Nachrichten, und lässt sich nicht zurückholen.
 */
export function KlientLoeschfrist({
  mandant,
  onMandantAktualisiert,
}: {
  mandant: MandantDto;
  onMandantAktualisiert: (m: MandantDto) => void;
}) {
  const aktuell = mandant.klientLoeschfristTage;
  const text = (t: number | null) => (t === null ? "" : String(t));
  const [feld, setFeld] = useState(text(aktuell));
  const [bestaetigt, setBestaetigt] = useState(false);
  const [speichert, setSpeichert] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [erfolg, setErfolg] = useState<string | null>(null);

  useEffect(() => {
    setFeld(text(aktuell));
    setBestaetigt(false);
  }, [aktuell]);

  const aus = feld.trim() === "";
  const tage = aus ? null : Number(feld);
  const gueltig =
    aus || (Number.isInteger(tage) && tage! >= KLIENT_LOESCHFRIST_MIN_TAGE && tage! <= KLIENT_LOESCHFRIST_MAX_TAGE);
  const geaendert = gueltig && tage !== aktuell;
  // Aus-Schalten und Verlängern verlieren nichts; nur eine neue oder kürzere Frist löscht.
  const loescht = geaendert && tage !== null && (aktuell === null || tage < aktuell);

  async function speichern() {
    if (speichert || !geaendert || (loescht && !bestaetigt)) return;
    setSpeichert(true);
    setFehler(null);
    setErfolg(null);
    try {
      const aktualisiert = await api.mandantKlientLoeschfristSetzen(tage);
      onMandantAktualisiert(aktualisiert);
      setBestaetigt(false);
      setErfolg(
        aktualisiert.klientLoeschfristTage === null
          ? "Automatische Löschung ist aus."
          : `Löschfrist gespeichert: ${aktualisiert.klientLoeschfristTage} Tage nach Archivierung.`
      );
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Speichern fehlgeschlagen.");
    } finally {
      setSpeichert(false);
    }
  }

  return (
    <section className="zv-einstellungen-abschnitt">
      <h3>Löschfrist für Klientendaten</h3>
      <p className="zv-sub">
        Archivierte Klient:innen von {mandant.name} werden nach dieser Frist automatisch anonymisiert: Name,
        Geburtsdatum, Stammdaten, Kontakte, Aktenauszüge und Chatverläufe werden endgültig gelöscht. Aktenzeichen,
        Kassenbuch, Rechnungen und Tagesberichte bleiben. Wer wieder entarchiviert wird, beginnt von vorn. Ohne Eintrag
        ist die automatische Löschung aus.
      </p>

      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler">
          <IFehler />
          {fehler}
        </div>
      )}
      {erfolg && (
        <div className="zv-hinweis zv-hinweis-erfolg">
          <IErfolg />
          {erfolg}
        </div>
      )}

      <div className="zv-field">
        <label htmlFor="klient-loeschfrist">Frist in Tagen nach Archivierung (leer = aus)</label>
        <input
          id="klient-loeschfrist"
          type="number"
          inputMode="numeric"
          min={KLIENT_LOESCHFRIST_MIN_TAGE}
          max={KLIENT_LOESCHFRIST_MAX_TAGE}
          step={1}
          value={feld}
          onChange={(e) => {
            setFeld(e.target.value);
            setBestaetigt(false);
            setErfolg(null);
          }}
        />
        {!gueltig && (
          <span className="zv-sub-inline">
            Bitte zwischen {KLIENT_LOESCHFRIST_MIN_TAGE} und {KLIENT_LOESCHFRIST_MAX_TAGE} Tagen oder leer lassen.
          </span>
        )}
      </div>

      {loescht && (
        <>
          <div className="zv-hinweis zv-hinweis-fehler">
            <IFehler />
            Alle Klient:innen, die vor mehr als {tage} Tagen archiviert wurden, werden innerhalb der nächsten Stunde
            anonymisiert. Das lässt sich nicht rückgängig machen.
          </div>
          <label className="zv-checkbox-zeile">
            <input type="checkbox" checked={bestaetigt} onChange={(e) => setBestaetigt(e.target.checked)} />
            Ich habe die Frist mit der Datenschutzbeauftragten oder dem Datenschutzbeauftragten abgestimmt.
          </label>
        </>
      )}

      <div className="zv-vorschau-zeile" style={{ marginTop: 16 }}>
        <button className="zv-btn" onClick={speichern} disabled={!geaendert || speichert || (loescht && !bestaetigt)}>
          <ISpeichern />
          {speichert ? "Speichert…" : "Speichern"}
        </button>
      </div>
    </section>
  );
}

/**
 * Darf der Hersteller freigegebene Rückmeldungen lesen (migrations/0073)?
 * Standard aus: Rückmeldungen können Freitext und Screenshots enthalten, und
 * ohne ausdrückliche Entscheidung des Trägers verlässt davon nichts das Haus.
 */
export function RueckmeldungWeitergabe({
  mandant,
  onMandantAktualisiert,
}: {
  mandant: MandantDto;
  onMandantAktualisiert: (m: MandantDto) => void;
}) {
  const [speichert, setSpeichert] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  async function umschalten(aktiv: boolean) {
    if (speichert) return;
    setSpeichert(true);
    setFehler(null);
    try {
      onMandantAktualisiert(await api.mandantRueckmeldungWeitergabeSetzen(aktiv));
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Speichern fehlgeschlagen.");
    } finally {
      setSpeichert(false);
    }
  }

  return (
    <section className="zv-einstellungen-abschnitt">
      <h3>Rückmeldungen an den Hersteller</h3>
      <p className="zv-sub">
        Mitarbeitende können Ideen und Fehler direkt aus der Anwendung melden, mit einem Screenshot, in dem alle Texte
        unkenntlich gemacht sind. Die Geschäftsführung entscheidet über die Freigabe. Nur wenn Sie die Weitergabe
        einschalten, darf der Hersteller freigegebene Rückmeldungen lesen und umsetzen; nicht freigegebene sieht er nie.
        Bilder werden 30 Tage, Einträge 365 Tage nach Abschluss gelöscht.
      </p>
      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler">
          <IFehler />
          {fehler}
        </div>
      )}
      <label className="zv-checkbox-zeile">
        <input type="checkbox" checked={mandant.rueckmeldungWeitergabe} disabled={speichert} onChange={(e) => umschalten(e.target.checked)} />
        Freigegebene Rückmeldungen an den Hersteller weitergeben
      </label>
    </section>
  );
}

/**
 * Zwei-Faktor-Pflicht beim Annehmen einer Einladung (Migration 0105). Unter
 * Datenschutz, weil es um den Schutz der Sozialdaten gegen ein erratenes
 * Passwort geht -- gleiches Recht wie die Loeschfristen.
 */
export function Einladung2faPflicht({
  mandant,
  onMandantAktualisiert,
}: {
  mandant: MandantDto;
  onMandantAktualisiert: (m: MandantDto) => void;
}) {
  const [speichert, setSpeichert] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  async function umschalten(aktiv: boolean) {
    if (speichert) return;
    setSpeichert(true);
    setFehler(null);
    try {
      onMandantAktualisiert(await api.mandantEinladung2faPflichtSetzen(aktiv));
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Speichern fehlgeschlagen.");
    } finally {
      setSpeichert(false);
    }
  }

  return (
    <section className="zv-einstellungen-abschnitt">
      <h3>Zwei-Faktor-Anmeldung für neue Konten</h3>
      <p className="zv-sub">
        Neue Mitarbeitende legen ihr Passwort über einen Einladungslink selbst fest. Ist der Haken gesetzt, richten sie
        dabei gleich die Bestätigung per Authenticator-App ein. Bestehende Konten betrifft das nicht.
      </p>
      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler">
          <IFehler />
          {fehler}
        </div>
      )}
      <label className="zv-checkbox-zeile">
        <input type="checkbox" checked={mandant.einladung2faPflicht} disabled={speichert} onChange={(e) => umschalten(e.target.checked)} />
        Beim Annehmen der Einladung Zwei-Faktor-Anmeldung verlangen
      </label>
    </section>
  );
}
