import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { ProtokollModule } from "../protokolle/protokoll.module";
import { RechteModule } from "../rechte/rechte.module";
import { TagesberichtController } from "./tagesbericht.controller";
import { TagesberichtService } from "./tagesbericht.service";

@Module({
  imports: [AuthModule, ProtokollModule, RechteModule],
  controllers: [TagesberichtController],
  providers: [TagesberichtService],
})
export class TagesberichtModule {}
