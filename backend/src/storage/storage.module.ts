import { Global, Module } from '@nestjs/common';
import { STORAGE_SERVICE } from '../contracts/storage.js';
import { LocalStorageService } from './local-storage.service.js';
import { resolveStorageRoot, STORAGE_ROOT_PATH } from './storage-root.js';

@Global()
@Module({
  providers: [
    {
      provide: STORAGE_ROOT_PATH,
      useFactory: () => resolveStorageRoot(),
    },
    LocalStorageService,
    {
      provide: STORAGE_SERVICE,
      useExisting: LocalStorageService,
    },
  ],
  exports: [STORAGE_ROOT_PATH, STORAGE_SERVICE, LocalStorageService],
})
export class StorageModule {}
