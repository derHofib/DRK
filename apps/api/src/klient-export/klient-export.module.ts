import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { RechteModule } from "../rechte/rechte.module";
import { PdfExportModule } from "../pdf-export/pdf-export.module";
import { KlientExportController } from "./klient-export.controller";
import { KlientExportService } from "./klient-export.service";

@Module({
  // PdfExportModule: Protokolle erscheinen im Export im Design ihres
  // PDF-Exports, erzeugt ueber denselben Weg wie aus der Akte.
  imports: [AuthModule, RechteModule, PdfExportModule],
  controllers: [KlientExportController],
  providers: [KlientExportService],
})
export class KlientExportModule {}
