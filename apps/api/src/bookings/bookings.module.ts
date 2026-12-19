import { Module } from '@nestjs/common';
import { FlightsModule } from '../flights/flights.module';
import { PassengersModule } from '../passengers/passengers.module';
import { PaymentsModule } from '../payments/payments.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { BookingsRepository } from './bookings.repository';
import { BookingsService } from './bookings.service';
import { BookingsController } from './bookings.controller';

@Module({
  imports: [FlightsModule, PassengersModule, PaymentsModule, NotificationsModule],
  providers: [BookingsRepository, BookingsService],
  controllers: [BookingsController],
  exports: [BookingsService],
})
export class BookingsModule {}
