import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  JobEnqueueOptions,
  JobOutcome,
  JobPayload,
  JobPayloads,
  JobProgress,
  JobType,
} from '../contracts/jobs.js';
import { PermanentJobError, RetryableJobError } from '../contracts/jobs.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { BullMqQueueTransport } from './bullmq-queue-transport.js';

export class JobLeaseLostError extends Error {
  constructor() {
    super('The worker no longer owns this job lease');
    this.name = 'JobLeaseLostError';
  }
}

export class JobCancelledError extends Error {
  constructor() {
    super('The job was cancelled');
    this.name = 'JobCancelledError';
  }
}

export interface ClaimedJob {
  id: string;
  type: JobType;
  payload: Prisma.JsonValue;
  attemptNumber: number;
  maxAttempts: number;
  leaseToken: string;
}

export interface ClaimedSettlement {
  id: string;
  type: JobType;
  payload: Prisma.JsonValue;
  attemptNumber: number;
  maxAttempts: number;
  outcome: Prisma.JsonValue;
  settlementLeaseToken: string;
}

export interface CompletionRequest {
  kind: 'completed' | 'failed' | 'cancelled';
  error?: Error;
  retryable?: boolean;
  retryAfterMs?: number;
}

export interface WorkerQueueOptions {
  leaseMs: number;
  maxAttempts: number;
  retryBaseMs: number;
  retryMaxMs: number;
}

export interface HeartbeatResult {
  status: 'ACTIVE' | 'CANCELLED' | 'LOST';
}

@Injectable()
export class DatabaseQueueService {
  readonly options: WorkerQueueOptions;

  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    @Inject(BullMqQueueTransport)
    private readonly bullMq?: BullMqQueueTransport,
  ) {
    this.options = {
      leaseMs: this.readPositiveInteger('QUEUE_LEASE_MS', 30_000),
      maxAttempts: this.readPositiveInteger('QUEUE_MAX_ATTEMPTS', 5),
      retryBaseMs: this.readPositiveInteger('QUEUE_RETRY_BASE_MS', 1_000),
      retryMaxMs: this.readPositiveInteger('QUEUE_RETRY_MAX_MS', 300_000),
    };
    if (this.options.retryMaxMs < this.options.retryBaseMs) {
      throw new Error(
        'QUEUE_RETRY_MAX_MS must be at least QUEUE_RETRY_BASE_MS',
      );
    }
  }

  async enqueue<T extends JobType>(
    type: T,
    payload: JobPayloads[T],
    options?: Partial<JobEnqueueOptions>,
    parentJobId?: string,
  ): Promise<string> {
    const parent = parentJobId
      ? await this.prisma.queueJob.findUnique({
          where: { id: parentJobId },
          select: { extractionJobId: true, exportJobId: true },
        })
      : undefined;
    if (parentJobId && !parent) {
      throw new Error('Parent queue job was not found');
    }
    return this.enqueueWithReferences(
      type,
      payload,
      options,
      parentJobId,
      parent
        ? {
            extractionJobId: parent.extractionJobId ?? undefined,
            exportJobId: parent.exportJobId ?? undefined,
          }
        : {},
    );
  }

  async enqueueForExtraction<T extends JobType>(
    type: T,
    payload: JobPayloads[T],
    extractionJobId: string,
    options?: Partial<JobEnqueueOptions>,
  ): Promise<string> {
    return this.enqueueWithReferences(type, payload, options, undefined, {
      extractionJobId,
    });
  }

  async enqueueForExport<T extends JobType>(
    type: T,
    payload: JobPayloads[T],
    exportJobId: string,
    options?: Partial<JobEnqueueOptions>,
  ): Promise<string> {
    return this.enqueueWithReferences(type, payload, options, undefined, {
      exportJobId,
    });
  }

  private async enqueueWithReferences<T extends JobType>(
    type: T,
    payload: JobPayloads[T],
    options: Partial<JobEnqueueOptions> | undefined,
    parentJobId: string | undefined,
    references: { extractionJobId?: string; exportJobId?: string },
  ): Promise<string> {
    const idempotencyKey =
      options?.idempotencyKey ??
      this.createFallbackIdempotencyKey(type, payload, parentJobId);
    if (!idempotencyKey.trim() || idempotencyKey.length > 255) {
      throw new Error('Idempotency key must contain 1 to 255 characters');
    }

    const delayMs = options?.delayMs ?? 0;
    if (!Number.isSafeInteger(delayMs) || delayMs < 0) {
      throw new Error('delayMs must be a non-negative safe integer');
    }

    const availableAt = new Date(Date.now() + delayMs);
    if (!Number.isFinite(availableAt.getTime())) {
      throw new Error('delayMs is outside the supported date range');
    }

    await this.prisma.queueJob.createMany({
      data: [
        {
          type,
          status: 'PENDING',
          payload: JSON.parse(
            stableSerialize(payload),
          ) as Prisma.InputJsonValue,
          idempotencyKey,
          extractionJobId: references.extractionJobId,
          exportJobId: references.exportJobId,
          maxAttempts: this.options.maxAttempts,
          availableAt,
        },
      ],
      skipDuplicates: true,
    });

    const job = await this.prisma.queueJob.findUnique({
      where: { idempotencyKey },
      select: { id: true },
    });
    if (!job) {
      throw new Error('Enqueued job could not be read back');
    }
    await this.dispatchPendingJobs([type], 1, [job.id]);
    return job.id;
  }

  async claimJobById(
    jobId: string,
    workerId: string,
    types: JobType[],
  ): Promise<ClaimedJob | undefined> {
    if (!types.length) {
      return undefined;
    }
    this.validateWorkerId(workerId);

    return this.prisma.$transaction(
      async (transaction) => {
        const rows = await transaction.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`
            SELECT id FROM QueueJob
            WHERE id = ${jobId}
            FOR UPDATE
          `,
        );
        if (!rows.length) {
          return undefined;
        }

        const current = await transaction.queueJob.findUnique({
          where: { id: jobId },
        });
        if (
          !current ||
          current.status !== 'PENDING' ||
          !types.includes(current.type) ||
          current.attemptCount >= current.maxAttempts
        ) {
          return undefined;
        }
        const now = new Date();
        if (current.availableAt > now) {
          await transaction.queueJob.update({
            where: { id: current.id },
            data: { dispatchNotifiedAt: null },
          });
          return undefined;
        }

        const attemptNumber = current.attemptCount + 1;
        const leaseToken = randomUUID();
        await transaction.queueJob.update({
          where: { id: current.id },
          data: {
            status: 'PROCESSING',
            attemptCount: { increment: 1 },
            leaseOwner: workerId,
            leaseToken,
            leaseExpiresAt: this.expirationFrom(now),
            heartbeatAt: now,
            startedAt: current.startedAt ?? now,
          },
        });
        await transaction.jobAttempt.create({
          data: {
            queueJobId: current.id,
            attemptNumber,
            status: 'PROCESSING',
            startedAt: now,
          },
        });
        return {
          id: current.id,
          type: current.type,
          payload: current.payload,
          attemptNumber,
          maxAttempts: current.maxAttempts,
          leaseToken,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  }

  async dispatchPendingJobs(
    types: JobType[],
    limit = 100,
    jobIds?: string[],
  ): Promise<number> {
    if (!this.bullMq?.enabled || !types.length || limit <= 0) {
      return 0;
    }
    const jobs = await this.prisma.queueJob.findMany({
      where: {
        status: 'PENDING',
        dispatchNotifiedAt: null,
        type: { in: types },
        ...(jobIds ? { id: { in: jobIds } } : {}),
      },
      orderBy: [{ availableAt: 'asc' }, { createdAt: 'asc' }],
      take: Math.floor(limit),
      select: { id: true, availableAt: true },
    });

    let dispatched = 0;
    for (const job of jobs) {
      await this.bullMq.publish(
        job.id,
        Math.max(0, job.availableAt.getTime() - Date.now()),
      );
      await this.prisma.queueJob.updateMany({
        where: {
          id: job.id,
          status: 'PENDING',
          dispatchNotifiedAt: null,
        },
        data: { dispatchNotifiedAt: new Date() },
      });
      dispatched += 1;
    }
    return dispatched;
  }

  async resetDispatchNotification(jobId: string): Promise<void> {
    await this.prisma.queueJob.updateMany({
      where: { id: jobId, status: 'PENDING' },
      data: { dispatchNotifiedAt: null },
    });
  }

  async claimPendingJobs(
    workerId: string,
    limit: number,
    types: JobType[],
  ): Promise<ClaimedJob[]> {
    if (!types.length || limit <= 0) {
      return [];
    }
    this.validateWorkerId(workerId);

    return this.prisma.$transaction(
      async (transaction) => {
        const now = new Date();
        const rows = await transaction.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`
            SELECT id FROM QueueJob
            WHERE status = 'PENDING'
              AND availableAt <= ${now}
              AND attemptCount < maxAttempts
              AND type IN (${Prisma.join(types)})
            ORDER BY availableAt ASC, createdAt ASC
            LIMIT ${Math.floor(limit)}
            FOR UPDATE SKIP LOCKED
          `,
        );
        const claimed: ClaimedJob[] = [];

        for (const row of rows) {
          const current = await transaction.queueJob.findUnique({
            where: { id: row.id },
          });
          if (!current || current.status !== 'PENDING') {
            continue;
          }

          const attemptNumber = current.attemptCount + 1;
          const leaseToken = randomUUID();
          await transaction.queueJob.update({
            where: { id: current.id },
            data: {
              status: 'PROCESSING',
              attemptCount: { increment: 1 },
              leaseOwner: workerId,
              leaseToken,
              leaseExpiresAt: this.expirationFrom(now),
              heartbeatAt: now,
              startedAt: current.startedAt ?? now,
            },
          });
          await transaction.jobAttempt.create({
            data: {
              queueJobId: current.id,
              attemptNumber,
              status: 'PROCESSING',
              startedAt: now,
            },
          });
          claimed.push({
            id: current.id,
            type: current.type,
            payload: current.payload,
            attemptNumber,
            maxAttempts: current.maxAttempts,
            leaseToken,
          });
        }
        return claimed;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  }

  async heartbeat(jobId: string, leaseToken: string): Promise<HeartbeatResult> {
    const now = new Date();
    const updated = await this.prisma.queueJob.updateMany({
      where: {
        id: jobId,
        status: 'PROCESSING',
        leaseToken,
        cancelledAt: null,
      },
      data: {
        heartbeatAt: now,
        leaseExpiresAt: this.expirationFrom(now),
      },
    });
    if (updated.count) {
      return { status: 'ACTIVE' };
    }

    const job = await this.prisma.queueJob.findUnique({
      where: { id: jobId },
      select: { status: true, cancelledAt: true },
    });
    return {
      status: job?.cancelledAt ? 'CANCELLED' : 'LOST',
    };
  }

  async reportProgress(
    jobId: string,
    leaseToken: string,
    progress: JobProgress,
  ): Promise<void> {
    const now = new Date();
    const updated = await this.prisma.queueJob.updateMany({
      where: {
        id: jobId,
        status: 'PROCESSING',
        leaseToken,
        cancelledAt: null,
      },
      data: {
        progress: JSON.parse(
          stableSerialize(progress),
        ) as Prisma.InputJsonValue,
        heartbeatAt: now,
        leaseExpiresAt: this.expirationFrom(now),
      },
    });
    if (updated.count) {
      return;
    }

    const job = await this.prisma.queueJob.findUnique({
      where: { id: jobId },
      select: { cancelledAt: true },
    });
    if (job?.cancelledAt) {
      throw new JobCancelledError();
    }
    throw new JobLeaseLostError();
  }

  async requestCancellation(jobId: string): Promise<boolean> {
    return this.prisma.$transaction(async (transaction) => {
      const rows = await transaction.$queryRaw<
        Array<{ status: string; cancelledAt: Date | null }>
      >(Prisma.sql`
        SELECT status, cancelledAt
        FROM QueueJob
        WHERE id = ${jobId}
        FOR UPDATE
      `);
      const job = rows[0];
      if (
        !job ||
        job.status === 'COMPLETED' ||
        job.status === 'FAILED' ||
        job.status === 'CANCELLED'
      ) {
        return false;
      }

      const now = new Date();
      if (job.status === 'PENDING') {
        await transaction.queueJob.update({
          where: { id: jobId },
          data: {
            status: 'CANCELLED',
            cancelledAt: now,
            completedAt: now,
            leaseOwner: null,
            leaseToken: null,
            leaseExpiresAt: null,
          },
        });
      } else if (!job.cancelledAt) {
        await transaction.queueJob.update({
          where: { id: jobId },
          data: { cancelledAt: now },
        });
      }
      return true;
    });
  }

  async completeAttempt(
    job: ClaimedJob,
    completion: CompletionRequest,
  ): Promise<void> {
    await this.prisma.$transaction(
      async (transaction) => {
        const rows = await transaction.$queryRaw<
          Array<{
            status: string;
            cancelledAt: Date | null;
            attemptCount: number;
            maxAttempts: number;
            leaseToken: string | null;
          }>
        >(Prisma.sql`
          SELECT status, cancelledAt, attemptCount, maxAttempts, leaseToken
          FROM QueueJob
          WHERE id = ${job.id}
          FOR UPDATE
        `);
        const current = rows[0];
        if (
          !current ||
          current.status !== 'PROCESSING' ||
          current.attemptCount !== job.attemptNumber ||
          current.leaseToken !== job.leaseToken
        ) {
          throw new JobLeaseLostError();
        }

        const now = new Date();
        const cancelled =
          completion.kind === 'cancelled' || current.cancelledAt !== null;
        const failed = completion.kind === 'failed';
        const retryable = failed && completion.retryable !== false;
        const terminal =
          !retryable ||
          current.attemptCount >= current.maxAttempts ||
          cancelled;
        const retryDelay = failed
          ? this.retryDelay(job.attemptNumber, completion.retryAfterMs)
          : 0;
        const status = cancelled
          ? 'CANCELLED'
          : !failed
            ? 'COMPLETED'
            : terminal
              ? 'FAILED'
              : 'PENDING';
        const errorMessage = failed
          ? this.safeErrorMessage(completion.error)
          : null;
        const settlementOutcome: Prisma.InputJsonValue | undefined =
          !cancelled && (status === 'COMPLETED' || status === 'FAILED')
            ? this.toJsonOutcome({
                status,
                terminal: true,
                retryable,
                errorMessage,
              })
            : undefined;

        await transaction.jobAttempt.update({
          where: {
            queueJobId_attemptNumber: {
              queueJobId: job.id,
              attemptNumber: job.attemptNumber,
            },
          },
          data: {
            status: cancelled ? 'CANCELLED' : failed ? 'FAILED' : 'COMPLETED',
            completedAt: now,
            errorMessage,
          },
        });

        await transaction.queueJob.update({
          where: { id: job.id },
          data: {
            status,
            dispatchNotifiedAt: status === 'PENDING' ? null : undefined,
            availableAt:
              status === 'PENDING'
                ? new Date(now.getTime() + retryDelay)
                : undefined,
            completedAt:
              status === 'PENDING' ? null : status === 'CANCELLED' ? now : now,
            cancelledAt: cancelled ? (current.cancelledAt ?? now) : undefined,
            lastError: errorMessage,
            settlementOutcome,
            settlementDeliveredAt:
              status === 'COMPLETED' || status === 'FAILED' ? null : undefined,
            settlementLeaseOwner: null,
            settlementLeaseToken: null,
            settlementLeaseExpiresAt: null,
            leaseOwner: null,
            leaseToken: null,
            leaseExpiresAt: null,
            heartbeatAt: now,
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  }

  async recoverExpiredLeases(limit = 100): Promise<number> {
    return this.prisma.$transaction(
      async (transaction) => {
        const now = new Date();
        const rows = await transaction.$queryRaw<
          Array<{
            id: string;
            attemptCount: number;
            maxAttempts: number;
            cancelledAt: Date | null;
          }>
        >(Prisma.sql`
          SELECT id, attemptCount, maxAttempts, cancelledAt
          FROM QueueJob
          WHERE status = 'PROCESSING'
            AND leaseExpiresAt <= ${now}
          ORDER BY leaseExpiresAt ASC
          LIMIT ${Math.floor(limit)}
          FOR UPDATE SKIP LOCKED
        `);

        for (const job of rows) {
          const cancelled = job.cancelledAt !== null;
          const retryable = !cancelled && job.attemptCount < job.maxAttempts;
          const terminal = !retryable && !cancelled;
          const errorMessage = 'Worker lease expired before completing the job';
          const status = cancelled
            ? 'CANCELLED'
            : retryable
              ? 'PENDING'
              : 'FAILED';
          const attemptStatus = cancelled ? 'CANCELLED' : 'FAILED';

          await transaction.jobAttempt.updateMany({
            where: {
              queueJobId: job.id,
              attemptNumber: job.attemptCount,
              status: 'PROCESSING',
            },
            data: {
              status: attemptStatus,
              completedAt: now,
              errorMessage,
            },
          });

          await transaction.queueJob.update({
            where: { id: job.id },
            data: {
              status,
              dispatchNotifiedAt: retryable ? null : undefined,
              availableAt: retryable
                ? new Date(now.getTime() + this.retryDelay(job.attemptCount))
                : undefined,
              completedAt: retryable ? null : now,
              cancelledAt: cancelled ? (job.cancelledAt ?? now) : undefined,
              lastError: errorMessage,
              settlementOutcome: terminal
                ? this.toJsonOutcome({
                    status: 'FAILED',
                    terminal: true,
                    retryable: true,
                    errorMessage,
                  })
                : undefined,
              settlementDeliveredAt: terminal ? null : undefined,
              leaseOwner: null,
              leaseToken: null,
              leaseExpiresAt: null,
              heartbeatAt: now,
            },
          });
        }
        return rows.length;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  }

  async claimSettlements(
    workerId: string,
    limit: number,
    types: JobType[],
  ): Promise<ClaimedSettlement[]> {
    if (!types.length || limit <= 0) {
      return [];
    }
    this.validateWorkerId(workerId);

    return this.prisma.$transaction(
      async (transaction) => {
        const now = new Date();
        const rows = await transaction.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`
            SELECT id FROM QueueJob
            WHERE status IN ('COMPLETED', 'FAILED')
              AND settlementOutcome IS NOT NULL
              AND settlementDeliveredAt IS NULL
              AND (
                settlementLeaseExpiresAt IS NULL
                OR settlementLeaseExpiresAt <= ${now}
              )
              AND type IN (${Prisma.join(types)})
            ORDER BY completedAt ASC
            LIMIT ${Math.floor(limit)}
            FOR UPDATE SKIP LOCKED
          `,
        );
        const claimed: ClaimedSettlement[] = [];
        for (const row of rows) {
          const leaseToken = randomUUID();
          await transaction.queueJob.update({
            where: { id: row.id },
            data: {
              settlementLeaseOwner: workerId,
              settlementLeaseToken: leaseToken,
              settlementLeaseExpiresAt: new Date(
                now.getTime() + this.options.leaseMs,
              ),
            },
          });
          const job = await transaction.queueJob.findUniqueOrThrow({
            where: { id: row.id },
          });
          if (!job.settlementOutcome) {
            continue;
          }
          claimed.push({
            id: job.id,
            type: job.type,
            payload: job.payload,
            attemptNumber: job.attemptCount,
            maxAttempts: job.maxAttempts,
            outcome: job.settlementOutcome,
            settlementLeaseToken: leaseToken,
          });
        }
        return claimed;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  }

  async markSettlementDelivered(
    jobId: string,
    leaseToken: string,
  ): Promise<void> {
    const result = await this.prisma.queueJob.updateMany({
      where: {
        id: jobId,
        settlementLeaseToken: leaseToken,
        settlementDeliveredAt: null,
      },
      data: {
        settlementDeliveredAt: new Date(),
        settlementLeaseOwner: null,
        settlementLeaseToken: null,
        settlementLeaseExpiresAt: null,
      },
    });
    if (!result.count) {
      throw new JobLeaseLostError();
    }
  }

  async releaseSettlement(jobId: string, leaseToken: string): Promise<void> {
    await this.prisma.queueJob.updateMany({
      where: {
        id: jobId,
        settlementLeaseToken: leaseToken,
        settlementDeliveredAt: null,
      },
      data: {
        settlementLeaseOwner: null,
        settlementLeaseToken: null,
        settlementLeaseExpiresAt: new Date(
          Date.now() + this.options.retryBaseMs,
        ),
      },
    });
  }

  private createFallbackIdempotencyKey(
    type: JobType,
    payload: JobPayload,
    parentJobId?: string,
  ): string {
    const scope = parentJobId ? `child:${parentJobId}` : 'root';
    const digest = createHash('sha256')
      .update(`${scope}\0${type}\0${stableSerialize(payload)}`)
      .digest('hex');
    return `auto:${digest}`;
  }

  private expirationFrom(now: Date): Date {
    return new Date(now.getTime() + this.options.leaseMs);
  }

  private retryDelay(attemptNumber: number, requestedDelay?: number): number {
    if (requestedDelay !== undefined) {
      if (!Number.isSafeInteger(requestedDelay) || requestedDelay < 0) {
        throw new Error('retryAfterMs must be a non-negative safe integer');
      }
      return requestedDelay;
    }
    const multiplier = 2 ** Math.max(0, attemptNumber - 1);
    return Math.min(
      this.options.retryBaseMs * multiplier,
      this.options.retryMaxMs,
    );
  }

  private safeErrorMessage(error?: Error): string | null {
    if (!error) {
      return 'Job failed';
    }
    if (
      error instanceof PermanentJobError ||
      error instanceof RetryableJobError ||
      error.name === 'CodaError'
    ) {
      return error.message;
    }
    return 'Job handler failed unexpectedly';
  }

  private toJsonOutcome(
    outcome: Pick<JobOutcome, 'status' | 'terminal' | 'retryable'> & {
      errorMessage: string | null;
    },
  ): Prisma.InputJsonValue {
    return {
      status: outcome.status,
      terminal: outcome.terminal,
      retryable: outcome.retryable,
      ...(outcome.errorMessage ? { error: outcome.errorMessage } : {}),
    };
  }

  private validateWorkerId(workerId: string): void {
    if (!workerId || workerId.length > 191) {
      throw new Error('Worker ID must contain 1 to 191 characters');
    }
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

export function parseJobPayload(
  type: JobType,
  value: Prisma.JsonValue,
): JobPayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new PermanentJobError('Job payload must be a JSON object');
  }
  const record = value as Record<string, Prisma.JsonValue>;
  const requiredStringFields: Record<JobType, string[]> = {
    DOCUMENT_DISCOVERY: ['documentId', 'extractionJobId'],
    PAGE_EXTRACTION: ['documentId', 'extractionJobId', 'pageId'],
    TABLE_EXTRACTION: ['documentId', 'extractionJobId', 'tableId'],
    IMAGE_PROCESSING: ['documentId', 'extractionJobId', 'imageId'],
    ATTACHMENT_DOWNLOAD: ['documentId', 'extractionJobId', 'attachmentId'],
    PDF_GENERATION: ['documentId', 'exportJobId'],
    PDF_VALIDATION: ['documentId', 'exportJobId'],
    PDF_MERGING: ['documentId', 'exportJobId'],
    FILE_CLEANUP: ['olderThan'],
  };
  for (const field of requiredStringFields[type]) {
    if (typeof record[field] !== 'string' || record[field] === '') {
      throw new PermanentJobError(
        `Job payload is missing required field ${field}`,
      );
    }
  }
  if (
    type === 'PDF_MERGING' &&
    (!Array.isArray(record.sectionKeys) ||
      record.sectionKeys.some((item) => typeof item !== 'string'))
  ) {
    throw new PermanentJobError(
      'PDF_MERGING requires a sectionKeys string array',
    );
  }
  return value as JobPayload;
}

export function parseJobOutcome(value: Prisma.JsonValue): JobOutcome {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Persisted job settlement outcome is invalid');
  }

  const record = value as Record<string, Prisma.JsonValue>;
  if (
    (record.status !== 'COMPLETED' && record.status !== 'FAILED') ||
    record.terminal !== true ||
    typeof record.retryable !== 'boolean' ||
    (record.error !== undefined && typeof record.error !== 'string')
  ) {
    throw new Error('Persisted job settlement outcome is invalid');
  }

  return {
    status: record.status,
    terminal: record.terminal,
    retryable: record.retryable,
    ...(typeof record.error === 'string'
      ? { error: new Error(record.error) }
      : {}),
  };
}

function stableSerialize(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) {
      throw new Error('Job data must be JSON serializable');
    }
    return serialized;
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableSerialize).join(',')}]`;
  }
  const entries = Object.entries(value).sort(([left], [right]) =>
    left.localeCompare(right),
  );
  return `{${entries
    .map(([key, entry]) => `${JSON.stringify(key)}:${stableSerialize(entry)}`)
    .join(',')}}`;
}
