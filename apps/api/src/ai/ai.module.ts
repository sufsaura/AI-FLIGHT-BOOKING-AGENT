import { Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { FlightsModule } from '../flights/flights.module';
import { BookingsModule } from '../bookings/bookings.module';
import { LLM_CLIENT } from './llm-client';
import { createLlmClient } from './llm-provider';
import { AssistantService } from './assistant.service';
import { AssistantController } from './assistant.controller';

@Module({
  imports: [FlightsModule, BookingsModule],
  providers: [{ provide: LLM_CLIENT, inject: [APP_CONFIG], useFactory: (c: AppConfig) => createLlmClient(c) }, AssistantService],
  controllers: [AssistantController],
})
export class AiModule {}
