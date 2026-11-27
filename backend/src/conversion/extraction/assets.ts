import type { Prisma } from '@prisma/client';
import type { ParsedAsset } from '../normalize/model.js';
import { asObject } from './context.js';

/**
 * A finished download is kept. A result from this extraction job is also kept:
 * the job's download key cannot be queued twice, so resetting a failed asset
 * would leave it pending for ever. A new extraction job tries again.
 */
function statusReset(existing: { status: string; rawSource: unknown } | null, extractionJobId: string) {
  const keep =
    existing?.status === 'COMPLETED' || asObject(existing?.rawSource).extractionJobId === extractionJobId;
  return keep ? {} : { status: 'PENDING' as const };
}

export interface AssetPlace {
  documentId: string;
  pageId: string;
  tableRowId?: string;
  tableColumnId?: string;
}

/** Creates or updates an asset record by its stable key. */
export async function saveAsset(
  tx: Prisma.TransactionClient,
  asset: ParsedAsset,
  place: AssetPlace,
  extractionJobId: string,
): Promise<string> {
  const where = { documentId_sourceKey: { documentId: place.documentId, sourceKey: asset.sourceKey } };
  const shared = {
    ...place,
    codaAssetId: asset.codaAssetId?.slice(0, 191),
    fileName: asset.fileName.slice(0, 512),
    rawSource: { ...asset.raw, extractionJobId } as Prisma.InputJsonObject,
  };
  const created = { ...shared, sourceKey: asset.sourceKey, mimeType: asset.mimeType, provider: 'REST' as const };

  if (asset.kind === 'IMAGE') {
    const existing = await tx.documentImage.findUnique({ where, select: { status: true, rawSource: true } });
    const row = await tx.documentImage.upsert({
      where,
      create: created,
      update: { ...shared, ...statusReset(existing, extractionJobId) },
    });
    return row.id;
  }
  const existing = await tx.documentAttachment.findUnique({ where, select: { status: true, rawSource: true } });
  const row = await tx.documentAttachment.upsert({
    where,
    create: created,
    update: { ...shared, ...statusReset(existing, extractionJobId) },
  });
  return row.id;
}
