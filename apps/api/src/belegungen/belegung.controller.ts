import { BadRequestException, Body, Controller, Param, Patch, Post } from "@nestjs/common";
import { z } from "zod";
import { Authenticated } from "../common/authenticated.decorator";
import { BelegungService } from "./belegung.service";

const einziehenSchema = z.object({
  zimmerId: z.uuid(),
  klientId: z.uuid(),
  einzug: z.string().date(),
});

const ausziehenSchema = z.object({
  auszug: z.string().date(),
});

const bearbeitenSchema = z.object({
  einzug: z.string().date(),
  auszug: z.string().date().nullable(),
});

const auszugPlanenSchema = z.object({
  auszugGeplant: z.string().date().nullable(),
});

@Controller("belegungen")
@Authenticated()
export class BelegungController {
  constructor(private readonly belegungen: BelegungService) {}

  @Post()
  async einziehen(@Body() body: unknown) {
    return this.belegungen.einziehen(einziehenSchema.parse(body));
  }

  @Patch(":id")
  async ausziehen(@Param("id") id: string, @Body() body: unknown) {
    const { auszug } = ausziehenSchema.parse(body);
    return this.belegungen.ausziehen(id, auszug);
  }

  @Patch(":id/bearbeiten")
  async bearbeiten(@Param("id") id: string, @Body() body: unknown) {
    return this.belegungen.bearbeiten(id, bearbeitenSchema.parse(body));
  }

  @Patch(":id/auszug-geplant")
  async auszugPlanen(@Param("id") id: string, @Body() body: unknown) {
    if (!z.uuid().safeParse(id).success) throw new BadRequestException("Ungültige Belegung.");
    const geprueft = auszugPlanenSchema.safeParse(body);
    if (!geprueft.success) throw new BadRequestException("Bitte ein gültiges Datum angeben.");
    return this.belegungen.auszugPlanen(id, geprueft.data.auszugGeplant);
  }
}
