/**
 * PDF rendering, merging and validation with real Chromium, pdf-lib and pdfjs.
 * The block content mirrors what the HTML normalizer stores.
 */
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';
import { PDFDocument } from 'pdf-lib';
import type { PageRenderInput, RenderImage, StoredBlock } from '../../src/conversion/pdf/html.js';
import type { RunDetail } from '../../src/conversion/normalize/model.js';
import { renderFrontMatterHtml, renderOverlayHtml, renderPageHtml, renderRuns } from '../../src/conversion/pdf/html.js';
import { expectationFor } from '../../src/conversion/pdf/load.js';
import { mergePdfParts, pdfPageCount, stampOverlay } from '../../src/conversion/pdf/merge.js';
import { PlaywrightPdfRenderer } from '../../src/conversion/pdf/renderer.js';
import { DEFAULT_PDF_SETTINGS, resolveSettings } from '../../src/conversion/pdf/settings.js';
import type { PlannedPart } from '../../src/conversion/pdf/validate.js';
import { validatePdf } from '../../src/conversion/pdf/validate.js';
import { pdfFileName } from '../../src/conversion/pdf/pdf.handlers.js';
import { solidPng } from './support/png.js';

const hasChromium = existsSync(chromium.executablePath());
const settings = DEFAULT_PDF_SETTINGS;
const PNG = `data:image/png;base64,${solidPng(40, 30, [200, 30, 30]).toString('base64')}`;

const cell = (text: string, header = false) => ({ header, blocks: [{ type: 'PARAGRAPH' as const, runs: [{ text }] }] });

function richPage(): PageRenderInput {
  const blocks: StoredBlock[] = [
    { type: 'HEADING', level: 1, runs: [{ text: 'Overview' }] },
    {
      type: 'PARAGRAPH',
      runs: [
        { text: 'Plain, ' },
        { text: 'bold', marks: [{ bold: true }] },
        { text: ' and ' },
        { text: 'a link', marks: [{ href: 'https://example.com/a', color: '#0a7' }] },
        { text: ' with ' },
        { text: 'code', code: true } as RunDetail,
      ],
    },
    {
      type: 'LIST',
      ordered: true,
      items: [
        { runs: [{ text: 'First item' }], ordered: true, children: [{ runs: [{ text: 'Nested item' }], ordered: false }] },
        { runs: [{ text: 'Second item' }], ordered: true },
      ],
    },
    {
      type: 'CHECKLIST',
      ordered: false,
      items: [
        { runs: [{ text: 'Done task' }], ordered: false, checked: true },
        { runs: [{ text: 'Open task' }], ordered: false, checked: false },
      ],
    },
    { type: 'CODE', code: 'const answer = 42;\nconsole.log(answer);', language: 'js' },
    { type: 'QUOTE', blocks: [{ type: 'PARAGRAPH', runs: [{ text: 'A quoted line' }] }] },
    { type: 'CALLOUT', blocks: [{ type: 'PARAGRAPH', runs: [{ text: 'Callout text' }] }] },
    { type: 'DIVIDER' },
    { type: 'IMAGE', assetId: 'img-1', caption: 'Figure one' },
    {
      type: 'TABLE',
      tableId: 't-1',
      snapshot: {
        caption: 'Team table',
        headerHidden: false,
        columns: [{ widthPx: 100 }, { widthPx: 200 }],
        headerRows: [[cell('Name', true), cell('Role', true)]],
        rows: Array.from({ length: 60 }, (_, i) => [cell(`Person ${i + 1}`), cell(`Role ${i + 1}`)]),
      },
    },
    { type: 'ATTACHMENT', assetId: 'file-1', caption: 'report.xlsx' },
    { type: 'UNSUPPORTED', reason: 'formula', rawSource: '<div>Formula <b>result</b><script>alert(1)</script></div>' },
    { type: 'PARAGRAPH', runs: [{ text: 'The final sentence of the page.' }] },
  ];
  return {
    title: 'Rich page',
    depth: 0,
    hidden: false,
    blocks,
    images: new Map<string, RenderImage>([['img-1', { src: PNG, fileName: 'one.png', widthPx: 40 }]]),
    attachments: new Map([['file-1', { fileName: 'report.xlsx', available: true }]]),
  };
}

describe('PDF HTML templates', () => {
  it('escapes text and drops unsafe links and colours', () => {
    const html = renderRuns([
      { text: '<script>x</script>', marks: [{ href: 'javascript:alert(1)', color: 'red;background:url(x)' }] },
    ]);
    expect(html).toBe('&lt;script&gt;x&lt;/script&gt;');
  });

  it('never inserts unsupported raw HTML, only its text', () => {
    const html = renderPageHtml(richPage(), settings);
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('Formula result');
    expect(html).toContain("default-src 'none'");
  });

  it('merges saved settings over defaults', () => {
    expect(resolveSettings({ paperSize: 'LETTER', margins: { top: 5 } })).toMatchObject({
      paperSize: 'LETTER',
      margins: { top: 5, left: DEFAULT_PDF_SETTINGS.margins.left },
      includePageNumbers: true,
    });
  });

  it('builds a safe file name', () => {
    expect(pdfFileName('Q3 / Plan: "Draft"')).toBe('Q3-Plan-Draft.pdf');
    expect(pdfFileName('???')).toBe('document.pdf');
  });
});

describe.skipIf(!hasChromium)('PDF rendering, merging and validation', () => {
  const renderer = new PlaywrightPdfRenderer({ timeoutMs: 60_000 });
  afterAll(() => renderer.close());

  async function buildDocument(pages: PageRenderInput[]) {
    const parts: PlannedPart[] = [];
    const buffers: Buffer[] = [];
    for (const page of pages) {
      const pdf = await renderer.render(renderPageHtml(page, settings), settings);
      buffers.push(pdf);
      parts.push({ kind: 'page', title: page.title, pageCount: await pdfPageCount(pdf), expect: expectationFor(page.title, page.blocks, page.images) });
    }
    let next = 3;
    const toc = pages.map((page, i) => {
      const entry = { title: page.title, depth: page.depth, pageNumber: next };
      next += parts[i].pageCount;
      return entry;
    });
    const front = await renderer.render(
      renderFrontMatterHtml({ title: 'Test document', sourceUrl: 'https://coda.io/d/_dtest', generatedAt: new Date() }, toc, settings),
      settings,
    );
    buffers.unshift(front);
    parts.unshift({ kind: 'front', title: 'Test document', pageCount: await pdfPageCount(front) });

    const merged = await mergePdfParts(buffers.length, async (i) => buffers[i], { title: 'Test document', sourceUrl: 'x' });
    const overlay = await renderer.render(
      renderOverlayHtml(merged.getPageCount(), { title: 'Test document', header: true, numbers: true, skipFirst: 1 }, settings),
      settings,
      { marginless: true },
    );
    await stampOverlay(merged, overlay);
    const data = Buffer.from(await merged.save());
    const plan = { parts, stamp: { title: 'Test document', numbers: true, skipFirst: 1 } };
    return { data, plan };
  }

  it('renders every block type into a searchable, validated PDF', async () => {
    const second: PageRenderInput = {
      title: 'Second page',
      depth: 1,
      hidden: true,
      blocks: [{ type: 'PARAGRAPH', runs: [{ text: 'Child page body text.' }] }],
      images: new Map(),
      attachments: new Map(),
    };
    const { data, plan } = await buildDocument([richPage(), second]);
    const result = await validatePdf(data, plan);
    expect(result.issues).toEqual([]);
    expect(result).toMatchObject({
      status: 'VALIDATED',
      opensSuccessfully: true,
      textExtracted: true,
      requiredImagesPresent: true,
      pageOrderValid: true,
      unexpectedBlankPages: 0,
      truncatedContentDetected: false,
    });
    // Cover + contents, a multi-page rich page (60-row table), and the child page.
    expect(result.pageCount).toBeGreaterThanOrEqual(4);
    const pdf = await PDFDocument.load(data);
    expect(pdf.getTitle()).toBe('Test document');
  }, 120_000);

  it('flags missing images and wrong page counts instead of passing', async () => {
    const page = richPage();
    page.images.set('img-1', { fileName: 'one.png' });
    const { data, plan } = await buildDocument([page]);
    const review = await validatePdf(data, plan);
    expect(review.status).toBe('NEEDS_REVIEW');
    expect(review.requiredImagesPresent).toBe(false);

    const wrong = { ...plan, parts: [...plan.parts, { kind: 'page' as const, title: 'Ghost', pageCount: 1 }] };
    expect((await validatePdf(data, wrong)).status).toBe('FAILED');
  }, 120_000);

  it('detects text that is missing from the PDF', async () => {
    const { data, plan } = await buildDocument([richPage()]);
    const part = plan.parts[1];
    part.expect = { ...(part.expect as NonNullable<typeof part.expect>), tail: 'textthatwasneverrendered' };
    const result = await validatePdf(data, plan);
    expect(result).toMatchObject({ status: 'NEEDS_REVIEW', truncatedContentDetected: true });
  }, 120_000);

  it('rejects files that are missing, empty or not PDFs', async () => {
    const plan = { parts: [], stamp: { numbers: false, skipFirst: 0 } };
    expect((await validatePdf(undefined, plan)).status).toBe('FAILED');
    expect((await validatePdf(Buffer.alloc(0), plan)).status).toBe('FAILED');
    expect((await validatePdf(Buffer.from('%PDF-1.7 broken'), plan)).opensSuccessfully).toBe(false);
  });
});
