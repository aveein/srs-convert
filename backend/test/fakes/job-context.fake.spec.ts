import { JOB_TYPES } from '../../src/contracts/jobs.js';
import { FakeJobContext } from './job-context.fake.js';

describe('FakeJobContext', () => {
  it('returns the same enqueued job for a repeated idempotency key', async () => {
    const context = new FakeJobContext(JOB_TYPES.FILE_CLEANUP, {
      olderThan: '2026-01-01T00:00:00.000Z',
    });
    const options = { idempotencyKey: 'cleanup:2026-01-01' };

    const firstId = await context.enqueue(
      JOB_TYPES.FILE_CLEANUP,
      { olderThan: '2026-01-01T00:00:00.000Z' },
      options,
    );
    const secondId = await context.enqueue(
      JOB_TYPES.FILE_CLEANUP,
      { olderThan: '2026-01-01T00:00:00.000Z' },
      options,
    );

    expect(secondId).toBe(firstId);
    expect(context.enqueuedJobs).toHaveLength(1);
  });
});
