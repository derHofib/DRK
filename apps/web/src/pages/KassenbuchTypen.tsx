import { CSSProperties, FormEvent, ReactNode, useEffect, useState } from "react";
import { VERWENDUNG_LABEL, verwendungVonTyp, type HauskontoArtDto, type KassenbuchungTypDto, type KassenbuchVerwendung } from "@zimmerakte/shared";
import { api, type TypRegelPayload } from "../api/client";
import { Modal } from "../components/Modal";
import { Leerzustand } from "../components/Leerzustand";
import {
  IAbbrechen,
  IAktivieren,
  IBearbeiten,
  IDeaktivieren,
  IFehler,
  IKassenbuch,
  ILeerKassenbuch,
  INeu,
  ISpeichern,
  IAusgabe,
  IHauskonto,
  ISpartopf,
  IAuszahlen,
} from "../components/icons";

const VERWENDUNG_TEXT: Record<KassenbuchVerwendung, string> = {
  auszahlen: "Bar mit Unterschrift oder per Überweisung.",
  einbehalten: "Bleibt beim Träger und geht auf ein Hauskonto.",
  ansparen: "Bleibt beim Träger im Spartopf der Person.",
  spartopf_auszahlen: "Für Anschaffungen, mit Freigabe.",
};
const VERWENDUNG_ICON: Record<KassenbuchVerwendung, ReactNode> = {
  auszahlen: <IAusgabe />,
  einbehalten: <IHauskonto />,
  ansparen: <ISpartopf />,
  spartopf_auszahlen: <IAuszahlen />,
};

/**
 * "Was passiert mit dem Geld?" (Teil 5, Migration 0095). Die Regel haengt an
 * der Art, damit beim Buchen niemand mehr entscheiden muss, ob Stromgeld bar
 * rausgeht oder im Haus bleibt -- die Art sagt es.
 */
function RegelFelder({ typ, hauskonten }: { typ: KassenbuchungTypDto | null; hauskonten: HauskontoArtDto[] }) {
  const start: KassenbuchVerwendung = typ ? verwendungVonTyp(typ) : "auszahlen";
  const [verwendung, setVerwendung] = useState<KassenbuchVerwendung>(start);
  const aktiveKonten = hauskonten.filter((h) => h.aktiv || h.id === typ?.hauskontoArtId);
  const [konto, setKonto] = useState<string>(typ?.hauskontoArtId ?? aktiveKonten[0]?.id ?? "");
  const kontoName = hauskonten.find((h) => h.id === konto)?.bezeichnung ?? "…";
  const abzugMoeglich = verwendung === "einbehalten" || verwendung === "ansparen";
  return (
    <>
      <fieldset className="zv-kb-feldgruppe">
        <legend>Was passiert mit dem Geld?</legend>
        <input type="hidden" name="verwendung" value={verwendung} />
        <div className="zv-kb-art" role="radiogroup" aria-label="Was passiert mit dem Geld?">
          {(Object.keys(VERWENDUNG_LABEL) as KassenbuchVerwendung[]).map((v) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={verwendung === v}
              className={verwendung === v ? "zv-kb-art-wahl active" : "zv-kb-art-wahl"}
              onClick={() => setVerwendung(v)}
            >
              {VERWENDUNG_ICON[v]}
              <span>
                <strong>{VERWENDUNG_LABEL[v]}</strong>
                <small>{VERWENDUNG_TEXT[v]}</small>
              </span>
            </button>
          ))}
        </div>
      </fieldset>
      {verwendung === "einbehalten" && (
        <>
          <div className="zv-field">
            <label htmlFor="typ-hauskonto">Auf welches Hauskonto?</label>
            {aktiveKonten.length === 0 ? (
              <p className="zv-hinweis">Noch kein Hauskonto angelegt. Bitte zuerst unter „Hauskonten“ eines anlegen.</p>
            ) : (
              <select id="typ-hauskonto" name="hauskontoArtId" value={konto} onChange={(e) => setKonto(e.target.value)} required>
                {aktiveKonten.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.bezeichnung}
                  </option>
                ))}
              </select>
            )}
            <small className="zv-sub">Das Haus ergibt sich aus der Belegung der Person am Buchungstag.</small>
          </div>
          <div className="zv-kb-regel-beispiel" aria-label="So wird gebucht">
            <strong>So wird gebucht, Beispiel 30,00 €</strong>
            <span>
              <IAusgabe /> Konto der Person, verfügbar <b className="zv-mono">−30,00 €</b>
            </span>
            <span>
              <IHauskonto /> Hauskonto {kontoName} des Hauses <b className="zv-mono zv-kb-einnahme">+30,00 €</b>
            </span>
            <small>Eine Umbuchung: kein Bargeld, keine Unterschrift. Auf der Quittung steht „einbehalten“.</small>
          </div>
        </>
      )}
      <fieldset className="zv-kb-feldgruppe">
        <legend>Weitere Angaben</legend>
        {abzugMoeglich && (
          <label className="zv-checkbox-zeile">
            <input type="checkbox" name="alsAbzug" defaultChecked={typ?.alsAbzug ?? true} />
            In der Auszahlungsregel als Abzug wählbar
          </label>
        )}
        <label className="zv-checkbox-zeile">
          <input type="checkbox" name="belegNoetig" defaultChecked={typ?.belegNoetig ?? verwendung === "spartopf_auszahlen"} />
          Beleg nötig (Kassenbon oder Rechnung anhängen)
        </label>
      </fieldset>
    </>
  );
}

function regelAusFormular(form: FormData): TypRegelPayload {
  const verwendung = String(form.get("verwendung") ?? "auszahlen") as KassenbuchVerwendung;
  return {
    verwendung,
    hauskontoArtId: verwendung === "einbehalten" ? String(form.get("hauskontoArtId") ?? "") || null : null,
    alsAbzug: (verwendung === "einbehalten" || verwendung === "ansparen") && form.get("alsAbzug") === "on",
    belegNoetig: form.get("belegNoetig") === "on",
  };
}

/**
 * Verwaltung der Kassenbuch-Typen eines Traegers -- bislang eine feste
 * Dreier-Auswahl (HZL/Einzahlung/Sonstiges), seit Migration 0035 frei durch
 * die Leitung erweiterbar. "Deaktivieren" ist bewusst kein Loeschen (siehe
 * kassenbuchung-typ.service.ts, aktualisieren()): bestehende Buchungen mit
 * diesem Typ bleiben unangetastet, er verschwindet nur aus der Auswahl beim
 * Anlegen einer neuen Buchung. Der Systemtyp "HZL" ist hier bewusst ohne
 * Bearbeiten/Deaktivieren-Aktion dargestellt -- daran haengt die
 * Wochenuebersicht und die Sperre gegen doppelte HZL-Auszahlung je
 * Klient/Kalenderwoche.
 */
export function KassenbuchTypen() {
  const [typen, setTypen] = useState<KassenbuchungTypDto[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [neuFormularOffen, setNeuFormularOffen] = useState(false);
  const [bearbeiteterTyp, setBearbeiteterTyp] = useState<KassenbuchungTypDto | null>(null);
  const [formFehler, setFormFehler] = useState<string | null>(null);
  const [wirdGespeichert, setWirdGespeichert] = useState(false);
  const [hauskonten, setHauskonten] = useState<HauskontoArtDto[]>([]);

  function laden() {
    api.kassenbuchungTypenListe().then(setTypen).catch((err) => setFehler(err.message));
    api.hauskonten().then(setHauskonten).catch(() => setHauskonten([]));
  }

  useEffect(laden, []);

  async function anlegen(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setFormFehler(null);
    setWirdGespeichert(true);
    try {
      await api.kassenbuchungTypAnlegen({
        bezeichnung: String(form.get("bezeichnung") ?? "").trim(),
        kommentarPflicht: form.get("kommentarPflicht") === "on",
        ...regelAusFormular(form),
      });
      setNeuFormularOffen(false);
      laden();
    } catch (err) {
      setFormFehler(err instanceof Error ? err.message : "Kassenbuch-Typ konnte nicht angelegt werden.");
    } finally {
      setWirdGespeichert(false);
    }
  }

  async function bearbeiten(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!bearbeiteterTyp) return;
    const form = new FormData(e.currentTarget);
    setFormFehler(null);
    setWirdGespeichert(true);
    try {
      await api.kassenbuchungTypAktualisieren(bearbeiteterTyp.id, {
        bezeichnung: String(form.get("bezeichnung") ?? "").trim(),
        kommentarPflicht: form.get("kommentarPflicht") === "on",
        ...(bearbeiteterTyp.istHzl ? {} : regelAusFormular(form)),
      });
      setBearbeiteterTyp(null);
      laden();
    } catch (err) {
      setFormFehler(err instanceof Error ? err.message : "Kassenbuch-Typ konnte nicht gespeichert werden.");
    } finally {
      setWirdGespeichert(false);
    }
  }

  async function aktivSchalten(typ: KassenbuchungTypDto) {
    try {
      await api.kassenbuchungTypAktualisieren(typ.id, { aktiv: !typ.aktiv });
      laden();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Kassenbuch-Typ konnte nicht geändert werden.");
    }
  }

  return (
    <div>
      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler">
          <IFehler />
          {fehler}
        </div>
      )}

      <div className="zv-seiten-kopf zv-seiten-kopf-ohne-titel">
        <button
          className="zv-btn"
          onClick={() => {
            setFormFehler(null);
            setNeuFormularOffen(true);
          }}
        >
          <INeu />
          Neuer Typ
        </button>
      </div>
      <p className="zv-sub" style={{ marginTop: -8, marginBottom: 16 }}>
        Legt fest, welche Typen beim Anlegen einer Kassenbuchung zur Auswahl stehen. Ist „Verwendungszweck
        Pflicht" nicht angehakt, heißt das Feld an einer Buchung dieses Typs „Kommentar" und ist optional.
      </p>

      {typen.length === 0 && !fehler ? (
        <Leerzustand icon={ILeerKassenbuch}>Noch keine Kassenbuch-Typen angelegt.</Leerzustand>
      ) : (
        <div className="zv-karten-liste" style={{ "--zv-liste-spalten": "2fr 2fr 1.4fr 1fr 1.6fr" } as CSSProperties}>
          <div className="zv-liste-kopf">
            <span>Bezeichnung</span>
            <span>Was passiert mit dem Geld?</span>
            <span>Feld</span>
            <span>Status</span>
            <span></span>
          </div>
          {typen.map((t) => (
            <div key={t.id} className="zv-info-karte">
              <span className="zv-liste-zelle-titel">
                <IKassenbuch style={{ verticalAlign: "-3px", marginRight: 6 }} />
                {t.bezeichnung}
                {t.istHzl && <span className="zv-sub-inline">Systemtyp</span>}
              </span>
              <span className="zv-liste-zelle" data-label="Was passiert mit dem Geld?">
                {t.istHzl ? (
                  "HZL an die Person"
                ) : (
                  <span className="zv-kb-regel-zelle">
                    {VERWENDUNG_ICON[verwendungVonTyp(t)]}
                    {verwendungVonTyp(t) === "einbehalten" ? `Einbehalten, Hauskonto ${t.hauskontoBezeichnung ?? ""}` : VERWENDUNG_LABEL[verwendungVonTyp(t)]}
                    {t.alsAbzug && <span className="zv-pill zv-pill-neutral">Abzug</span>}
                    {t.belegNoetig && <span className="zv-pill zv-pill-neutral">Beleg</span>}
                  </span>
                )}
              </span>
              <span className="zv-liste-zelle" data-label="Feld">
                {t.kommentarPflicht ? "Verwendungszweck (Pflicht)" : "Kommentar (optional)"}
              </span>
              <span className="zv-liste-zelle" data-label="Status">
                <span className={`zv-pill ${t.aktiv ? "zv-pill-zugeordnet" : "zv-pill-neutral"}`}>
                  {t.aktiv ? "Aktiv" : "Inaktiv"}
                </span>
              </span>
              <span className="zv-liste-zelle-aktionen">
                {!t.istHzl && (
                  <>
                    <button
                      className="zv-link-btn"
                      onClick={() => {
                        setFormFehler(null);
                        setBearbeiteterTyp(t);
                      }}
                    >
                      <IBearbeiten />
                      Bearbeiten
                    </button>
                    <button className="zv-link-btn" onClick={() => aktivSchalten(t)}>
                      {t.aktiv ? (
                        <>
                          <IDeaktivieren />
                          Deaktivieren
                        </>
                      ) : (
                        <>
                          <IAktivieren />
                          Aktivieren
                        </>
                      )}
                    </button>
                  </>
                )}
              </span>
            </div>
          ))}
        </div>
      )}

      {neuFormularOffen && (
        <Modal titel="Neue Buchungsart" onClose={() => setNeuFormularOffen(false)}>
          <form onSubmit={anlegen}>
            {formFehler && (
              <div className="zv-hinweis zv-hinweis-fehler">
                <IFehler />
                {formFehler}
              </div>
            )}
            <div className="zv-field">
              <label htmlFor="typ-bezeichnung">Bezeichnung</label>
              <input id="typ-bezeichnung" name="bezeichnung" placeholder="z. B. Fahrtkosten" required autoFocus />
            </div>
            <label className="zv-checkbox-zeile">
              <input type="checkbox" name="kommentarPflicht" defaultChecked />
              Verwendungszweck ist Pflicht (sonst „Kommentar", optional)
            </label>
            <RegelFelder typ={null} hauskonten={hauskonten} />
            <button className="zv-btn zv-btn-block" type="submit" disabled={wirdGespeichert} style={{ marginTop: 16 }}>
              <ISpeichern />
              {wirdGespeichert ? "Speichert…" : "Typ anlegen"}
            </button>
          </form>
        </Modal>
      )}

      {bearbeiteterTyp && (
        <Modal titel="Buchungsart bearbeiten" onClose={() => setBearbeiteterTyp(null)}>
          <form onSubmit={bearbeiten}>
            {formFehler && (
              <div className="zv-hinweis zv-hinweis-fehler">
                <IFehler />
                {formFehler}
              </div>
            )}
            <div className="zv-field">
              <label htmlFor="typ-bearbeiten-bezeichnung">Bezeichnung</label>
              <input
                id="typ-bearbeiten-bezeichnung"
                name="bezeichnung"
                defaultValue={bearbeiteterTyp.bezeichnung}
                required
                autoFocus
              />
            </div>
            <label className="zv-checkbox-zeile">
              <input type="checkbox" name="kommentarPflicht" defaultChecked={bearbeiteterTyp.kommentarPflicht} />
              Verwendungszweck ist Pflicht (sonst „Kommentar", optional)
            </label>
            {!bearbeiteterTyp.istHzl && <RegelFelder typ={bearbeiteterTyp} hauskonten={hauskonten} />}
            <div className="zv-vorschau-zeile" style={{ marginTop: 16 }}>
              <button className="zv-btn" type="submit" disabled={wirdGespeichert}>
                <ISpeichern />
                {wirdGespeichert ? "Speichert…" : "Speichern"}
              </button>
              <button className="zv-btn zv-btn-still" type="button" onClick={() => setBearbeiteterTyp(null)}>
                <IAbbrechen />
                Abbrechen
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
