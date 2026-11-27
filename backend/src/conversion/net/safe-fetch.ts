import { lookup } from 'node:dns';
import type { LookupAddress, LookupOptions } from 'node:dns';
import { request } from 'node:https';
import type { IncomingMessage } from 'node:http';
import { BlockList, isIP } from 'node:net';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { CodaError, codaErrorForStatus } from '../coda/errors.js';
import { parseRetryAfter, withRetry } from '../coda/retry.js';
import type { RetryOptions } from '../coda/retry.js';

const blocked = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(address, prefix, 'ipv4');

const globalIpv6 = new BlockList();
globalIpv6.addSubnet('2000::', 3, 'ipv6');
const specialIpv6 = new BlockList();
for (const [address, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) {
  specialIpv6.addSubnet(address, prefix, 'ipv6');
}

/** True only for ordinary public unicast addresses. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, 'ipv4');
  if (family === 6) return globalIpv6.check(address, 'ipv6') && !specialIpv6.check(address, 'ipv6');
  return false;
}

export function assertSafeUrl(value: string | URL): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new CodaError('DISALLOWED_OPERATION', 'A download address is not a valid URL.');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) {
    throw new CodaError('DISALLOWED_OPERATION', 'Downloads must use plain https on the standard port.');
  }
  if (isIP(host) && !isPublicAddress(host)) {
    throw new CodaError('DISALLOWED_OPERATION', 'A download address points to a private network.');
  }
  return url;
}

/** Validates the addresses actually used to connect, so DNS rebinding cannot pass. */
function publicLookup(
  hostname: string,
  options: LookupOptions,
  callback: (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
): void {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, []);
    if (addresses.length === 0 || !addresses.every((a) => isPublicAddress(a.address))) {
      return callback(
        Object.assign(new Error('Address is not public'), { code: 'EPRIVATE' }),
        [],
      );
    }
    if (options.all) callback(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  });
}

/**
 * Reverses Content-Encoding. The size limit also applies to the decoded data,
 * so a small compressed file cannot expand without bound.
 */
export function decodeContent(data: Buffer, encoding: string | undefined, maxBytes: number): Buffer {
  const names = (encoding ?? '')
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter((name) => name !== '' && name !== 'identity');
  let result = data;
  for (const name of names.reverse()) {
    const decode =
      name === 'gzip' || name === 'x-gzip' ? gunzipSync
      : name === 'br' ? brotliDecompressSync
      : name === 'deflate' ? inflateSync
      : undefined;
    if (!decode) {
      throw new CodaError('BAD_RESPONSE', 'A download used an unsupported content encoding.');
    }
    try {
      result = decode(result, { maxOutputLength: maxBytes });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') {
        throw new CodaError('DISALLOWED_OPERATION', `A file is larger than the ${maxBytes} byte limit.`);
      }
      throw new CodaError('UNAVAILABLE', 'A compressed download was incomplete or corrupt.', { retryable: true });
    }
  }
  return result;
}

export interface DownloadOptions {
  maxBytes: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  retry?: Omit<RetryOptions, 'signal'>;
}

export interface Download {
  data: Buffer;
  contentType?: string;
}

export type Downloader = (url: string, options: DownloadOptions) => Promise<Download>;

function open(url: URL, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    // No credentials are ever sent with a download.
    const req = request(url, { method: 'GET', lookup: publicLookup as never, signal, agent: false }, resolve);
    req.on('error', reject);
    req.end();
  });
}

async function downloadOnce(start: URL, options: DownloadOptions): Promise<Download> {
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 60_000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  let url = start;
  try {
    for (let redirects = 0; redirects <= 5; redirects += 1) {
      const response = await open(url, signal);
      const status = response.statusCode ?? 0;
      if (status >= 300 && status < 400 && response.headers.location) {
        response.destroy();
        url = assertSafeUrl(new URL(response.headers.location, url));
        continue;
      }
      if (status !== 200) {
        response.destroy();
        throw codaErrorForStatus(status, parseRetryAfter(response.headers['retry-after'] ?? null));
      }
      const tooLarge = () =>
        new CodaError('DISALLOWED_OPERATION', `A file is larger than the ${options.maxBytes} byte limit.`);
      if (Number(response.headers['content-length'] ?? 0) > options.maxBytes) {
        response.destroy();
        throw tooLarge();
      }
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of response) {
        size += (chunk as Buffer).length;
        if (size > options.maxBytes) {
          response.destroy();
          throw tooLarge();
        }
        chunks.push(chunk as Buffer);
      }
      if (!response.complete) {
        throw new CodaError('UNAVAILABLE', 'A download ended early.', { retryable: true });
      }
      // Storage may send a stored encoding even when none was requested.
      const data = decodeContent(Buffer.concat(chunks), response.headers['content-encoding'], options.maxBytes);
      return { data, contentType: response.headers['content-type'] };
    }
    throw new CodaError('DISALLOWED_OPERATION', 'A download redirected too many times.');
  } catch (error) {
    if (error instanceof CodaError) throw error;
    if (options.signal?.aborted) throw new CodaError('CANCELLED', 'The download was cancelled.');
    if ((error as NodeJS.ErrnoException).code === 'EPRIVATE') {
      throw new CodaError('DISALLOWED_OPERATION', 'A download address points to a private network.');
    }
    // Network errors can contain the signed URL, so they are not repeated.
    throw new CodaError('UNAVAILABLE', 'A download failed (network error or timeout).', { retryable: true });
  }
}

export const safeDownload: Downloader = (url, options) => {
  const target = assertSafeUrl(url);
  return withRetry(() => downloadOnce(target, options), { ...options.retry, signal: options.signal });
};
