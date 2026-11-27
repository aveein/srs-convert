import { Test } from '@nestjs/testing';
import { JOB_HANDLER_REGISTRY } from '../../src/contracts/jobs.js';
import { JobsService } from '../../src/api/jobs.service.js';
import { DatabaseQueueService } from '../../src/queue/database-queue.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';

describe('JobsService', () => {
  it('resets the extraction state when retrying a failed job', async () => {
    const job = {
      id: 'failed-job',
      type: 'PAGE_EXTRACTION',
      status: 'FAILED',
      payload: {
        documentId: 'document',
        extractionJobId: 'extraction',
        pageId: 'page',
      },
      extractionJobId: 'extraction',
      exportJobId: null,
    };
    const prisma = {
      queueJob: { findUnique: vi.fn().mockResolvedValue(job) },
      extractionJob: {
        findFirst: vi.fn().mockResolvedValue({ id: 'extraction' }),
        update: vi.fn().mockResolvedValue({}),
      },
      exportJob: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const queue = {
      enqueueForExtraction: vi.fn().mockResolvedValue('new-job'),
    };
    const handlers = { getHandler: vi.fn().mockReturnValue({}) };

    const module = await Test.createTestingModule({
      providers: [
        JobsService,
        { provide: PrismaService, useValue: prisma },
        { provide: DatabaseQueueService, useValue: queue },
        { provide: JOB_HANDLER_REGISTRY, useValue: handlers },
      ],
    }).compile();

    const result = await module
      .get(JobsService)
      .retry({ userId: 'user', email: 'user@example.test' }, 'failed-job');

    expect(result).toMatchObject({
      previousJobId: 'failed-job',
      jobId: 'new-job',
      status: 'PENDING',
    });
    expect(prisma.extractionJob.update).toHaveBeenCalledWith({
      where: { id: 'extraction' },
      data: { status: 'PENDING', startedAt: null, completedAt: null },
    });
    await module.close();
  });
});
