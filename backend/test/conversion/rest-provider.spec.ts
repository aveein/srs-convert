import { gzipSync } from 'node:zlib';
import { RestContentProvider } from '../../src/conversion/coda/rest/rest-content-provider.js';
import { CodaRestClient } from '../../src/conversion/coda/rest/rest-client.js';

function provider(file: Buffer) {
  const methods: string[] = [];
  const client = new CodaRestClient({
    token: 't',
    fetch: async (url, init) => {
      methods.push(`${init?.method} ${new URL(String(url)).pathname}`);
      return init?.method === 'POST'
        ? Response.json({ id: 'r1' }, { status: 202 })
        : Response.json({ status: 'complete', downloadLink: 'https://files.example/x' });
    },
  });
  const rest = new RestContentProvider(client, {
    sleep: async () => undefined,
    download: async () => ({ data: file }),
  });
  return { rest, methods };
}

describe('RestContentProvider.exportPageHtml', () => {
  it('requests one export, polls it and returns the HTML', async () => {
    const { rest, methods } = provider(Buffer.from('<body>ok</body>'));
    await expect(rest.exportPageHtml('doc', 'canvas-1')).resolves.toBe('<body>ok</body>');
    expect(methods).toEqual([
      'POST /apis/v1/docs/doc/pages/canvas-1/export',
      'GET /apis/v1/docs/doc/pages/canvas-1/export/r1',
    ]);
  });

  it.each([
    ['still compressed', gzipSync(Buffer.from('<body>ok</body>'))],
    ['not HTML', Buffer.from('Access denied')],
  ])('rejects a download that is %s', async (_name, file) => {
    await expect(provider(file).rest.exportPageHtml('doc', 'canvas-1')).rejects.toMatchObject({
      code: 'BAD_RESPONSE',
    });
  });

  it('refuses an ID that could change the request path', async () => {
    await expect(provider(Buffer.from('')).rest.exportPageHtml('doc', '../x')).rejects.toMatchObject({
      code: 'DISALLOWED_OPERATION',
    });
  });
});
