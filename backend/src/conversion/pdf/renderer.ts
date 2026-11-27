import { chromium } from 'playwright';
import type { Browser, BrowserContext } from 'playwright';
import type { PdfExportSettings } from '../../contracts/export-settings.js';
import { RetryableJobError } from '../../contracts/jobs.js';
import { paperSize } from './settings.js';

export interface PdfRenderer {
  /** Prints self-contained HTML to PDF. `marginless` is for the header/footer overlay. */
  render(html: string, settings: PdfExportSettings, options?: { marginless?: boolean; signal?: AbortSignal }): Promise<Buffer>;
  close(): Promise<void>;
}

export interface RendererOptions {
  /** Per-render limit; a page that takes longer fails with a retryable error. */
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 120_000;

/**
 * Re-encodes raster images at the export's quality and at most ~200 dpi for
 * the printable width. Runs inside the page, before printing.
 */
async function applyImageQuality({ quality, maxWidthPx }: { quality: number; maxWidthPx: number }): Promise<void> {
  const images = Array.from(document.images);
  await Promise.all(images.map((img) => (img.complete ? Promise.resolve() : img.decode().catch(() => undefined))));
  for (const img of images) {
    if (!img.src.startsWith('data:image/') || img.src.startsWith('data:image/svg') || img.src.startsWith('data:image/gif')) continue;
    if (!img.naturalWidth || !img.naturalHeight) continue;
    const scale = Math.min(1, maxWidthPx / img.naturalWidth);
    if (quality >= 1 && scale >= 1) continue;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) continue;
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(img, 0, 0, canvas.width, canvas.height);
    const encoded = canvas.toDataURL('image/jpeg', quality);
    if (!img.style.width) img.style.width = `${img.naturalWidth}px`;
    img.src = encoded;
    await img.decode().catch(() => undefined);
  }
}

function withTimeout<T>(work: Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new RetryableJobError(`PDF rendering took longer than ${ms / 1000} seconds.`)), ms);
    const onAbort = () => reject(signal?.reason ?? new Error('Rendering was cancelled.'));
    signal?.addEventListener('abort', onAbort, { once: true });
    work.then(resolve, reject).finally(() => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    });
  });
}

/** Chromium through Playwright. One browser is shared by the renders of a job. */
export class PlaywrightPdfRenderer implements PdfRenderer {
  private browser?: Browser;
  private context?: BrowserContext;
  private readonly timeoutMs: number;

  constructor(options: RendererOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  private async ensureContext(): Promise<BrowserContext> {
    if (this.context && this.browser?.isConnected()) return this.context;
    await this.close();
    this.browser = await chromium.launch({
      // Docker's small /dev/shm crashes Chromium on large pages.
      args: ['--disable-dev-shm-usage', '--disable-gpu'],
    });
    this.context = await this.browser.newContext({ javaScriptEnabled: true, offline: true });
    // Generated HTML is self-contained; refuse anything that would reach the network.
    await this.context.route('**/*', (route) => route.abort());
    return this.context;
  }

  async render(
    html: string,
    settings: PdfExportSettings,
    options: { marginless?: boolean; signal?: AbortSignal } = {},
  ): Promise<Buffer> {
    options.signal?.throwIfAborted();
    const context = await this.ensureContext();
    const page = await context.newPage();
    try {
      return await withTimeout(
        (async () => {
          await page.setContent(html, { waitUntil: 'load', timeout: this.timeoutMs });
          if (!options.marginless) {
            const { width } = paperSize(settings);
            const printableMm = width - settings.margins.left - settings.margins.right;
            const maxWidthPx = Math.round((printableMm / 25.4) * 200);
            await page.evaluate(applyImageQuality, { quality: settings.imageQuality, maxWidthPx });
          }
          await page.emulateMedia({ media: 'print' });
          const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true, outline: false, tagged: true });
          return Buffer.from(pdf);
        })(),
        this.timeoutMs,
        options.signal,
      );
    } catch (error) {
      if (!this.browser?.isConnected()) {
        // A crashed browser is replaced on the next render; the job can retry.
        await this.close();
        throw new RetryableJobError('The PDF renderer stopped unexpectedly.');
      }
      throw error;
    } finally {
      await page.close().catch(() => undefined);
    }
  }

  async close(): Promise<void> {
    const browser = this.browser;
    this.browser = undefined;
    this.context = undefined;
    await browser?.close().catch(() => undefined);
  }
}
