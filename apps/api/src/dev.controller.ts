import { Body, Controller, Get, Inject, NotFoundException, Post } from '@nestjs/common';
import { z } from 'zod';
import { APP_CONFIG, type AppConfig } from './config/config';
import { FLIGHT_PROVIDER, type FlightProvider } from './flights/provider';
import { MockFlightProvider } from './flights/mock.provider';
import { SIMULATED_CARDS } from './payments/simulated.gateway';
import { Public } from './auth/auth.guard';

const ScenarioBody = z.object({
  scenario: z.enum(['price_increase_on_reprice', 'unavailable_on_reprice', 'order_rejected', 'order_timeout_created', 'order_timeout_not_created', 'ticketing_delayed']).nullable(),
});

/** Sandbox-only helpers for demonstrating failure handling. Not mounted in production. */
@Controller('dev')
export class DevController {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(FLIGHT_PROVIDER) private readonly provider: FlightProvider,
  ) {}

  @Public()
  @Get('sandbox')
  sandbox() {
    this.assertSandbox();
    return { provider: this.provider.name, testPaymentMethods: SIMULATED_CARDS };
  }

  @Post('mock-scenario')
  scenario(@Body() body: unknown) {
    this.assertSandbox();
    if (!(this.provider instanceof MockFlightProvider)) throw new NotFoundException();
    const { scenario } = ScenarioBody.parse(body);
    this.provider.setGlobalScenario(scenario);
    return { scenario };
  }

  private assertSandbox() {
    if (this.config.NODE_ENV === 'production') throw new NotFoundException();
  }
}
