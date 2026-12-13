import { CSSProperties, FormEvent, useEffect, useState } from "react";
import type { AccountTypDto, MitarbeiterVorlageArbeitetAn, MitarbeiterVorlageDto, OrgUnitDto } from "@zimmerakte/shared";
import { MITARBEITER_VORLAGE_ARBEITET_AN_LABEL } from "@zimmerakte/shared";
import { api } from "../api/client";
import { Modal } from "../components/Modal";
import { IAktivieren, IBearbeiten, IDeaktivieren, IFehler, IInfo, INeu, ISpeichern } from "../components/icons";

function stundenText(minuten: number | null): string {
  if (minuten === null) return "—";
  return `${(minuten / 60).toLocaleString("de-DE", { maximumFractionDigits: 2 })} Std.`;
}

/**
 * Mitarbeiter-Vorlagen in „Typen & Listen“ (Migration 0107, Konzept
 * mitarbeiter-anlage Stufe 3). Nur fuer Personen, die Raenge vergeben: eine
 * Vorlage mit „Leitungen dürfen den Rang benutzen“ ist eine Rechtevergabe
 * auf Vorrat. Vollzugriff steht nicht zur Wahl (die Datenbank lehnt ihn
 * ohnehin ab). Kopie statt Verknuepfung: Aenderungen gelten nur fuer
 * kuenftig angelegte Personen -- das steht auch im Dialog.
 */
export function MitarbeiterVorlagen() {
  const [vorlagen, setVorlagen] = useState<MitarbeiterVorlageDto[]>([]);
  const [typen, setTypen] = useState<AccountTypDto[]>([]);
  const [einrichtungen, setEinrichtungen] = useState<OrgUnitDto[]>([]);
  const [dialog, setDialog] = useState<MitarbeiterVorlageDto | "neu" | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  function laden() {
    api.mitarbeiterVorlagen(true).then(setVorlagen).catch((e) => setFehler(e instanceof Error ? e.message : "Vorlagen konnten nicht geladen werden."));
  }
  useEffect(() => {
    laden();
    api.organigrammAccountTypen().then((t) => setTypen(t.filter((x) => !x.istVollzugriff))).catch(() => {});
    api.organigrammOrgUnits().then((u) => setEinrichtungen(u.filter((x) => x.typ === "einrichtung" && x.aktiv))).catch(() => {});
  }, []);

  async function aktivSchalten(v: MitarbeiterVorlageDto) {
    setFehler(null);
    try {
      await api.mitarbeiterVorlageAktiv(v.id, !v.aktiv);
      laden();
    } catch (e) {
      setFehler(e instanceof Error ? e.message : "Vorlage konnte nicht geändert werden.");
    }
  }

  return (
    <div className="zv-ma-vorlagen">
      <div className="zv-typen-kopf">
        <div>
          <h3 className="zv-typen-titel">Mitarbeiter-Vorlagen</h3>
          <p className="zv-sub zv-typen-text">
            Belegen „Neuer Mitarbeiter“ vor: Rang, Einrichtung, Stunden. Leitungen können den Rang einer Vorlage nur
            vergeben, wenn Sie es hier erlauben, und nur an Einrichtungen, an denen sie selbst arbeiten.
          </p>
        </div>
        <button type="button" className="zv-btn" onClick={() => setDialog("neu")}>
          <INeu />
          Neue Vorlage
        </button>
      </div>

      {fehler && (
        <div className="zv-hinweis zv-hinweis-fehler" role="alert">
          <IFehler />
          {fehler}
        </div>
      )}

      {vorlagen.length === 0 ? (
        <p className="zv-sub">Noch keine Vorlage. Typisch sind zwei bis drei, z. B. „Betreuung Vollzeit“ und „Nachtdienst Minijob“.</p>
      ) : (
        <div className="zv-karten-liste zv-typen-liste" style={{ "--zv-liste-spalten": "1.6fr 1.4fr 1.4fr 0.8fr 1fr auto" } as CSSProperties}>
          <div className="zv-liste-kopf">
            <span>Name</span>
            <span>Rang</span>
            <span>Arbeitet an</span>
            <span>Stunden</span>
            <span>Status</span>
            <span></span>
          </div>
          {vorlagen.map((v) => (
            <div key={v.id} className={`zv-info-karte${v.aktiv ? "" : " zv-typen-aus"}`}>
              <span className="zv-liste-zelle-titel">{v.name}</span>
              <span className="zv-liste-zelle" data-label="Rang">
                {v.accountTypName ?? "Kein Rang"}
                {v.leitungDarfRang && <span className="zv-zugang-zeile">Leitungen dürfen ihn vergeben</span>}
              </span>
              <span className="zv-liste-zelle" data-label="Arbeitet an">
                {v.arbeitetAn === "fest" ? v.einheitName : MITARBEITER_VORLAGE_ARBEITET_AN_LABEL[v.arbeitetAn]}
              </span>
              <span className="zv-liste-zelle" data-label="Stunden">
                {stundenText(v.wochenminuten)}
                {(v.minijob || v.jugendlich) && (
                  <span className="zv-zugang-zeile">{[v.minijob && "Minijob", v.jugendlich && "unter 18"].filter(Boolean).join(", ")}</span>
                )}
              </span>
              <span className="zv-liste-zelle" data-label="Status">
                <span className={`zv-pill ${v.aktiv ? "zv-pill-zugeordnet" : "zv-pill-neutral"}`}>{v.aktiv ? "Aktiv" : "Ausgeblendet"}</span>
              </span>
              <span className="zv-liste-zelle-aktionen">
                <button type="button" className="zv-link-btn" onClick={() => setDialog(v)}>
                  <IBearbeiten />
                  Bearbeiten
                </button>
                <button type="button" className="zv-link-btn" onClick={() => aktivSchalten(v)}>
                  {v.aktiv ? <IDeaktivieren /> : <IAktivieren />}
                  {v.aktiv ? "Ausblenden" : "Einblenden"}
                </button>
              </span>
            </div>
          ))}
        </div>
      )}

      {dialog && (
        <VorlageDialog
          vorlage={dialog === "neu" ? null : dialog}
          typen={typen}
          einrichtungen={einrichtungen}
          onClose={() => setDialog(null)}
          onGespeichert={() => {
            setDialog(null);
            laden();
          }}
        />
      )}
    </div>
  );
}

function VorlageDialog({
  vorlage,
  typen,
  einrichtungen,
  onClose,
  onGespeichert,
}: {
  vorlage: MitarbeiterVorlageDto | null;
  typen: AccountTypDto[];
  einrichtungen: OrgUnitDto[];
  onClose: () => void;
  onGespeichert: () => void;
}) {
  const [name, setName] = useState(vorlage?.name ?? "");
  const [typId, setTypId] = useState(vorlage?.accountTypId ?? "");
  const [arbeitetAn, setArbeitetAn] = useState<MitarbeiterVorlageArbeitetAn>(vorlage?.arbeitetAn ?? "wie_anlegende");
  const [einheitId, setEinheitId] = useState(vorlage?.einheitId ?? "");
  const [stunden, setStunden] = useState(vorlage?.wochenminuten != null ? String(vorlage.wochenminuten / 60).replace(".", ",") : "");
  const [minijob, setMinijob] = useState(vorlage?.minijob ?? false);
  const [jugendlich, setJugendlich] = useState(vorlage?.jugendlich ?? false);
  const [leitungDarfRang, setLeitungDarfRang] = useState(vorlage?.leitungDarfRang ?? false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);

  const stundenZahl = Number(stunden.replace(",", "."));
  const stundenUngueltig = stunden.trim() !== "" && !(stundenZahl >= 0 && stundenZahl <= 60);

  async function speichern(e: FormEvent) {
    e.preventDefault();
    setFehler(null);
    setSpeichert(true);
    const eingabe = {
      name: name.trim(),
      accountTypId: typId || null,
      arbeitetAn,
      einheitId: arbeitetAn === "fest" ? einheitId || null : null,
      wochenminuten: stunden.trim() ? Math.round(stundenZahl * 60) : null,
      minijob,
      jugendlich,
      leitungDarfRang: Boolean(typId) && leitungDarfRang,
    };
    try {
      if (vorlage) await api.mitarbeiterVorlageAendern(vorlage.id, eingabe);
      else await api.mitarbeiterVorlageAnlegen(eingabe);
      onGespeichert();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Vorlage konnte nicht gespeichert werden.");
    } finally {
      setSpeichert(false);
    }
  }

  return (
    <Modal titel={vorlage ? `Vorlage bearbeiten — ${vorlage.name}` : "Neue Mitarbeiter-Vorlage"} onClose={onClose}>
      <form className="zv-ma-anlage" onSubmit={speichern}>
        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler">
            <IFehler />
            {fehler}
          </div>
        )}
        <div className="zv-field">
          <label htmlFor="mv-name">Name der Vorlage</label>
          <input id="mv-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} placeholder="z. B. Betreuung Vollzeit" autoFocus />
        </div>
        <div className="zv-field">
          <label htmlFor="mv-rang">Rang</label>
          <select id="mv-rang" value={typId} onChange={(e) => setTypId(e.target.value)}>
            <option value="">Kein Rang</option>
            {typen.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
        {typId && (
          <label className="zv-checkbox-zeile zv-ma-freigabe">
            <input type="checkbox" checked={leitungDarfRang} onChange={(e) => setLeitungDarfRang(e.target.checked)} />
            <span>
              <strong>Leitungen dürfen diesen Rang mit der Vorlage vergeben</strong>
              <small>Nur an Einrichtungen, an denen die Leitung selbst arbeitet. Ohne Haken bleibt das Konto ohne Rang, bis Sie ihn vergeben.</small>
            </span>
          </label>
        )}
        <div className="zv-field">
          <label htmlFor="mv-arbeitet">Arbeitet an</label>
          <select id="mv-arbeitet" value={arbeitetAn} onChange={(e) => setArbeitetAn(e.target.value as MitarbeiterVorlageArbeitetAn)}>
            {(Object.keys(MITARBEITER_VORLAGE_ARBEITET_AN_LABEL) as MitarbeiterVorlageArbeitetAn[]).map((k) => (
              <option key={k} value={k}>
                {MITARBEITER_VORLAGE_ARBEITET_AN_LABEL[k]}
              </option>
            ))}
          </select>
        </div>
        {arbeitetAn === "fest" && (
          <div className="zv-field">
            <label htmlFor="mv-einheit">Einrichtung</label>
            <select id="mv-einheit" value={einheitId} onChange={(e) => setEinheitId(e.target.value)} required>
              <option value="">Bitte wählen</option>
              {einrichtungen.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="zv-field-row">
          <div className="zv-field">
            <label htmlFor="mv-stunden">Stunden je Woche</label>
            <input id="mv-stunden" inputMode="decimal" value={stunden} onChange={(e) => setStunden(e.target.value)} placeholder="leer = nicht vorbelegen" aria-invalid={stundenUngueltig || undefined} />
            {stundenUngueltig && <small className="zv-feld-fehler">Eine Zahl zwischen 0 und 60.</small>}
          </div>
          <div className="zv-ma-beschaeftigung zv-ma-beschaeftigung-spalte">
            <label className="zv-checkbox-zeile">
              <input type="checkbox" checked={minijob} onChange={(e) => setMinijob(e.target.checked)} />
              Minijob
            </label>
            <label className="zv-checkbox-zeile">
              <input type="checkbox" checked={jugendlich} onChange={(e) => setJugendlich(e.target.checked)} />
              Unter 18
            </label>
          </div>
        </div>
        <p className="zv-hinweis-zeile">
          <IInfo />
          Die Vorlage füllt nur vor. Wer schon damit angelegt wurde, bleibt unverändert, wenn Sie die Vorlage später ändern.
        </p>
        <div className="zv-dialog-knoepfe">
          <button type="button" className="zv-btn zv-btn-sekundaer" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="zv-btn" disabled={speichert || stundenUngueltig || !name.trim()}>
            <ISpeichern />
            {speichert ? "Speichert…" : "Speichern"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
