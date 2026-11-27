export interface DetectedType {
  mimeType: string;
  extension: string;
}

const ascii = (data: Buffer, start: number, end: number) => data.subarray(start, end).toString('latin1');

/** Identifies images by their bytes, never by name or declared type. */
export function detectImageType(data: Buffer): DetectedType | undefined {
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    return { mimeType: 'image/png', extension: 'png' };
  }
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return { mimeType: 'image/jpeg', extension: 'jpg' };
  }
  if (['GIF87a', 'GIF89a'].includes(ascii(data, 0, 6))) return { mimeType: 'image/gif', extension: 'gif' };
  if (ascii(data, 0, 4) === 'RIFF' && ascii(data, 8, 12) === 'WEBP') {
    return { mimeType: 'image/webp', extension: 'webp' };
  }
  if (ascii(data, 4, 8) === 'ftyp') {
    const brand = ascii(data, 8, 12);
    if (brand === 'avif' || brand === 'avis') return { mimeType: 'image/avif', extension: 'avif' };
    if (['heic', 'heix', 'mif1'].includes(brand)) return { mimeType: 'image/heic', extension: 'heic' };
  }
  if (ascii(data, 0, 2) === 'BM' && data.length > 26) return { mimeType: 'image/bmp', extension: 'bmp' };
  const head = data.subarray(0, 1024).toString('utf8').replace(/^﻿/, '').trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(head)) {
    return { mimeType: 'image/svg+xml', extension: 'svg' };
  }
  return undefined;
}

/** A storage-safe extension taken from a file name, or "bin". */
export function safeExtension(fileName: string): string {
  return /\.([A-Za-z0-9]{1,8})$/.exec(fileName)?.[1]?.toLowerCase() ?? 'bin';
}
