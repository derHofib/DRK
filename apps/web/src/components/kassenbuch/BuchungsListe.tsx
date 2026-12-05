import { useState } from "react";
import type { KassenbuchungDto } from "@zimmerakte/shared";
import { formatBelegnummer } from "@zimmerakte/shared";
import { AktionsMenue } from "../AktionsMenue";
import {
  IAblehnen,
  IAufklappen,
  IDokument,
  IDrucken,
  IGenehmigen,
  ISpartopf,
  IStornieren,
  ISOffen,
  ISStorniert,
  IUeberweisung,
  IUnterschrift,
  IZuklappen,
  IAnhang,
} from "../icons";
import { formatBetrag } from "../../format";
import { formatMitVorzeichen, nachTagen, sichtbareTeile, tagTitel, teilNummer, zusammenfassen, type KassenbuchEintrag } from "./kassenbuch-logik";

export interface BuchungsAktionen {
  oeffnen: (b: KassenbuchungDto) => void;
  stornoBeantragen: (b: KassenbuchungDto) => void;
  stornoGenehmigen: (b: KassenbuchungDto) => void;
  stornoAblehnen: (b: KassenbuchungDto) => void;
  /** Quittung bzw. Auszahlungsbeleg als PDF (nur erfasste Buchungen). */
  quittung?: (b: KassenbuchungDto) => void;
}

/**
 * Buchungen nach Tagen gruppiert, eine ruhige Zeile je Buchung, Betrag rechts.
 *
 * Warum so und nicht mehr als Tabelle (Kassenbuch-Umbau 03.12.2026,
 * /mnt/project-files/kassenbuch/konzept-kassenbuch.md):
 *  - Die Tabelle war am Handy 958 px breit in 356 px Platz; der Betrag stand
 *    erst nach seitlichem Wischen im Bild. Hier schaltet eine
 *    Container-Abfrage (nicht die Fensterbreite) auf zwei Zeilen um -- so
 *    passt dieselbe Liste auch ins schmale Seitenpanel des Kontos.
 *  - „Storno beantragen“ stand in jeder Zeile als lautestes Element. Jetzt
 *    liegen alle Aktionen im Drei-Punkte-Menue; ein Klick auf die Zeile
 *    oeffnet die Buchung mit allem Weiteren.
 *  - `staende` nur fuer EIN Konto (Person/Haus) -- ein Stand ueber gemischte
 *    Buchungen liest sich wie der Stand der Person in der Zeile.
 */
export function BuchungsListe({
  buchungen,
  bezug,
  staende,
  aktionen,
  ausgewaehltId,
  label,
}: {
  buchungen: KassenbuchungDto[];
  /** Welcher Name in der Zeile steht: Person, Haus oder keiner (Konto einer Person). */
  bezug: "person" | "haus" | "keiner";
  staende?: Map<string, number>;
  aktionen: BuchungsAktionen;
  ausgewaehltId?: string | null;
  label: string;
}) {
  // Sammelbuchungen als EINE Zeile mit aufklappbaren Teilen (Konzept Teil 2).
  const tage = nachTagen(zusammenfassen(buchungen)) as { datum: string; buchungen: KassenbuchEintrag[]; summeCent: number }[];
  const mitStand = staende !== undefined;
  return (
    <div className={`zv-kb-liste${mitStand ? " zv-kb-mit-stand" : ""}${bezug === "keiner" ? " zv-kb-ohne-bezug" : ""}`} role="list" aria-label={label}>
      {tage.map((tag) => (
        <div key={tag.datum} role="listitem" className="zv-kb-tag">
          <div className="zv-kb-tag-kopf">
            <span>
              <strong>{tagTitel(tag.datum)}</strong>
              <span className="zv-kb-tag-anzahl">
                {" "}
                · {tag.buchungen.length} {tag.buchungen.length === 1 ? "Buchung" : "Buchungen"}
              </span>
            </span>
            <span className="zv-mono">{formatMitVorzeichen(tag.summeCent)}</span>
          </div>
          <ul className="zv-kb-zeilen">
            {tag.buchungen.map((b) => (
              <BuchungsZeile
                key={b.id}
                b={b}
                bezug={bezug}
                stand={staende?.get(b.teile.length ? (b.teile.find((t) => t.istSammelKopf)?.id ?? b.id) : b.id) ?? staendeSammel(staende, b)}
                mitStand={mitStand}
                aktionen={aktionen}
                ausgewaehlt={ausgewaehltId === b.id}
              />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Stand nach einer Sammelbuchung = Stand nach ihrem letzten Teil im Topf verfuegbar. */
function staendeSammel(staende: Map<string, number> | undefined, b: KassenbuchEintrag): number | undefined {
  if (!staende || b.teile.length === 0) return undefined;
  let stand: number | undefined;
  for (const t of b.teile) if (staende.has(t.id)) stand = staende.get(t.id);
  return stand;
}

function BuchungsZeile({
  b,
  bezug,
  stand,
  mitStand,
  aktionen,
  ausgewaehlt,
}: {
  b: KassenbuchEintrag;
  bezug: "person" | "haus" | "keiner";
  stand: number | undefined;
  mitStand: boolean;
  aktionen: BuchungsAktionen;
  ausgewaehlt: boolean;
}) {
  const name = bezug === "person" ? b.klientName : bezug === "haus" ? b.standortName : null;
  // HZL-Woche als Teil des Typ-Etiketts statt ein zweites Mal im Zweck.
  const typ = b.istHzl && b.isoWoche ? `${b.typBezeichnung} KW ${b.isoWoche}` : b.typBezeichnung;
  const teilnehmer =
    b.teilnehmer.length === 0 ? null : b.teilnehmer.length === 1 ? b.teilnehmer[0].name : `${b.teilnehmer.length} Teilnehmende`;
  const [offen, setOffen] = useState(false);
  const teile = sichtbareTeile(b);
  const beleg = formatBelegnummer(b.belegnummer);
  const klasse = ["zv-kb-zeile", b.storniert ? "zv-kb-storniert" : "", ausgewaehlt ? "zv-kb-ausgewaehlt" : ""].filter(Boolean).join(" ");
  return (
    <>
    <li className={klasse}>
      <span className="zv-kb-beleg zv-mono">{formatBelegnummer(b.belegnummer)}</span>
      {name !== null && <span className="zv-kb-name">{name ?? "–"}</span>}
      <span className="zv-kb-zweck">
        {/* Der Zweck ist der eigentliche Knopf; per ::after deckt er die ganze
            Zeile ab, das Menue liegt darueber. So gibt es keinen Knopf im
            Knopf, und die Zeile ist trotzdem ueberall anklickbar. */}
        <button type="button" className="zv-kb-oeffnen" onClick={() => aktionen.oeffnen(b)}>
          {b.verwendungszweck || b.typBezeichnung}
        </button>
        {teile.length > 0 ? (
          // Eigener Knopf ueber der Zeilenflaeche (z-index wie das Menue):
          // klappt die Teile auf, statt die Buchung zu oeffnen.
          <button
            type="button"
            className="zv-pill zv-kb-teile-knopf"
            aria-expanded={offen}
            aria-label={`${teile.length} Teile von ${beleg} ${offen ? "zuklappen" : "aufklappen"}`}
            onClick={() => setOffen((o) => !o)}
          >
            {teile.length} Teile
            {offen ? <IZuklappen /> : <IAufklappen />}
          </button>
        ) : (
          <span className="zv-pill zv-kb-typ">{typ}</span>
        )}
        {b.zahlungsweg === "ueberweisung" && (
          <span className="zv-pill zv-pill-info">
            <IUeberweisung />
            Überweisung
          </span>
        )}
        {b.topf === "angespart" && b.herkunft !== "startwert" && (
          <span className="zv-pill zv-pill-info">
            <ISpartopf />
            Aus Erspartem
          </span>
        )}
        {b.herkunft === "startwert" && <span className="zv-pill">Startwert{b.topf === "angespart" ? " angespart" : ""}</span>}
        {b.herkunft === "import" && (
          <span className="zv-pill" title={b.importDatei ? `${b.importDatei}, Zeile ${b.importZeile}` : undefined}>
            Import
          </span>
        )}
        {b.storniert && (
          <span className="zv-pill zv-pill-vergeben">
            <ISStorniert />
            Storniert
          </span>
        )}
        {!b.storniert && b.offenerStornoantrag && (
          <span className="zv-pill zv-pill-achtung">
            <ISOffen />
            Storno beantragt
          </span>
        )}
      </span>
      <span className="zv-kb-meta">
        {b.hatUnterschrift && <IUnterschrift aria-label="unterschrieben" />}
        {b.belegAnzahl > 0 && <IAnhang aria-label={`${b.belegAnzahl} ${b.belegAnzahl === 1 ? "Beleg" : "Belege"}`} />}
        {b.belegNoetig && b.belegAnzahl === 0 && !b.storniert && <span className="zv-pill zv-pill-achtung zv-kb-beleg-fehlt">Beleg fehlt</span>}
        {[b.gebuchtVonName, teilnehmer].filter(Boolean).join(" · ") || "–"}
      </span>
      <span className={`zv-kb-betrag zv-mono${b.betragCent > 0 ? " zv-kb-einnahme" : ""}`}>{formatMitVorzeichen(b.betragCent)}</span>
      {mitStand && <span className="zv-kb-stand zv-mono">{stand === undefined ? "–" : `Stand ${formatBetrag(stand)}`}</span>}
      <span className="zv-kb-menue">
        <AktionsMenue label={`Aktionen zu ${formatBelegnummer(b.belegnummer)}`}>
          <button type="button" role="menuitem" onClick={() => aktionen.oeffnen(b)}>
            {b.hatUnterschrift ? <IUnterschrift /> : <IDokument />}
            {b.hatUnterschrift ? "Details und Unterschrift" : "Details"}
          </button>
          {aktionen.quittung && b.herkunft === "erfasst" && (
            <button type="button" role="menuitem" onClick={() => aktionen.quittung?.(b)}>
              <IDrucken />
              {b.zahlungsweg === "ueberweisung" ? "Auszahlungsbeleg (PDF)" : "Quittung (PDF)"}
            </button>
          )}
          {!b.storniert && !b.offenerStornoantrag && (
            <button type="button" role="menuitem" onClick={() => aktionen.stornoBeantragen(b)}>
              <IStornieren />
              Storno beantragen
            </button>
          )}
          {b.offenerStornoantrag && b.darfStornoEntscheiden && (
            <>
              <button type="button" role="menuitem" onClick={() => aktionen.stornoGenehmigen(b)}>
                <IGenehmigen />
                Storno genehmigen
              </button>
              <button type="button" role="menuitem" onClick={() => aktionen.stornoAblehnen(b)}>
                <IAblehnen />
                Storno ablehnen
              </button>
            </>
          )}
        </AktionsMenue>
      </span>
    </li>
    {offen &&
      teile.map((t) => (
        <li key={t.id} className={`zv-kb-teilzeile${b.storniert ? " zv-kb-storniert" : ""}`}>
          <span className="zv-kb-beleg zv-mono">{teilNummer(beleg, t.sammelPos)}</span>
          <span className="zv-kb-zweck">
            <span>{t.verwendungszweck || t.typBezeichnung}</span>
            <span className="zv-pill zv-kb-typ">{t.istHzl && t.isoWoche ? `${t.typBezeichnung} KW ${t.isoWoche}` : t.typBezeichnung}</span>
            {t.zahlungsweg === "umbuchung" && (
              <span className="zv-pill zv-pill-info">
                <ISpartopf />
                Umbuchung in den Spartopf
              </span>
            )}
          </span>
          <span className={`zv-kb-betrag zv-mono${t.betragCent > 0 ? " zv-kb-einnahme" : ""}`}>{formatMitVorzeichen(t.betragCent)}</span>
        </li>
      ))}
    </>
  );
}
