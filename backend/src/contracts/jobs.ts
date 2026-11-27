export const JOB_TYPES = {
  DOCUMENT_DISCOVERY: 'DOCUMENT_DISCOVERY',
  PAGE_EXTRACTION: 'PAGE_EXTRACTION',
  TABLE_EXTRACTION: 'TABLE_EXTRACTION',
  IMAGE_PROCESSING: 'IMAGE_PROCESSING',
  ATTACHMENT_DOWNLOAD: 'ATTACHMENT_DOWNLOAD',
  PDF_GENERATION: 'PDF_GENERATION',
  PDF_VALIDATION: 'PDF_VALIDATION',
  PDF_MERGING: 'PDF_MERGING',
  FILE_CLEANUP: 'FILE_CLEANUP',
} as const;

export type JobType = (typeof JOB_TYPES)[keyof typeof JOB_TYPES];

export interface JobPayloads {
  DOCUMENT_DISCOVERY: {
    documentId: string;
    extractionJobId: string;
  };
  PAGE_EXTRACTION: {
    documentId: string;
    extractionJobId: string;
    pageId: string;
  };
  TABLE_EXTRACTION: {
    documentId: string;
    extractionJobId: string;
    tableId: string;
  };
  IMAGE_PROCESSING: {
    documentId: string;
    extractionJobId: string;
    imageId: string;
  };
  ATTACHMENT_DOWNLOAD: {
    documentId: string;
    extractionJobId: string;
    attachmentId: string;
  };
  PDF_GENERATION: {
    documentId: string;
    exportJobId: string;
  };
  PDF_VALIDATION: {
    documentId: string;
    exportJobId: string;
  };
  PDF_MERGING: {
    documentId: string;
    exportJobId: string;
    sectionKeys: string[];
  };
  FILE_CLEANUP: {
    olderThan: string;
  };
}

export type JobPayload<T extends JobType = JobType> = JobPayloads[T];

export interface JobProgress {
  stage: string;
  completed: number;
  total?: number;
  message?: string;
}

export interface JobEnqueueOptions {
  idempotencyKey: string;
  delayMs?: number;
}

export interface JobOutcome {
  status: 'COMPLETED' | 'FAILED';
  terminal: boolean;
  retryable: boolean;
  error?: Error;
}

export interface JobContext<T extends JobType = JobType> {
  jobId: string;
  payload: JobPayloads[T];
  signal: AbortSignal;
  attemptNumber: number;
  maxAttempts: number;
  isFinalAttempt: boolean;
  reportProgress(progress: JobProgress): Promise<void>;
  enqueue<TNext extends JobType>(
    type: TNext,
    payload: JobPayloads[TNext],
    options?: JobEnqueueOptions,
  ): Promise<string>;
}

export interface JobHandler<T extends JobType = JobType> {
  readonly type: T;
  handle(context: JobContext<T>): Promise<void>;
  onSettled?(
    context: JobContext<T>,
    outcome: JobOutcome,
  ): Promise<void>;
}

export class RetryableJobError extends Error {
  readonly retryable = true;

  constructor(
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'RetryableJobError';
  }
}

export class PermanentJobError extends Error {
  readonly retryable = false;

  constructor(message: string) {
    super(message);
    this.name = 'PermanentJobError';
  }
}

export const JOB_HANDLER_REGISTRY = Symbol.for(
  'coda-pdf.JobHandlerRegistry',
);

export interface JobHandlerRegistry {
  getHandler(type: JobType): JobHandler | undefined;
}
