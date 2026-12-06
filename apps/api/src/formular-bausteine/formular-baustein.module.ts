import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { RechteModule } from "../rechte/rechte.module";
import { FormularBausteinController } from "./formular-baustein.controller";
import { FormularBausteinService } from "./formular-baustein.service";

@Module({
  imports: [AuthModule, RechteModule],
  controllers: [FormularBausteinController],
  providers: [FormularBausteinService],
})
export class FormularBausteinModule {}
