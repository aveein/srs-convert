import { Module } from '@nestjs/common';
import { ConversionModule } from '../conversion/conversion.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { CredentialsModule } from '../security/credentials.module.js';
import { StorageModule } from '../storage/storage.module.js';

@Module({
  imports: [
    PrismaModule,
    StorageModule,
    CredentialsModule,
    ConversionModule.register(),
  ],
})
export class WorkerModule {}
