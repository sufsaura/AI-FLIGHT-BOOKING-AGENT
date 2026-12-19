import { Global, Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig, loadConfig } from './config/config';
import { DB, Database } from './database/db';
import { CLOCK, systemClock } from './common/clock';
import { FIELD_CIPHER, LocalAesGcmCipher } from './crypto/field-cipher';
import { AuditService } from './audit/audit.service';
import { IdempotencyService } from './common/idempotency.service';
import { RateLimiter } from './common/rate-limiter';

/** Cross-cutting infrastructure shared by every module. */
@Global()
@Module({
  providers: [
    { provide: APP_CONFIG, useFactory: () => loadConfig() },
    { provide: DB, inject: [APP_CONFIG], useFactory: (c: AppConfig) => Database.connect(c.DATABASE_URL) },
    { provide: CLOCK, useValue: systemClock },
    { provide: FIELD_CIPHER, inject: [APP_CONFIG], useFactory: (c: AppConfig) => new LocalAesGcmCipher(c.FIELD_ENCRYPTION_KEY, c.APP_SECRET) },
    AuditService,
    IdempotencyService,
    RateLimiter,
  ],
  exports: [APP_CONFIG, DB, CLOCK, FIELD_CIPHER, AuditService, IdempotencyService, RateLimiter],
})
export class CoreModule {}
