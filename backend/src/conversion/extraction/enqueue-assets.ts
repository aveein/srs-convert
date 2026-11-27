import type { JobContext, JobType } from '../../contracts/jobs.js';
import type { ExtractionDependencies } from './context.js';

/** Queues downloads for a page's unfinished assets. Safe to repeat. */
export async function enqueueAssets<T extends JobType>(
  deps: ExtractionDependencies,
  context: JobContext<T>,
  scope: { documentId: string; extractionJobId: string; pageId: string },
): Promise<void> {
  const { documentId, extractionJobId, pageId } = scope;
  const where = { pageId, status: { not: 'COMPLETED' as const } };
  for (const { id } of await deps.prisma.documentImage.findMany({ where, select: { id: true } })) {
    await context.enqueue(
      'IMAGE_PROCESSING',
      { documentId, extractionJobId, imageId: id },
      { idempotencyKey: `${extractionJobId}:image:${id}` },
    );
  }
  for (const { id } of await deps.prisma.documentAttachment.findMany({ where, select: { id: true } })) {
    await context.enqueue(
      'ATTACHMENT_DOWNLOAD',
      { documentId, extractionJobId, attachmentId: id },
      { idempotencyKey: `${extractionJobId}:attachment:${id}` },
    );
  }
}
