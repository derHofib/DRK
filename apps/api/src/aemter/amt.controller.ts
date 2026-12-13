import { Body, Controller, Get, Param, Patch, Post, Query } from "@nestjs/common";
import { z } from "zod";
import { Authenticated } from "../common/authenticated.decorator";
import { AmtService } from "./amt.service";

const art = z.enum(["jugendamt", "sozialamt", "jobcenter", "eingliederungshilfe", "sonstiges"]);
const kontakt = {
  adresse: z.string().max(500).nullable().optional(),
  telefon: z.string().max(100).nullable().optional(),
  email: z.string().max(200).nullable().optional(),
};
const anlegenSchema = z.object({ bezeichnung: z.string().trim().min(1).max(200), art: art.default("sonstiges"), ...kontakt });
const aendernSchema = z.object({ bezeichnung: z.string().trim().min(1).max(200).optional(), art: art.optional(), ausgeblendet: z.boolean().optional(), ...kontakt });
const wahl = z.enum(["quelle", "ziel"]).optional();
const zusammenfuehrenSchema = z.object({
  quelleId: z.uuid(),
  zielId: z.uuid(),
  kontakt: z.object({ adresse: wahl, telefon: wahl, email: wahl }).optional(),
});
const verschiedenSchema = z.object({ amtA: z.uuid(), amtB: z.uuid() });

@Controller("aemter")
@Authenticated()
export class AmtController {
  constructor(private readonly aemter: AmtService) {}

  @Get()
  liste() {
    return this.aemter.liste();
  }

  @Get("aehnlich")
  aehnlich(@Query("name") name?: string) {
    return this.aemter.aehnlich(z.string().max(200).parse(name ?? ""));
  }

  @Get("doppelungen")
  doppelungen() {
    return this.aemter.doppelungen();
  }

  @Post()
  anlegen(@Body() body: unknown) {
    return this.aemter.anlegen(anlegenSchema.parse(body));
  }

  @Post("zusammenfuehren")
  zusammenfuehren(@Body() body: unknown) {
    return this.aemter.zusammenfuehren(zusammenfuehrenSchema.parse(body));
  }

  @Post("verschieden")
  async verschieden(@Body() body: unknown) {
    const { amtA, amtB } = verschiedenSchema.parse(body);
    await this.aemter.alsVerschiedenMerken(amtA, amtB);
    return { ok: true };
  }

  @Patch(":id")
  aendern(@Param("id") id: string, @Body() body: unknown) {
    return this.aemter.aendern(z.uuid().parse(id), aendernSchema.parse(body));
  }
}
