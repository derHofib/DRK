import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { AuthModule } from "../auth/auth.module";
import { RechteModule } from "../rechte/rechte.module";
import { BenutzerController } from "./benutzer.controller";
import { BenutzerService } from "./benutzer.service";
import { MitarbeiterVorlageController } from "./mitarbeiter-vorlage.controller";
import { MitarbeiterVorlageService } from "./mitarbeiter-vorlage.service";

@Module({
  imports: [AuthModule, RechteModule, AuditModule],
  controllers: [BenutzerController, MitarbeiterVorlageController],
  providers: [BenutzerService, MitarbeiterVorlageService],
})
export class BenutzerModule {}
