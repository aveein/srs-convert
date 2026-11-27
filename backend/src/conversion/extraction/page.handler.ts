import type { DocumentBlockType, Prisma } from '@prisma/client';
import type { FidelityWarning } from '../../contracts/document.js';
import { JOB_TYPES, PermanentJobError } from '../../contracts/jobs.js';
import type { JobContext, JobHandler, JobOutcome } from '../../contracts/jobs.js';
import { normalizeCodaHtml } from '../normalize/html-normalizer.js';
import { checkAgainstLines } from '../normalize/line-check.js';
import type { ListItemDetail, ParsedBlock, ParsedPage } from '../normalize/model.js';
import { saveAsset } from './assets.js';
import { asObject, classified, providerForDocument } from './context.js';
import type { ExtractionDependencies } from './context.js';
import { enqueueAssets } from './enqueue-assets.js';
import { refreshManifest } from './progress.js';

type Context = JobContext<'PAGE_EXTRACTION'>;

interface References {
  assetIds: Map<string, string>;
  tableIds: Map<string, string>;
}

/** Replaces source keys with database IDs and records what each block uses. */
function resolve(block: ParsedBlock, refs: References, used: { assets: string[]; tables: string[] }): unknown {
  const many = (blocks: ParsedBlock[]) => blocks.map((b) => resolve(b, refs, used));
  const items = (list: ListItemDetail[]): unknown[] =>
    list.map((item) => ({
      ...item,
      ...(item.blocks ? { blocks: many(item.blocks) } : {}),
      ...(item.children ? { children: items(item.children) } : {}),
    }));

  switch (block.type) {
    case 'IMAGE':
    case 'ATTACHMENT': {
      const assetId = refs.assetIds.get(block.assetId) as string;
      used.assets.push(assetId);
      return { ...block, assetId };
    }
    case 'LIST':
    case 'CHECKLIST':
      return { ...block, items: items(block.items) };
    case 'QUOTE':
    case 'CALLOUT':
      return { ...block, blocks: many(block.blocks) };
    case 'TABLE': {
      const tableId = refs.tableIds.get(block.tableId) ?? null;
      if (tableId) used.tables.push(tableId);
      const cells = (rows: typeof block.snapshot.rows) =>
        rows.map((row) => row.map((cell) => ({ ...cell, blocks: many(cell.blocks) })));
      return {
        ...block,
        tableId,
        codaTableId: block.tableId,
        snapshot: {
          ...block.snapshot,
          headerRows: cells(block.snapshot.headerRows),
          rows: cells(block.snapshot.rows),
        },
      };
    }
    default:
      return block;
  }
}

export class PageHandler implements JobHandler<'PAGE_EXTRACTION'> {
  readonly type = JOB_TYPES.PAGE_EXTRACTION;

  constructor(private readonly deps: ExtractionDependencies) {}

  async handle(context: Context): Promise<void> {
    const { documentId, extractionJobId, pageId } = context.payload;
    const page = await this.deps.prisma.documentPage.findFirst({ where: { id: pageId, documentId } });
    if (!page) throw new PermanentJobError('The page is not part of this document.');
    await this.deps.prisma.documentPage.update({ where: { id: pageId }, data: { status: 'PROCESSING' } });

    const { html, parsed } = await classified(async () => {
      const { provider, codaDocumentId } = await providerForDocument(this.deps, documentId);
      const html = await provider.exportPageHtml(codaDocumentId, page.codaPageId, context.signal);
      const lines = await provider.readPageLines(codaDocumentId, page.codaPageId, context.signal);
      const parsed = normalizeCodaHtml(html, page.codaPageId);
      parsed.warnings.push(...checkAgainstLines(html, parsed.blocks, lines));
      return { html, parsed };
    });
    context.signal.throwIfAborted();

    const contentType = asObject(page.rawSource).contentType;
    if (typeof contentType === 'string' && contentType !== 'canvas') {
      parsed.warnings.push({
        code: 'PAGE_TYPE',
        message: `This is a "${contentType}" page. Its content may not be fully included in the export.`,
        severity: 'WARNING',
      });
    }

    const storageKey = `documents/${documentId}/content/${pageId}.html`;
    await this.deps.storage.saveFile(storageKey, Buffer.from(html, 'utf8'), {
      contentType: 'text/html',
      overwrite: true,
    });
    await this.persist(documentId, extractionJobId, pageId, parsed, storageKey);
    await enqueueAssets(this.deps, context, { documentId, extractionJobId, pageId });
  }

  private async persist(
    documentId: string,
    extractionJobId: string,
    pageId: string,
    parsed: ParsedPage,
    storageKey: string,
  ): Promise<void> {
    await this.deps.prisma.$transaction(
      async (tx) => {
        await tx.documentBlock.deleteMany({ where: { pageId } });

        const assetIds = new Map<string, string>();
        for (const asset of parsed.assets) {
          assetIds.set(asset.sourceKey, await saveAsset(tx, asset, { documentId, pageId }, extractionJobId));
        }
        // Remove assets no longer on the page. Table cell assets are separate.
        const stale = {
          pageId,
          tableRowId: null,
          sourceKey: { notIn: [...assetIds.keys()], not: { startsWith: 'cell:' } },
        };
        await tx.documentImage.deleteMany({ where: stale });
        await tx.documentAttachment.deleteMany({ where: stale });

        const tables = await tx.documentTable.findMany({
          where: { documentId },
          select: { id: true, codaTableId: true },
        });
        const refs = { assetIds, tableIds: new Map(tables.map((t) => [t.codaTableId, t.id])) };
        const warnings: FidelityWarning[] = [...parsed.warnings];
        const linkedTables = new Set<string>();

        for (const [ordinal, block] of parsed.blocks.entries()) {
          const used = { assets: [] as string[], tables: [] as string[] };
          const resolved = resolve(block, refs, used) as Record<string, unknown>;
          if (block.type === 'TABLE' && !refs.tableIds.has(block.tableId)) {
            warnings.push({
              code: 'TABLE_NOT_DISCOVERED',
              message: 'A table on this page is not in the table list. Only its exported appearance was kept.',
              sourceFeature: 'table',
              severity: 'WARNING',
            });
          }
          const { type, fidelityWarnings: _ignored, ...content } = resolved;
          const row = await tx.documentBlock.create({
            data: {
              pageId,
              ordinal,
              type: type as DocumentBlockType,
              content: content as Prisma.InputJsonObject,
              rawSource: { format: 'html', storageKey },
              provider: 'REST',
            },
          });
          if (used.assets.length > 0) {
            const where = { id: { in: used.assets } };
            await tx.documentImage.updateMany({ where, data: { blockId: row.id } });
            await tx.documentAttachment.updateMany({ where, data: { blockId: row.id } });
          }
          // A table block can be linked once; later views keep only the ID.
          const direct = block.type === 'TABLE' ? refs.tableIds.get(block.tableId) : undefined;
          if (direct && !linkedTables.has(direct)) {
            linkedTables.add(direct);
            await tx.documentTable.update({ where: { id: direct }, data: { blockId: row.id } });
          }
        }

        const current = await tx.documentPage.findUniqueOrThrow({ where: { id: pageId } });
        await tx.documentPage.update({
          where: { id: pageId },
          data: {
            status: 'COMPLETED',
            fidelityWarnings: warnings as unknown as Prisma.InputJsonArray,
            rawSource: {
              ...asObject(current.rawSource),
              exportKey: storageKey,
              extraction: { jobId: extractionJobId, status: 'COMPLETED' },
            },
          },
        });
      },
      // Read committed avoids gap-lock deadlocks between pages saved at once.
      { isolationLevel: 'ReadCommitted', timeout: 60_000 },
    );
  }

  async onSettled(context: Context, outcome: JobOutcome): Promise<void> {
    const { documentId, extractionJobId, pageId } = context.payload;
    if (outcome.status === 'FAILED' && outcome.terminal) {
      const page = await this.deps.prisma.documentPage.findFirst({ where: { id: pageId, documentId } });
      if (page) {
        await this.deps.prisma.documentPage.update({
          where: { id: pageId },
          data: {
            status: 'FAILED',
            rawSource: { ...asObject(page.rawSource), extraction: { jobId: extractionJobId, status: 'FAILED' } },
          },
        });
        await this.deps.prisma.processingLog.create({
          data: {
            documentId,
            extractionJobId,
            level: 'ERROR',
            stage: 'page',
            message: `Page "${page.title}" failed: ${outcome.error?.message ?? 'unknown error'}`,
            details: { pageId },
          },
        });
      }
    }
    await refreshManifest(this.deps, documentId, extractionJobId);
  }
}
