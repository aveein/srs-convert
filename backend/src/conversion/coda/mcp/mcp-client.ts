import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CodaError, codaErrorForStatus } from '../errors.js';
import { secureEndpoint } from '../rest/rest-client.js';
import { withRetry } from '../retry.js';
import type { RetryOptions } from '../retry.js';
import { assertAllowedTool, findToolIncompatibilities } from './tool-policy.js';
import type { ReadOnlyMcpTool, ToolDescription } from './tool-policy.js';

export const DEFAULT_CODA_MCP_URL = 'https://docs.superhuman.com/apis/mcp';

export interface McpToolResult {
  content?: unknown;
  structuredContent?: unknown;
  isError?: boolean;
}

/** The part of the SDK client this app uses; tests substitute it. */
export interface McpSession {
  listTools(params?: { cursor?: string }): Promise<{ tools: ToolDescription[]; nextCursor?: string }>;
  callTool(
    params: { name: string; arguments: Record<string, unknown> },
    signal?: AbortSignal,
  ): Promise<McpToolResult>;
  close(): Promise<void>;
}

function toCodaError(error: unknown): CodaError {
  if (error instanceof CodaError) return error;
  if (error instanceof UnauthorizedError) return codaErrorForStatus(401);
  if (error instanceof StreamableHTTPError && error.code !== undefined && error.code >= 400) {
    return codaErrorForStatus(error.code);
  }
  // SDK messages can include server response text, so they are not repeated.
  return new CodaError('UNAVAILABLE', 'The Coda MCP request failed.', { retryable: true });
}

export async function openMcpSession(token: string, endpoint = DEFAULT_CODA_MCP_URL): Promise<McpSession> {
  const client = new Client({ name: 'coda-pdf', version: '0.1.0' });
  const transport = new StreamableHTTPClientTransport(secureEndpoint(endpoint, 'CODA_MCP_URL'), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  try {
    await client.connect(transport);
  } catch (error) {
    throw toCodaError(error);
  }
  return {
    listTools: (params) => client.listTools(params),
    callTool: async (params, signal) =>
      (await client.callTool(params, undefined, { signal })) as McpToolResult,
    close: () => client.close(),
  };
}

export class CodaMcpClient {
  private constructor(
    private readonly session: McpSession,
    private readonly retry: Omit<RetryOptions, 'signal'>,
  ) {}

  /** Fails, and closes the session, if the server's tools are incompatible. */
  static async create(session: McpSession, retry: Omit<RetryOptions, 'signal'> = {}): Promise<CodaMcpClient> {
    try {
      const tools: ToolDescription[] = [];
      const seen = new Set<string>();
      let cursor: string | undefined;
      do {
        const page = await session.listTools(cursor ? { cursor } : undefined);
        tools.push(...page.tools);
        cursor = page.nextCursor;
        if (cursor && seen.has(cursor)) {
          throw new CodaError('BAD_RESPONSE', 'The MCP server repeated a tool list cursor.');
        }
        if (cursor) seen.add(cursor);
      } while (cursor);

      const problems = findToolIncompatibilities(tools);
      if (problems.length > 0) {
        throw new CodaError('INCOMPATIBLE_TOOLS', `The Coda MCP tools have changed: ${problems.join('; ')}.`);
      }
      return new CodaMcpClient(session, retry);
    } catch (error) {
      await session.close().catch(() => undefined);
      throw toCodaError(error);
    }
  }

  async call(name: ReadOnlyMcpTool, args: Record<string, unknown>, signal?: AbortSignal): Promise<McpToolResult> {
    // Checked at runtime too: types do not stop an untyped caller.
    assertAllowedTool(name);
    return withRetry(
      async () => {
        let result: McpToolResult;
        try {
          result = await this.session.callTool({ name, arguments: args }, signal);
        } catch (error) {
          if (signal?.aborted) throw new CodaError('CANCELLED', 'The request was cancelled.');
          throw toCodaError(error);
        }
        if (result.isError) {
          const limit = weeklyRequestLimit(result);
          if (limit !== undefined) {
            // Not retryable: backoff cannot outlast a weekly quota.
            throw new CodaError(
              'QUOTA_EXCEEDED',
              `Coda's weekly limit of ${limit} MCP requests has been reached for this account.`,
            );
          }
          // Other MCP tool errors have no documented classification.
          throw new CodaError('BAD_RESPONSE', `The Coda MCP tool "${name}" reported an error.`);
        }
        return result;
      },
      { ...this.retry, signal },
    );
  }

  close(): Promise<void> {
    return this.session.close();
  }
}

/** Matches the quota message observed on 2026-11-27. Only the number is kept. */
function weeklyRequestLimit(result: McpToolResult): number | undefined {
  const match = /weekly limit of (\d+) MCP requests/i.exec(JSON.stringify(result.content ?? ''));
  return match ? Number(match[1]) : undefined;
}

/** Reads a JSON object result. Returns undefined rather than guessing. */
export function readJsonResult(result: McpToolResult): Record<string, unknown> | undefined {
  const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
  if (isObject(result.structuredContent)) return result.structuredContent;
  if (!Array.isArray(result.content)) return undefined;
  for (const part of result.content) {
    if (!isObject(part) || part.type !== 'text' || typeof part.text !== 'string') continue;
    try {
      const parsed: unknown = JSON.parse(part.text);
      if (!isObject(parsed)) continue;
      // The live server wraps results as { toolName, result }.
      return typeof parsed.toolName === 'string' && isObject(parsed.result) ? parsed.result : parsed;
    } catch {
      continue;
    }
  }
  return undefined;
}
