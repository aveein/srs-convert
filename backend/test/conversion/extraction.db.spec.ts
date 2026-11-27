/**
 * Runs the extraction handlers against a real MySQL database. Skipped unless
 * TEST_DATABASE_URL points to a disposable, migrated database. Coda, storage,
 * credentials and the queue are test doubles.
 */
import { PrismaClient } from '@prisma/client';
import type { CodaContentProvider } from '../../src/conversion/coda/content-provider.js';
import { CodaError } from '../../src/conversion/coda/errors.js';
import type { ExtractionDependencies } from '../../src/conversion/extraction/context.js';
import { createExtractionHandlers, createRegistry } from '../../src/conversion/extraction/registry.js';
import { FakeCredentialProvider } from '../fakes/credential-provider.fake.js';
import { FakeStorageService } from '../fakes/storage.fake.js';
import { runJobs } from './support/run-jobs.js';

const url = process.env.TEST_DATABASE_URL;
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);

function fakeProvider(state: { failExport?: string; rows: number; declared: number }): CodaContentProvider {
  const html: Record<string, string> = {
    'canvas-a': `<body><h2>Intro</h2><div><img src="https://codahosted.io/one" data-coda-blob-id="bl-1" data-coda-size="${PNG.length}"></div><div><table data-coda-grid-id="grid-1"><tbody><tr><td>cell</td></tr></tbody></table></div></body>`,
    'canvas-b': '<body><div><span>child page</span></div></body>',
  };
  const columns = [{ id: 'c-1', name: 'Name', valueType: 'text', format: { type: 'text' } }];
  return {
    provider: 'REST',
    listPages: async () => [
      { id: 'canvas-a', title: 'A', metadata: { contentType: 'canvas' } },
      { id: 'canvas-b', title: 'B', parentId: 'canvas-a', metadata: { contentType: 'canvas' } },
    ],
    listTables: async () => [{ id: 'grid-1', name: 'T', pageId: 'canvas-a' }],
    readColumns: async () => columns,
    readTable: async () => ({
      name: 'T',
      declaredRowCount: state.declared,
      metadata: {},
      columns,
      rows: Array.from({ length: state.rows }, (_, i) => ({
        id: `i-${i}`,
        values: { 'c-1': i === 0 ? { '@type': 'ImageObject', url: 'https://codahosted.io/cell', name: 'x' } : 'v' },
      })),
    }),
    exportPageHtml: async (_doc, pageId) => {
      if (pageId === state.failExport) throw new CodaError('FORBIDDEN', 'Export refused.');
      return html[pageId];
    },
    readPageLines: async () => [],
  };
}

describe.skipIf(!url)('extraction with MySQL', () => {
  const prisma = new PrismaClient({ datasourceUrl: url });
  const state = { rows: 3, declared: 3, failExport: undefined as string | undefined };
  const storage = new FakeStorageService();
  const credentials = new FakeCredentialProvider();
  const deps: ExtractionDependencies = {
    prisma,
    storage,
    credentials,
    maxAssetBytes: 1000,
    download: async () => ({ data: PNG, contentType: 'image/png' }),
    createProvider: () => fakeProvider(state),
  };
  const registry = createRegistry(createExtractionHandlers(deps));
  let documentId: string;
  let userId: string;

  beforeAll(async () => {
    const user = await prisma.user.create({ data: { email: `b-${Date.now()}@example.test` } });
    userId = user.id;
    const connection = await prisma.codaConnection.create({
      data: { userId, name: 'r', connectionType: 'REST', encryptedToken: 'unused' },
    });
    credentials.setSavedToken(connection.id, userId, 'fake');
    const document = await prisma.document.create({
      data: { userId, restConnectionId: connection.id, codaDocumentId: 'doc1', title: 'D', sourceUrl: 'https://coda.io/d/_ddoc1' },
    });
    documentId = document.id;
  });

  afterAll(async () => {
    await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  async function discoverAndExtract() {
    const job = await prisma.extractionJob.create({ data: { documentId } });
    await runJobs(registry, [
      { type: 'DOCUMENT_DISCOVERY', payload: { documentId, extractionJobId: job.id } },
    ]);
    // The platform queues these when the user starts extraction.
    const pages = await prisma.documentPage.findMany({ where: { documentId }, orderBy: { ordinal: 'asc' } });
    const tables = await prisma.documentTable.findMany({ where: { documentId } });
    const result = await runJobs(registry, [
      ...pages.map((p) => ({ type: 'PAGE_EXTRACTION' as const, payload: { documentId, extractionJobId: job.id, pageId: p.id } })),
      ...tables.map((t) => ({ type: 'TABLE_EXTRACTION' as const, payload: { documentId, extractionJobId: job.id, tableId: t.id } })),
    ]);
    const manifest = await prisma.extractionManifest.findUniqueOrThrow({ where: { documentId } });
    return { job, pages, result, manifest };
  }

  it('discovers the tree, extracts content and completes the manifest', async () => {
    const { manifest, pages, job } = await discoverAndExtract();
    expect(pages.map((p) => p.title)).toEqual(['A', 'B']);
    expect(pages[1].parentPageId).toBe(pages[0].id);
    expect(manifest).toMatchObject({
      status: 'COMPLETED', totalPages: 2, totalTables: 1, totalRows: 3, totalImages: 2,
      failedItems: 0, pendingItems: 0, completedItems: 5,
    });
    const blocks = await prisma.documentBlock.findMany({ where: { pageId: pages[0].id }, orderBy: { ordinal: 'asc' } });
    expect(blocks.map((b) => b.type)).toEqual(['HEADING', 'IMAGE', 'TABLE']);
    const images = await prisma.documentImage.findMany({ where: { documentId } });
    expect(images.every((i) => i.status === 'COMPLETED' && i.mimeType === 'image/png')).toBe(true);
    for (const image of images) expect(await storage.fileExists(image.storagePath as string)).toBe(true);
    const inline = images.find((i) => i.blockId);
    expect(blocks[1]).toMatchObject({ content: { assetId: inline?.id } });
    expect(images.find((i) => i.tableRowId)?.tableColumnId).toBeTruthy();
    const table = await prisma.documentTable.findFirstOrThrow({ where: { documentId } });
    expect(table.blockId).toBe(blocks[2].id);
    expect((await prisma.extractionJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('COMPLETED');
  });

  it('can run again without duplicating records', async () => {
    const { manifest } = await discoverAndExtract();
    expect(manifest).toMatchObject({ status: 'COMPLETED', totalRows: 3, totalImages: 2, pendingItems: 0 });
    expect(await prisma.documentBlock.count({ where: { page: { documentId } } })).toBe(4);
  });

  it('reports a refused page and a short table as failed, not complete', async () => {
    state.failExport = 'canvas-b';
    state.declared = 4;
    const { manifest, result } = await discoverAndExtract();
    expect(manifest).toMatchObject({ status: 'FAILED', failedItems: 2, pendingItems: 0 });
    expect(result.failures.map((f) => f.type).sort()).toEqual(['PAGE_EXTRACTION', 'TABLE_EXTRACTION']);
    const logs = await prisma.processingLog.findMany({ where: { documentId, level: 'ERROR' } });
    expect(logs.map((l) => l.message).join(' ')).toMatch(/Export refused.*|returned 3 rows/);
  });
});
