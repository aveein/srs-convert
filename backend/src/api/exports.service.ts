import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { JOB_HANDLER_REGISTRY } from '../contracts/jobs.js';
import type { JobHandlerRegistry } from '../contracts/jobs.js';
import { STORAGE_SERVICE } from '../contracts/storage.js';
import type { StorageService } from '../contracts/storage.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { DatabaseQueueService } from '../queue/database-queue.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateExportDto, ExportListQueryDto } from './dto/exports.dto.js';

@Injectable()
export class ExportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: DatabaseQueueService,
    @Optional()
    @Inject(JOB_HANDLER_REGISTRY)
    private readonly handlers?: JobHandlerRegistry,
    @Optional()
    @Inject(STORAGE_SERVICE)
    private readonly storage?: StorageService,
  ) {}

  async create(user: AuthenticatedUser, input: CreateExportDto) {
    if (!this.handlers?.getHandler('PDF_GENERATION')) {
      throw new ServiceUnavailableException({
        code: 'PDF_FEATURE_UNAVAILABLE',
        message: 'PDF generation is not available yet',
      });
    }
    const document = await this.prisma.document.findFirst({
      where: { id: input.documentId, userId: user.userId },
      select: { id: true },
    });
    if (!document) {
      throw new NotFoundException('Document was not found');
    }

    const exportJob = await this.prisma.exportJob.create({
      data: {
        documentId: document.id,
        settings: JSON.parse(JSON.stringify(input.settings)),
      },
      select: { id: true, documentId: true, status: true, createdAt: true },
    });
    const queueJobId = await this.queue.enqueueForExport(
      'PDF_GENERATION',
      { documentId: document.id, exportJobId: exportJob.id },
      exportJob.id,
      { idempotencyKey: `${exportJob.id}:pdf-generation` },
    );
    return { ...exportJob, jobId: queueJobId };
  }

  async list(user: AuthenticatedUser, query: ExportListQueryDto) {
    const rows = await this.prisma.exportJob.findMany({
      where: {
        document: { userId: user.userId },
        ...(query.cursor ? { id: { gt: query.cursor } } : {}),
      },
      orderBy: [{ id: 'asc' }],
      take: query.limit + 1,
      select: {
        id: true,
        documentId: true,
        status: true,
        settings: true,
        pageCount: true,
        fileSize: true,
        validationResult: true,
        errorMessage: true,
        startedAt: true,
        completedAt: true,
        createdAt: true,
        files: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { fileName: true, mimeType: true, fileSize: true },
        },
      },
    });
    const hasMore = rows.length > query.limit;
    const items = hasMore ? rows.slice(0, query.limit) : rows;
    return {
      items: items.map((item) => ({
        ...item,
        fileSize: item.fileSize?.toString() ?? null,
        files: item.files.map((file) => ({ ...file, fileSize: file.fileSize.toString() })),
      })),
      nextCursor: hasMore ? items.at(-1)?.id : undefined,
    };
  }

  async get(user: AuthenticatedUser, id: string) {
    const exportJob = await this.findOwnedExport(user, id);
    return {
      id: exportJob.id,
      documentId: exportJob.documentId,
      status: exportJob.status,
      settings: exportJob.settings,
      pageCount: exportJob.pageCount,
      fileSize: exportJob.fileSize?.toString() ?? null,
      validationResult: exportJob.validationResult,
      errorMessage: exportJob.errorMessage,
      startedAt: exportJob.startedAt,
      completedAt: exportJob.completedAt,
      createdAt: exportJob.createdAt,
      files: exportJob.files.map((file) => ({
        ...file,
        fileSize: file.fileSize.toString(),
      })),
    };
  }

  async getProgress(user: AuthenticatedUser, id: string) {
    const exportJob = await this.findOwnedExport(user, id);
    const queueJob = await this.prisma.queueJob.findFirst({
      where: { exportJobId: id },
      orderBy: [{ createdAt: 'desc' }],
      select: {
        id: true,
        status: true,
        progress: true,
        attemptCount: true,
        maxAttempts: true,
        updatedAt: true,
      },
    });
    return {
      exportJobId: exportJob.id,
      status: exportJob.status,
      job: queueJob,
    };
  }

  async getDownload(user: AuthenticatedUser, id: string) {
    const exportJob = await this.findOwnedExport(user, id);
    // A file that needs review is kept so a person can check it.
    if (exportJob.status !== 'COMPLETED' && exportJob.status !== 'NEEDS_REVIEW') {
      throw new ConflictException('The PDF export is not complete');
    }
    const file = await this.prisma.exportFile.findFirst({
      where: { exportJobId: id },
      orderBy: { createdAt: 'desc' },
      select: {
        fileName: true,
        fileSize: true,
        storagePath: true,
      },
    });
    if (!file) {
      throw new NotFoundException('The completed export file was not found');
    }
    if (!this.storage) {
      throw new ServiceUnavailableException('File storage is unavailable');
    }
    if (!(await this.storage.fileExists(file.storagePath))) {
      throw new NotFoundException('The export file is no longer available');
    }
    return {
      fileName: file.fileName,
      fileSize: await this.storage.getFileSize(file.storagePath),
      stream: await this.storage.getFileStream(file.storagePath),
    };
  }

  private async findOwnedExport(user: AuthenticatedUser, id: string) {
    const exportJob = await this.prisma.exportJob.findFirst({
      where: { id, document: { userId: user.userId } },
      select: {
        id: true,
        documentId: true,
        status: true,
        settings: true,
        pageCount: true,
        fileSize: true,
        validationResult: true,
        errorMessage: true,
        startedAt: true,
        completedAt: true,
        createdAt: true,
        files: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: {
            fileName: true,
            mimeType: true,
            fileSize: true,
          },
        },
      },
    });
    if (!exportJob) {
      throw new NotFoundException('Export was not found');
    }
    return exportJob;
  }
}
