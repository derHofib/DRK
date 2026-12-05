import { FormEvent, useCallback, useEffect, useState } from "react";
import type { KassenbuchungTypDto, KassenbuchVorgabeDto, SpartopfAntragDto } from "@zimmerakte/shared";
import { api } from "../../api/client";
import { GrundAbfrage } from "../GrundAbfrage";
import { Modal } from "../Modal";
import { SignaturePad } from "../SignaturePad";
import { IAblehnen, IBestaetigen, IFehler, IGenehmigen, ISOffen, ISpartopf, IUeberweisung, IAuszahlen } from "../icons";
import { formatBetrag, formatDatum, heuteBerlin } from "../../format";
import { centAusEingabe } from "./kassenbuch-logik";

const STATUS_TEXT: Record<SpartopfAntragDto["status"], string> = {
  beantragt: "wartet auf Freigabe",
  freigegeben: "freigegeben, noch nicht ausgezahlt",
  abgelehnt: "abgelehnt",
  ausgezahlt: "ausgezahlt",
};

type Dialog = { art: "neu" } | { art: "auszahlen"; antrag: SpartopfAntragDto };

/**
 * Spartopf einer Person (Konzept Teil 4, 05.12.2026): Spargeld bleibt auf dem
 * Traegerkonto, die Person laesst sich davon Anschaffungen auszahlen.
 *
 * Ablauf mit Freigabe (Vorgabe, Einstellungen → Kassenbuch): beantragen →
 * Leitung gibt frei (nicht die beantragende Person, Vier-Augen wie beim
 * Storno, in der DB per CHECK) → auszahlen mit Unterschrift bei bar. Ohne
 * Freigabe wird direkt gebucht. Der Server prueft beides noch einmal und
 * laesst den Topf nie unter null fallen (Trigger, Migration 0094) -- die
 * Pruefung hier ist nur, damit niemand erst nach der Unterschrift scheitert.
 *
 * Bewusst ohne Offline-Warteschlange: eine Freigabe laesst sich offline
 * nicht pruefen, und eine abgelehnte Buchung nach der Unterschrift waere
 * schlimmer als „gerade keine Verbindung“.
 */
export function SpartopfBereich({
  klientId,
  angespartCent,
  aktualisierung,
  onGebucht,
}: {
  klientId: string;
  angespartCent: number;
  aktualisierung: number;
  onGebucht: () => void;
}) {
  const [antraege, setAntraege] = useState<SpartopfAntragDto[]>([]);
  const [vorgabe, setVorgabe] = useState<KassenbuchVorgabeDto | null>(null);
  const [typ, setTyp] = useState<KassenbuchungTypDto | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [ablehnen, setAblehnen] = useState<SpartopfAntragDto | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  const laden = useCallback(() => {
    api.kassenbuchSpartopfAntraege(klientId).then(setAntraege).catch(() => setAntraege([]));
    api.kassenbuchVorgabe(klientId).then(setVorgabe).catch(() => setVorgabe(null));
  }, [klientId]);
  useEffect(laden, [laden, aktualisierung]);
  useEffect(() => {
    api
      .kassenbuchungTypenListe()
      .then((t) => setTyp(t.find((x) => x.aktiv && x.spartopf === "auszahlen") ?? null))
      .catch(() => setTyp(null));
  }, []);

  async function entscheiden(a: SpartopfAntragDto, entscheidung: "freigegeben" | "abgelehnt", grund?: string) {
    setFehler(null);
    try {
      await api.kassenbuchSpartopfEntscheiden(a.id, entscheidung, grund);
      laden();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Der Antrag konnte nicht entschieden werden.");
    }
  }

  const offen = antraege.filter((a) => a.status === "beantragt" || a.status === "freigegeben");
  const erledigt = antraege.filter((a) => a.status === "abgelehnt" || a.status === "ausgezahlt").slice(0, 5);
  const reserviert = offen.reduce((s, a) => s + a.betragCent, 0);

  return (
    <section className="zv-kb-spartopf" aria-label="Spartopf">
      <div className="zv-kb-abschnitt-kopf">
        <h3 className="zv-kb-abschnitt">
          <ISpartopf /> Spartopf
        </h3>
        <button
          type="button"
          className="zv-btn zv-btn-sekundaer zv-btn-klein"
          disabled={angespartCent <= 0 || !typ}
          title={!typ ? "Der Buchungstyp „Anschaffung aus Erspartem“ ist nicht aktiv." : angespartCent <= 0 ? "Im Spartopf ist nichts angespart." : undefined}
          onClick={() => setDialog({ art: "neu" })}
        >
          <IAuszahlen />
          Aus Spartopf auszahlen
        </button>
      </div>
      <p className="zv-kb-hinweiszeile">
        Liegt auf dem Trägerkonto, nicht in der Kasse.
        {vorgabe?.spartopfFreigabe ? " Auszahlungen brauchen die Freigabe einer Leitung." : ""}
        {reserviert > 0 ? ` ${formatBetrag(reserviert)} sind beantragt.` : ""}
      </p>
      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler" role="alert">
          <IFehler />
          {fehler}
        </div>
      )}
      {(offen.length > 0 || erledigt.length > 0) && (
        <ul className="zv-kb-art-liste" aria-label="Anträge aus dem Spartopf">
          {[...offen, ...erledigt].map((a) => (
            <li key={a.id} className="zv-kb-art-zeile">
              <span>
                <strong>{a.anschaffung}</strong>
                <span className="zv-kb-klein">
                  {" "}
                  · {formatDatum(a.beantragtAm.slice(0, 10))}, {a.beantragtVonName ?? "unbekannt"} · {a.zahlungsweg === "ueberweisung" ? "Überweisung" : "bar"}
                </span>
                <br />
                <span className={`zv-pill ${a.status === "beantragt" ? "zv-pill-achtung" : a.status === "abgelehnt" ? "zv-pill-vergeben" : "zv-pill-ok"}`}>
                  {a.status === "beantragt" ? <ISOffen /> : a.status === "abgelehnt" ? <IAblehnen /> : <IBestaetigen />}
                  {STATUS_TEXT[a.status]}
                  {a.entschiedenVonName && a.status !== "beantragt" ? ` · ${a.entschiedenVonName}` : ""}
                </span>
                {a.ablehnungGrund && <span className="zv-kb-klein"> „{a.ablehnungGrund}“</span>}
              </span>
              <span className="zv-mono">{formatBetrag(a.betragCent)}</span>
              {a.status === "beantragt" && a.darfEntscheiden && (
                <span className="zv-kb-knoepfe" style={{ gridColumn: "1 / -1" }}>
                  <button type="button" className="zv-btn zv-btn-klein" onClick={() => void entscheiden(a, "freigegeben")}>
                    <IGenehmigen />
                    Freigeben
                  </button>
                  <button type="button" className="zv-btn zv-btn-sekundaer zv-btn-klein" onClick={() => setAblehnen(a)}>
                    <IAblehnen />
                    Ablehnen …
                  </button>
                </span>
              )}
              {a.status === "beantragt" && !a.darfEntscheiden && (
                <span className="zv-kb-klein" style={{ gridColumn: "1 / -1" }}>
                  Freigeben darf eine Leitung, die den Antrag nicht selbst gestellt hat.
                </span>
              )}
              {a.status === "freigegeben" && (
                <span className="zv-kb-knoepfe" style={{ gridColumn: "1 / -1" }}>
                  <button type="button" className="zv-btn zv-btn-klein" onClick={() => setDialog({ art: "auszahlen", antrag: a })}>
                    <IAuszahlen />
                    Jetzt auszahlen
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {dialog && typ && (
        <SpartopfDialog
          klientId={klientId}
          typ={typ}
          vorgabe={vorgabe}
          angespartCent={angespartCent - (dialog.art === "neu" ? reserviert : reserviert - dialog.antrag.betragCent)}
          antrag={dialog.art === "auszahlen" ? dialog.antrag : null}
          onSchliessen={() => setDialog(null)}
          onFertig={(gebucht) => {
            setDialog(null);
            laden();
            if (gebucht) onGebucht();
          }}
        />
      )}
      {ablehnen && (
        <GrundAbfrage
          titel="Antrag ablehnen"
          label={`Grund für die Ablehnung („${ablehnen.anschaffung}“, ${formatBetrag(ablehnen.betragCent)})`}
          bestaetigenText="Ablehnen"
          onAbbrechen={() => setAblehnen(null)}
          onBestaetigen={(grund) => {
            const a = ablehnen;
            setAblehnen(null);
            void entscheiden(a, "abgelehnt", grund);
          }}
        />
      )}
    </section>
  );
}

function SpartopfDialog({
  klientId,
  typ,
  vorgabe,
  angespartCent,
  antrag,
  onSchliessen,
  onFertig,
}: {
  klientId: string;
  typ: KassenbuchungTypDto;
  vorgabe: KassenbuchVorgabeDto | null;
  /** Frei verfuegbar im Topf (ohne andere offene Antraege). */
  angespartCent: number;
  /** Gesetzt: einen freigegebenen Antrag auszahlen. */
  antrag: SpartopfAntragDto | null;
  onSchliessen: () => void;
  onFertig: (gebucht: boolean) => void;
}) {
  const [betrag, setBetrag] = useState(antrag ? (antrag.betragCent / 100).toFixed(2).replace(".", ",") : "");
  const [anschaffung, setAnschaffung] = useState(antrag?.anschaffung ?? "");
  const [weg, setWeg] = useState<"bar" | "ueberweisung">(antrag?.zahlungsweg ?? vorgabe?.hzlAuszahlungsart ?? "bar");
  const [unterschrift, setUnterschrift] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  const nurAntrag = !antrag && (vorgabe?.spartopfFreigabe ?? true);
  const cent = centAusEingabe(betrag);
  const titel = antrag ? "Aus Spartopf auszahlen" : nurAntrag ? "Auszahlung aus dem Spartopf beantragen" : "Aus Spartopf auszahlen";

  async function absenden(e: FormEvent) {
    e.preventDefault();
    setFehler(null);
    if (!Number.isFinite(cent) || cent <= 0) return setFehler("Bitte einen Betrag größer als 0 eingeben.");
    if (cent > angespartCent) return setFehler(`Im Spartopf sind nur ${formatBetrag(Math.max(0, angespartCent))} frei.`);
    if (!anschaffung.trim()) return setFehler("Bitte angeben, was angeschafft wird.");
    if (!nurAntrag && weg === "bar" && !unterschrift) return setFehler("Für eine Barauszahlung wird eine Unterschrift benötigt.");
    setLaeuft(true);
    try {
      if (nurAntrag) {
        await api.kassenbuchSpartopfBeantragen({ klientId, betragCent: cent, anschaffung: anschaffung.trim(), zahlungsweg: weg });
        onFertig(false);
      } else {
        await api.kassenbuchungAnlegen(
          {
            klientId,
            datum: heuteBerlin(),
            betragCent: -cent,
            typId: typ.id,
            verwendungszweck: anschaffung.trim(),
            zahlungsweg: weg,
            unterschriftBase64: weg === "bar" ? (unterschrift ?? undefined) : undefined,
            spartopfAntragId: antrag?.id,
          },
          crypto.randomUUID()
        );
        onFertig(true);
      }
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Das hat nicht geklappt.");
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <Modal titel={titel} onClose={onSchliessen}>
      <form className="zv-kb-formular" onSubmit={absenden}>
        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler" role="alert">
            <IFehler />
            {fehler}
          </div>
        )}
        <p className="zv-kb-hinweiszeile">
          Frei im Spartopf: <strong className="zv-mono">{formatBetrag(Math.max(0, angespartCent))}</strong>
          {antrag ? ` · freigegeben von ${antrag.entschiedenVonName ?? "einer Leitung"}` : ""}
        </p>
        <div className="zv-field">
          <label htmlFor="sp-anschaffung">Anschaffung</label>
          <input
            id="sp-anschaffung"
            required
            maxLength={200}
            placeholder="z. B. Winterjacke"
            value={anschaffung}
            readOnly={Boolean(antrag)}
            onChange={(e) => setAnschaffung(e.target.value)}
          />
        </div>
        <div className="zv-field">
          <label htmlFor="sp-betrag">Betrag (€)</label>
          <input
            id="sp-betrag"
            className="zv-kb-betrag-eingabe"
            inputMode="decimal"
            placeholder="0,00"
            required
            value={betrag}
            readOnly={Boolean(antrag)}
            onChange={(e) => setBetrag(e.target.value)}
          />
        </div>
        <div className="zv-kb-weg" role="radiogroup" aria-label="Zahlungsweg">
          {(
            [
              ["bar", "Bar", <IAuszahlen key="b" />],
              ["ueberweisung", "Überweisung", <IUeberweisung key="u" />],
            ] as const
          ).map(([wert, text, icon]) => (
            <button
              key={wert}
              type="button"
              role="radio"
              aria-checked={weg === wert}
              disabled={Boolean(antrag) && antrag?.zahlungsweg !== wert}
              className={weg === wert ? "zv-kb-art-wahl active" : "zv-kb-art-wahl"}
              onClick={() => setWeg(wert)}
            >
              {icon}
              <span>
                <strong>{text}</strong>
              </span>
            </button>
          ))}
        </div>
        {weg === "ueberweisung" && vorgabe && (
          <p className="zv-kb-hinweiszeile">
            {vorgabe.ibanKurz ? `Auf das Konto ${vorgabe.ibanKurz} aus der Akte.` : "In der Akte ist keine IBAN hinterlegt."}
          </p>
        )}
        {!nurAntrag && weg === "bar" && (
          <div className="zv-field">
            <label>Empfangsbestätigung (Unterschrift)</label>
            <SignaturePad onChange={setUnterschrift} />
          </div>
        )}
        {nurAntrag && <p className="zv-kb-hinweiszeile">Nach der Freigabe durch eine Leitung erscheint hier „Jetzt auszahlen“.</p>}
        <button type="submit" className="zv-btn zv-btn-block" disabled={laeuft}>
          <IBestaetigen />
          {laeuft ? "Speichert …" : nurAntrag ? "Antrag stellen" : `Auszahlen${Number.isFinite(cent) && cent > 0 ? ` · ${formatBetrag(cent)}` : ""}`}
        </button>
      </form>
    </Modal>
  );
}
