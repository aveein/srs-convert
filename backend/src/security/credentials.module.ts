import { Global, Module } from '@nestjs/common';
import { CREDENTIAL_PROVIDER } from '../contracts/coda.js';
import { DatabaseCredentialProvider } from '../connections/database-credential-provider.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { CredentialEncryptionService } from './credential-encryption.service.js';

@Global()
@Module({
  imports: [PrismaModule],
  providers: [
    CredentialEncryptionService,
    DatabaseCredentialProvider,
    {
      provide: CREDENTIAL_PROVIDER,
      useExisting: DatabaseCredentialProvider,
    },
  ],
  exports: [CREDENTIAL_PROVIDER, CredentialEncryptionService],
})
export class CredentialsModule {}
