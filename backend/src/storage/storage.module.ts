import { Module } from '@nestjs/common';
import { resolveStorageRoot, STORAGE_ROOT_PATH } from './storage-root.js';

@Module({
  providers: [
    {
      provide: STORAGE_ROOT_PATH,
      useFactory: () => resolveStorageRoot(),
    },
  ],
  exports: [STORAGE_ROOT_PATH],
})
export class StorageModule {}
