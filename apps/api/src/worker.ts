import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { WorkerService } from './jobs/worker.service';

/** Standalone worker process (production: its own ECS service, triggered by schedules/queues). */
async function main() {
  const app = await NestFactory.createApplicationContext(AppModule);
  app.enableShutdownHooks();
  app.get(WorkerService).start(Number(process.env.WORKER_INTERVAL_MS ?? 5000));
}

void main();
