import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { RechteModule } from "../rechte/rechte.module";
import { BelegungController } from "./belegung.controller";
import { BelegungService } from "./belegung.service";

@Module({
  imports: [AuthModule, RechteModule],
  controllers: [BelegungController],
  providers: [BelegungService],
})
export class BelegungModule {}
