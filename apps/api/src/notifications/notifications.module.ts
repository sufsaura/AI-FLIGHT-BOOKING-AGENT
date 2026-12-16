import { Module } from '@nestjs/common';
import { EMAIL_SENDER, LogOnlyEmailSender, NotificationsService } from './notifications.service';

@Module({
  providers: [{ provide: EMAIL_SENDER, useFactory: () => new LogOnlyEmailSender() }, NotificationsService],
  exports: [NotificationsService, EMAIL_SENDER],
})
export class NotificationsModule {}
