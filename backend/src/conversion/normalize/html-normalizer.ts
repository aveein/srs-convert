import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import type { FidelityWarning, RichTextMark } from '../../contracts/document.js';
import type {
  ListItemDetail,
  ParsedAsset,
  ParsedBlock,
  ParsedPage,
  RunDetail,
  TableCell,
  TableSnapshot,
} from './model.js';

const CONTAINERS = new Set(['div', 'section', 'article', 'main', 'body', 'html', 'figure', 'header', 'footer']);
const INLINE = new Set(['span', 'a', 'b', 'strong', 'i', 'em', 'u', 's', 'del', 'strike', 'code', 'mark', 'sub', 'sup', 'font', 'br']);
const BLOB_HOST = 'codahosted.io';
const SAFE_COLOR = /^(#[0-9a-f]{3,8}|[a-z]+|(rgb|hsl)a?\([\d\s.,%]+\))$/i;
const IGNORED_STYLES = new Set(['display', 'width', 'height', 'vertical-align', 'list-style-type', 'border-collapse', 'white-space']);

interface Marks extends RichTextMark {
  code?: boolean;
}

export function shortHash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 24);
}

export function safeHref(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function isBlobUrl(value: string): boolean {
  try {
    return new URL(value).hostname === BLOB_HOST;
  } catch {
    return false;
  }
}

export function parseStyle(value: string | undefined): Map<string, string> {
  const styles = new Map<string, string>();
  for (const declaration of (value ?? '').split(';')) {
    const colon = declaration.indexOf(':');
    if (colon < 0) continue;
    const name = declaration.slice(0, colon).trim().toLowerCase();
    const text = declaration.slice(colon + 1).trim();
    if (name && text) styles.set(name, text);
  }
  return styles;
}

const isElement = (node: AnyNode): node is Element =>
  node.type === 'tag' || node.type === 'script' || node.type === 'style';
const isText = (node: AnyNode): boolean => node.type === 'text';
const textData = (node: AnyNode): string => ('data' in node ? String(node.data) : '');

class Parser {
  readonly assets = new Map<string, ParsedAsset>();
  private readonly warnings = new Map<string, FidelityWarning>();

  constructor(
    private readonly keyPrefix: string,
    private readonly outerHtml: (node: Element) => string,
  ) {}

  warn(code: string, message: string, sourceFeature?: string): void {
    this.warnings.set(`${code}:${sourceFeature ?? ''}`, { code, message, sourceFeature, severity: 'WARNING' });
  }

  allWarnings(): FidelityWarning[] {
    return [...this.warnings.values()];
  }

  /** Parses mixed content, keeping loose inline text in paragraphs. */
  blocks(nodes: AnyNode[], marks: Marks = {}, align?: string): ParsedBlock[] {
    const result: ParsedBlock[] = [];
    let runs: RunDetail[] = [];
    const extra: ParsedBlock[] = [];
    const flush = () => {
      if (runs.some((run) => run.text.trim() !== '')) {
        result.push({ type: 'PARAGRAPH', runs: mergeRuns(runs), ...(align ? { align } : {}) });
      }
      runs = [];
      result.push(...extra.splice(0));
    };

    for (const node of nodes) {
      if (isText(node)) {
        runs.push(...this.textRun(textData(node), marks));
        continue;
      }
      if (!isElement(node)) continue;
      if (INLINE.has(node.name)) {
        this.inline(node, marks, runs, (block) => {
          flush();
          result.push(block);
        });
        continue;
      }
      flush();
      result.push(...this.element(node, marks));
    }
    flush();
    return result;
  }

  private element(node: Element, inherited: Marks): ParsedBlock[] {
    const style = parseStyle(node.attribs.style);
    const align = style.get('text-align');
    const marks = this.marks(node, inherited);
    const name = node.name;

    if (name === 'head') return [];
    if (name === 'img') return [this.image(node)];
    if (name === 'hr') return [{ type: 'DIVIDER' }];
    if (name === 'ol' || name === 'ul') return [this.list(node, marks)];
    if (name === 'table') return [this.table(node, marks)];
    if (/^h[1-6]$/.test(name)) {
      const extra: ParsedBlock[] = [];
      const runs: RunDetail[] = [];
      for (const child of node.children) this.collectInline(child, marks, runs, extra);
      const level = Number(name[1]) as 1 | 2 | 3 | 4 | 5 | 6;
      return [{ type: 'HEADING', level, runs: mergeRuns(runs), ...(align ? { align } : {}) }, ...extra];
    }
    if (name === 'pre') {
      const language = /language-([\w+-]+)/.exec(this.outerHtml(node))?.[1];
      return [{ type: 'CODE', code: rawText(node), ...(language ? { language } : {}) }];
    }
    if (name === 'blockquote') return [{ type: 'QUOTE', blocks: this.blocks(node.children, marks, align) }];
    if (name === 'p' || CONTAINERS.has(name)) {
      const children = this.blocks(node.children, marks, align);
      // An empty line is meaningful spacing in the source.
      const emptyLine = children.length === 0 && node.children.some((c) => isElement(c) && c.name === 'br');
      return emptyLine ? [{ type: 'PARAGRAPH', runs: [] }] : children;
    }
    return [this.unsupported(node, `Unsupported HTML element <${name}>.`)];
  }

  private unsupported(node: Element, reason: string): ParsedBlock {
    this.warn('UNSUPPORTED_ELEMENT', reason, node.name);
    return { type: 'UNSUPPORTED', reason, rawSource: this.outerHtml(node) };
  }

  private textRun(text: string, marks: Marks): RunDetail[] {
    const value = text.replace(/[\t\r\n ]+/g, ' ');
    if (value === '') return [];
    const { code, ...rest } = marks;
    return [
      {
        text: value,
        ...(Object.keys(rest).length ? { marks: [rest] } : {}),
        ...(code ? { code: true } : {}),
      },
    ];
  }

  private marks(node: Element, inherited: Marks): Marks {
    const marks: Marks = { ...inherited };
    const name = node.name;
    if (name === 'b' || name === 'strong') marks.bold = true;
    if (name === 'i' || name === 'em') marks.italic = true;
    if (name === 'u') marks.underline = true;
    if (name === 's' || name === 'del' || name === 'strike') marks.strikethrough = true;
    if (name === 'code') marks.code = true;
    if (name === 'sub' || name === 'sup') this.warn('SCRIPT_POSITION', 'Subscript or superscript position is not kept.', name);

    for (const [property, value] of parseStyle(node.attribs.style)) {
      if (property === 'font-weight') marks.bold = value === 'bold' || value === 'bolder' || Number(value) >= 600;
      else if (property === 'font-style') marks.italic = value === 'italic' || value === 'oblique';
      else if (property === 'text-decoration' || property === 'text-decoration-line') {
        if (value.includes('underline')) marks.underline = true;
        if (value.includes('line-through')) marks.strikethrough = true;
      } else if (property === 'color' || property === 'background-color') {
        if (SAFE_COLOR.test(value)) marks[property === 'color' ? 'color' : 'backgroundColor'] = value;
        else this.warn('STYLE_IGNORED', `A ${property} value could not be kept.`, property);
      } else if (property === 'font-family') {
        if (/mono|courier|consolas/i.test(value)) marks.code = true;
      } else if (
        !IGNORED_STYLES.has(property) &&
        !/^(margin|padding|border|text-align|font-size|line-height)/.test(property)
      ) {
        this.warn('STYLE_IGNORED', `The style "${property}" is not reproduced.`, property);
      }
    }
    for (const key of ['bold', 'italic'] as const) if (marks[key] === false) delete marks[key];
    return marks;
  }

  private inline(node: Element, inherited: Marks, runs: RunDetail[], emitBlock: (block: ParsedBlock) => void): void {
    if (node.name === 'br') {
      const { code: _code, ...marks } = inherited;
      runs.push({ text: '\n', ...(Object.keys(marks).length ? { marks: [marks] } : {}) });
      return;
    }
    const marks = this.marks(node, inherited);
    if (node.name === 'a') {
      const href = safeHref(node.attribs.href);
      if (node.attribs.href && !href) this.warn('LINK_REMOVED', 'A link with an unsupported address was kept as text.', 'a');
      if (href && isBlobUrl(href)) {
        // Inferred: a link to a hosted file is an attachment. Not yet observed.
        const name = rawText(node).trim() || 'attachment';
        const sourceKey = `${this.keyPrefix}:file:${shortHash(href)}`;
        this.assets.set(sourceKey, { kind: 'ATTACHMENT', sourceKey, url: href, fileName: name, raw: { url: href } });
        if (!node.children.some((c) => isElement(c) && c.name === 'img')) {
          emitBlock({ type: 'ATTACHMENT', assetId: sourceKey, caption: name });
          return;
        }
      }
      if (href) marks.href = href;
    }
    for (const child of node.children) {
      if (isText(child)) runs.push(...this.textRun(textData(child), marks));
      else if (isElement(child)) {
        if (INLINE.has(child.name)) this.inline(child, marks, runs, emitBlock);
        else for (const block of this.element(child, marks)) emitBlock(block);
      }
    }
  }

  private collectInline(node: AnyNode, marks: Marks, runs: RunDetail[], blocks: ParsedBlock[]): void {
    if (isText(node)) runs.push(...this.textRun(textData(node), marks));
    else if (isElement(node)) {
      if (INLINE.has(node.name)) this.inline(node, marks, runs, (block) => blocks.push(block));
      else blocks.push(...this.element(node, marks));
    }
  }

  private image(node: Element): ParsedBlock {
    const attributes = node.attribs;
    let url: URL;
    try {
      url = new URL(attributes.src ?? '');
      if (url.protocol !== 'https:') throw new Error('not https');
    } catch {
      return this.unsupported(node, 'An image has no downloadable https address.');
    }
    const blobId = attributes['data-coda-blob-id'];
    const sourceKey = `${this.keyPrefix}:img:${shortHash(blobId ?? url.toString())}`;
    const alt = attributes.alt?.trim();
    const number = (value: string | undefined) => (value && Number(value) > 0 ? Number(value) : undefined);
    const mimeType = attributes['data-coda-mime-type'];
    this.assets.set(sourceKey, {
      kind: 'IMAGE',
      sourceKey,
      url: url.toString(),
      fileName: alt || blobId || 'image',
      codaAssetId: blobId,
      mimeType,
      declaredSize: number(attributes['data-coda-size']),
      widthPx: number(attributes.width),
      heightPx: number(attributes.height),
      raw: {
        url: url.toString(),
        declaredSize: number(attributes['data-coda-size']) ?? null,
        widthPx: number(attributes.width) ?? null,
        heightPx: number(attributes.height) ?? null,
      },
    });
    return { type: 'IMAGE', assetId: sourceKey };
  }

  private list(node: Element, marks: Marks): ParsedBlock {
    const items = this.listItems(node, marks);
    const checklist = items.length > 0 && items.every((item) => item.checked !== undefined);
    return { type: checklist ? 'CHECKLIST' : 'LIST', ordered: node.name === 'ol', items };
  }

  private listItems(list: Element, inherited: Marks): ListItemDetail[] {
    const ordered = list.name === 'ol';
    const items: ListItemDetail[] = [];
    const nest = (children: ListItemDetail[]) => {
      let parent = items.at(-1);
      if (!parent) {
        // A list that starts indented still needs somewhere to hang.
        parent = { runs: [], ordered, marker: 'none' };
        items.push(parent);
      }
      (parent.children ??= []).push(...children);
    };

    for (const child of list.children) {
      if (!isElement(child)) {
        if (textData(child).trim()) items.push({ runs: this.textRun(textData(child), inherited), ordered });
        continue;
      }
      if (child.name === 'ol' || child.name === 'ul') {
        nest(this.listItems(child, inherited));
        continue;
      }
      if (child.name !== 'li') {
        items.push({ runs: [], ordered, marker: 'none', blocks: this.element(child, inherited) });
        continue;
      }

      const marker = parseStyle(child.attribs.style).get('list-style-type');
      const marks = this.marks(child, inherited);
      const runs: RunDetail[] = [];
      const blocks: ParsedBlock[] = [];
      const nested: ListItemDetail[] = [];
      let checked: boolean | undefined;
      for (const part of child.children) {
        if (isElement(part) && (part.name === 'ol' || part.name === 'ul')) nested.push(...this.listItems(part, marks));
        else if (isElement(part) && part.name === 'input' && part.attribs.type === 'checkbox') {
          checked = 'checked' in part.attribs;
        } else if (isElement(part) && (part.name === 'p' || part.name === 'div')) {
          for (const inner of part.children) this.collectInline(inner, this.marks(part, marks), runs, blocks);
        } else this.collectInline(part, marks, runs, blocks);
      }

      const wrapperOnly = checked === undefined && blocks.length === 0 && !runs.some((r) => r.text.trim());
      // Coda wraps each deeper level in an otherwise empty, unmarked <li>.
      if (wrapperOnly && nested.length > 0) {
        nest(nested);
        continue;
      }
      items.push({
        runs: mergeRuns(runs),
        ordered,
        ...(marker ? { marker } : {}),
        ...(checked !== undefined ? { checked } : {}),
        ...(blocks.length ? { blocks } : {}),
        ...(nested.length ? { children: nested } : {}),
      });
    }
    return items;
  }

  private table(node: Element, marks: Marks): ParsedBlock {
    const childrenNamed = (parent: Element, ...names: string[]) =>
      parent.children.filter((c): c is Element => isElement(c) && names.includes(c.name));
    const sections = childrenNamed(node, 'thead', 'tbody', 'tfoot');
    const caption = childrenNamed(node, 'caption')[0];
    const rowElements: Array<{ row: Element; head: boolean }> = [
      ...childrenNamed(node, 'tr').map((row) => ({ row, head: false })),
      ...sections.flatMap((section) =>
        childrenNamed(section, 'tr').map((row) => ({ row, head: section.name === 'thead' })),
      ),
    ];

    const columns: TableSnapshot['columns'] = [];
    const headerRows: TableCell[][] = [];
    const rows: TableCell[][] = [];
    const headerSizes: string[] = [];
    for (const { row, head } of rowElements) {
      const cells = childrenNamed(row, 'td', 'th').map((cell): TableCell => {
        const style = parseStyle(cell.attribs.style);
        if (head) {
          headerSizes.push(style.get('font-size') ?? '');
          const width = Number.parseFloat(style.get('width') ?? '');
          columns.push({
            codaColumnId: cell.attribs['data-coda-column-id'],
            ...(width > 0 ? { widthPx: width } : {}),
          });
        }
        const columnSpan = Number(cell.attribs.colspan);
        const rowSpan = Number(cell.attribs.rowspan);
        return {
          header: cell.name === 'th',
          ...(columnSpan > 1 ? { columnSpan } : {}),
          ...(rowSpan > 1 ? { rowSpan } : {}),
          ...(style.get('text-align') ? { align: style.get('text-align') } : {}),
          blocks: this.blocks(cell.children, marks),
        };
      });
      (head ? headerRows : rows).push(cells);
    }

    const captionText = caption ? rawText(caption).replace(/\s+/g, ' ').trim() : undefined;
    const gridId = node.attribs['data-coda-grid-id'];
    return {
      type: 'TABLE',
      tableId: gridId ?? '',
      snapshot: {
        ...(captionText ? { caption: captionText } : {}),
        headerHidden: headerSizes.length > 0 && headerSizes.every((size) => size === '0px'),
        columns,
        headerRows,
        rows,
      },
    };
  }
}

function rawText(node: AnyNode): string {
  if (isText(node)) return textData(node);
  if (isElement(node) && node.name === 'br') return '\n';
  return 'children' in node ? node.children.map((child) => rawText(child as AnyNode)).join('') : '';
}

function mergeRuns(runs: RunDetail[]): RunDetail[] {
  const merged: RunDetail[] = [];
  for (const run of runs) {
    const last = merged.at(-1);
    if (last && last.code === run.code && JSON.stringify(last.marks) === JSON.stringify(run.marks)) {
      last.text += run.text;
    } else merged.push({ ...run });
  }
  return merged;
}

/** All text a reader would see in the blocks, in order. */
export function blockText(blocks: ParsedBlock[]): string {
  const runs = (list: RunDetail[]) => list.map((run) => run.text).join('');
  const items = (list: ListItemDetail[]): string =>
    list.map((i) => runs(i.runs) + blockText(i.blocks ?? []) + items(i.children ?? [])).join('');
  return blocks
    .map((block) => {
      switch (block.type) {
        case 'PARAGRAPH':
        case 'HEADING':
          return runs(block.runs as RunDetail[]);
        case 'LIST':
        case 'CHECKLIST':
          return items(block.items);
        case 'CODE':
          return block.code;
        case 'QUOTE':
        case 'CALLOUT':
          return blockText(block.blocks);
        case 'TABLE': {
          const cells = [...block.snapshot.headerRows, ...block.snapshot.rows].flat();
          return (block.snapshot.caption ?? '') + cells.map((cell) => blockText(cell.blocks)).join('');
        }
        case 'ATTACHMENT':
          return block.caption ?? '';
        case 'UNSUPPORTED':
          return typeof block.rawSource === 'string' ? load(block.rawSource).root().text() : '';
        default:
          return '';
      }
    })
    .join('');
}

export const compactText = (text: string): string => text.replace(/\s+/g, '');

/**
 * Converts one exported Coda page. `keyPrefix` identifies the page, so asset
 * keys stay stable across retries.
 */
export function normalizeCodaHtml(html: string, keyPrefix: string): ParsedPage {
  const $ = load(html);
  const parser = new Parser(keyPrefix, (node) => $.html(node));
  const body = $('body')[0] as Element | undefined;
  const blocks = body ? parser.blocks(body.children) : [];

  // Independent completeness check against the source document.
  const expected = compactText($('body').text());
  const actual = compactText(blockText(blocks));
  if (expected !== actual) {
    parser.warn('TEXT_MISMATCH', `Extracted text differs from the export (${actual.length} of ${expected.length} characters).`);
  }
  const imageCount = $('body img').length;
  const found = countImages(blocks);
  if (found !== imageCount) {
    parser.warn('IMAGE_MISMATCH', `${found} of ${imageCount} images in the export were extracted.`);
  }
  return { blocks, assets: [...parser.assets.values()], warnings: parser.allWarnings() };
}

function countImages(blocks: ParsedBlock[]): number {
  const items = (list: ListItemDetail[]): number =>
    list.reduce((sum, i) => sum + countImages(i.blocks ?? []) + items(i.children ?? []), 0);
  return blocks.reduce((sum, block) => {
    if (block.type === 'IMAGE') return sum + 1;
    if (block.type === 'LIST' || block.type === 'CHECKLIST') return sum + items(block.items);
    if (block.type === 'QUOTE' || block.type === 'CALLOUT') return sum + countImages(block.blocks);
    if (block.type === 'TABLE') {
      const cells = [...block.snapshot.headerRows, ...block.snapshot.rows].flat();
      return sum + cells.reduce((n, cell) => n + countImages(cell.blocks), 0);
    }
    if (block.type === 'UNSUPPORTED' && typeof block.rawSource === 'string') {
      return sum + (block.rawSource.match(/<img\b/gi)?.length ?? 0);
    }
    return sum;
  }, 0);
}
