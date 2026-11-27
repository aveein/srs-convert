import type { Readable } from 'node:stream';

export const STORAGE_SERVICE = Symbol.for('coda-pdf.StorageService');

export interface SaveFileOptions {
  contentType?: string;
  overwrite?: boolean;
}

export interface StoredFile {
  key: string;
  size: number;
  contentType?: string;
}

export interface StorageService {
  saveFile(
    key: string,
    data: Buffer | Uint8Array | Readable,
    options?: SaveFileOptions,
  ): Promise<StoredFile>;
  readFile(key: string): Promise<Buffer>;
  deleteFile(key: string): Promise<void>;
  fileExists(key: string): Promise<boolean>;
  getFileSize(key: string): Promise<number>;
  getFileStream(key: string): Promise<Readable>;
}
