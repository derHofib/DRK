import type { INestApplication } from "@nestjs/common";

/**
 * Wie viele Proxys vor der API stehen (Sicherheitspruefung 22.12.2026).
 * Ohne diese Angabe ist req.ip die Adresse des nginx-Containers: Raten-
 * Schranke und Sperre der Hersteller-Schnittstelle zaehlten dann fuer alle
 * Besucher aller Traeger gemeinsam -- zehn falsche Logins sperrten das Login
 * fuer alle.
 *
 * Produktion: Browser -> Caddy -> nginx -> API, also 2. Caddy verwirft
 * mitgeschickte X-Forwarded-For-Werte und setzt die echte Adresse, nginx
 * haengt die von Caddy an; Express nimmt bei 2 vertrauten Stationen den
 * Eintrag links davon. Eine Zahl statt "true": mit "true" gaelte der
 * Eintrag ganz links, und den kann jeder Besucher frei setzen.
 *
 * Ungesetzt 0 (Entwicklung mit Vite, Tests): dann bleibt es beim Socket.
 * Voraussetzung ist, dass niemand an Caddy vorbei direkt nginx oder die API
 * erreicht -- docker-compose.prod.yml veroeffentlicht deshalb nur Caddy.
 */
export function proxyVertrauenSetzen(app: INestApplication, wert = process.env.TRUST_PROXY_HOPS): number {
  const hops = wert === undefined || wert === "" ? 0 : Number(wert);
  if (!Number.isInteger(hops) || hops < 0 || hops > 5) {
    throw new Error(`TRUST_PROXY_HOPS muss eine ganze Zahl von 0 bis 5 sein, nicht „${wert}“.`);
  }
  app.getHttpAdapter().getInstance().set("trust proxy", hops);
  return hops;
}
