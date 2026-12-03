import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { Authenticated } from "../common/authenticated.decorator";
import { erkenneBildTyp } from "../common/datei";
import { leseRohKoerper } from "../common/roh-koerper";
import { Profilbild, ProfilbildService } from "./profilbild.service";

/** Ein aktuelles Handyfoto hat 3-12 MB; mehr wird vor dem Verkleinern nicht angenommen. */
const MAX_PROFILBILD_BYTES = 15_000_000;

async function bildLesen(req: Request): Promise<Buffer> {
  const deklariert = (req.headers["content-type"] ?? "").split(";")[0].trim();
  const inhalt = await leseRohKoerper(req, MAX_PROFILBILD_BYTES);
  const erkannt = erkenneBildTyp(inhalt);
  if (!erkannt || erkannt !== deklariert) {
    throw new BadRequestException("Bitte ein Foto im Format JPG, PNG oder WebP hochladen.");
  }
  return inhalt;
}

function bildSenden(res: Response, bild: Profilbild | null): void {
  if (!bild) throw new NotFoundException("Kein Profilbild hinterlegt.");
  res.setHeader("Content-Type", "image/webp");
  res.setHeader("X-Content-Type-Options", "nosniff");
  // private: nur der Browser dieser Person, nie ein Zwischen-Cache. Die URL
  // traegt ?v=<Version>; ein neues Bild hat eine neue URL, deshalb darf der
  // Browser ein Bild einen Tag lang ohne Nachfrage wiederverwenden. Laenger
  // nicht: ein archiviertes Bild soll nicht wochenlang lokal liegen bleiben.
  res.setHeader("Cache-Control", "private, max-age=86400");
  res.setHeader("ETag", `"${bild.version}"`);
  res.send(bild.inhalt);
}

/**
 * Profilbilder. Roher Body statt JSON/Base64 wie beim Grundriss (siehe
 * common/roh-koerper.ts). Gespeichert wird nie die hochgeladene Datei,
 * sondern ein neu kodiertes 320-px-WebP ohne Metadaten (common/bild.ts).
 */
@Controller("profilbild")
@Authenticated()
export class ProfilbildController {
  constructor(private readonly bilder: ProfilbildService) {}

  @Put("ich")
  async eigenesSetzen(@Req() req: Request) {
    return this.bilder.eigenesSetzen(await bildLesen(req));
  }

  @Delete("ich")
  @HttpCode(204)
  async eigenesEntfernen() {
    await this.bilder.eigenesEntfernen();
  }

  @Get("benutzer/:id")
  async benutzer(@Param("id", new ParseUUIDPipe()) id: string, @Res({ passthrough: false }) res: Response) {
    bildSenden(res, await this.bilder.vonBenutzer(id));
  }

  @Get("klient/:id")
  async klient(@Param("id", new ParseUUIDPipe()) id: string, @Res({ passthrough: false }) res: Response) {
    bildSenden(res, await this.bilder.vonKlient(id));
  }

  // ?einwilligung=ja: das Frontend fragt vor dem Hochladen ausdruecklich, ob
  // die Person mit dem Foto einverstanden ist. Ohne die Bestaetigung wird
  // gar nicht erst gelesen (siehe 0091, einwilligung_bestaetigt_von).
  @Put("klient/:id")
  async klientSetzen(
    @Param("id", new ParseUUIDPipe()) id: string,
    @Query("einwilligung") einwilligung: string | undefined,
    @Req() req: Request
  ) {
    if (einwilligung !== "ja") {
      throw new BadRequestException("Bitte bestätigen Sie, dass die Person mit dem Foto einverstanden ist.");
    }
    return this.bilder.klientSetzen(id, await bildLesen(req));
  }

  @Delete("klient/:id")
  @HttpCode(204)
  async klientEntfernen(@Param("id", new ParseUUIDPipe()) id: string) {
    await this.bilder.klientEntfernen(id);
  }
}
