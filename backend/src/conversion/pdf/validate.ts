import type { PdfValidationResult } from '../../contracts/export-settings.js';
import type { PageExpectation } from './load.js';
import { normalizeText } from './load.js';

export interface PlannedPart {
  kind: 'front' | 'page';
  title: string;
  pageCount: number;
  /** Set for Coda pages. */
  expect?: PageExpectation;
}

export interface ValidationPlan {
  parts: PlannedPart[];
  /** Text stamped on every page, removed before looking for blank pages. */
  stamp: { title?: string; numbers: boolean; skipFirst: number };
}

interface PageScan {
  text: string;
  images: number;
}

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let pdfjsModule: Promise<PdfJs> | undefined;
const pdfjs = () => (pdfjsModule ??= import('pdfjs-dist/legacy/build/pdf.mjs'));

async function scanPdf(data: Buffer): Promise<{ pages: PageScan[] }> {
  const lib = await pdfjs();
  const imageOps = new Set([
    lib.OPS.paintImageXObject,
    lib.OPS.paintInlineImageXObject,
    lib.OPS.paintImageXObjectRepeat,
    lib.OPS.paintInlineImageXObjectGroup,
  ]);
  const task = lib.getDocument({
    data: new Uint8Array(data),
    disableFontFace: true,
    useSystemFonts: false,
    stopAtErrors: true,
    verbosity: 0,
  });
  const document = await task.promise;
  try {
    const pages: PageScan[] = [];
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      const text = content.items.map((item) => ('str' in item ? item.str : '')).join('');
      const operators = await page.getOperatorList();
      const images = operators.fnArray.filter((fn) => imageOps.has(fn)).length;
      pages.push({ text: normalizeText(text), images });
      page.cleanup();
    }
    return { pages };
  } finally {
    await task.destroy();
  }
}

/** Checks a merged PDF against what was rendered (Section 8 of the specification). */
export async function validatePdf(data: Buffer | undefined, plan: ValidationPlan): Promise<PdfValidationResult> {
  const result: PdfValidationResult = {
    status: 'FAILED',
    fileExists: data !== undefined,
    fileSize: data?.length ?? 0,
    opensSuccessfully: false,
    textExtracted: false,
    requiredImagesPresent: false,
    pageOrderValid: false,
    unexpectedBlankPages: 0,
    truncatedContentDetected: false,
    issues: [],
  };
  if (!data) {
    result.issues.push('The PDF file does not exist.');
    return result;
  }
  if (data.length === 0) {
    result.issues.push('The PDF file is empty.');
    return result;
  }
  if (data.subarray(0, 5).toString('latin1') !== '%PDF-') {
    result.issues.push('The file does not start with a PDF header.');
    return result;
  }

  let scan: { pages: PageScan[] };
  try {
    scan = await scanPdf(data);
  } catch (error) {
    result.issues.push(`The PDF could not be opened: ${error instanceof Error ? error.message : String(error)}`);
    return result;
  }
  result.opensSuccessfully = true;
  const pages = scan.pages;
  result.pageCount = pages.length;

  const expectedPages = plan.parts.reduce((sum, part) => sum + part.pageCount, 0);
  const pageCountOk = pages.length === expectedPages && pages.length > 0;
  if (!pageCountOk) {
    result.issues.push(`The PDF has ${pages.length} pages; ${expectedPages} were rendered.`);
  }
  result.textExtracted = pages.some((page) => page.text.length > 0);
  if (!result.textExtracted) result.issues.push('No text could be extracted from the PDF.');

  // Page header and footer text is removed before checking for blank pages.
  const title = plan.stamp.title ? normalizeText(plan.stamp.title) : '';
  const body = pages.map((page, index) => {
    if (index < plan.stamp.skipFirst) return page.text;
    let text = page.text;
    if (title) text = text.replace(title, '');
    if (plan.stamp.numbers) text = text.replace(normalizeText(`Page ${index + 1} of ${pages.length}`), '');
    return text;
  });
  const blanks = pages
    .map((page, index) => (body[index].length === 0 && page.images === 0 ? index + 1 : 0))
    .filter(Boolean);
  result.unexpectedBlankPages = blanks.length;
  if (blanks.length > 0) result.issues.push(`Blank pages: ${blanks.slice(0, 20).join(', ')}${blanks.length > 20 ? ', …' : ''}.`);

  let start = 0;
  let orderOk = pageCountOk;
  let expectedImages = 0;
  let missingImages = 0;
  const truncated: string[] = [];
  const misplaced: string[] = [];
  for (const part of plan.parts) {
    const range = body.slice(start, start + part.pageCount);
    if (part.expect && pageCountOk) {
      expectedImages += part.expect.images;
      missingImages += part.expect.missingImages;
      if (part.expect.head && !(range[0] ?? '').includes(part.expect.head)) misplaced.push(part.title);
      if (part.expect.tail && !range.join('').includes(part.expect.tail)) truncated.push(part.title);
    }
    start += part.pageCount;
  }
  if (misplaced.length > 0) {
    orderOk = false;
    result.issues.push(`Page titles not found where expected: ${misplaced.slice(0, 10).join('; ')}${misplaced.length > 10 ? '; …' : ''}.`);
  }
  result.pageOrderValid = orderOk;

  result.truncatedContentDetected = truncated.length > 0;
  if (truncated.length > 0) {
    result.issues.push(`The end of the text was not found on: ${truncated.slice(0, 10).join('; ')}${truncated.length > 10 ? '; …' : ''}.`);
  }

  const imagesInPdf = pages.reduce((sum, page) => sum + page.images, 0);
  result.requiredImagesPresent = missingImages === 0 && imagesInPdf >= expectedImages;
  if (missingImages > 0) result.issues.push(`${missingImages} image(s) were not downloaded and are shown as placeholders.`);
  if (imagesInPdf < expectedImages) result.issues.push(`The PDF draws ${imagesInPdf} images; ${expectedImages} were expected.`);

  const broken = !pageCountOk || !result.textExtracted;
  const review =
    !result.pageOrderValid || result.truncatedContentDetected || !result.requiredImagesPresent || blanks.length > 0;
  result.status = broken ? 'FAILED' : review ? 'NEEDS_REVIEW' : 'VALIDATED';
  return result;
}
