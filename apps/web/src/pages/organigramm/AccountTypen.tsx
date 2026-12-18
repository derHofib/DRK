import { CSSProperties, FormEvent, useEffect, useMemo, useState } from "react";
import type { AccountTypDto, PositionDto, RechtRegistryEintragDto } from "@zimmerakte/shared";
import { RECHTE_KATALOG, rechtSchluessel } from "@zimmerakte/shared";
import { api } from "../../api/client";
import { Modal } from "../../components/Modal";
import { IAnpassen, IBearbeiten, IFehler, INeu, ISpeichern } from "../../components/icons";
import { erlaubteSchluessel, personenMitTyp, RechteEditor, RechteKurzfassung } from "./RechteEditor";

/**
 * Scope ist in der DB/API absichtlich freier Text (keine DB-Enum, siehe
 * account_typ_recht), aber die Rechte-Engine kennt nur diese acht Werte
 * (Organigramm-Plan, Abschnitt "Rechte-Engine"). "Anzeigen als…" zeigt sie
 * weiter an; der Rechte-Editor nicht mehr, weil sie heute nichts bewirken
 * (siehe RechteEditor.tsx).
 */
export const SCOPE_LABEL: Record<string, string> = {
  own: "Eigene",
  team: "Team",
  wohngruppe: "Wohngruppe",
  subtree: "Teilbaum (Linie)",
  einrichtung: "Einrichtung",
  bereich: "Bereich",
  tenant: "Trägerweit",
  assigned: "Zugewiesen",
};

/** "Rechte vergeben" wird nie mitkopiert: wer einen Typ kopiert, soll nicht nebenbei neue Rechte-Verwalter:innen erzeugen. */
const NIE_KOPIEREN = "organigramm.manage-permissions";

/**
 * Account-Typen als Bereich der Admin-Konsole (Einstellungen). Bis
 * 18.12.2026 ein Reiter im Organigramm; Dennis: Träger-Einstellungen gehören
 * gesammelt in die Einstellungen, nicht in die Strukturansicht. Laedt seine
 * Daten deshalb selbst statt sie vom Organigramm zu bekommen.
 *
 * Positionen braucht nur die Personenzahl je Typ (personenMitTyp); fehlt
 * dafuer organigramm.ansehen, bleibt die Liste trotzdem bedienbar.
 */
export function AccountTypenVerwaltung() {
  const [accountTypen, setAccountTypen] = useState<AccountTypDto[]>([]);
  const [registry, setRegistry] = useState<RechtRegistryEintragDto[]>([]);
  const [positionen, setPositionen] = useState<PositionDto[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [geladen, setGeladen] = useState(false);

  function laden() {
    return Promise.all([api.organigrammAccountTypen(), api.rechteRegistry(), api.organigrammPositionen().catch(() => [] as PositionDto[])])
      .then(([a, r, p]) => {
        setAccountTypen(a);
        setRegistry(r);
        setPositionen(p);
        setFehler(null);
      })
      .catch((err) => setFehler(err instanceof Error ? err.message : "Account-Typen konnten nicht geladen werden."))
      .finally(() => setGeladen(true));
  }

  useEffect(() => {
    laden();
  }, []);

  if (!geladen) return <p className="zv-sub">Lädt…</p>;
  if (fehler && accountTypen.length === 0) {
    return (
      <div className="zv-hinweis zv-hinweis-fehler">
        <IFehler />
        {fehler}
      </div>
    );
  }
  return <AccountTypenAnsicht accountTypen={accountTypen} registry={registry} positionen={positionen} onAktualisiert={laden} />;
}

/**
 * Account-Typ-Verwaltung: Liste mit Anzahl erlaubter Rechte und Personen,
 * "Neuer Account-Typ" (leer oder als Kopie) und die Rechte-Einstellung als
 * eigene Ansicht statt im Seitenpanel -- sieben Kategorien mit Navigation
 * brauchen die volle Breite.
 */
export function AccountTypenAnsicht({
  accountTypen,
  registry,
  positionen,
  onAktualisiert,
}: {
  accountTypen: AccountTypDto[];
  registry: RechtRegistryEintragDto[];
  positionen: PositionDto[];
  onAktualisiert: () => void;
}) {
  const [neuOffen, setNeuOffen] = useState(false);
  const [umbenennenTyp, setUmbenennenTyp] = useState<AccountTypDto | null>(null);
  const [ausgewaehlteId, setAusgewaehlteId] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [wirdGespeichert, setWirdGespeichert] = useState(false);
  const [kopieVon, setKopieVon] = useState<string>("");
  const [neuKategorie, setNeuKategorie] = useState<"intern" | "extern">("intern");

  const ausgewaehlt = accountTypen.find((a) => a.id === ausgewaehlteId) ?? null;
  const gesamt = useMemo(() => RECHTE_KATALOG.flatMap((k) => k.bausteine.flatMap((b) => b.rechte)).length, []);
  // Vollzugriff laesst sich nicht als Zeilen kopieren (er hat keine) --
  // als Vorlage taugen nur Typen mit einzelnen Rechten.
  const kopierbar = accountTypen.filter((a) => !a.istVollzugriff);
  const quelle = kopierbar.find((a) => a.id === kopieVon) ?? null;

  useEffect(() => {
    if (!neuOffen) {
      setKopieVon("");
      setNeuKategorie("intern");
    }
  }, [neuOffen]);

  async function anlegen(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setFehler(null);
    setWirdGespeichert(true);
    try {
      const neu = await api.organigrammAccountTypAnlegen({
        name: String(form.get("name") ?? "").trim(),
        kategorie: neuKategorie,
        // Die Kopie uebernimmt auch, wen der Typ sieht. Extern setzt der Server ohnehin auf "eigene".
        ...(quelle ? { reichweite: quelle.reichweite } : {}),
      });
      if (quelle) {
        // Ein externer Typ darf nur "assigned" (Trigger 0041) -- die Kopie
        // uebernimmt dann nur, OB etwas erlaubt ist.
        const rechte = quelle.rechte
          .filter((r) => rechtSchluessel(r) !== NIE_KOPIEREN)
          .map((r) => ({ ...r, scope: neuKategorie === "extern" ? "assigned" : r.scope }));
        await api.organigrammAccountTypRechteSetzen(neu.id, rechte);
      }
      setNeuOffen(false);
      onAktualisiert();
      setAusgewaehlteId(neu.id);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Account-Typ konnte nicht angelegt werden.");
    } finally {
      setWirdGespeichert(false);
    }
  }

  async function umbenennen(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!umbenennenTyp) return;
    const form = new FormData(e.currentTarget);
    setFehler(null);
    setWirdGespeichert(true);
    try {
      await api.organigrammAccountTypAktualisieren(umbenennenTyp.id, { name: String(form.get("name") ?? "").trim() });
      setUmbenennenTyp(null);
      onAktualisiert();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Account-Typ konnte nicht umbenannt werden.");
    } finally {
      setWirdGespeichert(false);
    }
  }

  if (ausgewaehlt) {
    return (
      <RechteEditor
        accountTyp={ausgewaehlt}
        alleTypen={accountTypen}
        registry={registry}
        positionen={positionen}
        onZurueck={() => setAusgewaehlteId(null)}
        onAktualisiert={onAktualisiert}
      />
    );
  }

  return (
    <div>
      <div className="zv-vorschau-zeile" style={{ marginBottom: 16 }}>
        <button className="zv-btn" type="button" onClick={() => setNeuOffen(true)}>
          <INeu />
          Neuer Account-Typ
        </button>
      </div>

      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler">
          <IFehler />
          {fehler}
        </div>
      )}

      <div className="zv-karten-liste" style={{ "--zv-liste-spalten": "2fr 1fr 1fr 1fr 1.6fr" } as CSSProperties}>
        <div className="zv-liste-kopf">
          <span>Name</span>
          <span>Kategorie</span>
          <span>Rechte</span>
          <span>Personen</span>
          <span></span>
        </div>
        {accountTypen.map((a) => {
          const p = personenMitTyp(a.id, positionen);
          return (
            <div className="zv-info-karte" key={a.id}>
              <span className="zv-liste-zelle-titel">
                {a.name}
                {a.istSystem && <span className="zv-sub-inline">Systemvorlage</span>}
              </span>
              <span className="zv-liste-zelle" data-label="Kategorie">
                {a.kategorie === "extern" ? "Extern" : "Intern"}
              </span>
              <span className="zv-liste-zelle" data-label="Rechte">
                {a.istVollzugriff ? "Alle (Vollzugriff)" : `${erlaubteSchluessel(a).size} von ${gesamt}`}
              </span>
              <span className="zv-liste-zelle" data-label="Personen">
                {p.anzahl}
              </span>
              <span className="zv-liste-zelle-aktionen">
                <button className="zv-link-btn" type="button" onClick={() => setAusgewaehlteId(a.id)}>
                  <IAnpassen />
                  {a.istVollzugriff ? "Rechte ansehen" : "Rechte bearbeiten"}
                </button>
                {!a.istSystem && (
                  <button className="zv-link-btn" type="button" onClick={() => setUmbenennenTyp(a)}>
                    <IBearbeiten />
                    Umbenennen
                  </button>
                )}
              </span>
            </div>
          );
        })}
      </div>

      {neuOffen && (
        <Modal titel="Neuer Account-Typ" onClose={() => setNeuOffen(false)} breit>
          <form onSubmit={anlegen} className="zv-rechte-neu">
            <div className="zv-rechte-neu-zeile">
              <div className="zv-field">
                <label htmlFor="accounttyp-name">Name</label>
                <input id="accounttyp-name" name="name" required autoFocus />
              </div>
              <div className="zv-field">
                <span className="zv-rechte-label" id="accounttyp-kategorie">
                  Kategorie
                </span>
                <div className="zv-segmented" role="radiogroup" aria-labelledby="accounttyp-kategorie">
                  {(["intern", "extern"] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      role="radio"
                      aria-checked={neuKategorie === k}
                      className={neuKategorie === k ? "active" : ""}
                      onClick={() => setNeuKategorie(k)}
                    >
                      {k === "intern" ? "Intern" : "Extern"}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="zv-field">
              <label htmlFor="accounttyp-kopie">Rechte zum Start</label>
              <select id="accounttyp-kopie" value={kopieVon} onChange={(e) => setKopieVon(e.target.value)}>
                <option value="">Leer anfangen: alles steht auf „Kein Zugriff“</option>
                {kopierbar.map((a) => (
                  <option key={a.id} value={a.id}>
                    {`Kopie von ${a.name}`}
                  </option>
                ))}
              </select>
              {quelle && (
                <span className="zv-rechte-feldhinweis">
                  Danach frei änderbar. Spätere Änderungen an „{quelle.name}“ wirken hier nicht.
                </span>
              )}
            </div>
            {quelle && (
              <div className="zv-field">
                <span className="zv-rechte-label">Das bringt die Kopie mit</span>
                <RechteKurzfassung
                  typ={{ ...quelle, rechte: quelle.rechte.filter((r) => rechtSchluessel(r) !== NIE_KOPIEREN) }}
                  registry={registry}
                />
                <span className="zv-rechte-feldhinweis">„Rechte vergeben“ wird nie mitkopiert.</span>
              </div>
            )}
            <button className="zv-btn zv-btn-block" type="submit" disabled={wirdGespeichert} style={{ marginTop: 16 }}>
              <ISpeichern />
              {wirdGespeichert ? "Speichert…" : "Anlegen und Rechte prüfen"}
            </button>
          </form>
        </Modal>
      )}

      {umbenennenTyp && (
        <Modal titel="Account-Typ umbenennen" onClose={() => setUmbenennenTyp(null)}>
          <form onSubmit={umbenennen}>
            <div className="zv-field">
              <label htmlFor="accounttyp-umbenennen-name">Name</label>
              <input id="accounttyp-umbenennen-name" name="name" defaultValue={umbenennenTyp.name} required autoFocus />
            </div>
            <button className="zv-btn zv-btn-block" type="submit" disabled={wirdGespeichert} style={{ marginTop: 16 }}>
              <ISpeichern />
              {wirdGespeichert ? "Speichert…" : "Speichern"}
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}
