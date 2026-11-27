import type { PrismaClient } from '@prisma/client';
import type { StorageService } from '../../contracts/storage.js';
import { asObject } from '../extraction/context.js';
import type { StoredBlock } from '../pdf/html.js';
import { loadOutline } from '../pdf/load.js';
import type { OutlinePage } from '../pdf/load.js';
import { AnchorSet, escapeMarkdown, MarkdownRenderer } from './markdown.js';
import type { MarkdownLinks } from './markdown.js';
import { ZipWriter } from './zip.js';
import type { ZipSink } from './zip.js';

/** 0: one file per top-level page with its subpages. 1: one file per second-level page. */
export type ModuleLevel = 0 | 1;

export interface MarkdownModule {
  file: string;
  title: string;
  pages: OutlinePage[];
}

/** Thrown before anything is written, so the caller can answer with a clear error. */
export class MarkdownExportError extends Error {
  constructor(
    message: string,
    readonly reason: 'NOT_FOUND' | 'NOT_EXTRACTED',
  ) {
    super(message);
    this.name = 'MarkdownExportError';
  }
}

export function slugify(title: string, max = 60): string {
  const slug = title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/, '');
  return slug || 'page';
}

/** Splits pages in reading order into modules. A page at or above `level` starts a new one. */
export function planModules(outline: OutlinePage[], level: ModuleLevel): MarkdownModule[] {
  const groups: OutlinePage[][] = [];
  for (const page of outline) {
    if (page.depth <= level || groups.length === 0) groups.push([page]);
    else groups[groups.length - 1].push(page);
  }
  const digits = String(groups.length).length < 2 ? 2 : String(groups.length).length;
  return groups.map((pages, index) => ({
    title: pages[0].title,
    pages,
    file: `${String(index + 1).padStart(digits, '0')}-${slugify(pages[0].title)}.md`,
  }));
}

const plainText = (runs: Array<{ text: string }> | undefined) => (runs ?? []).map((r) => r.text).join('').replace(/\s+/g, ' ').trim();

function safeFileName(name: string): string {
  const printable = [...name.normalize('NFKC')].map((ch) => (ch.charCodeAt(0) < 32 ? '_' : ch)).join('');
  const cleaned = printable.replace(/[\\/:*?"<>|]+/g, '_').replace(/^\.+/, '').trim();
  return cleaned.slice(-120) || 'file';
}

const extension = (path: string) => /\.([A-Za-z0-9]{1,8})$/.exec(path)?.[1]?.toLowerCase() ?? 'bin';

interface Asset {
  id: string;
  fileName: string;
  caption?: string;
  storagePath?: string;
  zipPath?: string;
}

export interface MarkdownExport {
  fileName: string;
  modules: MarkdownModule[];
  write(sink: ZipSink): Promise<{ files: number; images: number; attachments: number }>;
}

/**
 * Loads a document's extracted content and returns an exporter that writes one
 * Markdown file per module, an index, and the referenced images and
 * attachments into a ZIP.
 */
export async function createMarkdownExport(
  prisma: PrismaClient,
  storage: StorageService,
  documentId: string,
  level: ModuleLevel,
): Promise<MarkdownExport> {
  const document = await prisma.document.findUnique({
    where: { id: documentId },
    select: { title: true, sourceUrl: true, codaDocumentId: true },
  });
  if (!document) throw new MarkdownExportError('Document was not found', 'NOT_FOUND');
  const outline = await loadOutline(prisma, documentId);
  if (outline.length === 0) throw new MarkdownExportError('The document has no pages. Run discovery first.', 'NOT_EXTRACTED');
  const notReady = outline.filter((page) => page.status !== 'COMPLETED');
  if (notReady.length > 0) {
    throw new MarkdownExportError(
      `${notReady.length} of ${outline.length} pages are not extracted. Run extraction again, then export.`,
      'NOT_EXTRACTED',
    );
  }

  const modules = planModules(outline, level);
  const blockRows = await prisma.documentBlock.findMany({
    where: { page: { documentId }, parentBlockId: null },
    orderBy: [{ pageId: 'asc' }, { ordinal: 'asc' }],
    select: { pageId: true, type: true, content: true },
  });
  const blocksByPage = new Map<string, StoredBlock[]>();
  for (const row of blockRows) {
    const block = { ...asObject(row.content), type: row.type } as unknown as StoredBlock;
    blocksByPage.set(row.pageId, [...(blocksByPage.get(row.pageId) ?? []), block]);
  }

  const images = new Map<string, Asset>();
  for (const image of await prisma.documentImage.findMany({ where: { documentId, tableRowId: null } })) {
    const stored =
      image.status === 'COMPLETED' && image.storagePath && (await storage.fileExists(image.storagePath))
        ? image.storagePath
        : undefined;
    images.set(image.id, {
      id: image.id,
      fileName: image.fileName,
      caption: image.caption ?? undefined,
      storagePath: stored,
      zipPath: stored ? `images/${image.id}.${extension(stored)}` : undefined,
    });
  }
  const attachments = new Map<string, Asset>();
  for (const file of await prisma.documentAttachment.findMany({ where: { documentId, tableRowId: null } })) {
    const stored =
      file.status === 'COMPLETED' && file.storagePath && (await storage.fileExists(file.storagePath))
        ? file.storagePath
        : undefined;
    attachments.set(file.id, {
      id: file.id,
      fileName: file.fileName,
      storagePath: stored,
      zipPath: stored ? `attachments/${file.id}-${safeFileName(file.fileName)}` : undefined,
    });
  }

  // First pass: the anchor of every page title, counting block headings the
  // same way GitHub does, so links between pages land on the right heading.
  const pageAnchor = new Map<string, { file: string; anchor: string }>();
  for (const module of modules) {
    const anchors = new AnchorSet();
    for (const page of module.pages) {
      pageAnchor.set(page.id, { file: module.file, anchor: anchors.add(page.title) });
      for (const block of blocksByPage.get(page.id) ?? []) {
        if (block.type === 'HEADING' && plainText(block.runs)) anchors.add(plainText(block.runs));
      }
    }
  }
  const pageBySuffix = await prisma.documentPage.findMany({ where: { documentId }, select: { id: true, codaPageId: true } });
  const docMarker = `_d${document.codaDocumentId}`;

  const usedImages = new Set<string>();
  const usedAttachments = new Set<string>();
  let currentFile = '';
  const links: MarkdownLinks = {
    image(assetId) {
      const image = images.get(assetId);
      if (!image) return undefined;
      if (image.zipPath) usedImages.add(assetId);
      return { path: image.zipPath, fileName: image.fileName, caption: image.caption };
    },
    attachment(assetId) {
      const file = attachments.get(assetId);
      if (!file) return undefined;
      if (file.zipPath) usedAttachments.add(assetId);
      return { path: file.zipPath, fileName: file.fileName };
    },
    page(href) {
      // Coda page links look like …/d/<doc>_d<docId>/<Page-Name>_su<pageIdTail>.
      if (!href.includes(docMarker)) return undefined;
      const suffix = /_su([A-Za-z0-9_-]+)(?:[#?].*)?$/.exec(href)?.[1];
      if (!suffix) return undefined;
      const matches = pageBySuffix.filter((p) => p.codaPageId.endsWith(suffix));
      const target = matches.length === 1 ? pageAnchor.get(matches[0].id) : undefined;
      if (!target) return undefined;
      return target.file === currentFile ? `#${target.anchor}` : `${target.file}#${target.anchor}`;
    },
  };
  const renderer = new MarkdownRenderer(links);

  return {
    fileName: `${slugify(document.title, 80)}-markdown.zip`,
    modules,
    async write(sink) {
      const zip = new ZipWriter(sink);
      const rootDepth = (module: MarkdownModule) => module.pages[0].depth;
      for (const module of modules) {
        currentFile = module.file;
        const sections = module.pages.map((page) => {
          const level = Math.min(6, page.depth - rootDepth(module) + 1);
          const hidden = page.hidden ? '\n\n> *This page is hidden in Coda.*' : '';
          const body = renderer.blocks(blocksByPage.get(page.id), level);
          return `${'#'.repeat(level)} ${escapeMarkdown(page.title)}${hidden}${body ? `\n\n${body}` : ''}`;
        });
        await zip.add(module.file, Buffer.from(`${sections.join('\n\n')}\n`, 'utf8'));
      }

      const index = [
        `# ${escapeMarkdown(document.title)}`,
        '',
        `Source: <${document.sourceUrl}>  `,
        `Exported: ${new Date().toISOString().slice(0, 10)} · ${outline.length} pages in ${modules.length} files`,
        '',
        '## Contents',
        '',
        ...modules.flatMap((module) =>
          module.pages.map((page) => {
            const indentBy = '  '.repeat(page.depth - module.pages[0].depth);
            const target = pageAnchor.get(page.id) as { file: string; anchor: string };
            const link = page === module.pages[0] ? encodeURI(module.file) : `${encodeURI(module.file)}#${target.anchor}`;
            return `${indentBy}- [${escapeMarkdown(page.title)}](${link})`;
          }),
        ),
        '',
      ].join('\n');
      await zip.add('index.md', Buffer.from(index, 'utf8'));

      // One file is read at a time and written straight into the archive.
      for (const id of usedImages) {
        const image = images.get(id) as Asset;
        await zip.add(image.zipPath as string, await storage.readFile(image.storagePath as string));
      }
      for (const id of usedAttachments) {
        const file = attachments.get(id) as Asset;
        await zip.add(file.zipPath as string, await storage.readFile(file.storagePath as string));
      }
      await zip.finish();
      return { files: modules.length + 1, images: usedImages.size, attachments: usedAttachments.size };
    },
  };
}
