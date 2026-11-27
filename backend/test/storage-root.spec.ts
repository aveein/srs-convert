import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveStorageRoot } from '../src/storage/storage-root.js';

describe('resolveStorageRoot', () => {
  it('resolves a relative storage path from the repository root', () => {
    const repositoryStorage = resolve(
      dirname(fileURLToPath(import.meta.url)),
      '../../storage',
    );

    expect(resolveStorageRoot('./storage')).toBe(repositoryStorage);
  });
});
