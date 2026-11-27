import { DefaultCodaGateway } from '../../src/conversion/coda/coda.gateway.js';
import { CodaMcpClient } from '../../src/conversion/coda/mcp/mcp-client.js';
import type { McpSession } from '../../src/conversion/coda/mcp/mcp-client.js';
import { REQUIRED_MCP_TOOLS } from '../../src/conversion/coda/mcp/tool-policy.js';
import type { ToolDescription } from '../../src/conversion/coda/mcp/tool-policy.js';
import { FakeCredentialProvider } from '../fakes/credential-provider.fake.js';

// Built from our own requirements. This is not a recording of the real server.
const compatibleTools = (): ToolDescription[] =>
  Object.entries(REQUIRED_MCP_TOOLS).map(([name, parameters]) => ({
    name,
    inputSchema: { properties: Object.fromEntries((parameters ?? []).map((p) => [p, {}])) },
  }));

function session(tools = compatibleTools()) {
  const called: string[] = [];
  const state = { closed: false };
  const value: McpSession = {
    listTools: async () => ({ tools }),
    callTool: async ({ name }) => {
      called.push(name);
      // Same envelope as the live server, with made-up values.
      return { content: [{ type: 'text', text: '{"toolName":"whoami","result":{"name":"Test User"}}' }] };
    },
    close: async () => void (state.closed = true),
  };
  return { value, called, state };
}

describe('CodaMcpClient', () => {
  it.each(['document_delete', 'page_update', 'table_rows_manage', 'allow_locked_page_edits', 'unknown'])(
    'blocks %s before any request',
    async (name) => {
      const fake = session();
      const client = await CodaMcpClient.create(fake.value);
      await expect(client.call(name as never, {})).rejects.toMatchObject({ code: 'DISALLOWED_OPERATION' });
      expect(fake.called).toEqual([]);
    },
  );

  it('reports the weekly quota once, without retrying or repeating server text', async () => {
    const fake = session();
    let calls = 0;
    fake.value.callTool = async () => {
      calls += 1;
      const text = "You've reached your weekly limit of 30 MCP requests. https://example.test/private";
      return { isError: true, content: [{ type: 'text', text }] };
    };
    const client = await CodaMcpClient.create(fake.value);
    const error = await client.call('whoami', {}).catch((e: unknown) => e as Error);
    expect(error).toMatchObject({ code: 'QUOTA_EXCEEDED', retryable: false });
    expect(String(error)).not.toContain('example.test');
    expect(calls).toBe(1);
  });

  it('fails and closes when a required tool is missing or changed', async () => {
    const tools = compatibleTools().filter((tool) => tool.name !== 'content_read');
    tools[0].inputSchema.required = ['newParameter'];
    const fake = session(tools);
    await expect(CodaMcpClient.create(fake.value)).rejects.toThrow(
      /whoami now requires newParameter; missing tool content_read/,
    );
    expect(fake.state.closed).toBe(true);
  });
});

describe('DefaultCodaGateway', () => {
  const reference = { documentId: 'wrongId1', canonicalUrl: 'https://coda.io/d/N_dwrongId1' };
  const inline = { kind: 'inline', token: 't', connectionType: 'REST' } as const;

  it('requires authentication for anonymous access without calling Coda', async () => {
    const gateway = new DefaultCodaGateway({
      fetch: async () => {
        throw new Error('must not be called');
      },
    });
    await expect(gateway.checkAccess(reference, { kind: 'anonymous' }, 'AUTO')).resolves.toMatchObject({
      accessible: false,
      authenticationRequired: true,
    });
  });

  it('uses a saved token to test an MCP connection', async () => {
    const credentials = new FakeCredentialProvider();
    credentials.setSavedToken('c1', 'u1', 'saved');
    const tokens: string[] = [];
    const fake = session();
    const gateway = new DefaultCodaGateway({
      credentials,
      openMcpSession: async (token) => {
        tokens.push(token);
        return fake.value;
      },
    });
    await expect(
      gateway.testConnection('MCP', { kind: 'saved', connectionId: 'c1', userId: 'u1', connectionType: 'MCP' }),
    ).resolves.toEqual({ valid: true, accountName: 'Test User' });
    expect(tokens).toEqual(['saved']);
    expect(fake.state.closed).toBe(true);
  });

  it('confirms the document ID with Coda when the parsed ID is not found', async () => {
    const gateway = new DefaultCodaGateway({
      fetch: async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/docs/wrongId1')) return new Response('{}', { status: 404 });
        if (url.pathname.endsWith('/resolveBrowserLink')) {
          return Response.json({ resource: { href: 'https://docs.superhuman.com/apis/v1/docs/rightId2' } });
        }
        return Response.json({ id: 'rightId2', name: 'Title', browserLink: 'https://coda.io/d/_drightId2' });
      },
    });
    await expect(gateway.getDocumentMetadata(reference, inline, 'AUTO')).resolves.toMatchObject({
      documentId: 'rightId2',
      title: 'Title',
      provider: 'REST',
    });
  });

  it('does not report a temporary outage as an invalid token', async () => {
    vi.useFakeTimers();
    const gateway = new DefaultCodaGateway({ fetch: async () => new Response('', { status: 503 }) });
    const result = expect(gateway.testConnection('REST', inline)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    await vi.runAllTimersAsync();
    await result;
    vi.useRealTimers();
  });

  it('rejects a provider that does not match the credential', async () => {
    await expect(new DefaultCodaGateway().checkAccess(reference, inline, 'MCP')).resolves.toMatchObject({
      accessible: false,
    });
  });
});
