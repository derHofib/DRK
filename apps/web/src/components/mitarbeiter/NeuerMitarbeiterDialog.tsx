import { FormEvent, useEffect, useState } from "react";
import type { BenutzerAehnlichDto, BenutzerAngelegtDto } from "@zimmerakte/shared";
import { api } from "../../api/client";
import { formatDatum } from "../../format";
import { Modal } from "../Modal";
import { IAktivieren, IFehler, IInfo, IMail, IPasswort, IPerson, ISpeichern } from "../icons";

/**
 * "Neuer Mitarbeiter" (Konzept mitarbeiter-anlage, Stufe 1): kein
 * Initialpasswort mehr, stattdessen Einladungslink (Migration 0105). Der
 * Dialog ist in Abschnitte gegliedert wie "Neue Klient:in"; weitere
 * Abschnitte (Rang, Arbeitszeit) kommen in Stufe 2 dazu.
 *
 * Doppelte Konten: bei Mitarbeitenden ist die typische Doppelung die
 * Rueckkehr. Passt Name oder E-Mail zu einem deaktivierten Konto, bietet der
 * Dialog an, es wieder zu aktivieren -- Verlauf, Tagesberichte und
 * Arbeitszeitkonto bleiben dann an einer Person. Ein Hinweis, keine Sperre.
 */
export function NeuerMitarbeiterDialog({
  onClose,
  onAngelegt,
}: {
  onClose: () => void;
  onAngelegt: (ergebnis: BenutzerAngelegtDto, wieder: boolean) => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [einladen, setEinladen] = useState(true);
  const [aehnlich, setAehnlich] = useState<BenutzerAehnlichDto[]>([]);
  const [verworfen, setVerworfen] = useState<Set<string>>(new Set());
  const [fehler, setFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);

  // Leicht verzoegert nachfragen, damit nicht jeder Tastendruck eine Anfrage
  // ausloest. 403 (kein Recht) heisst einfach: kein Hinweis.
  useEffect(() => {
    const t = window.setTimeout(() => {
      if (name.trim().length < 3 && !email.includes("@")) {
        setAehnlich([]);
        return;
      }
      api
        .benutzerAehnlich(name.trim(), email.includes("@") ? email.trim() : "")
        .then(setAehnlich)
        .catch(() => setAehnlich([]));
    }, 350);
    return () => window.clearTimeout(t);
  }, [name, email]);

  const sichtbar = aehnlich.filter((a) => !verworfen.has(a.id));
  const frueher = sichtbar.filter((a) => !a.aktiv);
  // Gleiche E-Mail an einem aktiven Konto: Anlegen schluege mit 409 fehl.
  const mailBelegt = sichtbar.find((a) => a.aktiv && a.grund === "email");
  const gleicherNameAktiv = sichtbar.filter((a) => a.aktiv && a.grund === "name");

  async function anlegen(e: FormEvent) {
    e.preventDefault();
    setFehler(null);
    setSpeichert(true);
    try {
      onAngelegt(await api.benutzerAnlegen({ name: name.trim(), email: email.trim(), einladen }), false);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Mitarbeiter konnte nicht angelegt werden.");
    } finally {
      setSpeichert(false);
    }
  }

  async function wiederAktivieren(a: BenutzerAehnlichDto) {
    setFehler(null);
    setSpeichert(true);
    try {
      onAngelegt(await api.benutzerReaktivierenMitEinladung(a.id), true);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Das Konto konnte nicht wieder aktiviert werden.");
    } finally {
      setSpeichert(false);
    }
  }

  const vorname = name.trim().split(/\s+/)[0] || "Die Person";

  return (
    <Modal titel="Neuer Mitarbeiter" onClose={onClose} breit>
      <form className="zv-ma-anlage" onSubmit={anlegen}>
        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler">
            <IFehler />
            {fehler}
          </div>
        )}

        <h4 className="zv-ma-abschnitt">
          <IPerson />
          Person
        </h4>
        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="ma-name">
              Name <span className="zv-pflicht">*</span>
            </label>
            <input id="ma-name" value={name} onChange={(e) => setName(e.target.value)} required autoFocus autoComplete="off" />
          </div>
          <div className="zv-field">
            <label htmlFor="ma-email">
              Dienstliche E-Mail <span className="zv-pflicht">*</span>
            </label>
            <input id="ma-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="off" />
          </div>
        </div>

        {frueher.map((a) => (
          <div key={a.id} className="zv-ma-frueher" role="status">
            <p>
              Es gibt schon <strong>{a.name}</strong>
              {a.grund === "email" && name.trim() && a.name !== name.trim() ? ` (gleiche E-Mail ${a.email})` : ""},
              {" "}deaktiviert{a.deaktiviertSeit ? ` seit ${formatDatum(a.deaktiviertSeit.slice(0, 10))}` : ""}
              {a.rang ? ` (zuletzt ${a.rang})` : ""}. Kommt die Person zurück? Dann das alte Konto wieder aktivieren:
              Verlauf, Tagesberichte und Arbeitszeitkonto bleiben an einer Person. Das alte Passwort gilt dann nicht mehr,
              es gibt eine neue Einladung.
            </p>
            <div className="zv-dialog-knoepfe zv-dialog-knoepfe-links">
              <button type="button" className="zv-btn" disabled={speichert} onClick={() => wiederAktivieren(a)}>
                <IAktivieren />
                Altes Konto wieder aktivieren
              </button>
              <button type="button" className="zv-btn zv-btn-sekundaer" onClick={() => setVerworfen(new Set([...verworfen, a.id]))}>
                Andere Person, neu anlegen
              </button>
            </div>
          </div>
        ))}
        {mailBelegt && (
          <div className="zv-hinweis zv-hinweis-info">
            <IInfo />
            <span>
              Diese E-Mail gehört schon zu <strong>{mailBelegt.name}</strong> (aktiv).
            </span>
          </div>
        )}
        {!mailBelegt && gleicherNameAktiv.length > 0 && (
          <div className="zv-hinweis zv-hinweis-info">
            <IInfo />
            <span>
              Es gibt schon eine aktive Person mit diesem Namen: {gleicherNameAktiv.map((a) => `${a.name} (${a.email})`).join(", ")}.
              Ist es jemand anderes, einfach weitermachen.
            </span>
          </div>
        )}

        <h4 className="zv-ma-abschnitt">
          <IPasswort />
          Zugang
        </h4>
        <div className="zv-ma-zugang" role="radiogroup" aria-label="Zugang">
          <label className={`zv-ma-wahl${einladen ? " zv-aktiv" : ""}`}>
            <input type="radio" name="zugang" checked={einladen} onChange={() => setEinladen(true)} />
            <span>
              <strong>Einladungslink</strong>
              <small>{vorname} legt das Passwort selbst fest. Gilt 7 Tage, nur einmal.</small>
            </span>
          </label>
          <label className={`zv-ma-wahl${!einladen ? " zv-aktiv" : ""}`}>
            <input type="radio" name="zugang" checked={!einladen} onChange={() => setEinladen(false)} />
            <span>
              <strong>Erst später einladen</strong>
              <small>Konto ist angelegt, Anmelden geht noch nicht.</small>
            </span>
          </label>
        </div>

        <p className="zv-ma-klartext">
          {name.trim() ? <strong>{name.trim()}</strong> : "Die Person"} wird angelegt.{" "}
          {einladen
            ? "Danach erscheint der Einladungslink mit QR-Code."
            : "Die Einladung gibt es später über „Einladung erneuern“."}{" "}
          Rechte gibt es über den Rang („Rang ändern“); ohne Rang sieht das Konto nichts.
        </p>

        <div className="zv-dialog-knoepfe">
          <button type="button" className="zv-btn zv-btn-sekundaer" onClick={onClose}>
            Abbrechen
          </button>
          <button className="zv-btn" type="submit" disabled={speichert || Boolean(mailBelegt)}>
            {einladen ? <IMail /> : <ISpeichern />}
            {speichert ? "Speichert…" : einladen ? "Anlegen und einladen" : "Anlegen"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
