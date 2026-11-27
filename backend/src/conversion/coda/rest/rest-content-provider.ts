import type { JsonValue } from '../../../contracts/document.js';
import type { Downloader } from '../../net/safe-fetch.js';
import { safeDownload } from '../../net/safe-fetch.js';
import type { CodaContentProvider, SourceColumn, SourceLine, SourcePage, SourceTable, SourceTableData } from '../content-provider.js';
import { CodaError } from '../errors.js';
import { abortableSleep } from '../retry.js';
import type { CodaRestClient } from './rest-client.js';

const MAX_EXPORT_BYTES = 50 * 1024 * 1024;

interface RestPage {
  id: string;
  name: string;
  subtitle?: string;
  contentType?: string;
  isHidden?: boolean;
  isEffectivelyHidden?: boolean;
  browserLink?: string;
  parent?: { id: string };
}

interface RestColumn {
  id: string;
  name: string;
  format?: { type?: string };
}

interface ExportStatus {
  status: string;
  downloadLink?: string;
}

export interface RestProviderOptions {
  download?: Downloader;
  pollIntervalMs?: number;
  maxPolls?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

async function collect<T>(items: AsyncIterable<T>): Promise<T[]> {
  const all: T[] = [];
  for await (const item of items) all.push(item);
  return all;
}

/** Rejects anything that is not readable HTML, so it is never stored as content. */
function readHtml(data: Buffer): string {
  let text: string | undefined;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    text = undefined;
  }
  if (text === undefined || text.includes('\u0000') || (text.trim() !== '' && !text.trimStart().startsWith('<'))) {
    throw new CodaError('BAD_RESPONSE', 'The downloaded page export is not readable HTML.', { retryable: true });
  }
  return text;
}

export class RestContentProvider implements CodaContentProvider {
  readonly provider = 'REST' as const;

  constructor(
    private readonly client: CodaRestClient,
    private readonly options: RestProviderOptions = {},
  ) {}

  async listPages(documentId: string, signal?: AbortSignal): Promise<SourcePage[]> {
    const pages = await collect(
      this.client.list<RestPage>(['docs', documentId, 'pages'], { limit: 100 }, signal),
    );
    return pages.map((page) => ({
      id: page.id,
      title: page.name,
      parentId: page.parent?.id,
      metadata: {
        contentType: page.contentType ?? null,
        subtitle: page.subtitle ?? null,
        isHidden: page.isHidden ?? false,
        isEffectivelyHidden: page.isEffectivelyHidden ?? false,
        browserLink: page.browserLink ?? null,
      },
    }));
  }

  async listTables(documentId: string, signal?: AbortSignal): Promise<SourceTable[]> {
    const tables = await collect(
      this.client.list<{ id: string; name: string; parent?: { id: string } }>(
        ['docs', documentId, 'tables'],
        { limit: 100 },
        signal,
      ),
    );
    return tables.map((table) => ({ id: table.id, name: table.name, pageId: table.parent?.id }));
  }

  async readColumns(documentId: string, tableId: string, signal?: AbortSignal): Promise<SourceColumn[]> {
    const columns = await collect(
      this.client.list<RestColumn>(['docs', documentId, 'tables', tableId, 'columns'], { limit: 100 }, signal),
    );
    return columns.map((column) => ({
      id: column.id,
      name: column.name,
      valueType: column.format?.type,
      format: column as unknown as JsonValue,
    }));
  }

  async readTable(documentId: string, tableId: string, signal?: AbortSignal): Promise<SourceTableData> {
    const meta = await this.client.get<{ [key: string]: JsonValue }>(['docs', documentId, 'tables', tableId], {}, signal);
    const columns = await this.readColumns(documentId, tableId, signal);
    // Not sortBy=natural: that would silently drop hidden and filtered rows.
    const rows = await collect(
      this.client.list<{ id: string; values: { [columnId: string]: JsonValue } }>(
        ['docs', documentId, 'tables', tableId, 'rows'],
        { limit: 200, valueFormat: 'rich', visibleOnly: false },
        signal,
      ),
    );
    return {
      name: String(meta.name ?? ''),
      declaredRowCount: Number(meta.rowCount),
      metadata: meta,
      columns,
      rows: rows.map((row) => ({ id: row.id, values: row.values })),
    };
  }

  async exportPageHtml(documentId: string, pageId: string, signal?: AbortSignal): Promise<string> {
    let requestId: string;
    try {
      requestId = (await this.client.beginPageExport(documentId, pageId, signal)).id;
    } catch (error) {
      if (error instanceof CodaError && error.code === 'FORBIDDEN') {
        throw new CodaError(
          'FORBIDDEN',
          'Coda refused the page export. Exporting uses a POST request, which the token may not be allowed to send.',
          { status: error.status },
        );
      }
      throw error;
    }

    const interval = this.options.pollIntervalMs ?? 1500;
    const maxPolls = this.options.maxPolls ?? 80;
    const sleep = this.options.sleep ?? abortableSleep;
    for (let poll = 1; poll <= maxPolls; poll += 1) {
      await sleep(interval, signal);
      let state: ExportStatus;
      try {
        state = await this.client.get<ExportStatus>(['docs', documentId, 'pages', pageId, 'export', requestId], {}, signal);
      } catch (error) {
        // A new export request may not be visible to the status endpoint yet.
        if (error instanceof CodaError && error.code === 'NOT_FOUND' && poll <= 5) continue;
        throw error;
      }
      if (state.status === 'failed') {
        throw new CodaError('UNAVAILABLE', 'Coda reported that the page export failed.', { retryable: true });
      }
      if (state.status === 'complete' && state.downloadLink) {
        const file = await (this.options.download ?? safeDownload)(state.downloadLink, {
          maxBytes: MAX_EXPORT_BYTES,
          signal,
        });
        return readHtml(file.data);
      }
    }
    throw new CodaError('UNAVAILABLE', 'The page export did not finish in time.', { retryable: true });
  }

  async readPageLines(documentId: string, pageId: string, signal?: AbortSignal): Promise<SourceLine[]> {
    const items = await collect(
      this.client.list<{ itemContent?: { style?: string; content?: string } }>(
        ['docs', documentId, 'pages', pageId, 'content'],
        { limit: 500 },
        signal,
      ),
    );
    return items.map((item) => ({
      style: item.itemContent?.style ?? '',
      text: item.itemContent?.content ?? '',
    }));
  }
}
