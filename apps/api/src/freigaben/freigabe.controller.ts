import { Controller, Get } from "@nestjs/common";
import { Authenticated } from "../common/authenticated.decorator";
import { FreigabeService } from "./freigabe.service";

@Controller()
@Authenticated()
export class FreigabeController {
  constructor(private readonly freigaben: FreigabeService) {}

  @Get("freigaben")
  async liste() {
    return this.freigaben.fuerMich();
  }
}
