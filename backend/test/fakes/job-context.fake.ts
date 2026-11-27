import type {
  JobContext,
  JobEnqueueOptions,
  JobPayloads,
  JobProgress,
  JobType,
} from '../../src/contracts/jobs.js';

export interface EnqueuedJob {
  id: string;
  type: JobType;
  payload: JobPayloads[JobType];
  options?: JobEnqueueOptions;
}

export class FakeJobContext<T extends JobType> implements JobContext<T> {
  readonly signal: AbortSignal;
  readonly progress: JobProgress[] = [];
  readonly enqueuedJobs: EnqueuedJob[] = [];
  private nextJobId = 1;
  private readonly abortController = new AbortController();
  private readonly idempotentIds = new Map<string, string>();

  constructor(
    readonly jobId: string,
    readonly payload: JobPayloads[T],
    readonly attemptNumber = 1,
    readonly maxAttempts = 5,
  ) {
    this.signal = this.abortController.signal;
  }

  get isFinalAttempt(): boolean {
    return this.attemptNumber >= this.maxAttempts;
  }

  async reportProgress(progress: JobProgress): Promise<void> {
    this.progress.push(progress);
  }

  async enqueue<TNext extends JobType>(
    type: TNext,
    payload: JobPayloads[TNext],
    options?: JobEnqueueOptions,
  ): Promise<string> {
    const existingId = options?.idempotencyKey
      ? this.idempotentIds.get(options.idempotencyKey)
      : undefined;
    if (existingId) {
      return existingId;
    }

    const id = `fake-job-${this.nextJobId++}`;
    this.enqueuedJobs.push({ id, type, payload, options });
    if (options?.idempotencyKey) {
      this.idempotentIds.set(options.idempotencyKey, id);
    }
    return id;
  }

  cancel(): void {
    this.abortController.abort();
  }
}
