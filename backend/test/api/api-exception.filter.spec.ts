import type { ArgumentsHost } from '@nestjs/common';
import { ApiExceptionFilter } from '../../src/common/api-exception.filter.js';

describe('ApiExceptionFilter', () => {
  it('maps Coda quota exhaustion to a non-retryable 429 response', () => {
    const response = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };
    const request = { url: '/api/documents/import' };
    const host = {
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () => request,
      }),
    } as ArgumentsHost;
    const error = Object.assign(new Error('Weekly MCP quota exceeded'), {
      name: 'CodaError',
      code: 'QUOTA_EXCEEDED',
      retryable: true,
      retryAfterMs: 60_000,
    });

    new ApiExceptionFilter().catch(error, host);

    expect(response.status).toHaveBeenCalledWith(429);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 429,
        code: 'QUOTA_EXCEEDED',
        retryable: false,
      }),
    );
    expect(response.json.mock.calls[0]?.[0]).not.toHaveProperty('retryAfterMs');
  });
});
