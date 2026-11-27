import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';

const QUEUE_NAME = 'coda-pdf-jobs';

@Injectable()
export class BullMqQueueTransport implements OnModuleDestroy {
  private readonly logger = new Logger(BullMqQueueTransport.name);
  readonly enabled: boolean;
  private queue?: Queue<{ queueJobId: string }>;
  private worker?: Worker<{ queueJobId: string }>;

  constructor() {
    const driver = process.env.QUEUE_DRIVER ?? 'database';
    const redisEnabled = this.readBoolean('REDIS_ENABLED', false);
    if (driver !== 'database' && driver !== 'bullmq') {
      throw new Error('QUEUE_DRIVER must be either database or bullmq');
    }
    if (driver === 'bullmq' && !redisEnabled) {
      throw new Error('QUEUE_DRIVER=bullmq requires REDIS_ENABLED=true');
    }
    this.enabled = driver === 'bullmq';
  }

  async publish(queueJobId: string, delayMs: number): Promise<void> {
    if (!this.enabled) {
      return;
    }
    const queue = this.getQueue();
    await queue.add(
      'dispatch',
      { queueJobId },
      {
        jobId: queueJobId,
        delay: Math.max(0, delayMs),
        removeOnComplete: true,
        removeOnFail: true,
      },
    );
  }

  async startConsumer(
    concurrency: number,
    processJob: (queueJobId: string) => Promise<void>,
  ): Promise<void> {
    if (!this.enabled) {
      return;
    }
    this.worker = new Worker<{ queueJobId: string }>(
      QUEUE_NAME,
      async (job) => {
        const queueJobId = job.data?.queueJobId;
        if (!queueJobId) {
          throw new Error('BullMQ dispatch is missing its queue job ID');
        }
        await processJob(queueJobId);
      },
      {
        connection: this.connectionOptions(),
        concurrency,
        maxStalledCount: 1,
        stalledInterval: 30_000,
      },
    );
    this.worker.on('error', () => {
      this.logger.error('BullMQ worker transport error');
    });
    await this.worker.waitUntilReady();
  }

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }

  async pauseConsumer(): Promise<void> {
    await this.worker?.pause(true);
  }

  async close(): Promise<void> {
    const worker = this.worker;
    const queue = this.queue;
    this.worker = undefined;
    this.queue = undefined;
    await worker?.close();
    await queue?.close();
  }

  private getQueue(): Queue<{ queueJobId: string }> {
    if (!this.queue) {
      this.queue = new Queue<{ queueJobId: string }>(QUEUE_NAME, {
        connection: this.connectionOptions(),
      });
    }
    return this.queue;
  }

  private connectionOptions(): {
    host: string;
    port: number;
    password?: string;
    maxRetriesPerRequest: null;
  } {
    const host = process.env.REDIS_HOST?.trim() || 'localhost';
    const portValue = process.env.REDIS_PORT ?? '6379';
    const port = Number(portValue);
    if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
      throw new Error('REDIS_PORT must be an integer between 1 and 65535');
    }

    return {
      host,
      port,
      ...(process.env.REDIS_PASSWORD
        ? { password: process.env.REDIS_PASSWORD }
        : {}),
      maxRetriesPerRequest: null,
    };
  }

  private readBoolean(name: string, fallback: boolean): boolean {
    const value = process.env[name];
    if (value === undefined || value === '') {
      return fallback;
    }
    if (value !== 'true' && value !== 'false') {
      throw new Error(`${name} must be either true or false`);
    }
    return value === 'true';
  }
}
