import { Module } from '@nestjs/common';
import { ConversionModule } from './conversion/conversion.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { StorageModule } from './storage/storage.module.js';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { CredentialsModule } from './security/credentials.module.js';

@Module({
  imports: [
    PrismaModule,
    StorageModule,
    CredentialsModule,
    ConversionModule.register(),
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
