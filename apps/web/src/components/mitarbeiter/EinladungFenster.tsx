import { useEffect, useState } from "react";
import type { EinladungDto } from "@zimmerakte/shared";
import { Modal } from "../Modal";
import { IBestaetigen, IDrucken, IErfolg, IInfo, IKopieren, ISenden } from "../icons";

/** Der Link, den die neue Person oeffnet. Kein Router im Einsatz: Query-Parameter wie beim Reset. */
export function einladungsUrl(token: string): string {
  return `${window.location.origin}${window.location.pathname}?einladung=${token}`;
}

function ablaufText(iso: string): string {
  return new Date(iso).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/**
 * Nach "Anlegen und einladen" (und bei "Einladung erneuern"): QR-Code, Link,
 * Drucken. Der Link ist nur jetzt sichtbar -- gespeichert wird nur sein Hash
 * (Migration 0105). Der QR-Code ist der bevorzugte Weg: im Einstellungs-
 * gespraech scannt die neue Person ihn mit dem eigenen Handy, der Link
 * wandert durch kein Postfach.
 *
 * qrcode wird erst hier nachgeladen (eigener Chunk), damit nicht jede Seite
 * die Bibliothek mitschleppt.
 */
export function EinladungFenster({
  name,
  traegerName,
  einladung,
  neuAngelegt,
  onClose,
}: {
  name: string;
  traegerName: string;
  einladung: EinladungDto;
  /** true direkt nach dem Anlegen: zeigt die Erfolgszeile. */
  neuAngelegt: boolean;
  onClose: () => void;
}) {
  const url = einladungsUrl(einladung.token);
  const [qr, setQr] = useState<string | null>(null);
  const [kopiert, setKopiert] = useState(false);
  const vorname = name.split(/\s+/)[0];

  useEffect(() => {
    let aktiv = true;
    import("qrcode")
      .then((m) => m.toDataURL(url, { margin: 1, width: 320, errorCorrectionLevel: "M" }))
      .then((d) => aktiv && setQr(d))
      .catch(() => aktiv && setQr(null));
    return () => {
      aktiv = false;
    };
  }, [url]);

  async function kopieren() {
    await navigator.clipboard.writeText(url);
    setKopiert(true);
  }

  async function teilen() {
    try {
      await navigator.share({ title: `Einladung für ${name}`, url });
    } catch {
      // Abgebrochen -- nichts zu tun.
    }
  }

  // Ein Blatt fuer das Einstellungsgespraech: Name, Traeger, Code, Ablauf.
  // Bewusst ohne Passwort (es gibt keins) und ohne weitere Personendaten.
  function drucken() {
    if (!qr) return;
    const w = window.open("", "_blank", "width=720,height=900");
    if (!w) return;
    const esc = (t: string) => t.replace(/[&<>"]/g, (z) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[z] as string);
    w.document.write(`<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Einladung ${esc(name)}</title>
<style>body{font-family:system-ui,sans-serif;margin:48px;color:#111}h1{font-size:24px;margin:0 0 4px}p{font-size:15px;line-height:1.5}
img{width:220px;height:220px;margin:24px 0}.url{font-family:monospace;font-size:12px;word-break:break-all}</style></head>
<body><h1>Willkommen, ${esc(vorname)}</h1><p>${esc(traegerName)} hat dich eingeladen. Scanne den Code mit deinem Handy und lege dein Passwort selbst fest.</p>
<img src="${qr}" alt=""><p>Gilt bis <strong>${esc(ablaufText(einladung.laeuftAbAm))} Uhr</strong> und nur einmal.</p>
<p>Ohne Handy: diesen Link im Browser öffnen</p><p class="url">${esc(url)}</p></body></html>`);
    w.document.close();
    w.focus();
    w.print();
  }

  return (
    <Modal titel={`Einladung für ${name}`} onClose={onClose} breit>
      {neuAngelegt && (
        <div className="zv-hinweis zv-hinweis-erfolg">
          <IErfolg />
          <span>
            <strong>{name}</strong> ist angelegt. Anmelden geht, sobald {vorname} die Einladung angenommen hat.
          </span>
        </div>
      )}
      <div className="zv-einladung-code">
        <div className="zv-einladung-qr-bild">{qr ? <img src={qr} alt={`QR-Code der Einladung für ${name}`} /> : null}</div>
        <div className="zv-einladung-text">
          <strong>So kommt die Einladung zu {vorname}</strong>
          <span>Mit dem Handy den Code scannen, am besten gleich im Gespräch. Oder den Link auf einem anderen Weg weitergeben.</span>
          <div className="zv-einladung-link">
            <input className="zv-field-inline" aria-label="Einladungslink (nur jetzt sichtbar)" readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
            <button type="button" className="zv-btn zv-btn-sekundaer" onClick={kopieren}>
              <IKopieren />
              {kopiert ? "Kopiert" : "Kopieren"}
            </button>
          </div>
          <span className="zv-sub-inline" style={{ marginLeft: 0 }}>
            Gilt bis <strong>{ablaufText(einladung.laeuftAbAm)} Uhr</strong>, nur einmal. Der Link ist nur jetzt sichtbar; einen neuen
            gibt es jederzeit über „Einladung erneuern“.
          </span>
        </div>
      </div>
      <p className="zv-hinweis-zeile">
        <IInfo />
        hecaso verschickt keine E-Mails mit Zugangsdaten. Ein Passwort wird nirgends angezeigt: {vorname} legt es selbst fest.
      </p>
      <div className="zv-dialog-knoepfe">
        {"share" in navigator && (
          <button type="button" className="zv-btn zv-btn-sekundaer" onClick={teilen}>
            <ISenden />
            Link teilen
          </button>
        )}
        <button type="button" className="zv-btn zv-btn-sekundaer" onClick={drucken} disabled={!qr}>
          <IDrucken />
          Als Blatt drucken
        </button>
        <button type="button" className="zv-btn" onClick={onClose}>
          <IBestaetigen />
          Fertig
        </button>
      </div>
    </Modal>
  );
}
