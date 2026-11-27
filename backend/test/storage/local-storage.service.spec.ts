import {
  mkdtemp,
  mkdir,
  readFile,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { LocalStorageService } from '../../src/storage/local-storage.service.js';

describe('LocalStorageService', () => {
  let temporaryRoot: string;
  let storageRoot: string;
  let outsideRoot: string;
  let storage: LocalStorageService;

  beforeEach(async () => {
    temporaryRoot = await mkdtemp(join(tmpdir(), 'coda-pdf-storage-'));
    storageRoot = join(temporaryRoot, 'storage');
    outsideRoot = join(temporaryRoot, 'outside');
    await mkdir(outsideRoot);
    storage = new LocalStorageService(storageRoot);
  });

  afterEach(async () => {
    await rm(temporaryRoot, { recursive: true, force: true });
  });

  it('persists files and supports buffer, stream, size and deletion operations', async () => {
    const saved = await storage.saveFile('documents/doc-1/content.txt', Buffer.from('hello'), {
      contentType: 'text/plain',
    });

    expect(saved).toEqual({
      key: 'documents/doc-1/content.txt',
      size: 5,
      contentType: 'text/plain',
    });
    expect(await storage.readFile(saved.key)).toEqual(Buffer.from('hello'));
    expect(await storage.getFileSize(saved.key)).toBe(5);
    expect(await storage.fileExists(saved.key)).toBe(true);

    const streamSaved = await storage.saveFile(
      'exports/job-1/output.pdf',
      Readable.from([Buffer.from('part-1'), Buffer.from('-part-2')]),
    );
    const streamed: Buffer[] = [];
    for await (const chunk of await storage.getFileStream(streamSaved.key)) {
      streamed.push(Buffer.from(chunk));
    }
    expect(Buffer.concat(streamed).toString()).toBe('part-1-part-2');

    await storage.deleteFile(saved.key);
    expect(await storage.fileExists(saved.key)).toBe(false);
    await storage.deleteFile(saved.key);
  });

  it('rejects traversal and absolute storage keys', async () => {
    await expect(storage.saveFile('../outside/escape.txt', Buffer.from('x'))).rejects.toThrow(
      'Invalid storage key',
    );
    await expect(storage.readFile('/etc/passwd')).rejects.toThrow(
      'Invalid storage key',
    );
    await expect(storage.saveFile('safe/../../escape.txt', Buffer.from('x'))).rejects.toThrow(
      'Invalid storage key',
    );
  });

  it('rejects symlinked parent directories without writing outside the root', async () => {
    await mkdir(storageRoot, { recursive: true });
    await symlink(outsideRoot, join(storageRoot, 'linked'));

    await expect(
      storage.saveFile('linked/escape.txt', Buffer.from('x')),
    ).rejects.toThrow(/symbolic link/);
    await expect(readFile(join(outsideRoot, 'escape.txt'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('rejects symlinked files for reads and overwrites', async () => {
    await mkdir(storageRoot, { recursive: true });
    const outsideFile = join(outsideRoot, 'secret.txt');
    await writeFile(outsideFile, 'secret');
    await symlink(outsideFile, join(storageRoot, 'linked.txt'));

    await expect(storage.readFile('linked.txt')).rejects.toThrow(/symbolic link/);
    await expect(
      storage.saveFile('linked.txt', Buffer.from('replacement'), { overwrite: true }),
    ).rejects.toThrow(/symbolic link/);
    expect(await readFile(outsideFile, 'utf8')).toBe('secret');
  });

  it('does not overwrite existing files unless requested', async () => {
    await storage.saveFile('file.txt', Buffer.from('first'));
    await expect(storage.saveFile('file.txt', Buffer.from('second'))).rejects.toThrow(
      'File already exists',
    );
    await storage.saveFile('file.txt', Buffer.from('second'), { overwrite: true });
    expect(await storage.readFile('file.txt')).toEqual(Buffer.from('second'));
  });

  it('rejects a storage root that is itself a symbolic link', async () => {
    const linkedRoot = join(temporaryRoot, 'linked-root');
    await symlink(outsideRoot, linkedRoot);
    const linkedStorage = new LocalStorageService(linkedRoot);

    await expect(linkedStorage.saveFile('file.txt', Buffer.from('x'))).rejects.toThrow(
      'Storage root must be a real directory',
    );
  });

  it('cleans only temporary files older than the requested cutoff', async () => {
    const cutoff = new Date(Date.now() - 60_000);
    await storage.saveFile('documents/old.tmp', Buffer.from('old'));
    await utimes(
      join(storageRoot, 'documents/old.tmp'),
      new Date(cutoff.getTime() - 1_000),
      new Date(cutoff.getTime() - 1_000),
    );
    await storage.saveFile('documents/recent.tmp', Buffer.from('recent'));
    await storage.saveFile('documents/keep.txt', Buffer.from('keep'));

    expect(await storage.cleanupTemporaryFiles(cutoff)).toBe(1);
    expect(await storage.fileExists('documents/old.tmp')).toBe(false);
    expect(await storage.fileExists('documents/recent.tmp')).toBe(true);
    expect(await storage.fileExists('documents/keep.txt')).toBe(true);
  });
});
