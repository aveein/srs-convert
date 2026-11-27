import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { JOB_HANDLER_REGISTRY } from '../contracts/jobs.js';
import type { JobHandlerRegistry } from '../contracts/jobs.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import {
  DatabaseQueueService,
  parseJobPayload,
} from '../queue/database-queue.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class JobsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: DatabaseQueueService,
    @Optional()
    @Inject(JOB_HANDLER_REGISTRY)
    private readonly handlers?: JobHandlerRegistry,
  ) {}

  async get(user: AuthenticatedUser, id: string) {
    const job = await this.findOwnedJob(user, id);
    return {
      id: job.id,
      type: job.type,
      status: job.status,
      progress: job.progress,
      attemptCount: job.attemptCount,
      maxAttempts: job.maxAttempts,
      availableAt: job.availableAt,
      startedAt: job.startedAt,
      completedAt: job.completedAt,
      lastError: job.lastError,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      attempts: job.attempts,
    };
  }

  async getProgress(user: AuthenticatedUser, id: string) {
    const job = await this.findOwnedJob(user, id);
    return {
      jobId: job.id,
      status: job.status,
      progress: job.progress,
      attemptCount: job.attemptCount,
      maxAttempts: job.maxAttempts,
      updatedAt: job.updatedAt,
    };
  }

  async retry(user: AuthenticatedUser, id: string) {
    const job = await this.findOwnedJob(user, id);
    if (job.status !== 'FAILED') {
      throw new ConflictException('Only failed jobs can be retried');
    }
    if (!this.handlers?.getHandler(job.type)) {
      throw new ServiceUnavailableException({
        code: 'JOB_HANDLER_UNAVAILABLE',
        message: `The ${job.type} job handler is not available yet`,
      });
    }
    const payload = parseJobPayload(job.type, job.payload);
    const options = {
      idempotencyKey: `manual-retry:${job.id}:${randomUUID()}`,
    };

    let newJobId: string;
    if (job.extractionJobId) {
      newJobId = await this.queue.enqueueForExtraction(
        job.type,
        payload,
        job.extractionJobId,
        options,
      );
      await this.prisma.extractionJob.update({
        where: { id: job.extractionJobId },
        data: { status: 'PENDING', startedAt: null, completedAt: null },
      });
    } else if (job.exportJobId) {
      newJobId = await this.queue.enqueueForExport(
        job.type,
        payload,
        job.exportJobId,
        options,
      );
      await this.prisma.exportJob.update({
        where: { id: job.exportJobId },
        data: {
          status: 'PENDING',
          errorMessage: null,
          startedAt: null,
          completedAt: null,
        },
      });
    } else {
      throw new ConflictException('This job cannot be retried independently');
    }
    return { previousJobId: job.id, jobId: newJobId, status: 'PENDING' };
  }

  async cancel(user: AuthenticatedUser, id: string) {
    await this.findOwnedJob(user, id);
    if (!(await this.queue.requestCancellation(id))) {
      throw new ConflictException('This job is already in a terminal state');
    }
    return { jobId: id, cancellationRequested: true };
  }

  private async findOwnedJob(user: AuthenticatedUser, id: string) {
    const job = await this.prisma.queueJob.findUnique({
      where: { id },
      select: {
        id: true,
        type: true,
        status: true,
        payload: true,
        progress: true,
        attemptCount: true,
        maxAttempts: true,
        availableAt: true,
        startedAt: true,
        completedAt: true,
        lastError: true,
        createdAt: true,
        updatedAt: true,
        extractionJobId: true,
        exportJobId: true,
        attempts: {
          orderBy: { attemptNumber: 'desc' },
          take: 10,
          select: {
            attemptNumber: true,
            status: true,
            startedAt: true,
            completedAt: true,
            errorMessage: true,
          },
        },
      },
    });
    if (!job) {
      throw new NotFoundException('Job was not found');
    }

    const ownedExtraction = job.extractionJobId
      ? await this.prisma.extractionJob.findFirst({
          where: {
            id: job.extractionJobId,
            document: { userId: user.userId },
          },
          select: { id: true },
        })
      : null;
    const ownedExport = job.exportJobId
      ? await this.prisma.exportJob.findFirst({
          where: {
            id: job.exportJobId,
            document: { userId: user.userId },
          },
          select: { id: true },
        })
      : null;
    if (!ownedExtraction && !ownedExport) {
      throw new NotFoundException('Job was not found');
    }
    return job;
  }
}
