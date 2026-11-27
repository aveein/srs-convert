import { load } from 'cheerio';
import type { PdfExportSettings } from '../../contracts/export-settings.js';
import type { RichTextMark } from '../../contracts/document.js';
import { safeHref } from '../normalize/html-normalizer.js';
import type { ListItemDetail, ParsedBlock, RunDetail, TableCell, TableSnapshot } from '../normalize/model.js';
import { paperSize } from './settings.js';

/** A stored block: the normalizer's shape, with database IDs for assets and tables. */
export type StoredBlock = ParsedBlock & { tableId?: string | null };

export interface RenderImage {
  /** A data: URL, or undefined when the file could not be downloaded. */
  src?: string;
  fileName: string;
  caption?: string;
  widthPx?: number;
}

export interface RenderAttachment {
  fileName: string;
  available: boolean;
}

export interface PageRenderInput {
  title: string;
  /** 0 for a top-level page. */
  depth: number;
  hidden: boolean;
  blocks: StoredBlock[];
  images: Map<string, RenderImage>;
  attachments: Map<string, RenderAttachment>;
}

export interface TocEntry {
  title: string;
  depth: number;
  pageNumber: number;
}

const SAFE_COLOR = /^(#[0-9a-f]{3,8}|[a-z]+|(rgb|hsl)a?\([\d\s.,%]+\))$/i;
const ALIGN = new Set(['left', 'right', 'center', 'justify', 'start', 'end']);

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const color = (value: string | undefined) => (value && SAFE_COLOR.test(value.trim()) ? value.trim() : undefined);
const alignStyle = (align: string | undefined) =>
  align && ALIGN.has(align.toLowerCase()) ? ` style="text-align:${align.toLowerCase()}"` : '';

function mergedMarks(run: RunDetail): RichTextMark & { code?: boolean } {
  return Object.assign({}, ...(run.marks ?? []), run.code ? { code: true } : {});
}

export function renderRuns(runs: RunDetail[] | undefined): string {
  return (runs ?? [])
    .map((run) => {
      const marks = mergedMarks(run);
      let html = escapeHtml(run.text).replace(/\n/g, '<br>');
      if (marks.code) html = `<code>${html}</code>`;
      if (marks.bold) html = `<strong>${html}</strong>`;
      if (marks.italic) html = `<em>${html}</em>`;
      if (marks.underline) html = `<u>${html}</u>`;
      if (marks.strikethrough) html = `<s>${html}</s>`;
      const styles = [
        color(marks.color) ? `color:${color(marks.color)}` : '',
        color(marks.backgroundColor) ? `background-color:${color(marks.backgroundColor)}` : '',
      ].filter(Boolean);
      if (styles.length > 0) html = `<span style="${styles.join(';')}">${html}</span>`;
      const href = safeHref(marks.href);
      if (href) html = `<a href="${escapeHtml(href)}">${html}</a>`;
      return html;
    })
    .join('');
}

const LIST_MARKERS = new Set([
  'disc', 'circle', 'square', 'decimal', 'decimal-leading-zero', 'lower-alpha', 'upper-alpha',
  'lower-latin', 'upper-latin', 'lower-roman', 'upper-roman', 'lower-greek', 'none',
]);

class PageRenderer {
  constructor(private readonly input: PageRenderInput) {}

  blocks(blocks: StoredBlock[] | undefined): string {
    return (blocks ?? []).map((block) => this.block(block)).join('\n');
  }

  private block(block: StoredBlock): string {
    switch (block.type) {
      case 'PARAGRAPH': {
        const runs = renderRuns(block.runs);
        return `<p${alignStyle(block.align)}>${runs || '&nbsp;'}</p>`;
      }
      case 'HEADING': {
        // The page title is the h1, so source headings move down one level.
        const level = Math.min(6, Math.max(2, block.level + 1));
        return `<h${level}${alignStyle(block.align)}>${renderRuns(block.runs)}</h${level}>`;
      }
      case 'LIST':
      case 'CHECKLIST':
        return this.list(block.items, block.ordered, block.type === 'CHECKLIST');
      case 'CODE':
        return `<pre class="code"${block.language ? ` data-language="${escapeHtml(block.language)}"` : ''}><code>${escapeHtml(block.code)}</code></pre>`;
      case 'QUOTE':
        return `<blockquote class="${block.variant === 'PULL' ? 'pull' : 'standard'}">${this.blocks(block.blocks)}</blockquote>`;
      case 'CALLOUT':
        return `<aside class="callout">${this.blocks(block.blocks)}</aside>`;
      case 'DIVIDER':
        return '<hr>';
      case 'TABLE':
        return this.table(block.snapshot);
      case 'IMAGE':
        return this.image(block.assetId, block.caption);
      case 'ATTACHMENT': {
        const file = this.input.attachments.get(block.assetId);
        const name = block.caption || file?.fileName || 'Attachment';
        const note = file?.available ? '' : ' <span class="missing">(not downloaded)</span>';
        return `<p class="attachment"><span class="attachment-label">Attachment:</span> ${escapeHtml(name)}${note}</p>`;
      }
      case 'EMBED': {
        const href = safeHref(block.url);
        const label = escapeHtml(block.title || block.url || 'Embedded content');
        return `<p class="embed"><span class="embed-label">Embedded content:</span> ${href ? `<a href="${escapeHtml(href)}">${label}</a>` : label}</p>`;
      }
      case 'PAGE_REFERENCE':
        return `<p class="page-ref">See page: ${escapeHtml(block.label)}</p>`;
      case 'UNSUPPORTED': {
        // Raw source is never inserted as HTML. Its text is kept so nothing is lost.
        const text = typeof block.rawSource === 'string' ? load(block.rawSource).root().text().trim() : '';
        const reason = block.reason ? `: ${escapeHtml(block.reason)}` : '';
        return `<div class="unsupported"><p class="unsupported-label">Content that could not be fully converted${reason}</p>${text ? `<p>${escapeHtml(text)}</p>` : ''}</div>`;
      }
      default:
        return '';
    }
  }

  private list(items: ListItemDetail[], ordered: boolean, checklist: boolean): string {
    const tag = ordered ? 'ol' : 'ul';
    const body = items
      .map((item) => {
        const marker = item.marker && LIST_MARKERS.has(item.marker) ? ` style="list-style-type:${item.marker}"` : '';
        const box =
          item.checked === undefined ? '' : `<span class="check">${item.checked ? '&#9745;' : '&#9744;'}</span> `;
        const runs = renderRuns(item.runs);
        const nested = item.children?.length
          ? this.list(item.children, item.children[0]?.ordered ?? ordered, checklist)
          : '';
        const checked = item.checked ? ' class="checked"' : '';
        return `<li${marker}${checked}>${box}${runs ? `<span class="item-text">${runs}</span>` : ''}${this.blocks(item.blocks)}${nested}</li>`;
      })
      .join('');
    return `<${tag} class="${checklist ? 'checklist' : 'list'}">${body}</${tag}>`;
  }

  private cell(cell: TableCell, tag: 'td' | 'th'): string {
    const span = [
      cell.columnSpan && cell.columnSpan > 1 ? ` colspan="${cell.columnSpan}"` : '',
      cell.rowSpan && cell.rowSpan > 1 ? ` rowspan="${cell.rowSpan}"` : '',
    ].join('');
    const align = cell.align && ALIGN.has(cell.align.toLowerCase()) ? ` style="text-align:${cell.align.toLowerCase()}"` : '';
    return `<${tag}${span}${align}>${this.blocks(cell.blocks)}</${tag}>`;
  }

  private table(snapshot: TableSnapshot): string {
    const widths = snapshot.columns.map((c) => c.widthPx ?? 0);
    const total = widths.reduce((sum, w) => sum + w, 0);
    const cols =
      total > 0 && widths.every((w) => w > 0)
        ? `<colgroup>${widths.map((w) => `<col style="width:${((w / total) * 100).toFixed(2)}%">`).join('')}</colgroup>`
        : '';
    const head =
      !snapshot.headerHidden && snapshot.headerRows.length > 0
        ? `<thead>${snapshot.headerRows.map((row) => `<tr>${row.map((c) => this.cell(c, 'th')).join('')}</tr>`).join('')}</thead>`
        : '';
    const body = snapshot.rows
      .map((row) => `<tr>${row.map((c) => this.cell(c, c.header ? 'th' : 'td')).join('')}</tr>`)
      .join('');
    const caption = snapshot.caption ? `<caption>${escapeHtml(snapshot.caption)}</caption>` : '';
    return `<table>${caption}${cols}${head}<tbody>${body}</tbody></table>`;
  }

  private image(assetId: string, blockCaption?: string): string {
    const image = this.input.images.get(assetId);
    const caption = blockCaption || image?.caption;
    const figcaption = caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : '';
    if (!image?.src) {
      const name = escapeHtml(image?.fileName ?? 'image');
      return `<figure class="image missing-image"><p class="missing">Image not available: ${name}</p>${figcaption}</figure>`;
    }
    const width = image.widthPx && image.widthPx > 0 ? ` style="width:${Math.round(image.widthPx)}px"` : '';
    return `<figure class="image"><img src="${image.src}" alt="${escapeHtml(caption ?? image.fileName)}"${width}>${figcaption}</figure>`;
  }
}

/** Shared print styles. The page size and margins come from the export settings. */
export function stylesheet(settings: PdfExportSettings): string {
  const { width, height } = paperSize(settings);
  const m = settings.margins;
  const keepTogether = settings.pageBreakBehavior === 'PRESERVE_SOURCE';
  return `
@page { size: ${width}mm ${height}mm; margin: ${m.top}mm ${m.right}mm ${m.bottom}mm ${m.left}mm; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; font-family: "Liberation Sans", Arial, "Noto Sans", "DejaVu Sans", sans-serif; font-size: 10.5pt; line-height: 1.5; color: #1f2328; overflow-wrap: anywhere; }
h1, h2, h3, h4, h5, h6 { line-height: 1.25; margin: 1.1em 0 0.45em; break-after: avoid; page-break-after: avoid; font-weight: 600; }
h1.page-title { font-size: 20pt; margin-top: 0; padding-bottom: 0.25em; border-bottom: 1px solid #d0d7de; }
h2 { font-size: 16pt; } h3 { font-size: 13.5pt; } h4 { font-size: 12pt; } h5 { font-size: 11pt; } h6 { font-size: 10.5pt; color: #57606a; }
p { margin: 0 0 0.6em; orphans: 3; widows: 3; }
a { color: #0969da; text-decoration: underline; }
code { font-family: "Liberation Mono", "DejaVu Sans Mono", monospace; font-size: 0.92em; background: #f6f8fa; padding: 0 0.2em; border-radius: 3px; }
pre.code { white-space: pre-wrap; overflow-wrap: anywhere; background: #f6f8fa; border: 1px solid #d0d7de; border-radius: 4px; padding: 0.6em 0.8em; font-size: 9pt; margin: 0 0 0.8em; ${keepTogether ? 'break-inside: avoid;' : ''} }
pre.code code { background: none; padding: 0; }
blockquote { margin: 0 0 0.8em; padding: 0.1em 0 0.1em 0.9em; border-left: 3px solid #d0d7de; color: #424a53; ${keepTogether ? 'break-inside: avoid;' : ''} }
blockquote.pull { font-size: 1.15em; font-style: italic; border-left-color: #8c959f; }
aside.callout { margin: 0 0 0.8em; padding: 0.6em 0.8em; background: #f1f6fd; border: 1px solid #c8dcf5; border-radius: 4px; ${keepTogether ? 'break-inside: avoid;' : ''} }
hr { border: 0; border-top: 1px solid #d0d7de; margin: 1em 0; }
ul, ol { margin: 0 0 0.6em; padding-left: 1.6em; }
li { margin: 0.15em 0; }
ul.checklist { list-style: none; padding-left: 0.4em; }
ul.checklist ul.checklist { padding-left: 1.4em; }
li.checked > .item-text { color: #57606a; text-decoration: line-through; }
.check { font-family: "DejaVu Sans", sans-serif; }
table { width: 100%; border-collapse: collapse; margin: 0 0 0.9em; font-size: 9pt; }
caption { caption-side: top; text-align: left; font-weight: 600; margin-bottom: 0.3em; }
thead { display: table-header-group; }
tr { break-inside: avoid; page-break-inside: avoid; }
th, td { border: 1px solid #d0d7de; padding: 0.3em 0.45em; vertical-align: top; text-align: left; }
th { background: #f6f8fa; font-weight: 600; }
td p:last-child, th p:last-child { margin-bottom: 0; }
figure.image { margin: 0 0 0.9em; break-inside: avoid; page-break-inside: avoid; }
figure.image img { display: block; max-width: 100%; height: auto; }
figcaption { font-size: 9pt; color: #57606a; margin-top: 0.3em; }
.missing { color: #9a6700; font-style: italic; }
.attachment-label, .embed-label { font-weight: 600; }
.unsupported { border: 1px dashed #bf8700; padding: 0.4em 0.6em; margin: 0 0 0.8em; }
.unsupported-label { font-size: 9pt; color: #9a6700; font-weight: 600; }
.hidden-note { font-size: 9pt; color: #57606a; margin: -0.3em 0 0.8em; }
.cover { padding-top: 30%; }
.cover h1 { font-size: 28pt; border: 0; margin-bottom: 0.3em; }
.cover .source { color: #57606a; font-size: 10pt; overflow-wrap: anywhere; }
.toc { break-before: page; }
.toc h2 { margin-top: 0; }
.toc ol { list-style: none; padding: 0; margin: 0; }
.toc li { display: flex; align-items: baseline; gap: 0.4em; margin: 0.12em 0; break-inside: avoid; }
.toc .toc-title { flex: 0 1 auto; }
.toc .toc-dots { flex: 1 1 auto; border-bottom: 1px dotted #8c959f; min-width: 1em; transform: translateY(-0.25em); }
.toc .toc-page { flex: 0 0 auto; font-variant-numeric: tabular-nums; }
`;
}

function documentShell(title: string, settings: PdfExportSettings, body: string): string {
  // Nothing on the page may load from the network; images arrive as data: URLs.
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:">
<title>${escapeHtml(title)}</title><style>${stylesheet(settings)}</style></head>
<body>${body}</body></html>`;
}

/** One Coda page as a printable document. */
export function renderPageHtml(input: PageRenderInput, settings: PdfExportSettings): string {
  const renderer = new PageRenderer(input);
  const hiddenNote = input.hidden ? '<p class="hidden-note">This page is hidden in Coda.</p>' : '';
  return documentShell(
    input.title,
    settings,
    `<h1 class="page-title">${escapeHtml(input.title)}</h1>${hiddenNote}${renderer.blocks(input.blocks)}`,
  );
}

/** The title page, followed by the table of contents when it is enabled. */
export function renderFrontMatterHtml(
  document: { title: string; sourceUrl: string; generatedAt: Date },
  toc: TocEntry[] | undefined,
  settings: PdfExportSettings,
): string {
  const cover = `<section class="cover"><h1>${escapeHtml(document.title)}</h1>
<p class="source">${escapeHtml(document.sourceUrl)}</p>
<p class="source">Generated ${escapeHtml(document.generatedAt.toISOString().slice(0, 10))}</p></section>`;
  const contents = toc
    ? `<section class="toc"><h2>Contents</h2><ol>${toc
        .map(
          (entry) =>
            `<li style="padding-left:${Math.min(entry.depth, 8) * 1.1}em"><span class="toc-title">${escapeHtml(entry.title)}</span><span class="toc-dots"></span><span class="toc-page">${entry.pageNumber}</span></li>`,
        )
        .join('')}</ol></section>`
    : '';
  return documentShell(document.title, settings, cover + contents);
}

/**
 * Page header and footer for the merged PDF: one sheet per page, drawn over the
 * content in the margins, so numbering runs across the whole document.
 */
export function renderOverlayHtml(
  pages: number,
  options: { title: string; header: boolean; numbers: boolean; skipFirst: number },
  settings: PdfExportSettings,
): string {
  const { width, height } = paperSize(settings);
  const m = settings.margins;
  const sheets: string[] = [];
  for (let page = 1; page <= pages; page += 1) {
    const skip = page <= options.skipFirst;
    const header = options.header && !skip ? `<div class="h">${escapeHtml(options.title)}</div>` : '';
    const footer = options.numbers && !skip ? `<div class="f">Page ${page} of ${pages}</div>` : '';
    sheets.push(`<div class="sheet">${header}${footer}</div>`);
  }
  const css = `@page { size: ${width}mm ${height}mm; margin: 0; }
body { margin: 0; font-family: "Liberation Sans", Arial, "Noto Sans", sans-serif; font-size: 8pt; color: #57606a; }
.sheet { position: relative; width: ${width}mm; height: ${height}mm; overflow: hidden; break-after: page; }
.sheet:last-child { break-after: auto; }
.h, .f { position: absolute; left: ${m.left}mm; right: ${m.right}mm; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.h { top: ${Math.max(m.top / 2 - 2, 2)}mm; }
.f { bottom: ${Math.max(m.bottom / 2 - 2, 2)}mm; text-align: center; }`;
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>${css}</style></head><body>${sheets.join('')}</body></html>`;
}
