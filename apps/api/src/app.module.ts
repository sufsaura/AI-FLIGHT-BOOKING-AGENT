import { Controller, Get, Module } from '@nestjs/common';
import { CoreModule } from './core.module';
import { AuthModule } from './auth/auth.module';
import { FlightsModule } from './flights/flights.module';
import { BookingsModule } from './bookings/bookings.module';
import { AiModule } from './ai/ai.module';
import { JobsModule } from './jobs/jobs.module';
import { DevController } from './dev.controller';
import { Public } from './auth/auth.guard';

@Controller('health')
class HealthController {
  @Public()
  @Get()
  health() {
    return { ok: true };
  }
}

@Module({
  imports: [CoreModule, AuthModule, FlightsModule, BookingsModule, AiModule, JobsModule],
  controllers: [HealthController, DevController],
})
export class AppModule {}
