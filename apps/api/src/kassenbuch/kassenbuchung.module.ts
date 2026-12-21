import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { AuthModule } from "../auth/auth.module";
import { RechteModule } from "../rechte/rechte.module";
import { KassenbuchungController } from "./kassenbuchung.controller";
import { KassenbuchErweiterungController } from "./kassenbuch-erweiterung.controller";
import { KassenbuchErweiterungService } from "./kassenbuch-erweiterung.service";
import { FesteKostenController } from "./feste-kosten.controller";
import { FesteKostenService } from "./feste-kosten.service";
import { KassenbuchRegelnController } from "./kassenbuch-regeln.controller";
import { KassenbuchRegelnService } from "./kassenbuch-regeln.service";
import { KassenbuchungService } from "./kassenbuchung.service";
import { KassenbuchungTypController } from "./kassenbuchung-typ.controller";
import { KassenbuchungTypService } from "./kassenbuchung-typ.service";

@Module({
  imports: [AuthModule, RechteModule, AuditModule],
  controllers: [FesteKostenController, KassenbuchRegelnController, KassenbuchErweiterungController, KassenbuchungController, KassenbuchungTypController],
  providers: [FesteKostenService, KassenbuchRegelnService, KassenbuchErweiterungService, KassenbuchungService, KassenbuchungTypService],
})
export class KassenbuchungModule {}
