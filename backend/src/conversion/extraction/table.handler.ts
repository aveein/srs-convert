import type { Prisma } from '@prisma/client';
import type { JsonValue } from '../../contracts/document.js';
import { JOB_TYPES, PermanentJobError, RetryableJobError } from '../../contracts/jobs.js';
import type { JobContext, JobHandler, JobOutcome } from '../../contracts/jobs.js';
import { shortHash } from '../normalize/html-normalizer.js';
import type { ParsedAsset } from '../normalize/model.js';
import { saveAsset } from './assets.js';
import { asObject, classified, providerForDocument } from './context.js';
import type { ExtractionDependencies } from './context.js';
import { enqueueAssets } from './enqueue-assets.js';
import { refreshManifest } from './progress.js';

type Context = JobContext<'TABLE_EXTRACTION'>;

/** Finds images and hosted files inside one rich cell value. */
export function cellAssets(value: JsonValue, rowId: string, columnId: string): ParsedAsset[] {
  if (Array.isArray(value)) return value.flatMap((item) => cellAssets(item, rowId, columnId));
  if (typeof value !== 'object' || value === null) return [];
  const url = typeof value.url === 'string' ? value.url : undefined;
  if (!url?.startsWith('https://')) return [];
  const isImage = value['@type'] === 'ImageObject';
  if (!isImage && !url.startsWith('https://codahosted.io/')) return [];
  const sourceKey = `cell:${rowId}:${columnId}:${shortHash(url)}`.slice(0, 191);
  return [
    {
      kind: isImage ? 'IMAGE' : 'ATTACHMENT',
      sourceKey,
      url,
      fileName: typeof value.name === 'string' && value.name ? value.name : isImage ? 'image' : 'attachment',
      raw: { url },
    },
  ];
}

export class TableHandler implements JobHandler<'TABLE_EXTRACTION'> {
  readonly type = JOB_TYPES.TABLE_EXTRACTION;

  constructor(private readonly deps: ExtractionDependencies) {}

  async handle(context: Context): Promise<void> {
    const { documentId, extractionJobId, tableId } = context.payload;
    const table = await this.deps.prisma.documentTable.findFirst({ where: { id: tableId, documentId } });
    if (!table) throw new PermanentJobError('The table is not part of this document.');

    const data = await classified(async () => {
      const { provider, codaDocumentId } = await providerForDocument(this.deps, documentId);
      return provider.readTable(codaDocumentId, table.codaTableId, context.signal);
    });
    if (data.rows.length !== data.declaredRowCount) {
      const message = `Table "${data.name}" returned ${data.rows.length} rows but Coda reports ${data.declaredRowCount}.`;
      // A table being edited can differ briefly. Never accept a short read.
      throw new RetryableJobError(message);
    }
    context.signal.throwIfAborted();

    await this.deps.prisma.$transaction(
      async (tx) => {
        const columnIds = new Map<string, string>();
        for (const [ordinal, column] of data.columns.entries()) {
          const values = {
            name: column.name.slice(0, 512),
            ordinal,
            valueType: column.valueType,
            format: column.format as Prisma.InputJsonValue,
          };
          const row = await tx.documentTableColumn.upsert({
            where: { tableId_codaColumnId: { tableId, codaColumnId: column.id } },
            create: { tableId, codaColumnId: column.id, ...values },
            update: values,
          });
          columnIds.set(column.id, row.id);
        }

        await tx.documentTableRow.deleteMany({ where: { tableId } });
        const unreadable = new Set(data.columns.filter((c) => c.valueType === 'canvas').map((c) => c.id));
        let unreadableCells = 0;
        const assetKeys: string[] = [];
        for (const [ordinal, source] of data.rows.entries()) {
          const row = await tx.documentTableRow.create({
            data: {
              tableId,
              codaRowId: source.id,
              ordinal,
              values: source.values as Prisma.InputJsonObject,
              provider: 'REST',
            },
          });
          for (const [codaColumnId, value] of Object.entries(source.values)) {
            if (unreadable.has(codaColumnId) && typeof value === 'string' && value.replace(/`/g, '').trim()) {
              unreadableCells += 1;
            }
            for (const asset of cellAssets(value, source.id, codaColumnId)) {
              assetKeys.push(asset.sourceKey);
              const place = {
                documentId,
                pageId: table.pageId,
                tableRowId: row.id,
                tableColumnId: columnIds.get(codaColumnId),
              };
              await saveAsset(tx, asset, place, extractionJobId);
            }
          }
        }
        const sourceRows = data.rows.map((r) => `cell:${r.id}:`);
        for (const model of [tx.documentImage, tx.documentAttachment] as const) {
          const delegate = model as typeof tx.documentImage;
          const old = await delegate.findMany({
            where: { documentId, pageId: table.pageId, sourceKey: { startsWith: 'cell:' } },
            select: { id: true, sourceKey: true },
          });
          const removed = old.filter(
            (a) => sourceRows.some((prefix) => a.sourceKey.startsWith(prefix)) && !assetKeys.includes(a.sourceKey),
          );
          await delegate.deleteMany({ where: { id: { in: removed.map((a) => a.id) } } });
        }

        const warnings =
          unreadableCells > 0
            ? [`${unreadableCells} rich canvas cell(s) may not be fully represented in table data.`]
            : [];
        for (const message of warnings) {
          await tx.processingLog.create({
            data: { documentId, extractionJobId, level: 'WARN', stage: 'table', message, details: { tableId } },
          });
        }
        await tx.documentTable.update({
          where: { id: tableId },
          data: {
            name: data.name.slice(0, 512),
            rawSchema: {
              metadata: data.metadata,
              warnings,
              extraction: { jobId: extractionJobId, status: 'COMPLETED' },
            },
          },
        });
      },
      { timeout: 120_000 },
    );
    await enqueueAssets(this.deps, context, { documentId, extractionJobId, pageId: table.pageId });
  }

  async onSettled(context: Context, outcome: JobOutcome): Promise<void> {
    const { documentId, extractionJobId, tableId } = context.payload;
    if (outcome.status === 'FAILED' && outcome.terminal) {
      const table = await this.deps.prisma.documentTable.findFirst({ where: { id: tableId, documentId } });
      if (table) {
        await this.deps.prisma.documentTable.update({
          where: { id: tableId },
          data: {
            rawSchema: { ...asObject(table.rawSchema), extraction: { jobId: extractionJobId, status: 'FAILED' } },
          },
        });
        await this.deps.prisma.processingLog.create({
          data: {
            documentId,
            extractionJobId,
            level: 'ERROR',
            stage: 'table',
            message: `Table "${table.name}" failed: ${outcome.error?.message ?? 'unknown error'}`,
            details: { tableId },
          },
        });
      }
    }
    await refreshManifest(this.deps, documentId, extractionJobId);
  }
}
