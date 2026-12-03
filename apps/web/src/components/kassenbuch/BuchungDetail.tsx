import { ReactNode, useCallback, useEffect, useState } from "react";
import type { KassenbuchungDto, KassenbuchungVerlaufDto } from "@zimmerakte/shared";
import { formatBelegnummer } from "@zimmerakte/shared";
import { api } from "../../api/client";
import { GrundAbfrage } from "../GrundAbfrage";
import { Seitenpanel } from "../Seitenpanel";
import { IAblehnen, IFehler, IGenehmigen, ISOffen, ISStorniert, IStornieren, IUebertragen } from "../icons";
import { formatDatum } from "../../format";
import type { BuchungsAktionen } from "./BuchungsListe";
import { formatMitVorzeichen, tagTitel } from "./kassenbuch-logik";

const MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const monatName = (jjjjmm: string) => `${MONATE[Number(jjjjmm.slice(5, 7)) - 1]} ${jjjjmm.slice(0, 4)}`;
const zeitpunkt = (iso: string) =>
  new Date(iso).toLocaleString("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

/**
 * Storno-Dialoge und Detail-Panel einer Buchung an EINER Stelle -- Kassenbuch
 * und Konto in der Akte zeigen dieselben Buchungen und sollen sich gleich
 * verhalten. `onGeaendert` laedt die aufrufende Liste nach.
 */
export function useBuchungsAktionen(onGeaendert: () => void, setFehler: (f: string | null) => void): {
  aktionen: BuchungsAktionen;
  ausgewaehltId: string | null;
  dialoge: ReactNode;
} {
  const [detail, setDetail] = useState<KassenbuchungDto | null>(null);
  const [stornoFuer, setStornoFuer] = useState<KassenbuchungDto | null>(null);
  const [ablehnenFuer, setAblehnenFuer] = useState<KassenbuchungDto | null>(null);

  const nachAenderung = useCallback(
    (neu: KassenbuchungDto) => {
      // Das offene Panel zeigt sofort den neuen Zustand, nicht erst nach dem Nachladen.
      setDetail((d) => (d && d.id === neu.id ? neu : d));
      onGeaendert();
    },
    [onGeaendert]
  );

  async function entscheiden(b: KassenbuchungDto, entscheidung: "genehmigt" | "abgelehnt", grund?: string) {
    if (!b.offenerStornoantrag) return;
    try {
      setFehler(null);
      nachAenderung(await api.kassenbuchungStornoEntscheiden(b.offenerStornoantrag.id, entscheidung, grund));
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Der Storno-Antrag konnte nicht entschieden werden.");
    }
  }

  const aktionen: BuchungsAktionen = {
    oeffnen: setDetail,
    stornoBeantragen: setStornoFuer,
    stornoGenehmigen: (b) => void entscheiden(b, "genehmigt"),
    stornoAblehnen: setAblehnenFuer,
  };

  const dialoge = (
    <>
      <Seitenpanel offen={detail !== null} onSchliessen={() => setDetail(null)} label="Buchung">
        {detail && <BuchungDetail key={detail.id} buchung={detail} aktionen={aktionen} />}
      </Seitenpanel>
      {stornoFuer && (
        <GrundAbfrage
          titel="Storno beantragen"
          label={`Grund für den Storno-Antrag zu ${formatBelegnummer(stornoFuer.belegnummer)} „${stornoFuer.verwendungszweck}“`}
          bestaetigenText="Storno beantragen"
          onAbbrechen={() => setStornoFuer(null)}
          onBestaetigen={async (grund) => {
            const b = stornoFuer;
            setStornoFuer(null);
            try {
              setFehler(null);
              nachAenderung(await api.kassenbuchungStornoBeantragen(b.id, grund));
            } catch (err) {
              setFehler(err instanceof Error ? err.message : "Der Storno-Antrag konnte nicht gestellt werden.");
            }
          }}
        />
      )}
      {ablehnenFuer && (
        <GrundAbfrage
          titel="Storno-Antrag ablehnen"
          label="Grund für die Ablehnung"
          bestaetigenText="Ablehnen"
          onAbbrechen={() => setAblehnenFuer(null)}
          onBestaetigen={(grund) => {
            const b = ablehnenFuer;
            setAblehnenFuer(null);
            void entscheiden(b, "abgelehnt", grund);
          }}
        />
      )}
    </>
  );
  return { aktionen, ausgewaehltId: detail?.id ?? null, dialoge };
}

/**
 * Alles zu einer Buchung, was frueher in der Zeile verstreut oder hinter
 * Klicks lag: Storno-Antrag samt Entscheidung, Unterschrift, DATEV-Status
 * und Verlauf. Nur lesend -- eine Buchung ist unveraenderlich (Regel 5),
 * die einzige Handlung ist der Storno.
 */
export function BuchungDetail({ buchung: b, aktionen }: { buchung: KassenbuchungDto; aktionen: BuchungsAktionen }) {
  const [verlauf, setVerlauf] = useState<KassenbuchungVerlaufDto | null>(null);
  const [bild, setBild] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  // Aenderungen (Antrag gestellt/entschieden) kommen als neues `b` herein --
  // dann auch den Verlauf neu holen.
  const zustand = `${b.storniert}-${b.offenerStornoantrag?.id ?? ""}`;

  useEffect(() => {
    api.kassenbuchungVerlauf(b.id).then(setVerlauf).catch((err) => setFehler(err.message));
  }, [b.id, zustand]);

  // Blob-URL wieder freigeben, sonst haelt der Browser das Bild im Speicher.
  useEffect(() => {
    if (!b.hatUnterschrift) return;
    let url: string | null = null;
    let aktiv = true;
    api
      .unterschriftBildUrl(b.id)
      .then((u) => {
        url = u;
        if (aktiv) setBild(u);
        else URL.revokeObjectURL(u);
      })
      .catch(() => setBild(null));
    return () => {
      aktiv = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [b.id, b.hatUnterschrift]);

  const bezug = b.klientName ?? b.standortName ?? "–";
  const typ = b.istHzl && b.isoWoche ? `${b.typBezeichnung} · KW ${b.isoWoche}/${b.isoJahr}` : b.typBezeichnung;
  const datevBuchung = verlauf?.datev.find((d) => d.art === "buchung");
  const datevStorno = verlauf?.datev.find((d) => d.art === "storno");

  const ereignisse: { zeit: string; text: string; achtung?: boolean }[] = [];
  if (verlauf) {
    ereignisse.push({ zeit: verlauf.erstelltAm, text: `Gebucht von ${b.gebuchtVonName ?? "unbekannt"}${b.hatUnterschrift ? ", unterschrieben" : ""}` });
    for (const d of verlauf.datev) {
      ereignisse.push({
        zeit: d.erstelltAm,
        text: `${d.art === "storno" ? "Storno an DATEV" : "An DATEV"} übergeben (${d.exportArt === "nachtrag" ? `Nachtrag ${d.nachtragNr} zu ` : "Export "}${monatName(d.monat)})`,
      });
    }
    for (const a of verlauf.stornoantraege) {
      ereignisse.push({ zeit: a.beantragtAm, text: `Storno beantragt von ${a.beantragtVonName ?? "unbekannt"}: „${a.grund}“`, achtung: a.status === "beantragt" });
      if (a.entschiedenAm) {
        ereignisse.push({
          zeit: a.entschiedenAm,
          text:
            a.status === "genehmigt"
              ? `Storno genehmigt von ${a.entschiedenVonName ?? "unbekannt"}`
              : `Storno abgelehnt von ${a.entschiedenVonName ?? "unbekannt"}: „${a.ablehnungGrund ?? ""}“`,
        });
      }
    }
    ereignisse.sort((x, y) => x.zeit.localeCompare(y.zeit));
  }

  return (
    <div className="zv-kb-detail">
      <p className="zv-kontextzeile">
        Beleg {formatBelegnummer(b.belegnummer)} · {typ}
      </p>
      <h2 className="zv-kb-detail-titel">{b.verwendungszweck || b.typBezeichnung}</h2>
      <div className="zv-kb-detail-betrag">
        <span className={`zv-mono${b.betragCent > 0 ? " zv-kb-einnahme" : ""}${b.storniert ? " zv-kb-durchgestrichen" : ""}`}>
          {formatMitVorzeichen(b.betragCent)}
        </span>
        {b.storniert ? (
          <span className="zv-pill zv-pill-vergeben">
            <ISStorniert />
            Storniert
          </span>
        ) : b.offenerStornoantrag ? (
          <span className="zv-pill zv-pill-achtung">
            <ISOffen />
            Storno beantragt
          </span>
        ) : null}
      </div>

      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler">
          <IFehler />
          {fehler}
        </div>
      )}

      {!b.storniert && b.offenerStornoantrag && (
        <div className="zv-kb-box zv-kb-box-achtung">
          <p>
            <strong>{b.offenerStornoantrag.beantragtVonName} beantragt Storno</strong>
            <br />„{b.offenerStornoantrag.grund}“ · {zeitpunkt(b.offenerStornoantrag.beantragtAm)}
          </p>
          {b.darfStornoEntscheiden ? (
            <div className="zv-kb-knoepfe">
              <button type="button" className="zv-btn zv-btn-klein" onClick={() => aktionen.stornoGenehmigen(b)}>
                <IGenehmigen />
                Genehmigen
              </button>
              <button type="button" className="zv-btn zv-btn-sekundaer zv-btn-klein" onClick={() => aktionen.stornoAblehnen(b)}>
                <IAblehnen />
                Ablehnen …
              </button>
            </div>
          ) : (
            <p className="zv-kb-klein">
              Entscheiden darf eine Leitung, die diese Buchung nicht selbst erfasst hat (Vier-Augen-Prinzip).
            </p>
          )}
        </div>
      )}

      <dl className="zv-kb-felder">
        <dt>{b.klientId ? "Für" : "Hauskasse"}</dt>
        <dd>{bezug}</dd>
        <dt>Datum</dt>
        <dd>{tagTitel(b.datum)}</dd>
        <dt>Gebucht von</dt>
        <dd>
          {b.gebuchtVonName ?? "–"}
          {verlauf && <span className="zv-kb-klein"> · {zeitpunkt(verlauf.erstelltAm)}</span>}
        </dd>
        {b.teilnehmer.length > 0 && (
          <>
            <dt>Teilnehmende</dt>
            <dd>{b.teilnehmer.map((t) => t.name).join(", ")}</dd>
          </>
        )}
        {b.storniert && (
          <>
            <dt>Storniert</dt>
            <dd>
              {b.stornoGrund}
              {verlauf?.storniertAm && (
                <span className="zv-kb-klein">
                  {" "}
                  · {verlauf.storniertVonName}, {formatDatum(verlauf.storniertAm.slice(0, 10))}
                </span>
              )}
            </dd>
          </>
        )}
      </dl>

      {b.hatUnterschrift && (
        <>
          <h3 className="zv-kb-abschnitt">Empfangsbestätigung</h3>
          <div className="zv-kb-unterschrift">{bild ? <img src={bild} alt={`Unterschrift zu ${formatBelegnummer(b.belegnummer)}`} /> : "Lädt …"}</div>
        </>
      )}

      {datevBuchung && (
        <>
          <h3 className="zv-kb-abschnitt">DATEV</h3>
          <div className="zv-kb-box zv-kb-box-info">
            <IUebertragen />
            <p>
              <strong>
                Mit {monatName(datevBuchung.monat)} übergeben am {formatDatum(datevBuchung.erstelltAm.slice(0, 10))}
              </strong>
              <br />
              {datevStorno
                ? `Der Storno ging am ${formatDatum(datevStorno.erstelltAm.slice(0, 10))} als Gegenbuchung hinterher.`
                : b.storniert
                  ? "Der Storno geht mit dem nächsten Export als Nachtrag an die Kanzlei."
                  : "Wird die Buchung storniert, geht die Gegenbuchung mit dem nächsten Export als Nachtrag an die Kanzlei."}
            </p>
          </div>
        </>
      )}

      {ereignisse.length > 0 && (
        <>
          <h3 className="zv-kb-abschnitt">Verlauf</h3>
          <ol className="zv-kb-verlauf">
            {ereignisse.map((e, i) => (
              <li key={i} className={e.achtung ? "zv-kb-verlauf-achtung" : undefined}>
                <span className="zv-kb-klein">{zeitpunkt(e.zeit)}</span> {e.text}
              </li>
            ))}
          </ol>
        </>
      )}

      {!b.storniert && !b.offenerStornoantrag && (
        <div className="zv-kb-knoepfe">
          <button type="button" className="zv-btn zv-btn-sekundaer" onClick={() => aktionen.stornoBeantragen(b)}>
            <IStornieren />
            Storno beantragen
          </button>
        </div>
      )}
      <p className="zv-kb-klein">Buchungen sind unveränderlich. Korrekturen nur per Storno.</p>
    </div>
  );
}
