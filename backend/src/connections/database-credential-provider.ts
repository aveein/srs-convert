import { Injectable } from '@nestjs/common';
import type {
  CodaCredentialReference,
  CredentialProvider,
} from '../contracts/coda.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CredentialEncryptionService } from '../security/credential-encryption.service.js';

@Injectable()
export class DatabaseCredentialProvider implements CredentialProvider {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: CredentialEncryptionService,
  ) {}

  async getToken(
    reference: CodaCredentialReference,
  ): Promise<string | undefined> {
    if (reference.kind === 'anonymous') {
      return undefined;
    }
    if (reference.kind === 'inline') {
      return reference.token;
    }

    const connection = await this.prisma.codaConnection.findFirst({
      where: {
        id: reference.connectionId,
        userId: reference.userId,
        connectionType: reference.connectionType,
        status: 'ACTIVE',
      },
      select: { encryptedToken: true },
    });
    if (!connection) {
      throw new Error('Saved Coda connection is unavailable');
    }

    return this.encryption.decrypt(connection.encryptedToken);
  }
}
