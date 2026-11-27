export const CODA_CONNECTION_TYPES = ['REST', 'MCP'] as const;
export type CodaConnectionType = (typeof CODA_CONNECTION_TYPES)[number];

export const CODA_PROVIDER_PREFERENCES = ['AUTO', 'REST', 'MCP'] as const;
export type CodaProviderPreference =
  (typeof CODA_PROVIDER_PREFERENCES)[number];
export type CodaProvider = Exclude<CodaProviderPreference, 'AUTO'>;

export const CREDENTIAL_PROVIDER = Symbol.for(
  'coda-pdf.CredentialProvider',
);
export const CODA_GATEWAY = Symbol.for('coda-pdf.CodaGateway');

export type CodaCredentialReference =
  | {
      kind: 'saved';
      connectionId: string;
      userId: string;
      connectionType: CodaConnectionType;
    }
  | {
      kind: 'inline';
      token: string;
      connectionType: CodaConnectionType;
    }
  | {
      kind: 'anonymous';
    };

export interface CredentialProvider {
  getToken(reference: CodaCredentialReference): Promise<string | undefined>;
}

export interface CodaDocumentReference {
  documentId: string;
  canonicalUrl: string;
}

export interface CodaConnectionTestResult {
  valid: boolean;
  accountName?: string;
  errorCode?: string;
}

export interface CodaAccessResult {
  accessible: boolean;
  authenticationRequired: boolean;
  reason?: string;
}

export interface CodaDocumentMetadata {
  documentId: string;
  title: string;
  url: string;
  ownerName?: string;
  createdAt?: string;
  updatedAt?: string;
  provider: CodaProvider;
}

export interface CodaGateway {
  parseDocumentUrl(url: string): CodaDocumentReference;
  testConnection(
    connectionType: CodaConnectionType,
    credential: CodaCredentialReference,
  ): Promise<CodaConnectionTestResult>;
  checkAccess(
    reference: CodaDocumentReference,
    credential: CodaCredentialReference,
    providerPreference: CodaProviderPreference,
  ): Promise<CodaAccessResult>;
  getDocumentMetadata(
    reference: CodaDocumentReference,
    credential: CodaCredentialReference,
    providerPreference: CodaProviderPreference,
  ): Promise<CodaDocumentMetadata>;
}
