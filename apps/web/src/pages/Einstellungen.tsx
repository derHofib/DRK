import { useEffect, useState } from "react";
import type { KalenderStundenEinstellungenDto } from "@zimmerakte/shared";
import { api } from "../api/client";
import { DesignAuswahl, ThemeAuswahl } from "../components/ThemeToggle";
import { MeinProfil } from "../components/MeinProfil";
import { KalenderStundenKonto, KalenderStundenVormerkungen } from "../components/StundenKalenderEinstellungen";
import { Sicherheit } from "./Sicherheit";
import {
  IAnpassen,
  IDarstellung,
  IMitarbeitende,
  IEinklappen,
  IPasswort,
  IPerson,
  IAdminKonsole,
  IVerschiebenHoch,
  IVerschiebenRunter,
  IZiehen,
  IVor,
  IZurueckPfeil,
  IZuruecksetzen,
  IStunden,
  type IconKomponente,
} from "../components/icons";
import {
  MENUE_GRUPPEN,
  STANDARD_REITER,
  gruppeNeuOrdnen,
  reiterDerGruppe,
  type HauptReiter,
  type MenueGruppeId,
} from "../navigation";

type Bereich = "profil" | "darstellung" | "kalender-stunden" | "anmeldung";

interface BereichEintrag {
  wert: Bereich;
  label: string;
  icon: IconKomponente;
  beschreibung: string;
}

const KONTO_BEREICHE: BereichEintrag[] = [
  { wert: "profil", label: "Profil", icon: IMitarbeitende, beschreibung: "Deine Kontaktdaten und was andere davon sehen." },
  { wert: "darstellung", label: "Darstellung", icon: IDarstellung, beschreibung: "Wie die Zimmerakte für dich aussieht, auf diesem Gerät." },
  { wert: "kalender-stunden", label: "Kalender & Stunden", icon: IStunden, beschreibung: "Wie deine Termine in die Stundenerfassung einfließen." },
  { wert: "anmeldung", label: "Anmeldung & Sicherheit", icon: IPasswort, beschreibung: "Passwort und Zwei-Faktor-Anmeldung deines Kontos." },
];

export const EINSTELLUNGEN_BEREICH_SPEICHER = "zv-einstellungen-bereich";

/**
 * Nur noch "Mein Konto". Alles, was fuer den ganzen Traeger gilt, steht seit
 * 18.12.2026 in der eigenen Admin-Konsole (admin/AdminKonsole.tsx; Wunsch
 * Dennis: "eine richtige Admin-Konsole, nicht nur eine Ueberschrift in der
 * Liste"). Wer sie oeffnen darf, sieht hier einen Hinweis mit Sprung dorthin
 * -- wer die Traeger-Regler gewohnheitsmaessig hier sucht, soll den neuen
 * Platz finden statt eines fehlenden Punkts.
 */
export function Einstellungen({
  hoverAusklappen,
  onHoverAusklappenAendern,
  menuReihenfolge,
  menuVerborgen,
  onMenuReihenfolgeAendern,
  onAdminKonsoleOeffnen,
}: {
  hoverAusklappen: boolean;
  onHoverAusklappenAendern: (wert: boolean) => void;
  menuReihenfolge: HauptReiter[];
  /** Menuepunkte ohne Recht (z.B. DATEV-Export): auch hier nicht zum Sortieren anbieten. */
  menuVerborgen: ReadonlySet<HauptReiter>;
  onMenuReihenfolgeAendern: (reihenfolge: HauptReiter[]) => void;
  /** Nur gesetzt, wenn die Person die Admin-Konsole sieht (Shell.tsx). */
  onAdminKonsoleOeffnen?: () => void;
}) {
  // Ein Sprung von einer anderen Seite legt den Zielbereich einmalig hier ab.
  const [bereich, setBereich] = useState<Bereich>(() => {
    try {
      // Nur lesen, entfernt wird im Effekt darunter: der React-StrictMode
      // ruft Initialisierer doppelt auf, der zweite Aufruf faende sonst
      // nichts mehr und landete auf "Profil".
      return (sessionStorage.getItem(EINSTELLUNGEN_BEREICH_SPEICHER) as Bereich | null) ?? "profil";
    } catch {
      return "profil";
    }
  });
  useEffect(() => {
    try {
      sessionStorage.removeItem(EINSTELLUNGEN_BEREICH_SPEICHER);
    } catch {
      // egal
    }
  }, []);
  // Nur auf schmalen Bildschirmen relevant: dort ist entweder die Liste oder
  // ein Bereich zu sehen (app.css, .zv-einstellungen[data-ansicht]).
  const [ansicht, setAnsicht] = useState<"liste" | "bereich">("liste");
  const [stunden, setStunden] = useState<KalenderStundenEinstellungenDto | null>(null);

  useEffect(() => {
    api.stundenKalenderEinstellungen().then(setStunden).catch(() => setStunden(null));
  }, []);

  // "Kalender & Stunden" nur, wer ueberhaupt Stunden buchen darf.
  const kontoBereiche = KONTO_BEREICHE.filter((b) => b.wert !== "kalender-stunden" || stunden?.darfBuchen);
  const aktuell = kontoBereiche.find((b) => b.wert === bereich) ?? KONTO_BEREICHE[0];

  function waehle(b: Bereich) {
    setBereich(b);
    setAnsicht("bereich");
  }

  return (
    <div className="zv-einstellungen" data-ansicht={ansicht}>
      <nav className="zv-einstellungen-menue" aria-label="Bereiche der Einstellungen">
        <div role="group" aria-labelledby="zv-einst-konto">
          <div className="zv-gruppenlabel" id="zv-einst-konto">
            Mein Konto
          </div>
          {kontoBereiche.map((b) => {
            const Icon = b.icon;
            return (
              <button
                key={b.wert}
                type="button"
                className={b.wert === aktuell.wert ? "active" : ""}
                aria-current={b.wert === aktuell.wert ? "page" : undefined}
                onClick={() => waehle(b.wert)}
              >
                <Icon />
                <span>{b.label}</span>
                <IVor className="zv-einstellungen-menue-pfeil" />
              </button>
            );
          })}
        </div>
        {onAdminKonsoleOeffnen && (
          <div className="zv-einstellungen-umzug">
            <p>Erscheinungsbild, Datenschutz, Account-Typen und alle anderen Träger-Einstellungen stehen jetzt in der Admin-Konsole.</p>
            <button type="button" className="zv-btn zv-btn-sekundaer zv-btn-klein" onClick={onAdminKonsoleOeffnen}>
              <IAdminKonsole />
              Admin-Konsole öffnen
            </button>
          </div>
        )}
      </nav>

      <div className="zv-einstellungen-inhalt">
        <button type="button" className="zv-btn zv-btn-sekundaer zv-btn-klein zv-einstellungen-zurueck" onClick={() => setAnsicht("liste")}>
          <IZurueckPfeil />
          Einstellungen
        </button>
        <div className="zv-seiten-kopf zv-einstellungen-kopf">
          <div>
            <h2>{aktuell.label}</h2>
            <p className="zv-sub">{aktuell.beschreibung}</p>
          </div>
          <span className="zv-einstellungen-geltung">
            <IPerson />
            Nur für dich
          </span>
        </div>

        {aktuell.wert === "profil" && <MeinProfil />}
        {aktuell.wert === "darstellung" && (
          <div className="zv-einstellungen-raster">
            <Darstellung
              hoverAusklappen={hoverAusklappen}
              onHoverAusklappenAendern={onHoverAusklappenAendern}
              menuReihenfolge={menuReihenfolge}
              menuVerborgen={menuVerborgen}
              onMenuReihenfolgeAendern={onMenuReihenfolgeAendern}
            />
          </div>
        )}
        {aktuell.wert === "kalender-stunden" && stunden && (
          <div className="zv-einstellungen-raster">
            <KalenderStundenKonto einstellungen={stunden} onGeaendert={setStunden} />
            <KalenderStundenVormerkungen />
          </div>
        )}
        {aktuell.wert === "anmeldung" && (
          <div className="zv-einstellungen-raster">
            <Sicherheit />
          </div>
        )}
      </div>
    </div>
  );
}

function Darstellung({
  hoverAusklappen,
  onHoverAusklappenAendern,
  menuReihenfolge,
  menuVerborgen,
  onMenuReihenfolgeAendern,
}: {
  hoverAusklappen: boolean;
  onHoverAusklappenAendern: (wert: boolean) => void;
  menuReihenfolge: HauptReiter[];
  /** Menuepunkte ohne Recht (z.B. DATEV-Export): auch hier nicht zum Sortieren anbieten. */
  menuVerborgen: ReadonlySet<HauptReiter>;
  onMenuReihenfolgeAendern: (reihenfolge: HauptReiter[]) => void;
}) {
  return (
    <>
      <section className="zv-einstellungen-abschnitt">
        <h3>
          <IDarstellung />
          Design
        </h3>
        <p className="zv-sub">
          Gilt nur für dich, auf diesem Gerät. Wird nicht auf dem Server gespeichert.
        </p>
        <ThemeAuswahl />
      </section>

      <section className="zv-einstellungen-abschnitt">
        <h3>
          <IDarstellung />
          Stil
        </h3>
        <p className="zv-sub">
          Classic ist die bisherige, sachliche Oberfläche. Modern ist weicher: runde, schwebende Flächen und ruhige
          Farben. Gilt nur für dich, auf diesem Gerät.
        </p>
        <DesignAuswahl />
      </section>

      <section className="zv-einstellungen-abschnitt">
        <h3>
          <IEinklappen />
          Menüband
        </h3>
        <p className="zv-sub">
          Gilt nur für dich, auf diesem Gerät. Wirkt nur, solange das Menüband links eingeklappt ist.
        </p>
        <label className="zv-checkbox-zeile">
          <input
            type="checkbox"
            checked={hoverAusklappen}
            onChange={(e) => onHoverAusklappenAendern(e.target.checked)}
          />
          Beim Überfahren mit der Maus automatisch ausklappen
        </label>
      </section>

      <MenuReihenfolge reihenfolge={menuReihenfolge} verborgen={menuVerborgen} onAendern={onMenuReihenfolgeAendern} />
    </>
  );
}

/**
 * Reihenfolge der Hauptmenuepunkte -- frei einstellbar statt fest im Code
 * (siehe navigation.ts). Drag & Drop per nativem HTML5-DnD fuer die Maus;
 * die Auf/Ab-Knoepfe sind dabei kein optischer Fallback, sondern
 * gleichwertig: natives Drag & Drop funktioniert nicht per Tastatur und auf
 * den meisten Touch-Browsern nicht (iOS/Android) -- in einer PWA, die auch
 * auf echten Mobilgeraeten laeuft, waere Drag & Drop allein ein
 * Komplett-Ausschluss fuer Touch- und Tastaturnutzung.
 */
function MenuReihenfolge({
  reihenfolge,
  verborgen,
  onAendern,
}: {
  reihenfolge: HauptReiter[];
  verborgen: ReadonlySet<HauptReiter>;
  onAendern: (reihenfolge: HauptReiter[]) => void;
}) {
  return (
    <section className="zv-einstellungen-abschnitt zv-einstellungen-abschnitt-breit">
      <h3>
        <IAnpassen />
        Reihenfolge der Menüpunkte
      </h3>
      <p className="zv-sub">
        Gilt nur für dich, auf diesem Gerät. Die Reihenfolge gilt innerhalb der Gruppe; zum Verschieben ziehen oder die
        Pfeile nutzen.
      </p>
      <div className="zv-reihenfolge-gruppen">
        {MENUE_GRUPPEN.map((g) => (
          <MenuReihenfolgeGruppe key={g.id} gruppe={g.id} label={g.label} reihenfolge={reihenfolge} verborgen={verborgen} onAendern={onAendern} />
        ))}
      </div>
      <button
        type="button"
        className="zv-btn zv-btn-still zv-btn-klein"
        onClick={() => onAendern(STANDARD_REITER.map((r) => r.wert))}
      >
        <IZuruecksetzen />
        Standardreihenfolge wiederherstellen
      </button>
    </section>
  );
}

function MenuReihenfolgeGruppe({
  gruppe,
  label,
  reihenfolge,
  verborgen,
  onAendern,
}: {
  gruppe: MenueGruppeId;
  label: string;
  reihenfolge: HauptReiter[];
  verborgen: ReadonlySet<HauptReiter>;
  onAendern: (reihenfolge: HauptReiter[]) => void;
}) {
  const eintraege = reiterDerGruppe(reihenfolge, gruppe, verborgen);
  const [ziehtIndex, setZiehtIndex] = useState<number | null>(null);
  const [zielIndex, setZielIndex] = useState<number | null>(null);

  function verschieben(von: number, nach: number) {
    if (von === nach || von < 0 || nach < 0 || von >= eintraege.length || nach >= eintraege.length) return;
    const neu = eintraege.map((r) => r.wert);
    const [stueck] = neu.splice(von, 1);
    neu.splice(nach, 0, stueck);
    onAendern(gruppeNeuOrdnen(reihenfolge, gruppe, neu));
  }

  return (
    <div>
      <h4 className="zv-gruppenlabel">{label}</h4>
      <ul className="zv-reihenfolge-liste" aria-label={`Reihenfolge ${label}`}>
        {eintraege.map((r, i) => (
          <li
            key={r.wert}
            draggable
            className={`zv-reihenfolge-zeile${ziehtIndex === i ? " zv-reihenfolge-zieht" : ""}${
              zielIndex === i && ziehtIndex !== i ? " zv-reihenfolge-ziel" : ""
            }`}
            onDragStart={() => setZiehtIndex(i)}
            onDragOver={(e) => {
              e.preventDefault();
              setZielIndex(i);
            }}
            onDragEnd={() => {
              setZiehtIndex(null);
              setZielIndex(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (ziehtIndex !== null) verschieben(ziehtIndex, i);
              setZiehtIndex(null);
              setZielIndex(null);
            }}
          >
            <span className="zv-reihenfolge-griff" aria-hidden="true">
              <IZiehen />
            </span>
            <r.icon />
            <span className="zv-reihenfolge-label">{r.label}</span>
            <span className="zv-reihenfolge-aktionen">
              <button
                type="button"
                className="zv-icon-btn"
                disabled={i === 0}
                onClick={() => verschieben(i, i - 1)}
                aria-label={`${r.label} nach oben verschieben`}
                title="Nach oben"
              >
                <IVerschiebenHoch />
              </button>
              <button
                type="button"
                className="zv-icon-btn"
                disabled={i === eintraege.length - 1}
                onClick={() => verschieben(i, i + 1)}
                aria-label={`${r.label} nach unten verschieben`}
                title="Nach unten"
              >
                <IVerschiebenRunter />
              </button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

