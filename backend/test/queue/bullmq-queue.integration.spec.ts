import { randomUUID } from 'node:crypto';
import { BullMqQueueTransport } from '../../src/queue/bullmq-queue-transport.js';
import { DatabaseQueueService } from '../../src/queue/database-queue.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';

const redisIntegration =
  process.env.RUN_REDIS_INTEGRATION_TESTS === 'true' ? describe : describe.skip;

redisIntegration('BullMQ queue transport (Redis integration)', () => {
  const prisma = new PrismaService();
  const workerId = `redis-test-${randomUUID()}`;
  let transport: BullMqQueueTransport;
  let queue: DatabaseQueueService;
  let jobId: string | undefined;

  beforeAll(() => {
    vi.stubEnv('QUEUE_DRIVER', 'bullmq');
    vi.stubEnv('REDIS_ENABLED', 'true');
  });

  afterEach(async () => {
    if (jobId) {
      await prisma.queueJob.deleteMany({ where: { id: jobId } });
      jobId = undefined;
    }
    await transport?.close();
  });

  afterAll(async () => {
    await prisma.$disconnect();
    vi.unstubAllEnvs();
  });

  it('dispatches a persisted job to a Redis-backed consumer', async () => {
    vi.stubEnv('REDIS_HOST', 'localhost');
    vi.stubEnv('REDIS_PORT', '16379');
    transport = new BullMqQueueTransport();
    queue = new DatabaseQueueService(prisma, transport);
    await transport.startConsumer(1, async (queueJobId) => {
      const job = await queue.claimJobById(queueJobId, workerId, [
        'FILE_CLEANUP',
      ]);
      if (job) {
        await queue.completeAttempt(job, { kind: 'completed' });
      }
    });

    jobId = await queue.enqueue(
      'FILE_CLEANUP',
      { olderThan: new Date().toISOString() },
      { idempotencyKey: `redis-queue-it-${randomUUID()}` },
    );

    const deadline = Date.now() + 10_000;
    let status: string | undefined;
    while (Date.now() < deadline) {
      status = (
        await prisma.queueJob.findUnique({
          where: { id: jobId },
          select: { status: true },
        })
      )?.status;
      if (status === 'COMPLETED') {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }

    expect(status).toBe('COMPLETED');
  }, 15_000);
});
