import { crc32, inflateRawSync } from 'node:zlib';
import type { RunDetail } from '../../src/conversion/normalize/model.js';
import type { StoredBlock } from '../../src/conversion/pdf/html.js';
import type { OutlinePage } from '../../src/conversion/pdf/load.js';
import { planModules, slugify } from '../../src/conversion/markdown/export.js';
import { AnchorSet, escapeMarkdown, githubSlug, MarkdownRenderer, renderRuns } from '../../src/conversion/markdown/markdown.js';
import type { MarkdownLinks } from '../../src/conversion/markdown/markdown.js';
import { ZipWriter } from '../../src/conversion/markdown/zip.js';

const links: MarkdownLinks = {
  image: (id) => (id === 'img-ok' ? { path: 'images/img-ok.png', fileName: 'a b.png' } : { fileName: 'lost.png' }),
  attachment: (id) => (id === 'file-ok' ? { path: 'attachments/file-ok-report.xlsx', fileName: 'report.xlsx' } : { fileName: 'gone.pdf' }),
  page: (href) => (href.endsWith('_suHOME') ? '02-home.md#home' : undefined),
};
const md = (blocks: StoredBlock[]) => new MarkdownRenderer(links).blocks(blocks);
const cell = (text: string, header = false) => ({ header, blocks: [{ type: 'PARAGRAPH' as const, runs: [{ text }] }] });

/** Reads every entry back from the central directory and checks its CRC. */
function readZip(data: Buffer): Map<string, Buffer> {
  const end = data.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = data.readUInt16LE(end + 10);
  let at = data.readUInt32LE(end + 16);
  const files = new Map<string, Buffer>();
  for (let i = 0; i < count; i += 1) {
    expect(data.readUInt32LE(at)).toBe(0x02014b50);
    const method = data.readUInt16LE(at + 10);
    const crc = data.readUInt32LE(at + 16);
    const size = data.readUInt32LE(at + 20);
    const nameLength = data.readUInt16LE(at + 28);
    const offset = data.readUInt32LE(at + 42);
    const name = data.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    const local = offset + 30 + data.readUInt16LE(offset + 26) + data.readUInt16LE(offset + 28);
    const body = data.subarray(local, local + size);
    const content = method === 8 ? inflateRawSync(body) : Buffer.from(body);
    expect(crc32(content) >>> 0).toBe(crc);
    files.set(name, content);
    at += 46 + nameLength + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
  }
  return files;
}

describe('Markdown conversion', () => {
  it('escapes Markdown syntax in plain text', () => {
    expect(escapeMarkdown('a*b_c [x](y) <tag> | `code`')).toBe('a\\*b\\_c \\[x\\](y) \\<tag\\> \\| \\`code\\`');
    expect(escapeMarkdown('# not a heading\n- not a list\n1. not numbered')).toBe('\\# not a heading\n\\- not a list\n1\\. not numbered');
  });

  it('renders inline marks, keeping spaces outside the markers', () => {
    const runs: RunDetail[] = [
      { text: 'Plain ' },
      { text: ' bold ', marks: [{ bold: true }] },
      { text: 'it', marks: [{ italic: true, strikethrough: true }] },
      { text: ' u', marks: [{ underline: true }] },
      { text: ' a`b', code: true },
      { text: ' link', marks: [{ href: 'https://example.com/a b' }] },
      { text: ' bad', marks: [{ href: 'javascript:alert(1)' }] },
      { text: ' home', marks: [{ href: 'https://coda.io/d/_dDOC/Home_suHOME' }] },
    ];
    expect(renderRuns(runs, links)).toBe(
      'Plain  **bold** ~~*it*~~ <u>u</u> ``a`b`` [link](https://example.com/a%20b) bad [home](02-home.md#home)',
    );
  });

  it('renders every block type', () => {
    const output = md([
      { type: 'HEADING', level: 1, runs: [{ text: 'Overview' }] },
      { type: 'PARAGRAPH', runs: [{ text: 'Line one\nline two' }] },
      {
        type: 'LIST',
        ordered: true,
        items: [
          { runs: [{ text: 'First' }], ordered: true, children: [{ runs: [{ text: 'Nested' }], ordered: false }] },
          { runs: [], ordered: true, marker: 'none', children: [{ runs: [{ text: 'Wrapped deeper' }], ordered: true }] },
          { runs: [{ text: 'Second' }], ordered: true },
        ],
      },
      { type: 'CHECKLIST', ordered: false, items: [{ runs: [{ text: 'Done' }], ordered: false, checked: true }, { runs: [{ text: 'Open' }], ordered: false, checked: false }] },
      { type: 'CODE', code: 'const a = 1;\n```', language: 'js' },
      { type: 'QUOTE', blocks: [{ type: 'PARAGRAPH', runs: [{ text: 'Quoted' }] }] },
      { type: 'CALLOUT', blocks: [{ type: 'PARAGRAPH', runs: [{ text: 'Careful' }] }] },
      { type: 'DIVIDER' },
      { type: 'IMAGE', assetId: 'img-ok', caption: 'Figure 1' },
      { type: 'IMAGE', assetId: 'img-missing' },
      { type: 'ATTACHMENT', assetId: 'file-ok', caption: 'report.xlsx' },
      { type: 'ATTACHMENT', assetId: 'file-missing' },
      { type: 'EMBED', url: 'https://youtube.com/x', title: 'Video', raw: {} },
      { type: 'PAGE_REFERENCE', pageId: 'p', label: 'Other page' },
      { type: 'UNSUPPORTED', reason: 'formula', rawSource: '<div>Total <b>42</b><script>x()</script></div>' },
    ]);
    expect(output).toContain('## Overview');
    expect(output).toContain('Line one\\\nline two');
    expect(output).toContain('1. First\n   - Nested\n1. Wrapped deeper\n2. Second');
    expect(output).toContain('- [x] Done\n- [ ] Open');
    expect(output).toContain('````js\nconst a = 1;\n```\n````');
    expect(output).toContain('> Quoted');
    expect(output).toContain('> **Note:** Careful');
    expect(output).toContain('\n---\n');
    expect(output).toContain('![Figure 1](images/img-ok.png)\n\n*Figure 1*');
    expect(output).toContain('*Image not available: lost.png*');
    expect(output).toContain('📎 [report.xlsx](attachments/file-ok-report.xlsx)');
    expect(output).toContain('📎 gone.pdf *(attachment not downloaded)*');
    expect(output).toContain('Embedded content: [Video](https://youtube.com/x)');
    expect(output).toContain('See page: Other page');
    expect(output).toContain('> *Content that could not be fully converted (formula).*\n>\n> Total 42x()');
    expect(output).not.toContain('<script>');
  });

  it('renders tables with escaped pipes, spans, lists in cells and a hidden header', () => {
    const table = (headerHidden: boolean) =>
      md([
        {
          type: 'TABLE',
          tableId: 't',
          snapshot: {
            caption: 'Fields',
            headerHidden,
            columns: [{}, {}, {}],
            headerRows: [[cell('Name', true), cell('Type', true), cell('Notes', true)]],
            rows: [
              [cell('a|b'), { header: false, columnSpan: 2, blocks: [{ type: 'PARAGRAPH', runs: [{ text: 'spans\ntwo' }] }] }],
              [
                cell('Gender'),
                cell('Dropdown'),
                { header: false, blocks: [{ type: 'LIST', ordered: true, items: [{ runs: [{ text: 'Female' }], ordered: true }, { runs: [{ text: 'Male' }], ordered: true }] }] },
              ],
            ],
          },
        },
      ]);
    expect(table(false)).toBe(
      [
        '**Fields**',
        '',
        '| Name | Type | Notes |',
        '| --- | --- | --- |',
        '| a\\|b | spans<br>two |   |',
        '| Gender | Dropdown | 1. Female<br>2. Male |',
      ].join('\n'),
    );
    expect(table(true).split('\n')[2]).toBe('|   |   |   |');
  });

  it('builds GitHub anchors and numbers repeats', () => {
    expect(githubSlug('Sign Up: Continue with email')).toBe('sign-up-continue-with-email');
    const anchors = new AnchorSet();
    expect([anchors.add('Edit'), anchors.add('Edit'), anchors.add('Edit')]).toEqual(['edit', 'edit-1', 'edit-2']);
  });

  it('groups pages into modules at the chosen level', () => {
    const page = (title: string, depth: number): OutlinePage => ({ id: title, title, depth, status: 'COMPLETED', hidden: false });
    const outline = [page('Intro', 0), page('Stories', 0), page('Flutter', 1), page('Splash', 2), page('Web', 1), page('Rules', 0)];
    expect(planModules(outline, 0).map((m) => [m.file, m.pages.map((p) => p.title)])).toEqual([
      ['01-intro.md', ['Intro']],
      ['02-stories.md', ['Stories', 'Flutter', 'Splash', 'Web']],
      ['03-rules.md', ['Rules']],
    ]);
    expect(planModules(outline, 1).map((m) => m.title)).toEqual(['Intro', 'Stories', 'Flutter', 'Web', 'Rules']);
    expect(slugify('User Stories & Acceptance Criterias')).toBe('user-stories-acceptance-criterias');
  });
});

describe('ZIP writer', () => {
  it('writes an archive that reads back with matching CRCs', async () => {
    const chunks: Buffer[] = [];
    const zip = new ZipWriter({ write: (chunk) => void chunks.push(chunk) });
    const text = Buffer.from('# Héllo\n\n'.repeat(200), 'utf8');
    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
    await zip.add('01-intro.md', text);
    await zip.add('images/ü.png', png);
    await zip.add('empty.md', Buffer.alloc(0));
    await zip.finish();
    const files = readZip(Buffer.concat(chunks));
    expect([...files.keys()]).toEqual(['01-intro.md', 'images/ü.png', 'empty.md']);
    expect(files.get('01-intro.md')?.equals(text)).toBe(true);
    expect(files.get('images/ü.png')?.equals(png)).toBe(true);
    expect(files.get('empty.md')?.length).toBe(0);
  });

  it('rejects unsafe or duplicate names', async () => {
    const zip = new ZipWriter({ write: () => undefined });
    await expect(zip.add('../x.md', Buffer.alloc(1))).rejects.toThrow(/Unsafe/);
    await expect(zip.add('/abs.md', Buffer.alloc(1))).rejects.toThrow(/Unsafe/);
    await zip.add('a.md', Buffer.alloc(1));
    await expect(zip.add('a.md', Buffer.alloc(1))).rejects.toThrow(/Duplicate/);
  });
});
