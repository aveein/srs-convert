import type { PdfExportSettings } from '../../contracts/export-settings.js';
import { asObject } from '../extraction/context.js';

export const DEFAULT_PDF_SETTINGS: PdfExportSettings = {
  paperSize: 'A4',
  orientation: 'PORTRAIT',
  margins: { top: 20, right: 16, bottom: 20, left: 16 },
  includeHeaderFooter: true,
  includePageNumbers: true,
  includeTableOfContents: true,
  imageQuality: 0.85,
  pageBreakBehavior: 'NATURAL',
};

/** Paper sizes in millimetres, portrait. */
const PAPER = { A4: { width: 210, height: 297 }, LETTER: { width: 215.9, height: 279.4 } } as const;

/** Margins are in millimetres. Saved settings are merged over the defaults. */
export function resolveSettings(saved: unknown): PdfExportSettings {
  const value = asObject(saved) as Partial<PdfExportSettings>;
  return {
    ...DEFAULT_PDF_SETTINGS,
    ...value,
    margins: { ...DEFAULT_PDF_SETTINGS.margins, ...asObject(value.margins) },
  };
}

export function paperSize(settings: PdfExportSettings): { width: number; height: number } {
  const paper = PAPER[settings.paperSize] ?? PAPER.A4;
  return settings.orientation === 'LANDSCAPE' ? { width: paper.height, height: paper.width } : { ...paper };
}

/** Millimetres to PDF points. */
export const mmToPt = (mm: number): number => (mm * 72) / 25.4;
