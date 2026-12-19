import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { DUNKEL_GRUNDFARBEN, PASTELL_PALETTEN, type KalenderStundenEinstellungenDto, type MandantDto } from "@zimmerakte/shared";
import { api } from "../../api/client";
import { KalenderStundenTraeger } from "../../components/StundenKalenderEinstellungen";
import { ArbeitszeitEinstellungen } from "../../components/ArbeitszeitEinstellungen";
import { KassenbuchEinstellungen } from "../../components/kassenbuch/KassenbuchEinstellungen";
import { BuchhaltungEinstellungen } from "../../components/BuchhaltungEinstellungen";
import { DokumentAngaben } from "../DokumentAngaben";
import { Standorte } from "../Standorte";
import { TypenUndListen } from "../TypenUndListen";
import { AccountTypenVerwaltung } from "../organigramm/AccountTypen";
import { AnzeigenAlsVerwaltung } from "../organigramm/AnzeigenAls";
import { Rueckmeldungen } from "../Rueckmeldungen";
import {
  ChatLoeschfrist,
  DunkleGrundfarbe,
  Einladung2faPflicht,
  KlientLoeschfrist,
  RueckmeldungWeitergabe,
  Traegerfarbe,
} from "./TraegerAbschnitte";
import {
  ADMIN_BEREICH_SPEICHER,
  ADMIN_GRUPPEN,
  adminSuche,
  sichtbareAdminBereiche,
  type AdminBereich,
  type AdminBereichEintrag,
  type AdminRechte,
} from "./bereiche";
import type { AdminHinweis, AdminLage } from "./adminLage";
import { IAdminKonsole, IFehler, IInfo, ISuche, ITraeger, IVor, IWeiterPfeil, IZurueck, IZurueckPfeil } from "../../components/icons";

/** Bereich, mit dem die Konsole beim naechsten Oeffnen startet (Spruenge von anderen Seiten). */
function startBereich(): AdminBereich {
  try {
    return (sessionStorage.getItem(ADMIN_BEREICH_SPEICHER) as AdminBereich | null) ?? "uebersicht";
  } catch {
    return "uebersicht";
  }
}

/**
 * Die Admin-Konsole als eigene Seite (Konzept 18.12.2026, Wunsch Dennis:
 * "eine richtige Admin-Konsole, nicht nur eine Überschrift in der Liste").
 * Sie ersetzt beim Oeffnen die ganze Oberflaeche samt Seitenleiste (Shell.tsx):
 * man soll sehen, dass man jetzt am Traeger schraubt und nicht im Alltag
 * arbeitet -- "Zurück zu hecaso" fuehrt wieder hinaus.
 *
 * Alles, was hier steht, ist nur Ausblenden nach Recht (bereiche.ts);
 * verbindlich prueft jeder Speicherpfad im Service.
 */
export function AdminKonsole({
  mandant,
  onMandantAktualisiert,
  rechte,
  lage,
  hinweise,
  neueRueckmeldungen,
  onRueckmeldungenGeaendert,
  oeffneStandortId,
  onZurueck,
  onOrganigramm,
  onChatOeffnen,
}: {
  mandant: MandantDto | null;
  onMandantAktualisiert: (m: MandantDto) => void;
  rechte: AdminRechte;
  lage: AdminLage;
  hinweise: AdminHinweis[];
  neueRueckmeldungen: number;
  /** Zahl der neuen Rueckmeldungen am Menuepunkt nachziehen (Shell.tsx). */
  onRueckmeldungenGeaendert: () => void;
  /** Einrichtungen: gleich diesen Steckbrief oeffnen (Sprung aus der Befehlspalette). */
  oeffneStandortId?: string;
  onZurueck: () => void;
  onOrganigramm: () => void;
  onChatOeffnen: (chatId: string) => void;
}) {
  // Nur lesen, entfernt wird im Effekt: der React-StrictMode ruft
  // Initialisierer doppelt auf (gemessen beim Zuruecksprung aus "Anzeigen als").
  const [bereich, setBereich] = useState<AdminBereich>(startBereich);
  useEffect(() => {
    try {
      sessionStorage.removeItem(ADMIN_BEREICH_SPEICHER);
    } catch {
      // egal
    }
  }, []);
  // Handy: Liste ODER Bereich (wie in den Einstellungen). Ein Sprung von
  // aussen auf einen Bereich zeigt gleich den Bereich.
  const [ansicht, setAnsicht] = useState<"liste" | "bereich">(() => (startBereich() === "uebersicht" ? "liste" : "bereich"));
  const [stunden, setStunden] = useState<KalenderStundenEinstellungenDto | null>(null);

  const bereiche = sichtbareAdminBereiche(rechte);
  // Faellt ein Recht weg (Vertretung endet), nicht auf einem leeren Bereich stehen bleiben.
  const aktuell = bereiche.find((b) => b.wert === bereich) ?? bereiche[0];

  useEffect(() => {
    if (aktuell?.wert !== "stunden-arbeitszeit" || !rechte.traeger.stunden) return;
    api.stundenKalenderEinstellungen().then(setStunden).catch(() => setStunden(null));
  }, [aktuell?.wert, rechte.traeger.stunden]);

  const inhaltRef = useRef<HTMLDivElement>(null);
  function waehle(b: AdminBereich) {
    setBereich(b);
    setAnsicht("bereich");
    // Lange Bereiche (Einrichtungen) lassen die Seite unten stehen -- der
    // neue Bereich soll oben anfangen.
    window.scrollTo({ top: 0 });
    inhaltRef.current?.focus({ preventScroll: true });
  }

  function hinweisOeffnen(h: AdminHinweis) {
    if (h.ziel === "organigramm") onOrganigramm();
    else waehle(h.ziel);
  }

  if (!aktuell) return null;

  return (
    <div className="zv-konsole">
      <header className="zv-konsole-kopf">
        <button type="button" className="zv-btn zv-btn-sekundaer zv-konsole-zurueck" onClick={onZurueck}>
          <IZurueck />
          <span>Zurück zu hecaso</span>
        </button>
        <div className="zv-konsole-titel">
          <IAdminKonsole />
          <strong>Admin-Konsole</strong>
          {mandant && <span className="zv-konsole-traeger">{mandant.name}</span>}
        </div>
        <AdminSuche bereiche={bereiche} onWaehle={waehle} />
      </header>

      <div className="zv-einstellungen zv-konsole-koerper" data-ansicht={ansicht}>
        <nav className="zv-einstellungen-menue" aria-label="Bereiche der Admin-Konsole">
          {bereiche
            .filter((b) => b.gruppe === null)
            .map((b) => (
              <MenuePunkt
                key={b.wert}
                b={b}
                aktiv={b.wert === aktuell.wert}
                onWaehle={waehle}
                anzahl={b.wert === "uebersicht" ? hinweise.length : neueRueckmeldungen}
                wort={b.wert === "uebersicht" ? "zu erledigen" : "neu"}
              />
            ))}
          {ADMIN_GRUPPEN.map((g) => {
            const inGruppe = bereiche.filter((b) => b.gruppe === g);
            if (inGruppe.length === 0) return null;
            const id = `zv-konsole-gruppe-${g.replace(/\W+/g, "-")}`;
            return (
              <div key={g} role="group" aria-labelledby={id}>
                <div className="zv-gruppenlabel" id={id}>
                  {g}
                </div>
                {inGruppe.map((b) => (
                  <MenuePunkt key={b.wert} b={b} aktiv={b.wert === aktuell.wert} onWaehle={waehle} />
                ))}
              </div>
            );
          })}
        </nav>

        <div className="zv-einstellungen-inhalt" ref={inhaltRef} tabIndex={-1}>
          <button type="button" className="zv-btn zv-btn-sekundaer zv-btn-klein zv-einstellungen-zurueck" onClick={() => setAnsicht("liste")}>
            <IZurueckPfeil />
            Admin-Konsole
          </button>
          <div className="zv-seiten-kopf zv-einstellungen-kopf">
            <div>
              <h2>{aktuell.label}</h2>
              <p className="zv-sub">{aktuell.beschreibung}</p>
            </div>
            {aktuell.wert !== "uebersicht" && aktuell.wert !== "anzeigen-als" && aktuell.wert !== "rueckmeldungen-eingang" && (
              <span className="zv-einstellungen-geltung zv-einstellungen-geltung-traeger">
                <ITraeger />
                Gilt für alle Mitarbeitenden{mandant ? ` von ${mandant.name}` : ""}
              </span>
            )}
          </div>

          {aktuell.wert === "uebersicht" && (
            <Uebersicht bereiche={bereiche} mandant={mandant} lage={lage} hinweise={hinweise} onWaehle={waehle} onHinweis={hinweisOeffnen} />
          )}
          {aktuell.wert === "rueckmeldungen-eingang" && (
            <Rueckmeldungen mandant={mandant} onGeaendert={onRueckmeldungenGeaendert} ohneKopf />
          )}
          {aktuell.wert === "erscheinungsbild" && mandant && (
            <div className="zv-einstellungen-raster">
              <Traegerfarbe mandant={mandant} onMandantAktualisiert={onMandantAktualisiert} />
              <DunkleGrundfarbe mandant={mandant} onMandantAktualisiert={onMandantAktualisiert} />
            </div>
          )}
          {aktuell.wert === "dokumente" && (
            <div className="zv-einstellungen-raster">
              <DokumentAngaben />
            </div>
          )}
          {aktuell.wert === "einrichtungen" && (
            <Standorte oeffneStandortId={oeffneStandortId} onOrganigramm={onOrganigramm} onChatOeffnen={onChatOeffnen} />
          )}
          {aktuell.wert === "account-typen" && <AccountTypenVerwaltung />}
          {aktuell.wert === "anzeigen-als" && <AnzeigenAlsVerwaltung />}
          {aktuell.wert === "anmeldung" && mandant && (
            <div className="zv-einstellungen-raster">
              <Einladung2faPflicht mandant={mandant} onMandantAktualisiert={onMandantAktualisiert} />
            </div>
          )}
          {aktuell.wert === "loeschfristen" && mandant && (
            <div className="zv-einstellungen-raster">
              <ChatLoeschfrist mandant={mandant} onMandantAktualisiert={onMandantAktualisiert} />
              <KlientLoeschfrist mandant={mandant} onMandantAktualisiert={onMandantAktualisiert} />
            </div>
          )}
          {aktuell.wert === "rueckmeldungen" && mandant && (
            <div className="zv-einstellungen-raster">
              <RueckmeldungWeitergabe mandant={mandant} onMandantAktualisiert={onMandantAktualisiert} />
            </div>
          )}
          {aktuell.wert === "typen-listen" && <TypenUndListen rechte={rechte.traeger} />}
          {aktuell.wert === "stunden-arbeitszeit" && (
            <>
              {rechte.traeger.stunden && stunden && (
                <div className="zv-einstellungen-raster zv-konsole-block">
                  <KalenderStundenTraeger einstellungen={stunden} onGeaendert={setStunden} />
                </div>
              )}
              {rechte.arbeitszeit && (rechte.arbeitszeit.regelwerk || rechte.arbeitszeit.lohnexport) && (
                <ArbeitszeitEinstellungen rechte={rechte.arbeitszeit} />
              )}
            </>
          )}
          {aktuell.wert === "kassenbuch-datev" && (
            <div className="zv-einstellungen-raster">
              {rechte.traeger.kassenbuchUebernahme && <KassenbuchEinstellungen />}
              {rechte.traeger.buchhaltung && <BuchhaltungEinstellungen />}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function MenuePunkt({
  b,
  aktiv,
  onWaehle,
  anzahl = 0,
  wort = "zu erledigen",
}: {
  b: AdminBereichEintrag;
  aktiv: boolean;
  onWaehle: (b: AdminBereich) => void;
  anzahl?: number;
  wort?: string;
}) {
  const Icon = b.icon;
  return (
    <button type="button" className={aktiv ? "active" : ""} aria-current={aktiv ? "page" : undefined} onClick={() => onWaehle(b.wert)}>
      <Icon />
      <span>{b.label}</span>
      {anzahl > 0 && (
        <span className="zv-nav-badge" aria-label={`${anzahl} ${wort}`}>
          {anzahl}
        </span>
      )}
      <IVor className="zv-einstellungen-menue-pfeil" />
    </button>
  );
}

/**
 * Suche im Kopf: findet Bereiche auch ueber Woerter, die nicht im Titel
 * stehen ("Logo" -> Angaben für Dokumente). Eine Liste statt Sprung beim
 * Tippen, damit man sieht, wohin es geht; Enter nimmt den ersten Treffer.
 */
function AdminSuche({ bereiche, onWaehle }: { bereiche: AdminBereichEintrag[]; onWaehle: (b: AdminBereich) => void }) {
  const [text, setText] = useState("");
  const [offen, setOffen] = useState(false);
  const listeId = useId();
  const treffer = adminSuche(bereiche, text);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!offen) return;
    function aussen(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOffen(false);
    }
    document.addEventListener("mousedown", aussen);
    return () => document.removeEventListener("mousedown", aussen);
  }, [offen]);

  function nimm(b: AdminBereich) {
    onWaehle(b);
    setText("");
    setOffen(false);
  }

  return (
    <div className="zv-konsole-suche" ref={wrapRef}>
      <ISuche aria-hidden="true" />
      <input
        type="search"
        value={text}
        placeholder="Einstellung suchen …"
        aria-label="Einstellung in der Admin-Konsole suchen"
        aria-controls={listeId}
        aria-expanded={offen && text.trim() !== ""}
        onChange={(e) => {
          setText(e.target.value);
          setOffen(true);
        }}
        onFocus={() => setOffen(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && treffer[0]) {
            e.preventDefault();
            nimm(treffer[0].wert);
          } else if (e.key === "Escape") {
            setText("");
            setOffen(false);
          }
        }}
      />
      {offen && text.trim() !== "" && (
        <div className="zv-konsole-treffer" id={listeId} role="listbox" aria-label="Treffer">
          {treffer.length === 0 ? (
            <p className="zv-konsole-treffer-leer">Keine Einstellung gefunden.</p>
          ) : (
            treffer.map((b) => {
              const Icon = b.icon;
              return (
                <button key={b.wert} type="button" role="option" aria-selected={false} onClick={() => nimm(b.wert)}>
                  <Icon />
                  <span>
                    <strong>{b.label}</strong>
                    <small>{b.gruppe}</small>
                  </span>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

type Zeile = { label: string; wert: ReactNode; ton?: "achtung" | "ok" };

function farbName(hex: string): string {
  return PASTELL_PALETTEN.find((p) => p.hex.toLowerCase() === hex.toLowerCase())?.name ?? hex.toUpperCase();
}

/** Die Kennzahlen je Kachel. Nur, was geladen und sichtbar ist -- eine fehlende Zeile ist ehrlicher als eine "0". */
function zeilenFuer(b: AdminBereich, mandant: MandantDto | null, lage: AdminLage): Zeile[] {
  const anAus = (an: boolean, tonAus: "achtung" | undefined = undefined): Pick<Zeile, "wert" | "ton"> =>
    an ? { wert: "an", ton: "ok" } : { wert: "aus", ton: tonAus };
  switch (b) {
    case "erscheinungsbild":
      return mandant
        ? [
            {
              label: "Trägerfarbe",
              wert: (
                <span className="zv-konsole-farbe">
                  <span className="zv-konsole-farbpunkt" style={{ background: mandant.akzentfarbe }} aria-hidden="true" />
                  {farbName(mandant.akzentfarbe)}
                </span>
              ),
            },
            { label: "Dunkles Design", wert: DUNKEL_GRUNDFARBEN.find((d) => d.hex === mandant.dunkelGrundfarbe)?.name ?? mandant.dunkelGrundfarbe },
          ]
        : [];
    case "dokumente":
      return lage.logos === null ? [] : [{ label: "Logo", wert: lage.logos > 0 ? "vorhanden" : "fehlt", ton: lage.logos > 0 ? "ok" : "achtung" }];
    case "einrichtungen":
      return lage.einrichtungen
        ? [
            { label: "Aktiv", wert: lage.einrichtungen.aktiv },
            { label: "Stillgelegt", wert: lage.einrichtungen.stillgelegt },
          ]
        : [];
    case "account-typen":
      return [
        ...(lage.accountTypen !== null ? [{ label: "Account-Typen", wert: lage.accountTypen }] : []),
        ...(lage.kontenOhneTyp !== null
          ? [{ label: "Konten ohne Typ", wert: lage.kontenOhneTyp.length, ton: lage.kontenOhneTyp.length > 0 ? ("achtung" as const) : undefined }]
          : []),
      ];
    case "anzeigen-als":
      return [{ label: "hecaso als Account-Typ ansehen", wert: "nur lesen" }];
    case "anmeldung":
      return mandant ? [{ label: "2FA-Pflicht für neue Konten", ...anAus(mandant.einladung2faPflicht, "achtung") }] : [];
    case "loeschfristen":
      return mandant
        ? [
            { label: "Chatnachrichten", wert: `${mandant.chatLoeschfristTage} Tage` },
            {
              label: "Archivierte Klient:innen",
              wert: mandant.klientLoeschfristTage === null ? "aus" : `${mandant.klientLoeschfristTage} Tage`,
            },
          ]
        : [];
    case "rueckmeldungen":
      return mandant ? [{ label: "Weitergabe freigegebener Meldungen", ...anAus(mandant.rueckmeldungWeitergabe) }] : [];
    default:
      return [];
  }
}

function Uebersicht({
  bereiche,
  mandant,
  lage,
  hinweise,
  onWaehle,
  onHinweis,
}: {
  bereiche: AdminBereichEintrag[];
  mandant: MandantDto | null;
  lage: AdminLage;
  hinweise: AdminHinweis[];
  onWaehle: (b: AdminBereich) => void;
  onHinweis: (h: AdminHinweis) => void;
}) {
  return (
    <div className="zv-konsole-uebersicht">
      {hinweise.length > 0 && (
        <section aria-labelledby="zv-konsole-zu-erledigen">
          <h3 className="zv-gruppenlabel" id="zv-konsole-zu-erledigen">
            Zu erledigen · {hinweise.length}
          </h3>
          <ul className="zv-konsole-hinweise">
            {hinweise.map((h) => (
              <li key={h.schluessel} data-art={h.art}>
                <span className="zv-konsole-hinweis-zeichen" aria-hidden="true">
                  {h.art === "achtung" ? <IFehler /> : <IInfo />}
                </span>
                <span className="zv-konsole-hinweis-text">
                  <strong>{h.titel}</strong>
                  <span>{h.text}</span>
                </span>
                <button type="button" className="zv-btn zv-btn-still zv-btn-klein" onClick={() => onHinweis(h)}>
                  {h.aktion}
                  <IWeiterPfeil />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {ADMIN_GRUPPEN.map((g) => {
        const inGruppe = bereiche.filter((b) => b.gruppe === g);
        if (inGruppe.length === 0) return null;
        const id = `zv-konsole-ueb-${g.replace(/\W+/g, "-")}`;
        return (
          <section key={g} aria-labelledby={id}>
            <h3 className="zv-gruppenlabel" id={id}>
              {g}
            </h3>
            <div className="zv-konsole-kacheln">
              {inGruppe.map((b) => {
                const Icon = b.icon;
                const zeilen = zeilenFuer(b.wert, mandant, lage);
                return (
                  <button key={b.wert} type="button" className="zv-konsole-kachel" onClick={() => onWaehle(b.wert)}>
                    <span className="zv-konsole-kachel-kopf">
                      <Icon />
                      <strong>{b.label}</strong>
                      <IWeiterPfeil className="zv-konsole-kachel-pfeil" />
                    </span>
                    {zeilen.length > 0 ? (
                      <span className="zv-konsole-kachel-zeilen">
                        {zeilen.map((z) => (
                          <span key={z.label} className="zv-konsole-kachel-zeile">
                            <span>{z.label}</span>
                            <span className="zv-konsole-kachel-wert" data-ton={z.ton}>
                              {z.wert}
                            </span>
                          </span>
                        ))}
                      </span>
                    ) : (
                      <span className="zv-konsole-kachel-beschreibung">{b.beschreibung}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
