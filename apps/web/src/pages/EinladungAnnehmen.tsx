import { FormEvent, useEffect, useState } from "react";
import type { EinladungInfoDto, EinladungTotpDto } from "@zimmerakte/shared";
import { PASSWORT_MIN_LAENGE } from "@zimmerakte/shared";
import { ApiFehler, api } from "../api/client";
import { FehlerHinweis, LinkKarte } from "../components/PasswortFestlegen";
import { PasswortEingabe } from "../components/PasswortEingabe";
import { IBestaetigen, IErfolg } from "../components/icons";

const LINK_UNGUELTIG_MITARBEITENDE =
  "Der Link ist ungültig, abgelaufen oder schon benutzt. Bitte frag deine Leitung nach einer neuen Einladung.";

/**
 * Einladung annehmen (Migration 0105): wer neu ist, legt hier das eigene
 * Passwort fest und richtet, wenn der Träger das verlangt, gleich die
 * Zwei-Faktor-Anmeldung ein. Läuft wie die Reset-Seite unabhängig vom
 * Login-Zustand (App.tsx). Name und Träger stehen oben, damit die Person
 * weiß, wo sie ist -- gerade wenn sie den Code im Einstellungsgespräch
 * gescannt hat.
 *
 * Das 2FA-Geheimnis wird erst beim Annehmen gespeichert: wer die Seite vorher
 * schließt, hinterlässt kein halb eingerichtetes Geheimnis am Konto.
 */
export function EinladungAnnehmen({ token, onFertig }: { token: string; onFertig: (vorbelegung: { traegerKennung: string; email: string }) => void }) {
  const [info, setInfo] = useState<EinladungInfoDto | null>(null);
  const [ungueltig, setUngueltig] = useState(false);
  const [schritt, setSchritt] = useState<"passwort" | "zweifaktor" | "fertig">("passwort");
  const [passwort, setPasswort] = useState("");
  const [wiederholung, setWiederholung] = useState("");
  const [sichtbar, setSichtbar] = useState(false);
  const [totp, setTotp] = useState<EinladungTotpDto | null>(null);
  const [code, setCode] = useState("");
  const [fehler, setFehler] = useState<string | null>(null);
  const [ladt, setLadt] = useState(false);

  useEffect(() => {
    api.einladungInfo(token).then(setInfo).catch(() => setUngueltig(true));
  }, [token]);

  function fehlerText(err: unknown) {
    return err instanceof ApiFehler && err.status === 401 ? LINK_UNGUELTIG_MITARBEITENDE : err instanceof Error ? err.message : LINK_UNGUELTIG_MITARBEITENDE;
  }

  async function annehmen(mitTotp?: { secret: string; code: string }) {
    setLadt(true);
    setFehler(null);
    try {
      await api.einladungAnnehmen(token, passwort, mitTotp);
      setSchritt("fertig");
    } catch (err) {
      setFehler(fehlerText(err));
    } finally {
      setLadt(false);
    }
  }

  async function passwortWeiter(e: FormEvent) {
    e.preventDefault();
    setFehler(null);
    if (passwort.length < PASSWORT_MIN_LAENGE) {
      setFehler(`Das Passwort braucht mindestens ${PASSWORT_MIN_LAENGE} Zeichen.`);
      return;
    }
    if (passwort !== wiederholung) {
      setFehler("Die beiden Passwörter sind nicht gleich.");
      return;
    }
    if (!info?.zweiFaktorPflicht) {
      await annehmen();
      return;
    }
    setLadt(true);
    try {
      setTotp(await api.einladungTotp(token));
      setSchritt("zweifaktor");
    } catch (err) {
      setFehler(fehlerText(err));
    } finally {
      setLadt(false);
    }
  }

  async function zweifaktorFertig(e: FormEvent) {
    e.preventDefault();
    if (!totp) return;
    await annehmen({ secret: totp.secret, code: code.replace(/\s/g, "") });
  }

  if (ungueltig) {
    return (
      <div className="zv-shell">
        <div className="zv-card">
          <LinkKarte untertitel="Einladung">
            <FehlerHinweis text={LINK_UNGUELTIG_MITARBEITENDE} />
          </LinkKarte>
        </div>
      </div>
    );
  }
  if (!info) {
    return (
      <div className="zv-shell">
        <div className="zv-card">
          <LinkKarte untertitel="Einladung wird geprüft…">{null}</LinkKarte>
        </div>
      </div>
    );
  }

  const vorname = info.name.split(/\s+/)[0];
  const schritte = info.zweiFaktorPflicht ? 2 : 1;

  if (schritt === "fertig") {
    return (
      <div className="zv-shell">
        <div className="zv-card">
          <LinkKarte untertitel="Fertig">
            <div className="zv-hinweis zv-hinweis-erfolg">
              <IErfolg />
              Dein Zugang ist eingerichtet. Melde dich jetzt mit deiner E-Mail und deinem neuen Passwort an.
            </div>
            <dl className="zv-einladung-angaben">
              <dt>Träger-Kennung</dt>
              <dd className="zv-mono">{info.traegerKennung}</dd>
              <dt>E-Mail</dt>
              <dd>{info.email}</dd>
            </dl>
            <button
              className="zv-btn zv-btn-block"
              onClick={() => onFertig({ traegerKennung: info.traegerKennung, email: info.email })}
            >
              Zur Anmeldung
            </button>
          </LinkKarte>
        </div>
      </div>
    );
  }

  return (
    <div className="zv-shell">
      <form className="zv-card" onSubmit={schritt === "passwort" ? passwortWeiter : zweifaktorFertig}>
        <LinkKarte untertitel={schritt === "passwort" ? `Willkommen, ${vorname}` : "Anmeldung absichern"}>
          {schritte > 1 && (
            <div className="zv-einladung-schritte" aria-label={`Schritt ${schritt === "passwort" ? 1 : 2} von 2`}>
              <span className="zv-aktiv" />
              <span className={schritt === "zweifaktor" ? "zv-aktiv" : ""} />
            </div>
          )}
          {fehler && <FehlerHinweis text={fehler} />}

          {schritt === "passwort" ? (
            <>
              <p style={{ marginTop: 0 }}>
                <strong>{info.traegerName}</strong> hat dich eingeladen. Leg dein Passwort fest; es braucht mindestens{" "}
                {PASSWORT_MIN_LAENGE} Zeichen. Niemand außer dir kennt es.
              </p>
              <div className="zv-field">
                <label htmlFor="einladung-email">E-Mail</label>
                <input id="einladung-email" value={info.email} readOnly autoComplete="username" />
              </div>
              <div className="zv-field">
                <label htmlFor="einladung-passwort">Neues Passwort</label>
                <PasswortEingabe
                  id="einladung-passwort"
                  sichtbar={sichtbar}
                  onSichtbarWechseln={() => setSichtbar((s) => !s)}
                  value={passwort}
                  onChange={(e) => setPasswort(e.target.value)}
                  autoComplete="new-password"
                  minLength={PASSWORT_MIN_LAENGE}
                  autoFocus
                  required
                />
              </div>
              <div className="zv-field">
                <label htmlFor="einladung-wiederholung">Passwort noch einmal</label>
                <input
                  id="einladung-wiederholung"
                  type={sichtbar ? "text" : "password"}
                  value={wiederholung}
                  onChange={(e) => setWiederholung(e.target.value)}
                  autoComplete="new-password"
                  minLength={PASSWORT_MIN_LAENGE}
                  required
                />
              </div>
              <button className="zv-btn zv-btn-block" type="submit" disabled={ladt}>
                <IBestaetigen />
                {ladt ? "Speichert…" : info.zweiFaktorPflicht ? "Weiter" : "Passwort festlegen"}
              </button>
            </>
          ) : (
            <>
              <p style={{ marginTop: 0 }}>
                Du arbeitest mit Sozialdaten. Deshalb fragt die Anmeldung zusätzlich nach einem Code aus einer
                Authenticator-App (z. B. Google Authenticator, Microsoft Authenticator). Scanne den Code mit der App und
                gib die sechs Ziffern ein.
              </p>
              {totp && (
                <div className="zv-einladung-qr">
                  <img src={totp.qrCodeDataUrl} alt="QR-Code für die Authenticator-App" width={180} height={180} />
                  <p className="zv-mono">{totp.secret}</p>
                </div>
              )}
              <div className="zv-field">
                <label htmlFor="einladung-code">Code aus der App</label>
                <input
                  id="einladung-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  autoFocus
                  required
                />
              </div>
              <button className="zv-btn zv-btn-block" type="submit" disabled={ladt}>
                <IBestaetigen />
                {ladt ? "Speichert…" : "Fertig, zur Anmeldung"}
              </button>
              <button
                type="button"
                className="zv-btn zv-btn-sekundaer zv-btn-block"
                style={{ marginTop: 8 }}
                onClick={() => {
                  setFehler(null);
                  setSchritt("passwort");
                }}
              >
                Zurück
              </button>
            </>
          )}
        </LinkKarte>
      </form>
    </div>
  );
}
