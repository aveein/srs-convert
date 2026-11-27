import { CredentialEncryptionService } from '../../src/security/credential-encryption.service.js';

describe('CredentialEncryptionService', () => {
  const encryption = new CredentialEncryptionService();
  const key = 'a'.repeat(64);

  beforeEach(() => {
    vi.stubEnv('CREDENTIALS_ENCRYPTION_KEY', key);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('encrypts credentials with authenticated encryption and decrypts them', () => {
    const token = 'private-coda-token';
    const encrypted = encryption.encrypt(token);

    expect(encrypted).not.toContain(token);
    expect(encryption.decrypt(encrypted)).toBe(token);
  });

  it('rejects invalid key configuration and altered ciphertext', () => {
    vi.stubEnv('CREDENTIALS_ENCRYPTION_KEY', 'not-a-key');
    expect(() => encryption.encrypt('token')).toThrow(
      'CREDENTIALS_ENCRYPTION_KEY must be a 32-byte hexadecimal value',
    );

    vi.stubEnv('CREDENTIALS_ENCRYPTION_KEY', key);
    const encrypted = encryption.encrypt('token').split(':');
    const tag = encrypted[2] ?? '';
    encrypted[2] = `${tag.startsWith('0') ? '1' : '0'}${tag.slice(1)}`;
    expect(() => encryption.decrypt(encrypted.join(':'))).toThrow(
      'Unable to decrypt credential',
    );
  });
});
