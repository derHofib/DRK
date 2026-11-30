import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { RechteModule } from "../rechte/rechte.module";
import { ArbeitszeitController } from "./arbeitszeit.controller";
import { ArbeitszeitService } from "./arbeitszeit.service";

@Module({
  imports: [AuthModule, RechteModule],
  controllers: [ArbeitszeitController],
  providers: [ArbeitszeitService],
})
export class ArbeitszeitModule {}
