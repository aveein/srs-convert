import { CodaRestClient } from '../../src/conversion/coda/rest/rest-client.js';

const json = (body: unknown, status = 200, headers?: Record<string, string>) =>
  new Response(JSON.stringify(body), { status, headers });

function client(responses: Response[], sleeps: number[] = []) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const rest = new CodaRestClient({
    token: 'secret-token',
    fetch: async (url, init) => {
      calls.push({ url: String(url), init: init ?? {} });
      return responses.shift() ?? json({}, 500);
    },
    retry: { sleep: async (ms) => void sleeps.push(ms) },
  });
  return { rest, calls };
}

async function collect<T>(items: AsyncIterable<T>): Promise<T[]> {
  const all: T[] = [];
  for await (const item of items) all.push(item);
  return all;
}

describe('CodaRestClient', () => {
  it('follows every page, sending only pageToken after the first request', async () => {
    const { rest, calls } = client([json({ items: [1], nextPageToken: 'n' }), json({ items: [2] })]);
    await expect(collect(rest.list(['docs', 'd', 'pages'], { limit: 1 }))).resolves.toEqual([1, 2]);
    expect(calls[1].url).toBe('https://docs.superhuman.com/apis/v1/docs/d/pages?pageToken=n');
  });

  it('fails instead of truncating when a page token repeats', async () => {
    const { rest } = client([
      json({ items: [1], nextPageToken: 'n' }),
      json({ items: [2], nextPageToken: 'n' }),
    ]);
    await expect(collect(rest.list(['docs']))).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
  });

  it('only sends GET, refuses redirects and encodes path segments', async () => {
    const { rest, calls } = client([json({})]);
    await rest.get(['docs', 'a/../b?c']);
    expect(calls[0].init).toMatchObject({ method: 'GET', redirect: 'error' });
    expect(calls[0].url).toBe('https://docs.superhuman.com/apis/v1/docs/a%2F..%2Fb%3Fc');
    expect(() => rest.get(['docs', '..'])).toThrow(/path segment/);
  });

  it('waits as instructed after a rate limit', async () => {
    const sleeps: number[] = [];
    const { rest } = client([json({}, 429, { 'retry-after': '2' }), json({ ok: true })], sleeps);
    await expect(rest.get(['whoami'])).resolves.toEqual({ ok: true });
    expect(sleeps).toEqual([2000]);
  });

  it('returns long rate-limit waits to the caller', async () => {
    const { rest, calls } = client([json({}, 429, { 'retry-after': '600' })]);
    await expect(rest.get(['whoami'])).rejects.toMatchObject({ code: 'RATE_LIMITED', retryAfterMs: 600_000 });
    expect(calls).toHaveLength(1);
  });

  it('does not retry a rejected token or reveal it', async () => {
    const { rest, calls } = client([json({ message: 'secret-token' }, 401)]);
    const error = await rest.get(['whoami']).catch((e: unknown) => e as Error);
    expect(error).toMatchObject({ code: 'UNAUTHORIZED', retryable: false });
    expect(JSON.stringify(error) + String(error)).not.toContain('secret-token');
    expect(calls).toHaveLength(1);
  });

  it('refuses a non-https endpoint', () => {
    expect(() => new CodaRestClient({ token: 't', baseUrl: 'http://example.test' })).toThrow(/https/);
  });
});
