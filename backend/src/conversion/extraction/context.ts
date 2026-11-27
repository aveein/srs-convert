import type { PrismaClient } from '@prisma/client';
import type { CredentialProvider } from '../../contracts/coda.js';
import type { JsonValue } from '../../contracts/document.js';
import { PermanentJobError, RetryableJobError } from '../../contracts/jobs.js';
import type { StorageService } from '../../contracts/storage.js';
import type { CodaContentProvider } from '../coda/content-provider.js';
import { CodaError } from '../coda/errors.js';
import { RestContentProvider } from '../coda/rest/rest-content-provider.js';
import { CodaRestClient } from '../coda/rest/rest-client.js';
import type { Downloader } from '../net/safe-fetch.js';

export interface ExtractionDependencies {
  prisma: PrismaClient;
  storage: StorageService;
  credentials: CredentialProvider;
  apiUrl?: string;
  download: Downloader;
  maxAssetBytes: number;
  /** Tests replace this; the default reads through REST. */
  createProvider?: (token: string) => CodaContentProvider;
}

export async function providerForDocument(
  deps: ExtractionDependencies,
  documentId: string,
): Promise<{ provider: CodaContentProvider; codaDocumentId: string }> {
  const document = await deps.prisma.document.findUnique({ where: { id: documentId } });
  if (!document) throw new PermanentJobError('The document no longer exists.');
  if (document.providerPreference === 'MCP') {
    throw new PermanentJobError(
      'Extraction through MCP is not available yet. Choose Auto or REST for this document.',
    );
  }
  if (!document.restConnectionId) {
    throw new PermanentJobError('Extraction needs a saved REST connection for this document.');
  }
  const token = await deps.credentials.getToken({
    kind: 'saved',
    connectionId: document.restConnectionId,
    userId: document.userId,
    connectionType: 'REST',
  });
  if (!token) throw new PermanentJobError('The saved REST connection has no usable token.');
  const provider =
    deps.createProvider?.(token) ??
    new RestContentProvider(new CodaRestClient({ token, baseUrl: deps.apiUrl }), { download: deps.download });
  return { provider, codaDocumentId: document.codaDocumentId };
}

/** Translates Coda errors into the queue's retry classification. */
export async function classified<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof CodaError) || error.code === 'CANCELLED') throw error;
    if (error.retryable) throw new RetryableJobError(error.message, error.retryAfterMs);
    throw new PermanentJobError(error.message);
  }
}

export function asObject(value: unknown): { [key: string]: JsonValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as { [key: string]: JsonValue })
    : {};
}
