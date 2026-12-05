import { useCallback, useEffect, useState } from "react";
import type { AufgabeDto, BenutzerListEintragDto, KlientDetailDto } from "@zimmerakte/shared";
import { api, tokenBenutzerId } from "../../api/client";
import { AufgabeKompakt } from "../../components/AufgabeZeile";
import { AufgabeFormular } from "../../components/AufgabeFormular";
import { meldeAufgabenGeaendert } from "../../aufgabenZaehler";
import { INeu } from "../../components/icons";

/**
 * "Offene Aufgaben" im Ueberblick der Akte (Konzept Aufgaben nach Regeln,
 * 05.12.2026): Aufgaben mit Klientenbezug stehen dort, wo man die Person
 * gerade vor sich hat -- z. B. "Dauerauftraege stoppen" einen Monat vor dem
 * Auszug. Sichtbar ist, was der Server fuer diese Akte liefert; er prueft
 * denselben Zugriff wie fuer die Akte selbst (klientZugriffSql).
 */
export function KlientAufgaben({ klient }: { klient: KlientDetailDto }) {
  const ichId = tokenBenutzerId();
  const [aufgaben, setAufgaben] = useState<AufgabeDto[] | null>(null);
  const [benutzerListe, setBenutzerListe] = useState<BenutzerListEintragDto[]>([]);
  const [formularOffen, setFormularOffen] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const eingefroren = Boolean(klient.archiviertAm || klient.anonymisiertAm);

  const laden = useCallback(() => {
    api
      .aufgabenListe({ klientId: klient.id, offen: true })
      .then(setAufgaben)
      .catch(() => setAufgaben([]));
  }, [klient.id]);

  useEffect(() => {
    laden();
    api.benutzerListe().then(setBenutzerListe).catch(() => {});
  }, [laden]);

  async function ausfuehren(aktion: () => Promise<unknown>, meldung: string) {
    try {
      setFehler(null);
      await aktion();
      meldeAufgabenGeaendert();
      laden();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : meldung);
    }
  }

  // Leer und archiviert: nichts zu tun, nichts anzulegen -- der Abschnitt
  // wuerde nur Platz im Ueberblick kosten.
  if (aufgaben === null || (aufgaben.length === 0 && eingefroren)) return null;

  return (
    <section className="zv-ueberblick-aufgaben" aria-label="Offene Aufgaben">
      <div className="zv-abschnittskopf">
        <h3>Offene Aufgaben</h3>
        {!eingefroren && (
          <button type="button" className="zv-link-btn" onClick={() => setFormularOffen(true)}>
            <INeu />
            Neue Aufgabe
          </button>
        )}
      </div>
      {fehler && <p className="zv-feld-fehler">{fehler}</p>}
      {aufgaben.length === 0 ? (
        <p className="zv-rand-leer">Keine offenen Aufgaben zu dieser Person.</p>
      ) : (
        <ul className="zv-zimmer-liste">
          {aufgaben.map((a) => (
            <AufgabeKompakt
              key={a.id}
              aufgabe={a}
              benutzerListe={benutzerListe}
              aktuelleBenutzerId={ichId}
              onErledigen={() => ausfuehren(() => api.aufgabeErledigen(a.id), "Aufgabe konnte nicht erledigt werden.")}
              onZustaendigeAendern={(ids) => ausfuehren(() => api.aufgabeAktualisieren(a.id, { zustaendigIds: ids }), "Zuständigkeit konnte nicht geändert werden.")}
              onLoeschen={() => ausfuehren(() => api.aufgabeLoeschen(a.id), "Aufgabe konnte nicht gelöscht werden.")}
            />
          ))}
        </ul>
      )}
      {formularOffen && (
        <AufgabeFormular
          festerKlient={{ id: klient.id, name: `${klient.vorname} ${klient.nachname}` }}
          benutzerListe={benutzerListe}
          aktuelleBenutzerId={ichId}
          onSchliessen={() => setFormularOffen(false)}
          onGespeichert={() => {
            setFormularOffen(false);
            laden();
          }}
        />
      )}
    </section>
  );
}
