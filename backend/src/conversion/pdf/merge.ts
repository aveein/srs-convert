import { PDFDocument } from 'pdf-lib';

/** Joins part PDFs in order. Each part is loaded only while its pages are copied. */
export async function mergePdfParts(
  partCount: number,
  readPart: (index: number) => Promise<Buffer>,
  metadata: { title: string; sourceUrl: string },
): Promise<PDFDocument> {
  const merged = await PDFDocument.create();
  merged.setTitle(metadata.title, { showInWindowTitleBar: true });
  merged.setSubject(metadata.sourceUrl);
  merged.setCreator('Coda PDF converter');
  merged.setProducer('Coda PDF converter (Chromium, pdf-lib)');
  merged.setCreationDate(new Date());
  for (let index = 0; index < partCount; index += 1) {
    const part = await PDFDocument.load(await readPart(index));
    const pages = await merged.copyPages(part, part.getPageIndices());
    for (const page of pages) merged.addPage(page);
  }
  return merged;
}

/** Draws overlay page N over merged page N. Both must have the same page count. */
export async function stampOverlay(merged: PDFDocument, overlay: Buffer): Promise<void> {
  const source = await PDFDocument.load(overlay);
  const count = merged.getPageCount();
  if (source.getPageCount() !== count) {
    throw new Error(`The header and footer have ${source.getPageCount()} pages; the document has ${count}.`);
  }
  const embedded = await merged.embedPdf(source, source.getPageIndices());
  merged.getPages().forEach((page, index) => {
    const { width, height } = page.getSize();
    page.drawPage(embedded[index], { x: 0, y: 0, width, height });
  });
}

export async function pdfPageCount(data: Buffer): Promise<number> {
  return (await PDFDocument.load(data)).getPageCount();
}
