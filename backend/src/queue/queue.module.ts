import { Module } from '@nestjs/common';
import { FileCleanupHandler } from '../cleanup/file-cleanup.handler.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { BullMqQueueTransport } from './bullmq-queue-transport.js';
import { DatabaseQueueService } from './database-queue.service.js';

@Module({
  imports: [PrismaModule, StorageModule],
  providers: [DatabaseQueueService, BullMqQueueTransport, FileCleanupHandler],
  exports: [DatabaseQueueService, BullMqQueueTransport, FileCleanupHandler],
})
export class QueueModule {}
