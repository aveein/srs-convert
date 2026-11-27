import { blockText, normalizeCodaHtml } from '../../src/conversion/normalize/html-normalizer.js';
import { checkAgainstLines } from '../../src/conversion/normalize/line-check.js';
import type { ListItemDetail, ParsedBlock } from '../../src/conversion/normalize/model.js';

// Made-up content. The structure follows exports observed on 2026-11-27.
const page = (body: string) => `<html><head></head><body>${body}</body></html>`;
const li = (marker: string, text: string) => `<li style="list-style-type: ${marker};"><span>${text}</span></li>`;
const wrapper = (inner: string) => `<li style="list-style-type: none; display: block;">${inner}</li>`;

type BlockOf<T> = ParsedBlock extends infer B ? (B extends { type: infer K } ? (T extends K ? B : never) : never) : never;

function only<T extends ParsedBlock['type']>(blocks: ParsedBlock[], type: T) {
  return blocks.find((b) => b.type === type) as BlockOf<T>;
}

describe('normalizeCodaHtml', () => {
  it('keeps nested lists without turning wrapper items into bullets', () => {
    const html = page(
      `<ol>${li('decimal', 'one')}${wrapper(`<ol>${li('lower-alpha', 'one-a')}<ul>${wrapper(`<ol>${li('decimal', 'deep')}</ol>`)}</ul></ol>`)}${li('decimal', 'two')}</ol>`,
    );
    const result = normalizeCodaHtml(html, 'p');
    const list = only(result.blocks, 'LIST');
    const outline = (items: ListItemDetail[], depth = 0): string[] =>
      items.flatMap((i) => [
        `${depth}:${i.marker}:${i.runs.map((r) => r.text).join('')}`,
        ...outline(i.children ?? [], depth + 1),
      ]);
    expect(outline(list.items)).toEqual([
      '0:decimal:one',
      '1:lower-alpha:one-a',
      // A source level that is skipped stays as an empty, unmarked item.
      '2:none:',
      '3:decimal:deep',
      '0:decimal:two',
    ]);
    expect(result.warnings).toEqual([]);
  });

  it('reads formatting from inline styles and keeps links', () => {
    const result = normalizeCodaHtml(
      page(
        '<div style="text-align: center;"><span style="font-weight: bold; text-decoration: underline; color: #ff0000">Hi </span><a href="https://example.com/x">link</a></div>',
      ),
      'p',
    );
    expect(result.blocks).toEqual([
      {
        type: 'PARAGRAPH',
        align: 'center',
        runs: [
          { text: 'Hi ', marks: [{ bold: true, underline: true, color: '#ff0000' }] },
          { text: 'link', marks: [{ href: 'https://example.com/x' }] },
        ],
      },
    ]);
  });

  it('drops script links and unsafe colors but keeps their text, with warnings', () => {
    const result = normalizeCodaHtml(
      page('<div><a href="javascript:alert(1)">a</a><span style="color: url(https://x.test)">b</span></div>'),
      'p',
    );
    expect(blockText(result.blocks)).toBe('ab');
    expect(JSON.stringify(result.blocks)).not.toMatch(/javascript|url\(/);
    expect(result.warnings.map((w) => w.code).sort()).toEqual(['LINK_REMOVED', 'STYLE_IGNORED']);
  });

  it('keeps table structure, caption, hidden header, columns and cell content', () => {
    const result = normalizeCodaHtml(
      page(
        '<div><table data-coda-grid-id="grid-1"><caption><h2>Title</h2></caption><thead><tr><th style="font-size: 0px; width: 100px" data-coda-column-id="c-1">Col</th></tr></thead><tbody><tr><td><div><span style="font-weight: bold;">v</span></div></td></tr><tr><td></td></tr></tbody></table></div>',
      ),
      'p',
    );
    const table = only(result.blocks, 'TABLE');
    expect(table.tableId).toBe('grid-1');
    expect(table.snapshot).toMatchObject({ caption: 'Title', headerHidden: true, columns: [{ codaColumnId: 'c-1', widthPx: 100 }] });
    expect(table.snapshot.rows).toHaveLength(2);
    expect(table.snapshot.rows[1][0].blocks).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it('records images with stable keys, including images inside list items', () => {
    const html = page(
      '<ol><li><span>see</span><img src="https://codahosted.io/a" data-coda-blob-id="bl-1" data-coda-size="9" alt="shot.png"></li></ol>',
    );
    const first = normalizeCodaHtml(html, 'p');
    expect(first.assets).toMatchObject([{ kind: 'IMAGE', fileName: 'shot.png', declaredSize: 9, codaAssetId: 'bl-1' }]);
    expect(only(first.blocks, 'LIST').items[0].blocks).toEqual([{ type: 'IMAGE', assetId: first.assets[0].sourceKey }]);
    expect(normalizeCodaHtml(html, 'p').assets[0].sourceKey).toBe(first.assets[0].sourceKey);
    expect(first.warnings).toEqual([]);
  });

  it('treats a link to a hosted file as an attachment', () => {
    const result = normalizeCodaHtml(page('<div><a href="https://codahosted.io/f">spec.pdf</a></div>'), 'p');
    expect(result.assets).toMatchObject([{ kind: 'ATTACHMENT', fileName: 'spec.pdf' }]);
    expect(result.blocks).toMatchObject([{ type: 'ATTACHMENT', caption: 'spec.pdf' }]);
  });

  it('keeps unknown elements as UNSUPPORTED with their source', () => {
    const result = normalizeCodaHtml(page('<iframe src="https://x.test">fallback</iframe>'), 'p');
    expect(result.blocks).toMatchObject([{ type: 'UNSUPPORTED', rawSource: expect.stringContaining('<iframe') }]);
    expect(result.warnings.map((w) => w.code)).toEqual(['UNSUPPORTED_ELEMENT']);
  });

  it('keeps headings, code whitespace, quotes, dividers and empty lines', () => {
    const result = normalizeCodaHtml(
      page('<h2>H</h2><pre>a\n  b</pre><blockquote>q</blockquote><hr><div><br></div>'),
      'p',
    );
    expect(result.blocks.map((b) => b.type)).toEqual(['HEADING', 'CODE', 'QUOTE', 'DIVIDER', 'PARAGRAPH']);
    expect(only(result.blocks, 'CODE').code).toBe('a\n  b');
  });
});

describe('checkAgainstLines', () => {
  const html = page('<div><span>Go to </span><a href="https://e.test">Home</a><span>.</span></div>');
  const { blocks } = normalizeCodaHtml(html, 'p');

  it('accepts lines that omit link text', () => {
    expect(checkAgainstLines(html, blocks, [{ style: 'paragraph', text: 'Go to .' }])).toEqual([]);
  });

  it('flags missing lines and formatting that did not survive', () => {
    const warnings = checkAgainstLines(html, blocks, [
      { style: 'paragraph', text: 'not exported' },
      { style: 'checkboxList', text: 'Go to .' },
    ]);
    expect(warnings.map((w) => w.code)).toEqual(['LINES_NOT_IN_EXPORT', 'LINE_STYLE_NOT_KEPT']);
  });
});
