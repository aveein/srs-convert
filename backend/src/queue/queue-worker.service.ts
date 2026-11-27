import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import {
  JOB_HANDLER_REGISTRY,
  JOB_TYPES,
  PermanentJobError,
  RetryableJobError,
} from '../contracts/jobs.js';
import type {
  JobContext,
  JobHandler,
  JobHandlerRegistry,
  JobPayloads,
  JobType,
} from '../contracts/jobs.js';
import { FileCleanupHandler } from '../cleanup/file-cleanup.handler.js';
import { BullMqQueueTransport } from './bullmq-queue-transport.js';
import {
  ClaimedJob,
  ClaimedSettlement,
  DatabaseQueueService,
  JobCancelledError,
  JobLeaseLostError,
  parseJobOutcome,
  parseJobPayload,
} from './database-queue.service.js';

class WorkerShutdownError extends Error {
  constructor() {
    super('Worker is shutting down');
    this.name = 'WorkerShutdownError';
  }
}

interface ActiveWork {
  controller: AbortController;
  promise: Promise<void>;
}

@Injectable()
export class QueueWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(QueueWorkerService.name);
  private readonly workerId = `worker-${hostname()}-${process.pid}-${randomUUID()}`;
  private readonly concurrency = this.readPositiveInteger(
    'QUEUE_CONCURRENCY',
    4,
  );
  private readonly pollIntervalMs = this.readPositiveInteger(
    'QUEUE_POLL_INTERVAL_MS',
    500,
  );
  private readonly shutdownTimeoutMs = this.readPositiveInteger(
    'WORKER_SHUTDOWN_TIMEOUT_MS',
    25_000,
  );
  private readonly active = new Map<string, ActiveWork>();
  private stopping = false;
  private loopPromise?: Promise<void>;
  private lastRecoveryAt = 0;
  private warnedAboutMissingRegistry = false;

  constructor(
    private readonly queue: DatabaseQueueService,
    private readonly cleanupHandler: FileCleanupHandler,
    private readonly bullMq: BullMqQueueTransport,
    @Optional()
    @Inject(JOB_HANDLER_REGISTRY)
    private readonly registry?: JobHandlerRegistry,
  ) {}

  async onModuleInit(): Promise<void> {
    const driver = process.env.QUEUE_DRIVER ?? 'database';
    if (driver !== 'database' && driver !== 'bullmq') {
      throw new Error('QUEUE_DRIVER must be either database or bullmq');
    }
    if (driver === 'bullmq') {
      await this.bullMq.startConsumer(this.concurrency, async (queueJobId) => {
        if (this.stopping) {
          await this.queue.resetDispatchNotification(queueJobId);
          return;
        }
        const job = await this.queue.claimJobById(
          queueJobId,
          this.workerId,
          this.availableJobTypes(),
        );
        if (job) {
          await this.startJob(job);
        }
      });
      this.loopPromise = this.runBullMqRecovery();
      return;
    }

    this.loopPromise = this.runDatabaseWorker();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    await this.bullMq.pauseConsumer();
    await this.loopPromise;
    const drained = await this.waitForShutdown(this.shutdownTimeoutMs);
    if (!drained) {
      for (const work of this.active.values()) {
        work.controller.abort(new WorkerShutdownError());
      }
      await this.waitForShutdown(Math.min(this.shutdownTimeoutMs, 1_000));
    }

    await this.bullMq.close();
  }

  private async runDatabaseWorker(): Promise<void> {
    while (!this.stopping) {
      try {
        await this.recoverExpiredLeases();
        await this.processSettlements();

        const availableSlots = this.concurrency - this.active.size;
        if (availableSlots > 0) {
          const types = this.availableJobTypes();
          const jobs = await this.queue.claimPendingJobs(
            this.workerId,
            availableSlots,
            types,
          );
          for (const job of jobs) {
            this.startJob(job);
          }
          if (jobs.length > 0) {
            await this.sleep(25);
            continue;
          }
        }
      } catch {
        this.logger.error('Queue worker poll failed; it will retry');
      }
      await this.sleep(this.pollIntervalMs);
    }
  }

  private async runBullMqRecovery(): Promise<void> {
    while (!this.stopping) {
      try {
        await this.recoverExpiredLeases();
        await this.processSettlements();
        await this.queue.dispatchPendingJobs(this.availableJobTypes());
      } catch {
        this.logger.error('BullMQ recovery poll failed; it will retry');
      }
      await this.sleep(this.pollIntervalMs);
    }
  }

  private async recoverExpiredLeases(): Promise<void> {
    const interval = Math.max(this.queue.options.leaseMs, 1_000);
    if (Date.now() - this.lastRecoveryAt < interval) {
      return;
    }
    await this.queue.recoverExpiredLeases();
    this.lastRecoveryAt = Date.now();
  }

  private async processSettlements(): Promise<void> {
    const availableSlots = this.concurrency - this.active.size;
    if (availableSlots <= 0) {
      return;
    }

    const jobs = await this.queue.claimSettlements(
      this.workerId,
      availableSlots,
      this.availableJobTypes(),
    );
    for (const job of jobs) {
      this.startSettlement(job);
    }
  }

  private availableJobTypes(): JobType[] {
    const types = Object.values(JOB_TYPES);
    const available = types.filter(
      (type) => this.getHandler(type) !== undefined,
    );
    if (
      !this.registry &&
      !this.warnedAboutMissingRegistry &&
      available.length === 1 &&
      available[0] === 'FILE_CLEANUP'
    ) {
      this.logger.warn(
        'No conversion job registry is configured; only FILE_CLEANUP jobs will be processed',
      );
      this.warnedAboutMissingRegistry = true;
    }
    return available;
  }

  private getHandler(type: JobType): JobHandler | undefined {
    return type === 'FILE_CLEANUP'
      ? this.cleanupHandler
      : this.registry?.getHandler(type);
  }

  private startJob(job: ClaimedJob): Promise<void> {
    const controller = new AbortController();
    const promise = this.processJob(job, controller);
    this.trackWork(job.id, controller, promise);
    return promise;
  }

  private startSettlement(job: ClaimedSettlement): void {
    const controller = new AbortController();
    const promise = this.processSettlement(job, controller);
    this.trackWork(`${job.id}:settlement`, controller, promise);
  }

  private trackWork(
    id: string,
    controller: AbortController,
    promise: Promise<void>,
  ): void {
    this.active.set(id, { controller, promise });
    void promise
      .finally(() => this.active.delete(id))
      .catch(() => this.logger.error('Worker task failed unexpectedly'));
  }

  private async processJob(
    job: ClaimedJob,
    controller: AbortController,
  ): Promise<void> {
    const heartbeat = this.startHeartbeat(job, controller);
    try {
      const handler = this.getHandler(job.type);
      if (!handler) {
        throw new PermanentJobError(
          `No handler is registered for job type ${job.type}`,
        );
      }
      await handler.handle(this.createContext(job, controller.signal));
      const shutdown = controller.signal.reason instanceof WorkerShutdownError;
      await this.queue.completeAttempt(
        job,
        shutdown
          ? {
              kind: 'failed',
              error: new RetryableJobError(
                'Worker shut down during processing',
              ),
              retryable: true,
            }
          : controller.signal.aborted
            ? { kind: 'cancelled' }
            : { kind: 'completed' },
      );
    } catch (error) {
      if (error instanceof JobLeaseLostError) {
        return;
      }
      if (error instanceof JobCancelledError) {
        try {
          await this.queue.completeAttempt(job, { kind: 'cancelled' });
        } catch (completionError) {
          if (!(completionError instanceof JobLeaseLostError)) {
            this.logger.error('Failed to persist a cancelled job attempt');
          }
        }
        return;
      }
      if (controller.signal.reason instanceof WorkerShutdownError) {
        try {
          await this.queue.completeAttempt(job, {
            kind: 'failed',
            error: new RetryableJobError('Worker shut down during processing'),
            retryable: true,
          });
        } catch (completionError) {
          if (!(completionError instanceof JobLeaseLostError)) {
            this.logger.error('Failed to requeue work during shutdown');
          }
        }
        return;
      }
      if (
        controller.signal.aborted &&
        controller.signal.reason instanceof JobLeaseLostError
      ) {
        return;
      }
      const failure = classifyJobFailure(error);
      try {
        await this.queue.completeAttempt(job, failure);
      } catch (completionError) {
        if (!(completionError instanceof JobLeaseLostError)) {
          this.logger.error('Failed to persist a job attempt result');
        }
      }
    } finally {
      clearInterval(heartbeat);
    }
  }

  private async processSettlement(
    job: ClaimedSettlement,
    controller: AbortController,
  ): Promise<void> {
    try {
      const handler = this.getHandler(job.type);
      if (!handler?.onSettled) {
        await this.queue.markSettlementDelivered(
          job.id,
          job.settlementLeaseToken,
        );
        return;
      }
      const outcome = parseJobOutcome(job.outcome);
      await handler.onSettled(
        this.createContext(job, controller.signal, true),
        outcome,
      );
      await this.queue.markSettlementDelivered(
        job.id,
        job.settlementLeaseToken,
      );
    } catch {
      try {
        await this.queue.releaseSettlement(job.id, job.settlementLeaseToken);
      } catch {
        this.logger.error('Failed to release a job settlement lease');
      }
      this.logger.error('Job settlement callback failed; it will be retried');
    }
  }

  private createContext(
    job: ClaimedJob | ClaimedSettlement,
    signal: AbortSignal,
    settled = false,
  ): JobContext {
    return {
      jobId: job.id,
      payload: parseJobPayload(job.type, job.payload),
      signal,
      attemptNumber: job.attemptNumber,
      maxAttempts: job.maxAttempts,
      isFinalAttempt: settled || job.attemptNumber >= job.maxAttempts,
      reportProgress: async (progress) => {
        if (settled || !('leaseToken' in job)) {
          throw new Error('Progress cannot be updated after job settlement');
        }
        await this.queue.reportProgress(job.id, job.leaseToken, progress);
      },
      enqueue: <TNext extends JobType>(
        type: TNext,
        payload: JobPayloads[TNext],
        options?: { idempotencyKey: string; delayMs?: number },
      ) => this.queue.enqueue(type, payload, options, job.id),
    };
  }

  private startHeartbeat(
    job: ClaimedJob,
    controller: AbortController,
  ): NodeJS.Timeout {
    const intervalMs = Math.max(
      Math.floor(this.queue.options.leaseMs / 3),
      250,
    );
    let running = false;
    const timer = setInterval(() => {
      if (running || controller.signal.aborted) {
        return;
      }
      running = true;
      void this.queue
        .heartbeat(job.id, job.leaseToken)
        .then((result) => {
          if (result.status === 'CANCELLED') {
            controller.abort(new JobCancelledError());
          } else if (result.status === 'LOST') {
            controller.abort(new JobLeaseLostError());
          }
        })
        .catch(() => {
          controller.abort(new JobLeaseLostError());
        })
        .finally(() => {
          running = false;
        });
    }, intervalMs);
    timer.unref();
    return timer;
  }

  private async waitForShutdown(timeoutMs: number): Promise<boolean> {
    if (this.active.size === 0) {
      return true;
    }
    const active = Promise.all(
      [...this.active.values()].map(({ promise }) => promise),
    ).then(() => true);
    let timeout: NodeJS.Timeout | undefined;
    const drained = await Promise.race([
      active,
      new Promise<boolean>((resolve) => {
        timeout = setTimeout(() => resolve(false), timeoutMs);
      }),
    ]);
    if (timeout) {
      clearTimeout(timeout);
    }
    return drained;
  }

  private async sleep(durationMs: number): Promise<void> {
    await new Promise<void>((resolve) => setTimeout(resolve, durationMs));
  }

  private readPositiveInteger(name: string, fallback: number): number {
    const value = process.env[name];
    if (value === undefined || value === '') {
      return fallback;
    }
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      throw new Error(`${name} must be a positive safe integer`);
    }
    return parsed;
  }
}

export function classifyJobFailure(error: unknown): {
  kind: 'failed';
  error: Error;
  retryable: boolean;
  retryAfterMs?: number;
} {
  const failure =
    error instanceof Error ? error : new Error('Job failed unexpectedly');
  if (failure instanceof PermanentJobError) {
    return { kind: 'failed', error: failure, retryable: false };
  }
  if (failure instanceof RetryableJobError) {
    return {
      kind: 'failed',
      error: failure,
      retryable: true,
      retryAfterMs: failure.retryAfterMs,
    };
  }
  if (
    failure.name === 'CodaError' &&
    'code' in failure &&
    failure.code === 'QUOTA_EXCEEDED'
  ) {
    return { kind: 'failed', error: failure, retryable: false };
  }
  if (failure.name === 'CodaError' && 'retryable' in failure) {
    const retryable = failure.retryable;
    if (typeof retryable === 'boolean') {
      const retryAfterMs =
        'retryAfterMs' in failure && typeof failure.retryAfterMs === 'number'
          ? failure.retryAfterMs
          : undefined;
      return { kind: 'failed', error: failure, retryable, retryAfterMs };
    }
  }
  return { kind: 'failed', error: failure, retryable: true };
}
