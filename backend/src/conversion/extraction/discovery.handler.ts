import type { Prisma } from '@prisma/client';
import { JOB_TYPES, PermanentJobError } from '../../contracts/jobs.js';
import type { JobContext, JobHandler, JobOutcome } from '../../contracts/jobs.js';
import type { SourceColumn, SourceTable } from '../coda/content-provider.js';
import { asObject, classified, providerForDocument } from './context.js';
import type { ExtractionDependencies } from './context.js';

type Context = JobContext<'DOCUMENT_DISCOVERY'>;

/** Records the page tree and table schemas. It does not read page bodies. */
export class DiscoveryHandler implements JobHandler<'DOCUMENT_DISCOVERY'> {
  readonly type = JOB_TYPES.DOCUMENT_DISCOVERY;

  constructor(private readonly deps: ExtractionDependencies) {}

  async handle(context: Context): Promise<void> {
    const { documentId, extractionJobId } = context.payload;
    const { prisma } = this.deps;
    await prisma.extractionJob.update({
      where: { id: extractionJobId },
      data: { status: 'PROCESSING', startedAt: new Date() },
    });

    // Everything is read before anything is changed, so a failed listing
    // cannot make existing pages look deleted.
    const { pages, tables } = await classified(async () => {
      const { provider, codaDocumentId } = await providerForDocument(this.deps, documentId);
      const pages = await provider.listPages(codaDocumentId, context.signal);
      await context.reportProgress({ stage: 'discovery', completed: 0, message: `Found ${pages.length} pages` });
      const tables: Array<SourceTable & { columns: SourceColumn[] }> = [];
      for (const table of await provider.listTables(codaDocumentId, context.signal)) {
        tables.push({ ...table, columns: await provider.readColumns(codaDocumentId, table.id, context.signal) });
      }
      return { pages, tables };
    });
    if (pages.length === 0) throw new PermanentJobError('Coda returned no pages for this document.');

    const pageIds = new Map<string, string>();
    await prisma.$transaction(
      async (tx) => {
        for (const [ordinal, page] of pages.entries()) {
          const where = { documentId_codaPageId: { documentId, codaPageId: page.id } };
          const existing = await tx.documentPage.findUnique({ where, select: { rawSource: true } });
          const rawSource = { ...asObject(existing?.rawSource), ...page.metadata } as Prisma.InputJsonObject;
          const row = await tx.documentPage.upsert({
            where,
            create: { documentId, codaPageId: page.id, title: page.title.slice(0, 512), ordinal, provider: 'REST', rawSource },
            update: { title: page.title.slice(0, 512), ordinal, rawSource },
          });
          pageIds.set(page.id, row.id);
        }
        for (const page of pages) {
          const parentPageId = page.parentId ? (pageIds.get(page.parentId) ?? null) : null;
          await tx.documentPage.update({ where: { id: pageIds.get(page.id) }, data: { parentPageId } });
        }
        await tx.documentPage.deleteMany({ where: { documentId, codaPageId: { notIn: pages.map((p) => p.id) } } });

        for (const [ordinal, table] of tables.entries()) {
          const pageId = table.pageId ? pageIds.get(table.pageId) : undefined;
          if (!pageId) {
            await tx.processingLog.create({
              data: {
                documentId,
                extractionJobId,
                level: 'WARN',
                stage: 'discovery',
                message: `Table "${table.name}" has no discovered parent page and was not recorded.`,
              },
            });
            continue;
          }
          const row = await tx.documentTable.upsert({
            where: { documentId_codaTableId: { documentId, codaTableId: table.id } },
            create: { documentId, pageId, codaTableId: table.id, name: table.name.slice(0, 512), ordinal, provider: 'REST' },
            update: { pageId, name: table.name.slice(0, 512), ordinal },
          });
          for (const [columnOrdinal, column] of table.columns.entries()) {
            const data = {
              name: column.name.slice(0, 512),
              ordinal: columnOrdinal,
              valueType: column.valueType,
              format: column.format as Prisma.InputJsonValue,
            };
            await tx.documentTableColumn.upsert({
              where: { tableId_codaColumnId: { tableId: row.id, codaColumnId: column.id } },
              create: { tableId: row.id, codaColumnId: column.id, ...data },
              update: data,
            });
          }
        }
        await tx.documentTable.deleteMany({ where: { documentId, codaTableId: { notIn: tables.map((t) => t.id) } } });

        const manifest = {
          status: 'DISCOVERED' as const,
          totalPages: pages.length,
          totalTables: await tx.documentTable.count({ where: { documentId } }),
          discoveredAt: new Date(),
        };
        await tx.extractionManifest.upsert({
          where: { documentId },
          create: { documentId, ...manifest },
          update: { ...manifest, completedAt: null },
        });
        await tx.document.update({ where: { id: documentId }, data: { discoveredAt: new Date() } });
        await tx.extractionJob.update({ where: { id: extractionJobId }, data: { status: 'DISCOVERED' } });
      },
      { timeout: 120_000 },
    );
    await context.reportProgress({ stage: 'discovery', completed: pages.length, total: pages.length });
  }

  async onSettled(context: Context, outcome: JobOutcome): Promise<void> {
    if (outcome.status !== 'FAILED' || !outcome.terminal) return;
    const { documentId, extractionJobId } = context.payload;
    await this.deps.prisma.extractionJob.update({
      where: { id: extractionJobId },
      data: { status: 'FAILED', completedAt: new Date() },
    });
    await this.deps.prisma.processingLog.create({
      data: {
        documentId,
        extractionJobId,
        level: 'ERROR',
        stage: 'discovery',
        message: outcome.error?.message ?? 'Discovery failed.',
      },
    });
  }
}
