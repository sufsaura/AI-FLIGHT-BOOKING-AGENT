import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './bootstrap';
import { APP_CONFIG, type AppConfig } from './config/config';
import { migrate } from './database/migrate';
import { WorkerService } from './jobs/worker.service';

async function main() {
  const app = await NestFactory.create(AppModule, { bodyParser: true });
  configureApp(app);
  const config = app.get<AppConfig>(APP_CONFIG);
  if (config.NODE_ENV !== 'production') await migrate(config.DATABASE_URL);
  app.enableShutdownHooks();
  // Phase 1: the API process also runs the background worker. Production runs worker.ts separately.
  if (config.WORKER_INTERVAL_MS > 0) app.get(WorkerService).start(config.WORKER_INTERVAL_MS);
  await app.listen(config.PORT);
  console.log(`API listening on :${config.PORT} (provider=${config.FLIGHT_PROVIDER}, ai=${config.AI_PROVIDER === 'anthropic' ? `anthropic:${config.AI_MODEL} (live, paid)` : config.AI_PROVIDER === 'offline' ? 'offline (no live model, no network)' : 'off'})`);
}

void main();
