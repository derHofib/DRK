import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import type { Request } from "express";
import { tenantContextStorage } from "../common/tenant-context";
import { RechteService } from "../rechte/rechte.service";

/**
 * chat.kanal-zugriff: ob ein Konto den Chat ueberhaupt benutzt. Inhalte
 * steuert es nie (siehe registry.ts) -- wer zugreifen darf, sieht genau die
 * eigenen Chats wie bisher.
 *
 * Ein Guard statt einer Pruefung in jedem der vier Chat-Services: es gibt
 * gut zwanzig Endpunkte, und eine vergessene Stelle waere ein offener
 * Seiteneingang. Klient-Sitzungen haben keine Account-Typen und damit kein
 * Recht -- fuer sie gilt der Zugang aus klient_zugang, wie bisher.
 *
 * Laeuft nach TeilnehmerGuard (der request.teilnehmer setzt) und spannt den
 * Kontext fuer die Pruefung selbst auf, aus demselben Grund wie RechteGuard.
 */
@Injectable()
export class ChatZugangGuard implements CanActivate {
  constructor(private readonly rechte: RechteService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const teilnehmer = request.teilnehmer;
    if (!teilnehmer) throw new ForbiddenException("Kein Zugriff.");
    if (teilnehmer.art === "klient") return true;
    const erlaubt = await tenantContextStorage.run({ mandantId: teilnehmer.mandantId, benutzerId: teilnehmer.id, anzeigenAlsAccountTypId: request.anzeigenAls }, () =>
      this.rechte.hatRecht("chat", "kanal-zugriff")
    );
    if (!erlaubt) throw new ForbiddenException("Der Chat ist für dieses Konto ausgeschaltet.");
    return true;
  }
}
