import type { JobHandler, JobHandlerRegistry, JobType } from '../../contracts/jobs.js';
import { AttachmentHandler, ImageHandler } from './asset.handlers.js';
import type { ExtractionDependencies } from './context.js';
import { DiscoveryHandler } from './discovery.handler.js';
import { PageHandler } from './page.handler.js';
import { TableHandler } from './table.handler.js';

export function createExtractionHandlers(deps: ExtractionDependencies): JobHandler[] {
  return [
    new DiscoveryHandler(deps),
    new PageHandler(deps),
    new TableHandler(deps),
    new ImageHandler(deps),
    new AttachmentHandler(deps),
  ] as unknown as JobHandler[];
}

export function createRegistry(handlers: JobHandler[]): JobHandlerRegistry {
  const byType = new Map<JobType, JobHandler>(handlers.map((handler) => [handler.type, handler]));
  return { getHandler: (type) => byType.get(type) };
}
