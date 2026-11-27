import { load } from 'cheerio';
import type { RichTextMark } from '../../contracts/document.js';
import { safeHref } from '../normalize/html-normalizer.js';
import type { ListItemDetail, RunDetail, TableCell, TableSnapshot } from '../normalize/model.js';
import type { StoredBlock } from '../pdf/html.js';

/** How the converter turns asset IDs and Coda links into paths inside the archive. */
export interface MarkdownLinks {
  /** Relative path of a downloaded image, or undefined when it was not downloaded. */
  image(assetId: string): { path?: string; fileName: string; caption?: string } | undefined;
  attachment(assetId: string): { path?: string; fileName: string } | undefined;
  /** A link to another page of this document, rewritten to `file.md#anchor`. */
  page(href: string): string | undefined;
}

/** Escapes characters Markdown would otherwise read as formatting. */
export function escapeMarkdown(text: string): string {
  return text
    .replace(/([\\`*_[\]<>|~])/g, '\\$1')
    .replace(/^(\s*)([#+-])(?=\s|$)/gm, '$1\\$2')
    .replace(/^(\s*\d+)([.)])(?=\s|$)/gm, '$1\\$2');
}

/** GitHub's heading anchor rules: lower case, punctuation removed, spaces to hyphens. */
export function githubSlug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

/** Gives repeated headings in one file the -1, -2 suffixes GitHub uses. */
export class AnchorSet {
  private readonly used = new Map<string, number>();

  add(text: string): string {
    const base = githubSlug(text) || 'section';
    const count = this.used.get(base) ?? 0;
    this.used.set(base, count + 1);
    return count === 0 ? base : `${base}-${count}`;
  }
}

const markOf = (run: RunDetail): RichTextMark & { code?: boolean } =>
  Object.assign({}, ...(run.marks ?? []), run.code ? { code: true } : {});

function inlineCode(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((m) => m.length));
  const fence = '`'.repeat(longest + 1);
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

/** Inline text. `breakTag` is how a line break inside the text is written. */
export function renderRuns(runs: RunDetail[] | undefined, links: MarkdownLinks, breakTag = '\\\n'): string {
  return (runs ?? [])
    .map((run) => {
      const marks = markOf(run);
      if (!run.text) return '';
      const parts = run.text.split('\n');
      return parts
        .map((part) => {
          // Markers cannot touch spaces, so keep leading and trailing spaces outside them.
          const [, lead, core, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(part) as RegExpExecArray;
          if (!core) return part;
          let text = marks.code ? inlineCode(core) : escapeMarkdown(core);
          if (marks.bold) text = `**${text}**`;
          if (marks.italic) text = `*${text}*`;
          if (marks.strikethrough) text = `~~${text}~~`;
          if (marks.underline) text = `<u>${text}</u>`;
          const href = marks.href ? (links.page(marks.href) ?? safeHref(marks.href)) : undefined;
          if (href) text = `[${text}](${href.replace(/[()\s]/g, encodeURIComponent)})`;
          return `${lead}${text}${trail}`;
        })
        .join(breakTag);
    })
    .join('');
}

const indent = (text: string, spaces: number) =>
  text
    .split('\n')
    .map((line) => (line ? ' '.repeat(spaces) + line : line))
    .join('\n');

export class MarkdownRenderer {
  constructor(private readonly links: MarkdownLinks) {}

  /** Block content of one page. `headingBase` is the page title's level. */
  blocks(blocks: StoredBlock[] | undefined, headingBase = 1): string {
    return (blocks ?? [])
      .map((block) => this.block(block, headingBase))
      .filter((text) => text.length > 0)
      .join('\n\n');
  }

  private block(block: StoredBlock, headingBase: number): string {
    switch (block.type) {
      case 'PARAGRAPH':
        return renderRuns(block.runs, this.links);
      case 'HEADING': {
        const text = renderRuns(block.runs, this.links, ' ');
        return text.trim() ? `${'#'.repeat(Math.min(6, headingBase + block.level))} ${text}` : '';
      }
      case 'LIST':
      case 'CHECKLIST':
        return this.list(block.items, block.ordered);
      case 'CODE': {
        const longest = Math.max(2, ...(block.code.match(/`{3,}/g) ?? []).map((m) => m.length));
        const fence = '`'.repeat(longest + 1);
        return `${fence}${block.language ?? ''}\n${block.code}\n${fence}`;
      }
      case 'QUOTE':
        return this.quote(this.blocks(block.blocks, headingBase));
      case 'CALLOUT':
        return this.quote(`**Note:** ${this.blocks(block.blocks, headingBase)}`);
      case 'DIVIDER':
        return '---';
      case 'TABLE':
        return this.table(block.snapshot);
      case 'IMAGE':
        return this.image(block.assetId, block.caption);
      case 'ATTACHMENT': {
        const file = this.links.attachment(block.assetId);
        const name = escapeMarkdown(block.caption || file?.fileName || 'Attachment');
        return file?.path ? `📎 [${name}](${encodeURI(file.path)})` : `📎 ${name} *(attachment not downloaded)*`;
      }
      case 'EMBED': {
        const href = safeHref(block.url);
        const label = escapeMarkdown(block.title || block.url || 'Embedded content');
        return href ? `Embedded content: [${label}](${href})` : `Embedded content: ${label}`;
      }
      case 'PAGE_REFERENCE':
        return `See page: ${escapeMarkdown(block.label)}`;
      case 'UNSUPPORTED': {
        // Raw source is never copied as HTML; its text is kept so nothing is lost.
        const text = typeof block.rawSource === 'string' ? load(block.rawSource).root().text().trim() : '';
        const reason = block.reason ? ` (${escapeMarkdown(block.reason)})` : '';
        return `> *Content that could not be fully converted${reason}.*${text ? `\n>\n> ${escapeMarkdown(text).replace(/\n/g, '\n> ')}` : ''}`;
      }
      default:
        return '';
    }
  }

  private quote(text: string): string {
    return text
      .split('\n')
      .map((line) => (line ? `> ${line}` : '>'))
      .join('\n');
  }

  private list(items: ListItemDetail[], ordered: boolean): string {
    let number = 0;
    return items
      .map((item) => {
        // Coda wraps deeper levels in an unmarked item; print its children at this level.
        if (item.marker === 'none' && !item.runs.some((r) => r.text.trim()) && !item.blocks?.length) {
          return item.children?.length ? this.list(item.children, item.children[0]?.ordered ?? ordered) : '';
        }
        const itemOrdered = item.ordered ?? ordered;
        number += 1;
        const marker = itemOrdered ? `${number}.` : '-';
        const box = item.checked === undefined ? '' : item.checked ? '[x] ' : '[ ] ';
        const width = marker.length + 1;
        const text = renderRuns(item.runs, this.links, `\\\n${' '.repeat(width)}`);
        const body = [
          `${marker} ${box}${text}`.trimEnd(),
          ...(item.blocks?.length ? [indent(this.blocks(item.blocks), width)] : []),
          ...(item.children?.length ? [indent(this.list(item.children, item.children[0]?.ordered ?? false), width)] : []),
        ];
        return body.join('\n');
      })
      .filter(Boolean)
      .join('\n');
  }

  private cell(cell: TableCell): string {
    const parts: string[] = [];
    for (const block of cell.blocks ?? []) {
      if (block.type === 'LIST' || block.type === 'CHECKLIST') {
        // Tables cannot hold real lists, so items become lines with their markers.
        const flat = (list: ListItemDetail[], depth: number, ordered: boolean): string[] => {
          let number = 0;
          return list.flatMap((item) => {
            const children = flat(item.children ?? [], item.runs.some((r) => r.text.trim()) ? depth + 1 : depth, item.children?.[0]?.ordered ?? false);
            if (!item.runs.some((r) => r.text.trim())) return children;
            number += 1;
            const marker = (item.ordered ?? ordered) ? `${number}.` : '•';
            const box = item.checked === undefined ? '' : item.checked ? '☑ ' : '☐ ';
            return [`${'&nbsp;&nbsp;'.repeat(depth)}${marker} ${box}${renderRuns(item.runs, this.links, '<br>')}`, ...children];
          });
        };
        parts.push(...flat(block.items, 0, block.ordered));
      } else if (block.type === 'IMAGE') {
        parts.push(this.image(block.assetId, block.caption).replace(/\n+/g, '<br>'));
      } else if (block.type === 'PARAGRAPH') {
        const text = renderRuns(block.runs, this.links, '<br>');
        if (text.trim()) parts.push(text);
      } else {
        // Hard breaks (backslash + newline) and plain newlines both become <br>.
        const text = this.block(block, 6);
        if (text) parts.push(text.replace(/\\\n/g, '<br>').replace(/\n/g, '<br>'));
      }
    }
    // Pipes are already escaped in text; escape any that came from links or code.
    return parts.join('<br>').replace(/(?<!\\)\|/g, '\\|');
  }

  private table(snapshot: TableSnapshot): string {
    const expand = (row: TableCell[]) => row.flatMap((cell) => [this.cell(cell), ...Array(Math.max(0, (cell.columnSpan ?? 1) - 1)).fill('')]);
    const header = !snapshot.headerHidden && snapshot.headerRows.length > 0 ? expand(snapshot.headerRows[0]) : [];
    const extraHeaders = snapshot.headerHidden ? [] : snapshot.headerRows.slice(1).map(expand);
    const rows = [...extraHeaders, ...snapshot.rows.map(expand)];
    const width = Math.max(snapshot.columns.length, header.length, ...rows.map((r) => r.length), 1);
    const pad = (row: string[]) => [...row, ...Array(Math.max(0, width - row.length)).fill('')];
    const line = (row: string[]) => `| ${pad(row).map((c) => c || ' ').join(' | ')} |`;
    const out = [
      ...(snapshot.caption ? [`**${escapeMarkdown(snapshot.caption)}**`, ''] : []),
      line(header.length ? header : Array(width).fill('')),
      `| ${Array(width).fill('---').join(' | ')} |`,
      ...rows.map(line),
    ];
    return out.join('\n');
  }

  private image(assetId: string, blockCaption?: string): string {
    const image = this.links.image(assetId);
    const caption = blockCaption || image?.caption;
    const alt = escapeMarkdown(caption || image?.fileName || 'image');
    if (!image?.path) return `*Image not available: ${escapeMarkdown(image?.fileName ?? 'image')}*`;
    const picture = `![${alt}](${encodeURI(image.path)})`;
    return caption ? `${picture}\n\n*${escapeMarkdown(caption)}*` : picture;
  }
}
