import type {
  CodaCredentialReference,
  CredentialProvider,
} from '../../src/contracts/coda.js';

export class FakeCredentialProvider implements CredentialProvider {
  private readonly savedTokens = new Map<string, string>();

  setSavedToken(connectionId: string, userId: string, token: string): void {
    this.savedTokens.set(`${userId}:${connectionId}`, token);
  }

  async getToken(
    reference: CodaCredentialReference,
  ): Promise<string | undefined> {
    if (reference.kind === 'anonymous') {
      return undefined;
    }
    if (reference.kind === 'inline') {
      return reference.token;
    }
    return this.savedTokens.get(`${reference.userId}:${reference.connectionId}`);
  }
}
