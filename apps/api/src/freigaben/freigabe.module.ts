import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { RechteModule } from "../rechte/rechte.module";
import { ProtokollModule } from "../protokolle/protokoll.module";
import { FreigabeController } from "./freigabe.controller";
import { FreigabeService } from "./freigabe.service";

@Module({
  imports: [AuthModule, RechteModule, ProtokollModule],
  controllers: [FreigabeController],
  providers: [FreigabeService],
  exports: [FreigabeService],
})
export class FreigabeModule {}
