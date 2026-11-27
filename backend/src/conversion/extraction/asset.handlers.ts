import { JOB_TYPES, PermanentJobError, RetryableJobError } from '../../contracts/jobs.js';
import type { JobContext, JobHandler, JobOutcome } from '../../contracts/jobs.js';
import { detectImageType, safeExtension } from '../assets/file-type.js';
import { asObject, classified } from './context.js';
import type { ExtractionDependencies } from './context.js';
import { refreshManifest } from './progress.js';

type Kind = 'image' | 'attachment';
type AssetJob = 'IMAGE_PROCESSING' | 'ATTACHMENT_DOWNLOAD';

abstract class AssetHandler<T extends AssetJob> implements JobHandler<T> {
  abstract readonly type: T;
  protected abstract readonly kind: Kind;

  constructor(protected readonly deps: ExtractionDependencies) {}

  protected abstract assetId(context: JobContext<T>): string;

  private get records() {
    // Both tables have the fields used here.
    return (
      this.kind === 'image' ? this.deps.prisma.documentImage : this.deps.prisma.documentAttachment
    ) as ExtractionDependencies['prisma']['documentImage'];
  }

  async handle(context: JobContext<T>): Promise<void> {
    const { documentId } = context.payload as { documentId: string };
    const id = this.assetId(context);
    const record = await this.records.findFirst({ where: { id, documentId } });
    if (!record) throw new PermanentJobError(`The ${this.kind} is not part of this document.`);
    if (record.status === 'COMPLETED' && record.storagePath && (await this.deps.storage.fileExists(record.storagePath))) {
      return;
    }
    await this.records.update({ where: { id }, data: { status: 'PROCESSING' } });

    const source = asObject(record.rawSource);
    if (typeof source.url !== 'string') throw new PermanentJobError(`The ${this.kind} has no download address.`);
    const url = source.url;
    const file = await classified(() =>
      this.deps.download(url, { maxBytes: this.deps.maxAssetBytes, signal: context.signal }),
    );
    if (file.data.length === 0) throw new RetryableJobError(`The downloaded ${this.kind} is empty.`);
    if (typeof source.declaredSize === 'number' && source.declaredSize !== file.data.length) {
      throw new RetryableJobError(
        `The downloaded ${this.kind} has ${file.data.length} bytes; Coda declared ${source.declaredSize}.`,
      );
    }

    let mimeType = file.contentType?.split(';')[0].trim().slice(0, 191) || 'application/octet-stream';
    let extension = safeExtension(record.fileName);
    if (this.kind === 'image') {
      const detected = detectImageType(file.data);
      if (!detected) throw new PermanentJobError('The downloaded file is not a recognized image.');
      ({ mimeType, extension } = detected);
    }

    const storageKey = `documents/${documentId}/${this.kind}s/${id}.${extension}`;
    await this.deps.storage.saveFile(storageKey, file.data, { contentType: mimeType, overwrite: true });
    await this.records.update({
      where: { id },
      data: { status: 'COMPLETED', mimeType, fileSize: BigInt(file.data.length), storagePath: storageKey },
    });
  }

  async onSettled(context: JobContext<T>, outcome: JobOutcome): Promise<void> {
    const { documentId, extractionJobId } = context.payload as { documentId: string; extractionJobId: string };
    const id = this.assetId(context);
    if (outcome.status === 'FAILED' && outcome.terminal) {
      await this.records.updateMany({ where: { id, documentId }, data: { status: 'FAILED' } });
      await this.deps.prisma.processingLog.create({
        data: {
          documentId,
          extractionJobId,
          level: 'ERROR',
          stage: this.kind,
          message: `A ${this.kind} could not be downloaded: ${outcome.error?.message ?? 'unknown error'}`,
          details: { assetId: id },
        },
      });
    }
    await refreshManifest(this.deps, documentId, extractionJobId);
  }
}

export class ImageHandler extends AssetHandler<'IMAGE_PROCESSING'> {
  readonly type = JOB_TYPES.IMAGE_PROCESSING;
  protected readonly kind = 'image' as const;

  protected assetId(context: JobContext<'IMAGE_PROCESSING'>): string {
    return context.payload.imageId;
  }
}

export class AttachmentHandler extends AssetHandler<'ATTACHMENT_DOWNLOAD'> {
  readonly type = JOB_TYPES.ATTACHMENT_DOWNLOAD;
  protected readonly kind = 'attachment' as const;

  protected assetId(context: JobContext<'ATTACHMENT_DOWNLOAD'>): string {
    return context.payload.attachmentId;
  }
}
