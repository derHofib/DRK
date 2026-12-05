import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { RechteModule } from "../rechte/rechte.module";
import { FreigabeModule } from "../freigaben/freigabe.module";
import { AufgabeController } from "./aufgabe.controller";
import { AufgabeService } from "./aufgabe.service";
import { AufgabeRegelController } from "./aufgabe-regel.controller";
import { AufgabeRegelService } from "./aufgabe-regel.service";
import { AufgabeRegelLaufService } from "./aufgabe-regel-lauf.service";

@Module({
  imports: [AuthModule, RechteModule, FreigabeModule],
  controllers: [AufgabeController, AufgabeRegelController],
  providers: [AufgabeService, AufgabeRegelService, AufgabeRegelLaufService],
})
export class AufgabeModule {}
