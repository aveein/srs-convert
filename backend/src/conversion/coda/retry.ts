import { CodaError } from './errors.js';

export interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  /** Longer waits are returned to the job queue instead of blocking here. */
  maxDelayMs?: number;
  signal?: AbortSignal;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const cancelled = () => new CodaError('CANCELLED', 'The request was cancelled.');
    if (signal?.aborted) {
      reject(cancelled());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(cancelled());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function withRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const { maxAttempts = 5, baseDelayMs = 1000, maxDelayMs = 30_000, signal, sleep = abortableSleep } = options;

  for (let attempt = 1; ; attempt += 1) {
    if (signal?.aborted) {
      throw new CodaError('CANCELLED', 'The request was cancelled.');
    }
    try {
      return await operation();
    } catch (error) {
      if (!(error instanceof CodaError) || !error.retryable || attempt >= maxAttempts) {
        throw error;
      }
      const delay = error.retryAfterMs ?? Math.min(baseDelayMs * 2 ** (attempt - 1), maxDelayMs);
      if (delay > maxDelayMs) {
        throw error;
      }
      await sleep(delay, signal);
    }
  }
}

export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}
