export type PdfPaperSize = 'A4' | 'LETTER';
export type PdfOrientation = 'PORTRAIT' | 'LANDSCAPE';
export type PdfPageBreakBehavior = 'NATURAL' | 'PRESERVE_SOURCE';

export interface PdfMargins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface PdfExportSettings {
  paperSize: PdfPaperSize;
  orientation: PdfOrientation;
  margins: PdfMargins;
  includeHeaderFooter: boolean;
  includePageNumbers: boolean;
  includeTableOfContents: boolean;
  imageQuality: number;
  pageBreakBehavior: PdfPageBreakBehavior;
}

export type PdfValidationStatus = 'VALIDATED' | 'FAILED' | 'NEEDS_REVIEW';

export interface PdfValidationResult {
  status: PdfValidationStatus;
  fileExists: boolean;
  fileSize: number;
  opensSuccessfully: boolean;
  pageCount?: number;
  textExtracted: boolean;
  requiredImagesPresent: boolean;
  pageOrderValid: boolean;
  unexpectedBlankPages: number;
  truncatedContentDetected: boolean;
  issues: string[];
}
