import type { KassenbuchUeberblickDto } from "@zimmerakte/shared";
import { formatBetrag } from "../../format";

/**
 * Kopf des Kassenbuchs: was heute in den Kassen ist. Ersetzt die
 * Monatsrechnung (Wunsch 03.12.2026): mit einem Monat als Ausgangspunkt war
 * Anfang des Monats fast alles leer, und Dennis will nicht nach Monaten
 * suchen. Die Monatsrechnung lebt im Monatsabschluss-PDF je Person weiter.
 *
 * Getrennt nach Konten der Klient:innen und Hauskassen: die Hauskasse
 * gehoert dem Haus (Migration 0030), eine gemeinsame Summe laese sich wie
 * Geld der Klient:innen.
 */
export function Bestaende({ ueberblick, hinweis }: { ueberblick: KassenbuchUeberblickDto | null; hinweis?: string }) {
  const konten = ueberblick?.konten ?? [];
  const haeuser = ueberblick?.hauskassen ?? [];
  const summeKonten = konten.reduce((s, k) => s + k.standCent, 0);
  const summeHaeuser = haeuser.reduce((s, h) => s + h.standCent, 0);
  const unterNull = konten.filter((k) => k.standCent < 0).length;
  const zahl = (wert: number) => (ueberblick ? formatBetrag(wert) : "…");
  return (
    <section className="zv-kb-rechnung zv-kb-bestaende" aria-label="Bestand heute">
      <dl className="zv-kb-rechnung-zahlen" aria-busy={ueberblick === null}>
        <div>
          <dt>Konten der Klient:innen</dt>
          <dd className={`zv-mono${summeKonten < 0 ? " zv-kb-negativ" : ""}`} data-pruef="bestand-konten">
            {zahl(summeKonten)}
          </dd>
          <dd className="zv-kb-rechnung-fuss">
            {konten.length} {konten.length === 1 ? "Person" : "Personen"}
            {hinweis ? ` ${hinweis}` : ""}
          </dd>
        </div>
        <div>
          <dt>Hauskassen</dt>
          <dd className="zv-mono" data-pruef="bestand-haeuser">
            {zahl(summeHaeuser)}
          </dd>
          <dd className="zv-kb-rechnung-fuss">
            {haeuser.length} {haeuser.length === 1 ? "Haus" : "Häuser"}
          </dd>
        </div>
        {(ueberblick?.spartoepfeCent ?? 0) !== 0 && (
          <div>
            <dt>Spartöpfe</dt>
            <dd className="zv-mono" data-pruef="bestand-spartoepfe">
              {zahl(ueberblick!.spartoepfeCent)}
            </dd>
            <dd className="zv-kb-rechnung-fuss">auf dem Trägerkonto, nicht in der Kasse</dd>
          </div>
        )}
        <div className="zv-kb-rechnung-ende">
          <dt>Stand unter null</dt>
          <dd className={`zv-mono${unterNull > 0 ? " zv-kb-negativ" : ""}`}>{ueberblick ? unterNull : "…"}</dd>
          <dd className="zv-kb-rechnung-fuss">{unterNull === 1 ? "Person, Einnahme fehlt?" : "Personen"}</dd>
        </div>
      </dl>
    </section>
  );
}
