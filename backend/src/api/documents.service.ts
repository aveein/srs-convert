import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  NotImplementedException,
  ServiceUnavailableException,
  Inject,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CODA_GATEWAY } from '../contracts/coda.js';
import type {
  CodaCredentialReference,
  CodaGateway,
} from '../contracts/coda.js';
import { JOB_HANDLER_REGISTRY } from '../contracts/jobs.js';
import { STORAGE_SERVICE } from '../contracts/storage.js';
import type { StorageService } from '../contracts/storage.js';
import { createMarkdownExport, MarkdownExportError } from '../conversion/markdown/export.js';
import type { ModuleLevel } from '../conversion/markdown/export.js';
import type { JobHandlerRegistry } from '../contracts/jobs.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { DatabaseQueueService } from '../queue/database-queue.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  DocumentListQueryDto,
  ImportDocumentDto,
} from './dto/documents.dto.js';

@Injectable()
export class DocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: DatabaseQueueService,
    @Optional()
    @Inject(CODA_GATEWAY)
    private readonly coda?: CodaGateway,
    @Optional()
    @Inject(JOB_HANDLER_REGISTRY)
    private readonly handlers?: JobHandlerRegistry,
    @Optional()
    @Inject(STORAGE_SERVICE)
    private readonly storage?: StorageService,
  ) {}

  /** Checks ownership and extraction, then returns an exporter to stream. */
  async prepareMarkdownExport(user: AuthenticatedUser, documentId: string, level: ModuleLevel) {
    await this.get(user, documentId);
    if (!this.storage) throw new ServiceUnavailableException('File storage is unavailable');
    try {
      return await createMarkdownExport(this.prisma, this.storage, documentId, level);
    } catch (error) {
      if (error instanceof MarkdownExportError) {
        if (error.reason === 'NOT_FOUND') throw new NotFoundException(error.message);
        throw new ConflictException({ code: 'EXTRACTION_INCOMPLETE', message: error.message });
      }
      throw error;
    }
  }

  async importDocument(user: AuthenticatedUser, input: ImportDocumentDto) {
    this.requireHandler('DOCUMENT_DISCOVERY');
    const coda = this.requireGateway();
    const reference = coda.parseDocumentUrl(input.url);
    const connection = input.connectionId
      ? await this.prisma.codaConnection.findFirst({
          where: {
            id: input.connectionId,
            userId: user.userId,
            status: 'ACTIVE',
          },
          select: { id: true, connectionType: true },
        })
      : null;
    if (input.connectionId && !connection) {
      throw new NotFoundException('Active Coda connection was not found');
    }
    if (
      connection &&
      input.providerPreference !== 'AUTO' &&
      connection.connectionType !== input.providerPreference
    ) {
      throw new BadRequestException(
        'The selected connection does not match the provider preference',
      );
    }

    const credential: CodaCredentialReference = connection
      ? {
          kind: 'saved',
          connectionId: connection.id,
          userId: user.userId,
          connectionType: connection.connectionType,
        }
      : { kind: 'anonymous' };
    const metadata = await coda.getDocumentMetadata(
      reference,
      credential,
      input.providerPreference,
    );

    let document;
    try {
      document = await this.prisma.document.create({
        data: {
          userId: user.userId,
          codaDocumentId: metadata.documentId,
          title: metadata.title,
          sourceUrl: metadata.url || reference.canonicalUrl,
          providerPreference: input.providerPreference,
          restConnectionId:
            connection?.connectionType === 'REST' ? connection.id : null,
          mcpConnectionId:
            connection?.connectionType === 'MCP' ? connection.id : null,
        },
        select: { id: true, title: true, sourceUrl: true },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'This Coda document has already been imported',
        );
      }
      throw error;
    }

    const extractionJob = await this.prisma.extractionJob.create({
      data: {
        documentId: document.id,
        providerPreference: input.providerPreference,
      },
      select: { id: true },
    });
    const queueJobId = await this.queue.enqueueForExtraction(
      'DOCUMENT_DISCOVERY',
      { documentId: document.id, extractionJobId: extractionJob.id },
      extractionJob.id,
      { idempotencyKey: `${extractionJob.id}:discovery` },
    );

    return {
      document,
      extractionJobId: extractionJob.id,
      jobId: queueJobId,
      status: 'PENDING',
    };
  }

  async list(user: AuthenticatedUser, query: DocumentListQueryDto) {
    const rows = await this.prisma.document.findMany({
      where: {
        userId: user.userId,
        ...(query.cursor ? { id: { gt: query.cursor } } : {}),
      },
      orderBy: [{ id: 'asc' }],
      take: query.limit + 1,
      select: {
        id: true,
        codaDocumentId: true,
        title: true,
        sourceUrl: true,
        providerPreference: true,
        createdAt: true,
        updatedAt: true,
        discoveredAt: true,
      },
    });
    const hasMore = rows.length > query.limit;
    const items = hasMore ? rows.slice(0, query.limit) : rows;
    return {
      items,
      nextCursor: hasMore ? items.at(-1)?.id : undefined,
    };
  }

  async get(user: AuthenticatedUser, documentId: string) {
    const document = await this.prisma.document.findFirst({
      where: { id: documentId, userId: user.userId },
      select: {
        id: true,
        codaDocumentId: true,
        title: true,
        sourceUrl: true,
        providerPreference: true,
        createdAt: true,
        updatedAt: true,
        discoveredAt: true,
        manifest: {
          select: {
            id: true,
            status: true,
            totalPages: true,
            totalTables: true,
            totalRows: true,
            totalImages: true,
            totalAttachments: true,
            completedItems: true,
            failedItems: true,
            unsupportedItems: true,
            pendingItems: true,
            discoveredAt: true,
            completedAt: true,
          },
        },
      },
    });
    if (!document) {
      throw new NotFoundException('Document was not found');
    }
    return document;
  }

  async getManifest(user: AuthenticatedUser, documentId: string) {
    const manifest = await this.prisma.extractionManifest.findFirst({
      where: { documentId, document: { userId: user.userId } },
      select: {
        id: true,
        documentId: true,
        status: true,
        totalPages: true,
        totalTables: true,
        totalRows: true,
        totalImages: true,
        totalAttachments: true,
        completedItems: true,
        failedItems: true,
        unsupportedItems: true,
        pendingItems: true,
        discoveredAt: true,
        completedAt: true,
      },
    });
    if (!manifest) {
      throw new NotFoundException('Document extraction manifest was not found');
    }
    return manifest;
  }

  /**
   * The discovered structure for review before and after extraction, and
   * per-stage progress for the latest extraction job.
   */
  async getInventory(user: AuthenticatedUser, documentId: string) {
    const document = await this.get(user, documentId);
    const [pages, tables, images, attachments, unsupported, latestJob] = await Promise.all([
      this.prisma.documentPage.findMany({
        where: { documentId },
        orderBy: [{ ordinal: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          title: true,
          parentPageId: true,
          ordinal: true,
          status: true,
          rawSource: true,
          fidelityWarnings: true,
          _count: { select: { blocks: true, images: true, attachments: true, tables: true } },
        },
      }),
      this.prisma.documentTable.findMany({
        where: { documentId },
        orderBy: [{ ordinal: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          name: true,
          pageId: true,
          rawSchema: true,
          _count: { select: { rows: true, columns: true } },
        },
      }),
      this.prisma.documentImage.groupBy({ by: ['status'], where: { documentId }, _count: true }),
      this.prisma.documentAttachment.groupBy({ by: ['status'], where: { documentId }, _count: true }),
      this.prisma.documentBlock.groupBy({
        by: ['pageId'],
        where: { type: 'UNSUPPORTED', page: { documentId } },
        _count: true,
      }),
      this.prisma.extractionJob.findFirst({
        where: { documentId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true, status: true, startedAt: true, completedAt: true, createdAt: true },
      }),
    ]);
    const stages = latestJob
      ? await this.prisma.queueJob.groupBy({
          by: ['type', 'status'],
          where: { extractionJobId: latestJob.id },
          _count: true,
        })
      : [];
    const unsupportedByPage = new Map(unsupported.map((row) => [row.pageId, row._count]));
    const object = (value: unknown): Record<string, unknown> =>
      typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
    const counts = (groups: Array<{ status: string; _count: number }>) =>
      Object.fromEntries(groups.map((g) => [g.status, g._count]));

    return {
      document,
      extractionJob: latestJob,
      pages: pages.map((page) => {
        const raw = object(page.rawSource);
        const warnings = Array.isArray(page.fidelityWarnings) ? page.fidelityWarnings : [];
        return {
          id: page.id,
          title: page.title,
          parentPageId: page.parentPageId,
          ordinal: page.ordinal,
          status: page.status,
          hidden: raw.isEffectivelyHidden === true || raw.isHidden === true,
          contentType: typeof raw.contentType === 'string' ? raw.contentType : null,
          blocks: page._count.blocks,
          images: page._count.images,
          attachments: page._count.attachments,
          tables: page._count.tables,
          unsupported: unsupportedByPage.get(page.id) ?? 0,
          warnings,
        };
      }),
      tables: tables.map((table) => {
        const schema = object(table.rawSchema);
        const extraction = object(schema.extraction);
        return {
          id: table.id,
          name: table.name,
          pageId: table.pageId,
          rows: table._count.rows,
          columns: table._count.columns,
          status:
            latestJob && extraction.jobId === latestJob.id && typeof extraction.status === 'string'
              ? extraction.status
              : 'PENDING',
          warnings: Array.isArray(schema.warnings) ? schema.warnings : [],
        };
      }),
      images: counts(images),
      attachments: counts(attachments),
      stages: stages.map((row) => ({ type: row.type, status: row.status, count: row._count })),
    };
  }

  async discover(user: AuthenticatedUser, documentId: string) {
    this.requireHandler('DOCUMENT_DISCOVERY');
    const document = await this.get(user, documentId);
    const extractionJob = await this.prisma.extractionJob.create({
      data: {
        documentId,
        providerPreference: document.providerPreference,
      },
      select: { id: true },
    });
    const jobId = await this.queue.enqueueForExtraction(
      'DOCUMENT_DISCOVERY',
      { documentId, extractionJobId: extractionJob.id },
      extractionJob.id,
      { idempotencyKey: `${extractionJob.id}:discovery` },
    );
    return { extractionJobId: extractionJob.id, jobId, status: 'PENDING' };
  }

  async extract(user: AuthenticatedUser, documentId: string) {
    const document = await this.get(user, documentId);
    const manifest = await this.prisma.extractionManifest.findUnique({
      where: { documentId },
      select: { status: true },
    });
    if (!manifest || !['DISCOVERED', 'COMPLETED'].includes(manifest.status)) {
      throw new ConflictException(
        'Document discovery must complete before extraction can start',
      );
    }

    const [pages, tables] = await Promise.all([
      this.prisma.documentPage.findMany({
        where: { documentId },
        orderBy: [{ ordinal: 'asc' }, { id: 'asc' }],
        select: { id: true },
      }),
      this.prisma.documentTable.findMany({
        where: { documentId },
        orderBy: [{ ordinal: 'asc' }, { id: 'asc' }],
        select: { id: true, codaTableId: true },
      }),
    ]);
    if (pages.length) {
      this.requireHandler('PAGE_EXTRACTION');
    }
    if (tables.length) {
      this.requireHandler('TABLE_EXTRACTION');
    }
    if (!pages.length && !tables.length) {
      throw new ConflictException(
        'The discovered document has no extractable items',
      );
    }

    const extractionJob = await this.prisma.extractionJob.create({
      data: {
        documentId,
        providerPreference: document.providerPreference,
      },
      select: { id: true },
    });
    const queueJobIds = await Promise.all([
      ...pages.map((page) =>
        this.queue.enqueueForExtraction(
          'PAGE_EXTRACTION',
          {
            documentId,
            extractionJobId: extractionJob.id,
            pageId: page.id,
          },
          extractionJob.id,
          { idempotencyKey: `${extractionJob.id}:page:${page.id}` },
        ),
      ),
      ...tables.map((table) =>
        this.queue.enqueueForExtraction(
          'TABLE_EXTRACTION',
          {
            documentId,
            extractionJobId: extractionJob.id,
            tableId: table.id,
          },
          extractionJob.id,
          { idempotencyKey: `${extractionJob.id}:table:${table.id}` },
        ),
      ),
    ]);
    return {
      extractionJobId: extractionJob.id,
      jobIds: queueJobIds,
      totalItems: queueJobIds.length,
      status: 'PENDING',
    };
  }

  private requireGateway(): CodaGateway {
    if (!this.coda) {
      throw new NotImplementedException({
        code: 'CODA_FEATURE_UNAVAILABLE',
        message: 'Coda integration is not available yet',
      });
    }
    return this.coda;
  }

  private requireHandler(
    type: 'DOCUMENT_DISCOVERY' | 'PAGE_EXTRACTION' | 'TABLE_EXTRACTION',
  ): void {
    if (!this.handlers?.getHandler(type)) {
      throw new ServiceUnavailableException({
        code: 'CODA_FEATURE_UNAVAILABLE',
        message: `The ${type} job handler is not available yet`,
      });
    }
  }
}
