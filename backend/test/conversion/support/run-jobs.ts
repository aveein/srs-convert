/**
 * A minimal in-memory runner for the handlers, standing in for the platform
 * queue. It follows the job contract: idempotency keys, retries, onSettled.
 */
import { randomUUID } from 'node:crypto';
import { PermanentJobError } from '../../../src/contracts/jobs.js';
import type { JobContext, JobHandlerRegistry, JobPayloads, JobType } from '../../../src/contracts/jobs.js';

export interface QueuedJob {
  type: JobType;
  payload: JobPayloads[JobType];
}

export async function runJobs(
  registry: JobHandlerRegistry,
  initial: QueuedJob[],
  options: { maxAttempts?: number; concurrency?: number; onProgress?: (done: number, queued: number) => void } = {},
) {
  const { maxAttempts = 3, concurrency = 2 } = options;
  const queue = [...initial];
  const keys = new Set<string>();
  const failures: Array<{ type: JobType; message: string }> = [];
  let done = 0;
  let active = 0;

  async function run(job: QueuedJob): Promise<void> {
    const handler = registry.getHandler(job.type);
    if (!handler) throw new Error(`No handler for ${job.type}`);
    for (let attempt = 1; ; attempt += 1) {
      const context: JobContext = {
        jobId: randomUUID(),
        payload: job.payload,
        signal: new AbortController().signal,
        attemptNumber: attempt,
        maxAttempts,
        isFinalAttempt: attempt === maxAttempts,
        reportProgress: async () => undefined,
        enqueue: async (type, payload, enqueueOptions) => {
          const key = enqueueOptions?.idempotencyKey ?? randomUUID();
          if (!keys.has(key)) {
            keys.add(key);
            queue.push({ type, payload });
          }
          return key;
        },
      };
      try {
        await handler.handle(context);
      } catch (error) {
        const permanent = error instanceof PermanentJobError;
        if (!permanent && attempt < maxAttempts) continue;
        const failure = error instanceof Error ? error : new Error(String(error));
        failures.push({ type: job.type, message: failure.message });
        await handler.onSettled?.(context, { status: 'FAILED', terminal: true, retryable: !permanent, error: failure });
        return;
      }
      await handler.onSettled?.(context, { status: 'COMPLETED', terminal: true, retryable: false });
      return;
    }
  }

  await new Promise<void>((resolve, reject) => {
    const pump = () => {
      if (queue.length === 0 && active === 0) return resolve();
      while (active < concurrency && queue.length > 0) {
        active += 1;
        run(queue.shift() as QueuedJob).then(
          () => {
            active -= 1;
            options.onProgress?.(++done, queue.length);
            pump();
          },
          reject,
        );
      }
    };
    pump();
  });
  return { done, failures };
}
