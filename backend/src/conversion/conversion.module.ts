import { Module } from '@nestjs/common';
import type { DynamicModule, Provider } from '@nestjs/common';

export interface ConversionModuleOptions {
  providers?: Provider[];
  exports?: Array<string | symbol>;
}

@Module({})
export class ConversionModule {
  static register(options: ConversionModuleOptions = {}): DynamicModule {
    return {
      module: ConversionModule,
      providers: options.providers ?? [],
      exports: options.exports ?? [],
    };
  }
}
