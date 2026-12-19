import { DragEvent, KeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { ORG_UNIT_TYP_LABEL, type OrganigrammKachelFeld } from "@zimmerakte/shared";
import {
  IAufklappen,
  IBereichTeam,
  INeu,
  IPosition,
  IStabsstelle,
  ITraeger,
  IVerknuepft,
  IVerschiebenLinks,
  IVerschiebenRechts,
  IZiehen,
  IZuklappen,
} from "../../components/icons";
import { Profilbild } from "../../components/Profilbild";
import { initialen } from "../../format";
import { personFarbStil } from "../../personFarbe";
import {
  BOX_BREITE,
  type Knoten,
  PLATZKARTEN_LUECKE,
  besetzteNamen,
  datumAnzeige,
  istZiehbar,
  kartenEinheitId,
  knotenHoehe,
  platzkarten,
  positionsStatus,
} from "./baum";

/** Was eine Kachel ueber die Person zeigen kann, die nicht im PositionDto steht. */
export interface PersonAngaben {
  email: string;
  bildVersion: string | null;
  farbIndex: number;
}

/**
 * Anordnen-Modus (Wunsch Dennis, 19.12.2026): die Karte laesst sich mit der
 * Maus im Raster verschieben und, wenn sie den Fokus hat, mit den
 * Pfeiltasten -- die Tastatur ist der gleichwertige zweite Weg, wie beim
 * Umhaengen ("Verschieben nach…"). Waehrend des Anordnens gibt es kein
 * Umhaengen und kein Seitenpanel: ein Zug soll nur den Platz aendern, nie
 * versehentlich die Struktur.
 */
export interface AnordnenSteuerung {
  zieht: boolean;
  onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onPfeil: (richtung: "links" | "rechts" | "hoch" | "runter") => void;
}

const PFEILE: Record<string, "links" | "rechts" | "hoch" | "runter"> = {
  ArrowLeft: "links",
  ArrowRight: "rechts",
  ArrowUp: "hoch",
  ArrowDown: "runter",
};

export function KnotenBox({
  knoten,
  links,
  oben,
  karte,
  felder,
  personen,
  orgUnitNamen,
  accountTypNamen,
  ausgewaehlt,
  onOeffnen,
  ziehtGerade,
  istZielMoeglich,
  istZielAktuell,
  einfuegeAn,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onKollabierenUmschalten,
  onPositionDarunter,
  anordnen,
}: {
  knoten: Knoten;
  links: number;
  oben: number;
  /** Hoehe EINER Karte (kartenHoehe() aus den gewaehlten Angaben). */
  karte: number;
  felder: ReadonlySet<OrganigrammKachelFeld>;
  personen: Map<string, PersonAngaben>;
  orgUnitNamen: Map<string, string>;
  accountTypNamen: Map<string, string>;
  ausgewaehlt: boolean;
  onOeffnen: () => void;
  ziehtGerade: boolean;
  istZielMoeglich: boolean;
  istZielAktuell: boolean;
  einfuegeAn: "vor" | "nach" | null;
  onDragStart: () => void;
  onDragOver: (e: DragEvent<HTMLDivElement>) => void;
  onDrop: (e: DragEvent<HTMLDivElement>) => void;
  onDragEnd: () => void;
  onKollabierenUmschalten: (() => void) | null;
  /** Nur mit organigramm.bearbeiten (OrganigrammAnsichtDto.darfBearbeiten) gesetzt. */
  onPositionDarunter: (() => void) | null;
  anordnen: AnordnenSteuerung | null;
}) {
  const hoehe = knotenHoehe(knoten, karte);
  const stil = { left: links, top: oben, width: BOX_BREITE, height: hoehe };
  const ziehbar = !anordnen && istZiehbar(knoten);
  // Knoten sind div[role=button], kein <button> -- der Ein-/Ausklapp-Knopf
  // steckt als echtes <button> darin, und zwei verschachtelte <button>
  // sind ungueltiges HTML (React warnt: validateDOMNesting). Deshalb hier
  // die Tastatur-Aktivierung manuell nachgebaut.
  function beiKnotenTaste(e: KeyboardEvent<HTMLDivElement>) {
    if (anordnen) {
      const richtung = PFEILE[e.key];
      if (richtung) {
        e.preventDefault();
        anordnen.onPfeil(richtung);
      }
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onOeffnen();
    }
  }
  const zugsKlassen = `${ziehtGerade ? " zv-organigramm-knoten-zieht" : ""}${
    istZielMoeglich ? " zv-organigramm-knoten-ziel-moeglich" : ""
  }${istZielAktuell ? " zv-organigramm-knoten-ziel-aktuell" : ""}${
    einfuegeAn ? ` zv-organigramm-knoten-einfuegen-${einfuegeAn}` : ""
  }${anordnen ? " zv-organigramm-knoten-anordnen" : ""}`;
  const ziehGriff = (ziehbar || anordnen) && (
    <span className="zv-organigramm-knoten-griff" aria-hidden="true">
      <IZiehen />
    </span>
  );
  const kollabierenKnopf = !anordnen && onKollabierenUmschalten && (
    <button
      type="button"
      className="zv-organigramm-knoten-kollabieren"
      onClick={(e) => {
        e.stopPropagation();
        onKollabierenUmschalten();
      }}
      aria-label={knoten.versteckteNachkommen ? "Teilbaum einblenden" : "Teilbaum ausblenden"}
      title={knoten.versteckteNachkommen ? "Teilbaum einblenden" : "Teilbaum ausblenden"}
    >
      {knoten.versteckteNachkommen ? <IAufklappen /> : <IZuklappen />}
    </button>
  );
  const verstecktHinweis = knoten.versteckteNachkommen ? (
    <span className="zv-pill zv-pill-neutral zv-organigramm-knoten-versteckt">+{knoten.versteckteNachkommen}</span>
  ) : null;
  const beiKlick = anordnen ? undefined : onOeffnen;

  if (knoten.art === "einheit") {
    const u = knoten.einheit!;
    const Icon = u.typ === "traeger" || u.typ === "einrichtung" ? ITraeger : IBereichTeam;
    return (
      <div
        role="button"
        tabIndex={0}
        style={stil}
        draggable={ziehbar}
        onClick={beiKlick}
        onKeyDown={beiKnotenTaste}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onDragEnd={onDragEnd}
        className={`zv-organigramm-knoten zv-organigramm-knoten-einheit${u.aktiv ? "" : " zv-organigramm-knoten-inaktiv"}${ausgewaehlt ? " zv-organigramm-knoten-aktiv" : ""}${zugsKlassen}`}
      >
        {ziehGriff}
        {kollabierenKnopf}
        <div className="zv-organigramm-knoten-kopf">
          <Icon />
          <span className="zv-organigramm-knoten-titel">{u.name}</span>
        </div>
        <span className="zv-organigramm-knoten-sub">
          {ORG_UNIT_TYP_LABEL[u.typ]}
          {!u.aktiv && " · inaktiv"}
        </span>
        {verstecktHinweis}
      </div>
    );
  }

  const p = knoten.position!;
  const status = positionsStatus(p);
  const { ausgeblendet: namenAusgeblendet } = besetzteNamen(p);
  const Icon = p.typ === "stabsstelle" ? IStabsstelle : IPosition;
  const einheitName = orgUnitNamen.get(kartenEinheitId(knoten) ?? "") ?? null;
  // Eine Karte je Mitarbeiter (Live-Rueckmeldung): mindestens eine
  // Platzkarte ("Vakant"/"Geplant"), sonst eine je besetztem Platz --
  // gestapelt, siehe knotenHoehe()/platzkarten(). Personenangaben (Bild,
  // Seit, E-Mail) nur, wo der Server den Namen geliefert hat: ohne
  // organigramm.personendaten-sehen bleibt die Karte namenlos, dann darf
  // sie auch kein Foto und keine Adresse verraten.
  const anzahlKarten = platzkarten(knoten);
  const plaetze = Array.from({ length: anzahlKarten }, (_, i) => p.besetztMit[i] ?? null);

  return (
    <div
      className={`zv-organigramm-platz${anordnen ? " zv-organigramm-platz-anordnen" : ""}${anordnen?.zieht ? " zv-organigramm-platz-zieht" : ""}`}
      style={stil}
      onPointerDown={anordnen?.onPointerDown}
    >
      {plaetze.map((b, i) => {
        const name = b?.benutzerName ?? null;
        const person = name && b?.benutzerId ? personen.get(b.benutzerId) ?? null : null;
        return (
          <div
            key={b?.besetzungId ?? `leer-${i}`}
            role="button"
            tabIndex={anordnen && i > 0 ? -1 : 0}
            aria-label={anordnen ? `${p.titel}${name ? `, ${name}` : ""} -- mit den Pfeiltasten verschieben` : undefined}
            style={{ position: "absolute", top: i * (karte + PLATZKARTEN_LUECKE), left: 0, width: BOX_BREITE, height: karte }}
            draggable={ziehbar}
            onClick={beiKlick}
            onKeyDown={beiKnotenTaste}
            onDragStart={onDragStart}
            onDragOver={onDragOver}
            onDrop={onDrop}
            onDragEnd={onDragEnd}
            className={`zv-organigramm-knoten zv-organigramm-knoten-position${
              p.typ === "stabsstelle" ? " zv-organigramm-knoten-stabsstelle" : ""
            }${!p.aktiv ? " zv-organigramm-knoten-inaktiv" : ""}${ausgewaehlt ? " zv-organigramm-knoten-aktiv" : ""}${zugsKlassen}`}
          >
            {i === 0 && ziehGriff}
            {i === 0 && kollabierenKnopf}
            <div className="zv-organigramm-knoten-kopf">
              <Icon />
              <span className="zv-organigramm-knoten-titel">{p.titel}</span>
              {knoten.istWeitereZuordnung && (
                <span title="Weitere Organisationseinheit derselben Position" aria-hidden="true">
                  <IVerknuepft />
                </span>
              )}
            </div>
            {felder.has("accountTyp") && (
              <span className="zv-organigramm-knoten-sub">
                {accountTypNamen.get(p.accountTypId) ?? "?"}
                {p.typ === "stabsstelle" && " · Stabsstelle"}
                {!p.aktiv && " · inaktiv"}
              </span>
            )}
            {felder.has("status") && <span className={`zv-pill ${status.klasse}`}>{status.label}</span>}
            {felder.has("bild") ? (
              <span className="zv-organigramm-knoten-person">
                {name && b?.benutzerId ? (
                  <Profilbild
                    art="benutzer"
                    id={b.benutzerId}
                    version={person?.bildVersion}
                    className="zv-organigramm-knoten-bild"
                    style={person ? personFarbStil(person.farbIndex) : undefined}
                  >
                    {initialen(name)}
                  </Profilbild>
                ) : (
                  <span className="zv-organigramm-knoten-bild zv-organigramm-knoten-bild-leer" aria-hidden="true" />
                )}
                {felder.has("name") && <PersonName name={name} ausgeblendet={namenAusgeblendet} vakant={!b} statusSichtbar={felder.has("status")} />}
              </span>
            ) : (
              felder.has("name") && <PersonName name={name} ausgeblendet={namenAusgeblendet} vakant={!b} statusSichtbar={felder.has("status")} />
            )}
            {felder.has("einheit") && <span className="zv-organigramm-knoten-sub">{einheitName ?? "–"}</span>}
            {felder.has("seit") && (
              <span className="zv-organigramm-knoten-sub">{b && name ? `seit ${datumAnzeige(b.gueltigAb)}` : "–"}</span>
            )}
            {felder.has("email") && <span className="zv-organigramm-knoten-sub">{person?.email ?? "–"}</span>}
            {i === 0 && verstecktHinweis}
          </div>
        );
      })}
      {onPositionDarunter && !anordnen && !knoten.istWeitereZuordnung && (
        <button
          type="button"
          className="zv-organigramm-darunter"
          onClick={(e) => {
            e.stopPropagation();
            onPositionDarunter();
          }}
          aria-label={`Position unter „${p.titel}“ anlegen`}
          title="Position darunter anlegen"
        >
          <INeu />
        </button>
      )}
    </div>
  );
}

/** Namenszeile: leer bei Vakanz (der Status sagt das schon), Hinweis ohne Leserecht. */
function PersonName({
  name,
  ausgeblendet,
  vakant,
  statusSichtbar,
}: {
  name: string | null;
  ausgeblendet: boolean;
  vakant: boolean;
  statusSichtbar: boolean;
}) {
  if (name) return <span className="zv-organigramm-knoten-namen">{name}</span>;
  if (ausgeblendet && !vakant) return <span className="zv-organigramm-knoten-namen">Name ausgeblendet</span>;
  if (vakant && !statusSichtbar) return <span className="zv-organigramm-knoten-namen">Nicht besetzt</span>;
  return null;
}

export function Verbindungen({
  knoten,
  orte,
  karte,
}: {
  knoten: Knoten[];
  /** Linke obere Ecke jeder Karte in Leinwand-Pixeln. */
  orte: Map<string, { links: number; oben: number }>;
  karte: number;
}) {
  const pfade: string[] = [];
  const mitte = BOX_BREITE / 2;
  for (const k of knoten) {
    const von = orte.get(k.schluessel);
    if (!von) continue;
    const px = von.links + mitte;
    const py = von.oben + knotenHoehe(k, karte);
    for (const kind of k.kinder) {
      const nach = orte.get(kind.schluessel);
      if (!nach) continue;
      const cx = nach.links + mitte;
      const cy = nach.oben;
      // Frei angeordnet kann ein Kind neben oder ueber der Leitung stehen;
      // dann knickt die Linie knapp unter der Leitung ab, statt durch sie
      // hindurch nach oben zu laufen.
      const midY = cy > py ? py + (cy - py) / 2 : py + 12;
      pfade.push(`M ${px} ${py} V ${midY} H ${cx} V ${cy}`);
    }
  }
  return (
    <svg className="zv-organigramm-verbindungen">
      {pfade.map((d, i) => (
        <path key={i} d={d} className="zv-organigramm-linie" />
      ))}
    </svg>
  );
}

export interface GeschwisterInfo {
  eltern: Knoten;
  liste: Knoten[];
  index: number;
}

/**
 * "Nach links/rechts"-Knöpfe -- Tastatur-/Klick-Alternative zum Drag für
 * die Geschwister-Reihenfolge (Live-Rückmeldung: "ich möchte sie selbst
 * sortieren können"), gleiches Prinzip wie die Auf/Ab-Knöpfe in
 * Einstellungen.tsx::MenuReihenfolge -- nur horizontal, weil Geschwister
 * im Organigramm nebeneinander stehen, nicht untereinander. Erscheint nur,
 * wenn es überhaupt mehr als ein Geschwister gibt.
 */
export function GeschwisterButtons({
  geschwister,
  aufVerschieben,
}: {
  geschwister: GeschwisterInfo | null;
  aufVerschieben: (richtung: "links" | "rechts") => Promise<void>;
}) {
  if (!geschwister || geschwister.liste.length < 2) return null;
  return (
    <>
      <button
        className="zv-btn zv-btn-still"
        type="button"
        onClick={() => aufVerschieben("links")}
        disabled={geschwister.index === 0}
        aria-label="In der Reihenfolge nach links verschieben"
        title="Nach links"
      >
        <IVerschiebenLinks />
      </button>
      <button
        className="zv-btn zv-btn-still"
        type="button"
        onClick={() => aufVerschieben("rechts")}
        disabled={geschwister.index === geschwister.liste.length - 1}
        aria-label="In der Reihenfolge nach rechts verschieben"
        title="Nach rechts"
      >
        <IVerschiebenRechts />
      </button>
    </>
  );
}
