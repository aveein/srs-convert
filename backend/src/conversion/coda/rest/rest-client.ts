import { CodaError, codaErrorForStatus } from '../errors.js';
import { parseRetryAfter, withRetry } from '../retry.js';
import type { RetryOptions } from '../retry.js';

export const DEFAULT_CODA_API_URL = 'https://docs.superhuman.com/apis/v1';

export interface RestClientOptions {
  token: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  retry?: Omit<RetryOptions, 'signal'>;
}

export type Query = Record<string, string | number | boolean | undefined>;

interface ListResponse<T> {
  items: T[];
  nextPageToken?: string;
}

export function secureEndpoint(value: string, name: string): URL {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new CodaError('DISALLOWED_OPERATION', `${name} must be an https URL without credentials.`);
  }
  return url;
}

/**
 * Read-only REST client. Apart from GET, its only request is the POST that asks
 * Coda to export a page. There is no generic way to send other requests, so
 * document data cannot be modified through it.
 */
export class CodaRestClient {
  private readonly baseUrl: string;

  constructor(private readonly options: RestClientOptions) {
    this.baseUrl = secureEndpoint(options.baseUrl ?? DEFAULT_CODA_API_URL, 'CODA_API_URL')
      .toString()
      .replace(/\/$/, '');
  }

  /** `segments` are encoded individually so an ID cannot change the path. */
  get<T>(segments: string[], query: Query = {}, signal?: AbortSignal): Promise<T> {
    const path = segments.map((segment) => {
      if (segment === '' || segment === '.' || segment === '..') {
        throw new CodaError('DISALLOWED_OPERATION', 'Invalid API path segment.');
      }
      return encodeURIComponent(segment);
    });
    const url = new URL(`${this.baseUrl}/${path.join('/')}`);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    return withRetry(() => this.request<T>(url, signal), { ...this.options.retry, signal });
  }

  /** The only POST. It creates a temporary export and does not edit the page. */
  beginPageExport(documentId: string, pageId: string, signal?: AbortSignal): Promise<{ id: string }> {
    for (const id of [documentId, pageId]) {
      if (!/^[A-Za-z0-9_-]+$/.test(id)) {
        throw new CodaError('DISALLOWED_OPERATION', 'Invalid Coda ID.');
      }
    }
    const url = new URL(`${this.baseUrl}/docs/${documentId}/pages/${pageId}/export`);
    return withRetry(() => this.request<{ id: string }>(url, signal, { outputFormat: 'html' }), {
      ...this.options.retry,
      signal,
    });
  }

  /** Follows every page. Per the API spec, later requests send only pageToken. */
  async *list<T>(segments: string[], query: Query = {}, signal?: AbortSignal): AsyncGenerator<T> {
    const seen = new Set<string>();
    let current: Query = query;
    for (;;) {
      const page = await this.get<ListResponse<T>>(segments, current, signal);
      if (!Array.isArray(page.items)) {
        throw new CodaError('BAD_RESPONSE', 'Coda returned a list without items.');
      }
      yield* page.items;
      const next = page.nextPageToken;
      if (!next) return;
      if (seen.has(next)) {
        throw new CodaError('BAD_RESPONSE', 'Coda repeated a page token; the list cannot be completed.');
      }
      seen.add(next);
      current = { pageToken: next };
    }
  }

  private async request<T>(url: URL, signal?: AbortSignal, exportBody?: { outputFormat: 'html' }): Promise<T> {
    const timeout = AbortSignal.timeout(this.options.timeoutMs ?? 30_000);
    let response: Response;
    try {
      response = await (this.options.fetch ?? fetch)(url, {
        method: exportBody ? 'POST' : 'GET',
        headers: {
          Authorization: `Bearer ${this.options.token}`,
          Accept: 'application/json',
          ...(exportBody ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(exportBody ? { body: JSON.stringify(exportBody) } : {}),
        // Never forward the token to a redirect target.
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch {
      if (signal?.aborted) throw new CodaError('CANCELLED', 'The request was cancelled.');
      throw new CodaError('UNAVAILABLE', 'Could not reach Coda (network error, timeout, or redirect).', {
        retryable: true,
      });
    }

    if (!response.ok) {
      await response.body?.cancel();
      throw codaErrorForStatus(response.status, parseRetryAfter(response.headers.get('retry-after')));
    }
    try {
      return (await response.json()) as T;
    } catch {
      throw new CodaError('BAD_RESPONSE', 'Coda returned a response that is not valid JSON.');
    }
  }
}
