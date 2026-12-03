import type { KassenbuchungDto } from "@zimmerakte/shared";
import { formatBelegnummer } from "@zimmerakte/shared";
import { AktionsMenue } from "../AktionsMenue";
import { IAblehnen, IDokument, IGenehmigen, IStornieren, ISOffen, ISStorniert, IUnterschrift } from "../icons";
import { formatBetrag } from "../../format";
import { formatMitVorzeichen, nachTagen, tagTitel } from "./kassenbuch-logik";

export interface BuchungsAktionen {
  oeffnen: (b: KassenbuchungDto) => void;
  stornoBeantragen: (b: KassenbuchungDto) => void;
  stornoGenehmigen: (b: KassenbuchungDto) => void;
  stornoAblehnen: (b: KassenbuchungDto) => void;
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
  const tage = nachTagen(buchungen);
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
                stand={staende?.get(b.id)}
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

function BuchungsZeile({
  b,
  bezug,
  stand,
  mitStand,
  aktionen,
  ausgewaehlt,
}: {
  b: KassenbuchungDto;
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
  const klasse = ["zv-kb-zeile", b.storniert ? "zv-kb-storniert" : "", ausgewaehlt ? "zv-kb-ausgewaehlt" : ""].filter(Boolean).join(" ");
  return (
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
        <span className="zv-pill zv-kb-typ">{typ}</span>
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
  );
}
