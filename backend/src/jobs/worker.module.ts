import { Module } from '@nestjs/common';
import { ConversionModule } from '../conversion/conversion.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { CredentialsModule } from '../security/credentials.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { QueueModule } from '../queue/queue.module.js';
import { QueueWorkerService } from '../queue/queue-worker.service.js';

@Module({
  imports: [
    PrismaModule,
    StorageModule,
    CredentialsModule,
    QueueModule,
    ConversionModule.register(),
  ],
  providers: [QueueWorkerService],
})
export class WorkerModule {}
