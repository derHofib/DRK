import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { AuthModule } from "../auth/auth.module";
import { RechteModule } from "../rechte/rechte.module";
import { KassenbuchungController } from "./kassenbuchung.controller";
import { KassenbuchErweiterungController } from "./kassenbuch-erweiterung.controller";
import { KassenbuchErweiterungService } from "./kassenbuch-erweiterung.service";
import { KassenbuchungService } from "./kassenbuchung.service";
import { KassenbuchungTypController } from "./kassenbuchung-typ.controller";
import { KassenbuchungTypService } from "./kassenbuchung-typ.service";

@Module({
  imports: [AuthModule, RechteModule, AuditModule],
  controllers: [KassenbuchErweiterungController, KassenbuchungController, KassenbuchungTypController],
  providers: [KassenbuchErweiterungService, KassenbuchungService, KassenbuchungTypService],
})
export class KassenbuchungModule {}
