import { Readable } from 'node:stream';
import type {
  SaveFileOptions,
  StorageService,
  StoredFile,
} from '../../src/contracts/storage.js';

interface InMemoryFile {
  data: Buffer;
  contentType?: string;
}

export class FakeStorageService implements StorageService {
  private readonly files = new Map<string, InMemoryFile>();

  async saveFile(
    key: string,
    data: Buffer | Uint8Array | Readable,
    options: SaveFileOptions = {},
  ): Promise<StoredFile> {
    if (!options.overwrite && this.files.has(key)) {
      throw new Error(`File already exists: ${key}`);
    }

    const buffer = await this.toBuffer(data);
    this.files.set(key, { data: buffer, contentType: options.contentType });
    return {
      key,
      size: buffer.byteLength,
      contentType: options.contentType,
    };
  }

  async readFile(key: string): Promise<Buffer> {
    return Buffer.from(this.getFile(key).data);
  }

  async deleteFile(key: string): Promise<void> {
    this.files.delete(key);
  }

  async fileExists(key: string): Promise<boolean> {
    return this.files.has(key);
  }

  async getFileSize(key: string): Promise<number> {
    return this.getFile(key).data.byteLength;
  }

  async getFileStream(key: string): Promise<Readable> {
    return Readable.from([await this.readFile(key)]);
  }

  private getFile(key: string): InMemoryFile {
    const file = this.files.get(key);
    if (!file) {
      throw new Error(`File not found: ${key}`);
    }
    return file;
  }

  private async toBuffer(
    data: Buffer | Uint8Array | Readable,
  ): Promise<Buffer> {
    if (Buffer.isBuffer(data) || data instanceof Uint8Array) {
      return Buffer.from(data);
    }

    const chunks: Buffer[] = [];
    for await (const chunk of data) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }
}
