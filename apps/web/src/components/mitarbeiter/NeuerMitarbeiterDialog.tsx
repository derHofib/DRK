import { FormEvent, useEffect, useState } from "react";
import type { AccountTypDto, BenutzerAehnlichDto, BenutzerAngelegtDto, BenutzerAnlegenDto, MitarbeiterAnlegenRechteDto, MitarbeiterVorlageDto } from "@zimmerakte/shared";
import { api } from "../../api/client";
import { formatDatum } from "../../format";
import { Modal } from "../Modal";
import { IAktivieren, IArbeitszeit, IFehler, IInfo, IMail, IPasswort, IPerson, IPosition, ISpeichern, ISperre } from "../icons";

/**
 * "Neuer Mitarbeiter" (Konzept mitarbeiter-anlage, Stufe 1): kein
 * Initialpasswort mehr, stattdessen Einladungslink (Migration 0105). Der
 * Dialog ist in Abschnitte gegliedert wie "Neue Klient:in"; weitere
 * Abschnitte (Stufe 2): Rang mit „Arbeitet an“ und Arbeitszeit werden mit
 * dem Konto in EINER Anfrage gespeichert (eine Transaktion im Server), damit
 * kein Konto ohne Rechte zurueckbleibt. Welche Abschnitte erscheinen, sagt
 * /benutzer/anlegen-rechte; geprueft wird trotzdem im Server.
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

  const [rechte, setRechte] = useState<MitarbeiterAnlegenRechteDto | null>(null);
  const [typen, setTypen] = useState<AccountTypDto[]>([]);
  const [einrichtungen, setEinrichtungen] = useState<{ id: string; name: string }[]>([]);
  const [vorlagen, setVorlagen] = useState<MitarbeiterVorlageDto[]>([]);
  const [vorlage, setVorlage] = useState<MitarbeiterVorlageDto | null>(null);
  const [typId, setTypId] = useState("");
  const [einheitIds, setEinheitIds] = useState<string[]>([]);
  const [stunden, setStunden] = useState("");
  const [eintritt, setEintritt] = useState("");
  const [personalnummer, setPersonalnummer] = useState("");
  const [minijob, setMinijob] = useState(false);
  const [jugendlich, setJugendlich] = useState(false);

  useEffect(() => {
    api
      .benutzerAnlegenRechte()
      .then(async (r) => {
        setRechte(r);
        api.mitarbeiterVorlagen().then(setVorlagen).catch(() => setVorlagen([]));
        if (!r.rangVergeben) {
          // Ohne Rang-Recht nur ueber eine Vorlage, und nur an eigenen Einrichtungen.
          setEinrichtungen(r.eigeneEinrichtungen);
          return;
        }
        const [t, einheiten] = await Promise.all([api.organigrammAccountTypen(), api.organigrammOrgUnits()]);
        // Vollzugriff steht bewusst nicht im Dialog: die Geschaeftsfuehrung
        // vergibt man bewusst unter „Rang ändern“, nicht nebenbei beim Anlegen.
        setTypen(t.filter((x) => !x.istVollzugriff));
        const eigene = einheiten.filter((u) => u.typ === "einrichtung" && u.aktiv);
        setEinrichtungen(eigene);
        // Bei nur einer Einrichtung gibt es nichts zu waehlen.
        if (eigene.length === 1) setEinheitIds([eigene[0].id]);
      })
      .catch(() => setRechte({ anlegen: true, rangVergeben: false, vertrag: false, eigeneEinrichtungen: [] }));
  }, []);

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
      const daten: BenutzerAnlegenDto = { name: name.trim(), email: email.trim(), einladen };
      if (vorlage) daten.vorlageId = vorlage.id;
      if (typId) daten.rang = { accountTypId: typId, einheitIds };
      if (vertragAusgefuellt) {
        daten.vertrag = {
          giltAb: eintritt,
          wochenminuten: stunden.trim() ? Math.round(Number(stunden.replace(",", ".")) * 60) : null,
          personalnummer: personalnummer.trim() || null,
          minijob,
          jugendlich,
        };
      }
      onAngelegt(await api.benutzerAnlegen(daten), false);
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
  // Der Vertrag braucht ein Eintrittsdatum; ohne jede Angabe wird keiner angelegt.
  const vertragAusgefuellt = Boolean(rechte?.vertrag && (stunden.trim() || personalnummer.trim() || eintritt || minijob || jugendlich));
  const vertragUnvollstaendig = vertragAusgefuellt && !eintritt;
  const stundenUngueltig = stunden.trim() !== "" && !(Number(stunden.replace(",", ".")) >= 0 && Number(stunden.replace(",", ".")) <= 60);
  // Leitung ohne Rang-Recht: Rang kommt gesperrt aus der Vorlage (Stufe 3).
  const rangAusVorlage = Boolean(rechte && !rechte.rangVergeben && vorlage?.leitungDarfRang && vorlage.accountTypId);
  const typName = typen.find((t) => t.id === typId)?.name ?? (rangAusVorlage ? vorlage?.accountTypName ?? undefined : undefined);

  function vorlageWaehlen(v: MitarbeiterVorlageDto | null) {
    setVorlage(v);
    if (!v) return;
    const darfTyp = rechte?.rangVergeben || v.leitungDarfRang;
    setTypId(darfTyp && v.accountTypId ? v.accountTypId : "");
    const eigene = (rechte?.eigeneEinrichtungen ?? []).map((e) => e.id);
    setEinheitIds(
      v.arbeitetAn === "fest" && v.einheitId
        ? // Eine feste Einrichtung, an der die Leitung selbst nicht arbeitet, faellt weg.
          rechte?.rangVergeben || eigene.includes(v.einheitId) ? [v.einheitId] : []
        : v.arbeitetAn === "wie_anlegende"
          ? eigene
          : []
    );
    setStunden(v.wochenminuten != null ? String(v.wochenminuten / 60).replace(".", ",") : "");
    setMinijob(v.minijob);
    setJugendlich(v.jugendlich);
  }

  return (
    <Modal titel="Neuer Mitarbeiter" onClose={onClose} breit>
      <form className="zv-ma-anlage" onSubmit={anlegen}>
        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler">
            <IFehler />
            {fehler}
          </div>
        )}

        {vorlagen.length > 0 && (
          <div className="zv-ma-vorlage-wahl" role="radiogroup" aria-label="Vorlage">
            <button type="button" role="radio" aria-checked={!vorlage} className={`zv-kb-chip${!vorlage ? " active" : ""}`} onClick={() => vorlageWaehlen(null)}>
              Ohne Vorlage
            </button>
            {vorlagen.map((v) => (
              <button key={v.id} type="button" role="radio" aria-checked={vorlage?.id === v.id} className={`zv-kb-chip${vorlage?.id === v.id ? " active" : ""}`} onClick={() => vorlageWaehlen(v)}>
                {v.name}
              </button>
            ))}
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
          <IPosition />
          Rang und Einrichtung
        </h4>
        {rechte?.rangVergeben || rangAusVorlage ? (
          <>
            <div className="zv-field">
              <label htmlFor="ma-rang">Rang</label>
              {rangAusVorlage ? (
                <div className="zv-ma-rang-gesperrt" id="ma-rang-vorlage">
                  <ISperre />
                  <span>{vorlage?.accountTypName}</span>
                  <span className="zv-ma-aus-vorlage">aus Vorlage „{vorlage?.name}“</span>
                </div>
              ) : (
              <select id="ma-rang" value={typId} onChange={(e) => setTypId(e.target.value)}>
                <option value="">Noch keinen Rang</option>
                {typen.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              )}
            </div>
            {typId && (
              <fieldset className="zv-ma-einrichtungen">
                <legend>Arbeitet an</legend>
                {einrichtungen.length === 0 ? (
                  <p className="zv-sub">
                    {rangAusVorlage
                      ? "Sie arbeiten laut Rang an keiner Einrichtung; die Geschäftsführung ordnet die Person zu."
                      : "Es gibt noch keine Einrichtung im Organigramm."}
                  </p>
                ) : (
                  <div className="zv-ma-einrichtungen-liste">
                    {einrichtungen.map((u) => (
                      <label key={u.id} className="zv-checkbox-zeile">
                        <input
                          type="checkbox"
                          checked={einheitIds.includes(u.id)}
                          onChange={(e) =>
                            setEinheitIds(e.target.checked ? [...einheitIds, u.id] : einheitIds.filter((x) => x !== u.id))
                          }
                        />
                        {u.name}
                      </label>
                    ))}
                  </div>
                )}
                <small className="zv-sub">
                  {einheitIds.length === 0
                    ? `Ohne Haken gelten die Rechte als ${typName} an keiner Einrichtung.`
                    : `Die Rechte als ${typName} gelten nur an den angehakten Einrichtungen.`}
                </small>
              </fieldset>
            )}
          </>
        ) : (
          <p className="zv-hinweis-zeile">
            <IInfo />
            {vorlagen.some((v) => v.leitungDarfRang)
              ? "Ohne passende Vorlage vergibt die Geschäftsführung den Rang; sie sieht das Konto unter Freigaben."
              : "Den Rang vergibt die Geschäftsführung; sie sieht das Konto unter Freigaben. Bis dahin sieht das Konto nichts."}
          </p>
        )}

        {rechte?.vertrag && (
          <details className="zv-ma-aufklapp" open={window.matchMedia?.("(min-width: 641px)").matches ?? true}>
            <summary className="zv-ma-abschnitt">
              <IArbeitszeit />
              Arbeitszeit
            </summary>
            <div className="zv-field-row">
              <div className="zv-field">
                <label htmlFor="ma-stunden">Stunden je Woche</label>
                <input
                  id="ma-stunden"
                  inputMode="decimal"
                  value={stunden}
                  onChange={(e) => setStunden(e.target.value)}
                  placeholder="z. B. 39"
                  aria-invalid={stundenUngueltig || undefined}
                />
              </div>
              <div className="zv-field">
                <label htmlFor="ma-eintritt">Eintritt am</label>
                <input id="ma-eintritt" type="date" value={eintritt} onChange={(e) => setEintritt(e.target.value)} aria-invalid={vertragUnvollstaendig || undefined} />
              </div>
              <div className="zv-field">
                <label htmlFor="ma-personalnummer">Personalnummer</label>
                <input id="ma-personalnummer" value={personalnummer} onChange={(e) => setPersonalnummer(e.target.value)} autoComplete="off" />
              </div>
            </div>
            <div className="zv-ma-beschaeftigung">
              <label className="zv-checkbox-zeile">
                <input type="checkbox" checked={minijob} onChange={(e) => setMinijob(e.target.checked)} />
                Minijob
              </label>
              <label className="zv-checkbox-zeile">
                <input type="checkbox" checked={jugendlich} onChange={(e) => setJugendlich(e.target.checked)} />
                Unter 18 (Jugendarbeitsschutz)
              </label>
            </div>
            {vertragUnvollstaendig && <small className="zv-feld-fehler">Für die Arbeitszeit fehlt noch das Eintrittsdatum.</small>}
            {stundenUngueltig && <small className="zv-feld-fehler">Stunden je Woche: eine Zahl zwischen 0 und 60.</small>}
          </details>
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
          {typId
            ? `Rang: ${typName}${einheitIds.length ? `, an ${einheitIds.length === 1 ? "einer Einrichtung" : `${einheitIds.length} Einrichtungen`}` : ", noch an keiner Einrichtung"}.`
            : "Ohne Rang sieht das Konto nichts."}
        </p>

        <div className="zv-dialog-knoepfe">
          <button type="button" className="zv-btn zv-btn-sekundaer" onClick={onClose}>
            Abbrechen
          </button>
          <button className="zv-btn" type="submit" disabled={speichert || Boolean(mailBelegt) || vertragUnvollstaendig || stundenUngueltig}>
            {einladen ? <IMail /> : <ISpeichern />}
            {speichert ? "Speichert…" : einladen ? "Anlegen und einladen" : "Anlegen"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
