import { classifyJobFailure } from '../../src/queue/queue-worker.service.js';

describe('classifyJobFailure', () => {
  it('does not automatically retry Coda quota errors', () => {
    const error = Object.assign(new Error('Weekly request limit reached'), {
      name: 'CodaError',
      code: 'QUOTA_EXCEEDED',
      retryable: true,
      retryAfterMs: 60_000,
    });

    expect(classifyJobFailure(error)).toMatchObject({
      retryable: false,
      error,
    });
    expect(classifyJobFailure(error)).not.toHaveProperty('retryAfterMs');
  });
});
