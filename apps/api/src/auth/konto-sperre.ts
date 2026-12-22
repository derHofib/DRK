import { HttpException, HttpStatus, Injectable } from "@nestjs/common";

export const KONTO_MAX_FEHLVERSUCHE = 10;
export const KONTO_SPERRE_MS = 15 * 60 * 1000;

/**
 * Bremse je Konto (Sicherheitspruefung 22.12.2026, Wunsch Dennis: "jeder
 * Nutzer wird exklusiv gesperrt und nicht der gesamte Login fuer alle").
 * Die Raten-Schranke im Controller zaehlt je Adresse; wer seine Versuche auf
 * viele Adressen verteilt, kaeme an ihr vorbei. Diese hier zaehlt je Konto:
 * nach 10 Fehlversuchen (Passwort oder 2FA-Code) in 15 Minuten wird nur
 * DIESES Konto 15 Minuten lang abgewiesen -- auch mit richtigem Passwort,
 * sonst waere die Sperre beim Raten wirkungslos. Alle anderen Konten
 * melden sich weiter an.
 *
 * Schluessel fuer unbekannte E-Mails werden genauso gezaehlt und gesperrt:
 * sonst verriete das Ausbleiben der Sperre, welche Konten es nicht gibt.
 *
 * Im Speicher wie die Sperre der Hersteller-Schnittstelle: ein Neustart
 * setzt sie zurueck, als Bremse gegen Raten genuegt das. Ein erfolgreicher
 * Login loescht die Zaehlung.
 */
@Injectable()
export class KontoSperre {
  private readonly fehler = new Map<string, { anzahl: number; seit: number }>();

  /** Wirft 429, solange das Konto gesperrt ist. */
  pruefen(schluessel: string, jetzt = Date.now()): void {
    const stand = this.fehler.get(schluessel);
    if (!stand) return;
    if (jetzt - stand.seit > KONTO_SPERRE_MS) {
      this.fehler.delete(schluessel);
      return;
    }
    if (stand.anzahl >= KONTO_MAX_FEHLVERSUCHE) {
      throw new HttpException(
        "Zu viele Fehlversuche für dieses Konto. Bitte in 15 Minuten erneut versuchen.",
        HttpStatus.TOO_MANY_REQUESTS
      );
    }
  }

  fehlversuch(schluessel: string, jetzt = Date.now()): void {
    const stand = this.fehler.get(schluessel);
    if (!stand || jetzt - stand.seit > KONTO_SPERRE_MS) {
      this.fehler.set(schluessel, { anzahl: 1, seit: jetzt });
    } else {
      stand.anzahl++;
    }
    // Speicher begrenzen: wer massenhaft erfundene E-Mails probiert, soll den
    // Prozess nicht volllaufen lassen. Abgelaufene Eintraege fliegen zuerst.
    if (this.fehler.size > 50_000) {
      for (const [k, v] of this.fehler) if (jetzt - v.seit > KONTO_SPERRE_MS) this.fehler.delete(k);
      if (this.fehler.size > 50_000) this.fehler.clear();
    }
  }

  erfolg(schluessel: string): void {
    this.fehler.delete(schluessel);
  }

  /** Fuer Tests: ersetzt das Ablaufen der 15 Minuten. */
  vergessen(): void {
    this.fehler.clear();
  }
}

/** Ein Konto, unabhaengig von der Schreibweise der E-Mail. */
export function kontoSchluessel(art: "benutzer" | "klient", mandantSlug: string, email: string): string {
  return `${art}:${mandantSlug.trim().toLowerCase()}:${email.trim().toLowerCase()}`;
}
