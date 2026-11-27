export type CodaErrorCode =
  | 'INVALID_URL'
  | 'AUTH_REQUIRED'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'QUOTA_EXCEEDED'
  | 'UNAVAILABLE'
  | 'BAD_RESPONSE'
  | 'INCOMPATIBLE_TOOLS'
  | 'DISALLOWED_OPERATION'
  | 'NOT_SUPPORTED'
  | 'CANCELLED';

export interface CodaErrorDetails {
  status?: number;
  retryable?: boolean;
  retryAfterMs?: number;
}

/** Messages must never contain tokens, headers, or response bodies. */
export class CodaError extends Error {
  readonly status?: number;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;

  constructor(
    readonly code: CodaErrorCode,
    message: string,
    details: CodaErrorDetails = {},
  ) {
    super(message);
    this.name = 'CodaError';
    this.status = details.status;
    this.retryable = details.retryable ?? false;
    this.retryAfterMs = details.retryAfterMs;
  }
}

export function codaErrorForStatus(status: number, retryAfterMs?: number): CodaError {
  if (status === 401) {
    return new CodaError('UNAUTHORIZED', 'Coda rejected the token (invalid or revoked).', { status });
  }
  if (status === 403) {
    return new CodaError('FORBIDDEN', 'The token does not have permission for this request.', { status });
  }
  if (status === 404 || status === 410) {
    return new CodaError('NOT_FOUND', 'The Coda resource was not found or is not accessible.', { status });
  }
  if (status === 429) {
    return new CodaError('RATE_LIMITED', 'Coda rate limit reached.', { status, retryable: true, retryAfterMs });
  }
  if (status >= 500) {
    return new CodaError('UNAVAILABLE', `Coda is unavailable (HTTP ${status}).`, { status, retryable: true, retryAfterMs });
  }
  return new CodaError('BAD_RESPONSE', `Coda returned HTTP ${status}.`, { status });
}
