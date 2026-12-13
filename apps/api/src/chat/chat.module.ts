import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { KalenderModule } from "../kalender/kalender.module";
import { RechteModule } from "../rechte/rechte.module";
import { ChatAnfrageService } from "./chat-anfrage.service";
import { ChatEreignisService } from "./chat-ereignis.service";
import { ChatZugangGuard } from "./chat-zugang.guard";
import { ChatLoeschfristService } from "./chat-loeschfrist.service";
import { ChatNachrichtService } from "./chat-nachricht.service";
import { ChatController } from "./chat.controller";
import { ChatService } from "./chat.service";

@Module({
  imports: [AuthModule, KalenderModule, RechteModule],
  controllers: [ChatController],
  providers: [ChatService, ChatAnfrageService, ChatNachrichtService, ChatEreignisService, ChatLoeschfristService, ChatZugangGuard],
})
export class ChatModule {}
