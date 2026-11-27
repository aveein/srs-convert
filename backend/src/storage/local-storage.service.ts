import { constants } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import {
  link,
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rename,
  unlink,
} from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Inject, Injectable } from '@nestjs/common';
import type {
  SaveFileOptions,
  StorageService,
  StoredFile,
} from '../contracts/storage.js';
import { STORAGE_ROOT_PATH } from './storage-root.js';

const NO_FOLLOW = constants.O_NOFOLLOW;

@Injectable()
export class LocalStorageService implements StorageService {
  private rootPromise?: Promise<string>;

  constructor(
    @Inject(STORAGE_ROOT_PATH) private readonly configuredRoot: string,
  ) {}

  async saveFile(
    key: string,
    data: Buffer | Uint8Array | Readable,
    options: SaveFileOptions = {},
  ): Promise<StoredFile> {
    const path = await this.resolvePath(key, true);
    if (!path) {
      throw new Error('Unable to resolve storage path');
    }

    const temporaryPath = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`);
    const existing = await this.lstatIfExists(path);
    if (existing?.isSymbolicLink()) {
      throw new Error(`Storage path cannot be a symbolic link: ${key}`);
    }
    if (existing && !options.overwrite) {
      throw new Error(`File already exists: ${key}`);
    }
    if (existing && !existing.isFile()) {
      throw new Error(`Storage path is not a regular file: ${key}`);
    }

    try {
      await this.writeTemporaryFile(temporaryPath, data);
      if (options.overwrite) {
        await rename(temporaryPath, path);
      } else {
        await link(temporaryPath, path);
        await unlink(temporaryPath);
      }
    } catch (error) {
      await this.unlinkIfExists(temporaryPath);
      throw error;
    }

    const saved = await this.lstatIfExists(path);
    if (!saved?.isFile() || saved.isSymbolicLink()) {
      throw new Error(`Saved storage path is not a regular file: ${key}`);
    }

    return {
      key,
      size: saved.size,
      contentType: options.contentType,
    };
  }

  async readFile(key: string): Promise<Buffer> {
    const handle = await this.openFile(key);
    try {
      return await handle.readFile();
    } finally {
      await handle.close();
    }
  }

  async deleteFile(key: string): Promise<void> {
    const path = await this.resolvePath(key);
    if (!path) {
      return;
    }

    const stat = await this.lstatIfExists(path);
    if (!stat) {
      return;
    }
    if (stat.isSymbolicLink()) {
      throw new Error(`Storage path cannot be a symbolic link: ${key}`);
    }

    await unlink(path);
  }

  async fileExists(key: string): Promise<boolean> {
    const path = await this.resolvePath(key);
    if (!path) {
      return false;
    }

    const stat = await this.lstatIfExists(path);
    if (!stat) {
      return false;
    }
    if (stat.isSymbolicLink()) {
      throw new Error(`Storage path cannot be a symbolic link: ${key}`);
    }
    return stat.isFile();
  }

  async getFileSize(key: string): Promise<number> {
    const handle = await this.openFile(key);
    try {
      return (await handle.stat()).size;
    } finally {
      await handle.close();
    }
  }

  async getFileStream(key: string): Promise<Readable> {
    const handle = await this.openFile(key);
    return handle.createReadStream({ autoClose: true });
  }

  async cleanupTemporaryFiles(
    olderThan: Date,
    signal?: AbortSignal,
  ): Promise<number> {
    if (!Number.isFinite(olderThan.getTime())) {
      throw new Error('Temporary file cutoff must be a valid date');
    }

    const root = await this.getRoot();
    let deleted = 0;
    const visit = async (directory: string): Promise<void> => {
      await this.assertDirectory(directory, 'temporary file cleanup');
      const entries = await readdir(directory, { withFileTypes: true });
      for (const entry of entries) {
        if (signal?.aborted) {
          throw signal.reason ?? new Error('Temporary file cleanup was cancelled');
        }

        const path = join(directory, entry.name);
        const stat = await this.lstatIfExists(path);
        if (!stat) {
          continue;
        }
        if (stat.isSymbolicLink()) {
          throw new Error('Storage path contains a symbolic link');
        }
        if (stat.isDirectory()) {
          await visit(path);
        } else if (
          stat.isFile() &&
          entry.name.endsWith('.tmp') &&
          stat.mtime < olderThan
        ) {
          await unlink(path);
          deleted += 1;
        }
      }
    };

    await visit(root);
    return deleted;
  }

  private async openFile(key: string) {
    const path = await this.resolvePath(key);
    if (!path) {
      throw new Error(`File not found: ${key}`);
    }

    let handle;
    try {
      handle = await open(path, constants.O_RDONLY | NO_FOLLOW);
    } catch (error) {
      if (this.isErrorCode(error, 'ENOENT')) {
        throw new Error(`File not found: ${key}`, { cause: error });
      }
      if (this.isErrorCode(error, 'ELOOP')) {
        throw new Error(`Storage path cannot be a symbolic link: ${key}`, {
          cause: error,
        });
      }
      throw error;
    }

    const stat = await handle.stat();
    if (!stat.isFile()) {
      await handle.close();
      throw new Error(`Storage path is not a regular file: ${key}`);
    }
    return handle;
  }

  private async resolvePath(
    key: string,
    createParents = false,
  ): Promise<string | null> {
    const segments = this.validateKey(key);
    const root = await this.getRoot();
    await this.assertDirectory(root, key);

    let directory = root;
    for (const segment of segments.slice(0, -1)) {
      const next = join(directory, segment);
      if (createParents) {
        try {
          await mkdir(next, { mode: 0o700 });
        } catch (error) {
          if (!this.isErrorCode(error, 'EEXIST')) {
            throw error;
          }
        }
      }

      try {
        await this.assertDirectory(next, key);
      } catch (error) {
        if (this.isErrorCode(error, 'ENOENT')) {
          return null;
        }
        throw error;
      }
      directory = next;
    }

    const path = join(directory, segments.at(-1)!);
    const relativePath = relative(root, path);
    if (
      !relativePath ||
      relativePath === '..' ||
      relativePath.startsWith(`..${sep}`) ||
      isAbsolute(relativePath)
    ) {
      throw new Error(`Invalid storage key: ${key}`);
    }
    return path;
  }

  private validateKey(key: string): string[] {
    if (
      !key ||
      key.includes('\0') ||
      key.includes('\\') ||
      isAbsolute(key)
    ) {
      throw new Error(`Invalid storage key: ${key}`);
    }

    const segments = key.split('/');
    if (
      segments.some(
        (segment) =>
          !segment || segment === '.' || segment === '..' || segment.includes(':'),
      )
    ) {
      throw new Error(`Invalid storage key: ${key}`);
    }
    return segments;
  }

  private async getRoot(): Promise<string> {
    if (!this.rootPromise) {
      this.rootPromise = this.initializeRoot().catch((error: unknown) => {
        this.rootPromise = undefined;
        throw error;
      });
    }
    return this.rootPromise;
  }

  private async initializeRoot(): Promise<string> {
    await mkdir(this.configuredRoot, { recursive: true, mode: 0o700 });
    const stat = await lstat(this.configuredRoot);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error('Storage root must be a real directory');
    }
    return realpath(this.configuredRoot);
  }

  private async assertDirectory(path: string, key: string): Promise<void> {
    const stat = await lstat(path);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error(`Storage path contains a symbolic link or non-directory: ${key}`);
    }
    if ((await realpath(path)) !== path) {
      throw new Error(`Storage path contains a symbolic link: ${key}`);
    }
  }

  private async writeTemporaryFile(
    path: string,
    data: Buffer | Uint8Array | Readable,
  ): Promise<void> {
    const input =
      data instanceof Uint8Array ? Readable.from([Buffer.from(data)]) : data;
    await pipeline(
      input,
      createWriteStream(path, {
        flags: 'wx',
        mode: 0o600,
      }),
    );

    const handle = await open(path, constants.O_RDWR | NO_FOLLOW);
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  private async lstatIfExists(path: string) {
    try {
      return await lstat(path);
    } catch (error) {
      if (this.isErrorCode(error, 'ENOENT')) {
        return null;
      }
      throw error;
    }
  }

  private async unlinkIfExists(path: string): Promise<void> {
    try {
      await unlink(path);
    } catch (error) {
      if (!this.isErrorCode(error, 'ENOENT')) {
        throw error;
      }
    }
  }

  private isErrorCode(error: unknown, code: string): boolean {
    return (
      error instanceof Error &&
      'code' in error &&
      error.code === code
    );
  }
}
