import { useEffect, useState } from "react";
import type { HausDetailDto, HausUebersichtDto } from "@zimmerakte/shared";
import { api } from "../../api/client";
import { formatBetrag } from "../../format";
import { IFehler, IHauskonto, IKlienten, IStandort, IVor, IZurueckPfeil } from "../icons";
import { formatMitVorzeichen } from "./kassenbuch-logik";

const MONAT_KURZ = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];

/**
 * Häuser (Teil 5, Migration 0095; Dennis: "Buchungskreise je Standort"): je
 * Haus die Hauskasse (Bargeld), jedes Hauskonto (z. B. Strom) und die Konten
 * der Klient:innen. Ein Jahr ist der Zeitraum, weil Abschläge und die
 * Jahresabrechnung der Stadtwerke im Jahr gedacht werden -- nicht weil das
 * Kassenbuch nach Monaten sortiert (das will Dennis ausdrücklich nicht).
 */
export function HaeuserAnsicht({ standortFilter }: { standortFilter: string }) {
  const jetzt = new Date().getFullYear();
  const [jahr, setJahr] = useState(jetzt);
  const [haeuser, setHaeuser] = useState<HausUebersichtDto[] | null>(null);
  const [offen, setOffen] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const von = `${jahr}-01-01`;
  const bis = `${jahr}-12-31`;

  useEffect(() => {
    setFehler(null);
    api
      .haeuser(von, bis)
      .then(setHaeuser)
      .catch((e) => setFehler(e instanceof Error ? e.message : "Häuser konnten nicht geladen werden."));
  }, [von, bis]);

  const jahrWahl = (
    <div className="zv-kb-chips" role="radiogroup" aria-label="Jahr">
      {[jetzt - 1, jetzt].map((j) => (
        <button key={j} type="button" role="radio" aria-checked={jahr === j} className={jahr === j ? "zv-kb-chip active" : "zv-kb-chip"} onClick={() => setJahr(j)}>
          {j}
        </button>
      ))}
    </div>
  );

  if (fehler) {
    return (
      <div className="zv-hinweis zv-hinweis-fehler">
        <IFehler />
        {fehler}
      </div>
    );
  }
  if (offen) return <HausDetail standortId={offen} jahr={jahr} jahrWahl={jahrWahl} onZurueck={() => setOffen(null)} />;

  const liste = (haeuser ?? []).filter((h) => !standortFilter || h.standortId === standortFilter);
  return (
    <div className="zv-kb-haeuser" data-pruefung="haeuser">
      <div className="zv-kb-abschnitt-kopf">
        <span className="zv-kb-klein">Stand heute · Bewegungen {jahr}</span>
        {jahrWahl}
      </div>
      <div className="zv-kb-hauskassen">
        {liste.map((h) => (
          <section key={h.standortId} className="zv-kb-hauskasse zv-kb-haus-karte" aria-label={`Haus ${h.standortName}`}>
            <h3>
              <IStandort />
              {h.standortName}
              {h.kostenstelle && <span className="zv-kb-klein">KST {h.kostenstelle}</span>}
            </h3>
            <ul className="zv-kb-art-liste">
              {h.konten.map((k) => (
                <li key={k.hauskontoArtId ?? "kasse"} className="zv-kb-art-zeile">
                  <span>
                    {k.hauskontoArtId ? <IHauskonto className="zv-kb-icon-inline" /> : null}
                    {k.bezeichnung}
                  </span>
                  <span className={`zv-mono${k.standCent < 0 ? " zv-kb-unter-null" : ""}`}>{formatBetrag(k.standCent)}</span>
                </li>
              ))}
              <li className="zv-kb-art-zeile">
                <span>
                  <IKlienten className="zv-kb-icon-inline" />
                  Klient:innen ({h.klientAnzahl})
                </span>
                <span className="zv-mono">{formatBetrag(h.klientKontenCent)}</span>
              </li>
            </ul>
            <button type="button" className="zv-link-btn" onClick={() => setOffen(h.standortId)}>
              Übersicht {jahr}
              <IVor />
            </button>
          </section>
        ))}
      </div>
    </div>
  );
}

function HausDetail({ standortId, jahr, jahrWahl, onZurueck }: { standortId: string; jahr: number; jahrWahl: JSX.Element; onZurueck: () => void }) {
  const [haus, setHaus] = useState<HausDetailDto | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  useEffect(() => {
    api
      .haus(standortId, `${jahr}-01-01`, `${jahr}-12-31`)
      .then(setHaus)
      .catch((e) => setFehler(e instanceof Error ? e.message : "Das Haus konnte nicht geladen werden."));
  }, [standortId, jahr]);

  if (fehler)
    return (
      <div className="zv-hinweis zv-hinweis-fehler">
        <IFehler />
        {fehler}
      </div>
    );
  if (!haus) return <p className="zv-kb-klein">Lädt …</p>;
  const mitAbschlag = haus.konten.filter((k) => k.hauskontoArtId && k.abschlagCent !== null);
  const einnahmen = haus.posten.filter((p) => p.einnahmenCent > 0);
  const ausgaben = haus.posten.filter((p) => p.ausgabenCent > 0);
  const kontoName = (id: string | null) => (id ? haus.konten.find((k) => k.hauskontoArtId === id)?.bezeichnung : "Hauskasse");
  const postenName = (p: { bezeichnung: string; hauskontoArtId: string | null }) => `${p.bezeichnung} · ${kontoName(p.hauskontoArtId) ?? ""}`;
  const ergebnis = haus.posten.reduce((s, p) => s + p.einnahmenCent - p.ausgabenCent, 0);

  return (
    <div className="zv-kb-haus-detail" data-pruefung="haus-detail">
      <div className="zv-kb-abschnitt-kopf">
        <button type="button" className="zv-link-btn" onClick={onZurueck}>
          <IZurueckPfeil />
          Häuser
        </button>
        {jahrWahl}
      </div>
      <h3 className="zv-kb-haus-titel">{haus.standortName}</h3>
      <div className="zv-kb-hauskassen">
        {haus.konten.map((k) => (
          <section key={k.hauskontoArtId ?? "kasse"} className="zv-kb-hauskasse">
            <p className="zv-kb-kachel-titel">
              {k.hauskontoArtId ? <IHauskonto /> : <IStandort />}
              {k.bezeichnung}
            </p>
            <p className={`zv-kb-stand-gross zv-mono${k.standCent < 0 ? " zv-kb-unter-null" : ""}`}>{formatBetrag(k.standCent)}</p>
            <p className="zv-kb-klein">
              {k.hauskontoArtId
                ? `${formatBetrag(k.einnahmenCent)} einbehalten · ${formatBetrag(k.ausgabenCent)} bezahlt${k.abschlagCent !== null ? ` · ${formatBetrag(k.abschlagCent)} Abschläge` : ""}`
                : "Bargeld heute"}
            </p>
          </section>
        ))}
        <section className="zv-kb-hauskasse">
          <p className="zv-kb-kachel-titel">
            <IKlienten />
            Klient:innen
          </p>
          <p className="zv-kb-stand-gross zv-mono">{formatBetrag(haus.klientKontenCent)}</p>
          <p className="zv-kb-klein">
            {haus.klientAnzahl} Konten · {formatBetrag(haus.klientAngespartCent)} angespart
          </p>
        </section>
      </div>

      <div className="zv-kb-haus-raster">
        <div>
          {mitAbschlag.map((k) => (
            <AbschlagDiagramm key={k.hauskontoArtId} haus={haus} kontoId={k.hauskontoArtId!} name={k.bezeichnung} />
          ))}
        </div>
        <section className="zv-kb-hauskasse" aria-label={`Einnahmen und Ausgaben ${jahr}`}>
          <h4 className="zv-kb-plan-titel">Einnahmen und Ausgaben {jahr}</h4>
          <table className="zv-table zv-kb-posten">
            <tbody>
              <tr>
                <th colSpan={2} className="zv-kb-posten-gruppe">Einnahmen</th>
              </tr>
              {einnahmen.map((p) => (
                <tr key={`e-${p.bezeichnung}-${p.hauskontoArtId}`}>
                  <td>{postenName(p)}</td>
                  <td className="zv-num">{formatMitVorzeichen(p.einnahmenCent)}</td>
                </tr>
              ))}
              <tr>
                <th colSpan={2} className="zv-kb-posten-gruppe">Ausgaben</th>
              </tr>
              {ausgaben.map((p) => (
                <tr key={`a-${p.bezeichnung}-${p.hauskontoArtId}`}>
                  <td>{postenName(p)}</td>
                  <td className="zv-num">{formatMitVorzeichen(-p.ausgabenCent)}</td>
                </tr>
              ))}
              <tr className="zv-kb-posten-summe">
                <td>Ergebnis {jahr}</td>
                <td className="zv-num">{formatMitVorzeichen(ergebnis)}</td>
              </tr>
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
}

/**
 * Einbehalten (z. B. Stromgeld) neben dem Abschlag je Monat. Zwei Reihen auf
 * EINER Achse in Euro; der Abschlag ist zusätzlich nur umrandet statt gefüllt,
 * damit die Reihen nicht allein an der Farbe hängen. Jede Säule trägt ihren
 * Wert als Tooltip, darunter steht dieselbe Rechnung als Tabelle.
 */
function AbschlagDiagramm({ haus, kontoId, name }: { haus: HausDetailDto; kontoId: string; name: string }) {
  const reihen = haus.monate.map((m) => {
    const k = m.konten.find((x) => x.hauskontoArtId === kontoId);
    return { monat: m.monat, ein: k?.einnahmenCent ?? 0, abschlag: k?.abschlagCent ?? 0 };
  });
  const max = Math.max(1, ...reihen.map((r) => Math.max(r.ein, r.abschlag)));
  const summeEin = reihen.reduce((s, r) => s + r.ein, 0);
  const summeAb = reihen.reduce((s, r) => s + r.abschlag, 0);
  const deckung = summeAb > 0 ? Math.round((summeEin / summeAb) * 100) : null;
  const mitAbschlagMonate = reihen.filter((r) => r.abschlag > 0).length;
  const fehlt = mitAbschlagMonate > 0 ? Math.round((summeAb - summeEin) / mitAbschlagMonate) : 0;
  return (
    <section className="zv-kb-hauskasse zv-kb-diagramm" aria-label={`${name}: einbehalten und Abschlag je Monat`}>
      <div className="zv-kb-abschnitt-kopf">
        <span>
          <strong>{name}: einbehalten und Abschlag je Monat</strong>
          {deckung !== null && <span className="zv-kb-klein"> · Deckung {deckung} %</span>}
        </span>
        <span className="zv-kb-legende">
          <span>
            <i className="zv-kb-legende-ein" aria-hidden="true" />
            einbehalten
          </span>
          <span>
            <i className="zv-kb-legende-abschlag" aria-hidden="true" />
            Abschlag
          </span>
        </span>
      </div>
      <div className="zv-kb-saeulen" role="img" aria-label={`Deckung ${deckung ?? "–"} %`}>
        {reihen.map((r) => (
          <div key={r.monat} className="zv-kb-saeulen-monat">
            <div className="zv-kb-saeulen-paar">
              <span
                className="zv-kb-saeule zv-kb-saeule-ein"
                style={{ height: `${(r.ein / max) * 100}%` }}
                title={`${MONAT_KURZ[Number(r.monat.slice(5, 7)) - 1]}: ${formatBetrag(r.ein)} einbehalten`}
              />
              <span
                className="zv-kb-saeule zv-kb-saeule-abschlag"
                style={{ height: `${(r.abschlag / max) * 100}%` }}
                title={`${MONAT_KURZ[Number(r.monat.slice(5, 7)) - 1]}: ${formatBetrag(r.abschlag)} Abschlag`}
              />
            </div>
            <span className="zv-kb-klein">{MONAT_KURZ[Number(r.monat.slice(5, 7)) - 1]}</span>
          </div>
        ))}
      </div>
      {fehlt > 0 && (
        <div className="zv-hinweis zv-hinweis-achtung">
          <IFehler />
          <span>
            <strong>Es fehlen im Schnitt {formatBetrag(fehlt)} im Monat.</strong> Bei {haus.klientAnzahl} Klient:innen bräuchte es{" "}
            {haus.klientAnzahl > 0 ? formatBetrag(Math.ceil(summeAb / mitAbschlagMonate / haus.klientAnzahl)) : "–"} je Person, um den Abschlag zu decken.
          </span>
        </div>
      )}
      <details>
        <summary className="zv-kb-klein">Als Tabelle</summary>
        <table className="zv-table">
          <thead>
            <tr>
              <th>Monat</th>
              <th className="zv-num">Einbehalten</th>
              <th className="zv-num">Abschlag</th>
            </tr>
          </thead>
          <tbody>
            {reihen.map((r) => (
              <tr key={r.monat}>
                <td>{MONAT_KURZ[Number(r.monat.slice(5, 7)) - 1]}</td>
                <td className="zv-num">{formatBetrag(r.ein)}</td>
                <td className="zv-num">{formatBetrag(r.abschlag)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
