import { BullMqQueueTransport } from '../../src/queue/bullmq-queue-transport.js';

describe('BullMqQueueTransport', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('does not open a Redis transport when the database queue is selected', async () => {
    vi.stubEnv('QUEUE_DRIVER', 'database');
    vi.stubEnv('REDIS_ENABLED', 'false');
    const transport = new BullMqQueueTransport();
    const processJob = vi.fn(async () => {});

    expect(transport.enabled).toBe(false);
    await transport.publish('queue-job-id', 0);
    await transport.startConsumer(1, processJob);
    expect(processJob).not.toHaveBeenCalled();
    await transport.onModuleDestroy();
  });

  it('rejects BullMQ when Redis is disabled', () => {
    vi.stubEnv('QUEUE_DRIVER', 'bullmq');
    vi.stubEnv('REDIS_ENABLED', 'false');

    expect(() => new BullMqQueueTransport()).toThrow(
      'QUEUE_DRIVER=bullmq requires REDIS_ENABLED=true',
    );
  });
});
