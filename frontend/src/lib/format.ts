export function formatBytes(value: number | string | null | undefined): string {
  const bytes = Number(value ?? 0);
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const amount = bytes / 1024 ** index;
  return `${amount >= 10 || index === 0 ? amount.toFixed(0) : amount.toFixed(1)} ${units[index]}`;
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function percent(done: number, total: number): number {
  return total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
}

const LABELS: Record<string, string> = {
  DOCUMENT_DISCOVERY: "Document discovery",
  PAGE_EXTRACTION: "Page extraction",
  TABLE_EXTRACTION: "Table extraction",
  IMAGE_PROCESSING: "Image downloads",
  ATTACHMENT_DOWNLOAD: "Attachment downloads",
  PDF_GENERATION: "PDF generation",
  PDF_MERGING: "PDF merging",
  PDF_VALIDATION: "PDF validation",
  NEEDS_REVIEW: "Needs review",
  DISCOVERED: "Discovered",
  PROCESSING: "Processing",
  COMPLETED: "Completed",
  PENDING: "Pending",
  FAILED: "Failed",
  CANCELLED: "Cancelled",
  ACTIVE: "Active",
  INVALID: "Invalid",
  REVOKED: "Revoked",
  render: "Rendering pages",
  merge: "Merging",
  validate: "Validating",
};

export const label = (value: string | null | undefined): string => (value ? (LABELS[value] ?? value) : "—");
