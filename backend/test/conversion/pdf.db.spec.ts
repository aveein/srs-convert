/**
 * Extraction followed by PDF generation, merging and validation against a real
 * MySQL database and real Chromium. Skipped unless TEST_DATABASE_URL points to a
 * disposable, migrated database. Coda, storage and credentials are test doubles.
 */
import { existsSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { chromium } from 'playwright';
import type { CodaContentProvider } from '../../src/conversion/coda/content-provider.js';
import type { ExtractionDependencies } from '../../src/conversion/extraction/context.js';
import { createExtractionHandlers, createRegistry } from '../../src/conversion/extraction/registry.js';
import { createPdfHandlers, outputKey } from '../../src/conversion/pdf/pdf.handlers.js';
import { PlaywrightPdfRenderer } from '../../src/conversion/pdf/renderer.js';
import { DEFAULT_PDF_SETTINGS } from '../../src/conversion/pdf/settings.js';
import { FakeCredentialProvider } from '../fakes/credential-provider.fake.js';
import { FakeStorageService } from '../fakes/storage.fake.js';
import { solidPng } from './support/png.js';
import { runJobs } from './support/run-jobs.js';

const url = process.env.TEST_DATABASE_URL;
const PNG = solidPng(60, 40, [20, 120, 200]);
const PAGE_COUNT = Number(process.env.TEST_PDF_PAGES) || 12;

function pageHtml(index: number): string {
  const image = index % 3 === 0
    ? `<div><img src="https://codahosted.io/img-${index}" data-coda-blob-id="bl-${index}" data-coda-size="${PNG.length}" width="60"></div>`
    : '';
  return `<body><h2>Section ${index}</h2>
<div><span>Paragraph for page ${index} with </span><b>bold</b><span> and </span><a href="https://example.com/${index}">a link</a></div>
<ul><li>Bullet one</li><li>Bullet two</li></ul>${image}
<div><span>End of page ${index}.</span></div></body>`;
}

function fakeProvider(): CodaContentProvider {
  return {
    provider: 'REST',
    listPages: async () =>
      Array.from({ length: PAGE_COUNT }, (_, i) => ({
        id: `canvas-${i}`,
        title: `Page ${i}`,
        // Every fourth page is a child of the previous one.
        ...(i % 4 === 3 ? { parentId: `canvas-${i - 1}` } : {}),
        metadata: { contentType: 'canvas', isEffectivelyHidden: i === 5 },
      })),
    listTables: async () => [],
    readColumns: async () => [],
    readTable: async () => {
      throw new Error('no tables');
    },
    exportPageHtml: async (_doc, pageId) => pageHtml(Number(pageId.split('-')[1])),
    readPageLines: async () => [],
  };
}

describe.skipIf(!url || !existsSync(chromium.executablePath()))('PDF export with MySQL', () => {
  const prisma = new PrismaClient({ datasourceUrl: url });
  const storage = new FakeStorageService();
  const credentials = new FakeCredentialProvider();
  const extraction: ExtractionDependencies = {
    prisma,
    storage,
    credentials,
    maxAssetBytes: 1_000_000,
    download: async () => ({ data: PNG, contentType: 'image/png' }),
    createProvider: () => fakeProvider(),
  };
  const registry = createRegistry([
    ...createExtractionHandlers(extraction),
    ...createPdfHandlers({ prisma, storage, createRenderer: () => new PlaywrightPdfRenderer() }),
  ]);
  let documentId: string;
  let userId: string;

  beforeAll(async () => {
    const user = await prisma.user.create({ data: { email: `pdf-${Date.now()}@example.test` } });
    userId = user.id;
    const connection = await prisma.codaConnection.create({
      data: { userId, name: 'r', connectionType: 'REST', encryptedToken: 'unused' },
    });
    credentials.setSavedToken(connection.id, userId, 'fake');
    const document = await prisma.document.create({
      data: { userId, restConnectionId: connection.id, codaDocumentId: 'doc1', title: 'PDF test', sourceUrl: 'https://coda.io/d/_ddoc1' },
    });
    documentId = document.id;
    const job = await prisma.extractionJob.create({ data: { documentId } });
    await runJobs(registry, [{ type: 'DOCUMENT_DISCOVERY', payload: { documentId, extractionJobId: job.id } }]);
    const pages = await prisma.documentPage.findMany({ where: { documentId } });
    const result = await runJobs(
      registry,
      pages.map((p) => ({ type: 'PAGE_EXTRACTION' as const, payload: { documentId, extractionJobId: job.id, pageId: p.id } })),
      { concurrency: 4 },
    );
    expect(result.failures).toEqual([]);
  }, 300_000);

  afterAll(async () => {
    await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  async function exportOnce() {
    const exportJob = await prisma.exportJob.create({
      data: { documentId, settings: JSON.parse(JSON.stringify(DEFAULT_PDF_SETTINGS)) },
    });
    const result = await runJobs(registry, [
      { type: 'PDF_GENERATION', payload: { documentId, exportJobId: exportJob.id } },
    ]);
    return { result, exportJob: await prisma.exportJob.findUniqueOrThrow({ where: { id: exportJob.id }, include: { files: true } }) };
  }

  it('generates, merges and validates one PDF for the whole document', async () => {
    const { result, exportJob } = await exportOnce();
    expect(result.failures).toEqual([]);
    expect(exportJob.validationResult).toMatchObject({ status: 'VALIDATED', issues: [] });
    expect(exportJob.status).toBe('COMPLETED');
    expect(exportJob.pageCount).toBeGreaterThanOrEqual(PAGE_COUNT + 2);
    expect(exportJob.files).toHaveLength(1);
    expect(exportJob.files[0]).toMatchObject({ storagePath: outputKey(exportJob.id), fileName: 'PDF-test.pdf' });
    const data = await storage.readFile(outputKey(exportJob.id));
    expect(data.subarray(0, 5).toString()).toBe('%PDF-');
    expect(Number(exportJob.files[0].fileSize)).toBe(data.length);
  }, 300_000);

  it('refuses to export while pages are not extracted', async () => {
    const page = await prisma.documentPage.findFirstOrThrow({ where: { documentId } });
    await prisma.documentPage.update({ where: { id: page.id }, data: { status: 'FAILED' } });
    try {
      const { result, exportJob } = await exportOnce();
      expect(result.failures.map((f) => f.type)).toEqual(['PDF_GENERATION']);
      expect(exportJob.status).toBe('FAILED');
      expect(exportJob.errorMessage).toMatch(/not extracted/);
      expect(exportJob.files).toHaveLength(0);
    } finally {
      await prisma.documentPage.update({ where: { id: page.id }, data: { status: 'COMPLETED' } });
    }
  }, 300_000);
});
