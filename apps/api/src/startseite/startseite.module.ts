import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { RechteModule } from "../rechte/rechte.module";
import { DashboardModule } from "../dashboard/dashboard.module";
import { StartseiteController } from "./startseite.controller";
import { StartseiteService } from "./startseite.service";
import { DiagrammService } from "./diagramm.service";

@Module({
  imports: [AuthModule, RechteModule, DashboardModule],
  controllers: [StartseiteController],
  providers: [StartseiteService, DiagrammService],
})
export class StartseiteModule {}
