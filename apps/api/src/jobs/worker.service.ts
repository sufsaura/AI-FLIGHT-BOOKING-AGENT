import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { BookingsService } from '../bookings/bookings.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PassengersService } from '../passengers/passengers.service';
import { CLOCK, type Clock } from '../common/clock';

/**
 * Background work: reconciliation, notification delivery, data retention.
 *
 * Production runs this in the separate worker service, triggered by EventBridge schedules and SQS
 * messages. In Phase 1 the same `tick()` is driven by a timer (see main.ts / worker.ts).
 */
@Injectable()
export class WorkerService implements OnApplicationShutdown {
  private readonly log = new Logger(WorkerService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private lastPurge = 0;

  constructor(
    private readonly bookings: BookingsService,
    private readonly notifications: NotificationsService,
    private readonly passengers: PassengersService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  start(intervalMs = 5000) {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), intervalMs);
    this.log.log(`background worker started (every ${intervalMs} ms)`);
  }

  async tick(): Promise<{ reconciled: number; emails: number; purged: number }> {
    if (this.running) return { reconciled: 0, emails: 0, purged: 0 };
    this.running = true;
    try {
      const reconciled = await this.bookings.reconcileAll();
      const emails = await this.notifications.deliverPending();
      let purged = 0;
      const now = this.clock.now();
      if (now.getTime() - this.lastPurge > 6 * 3600 * 1000) {
        purged = await this.passengers.purgeExpired(now);
        this.lastPurge = now.getTime();
      }
      return { reconciled, emails, purged };
    } catch (err) {
      this.log.error(`worker tick failed: ${(err as Error).message}`);
      return { reconciled: 0, emails: 0, purged: 0 };
    } finally {
      this.running = false;
    }
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }
}
