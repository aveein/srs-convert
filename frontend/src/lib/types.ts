export type ConnectionType = "REST" | "MCP";
export type ProviderPreference = "AUTO" | "REST" | "MCP";

export interface Connection {
  id: string;
  name: string;
  connectionType: ConnectionType;
  status: "ACTIVE" | "INVALID" | "REVOKED";
  lastValidatedAt: string | null;
  createdAt: string;
}

export interface ConnectionTestResult {
  valid: boolean;
  accountName?: string;
  errorCode?: string;
  connection: Connection;
}

export interface Manifest {
  id: string;
  status: string;
  totalPages: number;
  totalTables: number;
  totalRows: number;
  totalImages: number;
  totalAttachments: number;
  completedItems: number;
  failedItems: number;
  unsupportedItems: number;
  pendingItems: number;
  discoveredAt: string | null;
  completedAt: string | null;
}

export interface DocumentSummary {
  id: string;
  codaDocumentId: string;
  title: string;
  sourceUrl: string;
  providerPreference: ProviderPreference;
  createdAt: string;
  discoveredAt: string | null;
}

export interface DocumentDetail extends DocumentSummary {
  manifest: Manifest | null;
}

export interface Paged<T> {
  items: T[];
  nextCursor?: string;
}

export interface FidelityWarning {
  code: string;
  message: string;
  severity?: string;
}

export interface InventoryPage {
  id: string;
  title: string;
  parentPageId: string | null;
  ordinal: number;
  status: string;
  hidden: boolean;
  contentType: string | null;
  blocks: number;
  images: number;
  attachments: number;
  tables: number;
  unsupported: number;
  warnings: FidelityWarning[];
}

export interface InventoryTable {
  id: string;
  name: string;
  pageId: string;
  rows: number;
  columns: number;
  status: string;
  warnings: string[];
}

export interface Inventory {
  document: DocumentDetail;
  extractionJob: { id: string; status: string; startedAt: string | null; completedAt: string | null; createdAt: string } | null;
  pages: InventoryPage[];
  tables: InventoryTable[];
  images: Record<string, number>;
  attachments: Record<string, number>;
  stages: Array<{ type: string; status: string; count: number }>;
}

export interface PdfSettings {
  paperSize: "A4" | "LETTER";
  orientation: "PORTRAIT" | "LANDSCAPE";
  margins: { top: number; right: number; bottom: number; left: number };
  includeHeaderFooter: boolean;
  includePageNumbers: boolean;
  includeTableOfContents: boolean;
  imageQuality: number;
  pageBreakBehavior: "NATURAL" | "PRESERVE_SOURCE";
}

export interface ValidationResult {
  status: "VALIDATED" | "FAILED" | "NEEDS_REVIEW";
  pageCount?: number;
  fileSize: number;
  opensSuccessfully: boolean;
  textExtracted: boolean;
  requiredImagesPresent: boolean;
  pageOrderValid: boolean;
  unexpectedBlankPages: number;
  truncatedContentDetected: boolean;
  issues: string[];
}

export interface ExportJob {
  id: string;
  documentId: string;
  status: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED" | "NEEDS_REVIEW" | "CANCELLED";
  settings: PdfSettings;
  pageCount: number | null;
  fileSize: string | null;
  validationResult: ValidationResult | null;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  files?: Array<{ fileName: string; mimeType: string; fileSize: string }>;
}

export interface JobProgress {
  stage?: string;
  completed?: number;
  total?: number;
  message?: string;
}

export interface ExportProgress {
  exportJobId: string;
  status: ExportJob["status"];
  job: { id: string; status: string; progress: JobProgress | null; attemptCount: number; maxAttempts: number; updatedAt: string } | null;
}

export interface ActivityItem {
  id: string;
  level: "DEBUG" | "INFO" | "WARN" | "ERROR";
  stage: string | null;
  message: string;
  createdAt: string;
  documentId: string | null;
  exportJobId: string | null;
  documentTitle: string | null;
}

export interface DashboardSummary {
  totals: { documents: number; pages: number; processing: number; completedExports: number; failedJobs: number };
  recentActivity: ActivityItem[];
}

export const DEFAULT_PDF_SETTINGS: PdfSettings = {
  paperSize: "A4",
  orientation: "PORTRAIT",
  margins: { top: 20, right: 16, bottom: 20, left: 16 },
  includeHeaderFooter: true,
  includePageNumbers: true,
  includeTableOfContents: true,
  imageQuality: 0.85,
  pageBreakBehavior: "NATURAL",
};
