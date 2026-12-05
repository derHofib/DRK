import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { RechteModule } from "../rechte/rechte.module";
import { LeistungsartController } from "./leistungsart.controller";
import { LeistungsartService } from "./leistungsart.service";
import { StundenKalenderService } from "./stunden-kalender.service";
import { StundenbuchungController } from "./stundenbuchung.controller";
import { StundenbuchungService } from "./stundenbuchung.service";

@Module({
  imports: [AuthModule, RechteModule],
  controllers: [LeistungsartController, StundenbuchungController],
  providers: [StundenbuchungService, StundenKalenderService, LeistungsartService],
  exports: [StundenKalenderService],
})
export class StundenbuchungModule {}
