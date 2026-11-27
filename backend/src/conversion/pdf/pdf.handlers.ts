import { createHash } from 'node:crypto';
import type { ExportStatus, PrismaClient } from '@prisma/client';
import type { PdfExportSettings } from '../../contracts/export-settings.js';
import { JOB_TYPES, PermanentJobError } from '../../contracts/jobs.js';
import type { JobContext, JobHandler, JobOutcome } from '../../contracts/jobs.js';
import type { StorageService } from '../../contracts/storage.js';
import { renderFrontMatterHtml, renderOverlayHtml, renderPageHtml } from './html.js';
import { expectationFor, loadOutline, loadPage } from './load.js';
import { mergePdfParts, pdfPageCount, stampOverlay } from './merge.js';
import type { PdfRenderer } from './renderer.js';
import { resolveSettings } from './settings.js';
import type { PlannedPart, ValidationPlan } from './validate.js';
import { validatePdf } from './validate.js';

export interface PdfDependencies {
  prisma: PrismaClient;
  storage: StorageService;
  createRenderer: () => PdfRenderer;
}

/** Written by generation and read by merging and validation. */
interface RenderPlan extends ValidationPlan {
  keys: string[];
  title: string;
  sourceUrl: string;
  settings: PdfExportSettings;
}

const exportRoot = (exportJobId: string) => `exports/${exportJobId}`;
const planKey = (exportJobId: string) => `${exportRoot(exportJobId)}/temporary/render-plan.json`;
export const outputKey = (exportJobId: string) => `${exportRoot(exportJobId)}/output.pdf`;
const hash = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 16);

export function pdfFileName(title: string): string {
  const slug = title.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 100);
  return `${slug || 'document'}.pdf`;
}

async function loadExport(prisma: PrismaClient, documentId: string, exportJobId: string) {
  const exportJob = await prisma.exportJob.findFirst({
    where: { id: exportJobId, documentId },
    include: { document: { select: { title: true, sourceUrl: true } } },
  });
  if (!exportJob) throw new PermanentJobError('The export is not part of this document.');
  return exportJob;
}

async function readPlan(storage: StorageService, exportJobId: string): Promise<RenderPlan> {
  if (!(await storage.fileExists(planKey(exportJobId)))) {
    throw new PermanentJobError('The render plan is missing. Start the export again.');
  }
  return JSON.parse((await storage.readFile(planKey(exportJobId))).toString('utf8')) as RenderPlan;
}

/** Marks the export failed when a stage gives up. */
async function failExport(
  prisma: PrismaClient,
  payload: { documentId: string; exportJobId: string },
  stage: string,
  outcome: JobOutcome,
): Promise<void> {
  if (outcome.status !== 'FAILED' || !outcome.terminal) return;
  const message = outcome.error?.message ?? `PDF ${stage} failed.`;
  await prisma.exportJob.updateMany({
    where: { id: payload.exportJobId, status: { notIn: ['CANCELLED', 'COMPLETED', 'NEEDS_REVIEW'] } },
    data: { status: 'FAILED', errorMessage: message.slice(0, 5000), completedAt: new Date() },
  });
  await prisma.processingLog.create({
    data: { documentId: payload.documentId, exportJobId: payload.exportJobId, level: 'ERROR', stage: `pdf-${stage}`, message },
  });
}

/** Renders each Coda page to its own PDF, then the title page and contents. */
export class PdfGenerationHandler implements JobHandler<'PDF_GENERATION'> {
  readonly type = JOB_TYPES.PDF_GENERATION;

  constructor(private readonly deps: PdfDependencies) {}

  async handle(context: JobContext<'PDF_GENERATION'>): Promise<void> {
    const { documentId, exportJobId } = context.payload;
    const { prisma, storage } = this.deps;
    const exportJob = await loadExport(prisma, documentId, exportJobId);
    if (exportJob.status === 'CANCELLED') return;
    await prisma.exportJob.update({
      where: { id: exportJobId },
      data: { status: 'PROCESSING', startedAt: exportJob.startedAt ?? new Date(), errorMessage: null, completedAt: null },
    });
    const settings = resolveSettings(exportJob.settings);

    const outline = await loadOutline(prisma, documentId);
    if (outline.length === 0) {
      throw new PermanentJobError('The document has no pages. Run discovery and extraction first.');
    }
    const notReady = outline.filter((page) => page.status !== 'COMPLETED');
    if (notReady.length > 0) {
      const names = notReady.slice(0, 5).map((p) => `"${p.title}"`).join(', ');
      throw new PermanentJobError(
        `${notReady.length} of ${outline.length} pages are not extracted (${names}${notReady.length > 5 ? ', …' : ''}). ` +
          'Run extraction again, then export.',
      );
    }

    const renderer = this.deps.createRenderer();
    const parts: PlannedPart[] = [];
    const keys: string[] = [];
    try {
      for (const [index, page] of outline.entries()) {
        context.signal.throwIfAborted();
        const input = await loadPage(prisma, storage, page);
        const html = renderPageHtml(input, settings);
        // The key changes with the content, so a retry reuses only identical pages.
        const key = `${exportRoot(exportJobId)}/individual-pages/${String(index + 1).padStart(4, '0')}-${hash(html)}.pdf`;
        let pageCount: number;
        if (await storage.fileExists(key)) {
          pageCount = await pdfPageCount(await storage.readFile(key));
        } else {
          const pdf = await renderer.render(html, settings, { signal: context.signal });
          pageCount = await pdfPageCount(pdf);
          await storage.saveFile(key, pdf, { contentType: 'application/pdf', overwrite: true });
        }
        parts.push({ kind: 'page', title: page.title, pageCount, expect: expectationFor(page.title, input.blocks, input.images) });
        keys.push(key);
        await context.reportProgress({ stage: 'render', completed: index + 1, total: outline.length, message: page.title });
      }

      // Contents page numbers depend on the front matter's own length.
      let frontPages = settings.includeTableOfContents ? 2 : 1;
      let front: Buffer | undefined;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        let next = frontPages + 1;
        const toc = settings.includeTableOfContents
          ? outline.map((page, index) => {
              const entry = { title: page.title, depth: page.depth, pageNumber: next };
              next += parts[index].pageCount;
              return entry;
            })
          : undefined;
        const html = renderFrontMatterHtml(
          { title: exportJob.document.title, sourceUrl: exportJob.document.sourceUrl, generatedAt: new Date() },
          toc,
          settings,
        );
        front = await renderer.render(html, settings, { signal: context.signal });
        const count = await pdfPageCount(front);
        if (count === frontPages) break;
        frontPages = count;
      }
      const frontKey = `${exportRoot(exportJobId)}/individual-pages/0000-front.pdf`;
      await storage.saveFile(frontKey, front as Buffer, { contentType: 'application/pdf', overwrite: true });
      parts.unshift({ kind: 'front', title: exportJob.document.title, pageCount: await pdfPageCount(front as Buffer) });
      keys.unshift(frontKey);
    } finally {
      await renderer.close();
    }

    const plan: RenderPlan = {
      keys,
      parts,
      title: exportJob.document.title,
      sourceUrl: exportJob.document.sourceUrl,
      settings,
      stamp: {
        title: settings.includeHeaderFooter ? exportJob.document.title : undefined,
        numbers: settings.includePageNumbers,
        skipFirst: 1,
      },
    };
    await storage.saveFile(planKey(exportJobId), Buffer.from(JSON.stringify(plan)), {
      contentType: 'application/json',
      overwrite: true,
    });
    await prisma.processingLog.create({
      data: {
        documentId,
        exportJobId,
        level: 'INFO',
        stage: 'pdf-render',
        message: `Rendered ${outline.length} pages into ${parts.reduce((s, p) => s + p.pageCount, 0)} PDF pages.`,
      },
    });
    await context.enqueue(
      'PDF_MERGING',
      { documentId, exportJobId, sectionKeys: keys },
      { idempotencyKey: `${context.jobId}:pdf-merging` },
    );
  }

  async onSettled(context: JobContext<'PDF_GENERATION'>, outcome: JobOutcome): Promise<void> {
    await failExport(this.deps.prisma, context.payload, 'render', outcome);
  }
}

/** Joins the parts in order and adds the header, footer and page numbers. */
export class PdfMergingHandler implements JobHandler<'PDF_MERGING'> {
  readonly type = JOB_TYPES.PDF_MERGING;

  constructor(private readonly deps: PdfDependencies) {}

  async handle(context: JobContext<'PDF_MERGING'>): Promise<void> {
    const { documentId, exportJobId, sectionKeys } = context.payload;
    const { prisma, storage } = this.deps;
    const exportJob = await loadExport(prisma, documentId, exportJobId);
    if (exportJob.status === 'CANCELLED') return;
    const plan = await readPlan(storage, exportJobId);
    if (plan.keys.length !== sectionKeys.length || plan.keys.some((key, i) => key !== sectionKeys[i])) {
      throw new PermanentJobError('The rendered parts do not match the render plan. Start the export again.');
    }
    for (const key of sectionKeys) {
      if (!(await storage.fileExists(key))) throw new PermanentJobError('A rendered part is missing. Start the export again.');
    }
    await context.reportProgress({ stage: 'merge', completed: 0, total: sectionKeys.length });

    const merged = await mergePdfParts(sectionKeys.length, (i) => storage.readFile(sectionKeys[i]), plan);
    if (plan.stamp.title || plan.stamp.numbers) {
      const renderer = this.deps.createRenderer();
      try {
        const overlay = await renderer.render(
          renderOverlayHtml(
            merged.getPageCount(),
            { title: plan.title, header: Boolean(plan.stamp.title), numbers: plan.stamp.numbers, skipFirst: plan.stamp.skipFirst },
            plan.settings,
          ),
          plan.settings,
          { marginless: true, signal: context.signal },
        );
        await stampOverlay(merged, overlay);
      } finally {
        await renderer.close();
      }
    }
    const bytes = Buffer.from(await merged.save());
    await storage.saveFile(outputKey(exportJobId), bytes, { contentType: 'application/pdf', overwrite: true });
    await context.reportProgress({ stage: 'merge', completed: sectionKeys.length, total: sectionKeys.length });
    await context.enqueue(
      'PDF_VALIDATION',
      { documentId, exportJobId },
      { idempotencyKey: `${context.jobId}:pdf-validation` },
    );
  }

  async onSettled(context: JobContext<'PDF_MERGING'>, outcome: JobOutcome): Promise<void> {
    await failExport(this.deps.prisma, context.payload, 'merge', outcome);
  }
}

const EXPORT_STATUS: Record<string, ExportStatus> = {
  VALIDATED: 'COMPLETED',
  NEEDS_REVIEW: 'NEEDS_REVIEW',
  FAILED: 'FAILED',
};

/** Inspects the final PDF. Only a validated file marks the export complete. */
export class PdfValidationHandler implements JobHandler<'PDF_VALIDATION'> {
  readonly type = JOB_TYPES.PDF_VALIDATION;

  constructor(private readonly deps: PdfDependencies) {}

  async handle(context: JobContext<'PDF_VALIDATION'>): Promise<void> {
    const { documentId, exportJobId } = context.payload;
    const { prisma, storage } = this.deps;
    const exportJob = await loadExport(prisma, documentId, exportJobId);
    if (exportJob.status === 'CANCELLED') return;
    const plan = await readPlan(storage, exportJobId);
    const key = outputKey(exportJobId);
    const data = (await storage.fileExists(key)) ? await storage.readFile(key) : undefined;
    await context.reportProgress({ stage: 'validate', completed: 0, total: 1 });
    const result = await validatePdf(data, plan);
    const status = EXPORT_STATUS[result.status];

    await prisma.$transaction(async (tx) => {
      await tx.exportFile.deleteMany({ where: { exportJobId } });
      if (status !== 'FAILED' && data) {
        await tx.exportFile.create({
          data: {
            exportJobId,
            fileName: pdfFileName(plan.title),
            mimeType: 'application/pdf',
            fileSize: BigInt(data.length),
            storagePath: key,
            pageCount: result.pageCount,
          },
        });
      }
      await tx.exportJob.update({
        where: { id: exportJobId },
        data: {
          status,
          validationResult: JSON.parse(JSON.stringify(result)),
          pageCount: result.pageCount ?? null,
          fileSize: data ? BigInt(data.length) : null,
          errorMessage: status === 'COMPLETED' ? null : result.issues.join(' ').slice(0, 5000),
          completedAt: new Date(),
        },
      });
      await tx.processingLog.create({
        data: {
          documentId,
          exportJobId,
          level: status === 'COMPLETED' ? 'INFO' : status === 'NEEDS_REVIEW' ? 'WARN' : 'ERROR',
          stage: 'pdf-validation',
          message:
            status === 'COMPLETED'
              ? `PDF validated: ${result.pageCount} pages, ${data?.length ?? 0} bytes.`
              : `PDF validation ${result.status}: ${result.issues.join(' ')}`,
          details: JSON.parse(JSON.stringify(result)),
        },
      });
    });
    await context.reportProgress({ stage: 'validate', completed: 1, total: 1, message: result.status });
  }

  async onSettled(context: JobContext<'PDF_VALIDATION'>, outcome: JobOutcome): Promise<void> {
    await failExport(this.deps.prisma, context.payload, 'validation', outcome);
  }
}

export function createPdfHandlers(deps: PdfDependencies): JobHandler[] {
  return [new PdfGenerationHandler(deps), new PdfMergingHandler(deps), new PdfValidationHandler(deps)] as unknown as JobHandler[];
}
