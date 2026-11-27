import { Logger, Module } from '@nestjs/common';
import type { DynamicModule, Provider } from '@nestjs/common';
import { CODA_GATEWAY, CREDENTIAL_PROVIDER } from '../contracts/coda.js';
import type { CredentialProvider } from '../contracts/coda.js';
import { JOB_HANDLER_REGISTRY } from '../contracts/jobs.js';
import { STORAGE_SERVICE } from '../contracts/storage.js';
import type { StorageService } from '../contracts/storage.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DefaultCodaGateway } from './coda/coda.gateway.js';
import { createExtractionHandlers, createRegistry } from './extraction/registry.js';
import { safeDownload } from './net/safe-fetch.js';
import { createPdfHandlers } from './pdf/pdf.handlers.js';
import { PlaywrightPdfRenderer } from './pdf/renderer.js';

export interface ConversionModuleOptions {
  providers?: Provider[];
  exports?: Array<string | symbol>;
}

const codaGatewayProvider: Provider = {
  provide: CODA_GATEWAY,
  // Optional until the platform registers a global CredentialProvider. Without
  // it, saved connections fail with a clear error.
  inject: [{ token: CREDENTIAL_PROVIDER, optional: true }],
  useFactory: (credentials?: CredentialProvider) =>
    new DefaultCodaGateway({
      credentials,
      apiUrl: process.env.CODA_API_URL || undefined,
      mcpUrl: process.env.CODA_MCP_URL || undefined,
    }),
};

const DEFAULT_MAX_ASSET_BYTES = 50 * 1024 * 1024;

const jobHandlerRegistryProvider: Provider = {
  provide: JOB_HANDLER_REGISTRY,
  inject: [
    PrismaService,
    { token: STORAGE_SERVICE, optional: true },
    { token: CREDENTIAL_PROVIDER, optional: true },
  ],
  useFactory: (prisma: PrismaService, storage?: StorageService, credentials?: CredentialProvider) => {
    if (!storage || !credentials) {
      new Logger('ConversionModule').warn(
        'No job handlers registered: StorageService and CredentialProvider must be global providers.',
      );
      return createRegistry([]);
    }
    const maxAssetBytes = Number(process.env.MAX_ASSET_BYTES);
    const renderTimeoutMs = Number(process.env.PDF_RENDER_TIMEOUT_MS);
    return createRegistry([
      ...createExtractionHandlers({
        prisma,
        storage,
        credentials,
        apiUrl: process.env.CODA_API_URL || undefined,
        download: safeDownload,
        maxAssetBytes: maxAssetBytes > 0 ? maxAssetBytes : DEFAULT_MAX_ASSET_BYTES,
      }),
      // The browser starts only when a PDF job runs, never in the API process.
      ...createPdfHandlers({
        prisma,
        storage,
        createRenderer: () =>
          new PlaywrightPdfRenderer({ timeoutMs: renderTimeoutMs > 0 ? renderTimeoutMs : undefined }),
      }),
    ]);
  },
};

@Module({})
export class ConversionModule {
  static register(options: ConversionModuleOptions = {}): DynamicModule {
    return {
      module: ConversionModule,
      providers: [codaGatewayProvider, jobHandlerRegistryProvider, ...(options.providers ?? [])],
      exports: [CODA_GATEWAY, JOB_HANDLER_REGISTRY, ...(options.exports ?? [])],
    };
  }
}
