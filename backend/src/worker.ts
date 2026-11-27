import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './jobs/worker.module.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  app.enableShutdownHooks();
}

await bootstrap();
