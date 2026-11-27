import type { PrismaClient } from '@prisma/client';
import type { StorageService } from '../../contracts/storage.js';
import { asObject } from '../extraction/context.js';
import { blockText, compactText } from '../normalize/html-normalizer.js';
import type { ListItemDetail, ParsedBlock } from '../normalize/model.js';
import type { PageRenderInput, RenderAttachment, RenderImage, StoredBlock } from './html.js';

export interface OutlinePage {
  id: string;
  title: string;
  depth: number;
  status: string;
  hidden: boolean;
}

/** Pages in reading order: each parent, then its children, by ordinal. */
export async function loadOutline(prisma: PrismaClient, documentId: string): Promise<OutlinePage[]> {
  const pages = await prisma.documentPage.findMany({
    where: { documentId },
    orderBy: [{ ordinal: 'asc' }, { id: 'asc' }],
    select: { id: true, title: true, parentPageId: true, status: true, rawSource: true },
  });
  const ids = new Set(pages.map((p) => p.id));
  const children = new Map<string | null, typeof pages>();
  for (const page of pages) {
    // A parent that is not in this document is treated as the root.
    const parent = page.parentPageId && ids.has(page.parentPageId) ? page.parentPageId : null;
    children.set(parent, [...(children.get(parent) ?? []), page]);
  }
  const ordered: OutlinePage[] = [];
  const seen = new Set<string>();
  const visit = (parent: string | null, depth: number) => {
    for (const page of children.get(parent) ?? []) {
      if (seen.has(page.id)) continue;
      seen.add(page.id);
      const raw = asObject(page.rawSource);
      ordered.push({
        id: page.id,
        title: page.title,
        depth,
        status: page.status,
        hidden: raw.isEffectivelyHidden === true || raw.isHidden === true,
      });
      visit(page.id, depth + 1);
    }
  };
  visit(null, 0);
  // A cycle in parent links would leave pages unvisited; never drop them.
  for (const page of pages) {
    if (!seen.has(page.id)) {
      ordered.push({ id: page.id, title: page.title, depth: 0, status: page.status, hidden: false });
    }
  }
  return ordered;
}

/** What the validator expects to find for one rendered page. */
export interface PageExpectation {
  /** The start of the page title, compacted. */
  head: string;
  /** The end of the last piece of text on the page, compacted. */
  tail: string;
  /** Images that were downloaded and should appear in the PDF. */
  images: number;
  /** Images that should appear but have no stored file. */
  missingImages: number;
}

const SNIPPET = 24;
export const normalizeText = (text: string): string => compactText(text.normalize('NFKC'));

function eachBlock(blocks: ParsedBlock[], visit: (block: ParsedBlock) => void): void {
  const items = (list: ListItemDetail[]) => {
    for (const item of list) {
      eachBlock(item.blocks ?? [], visit);
      items(item.children ?? []);
    }
  };
  for (const block of blocks) {
    visit(block);
    if (block.type === 'LIST' || block.type === 'CHECKLIST') items(block.items);
    if (block.type === 'QUOTE' || block.type === 'CALLOUT') eachBlock(block.blocks, visit);
    if (block.type === 'TABLE') {
      for (const cell of [...block.snapshot.headerRows, ...block.snapshot.rows].flat()) eachBlock(cell.blocks, visit);
    }
  }
}

/** Text pieces that print without anything in between: paragraphs, list items, cells. */
function textPieces(blocks: ParsedBlock[]): string[] {
  const pieces: string[] = [];
  const items = (list: ListItemDetail[]) => {
    for (const item of list) {
      pieces.push(item.runs.map((r) => r.text).join(''));
      pieces.push(...textPieces(item.blocks ?? []));
      items(item.children ?? []);
    }
  };
  for (const block of blocks) {
    switch (block.type) {
      case 'LIST':
      case 'CHECKLIST':
        items(block.items);
        break;
      case 'QUOTE':
      case 'CALLOUT':
        pieces.push(...textPieces(block.blocks));
        break;
      case 'TABLE': {
        if (block.snapshot.caption) pieces.push(block.snapshot.caption);
        const rows = block.snapshot.headerHidden ? block.snapshot.rows : [...block.snapshot.headerRows, ...block.snapshot.rows];
        for (const cell of rows.flat()) pieces.push(...textPieces(cell.blocks));
        break;
      }
      default:
        pieces.push(blockText([block]));
    }
  }
  return pieces;
}

export function expectationFor(title: string, blocks: ParsedBlock[], images: Map<string, RenderImage>): PageExpectation {
  const pieces = textPieces(blocks).map(normalizeText).filter(Boolean);
  const last = pieces.at(-1) ?? normalizeText(title);
  let rendered = 0;
  let missing = 0;
  eachBlock(blocks, (block) => {
    if (block.type !== 'IMAGE') return;
    if (images.get(block.assetId)?.src) rendered += 1;
    else missing += 1;
  });
  return { head: normalizeText(title).slice(0, SNIPPET), tail: last.slice(-SNIPPET), images: rendered, missingImages: missing };
}

/** Loads one page's blocks and its stored images. Only this page's images are held in memory. */
export async function loadPage(
  prisma: PrismaClient,
  storage: StorageService,
  page: OutlinePage,
): Promise<PageRenderInput> {
  const rows = await prisma.documentBlock.findMany({
    where: { pageId: page.id, parentBlockId: null },
    orderBy: { ordinal: 'asc' },
    select: { type: true, content: true },
  });
  const blocks = rows.map((row) => ({ ...asObject(row.content), type: row.type }) as unknown as StoredBlock);

  const images = new Map<string, RenderImage>();
  for (const image of await prisma.documentImage.findMany({ where: { pageId: page.id, tableRowId: null } })) {
    let src: string | undefined;
    if (image.status === 'COMPLETED' && image.storagePath && image.mimeType?.startsWith('image/')) {
      if (await storage.fileExists(image.storagePath)) {
        const data = await storage.readFile(image.storagePath);
        src = `data:${image.mimeType};base64,${data.toString('base64')}`;
      }
    }
    const width = asObject(image.rawSource).widthPx;
    images.set(image.id, {
      src,
      fileName: image.fileName,
      caption: image.caption ?? undefined,
      widthPx: typeof width === 'number' ? width : undefined,
    });
  }

  const attachments = new Map<string, RenderAttachment>();
  for (const file of await prisma.documentAttachment.findMany({ where: { pageId: page.id, tableRowId: null } })) {
    attachments.set(file.id, { fileName: file.fileName, available: file.status === 'COMPLETED' });
  }
  return { title: page.title, depth: page.depth, hidden: page.hidden, blocks, images, attachments };
}
