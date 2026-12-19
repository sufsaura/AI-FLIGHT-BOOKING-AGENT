import { Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { FLIGHT_PROVIDER, type FlightProvider } from './provider';
import { MockFlightProvider } from './mock.provider';
import { DuffelFlightProvider } from './duffel.provider';
import { FlightsService } from './flights.service';
import { FlightsController } from './flights.controller';

export function createFlightProvider(c: AppConfig): FlightProvider {
  if (c.FLIGHT_PROVIDER === 'duffel') return new DuffelFlightProvider(c.DUFFEL_ACCESS_TOKEN!);
  return new MockFlightProvider(c.NODE_ENV === 'test' ? 0 : 400);
}

@Module({
  providers: [{ provide: FLIGHT_PROVIDER, inject: [APP_CONFIG], useFactory: createFlightProvider }, FlightsService],
  controllers: [FlightsController],
  exports: [FLIGHT_PROVIDER, FlightsService],
})
export class FlightsModule {}
