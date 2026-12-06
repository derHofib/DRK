import { useCallback, useEffect, useState } from "react";
import type { AufgabeRegelPlanDto, KlientDetailDto } from "@zimmerakte/shared";
import { api } from "../../api/client";
import { Datumsfeld } from "../../components/Datumsfeld";
import { IAuszug, IBearbeiten, IInfo, IRegel, ISpeichern } from "../../components/icons";
import { formatDatum, heuteBerlin } from "../../format";

const STATUS_TEXT: Record<AufgabeRegelPlanDto["status"], string> = {
  offen: "offen",
  erledigt: "erledigt",
  entfallen: "entfallen",
  heute: "entsteht jetzt",
  spaeter: "entsteht dann",
};

function wochenBis(datum: string): string {
  const [j, m, t] = datum.split("-").map(Number);
  const [hj, hm, ht] = heuteBerlin().split("-").map(Number);
  const tage = Math.round((Date.UTC(j, m - 1, t) - Date.UTC(hj, hm - 1, ht)) / 86_400_000);
  if (tage < 0) return `vor ${-tage} ${tage === -1 ? "Tag" : "Tagen"}`;
  if (tage < 14) return tage === 0 ? "heute" : `in ${tage} ${tage === 1 ? "Tag" : "Tagen"}`;
  return `in ${Math.round(tage / 7)} Wochen`;
}

/**
 * "Auszug geplant am" in der Akte (Konzept 05.12.2026, Migration 0097):
 * nur eine Planung -- die Person wohnt bis dahin ganz normal, das Zimmer
 * bleibt belegt. Daran haengen die Aufgabenregeln; darunter steht, was
 * hecaso deshalb von selbst anlegt, damit niemand doppelt daran denkt.
 */
export function AuszugGeplant({ klient, onAufgabenGeaendert }: { klient: KlientDetailDto; onAufgabenGeaendert: () => void }) {
  const zimmer = klient.aktuellesZimmer;
  const [datum, setDatum] = useState<string | null>(zimmer?.auszugGeplant ?? null);
  const [bearbeiten, setBearbeiten] = useState(false);
  const [eingabe, setEingabe] = useState("");
  const [plan, setPlan] = useState<AufgabeRegelPlanDto[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [wirdGespeichert, setWirdGespeichert] = useState(false);
  const eingefroren = Boolean(klient.archiviertAm || klient.anonymisiertAm);

  const planLaden = useCallback(() => {
    api
      .aufgabenRegelnFuerKlient(klient.id)
      .then((l) => setPlan(l.filter((p) => p.ausloeser === "auszug_geplant")))
      .catch(() => setPlan([]));
  }, [klient.id]);
  useEffect(() => planLaden(), [planLaden]);
  useEffect(() => setDatum(zimmer?.auszugGeplant ?? null), [zimmer?.auszugGeplant]);

  if (!zimmer || eingefroren) return null;

  async function speichern(neu: string | null) {
    if (!zimmer) return;
    setFehler(null);
    setWirdGespeichert(true);
    try {
      await api.belegungAuszugPlanen(zimmer.belegungId, neu);
      setDatum(neu);
      setBearbeiten(false);
      planLaden();
      onAufgabenGeaendert();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Das Datum ließ sich nicht speichern.");
    } finally {
      setWirdGespeichert(false);
    }
  }

  return (
    <section className="zv-ueberblick-auszug" aria-label="Auszug geplant">
      <div className="zv-abschnittskopf">
        <h3>
          <IAuszug aria-hidden="true" />
          Auszug geplant
        </h3>
        {!bearbeiten && (
          <button
            type="button"
            className="zv-link-btn"
            onClick={() => {
              setEingabe(datum ?? "");
              setBearbeiten(true);
            }}
          >
            <IBearbeiten />
            {datum ? "Datum ändern" : "Datum eintragen"}
          </button>
        )}
      </div>
      {fehler && <p className="zv-feld-fehler" role="alert">{fehler}</p>}
      {bearbeiten ? (
        <div className="zv-auszug-bearbeiten">
          <Datumsfeld id="auszug-geplant" aria-label="Auszug geplant am" value={eingabe} onChange={setEingabe} min={heuteBerlin()} groesse="kompakt" />
          <button type="button" className="zv-btn zv-btn-klein" disabled={!eingabe || wirdGespeichert} onClick={() => void speichern(eingabe)}>
            <ISpeichern />
            Speichern
          </button>
          {datum && (
            <button type="button" className="zv-btn zv-btn-sekundaer zv-btn-klein" disabled={wirdGespeichert} onClick={() => void speichern(null)}>
              Auszug zurücknehmen
            </button>
          )}
          <button type="button" className="zv-link-btn" onClick={() => setBearbeiten(false)}>
            Abbrechen
          </button>
        </div>
      ) : datum ? (
        <p className="zv-auszug-datum">
          <strong>{formatDatum(datum)}</strong>
          <span className="zv-pill zv-pill-offen">{wochenBis(datum)}</span>
          <span className="zv-sub-inline">Zimmer {zimmer.nummer} bleibt bis dahin belegt.</span>
        </p>
      ) : (
        <p className="zv-rand-leer">Noch kein Auszug geplant. Mit einem Datum legt hecaso die Aufgaben dazu von selbst an.</p>
      )}

      {datum && plan && plan.length > 0 && (
        <>
          <span className="zv-feldtitel">Das macht hecaso von selbst</span>
          <ol className="zv-auszug-plan">
            {plan.map((p) => (
              <li key={p.regelId}>
                <span className="zv-auszug-plan-wann">
                  <span className="zv-mono">{formatDatum(p.ausloese)}</span>
                  <span className="zv-sub-inline">{p.abstandText.replace(/ vor dem geplanten Auszug$/, " vorher").replace(/ nach dem geplanten Auszug$/, " danach")}</span>
                </span>
                <span className="zv-auszug-plan-was">
                  <strong>
                    <IRegel aria-hidden="true" />
                    {p.regelName}
                  </strong>
                  <span className="zv-sub-inline">
                    {p.empfaengerNamen.length === 0
                      ? "Für das Team der Einrichtung"
                      : `${p.gemeinsam ? "Gemeinsame Aufgabe für " : "Aufgabe für "}${p.empfaengerNamen.join(" und ")}`}
                  </span>
                </span>
                <span className={`zv-pill ${p.status === "offen" || p.status === "heute" ? "zv-pill-offen" : "zv-pill-vergeben"}`}>{STATUS_TEXT[p.status]}</span>
              </li>
            ))}
          </ol>
          <p className="zv-sub-inline zv-auszug-hinweis">
            <IInfo aria-hidden="true" />
            Ändert sich das Datum, wandern die Fristen mit. Wird der Auszug zurückgenommen, entfallen die offenen Aufgaben von selbst.
          </p>
        </>
      )}
    </section>
  );
}
