import { Injectable } from '@nestjs/common';
import type { JobContext, JobHandler } from '../contracts/jobs.js';
import { PermanentJobError } from '../contracts/jobs.js';
import { LocalStorageService } from '../storage/local-storage.service.js';

@Injectable()
export class FileCleanupHandler implements JobHandler<'FILE_CLEANUP'> {
  readonly type = 'FILE_CLEANUP' as const;

  constructor(private readonly storage: LocalStorageService) {}

  async handle(context: JobContext<'FILE_CLEANUP'>): Promise<void> {
    const cutoff = new Date(context.payload.olderThan);
    if (!Number.isFinite(cutoff.getTime())) {
      throw new PermanentJobError(
        'FILE_CLEANUP requires a valid olderThan date',
      );
    }
    await this.storage.cleanupTemporaryFiles(cutoff, context.signal);
  }
}
