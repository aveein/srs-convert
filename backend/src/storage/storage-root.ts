import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const STORAGE_ROOT_PATH = Symbol.for('coda-pdf.StorageRootPath');

export function resolveStorageRoot(
  configuredRoot = process.env.STORAGE_ROOT,
  moduleUrl = import.meta.url,
): string {
  const projectRoot = resolve(
    dirname(fileURLToPath(moduleUrl)),
    '../../../',
  );
  const root = configuredRoot?.trim() || 'storage';

  return isAbsolute(root) ? resolve(root) : resolve(projectRoot, root);
}
