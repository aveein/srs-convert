import type { ProcessingStatus } from '@prisma/client';
import type { ExtractionDependencies } from './context.js';
import { asObject } from './context.js';

/** How one extraction job left a page or table. */
export interface ExtractionMarker {
  jobId: string;
  status: 'COMPLETED' | 'FAILED';
}

export function markerFor(container: unknown, jobId: string): ExtractionMarker['status'] | undefined {
  const marker = asObject(asObject(container).extraction);
  return marker.jobId === jobId ? (marker.status as ExtractionMarker['status']) : undefined;
}

/**
 * Recomputes the manifest from stored results. The row lock makes concurrent
 * callers take turns, so a stale count cannot overwrite a newer one.
 */
export async function refreshManifest(
  deps: ExtractionDependencies,
  documentId: string,
  extractionJobId: string,
): Promise<void> {
  await deps.prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM ExtractionManifest WHERE documentId = ${documentId} FOR UPDATE`;

      const pages = await tx.documentPage.findMany({ where: { documentId }, select: { rawSource: true } });
      const tables = await tx.documentTable.findMany({ where: { documentId }, select: { rawSchema: true } });
      const images = await tx.documentImage.groupBy({ by: ['status'], where: { documentId }, _count: true });
      const files = await tx.documentAttachment.groupBy({ by: ['status'], where: { documentId }, _count: true });
      const totalRows = await tx.documentTableRow.count({ where: { table: { documentId } } });
      const unsupportedItems = await tx.documentBlock.count({
        where: { type: 'UNSUPPORTED', page: { documentId } },
      });

      let completed = 0;
      let failed = 0;
      let pending = 0;
      for (const container of [...pages.map((p) => p.rawSource), ...tables.map((t) => t.rawSchema)]) {
        const status = markerFor(container, extractionJobId);
        if (status === 'COMPLETED') completed += 1;
        else if (status === 'FAILED') failed += 1;
        else pending += 1;
      }
      for (const group of [...images, ...files]) {
        if (group.status === 'COMPLETED') completed += group._count;
        else if (group.status === 'FAILED') failed += group._count;
        else pending += group._count;
      }
      const total = (groups: Array<{ _count: number }>) => groups.reduce((sum, g) => sum + g._count, 0);

      const done = pending === 0;
      const status: ProcessingStatus = !done ? 'PROCESSING' : failed > 0 ? 'FAILED' : 'COMPLETED';
      const completedAt = done ? new Date() : null;
      await tx.extractionManifest.update({
        where: { documentId },
        data: {
          status,
          totalPages: pages.length,
          totalTables: tables.length,
          totalRows,
          totalImages: total(images),
          totalAttachments: total(files),
          completedItems: completed,
          failedItems: failed,
          unsupportedItems,
          pendingItems: pending,
          completedAt,
        },
      });
      await tx.extractionJob.update({ where: { id: extractionJobId }, data: { status, completedAt } });
    },
    { isolationLevel: 'ReadCommitted', timeout: 30_000 },
  );
}
