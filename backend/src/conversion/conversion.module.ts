import { Module } from '@nestjs/common';
import type { DynamicModule, Provider } from '@nestjs/common';
import { CODA_GATEWAY, CREDENTIAL_PROVIDER } from '../contracts/coda.js';
import type { CredentialProvider } from '../contracts/coda.js';
import { DefaultCodaGateway } from './coda/coda.gateway.js';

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

@Module({})
export class ConversionModule {
  static register(options: ConversionModuleOptions = {}): DynamicModule {
    return {
      module: ConversionModule,
      providers: [codaGatewayProvider, ...(options.providers ?? [])],
      exports: [CODA_GATEWAY, ...(options.exports ?? [])],
    };
  }
}
