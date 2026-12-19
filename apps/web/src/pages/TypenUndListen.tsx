import { useState } from "react";
import type { EinstellungenRechteDto } from "@zimmerakte/shared";
import { KassenbuchTypen } from "./KassenbuchTypen";
import { Hauskonten } from "./Hauskonten";
import { FesteKosten } from "./FesteKosten";
import { AbwesenheitGruendeVerwaltung, LeistungsartenVerwaltung, ZimmerMerkmaleVerwaltung } from "./ListenVerwaltung";
import { TerminTypen } from "./TerminTypen";
import { AemterVerwaltung } from "./AemterVerwaltung";
import { MitarbeiterVorlagen } from "./MitarbeiterVorlagen";
import { AufnahmeVorlagen } from "./AufnahmeVorlagen";
import { ZimmerVorlagenVerwaltung } from "./zimmer/ZimmerVorlagenVerwaltung";

type Liste = "termintypen" | "abwesenheit" | "buchungstypen" | "hauskonten" | "festeKosten" | "leistungsarten" | "aemter" | "aufnahmevorlagen" | "mitarbeiterVorlagen" | "zimmermerkmale" | "zimmervorlagen";

interface ListenEintrag {
  wert: Liste;
  label: string;
  gruppe: string;
}

/**
 * "Typen & Listen" (Wunsch Dennis, 21.11.2026: "das ganze bitte nur auf
 * einer Seite sauber organisiert"): alle Auswahllisten des Traegers an einem
 * Ort, links nach Bereich gruppiert. Neue Listen kommen hier dazu statt als
 * eigener Menuepunkt.
 *
 * Termin- und Buchungstypen erscheinen nur mit ihrem Recht. Abwesenheitsgruende
 * und Leistungsarten zeigt die Seite allen, die hierher kommen -- seit
 * migrations/0092 sind sie aenderbar, und wer das Recht nicht hat, sieht
 * wenigstens, welche Eintraege es gibt und welche warum gesperrt sind.
 * Verbindlich prueft jeweils der Service.
 */
export function TypenUndListen({ rechte }: { rechte: EinstellungenRechteDto | null }) {
  const listen: ListenEintrag[] = [
    ...(rechte?.termintypen ? [{ wert: "termintypen" as const, label: "Termintypen", gruppe: "Kalender" }] : []),
    { wert: "abwesenheit", label: "Abwesenheitsgründe", gruppe: "Kalender" },
    ...(rechte?.kassenbuch
      ? [
          { wert: "buchungstypen" as const, label: "Buchungsarten", gruppe: "Geld" },
          { wert: "hauskonten" as const, label: "Hauskonten", gruppe: "Geld" },
        ]
      : []),
    // Eigenes Recht (0116): wer festlegt, was vom HZL abgezogen wird, muss
    // keine Buchungsarten pflegen duerfen.
    ...(rechte?.festeKosten ? [{ wert: "festeKosten" as const, label: "Feste Kosten", gruppe: "Geld" }] : []),
    { wert: "leistungsarten", label: "Leistungsarten", gruppe: "Stunden" },
    { wert: "aemter", label: "Ämter", gruppe: "Klient:innen" },
    { wert: "aufnahmevorlagen", label: "Aufnahme-Vorlagen", gruppe: "Klient:innen" },
    ...(rechte?.mitarbeiterVorlagen ? [{ wert: "mitarbeiterVorlagen" as const, label: "Mitarbeiter-Vorlagen", gruppe: "Personal" }] : []),
    // Nur mit Recht: anders als Abwesenheitsgruende brauchen Betreuer:innen
    // die Liste nicht zu sehen -- sie begegnen Merkmalen nur am Zimmer.
    ...(rechte?.zimmer
      ? [
          { wert: "zimmermerkmale" as const, label: "Zimmer-Merkmale", gruppe: "Einrichtungen" },
          { wert: "zimmervorlagen" as const, label: "Zimmer-Vorlagen", gruppe: "Einrichtungen" },
        ]
      : []),
  ];
  const [gewaehlt, setGewaehlt] = useState<Liste | null>(null);
  const aktiv = listen.find((l) => l.wert === gewaehlt) ?? listen[0];
  const gruppen = [...new Set(listen.map((l) => l.gruppe))];

  return (
    <div className="zv-typen-seite">
      <nav className="zv-typen-nav" aria-label="Listen">
        {gruppen.map((g) => (
          <div key={g} className="zv-typen-nav-gruppe">
            <span className="zv-typen-nav-titel">{g}</span>
            {listen
              .filter((l) => l.gruppe === g)
              .map((l) => (
                <button
                  key={l.wert}
                  type="button"
                  className={`zv-typen-nav-punkt${l.wert === aktiv.wert ? " aktiv" : ""}`}
                  aria-current={l.wert === aktiv.wert ? "page" : undefined}
                  onClick={() => setGewaehlt(l.wert)}
                >
                  {l.label}
                </button>
              ))}
          </div>
        ))}
      </nav>
      <section className="zv-typen-inhalt" aria-label={aktiv.label}>
        {aktiv.wert === "termintypen" && <TerminTypen />}
        {aktiv.wert === "buchungstypen" && (
          <>
            <h3 className="zv-typen-titel">Buchungsarten</h3>
            <KassenbuchTypen />
          </>
        )}
        {aktiv.wert === "hauskonten" && (
          <>
            <h3 className="zv-typen-titel">Hauskonten</h3>
            <Hauskonten />
          </>
        )}
        {aktiv.wert === "festeKosten" && (
          <>
            <h3 className="zv-typen-titel">Feste Kosten</h3>
            <FesteKosten />
          </>
        )}
        {aktiv.wert === "abwesenheit" && <AbwesenheitGruendeVerwaltung darf={!!rechte?.termintypen} />}
        {aktiv.wert === "leistungsarten" && <LeistungsartenVerwaltung darf={!!rechte?.stunden} />}
        {aktiv.wert === "aemter" && <AemterVerwaltung darf={!!rechte?.aemter} />}
        {aktiv.wert === "aufnahmevorlagen" && <AufnahmeVorlagen darf={!!rechte?.klientVorlagen} />}
        {aktiv.wert === "mitarbeiterVorlagen" && <MitarbeiterVorlagen />}
        {aktiv.wert === "zimmermerkmale" && <ZimmerMerkmaleVerwaltung darf={!!rechte?.zimmer} />}
        {aktiv.wert === "zimmervorlagen" && <ZimmerVorlagenVerwaltung darf={!!rechte?.zimmer} />}
      </section>
    </div>
  );
}
