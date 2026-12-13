import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { RechteModule } from "../rechte/rechte.module";
import { KlientVorlageController } from "./klient-vorlage.controller";
import { KlientVorlageService } from "./klient-vorlage.service";

@Module({
  imports: [AuthModule, RechteModule],
  controllers: [KlientVorlageController],
  providers: [KlientVorlageService],
})
export class KlientVorlageModule {}
