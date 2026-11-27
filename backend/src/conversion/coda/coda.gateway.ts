import type {
  CodaAccessResult,
  CodaConnectionTestResult,
  CodaConnectionType,
  CodaCredentialReference,
  CodaDocumentMetadata,
  CodaDocumentReference,
  CodaGateway,
  CodaProviderPreference,
  CredentialProvider,
} from '../../contracts/coda.js';
import { parseCodaDocumentUrl } from './document-url.js';
import { CodaError } from './errors.js';
import { CodaMcpClient, openMcpSession, readJsonResult } from './mcp/mcp-client.js';
import type { McpSession } from './mcp/mcp-client.js';
import { CodaRestClient } from './rest/rest-client.js';

export interface CodaGatewayDependencies {
  credentials?: CredentialProvider;
  apiUrl?: string;
  mcpUrl?: string;
  fetch?: typeof fetch;
  openMcpSession?: (token: string, endpoint?: string) => Promise<McpSession>;
}

interface RestDoc {
  id: string;
  name: string;
  browserLink: string;
  ownerName?: string;
  createdAt?: string;
  updatedAt?: string;
}

interface ResolvedLink {
  resource?: { href?: string };
}

export class DefaultCodaGateway implements CodaGateway {
  constructor(private readonly deps: CodaGatewayDependencies = {}) {}

  parseDocumentUrl(url: string): CodaDocumentReference {
    return parseCodaDocumentUrl(url);
  }

  async testConnection(
    connectionType: CodaConnectionType,
    credential: CodaCredentialReference,
  ): Promise<CodaConnectionTestResult> {
    try {
      if (credential.kind !== 'anonymous' && credential.connectionType !== connectionType) {
        throw new CodaError('NOT_SUPPORTED', 'The credential type does not match the connection type.');
      }
      const token = await this.token(credential);
      if (connectionType === 'REST') {
        const user = await this.rest(token).get<{ name?: string }>(['whoami']);
        return { valid: true, accountName: user.name };
      }
      const name = await this.withMcp(token, async (client) => {
        const result = readJsonResult(await client.call('whoami', {}));
        return typeof result?.name === 'string' ? result.name : undefined;
      });
      return { valid: true, accountName: name };
    } catch (error) {
      // A temporary failure must not be recorded as an invalid token.
      if (error instanceof CodaError && !error.retryable) {
        return { valid: false, errorCode: error.code };
      }
      throw error;
    }
  }

  async checkAccess(
    reference: CodaDocumentReference,
    credential: CodaCredentialReference,
    providerPreference: CodaProviderPreference,
  ): Promise<CodaAccessResult> {
    if (credential.kind === 'anonymous') {
      return {
        accessible: false,
        authenticationRequired: true,
        reason: 'Coda documents no anonymous API access. Add a REST or MCP token.',
      };
    }
    try {
      this.assertProvider(credential.connectionType, providerPreference);
      const token = await this.token(credential);
      if (credential.connectionType === 'REST') {
        await this.readRestDoc(this.rest(token), reference);
      } else {
        await this.withMcp(token, (client) =>
          client.call('document_outline', {
            uri: `coda://docs/${reference.documentId}`,
            pageLimit: 1,
            pageOffset: 0,
          }),
        );
      }
      return { accessible: true, authenticationRequired: false };
    } catch (error) {
      if (!(error instanceof CodaError) || error.retryable) throw error;
      return {
        accessible: false,
        authenticationRequired: error.code === 'UNAUTHORIZED' || error.code === 'AUTH_REQUIRED',
        reason: error.message,
      };
    }
  }

  async getDocumentMetadata(
    reference: CodaDocumentReference,
    credential: CodaCredentialReference,
    providerPreference: CodaProviderPreference,
  ): Promise<CodaDocumentMetadata> {
    if (credential.kind === 'anonymous') {
      throw new CodaError('AUTH_REQUIRED', 'A Coda token is required.');
    }
    this.assertProvider(credential.connectionType, providerPreference);
    if (credential.connectionType === 'MCP') {
      throw new CodaError(
        'NOT_SUPPORTED',
        'Reading metadata through MCP is not available yet: its response format has not been verified. Use a REST token.',
      );
    }
    const doc = await this.readRestDoc(this.rest(await this.token(credential)), reference);
    return {
      documentId: doc.id,
      title: doc.name,
      url: doc.browserLink,
      ownerName: doc.ownerName,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
      provider: 'REST',
    };
  }

  private async readRestDoc(client: CodaRestClient, reference: CodaDocumentReference): Promise<RestDoc> {
    try {
      return await client.get<RestDoc>(['docs', reference.documentId]);
    } catch (error) {
      if (!(error instanceof CodaError) || error.code !== 'NOT_FOUND') throw error;
      // The ID parsed from the URL may be wrong; ask Coda what the link means.
      const resolved = await client.get<ResolvedLink>(['resolveBrowserLink'], { url: reference.canonicalUrl });
      const id = /\/docs\/([^/?#]+)/.exec(resolved.resource?.href ?? '')?.[1];
      if (!id || id === reference.documentId) throw error;
      return client.get<RestDoc>(['docs', id]);
    }
  }

  private assertProvider(type: CodaConnectionType, preference: CodaProviderPreference): void {
    if (preference !== 'AUTO' && preference !== type) {
      throw new CodaError('NOT_SUPPORTED', `The ${preference} provider needs a ${preference} connection.`);
    }
  }

  private async token(credential: CodaCredentialReference): Promise<string> {
    if (credential.kind === 'inline') return credential.token;
    if (credential.kind === 'saved') {
      if (!this.deps.credentials) {
        throw new CodaError('NOT_SUPPORTED', 'Saved connections are not available: no CredentialProvider is registered.');
      }
      const token = await this.deps.credentials.getToken(credential);
      if (token) return token;
    }
    throw new CodaError('AUTH_REQUIRED', 'No Coda token is available for this connection.');
  }

  private rest(token: string): CodaRestClient {
    return new CodaRestClient({ token, baseUrl: this.deps.apiUrl, fetch: this.deps.fetch });
  }

  private async withMcp<T>(token: string, use: (client: CodaMcpClient) => Promise<T>): Promise<T> {
    const session = await (this.deps.openMcpSession ?? openMcpSession)(token, this.deps.mcpUrl);
    const client = await CodaMcpClient.create(session);
    try {
      return await use(client);
    } finally {
      await client.close().catch(() => undefined);
    }
  }
}
