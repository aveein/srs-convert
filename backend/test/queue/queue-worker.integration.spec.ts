import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { QueueJob } from '@prisma/client';
import { FileCleanupHandler } from '../../src/cleanup/file-cleanup.handler.js';
import type {
  JobHandler,
  JobHandlerRegistry,
} from '../../src/contracts/jobs.js';
import { BullMqQueueTransport } from '../../src/queue/bullmq-queue-transport.js';
import { DatabaseQueueService } from '../../src/queue/database-queue.service.js';
import { QueueWorkerService } from '../../src/queue/queue-worker.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { LocalStorageService } from '../../src/storage/local-storage.service.js';

const mysqlIntegration =
  process.env.RUN_MYSQL_INTEGRATION_TESTS === 'true' ? describe : describe.skip;

mysqlIntegration('QueueWorkerService (MySQL integration)', () => {
  const prisma = new PrismaService();
  const queue = new DatabaseQueueService(prisma);
  const idempotencyKey = `queue-worker-it-${randomUUID()}`;
  let parentJobId: string | undefined;
  let childJobId: string | undefined;

  beforeAll(() => {
    vi.stubEnv('QUEUE_DRIVER', 'database');
    vi.stubEnv('REDIS_ENABLED', 'false');
    vi.stubEnv('QUEUE_CONCURRENCY', '1');
    vi.stubEnv('QUEUE_POLL_INTERVAL_MS', '25');
    vi.stubEnv('WORKER_SHUTDOWN_TIMEOUT_MS', '2000');
  });

  afterEach(async () => {
    const ids = [parentJobId, childJobId].filter(
      (id): id is string => id !== undefined,
    );
    if (ids.length) {
      await prisma.queueJob.deleteMany({ where: { id: { in: ids } } });
    }
    parentJobId = undefined;
    childJobId = undefined;
  });

  afterAll(async () => {
    await prisma.$disconnect();
    vi.unstubAllEnvs();
  });

  it('runs onSettled after persisted completion and creates the next stage', async () => {
    const storageRoot = await mkdtemp(join(tmpdir(), 'queue-worker-it-'));
    const cleanupHandler = new FileCleanupHandler(
      new LocalStorageService(storageRoot),
    );
    const discoveryHandler: JobHandler<'DOCUMENT_DISCOVERY'> = {
      type: 'DOCUMENT_DISCOVERY',
      handle: async () => {},
      onSettled: async (context) => {
        childJobId = await context.enqueue(
          'PDF_GENERATION',
          { documentId: 'document-test', exportJobId: 'export-test' },
          { idempotencyKey: `${idempotencyKey}:next-stage` },
        );
      },
    };
    const generationHandler: JobHandler<'PDF_GENERATION'> = {
      type: 'PDF_GENERATION',
      handle: async () => {},
    };
    const registry: JobHandlerRegistry = {
      getHandler: (type) =>
        type === 'DOCUMENT_DISCOVERY'
          ? discoveryHandler
          : type === 'PDF_GENERATION'
            ? generationHandler
            : undefined,
    };
    const worker = new QueueWorkerService(
      queue,
      cleanupHandler,
      new BullMqQueueTransport(),
      registry,
    );

    try {
      parentJobId = await queue.enqueue(
        'DOCUMENT_DISCOVERY',
        { documentId: 'document-test', extractionJobId: 'extraction-test' },
        { idempotencyKey },
      );
      await worker.onModuleInit();

      const deadline = Date.now() + 10_000;
      let parent: QueueJob | null = null;
      let child: QueueJob | null = null;
      while (Date.now() < deadline) {
        parent = await prisma.queueJob.findUnique({
          where: { id: parentJobId },
        });
        child = await prisma.queueJob.findUnique({
          where: { idempotencyKey: `${idempotencyKey}:next-stage` },
        });
        if (
          parent?.status === 'COMPLETED' &&
          parent.settlementDeliveredAt &&
          child?.status === 'COMPLETED'
        ) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }

      expect(parent?.status).toBe('COMPLETED');
      expect(parent?.settlementDeliveredAt).not.toBeNull();
      expect(child?.status).toBe('COMPLETED');
      expect(childJobId).toBe(child?.id);
    } finally {
      await worker.onModuleDestroy();
      await rm(storageRoot, { recursive: true, force: true });
    }
  }, 15_000);
});
