import { FormEvent, useEffect, useState } from "react";
import type { AuszahlungsplanTeilDto, KassenbuchungTypDto } from "@zimmerakte/shared";
import { api } from "../../api/client";
import { Modal } from "../Modal";
import { IAbbrechen, IBearbeiten, IFehler, INeu, ISpeichern } from "../icons";
import { formatBetrag } from "../../format";
import { centAusEingabe } from "./kassenbuch-logik";

interface Zeile {
  typId: string;
  zweck: string;
  betrag: string;
}

/**
 * Auszahlungsplan in der Akte (Konzept Teil 2, sammel-5): woraus eine
 * Auszahlung an diese Person besteht, z. B. HZL + Stromgeld + Spargeld.
 * Vorschlag im Buchungsformular und in der HZL-Woche -- niemand soll jede
 * Woche drei Teile eintippen. Ein Plan je Person (offene Frage 7,
 * Vorschlag: einer). Der Plan ist eine Vorlage, keine Buchung: er ist frei
 * aenderbar, jede Aenderung steht im Audit-Protokoll.
 *
 * Ohne Recht „Kassenbuch buchen“ wird der Bereich gar nicht gezeigt (der
 * Server liefert dann 403 beim Lesen der Vorgabe).
 */
export function AuszahlungsplanKarte({ klientId, auszahlungsart }: { klientId: string; auszahlungsart: "bar" | "ueberweisung" }) {
  const [plan, setPlan] = useState<AuszahlungsplanTeilDto[] | null>(null);
  const [typen, setTypen] = useState<KassenbuchungTypDto[]>([]);
  const [bearbeiten, setBearbeiten] = useState(false);
  const [sichtbar, setSichtbar] = useState(true);

  useEffect(() => {
    api
      .kassenbuchVorgabe(klientId)
      .then((v) => setPlan(v.plan))
      .catch(() => setSichtbar(false));
    api.kassenbuchungTypenListe().then(setTypen).catch(() => setTypen([]));
  }, [klientId]);

  if (!sichtbar) return null;
  const summe = (plan ?? []).reduce((s, t) => s + t.betragCent, 0);

  return (
    <div className="zv-kb-plan">
      <div className="zv-kb-abschnitt-kopf">
        <span className="zv-kb-plan-titel">Auszahlungsplan</span>
        <button type="button" className="zv-link-btn" onClick={() => setBearbeiten(true)}>
          <IBearbeiten />
          {plan && plan.length > 0 ? "Plan bearbeiten" : "Plan anlegen"}
        </button>
      </div>
      {plan === null ? null : plan.length === 0 ? (
        <p className="zv-kb-hinweiszeile">Kein Plan: Auszahlungen werden als ein Betrag gebucht (Vorschlag: die letzte HZL).</p>
      ) : (
        <ul className="zv-kb-art-liste" aria-label="Auszahlungsplan">
          {plan.map((t, i) => (
            <li key={i} className="zv-kb-art-zeile">
              <span>
                {t.typBezeichnung}
                {t.zweck ? <span className="zv-kb-klein"> · {t.zweck}</span> : null}
                {t.spartopfRolle === "ansparen" ? <span className="zv-kb-klein"> · in den Spartopf</span> : null}
              </span>
              <span className="zv-mono">{formatBetrag(t.betragCent)}</span>
            </li>
          ))}
          <li className="zv-kb-art-zeile zv-kb-teile-summe">
            <span>Je Auszahlung ({auszahlungsart === "ueberweisung" ? "Überweisung" : "bar"})</span>
            <span className="zv-mono">{formatBetrag(summe)}</span>
          </li>
        </ul>
      )}
      {bearbeiten && plan && (
        <PlanDialog
          klientId={klientId}
          plan={plan}
          typen={typen.filter((t) => t.aktiv && t.spartopf !== "auszahlen")}
          onSchliessen={() => setBearbeiten(false)}
          onGespeichert={(neu) => {
            setPlan(neu);
            setBearbeiten(false);
          }}
        />
      )}
    </div>
  );
}

function PlanDialog({
  klientId,
  plan,
  typen,
  onSchliessen,
  onGespeichert,
}: {
  klientId: string;
  plan: AuszahlungsplanTeilDto[];
  typen: KassenbuchungTypDto[];
  onSchliessen: () => void;
  onGespeichert: (plan: AuszahlungsplanTeilDto[]) => void;
}) {
  const hzl = typen.find((t) => t.istHzl);
  const [zeilen, setZeilen] = useState<Zeile[]>(
    plan.length > 0
      ? plan.map((t) => ({ typId: t.typId, zweck: t.zweck ?? "", betrag: (t.betragCent / 100).toFixed(2).replace(".", ",") }))
      : [{ typId: hzl?.id ?? "", zweck: "", betrag: "" }]
  );
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const cent = zeilen.map((z) => centAusEingabe(z.betrag));
  const summe = cent.reduce((s, c) => s + (Number.isFinite(c) ? c : 0), 0);

  function aendern(i: number, a: Partial<Zeile>) {
    setZeilen((alt) => alt.map((z, j) => (j === i ? { ...z, ...a } : z)));
  }

  async function speichern(e: FormEvent) {
    e.preventDefault();
    setFehler(null);
    const gefuellt = zeilen.map((z, i) => ({ ...z, cent: cent[i] })).filter((z) => z.typId || z.betrag.trim());
    if (gefuellt.some((z) => !z.typId)) return setFehler("Bitte für jeden Teil einen Buchungstyp wählen.");
    if (gefuellt.some((z) => !Number.isFinite(z.cent) || z.cent <= 0)) return setFehler("Bitte für jeden Teil einen Betrag größer als 0 eingeben.");
    if (new Set(gefuellt.map((z) => z.typId)).size !== gefuellt.length) return setFehler("Jeder Buchungstyp nur einmal im Plan.");
    setLaeuft(true);
    try {
      onGespeichert(await api.kassenbuchAuszahlungsplanSetzen(klientId, gefuellt.map((z) => ({ typId: z.typId, zweck: z.zweck.trim() || null, betragCent: z.cent }))));
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Der Plan konnte nicht gespeichert werden.");
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <Modal titel="Auszahlungsplan" onClose={onSchliessen}>
      <form className="zv-kb-formular" onSubmit={speichern}>
        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler" role="alert">
            <IFehler />
            {fehler}
          </div>
        )}
        <p className="zv-kb-hinweiszeile">
          Vorschlag für jede Auszahlung an diese Person, im Kassenbuch änderbar. Spargeld bleibt auf dem Trägerkonto (Spartopf). Einen leeren Plan
          speichern löscht ihn.
        </p>
        <div className="zv-kb-teile">
          {zeilen.map((z, i) => (
            <div className="zv-kb-teil" key={i}>
              <div className="zv-field">
                <label htmlFor={`plan-typ-${i}`}>Teil {i + 1}</label>
                <select id={`plan-typ-${i}`} value={z.typId} onChange={(e) => aendern(i, { typId: e.target.value })}>
                  <option value="">Typ wählen</option>
                  {typen.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.bezeichnung}
                    </option>
                  ))}
                </select>
              </div>
              <div className="zv-field zv-kb-teil-zweck">
                <label htmlFor={`plan-zweck-${i}`}>Zweck (optional)</label>
                <input id={`plan-zweck-${i}`} value={z.zweck} maxLength={200} onChange={(e) => aendern(i, { zweck: e.target.value })} />
              </div>
              <div className="zv-field">
                <label htmlFor={`plan-betrag-${i}`}>Betrag (€)</label>
                <input id={`plan-betrag-${i}`} className="zv-mono" inputMode="decimal" placeholder="0,00" value={z.betrag} onChange={(e) => aendern(i, { betrag: e.target.value })} />
              </div>
              <button type="button" className="zv-icon-btn" aria-label={`Teil ${i + 1} entfernen`} onClick={() => setZeilen((alt) => alt.filter((_, j) => j !== i))}>
                <IAbbrechen />
              </button>
            </div>
          ))}
          {zeilen.length < 10 && (
            <button type="button" className="zv-link-btn" onClick={() => setZeilen((alt) => [...alt, { typId: "", zweck: "", betrag: "" }])}>
              <INeu />
              Teil hinzufügen
            </button>
          )}
          <div className="zv-kb-teile-summe">
            <span>Summe je Auszahlung</span>
            <span className="zv-mono">{formatBetrag(summe)}</span>
          </div>
        </div>
        <button type="submit" className="zv-btn zv-btn-block" disabled={laeuft}>
          <ISpeichern />
          {laeuft ? "Speichert …" : "Plan speichern"}
        </button>
      </form>
    </Modal>
  );
}
