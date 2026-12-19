import { FormEvent, useState } from "react";
import type { AccountTypDto } from "@zimmerakte/shared";
import { api } from "../../api/client";
import { Modal } from "../../components/Modal";
import { IFehler, ISpeichern } from "../../components/icons";

/**
 * "Position anlegen" -- aus dem Seitenpanel einer Einheit und, seit dem
 * Wunsch vom 19.12.2026, direkt per Knopf unter einer Kachel ("eine Position
 * darunter"). Ein Formular fuer beide Wege, damit sie nie auseinanderlaufen.
 * Unter einer Kachel heisst: dieselbe Einheit wie die Leitung, mit ihr als
 * uebergeordneter Position (parent_position_id). Ob das erlaubt ist,
 * entscheidet der Server (organigramm.bearbeiten); die Kachel zeigt den
 * Knopf nur, wenn er es erlaubt.
 */
export function NeuePositionDialog({
  orgUnitId,
  unter,
  accountTypen,
  onSchliessen,
  onAngelegt,
}: {
  orgUnitId: string;
  /** Uebergeordnete Position; fehlt sie, haengt die neue Position direkt an der Einheit. */
  unter?: { id: string; titel: string };
  accountTypen: AccountTypDto[];
  onSchliessen: () => void;
  onAngelegt: () => void;
}) {
  const [fehler, setFehler] = useState<string | null>(null);
  const [wirdGespeichert, setWirdGespeichert] = useState(false);

  async function anlegen(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setFehler(null);
    setWirdGespeichert(true);
    try {
      const sollBesetzung = Number(form.get("sollBesetzung") ?? 1);
      await api.organigrammPositionAnlegen({
        orgUnitId,
        parentPositionId: unter?.id,
        titel: String(form.get("titel") ?? "").trim(),
        typ: form.get("typ") as "linie" | "stabsstelle",
        accountTypId: String(form.get("accountTypId") ?? ""),
        sollBesetzung: Number.isFinite(sollBesetzung) && sollBesetzung > 0 ? sollBesetzung : undefined,
      });
      onAngelegt();
      onSchliessen();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Position konnte nicht angelegt werden.");
    } finally {
      setWirdGespeichert(false);
    }
  }

  return (
    <Modal titel={unter ? "Position darunter anlegen" : "Position anlegen"} onClose={onSchliessen}>
      <form onSubmit={anlegen}>
        {unter && <p className="zv-sub">Die neue Position steht im Organigramm unter „{unter.titel}“.</p>}
        {fehler && (
          <div className="zv-hinweis zv-hinweis-fehler">
            <IFehler />
            {fehler}
          </div>
        )}
        <div className="zv-field">
          <label htmlFor="position-titel">Titel</label>
          <input id="position-titel" name="titel" required autoFocus />
        </div>
        <div className="zv-field">
          <label htmlFor="position-typ">Typ</label>
          <select id="position-typ" name="typ" defaultValue="linie">
            <option value="linie">Linie</option>
            <option value="stabsstelle">Stabsstelle</option>
          </select>
        </div>
        <div className="zv-field">
          <label htmlFor="position-account-typ">Account-Typ</label>
          <select id="position-account-typ" name="accountTypId" required defaultValue="">
            <option value="" disabled>
              Bitte wählen…
            </option>
            {accountTypen.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
        <div className="zv-field">
          <label htmlFor="position-soll">Soll-Besetzung</label>
          <input id="position-soll" name="sollBesetzung" type="number" min={1} defaultValue={1} />
        </div>
        <button className="zv-btn zv-btn-block" type="submit" disabled={wirdGespeichert} style={{ marginTop: 16 }}>
          <ISpeichern />
          {wirdGespeichert ? "Speichert…" : "Anlegen"}
        </button>
      </form>
    </Modal>
  );
}
