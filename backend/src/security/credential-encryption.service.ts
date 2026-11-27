import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';

const ENCRYPTION_VERSION = 'v1';
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

@Injectable()
export class CredentialEncryptionService {
  encrypt(plaintext: string): string {
    if (!plaintext) {
      throw new Error('Credential cannot be empty');
    }

    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv('aes-256-gcm', this.getKey(), iv);
    const ciphertext = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);

    return [
      ENCRYPTION_VERSION,
      iv.toString('hex'),
      cipher.getAuthTag().toString('hex'),
      ciphertext.toString('hex'),
    ].join(':');
  }

  decrypt(value: string): string {
    const [version, ivHex, tagHex, ciphertextHex, ...extra] = value.split(':');
    if (
      version !== ENCRYPTION_VERSION ||
      !this.isHex(ivHex, IV_LENGTH * 2) ||
      !this.isHex(tagHex, AUTH_TAG_LENGTH * 2) ||
      !this.isHex(ciphertextHex) ||
      extra.length > 0
    ) {
      throw new Error('Encrypted credential has an invalid format');
    }

    try {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        this.getKey(),
        Buffer.from(ivHex, 'hex'),
      );
      decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
      return Buffer.concat([
        decipher.update(Buffer.from(ciphertextHex, 'hex')),
        decipher.final(),
      ]).toString('utf8');
    } catch (error) {
      throw new Error('Unable to decrypt credential', { cause: error });
    }
  }

  private getKey(): Buffer {
    const value = process.env.CREDENTIALS_ENCRYPTION_KEY;
    if (!value || !/^[\da-f]{64}$/i.test(value)) {
      throw new Error(
        'CREDENTIALS_ENCRYPTION_KEY must be a 32-byte hexadecimal value',
      );
    }
    return Buffer.from(value, 'hex');
  }

  private isHex(value: string | undefined, length?: number): value is string {
    return (
      value !== undefined &&
      /^[\da-f]*$/i.test(value) &&
      value.length % 2 === 0 &&
      (length === undefined || value.length === length)
    );
  }
}
