import { Module } from '@nestjs/common';
import { ConversionModule } from '../conversion/conversion.module.js';
import { QueueModule } from '../queue/queue.module.js';
import { ConnectionsController } from './connections.controller.js';
import { ConnectionsService } from './connections.service.js';
import { DashboardController, DashboardService } from './dashboard.controller.js';
import { DocumentsController } from './documents.controller.js';
import { DocumentsService } from './documents.service.js';
import { ExportsController } from './exports.controller.js';
import { ExportsService } from './exports.service.js';
import { JobsController } from './jobs.controller.js';
import { JobsService } from './jobs.service.js';

@Module({
  imports: [QueueModule, ConversionModule.register()],
  controllers: [
    ConnectionsController,
    DashboardController,
    DocumentsController,
    JobsController,
    ExportsController,
  ],
  providers: [
    ConnectionsService,
    DashboardService,
    DocumentsService,
    JobsService,
    ExportsService,
  ],
})
export class ApiModule {}
