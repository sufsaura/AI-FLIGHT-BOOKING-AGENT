import { DemoLlmClient } from './demo-llm-client';
import { Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { FlightsModule } from '../flights/flights.module';
import { BookingsModule } from '../bookings/bookings.module';
import { AnthropicLlmClient, LLM_CLIENT, UnconfiguredLlmClient } from './llm-client';
import { AssistantService } from './assistant.service';
import { AssistantController } from './assistant.controller';

@Module({
  imports: [FlightsModule, BookingsModule],
  providers: [
    {
      provide: LLM_CLIENT,
      inject: [APP_CONFIG],
      useFactory: (c: AppConfig) =>
        c.ANTHROPIC_API_KEY
          ? new AnthropicLlmClient(c.ANTHROPIC_API_KEY, c.AI_MODEL, c.AI_EFFORT)
          : c.AI_DEMO_MODE
            ? new DemoLlmClient()
            : new UnconfiguredLlmClient(),
    },
    AssistantService,
  ],
  controllers: [AssistantController],
})
export class AiModule {}
