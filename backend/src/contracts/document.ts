import type { CodaProvider, CodaProviderPreference } from './coda.js';

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export interface RichTextMark {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  color?: string;
  backgroundColor?: string;
  href?: string;
}

export interface RichTextRun {
  text: string;
  marks?: RichTextMark[];
}

export interface DocumentBlockBase {
  id: string;
  ordinal: number;
  provider: CodaProvider;
  fidelityWarnings?: FidelityWarning[];
}

export interface FidelityWarning {
  code: string;
  message: string;
  sourceFeature?: string;
  severity: 'INFO' | 'WARNING';
}

export interface ParagraphBlock extends DocumentBlockBase {
  type: 'PARAGRAPH';
  runs: RichTextRun[];
}

export interface HeadingBlock extends DocumentBlockBase {
  type: 'HEADING';
  level: 1 | 2 | 3 | 4 | 5 | 6;
  runs: RichTextRun[];
}

export interface ListBlock extends DocumentBlockBase {
  type: 'LIST' | 'CHECKLIST';
  ordered: boolean;
  collapsible?: boolean;
  items: ListItem[];
}

export interface ListItem {
  checked?: boolean;
  runs: RichTextRun[];
  children?: ListItem[];
}

export interface CodeBlock extends DocumentBlockBase {
  type: 'CODE';
  language?: string;
  code: string;
}

export interface QuoteBlock extends DocumentBlockBase {
  type: 'QUOTE';
  variant?: 'STANDARD' | 'PULL';
  blocks: DocumentBlock[];
}

export interface CalloutBlock extends DocumentBlockBase {
  type: 'CALLOUT';
  tone?: string;
  blocks: DocumentBlock[];
}

export interface DividerBlock extends DocumentBlockBase {
  type: 'DIVIDER';
}

export interface TableBlock extends DocumentBlockBase {
  type: 'TABLE';
  tableId: string;
}

export interface ImageBlock extends DocumentBlockBase {
  type: 'IMAGE';
  assetId: string;
  caption?: string;
}

export interface AttachmentBlock extends DocumentBlockBase {
  type: 'ATTACHMENT';
  assetId: string;
  caption?: string;
}

export interface EmbedBlock extends DocumentBlockBase {
  type: 'EMBED';
  url?: string;
  title?: string;
  raw: JsonValue;
}

export interface PageReferenceBlock extends DocumentBlockBase {
  type: 'PAGE_REFERENCE';
  pageId: string;
  label: string;
}

export interface UnsupportedBlock extends DocumentBlockBase {
  type: 'UNSUPPORTED';
  rawSource: JsonValue;
  reason?: string;
}

export type DocumentBlock =
  | ParagraphBlock
  | HeadingBlock
  | ListBlock
  | CalloutBlock
  | CodeBlock
  | QuoteBlock
  | DividerBlock
  | TableBlock
  | ImageBlock
  | AttachmentBlock
  | EmbedBlock
  | PageReferenceBlock
  | UnsupportedBlock;

export interface NormalizedPage {
  id: string;
  title: string;
  ordinal: number;
  parentPageId?: string;
  provider: CodaProvider;
  fidelityWarnings?: FidelityWarning[];
  blocks: DocumentBlock[];
}

export interface NormalizedTableColumn {
  id: string;
  name: string;
  ordinal: number;
  valueType?: string;
}

export interface NormalizedTableRow {
  id: string;
  ordinal: number;
  values: Record<string, JsonValue>;
}

export interface NormalizedTable {
  id: string;
  pageId: string;
  name: string;
  ordinal: number;
  provider: CodaProvider;
  columns: NormalizedTableColumn[];
  rows: NormalizedTableRow[];
}

export interface NormalizedAsset {
  id: string;
  pageId: string;
  blockId?: string;
  tableRowId?: string;
  tableColumnId?: string;
  sourceKey: string;
  fileName: string;
  mimeType?: string;
  caption?: string;
  provider: CodaProvider;
  rawSource: JsonValue;
}

export interface NormalizedDocument {
  id: string;
  codaDocumentId: string;
  title: string;
  sourceUrl: string;
  providerPreference: CodaProviderPreference;
  pages: NormalizedPage[];
  tables: NormalizedTable[];
  images: NormalizedAsset[];
  attachments: NormalizedAsset[];
}
