import type { DocumentBlock, FidelityWarning, JsonValue, ListItem, RichTextRun } from '../../contracts/document.js';

/**
 * Detail the contracts do not carry. It is additive and is stored in
 * DocumentBlock.content, which both extraction and rendering own.
 */
export interface RunDetail extends RichTextRun {
  code?: boolean;
}

export interface ListItemDetail extends ListItem {
  runs: RunDetail[];
  /** CSS list-style-type from the source, such as lower-roman. */
  marker?: string;
  /** Whether this item's own list is numbered. */
  ordered: boolean;
  /** Images, tables and other non-text content inside the item. */
  blocks?: ParsedBlock[];
  children?: ListItemDetail[];
}

export interface TableCell {
  header: boolean;
  columnSpan?: number;
  rowSpan?: number;
  align?: string;
  blocks: ParsedBlock[];
}

/** The table as it appears on the page: view columns, order and filtering. */
export interface TableSnapshot {
  caption?: string;
  headerHidden: boolean;
  columns: Array<{ codaColumnId?: string; widthPx?: number }>;
  headerRows: TableCell[][];
  rows: TableCell[][];
}

type Draft<T> = T extends unknown ? Omit<T, 'id' | 'ordinal' | 'provider'> : never;

/** A block before it has database IDs. `assetId` holds the asset's sourceKey. */
export type ParsedBlock = Draft<Exclude<DocumentBlock, { type: 'TABLE' | 'QUOTE' | 'CALLOUT' | 'LIST' | 'CHECKLIST' }>> & {
  align?: string;
} | {
  type: 'LIST' | 'CHECKLIST';
  ordered: boolean;
  items: ListItemDetail[];
  fidelityWarnings?: FidelityWarning[];
} | {
  type: 'QUOTE' | 'CALLOUT';
  blocks: ParsedBlock[];
  variant?: 'STANDARD' | 'PULL';
  fidelityWarnings?: FidelityWarning[];
} | {
  type: 'TABLE';
  /** Coda grid ID; replaced by the DocumentTable ID when stored. */
  tableId: string;
  snapshot: TableSnapshot;
  fidelityWarnings?: FidelityWarning[];
};

export interface ParsedAsset {
  kind: 'IMAGE' | 'ATTACHMENT';
  sourceKey: string;
  url: string;
  fileName: string;
  codaAssetId?: string;
  mimeType?: string;
  declaredSize?: number;
  widthPx?: number;
  heightPx?: number;
  raw: Record<string, JsonValue>;
}

export interface ParsedPage {
  blocks: ParsedBlock[];
  assets: ParsedAsset[];
  warnings: FidelityWarning[];
}
