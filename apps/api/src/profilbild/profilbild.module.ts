import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { AuthModule } from "../auth/auth.module";
import { ProfilbildController } from "./profilbild.controller";
import { ProfilbildService } from "./profilbild.service";

@Module({
  imports: [AuthModule, AuditModule],
  controllers: [ProfilbildController],
  providers: [ProfilbildService],
})
export class ProfilbildModule {}
