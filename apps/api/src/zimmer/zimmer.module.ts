import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { RechteModule } from "../rechte/rechte.module";
import { AuditModule } from "../audit/audit.module";
import { ZimmerController } from "./zimmer.controller";
import { ZimmerService } from "./zimmer.service";
import { ZimmerSteckbriefService } from "./zimmer-steckbrief.service";

@Module({
  imports: [AuthModule, RechteModule, AuditModule],
  controllers: [ZimmerController],
  providers: [ZimmerService, ZimmerSteckbriefService],
})
export class ZimmerModule {}
