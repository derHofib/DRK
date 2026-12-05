import { useCallback, useEffect, useState, type CSSProperties } from "react";
import type { AufgabeBezug, AufgabeDto, BenutzerListEintragDto } from "@zimmerakte/shared";
import { api, tokenBenutzerId } from "../api/client";
import { AufgabeZeile, aufgabeSpalten } from "../components/AufgabeZeile";
import { AufgabeFormular } from "../components/AufgabeFormular";
import { meldeAufgabenGeaendert } from "../aufgabenZaehler";
import { Leerzustand } from "../components/Leerzustand";
import { IFehler, ILeerAufgaben, INeu } from "../components/icons";

const GRUPPEN: { bezug: AufgabeBezug; titel: string }[] = [
  { bezug: "einrichtung", titel: "Ganze Einrichtung" },
  { bezug: "raum", titel: "Gemeinschaftsräume" },
  { bezug: "zimmer", titel: "Zimmer und Wohnungen" },
];

/**
 * Reiter "Aufgaben" im Steckbrief einer Einrichtung: alles, was an diesem
 * Haus offen ist, auf jeder Ebene. Gruppiert nach Ebene statt nach Frist,
 * weil man hier nach dem Ort schaut ("was ist in der Kueche offen?") --
 * die Fristsicht hat jede:r unter "Meine Aufgaben".
 */
export function StandortAufgaben({
  standortId,
  standortName,
  onGeaendert,
}: {
  standortId: string;
  standortName: string;
  onGeaendert?: () => void;
}) {
  const benutzerId = tokenBenutzerId();
  const [aufgaben, setAufgaben] = useState<AufgabeDto[] | null>(null);
  const [benutzerListe, setBenutzerListe] = useState<BenutzerListEintragDto[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [formularOffen, setFormularOffen] = useState(false);

  const laden = useCallback(() => {
    api
      .aufgabenListe({ standortId, offen: true })
      .then(setAufgaben)
      .catch((err) => setFehler(err instanceof Error ? err.message : "Aufgaben konnten nicht geladen werden."));
  }, [standortId]);
  useEffect(() => {
    laden();
    api.benutzerListe().then(setBenutzerListe).catch(() => {});
  }, [laden]);

  async function ausfuehren(aktion: () => Promise<unknown>, meldung: string) {
    try {
      await aktion();
      meldeAufgabenGeaendert();
      laden();
      onGeaendert?.();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : meldung);
    }
  }

  return (
    <div className="zv-standort-aufgaben">
      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler">
          <IFehler />
          {fehler}
        </div>
      )}
      <div className="zv-seiten-kopf">
        <h3>Offene Aufgaben</h3>
        <button className="zv-btn" onClick={() => setFormularOffen(true)}>
          <INeu />
          Neue Aufgabe
        </button>
      </div>

      {aufgaben && aufgaben.length === 0 && (
        <Leerzustand icon={ILeerAufgaben}>In dieser Einrichtung ist gerade nichts offen.</Leerzustand>
      )}

      {aufgaben &&
        GRUPPEN.map((g) => {
          const liste = aufgaben.filter((a) => a.bezug === g.bezug);
          if (liste.length === 0) return null;
          return (
            <section key={g.bezug} className="zv-standort-aufgaben-gruppe">
              <h4 className="zv-etagen-kopf">
                {g.titel} ({liste.length})
              </h4>
              <div className="zv-karten-liste" style={{ "--zv-liste-spalten": aufgabeSpalten(g.bezug !== "einrichtung") } as CSSProperties}>
                {liste.map((a) => (
                  <AufgabeZeile
                    key={a.id}
                    aufgabe={a}
                    benutzerListe={benutzerListe}
                    aktuelleBenutzerId={benutzerId}
                    zeigeZimmer={g.bezug !== "einrichtung"}
                    onErledigen={() => ausfuehren(() => api.aufgabeErledigen(a.id), "Aufgabe konnte nicht erledigt werden.")}
                    onZustaendigeAendern={(ids) =>
                      ausfuehren(() => api.aufgabeAktualisieren(a.id, { zustaendigIds: ids }), "Zuständigkeit konnte nicht geändert werden.")
                    }
                    onLoeschen={() => ausfuehren(() => api.aufgabeLoeschen(a.id), "Aufgabe konnte nicht gelöscht werden.")}
                  />
                ))}
              </div>
            </section>
          );
        })}

      {formularOffen && (
        <AufgabeFormular
          festerStandort={{ id: standortId, name: standortName }}
          benutzerListe={benutzerListe}
          aktuelleBenutzerId={benutzerId}
          onSchliessen={() => setFormularOffen(false)}
          onGespeichert={() => {
            setFormularOffen(false);
            laden();
            onGeaendert?.();
          }}
        />
      )}
    </div>
  );
}
