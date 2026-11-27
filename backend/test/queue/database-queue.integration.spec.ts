import { randomUUID } from 'node:crypto';
import { DatabaseQueueService } from '../../src/queue/database-queue.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import {
  PermanentJobError,
  RetryableJobError,
} from '../../src/contracts/jobs.js';

const mysqlIntegration =
  process.env.RUN_MYSQL_INTEGRATION_TESTS === 'true' ? describe : describe.skip;

mysqlIntegration('DatabaseQueueService (MySQL integration)', () => {
  const prisma = new PrismaService();
  const queue = new DatabaseQueueService(prisma);
  const prefix = `queue-it-${randomUUID()}:`;
  const jobIds: string[] = [];

  beforeAll(() => {
    vi.stubEnv('REDIS_ENABLED', 'false');
  });

  afterEach(async () => {
    if (jobIds.length) {
      await prisma.queueJob.deleteMany({ where: { id: { in: jobIds } } });
      jobIds.length = 0;
    }
  });

  afterAll(async () => {
    await prisma.$disconnect();
    vi.unstubAllEnvs();
  });

  it('claims each pending job once across concurrent workers', async () => {
    const payload = { olderThan: new Date().toISOString() };
    const ids = await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        queue.enqueue('FILE_CLEANUP', payload, {
          idempotencyKey: `${prefix}concurrent-${index}`,
        }),
      ),
    );
    jobIds.push(...ids);

    const [first, second] = await Promise.all([
      queue.claimPendingJobs('worker-a', 10, ['FILE_CLEANUP']),
      queue.claimPendingJobs('worker-b', 10, ['FILE_CLEANUP']),
    ]);
    const claimedIds = [...first, ...second].map(({ id }) => id);

    expect(claimedIds).toHaveLength(20);
    expect(new Set(claimedIds).size).toBe(20);
    expect(new Set(claimedIds)).toEqual(new Set(ids));
  });

  it('deduplicates enqueue requests and honors delayMs', async () => {
    const payload = { olderThan: `fallback-${randomUUID()}` };
    const first = await queue.enqueue('FILE_CLEANUP', payload);
    const duplicate = await queue.enqueue('FILE_CLEANUP', payload);
    jobIds.push(first);
    expect(duplicate).toBe(first);
    await queue.requestCancellation(first);

    const delayedId = await queue.enqueue(
      'FILE_CLEANUP',
      { olderThan: new Date().toISOString() },
      { idempotencyKey: `${prefix}delayed`, delayMs: 60_000 },
    );
    jobIds.push(delayedId);
    const delayed = await prisma.queueJob.findUniqueOrThrow({
      where: { id: delayedId },
    });

    expect(delayed.availableAt.getTime()).toBeGreaterThan(Date.now() + 50_000);
    expect(
      await queue.claimPendingJobs('worker-delay', 1, ['FILE_CLEANUP']),
    ).toHaveLength(0);
  });

  it('recovers expired leases and persists settlement for crash recovery', async () => {
    const id = await queue.enqueue(
      'FILE_CLEANUP',
      { olderThan: new Date().toISOString() },
      { idempotencyKey: `${prefix}recovery` },
    );
    jobIds.push(id);

    const [firstAttempt] = await queue.claimPendingJobs('worker-recovery', 1, [
      'FILE_CLEANUP',
    ]);
    expect(firstAttempt).toBeDefined();
    await prisma.queueJob.update({
      where: { id },
      data: { leaseExpiresAt: new Date(Date.now() - 1_000) },
    });
    expect(await queue.recoverExpiredLeases()).toBe(1);

    const recovered = await prisma.queueJob.findUniqueOrThrow({
      where: { id },
    });
    expect(recovered.status).toBe('PENDING');
    expect(recovered.attemptCount).toBe(1);
    await prisma.queueJob.update({
      where: { id },
      data: { availableAt: new Date(Date.now() - 1_000) },
    });

    const [secondAttempt] = await queue.claimPendingJobs('worker-recovery', 1, [
      'FILE_CLEANUP',
    ]);
    expect(secondAttempt?.attemptNumber).toBe(2);
    await queue.completeAttempt(secondAttempt!, {
      kind: 'failed',
      error: new RetryableJobError('transient', 0),
      retryable: true,
      retryAfterMs: 0,
    });

    const [finalAttempt] = await queue.claimPendingJobs('worker-recovery', 1, [
      'FILE_CLEANUP',
    ]);
    expect(finalAttempt?.attemptNumber).toBe(3);
    await queue.completeAttempt(finalAttempt!, { kind: 'completed' });

    const settled = await prisma.queueJob.findUniqueOrThrow({
      where: { id },
    });
    expect(settled.status).toBe('COMPLETED');
    expect(settled.settlementOutcome).toMatchObject({
      status: 'COMPLETED',
      terminal: true,
    });
    expect(settled.settlementDeliveredAt).toBeNull();

    const [pendingSettlement] = await queue.claimSettlements(
      'settlement-worker',
      1,
      ['FILE_CLEANUP'],
    );
    expect(pendingSettlement?.id).toBe(id);
    await queue.markSettlementDelivered(
      id,
      pendingSettlement!.settlementLeaseToken,
    );
    const delivered = await prisma.queueJob.findUniqueOrThrow({
      where: { id },
    });
    expect(delivered.settlementDeliveredAt).not.toBeNull();
  });

  it('settles permanent failures and retryable failures at the attempt limit', async () => {
    const permanentId = await queue.enqueue(
      'FILE_CLEANUP',
      { olderThan: new Date().toISOString() },
      { idempotencyKey: `${prefix}permanent` },
    );
    jobIds.push(permanentId);
    const [permanentAttempt] = await queue.claimPendingJobs(
      'worker-permanent',
      1,
      ['FILE_CLEANUP'],
    );
    await queue.completeAttempt(permanentAttempt!, {
      kind: 'failed',
      error: new PermanentJobError('unsupported'),
      retryable: false,
    });

    const permanent = await prisma.queueJob.findUniqueOrThrow({
      where: { id: permanentId },
    });
    expect(permanent.status).toBe('FAILED');
    expect(permanent.settlementOutcome).toMatchObject({
      status: 'FAILED',
      retryable: false,
    });

    const retryId = await queue.enqueue(
      'FILE_CLEANUP',
      { olderThan: new Date().toISOString() },
      { idempotencyKey: `${prefix}exhausted` },
    );
    jobIds.push(retryId);
    await prisma.queueJob.update({
      where: { id: retryId },
      data: { maxAttempts: 2 },
    });
    const [firstAttempt] = await queue.claimPendingJobs('worker-retry', 1, [
      'FILE_CLEANUP',
    ]);
    await queue.completeAttempt(firstAttempt!, {
      kind: 'failed',
      error: new RetryableJobError('temporary', 0),
      retryable: true,
      retryAfterMs: 0,
    });
    await prisma.queueJob.update({
      where: { id: retryId },
      data: { availableAt: new Date(Date.now() - 1_000) },
    });
    const [finalAttempt] = await queue.claimPendingJobs('worker-retry', 1, [
      'FILE_CLEANUP',
    ]);
    expect(finalAttempt?.attemptNumber).toBe(2);
    await queue.completeAttempt(finalAttempt!, {
      kind: 'failed',
      error: new RetryableJobError('still temporary', 0),
      retryable: true,
      retryAfterMs: 0,
    });

    const exhausted = await prisma.queueJob.findUniqueOrThrow({
      where: { id: retryId },
    });
    expect(exhausted.status).toBe('FAILED');
    expect(exhausted.settlementOutcome).toMatchObject({
      status: 'FAILED',
      retryable: true,
    });
  });

  it('cancels a running job and reports cancellation through the lease', async () => {
    const id = await queue.enqueue(
      'FILE_CLEANUP',
      { olderThan: new Date().toISOString() },
      { idempotencyKey: `${prefix}cancel` },
    );
    jobIds.push(id);
    const [job] = await queue.claimPendingJobs('worker-cancel', 1, [
      'FILE_CLEANUP',
    ]);

    expect(await queue.requestCancellation(id)).toBe(true);
    expect((await queue.heartbeat(id, job!.leaseToken)).status).toBe(
      'CANCELLED',
    );
    await queue.completeAttempt(job!, { kind: 'cancelled' });
    const cancelled = await prisma.queueJob.findUniqueOrThrow({
      where: { id },
    });
    expect(cancelled.status).toBe('CANCELLED');
  });
});
