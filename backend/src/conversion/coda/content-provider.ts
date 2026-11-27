import type { CodaProvider } from '../../contracts/coda.js';
import type { JsonValue } from '../../contracts/document.js';

export interface SourcePage {
  id: string;
  title: string;
  parentId?: string;
  metadata: { [key: string]: JsonValue };
}

export interface SourceTable {
  id: string;
  name: string;
  pageId?: string;
}

export interface SourceColumn {
  id: string;
  name: string;
  valueType?: string;
  format: JsonValue;
}

export interface SourceTableData {
  name: string;
  /** The row count Coda reports, used to check completeness. */
  declaredRowCount: number;
  metadata: { [key: string]: JsonValue };
  columns: SourceColumn[];
  rows: Array<{ id: string; values: { [columnId: string]: JsonValue } }>;
}

export interface SourceLine {
  style: string;
  text: string;
}

export interface CodaContentProvider {
  readonly provider: CodaProvider;
  /** In document order: a pre-order walk of the page tree. */
  listPages(documentId: string, signal?: AbortSignal): Promise<SourcePage[]>;
  listTables(documentId: string, signal?: AbortSignal): Promise<SourceTable[]>;
  readColumns(documentId: string, tableId: string, signal?: AbortSignal): Promise<SourceColumn[]>;
  readTable(documentId: string, tableId: string, signal?: AbortSignal): Promise<SourceTableData>;
  exportPageHtml(documentId: string, pageId: string, signal?: AbortSignal): Promise<string>;
  /** A second, lower-fidelity view of a page used only to detect omissions. */
  readPageLines(documentId: string, pageId: string, signal?: AbortSignal): Promise<SourceLine[]>;
}
