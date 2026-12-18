import { CSSProperties, useEffect, useMemo, useState } from "react";
import type { AccountTypDto, BenutzerListEintragDto, PositionDto } from "@zimmerakte/shared";
import { api } from "../../api/client";
import { anzeigenAlsStarten } from "../../api/anzeigenAls";
import { IAnzeigenAls, IFehler } from "../../components/icons";
import { SimulationAnsicht } from "./SimulationAnsicht";

/**
 * "Anzeigen als" in der Admin-Konsole (bis 18.12.2026 eine Ansicht im
 * Organigramm, die nur eine Rechtetabelle zeigte). Oben der neue Weg: einen
 * Account-Typ waehlen, hecaso laedt neu und zeigt sich mit dessen Rechten
 * und Reichweite, im Rahmen mit X (components/AnzeigenAlsRahmen.tsx).
 * Darunter die alte Tabelle fuer die Frage "warum darf genau diese Person
 * das?" -- die beantwortet nur sie (Herkunft je Recht, Vertretungen).
 */
export function AnzeigenAlsVerwaltung() {
  const [accountTypen, setAccountTypen] = useState<AccountTypDto[]>([]);
  const [benutzerListe, setBenutzerListe] = useState<BenutzerListEintragDto[]>([]);
  const [positionen, setPositionen] = useState<PositionDto[]>([]);
  const [orgUnitNamen, setOrgUnitNamen] = useState<Map<string, string>>(new Map());
  const [fehler, setFehler] = useState<string | null>(null);
  const [startFehler, setStartFehler] = useState<string | null>(null);
  const [startet, setStartet] = useState<string | null>(null);

  useEffect(() => {
    api
      .organigrammAccountTypen()
      .then(setAccountTypen)
      .catch((err) => setFehler(err instanceof Error ? err.message : "Account-Typen konnten nicht geladen werden."));
    // Nur fuer die Tabelle unten; fehlt ein Recht dafuer, bleibt sie leer.
    api.benutzerListe().then(setBenutzerListe).catch(() => undefined);
    api.organigrammPositionen().then(setPositionen).catch(() => undefined);
    api
      .organigrammOrgUnits()
      .then((u) => setOrgUnitNamen(new Map(u.map((e) => [e.id, e.name]))))
      .catch(() => undefined);
  }, []);

  const sortiert = useMemo(
    () =>
      [...accountTypen].sort(
        (a, b) => Number(a.kategorie === "extern") - Number(b.kategorie === "extern") || a.name.localeCompare(b.name, "de")
      ),
    [accountTypen]
  );

  // Erst probieren, dann neu laden: lehnt der Server ab (z. B. Vollzugriff-
  // Typ ohne eigenen Vollzugriff), soll die Meldung hier stehen -- nicht
  // nach dem Neuladen auf jeder Seite als Fehler.
  async function starten(typ: AccountTypDto) {
    setStartFehler(null);
    setStartet(typ.id);
    try {
      await api.anzeigenAlsProbieren(typ.id);
      anzeigenAlsStarten({ id: typ.id, name: typ.name });
    } catch (err) {
      setStartFehler(err instanceof Error ? err.message : "„Anzeigen als“ ließ sich nicht starten.");
      setStartet(null);
    }
  }

  return (
    <div className="zv-einstellungen-raster">
      <section className="zv-einstellungen-abschnitt zv-einstellungen-abschnitt-breit">
        <h3>hecaso als Account-Typ ansehen</h3>
        <p className="zv-sub">
          hecaso lädt neu und zeigt sich so, wie Konten dieses Typs es sehen: dieselben Menüpunkte, Knöpfe und Klient:innen. Du bleibst
          angemeldet, speichern lässt sich in dieser Ansicht nichts. Beenden über das X oben in der Mitte.
        </p>
        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler">
            <IFehler />
            {fehler}
          </div>
        )}
        {startFehler && (
          <div className="zv-hinweis zv-hinweis-fehler" role="alert">
            <IFehler />
            {startFehler}
          </div>
        )}
        <div className="zv-karten-liste" style={{ "--zv-liste-spalten": "2fr 1fr 1.4fr auto" } as CSSProperties}>
          <div className="zv-liste-kopf">
            <span>Account-Typ</span>
            <span>Kategorie</span>
            <span>Sieht</span>
            <span />
          </div>
          {sortiert.map((a) => (
            <div className="zv-info-karte" key={a.id}>
              <span className="zv-liste-zelle-titel">{a.name}</span>
              <span className="zv-liste-zelle" data-label="Kategorie">
                {a.kategorie === "extern" ? "Extern" : "Intern"}
              </span>
              <span className="zv-liste-zelle" data-label="Sieht">
                {a.istVollzugriff ? "Alles (Vollzugriff)" : a.reichweite === "eigene" ? "Nur eigene Klient:innen" : "Klient:innen der eigenen Standorte"}
              </span>
              <span className="zv-liste-zelle-aktionen">
                <button className="zv-btn zv-btn-sekundaer zv-btn-klein" type="button" disabled={startet !== null} onClick={() => void starten(a)}>
                  <IAnzeigenAls />
                  {startet === a.id ? "Startet…" : "Ansehen"}
                </button>
              </span>
            </div>
          ))}
        </div>
      </section>
      <section className="zv-einstellungen-abschnitt zv-einstellungen-abschnitt-breit">
        <h3>Rechte einer Person oder Position nachsehen</h3>
        <SimulationAnsicht benutzerListe={benutzerListe} positionen={positionen} orgUnitNamen={orgUnitNamen} />
      </section>
    </div>
  );
}
