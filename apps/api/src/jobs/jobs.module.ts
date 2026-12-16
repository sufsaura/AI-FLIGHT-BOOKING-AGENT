import { Module } from '@nestjs/common';
import { BookingsModule } from '../bookings/bookings.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PassengersModule } from '../passengers/passengers.module';
import { WorkerService } from './worker.service';

@Module({ imports: [BookingsModule, NotificationsModule, PassengersModule], providers: [WorkerService], exports: [WorkerService] })
export class JobsModule {}
