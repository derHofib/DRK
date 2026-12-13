import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { RechteModule } from "../rechte/rechte.module";
import { AmtController } from "./amt.controller";
import { AmtService } from "./amt.service";

@Module({
  imports: [AuthModule, RechteModule],
  controllers: [AmtController],
  providers: [AmtService],
})
export class AmtModule {}
