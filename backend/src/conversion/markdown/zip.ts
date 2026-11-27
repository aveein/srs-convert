import { crc32, deflateRawSync } from 'node:zlib';

/** Anything chunks can be written to, such as an HTTP response. */
export interface ZipSink {
  write(chunk: Buffer): void | Promise<void>;
}

interface CentralRecord {
  name: Buffer;
  crc: number;
  compressedSize: number;
  size: number;
  method: number;
  offset: number;
  time: number;
  date: number;
}

const UTF8_FLAG = 0x0800;
const MAX_32 = 0xffffffff;

function dosDateTime(at: Date): { time: number; date: number } {
  const year = Math.max(1980, at.getFullYear());
  return {
    time: (at.getHours() << 11) | (at.getMinutes() << 5) | Math.floor(at.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(),
  };
}

/** Already-compressed formats gain nothing from deflate. */
const STORE = /\.(png|jpe?g|gif|webp|avif|heic|zip|gz|pdf|mp4|mov|mp3)$/i;

/**
 * A minimal ZIP writer: each entry is written as soon as it is added, so only
 * one file is held in memory at a time. No ZIP64, so the archive and each
 * entry must stay under 4 GiB.
 */
export class ZipWriter {
  private readonly records: CentralRecord[] = [];
  private readonly names = new Set<string>();
  private offset = 0;
  private finished = false;

  constructor(
    private readonly sink: ZipSink,
    private readonly modified = new Date(),
  ) {}

  /** Adds one file. Names use forward slashes and must be unique. */
  async add(path: string, data: Buffer): Promise<void> {
    if (this.finished) throw new Error('The archive is already finished.');
    if (!path || path.startsWith('/') || path.split('/').some((part) => part === '..' || part === '')) {
      throw new Error(`Unsafe entry name: ${path}`);
    }
    if (this.names.has(path)) throw new Error(`Duplicate entry name: ${path}`);
    this.names.add(path);

    const name = Buffer.from(path, 'utf8');
    const crc = crc32(data);
    let method = 0;
    let body = data;
    if (!STORE.test(path) && data.length > 64) {
      const deflated = deflateRawSync(data, { level: 6 });
      if (deflated.length < data.length) {
        method = 8;
        body = deflated;
      }
    }
    if (data.length >= MAX_32 || body.length >= MAX_32 || this.offset + body.length >= MAX_32) {
      throw new Error('The archive is too large for a ZIP without ZIP64.');
    }
    const { time, date } = dosDateTime(this.modified);

    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4); // version needed
    header.writeUInt16LE(UTF8_FLAG, 6);
    header.writeUInt16LE(method, 8);
    header.writeUInt16LE(time, 10);
    header.writeUInt16LE(date, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(body.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(name.length, 26);
    header.writeUInt16LE(0, 28);

    this.records.push({ name, crc, compressedSize: body.length, size: data.length, method, offset: this.offset, time, date });
    await this.sink.write(Buffer.concat([header, name]));
    await this.sink.write(body);
    this.offset += header.length + name.length + body.length;
  }

  /** Writes the central directory. Call once, after the last entry. */
  async finish(): Promise<void> {
    if (this.finished) return;
    this.finished = true;
    const start = this.offset;
    const parts: Buffer[] = [];
    for (const record of this.records) {
      const entry = Buffer.alloc(46);
      entry.writeUInt32LE(0x02014b50, 0);
      entry.writeUInt16LE(0x0314, 4); // made by: UNIX, version 2.0
      entry.writeUInt16LE(20, 6);
      entry.writeUInt16LE(UTF8_FLAG, 8);
      entry.writeUInt16LE(record.method, 10);
      entry.writeUInt16LE(record.time, 12);
      entry.writeUInt16LE(record.date, 14);
      entry.writeUInt32LE(record.crc, 16);
      entry.writeUInt32LE(record.compressedSize, 20);
      entry.writeUInt32LE(record.size, 24);
      entry.writeUInt16LE(record.name.length, 28);
      entry.writeUInt16LE(0, 30); // extra
      entry.writeUInt16LE(0, 32); // comment
      entry.writeUInt16LE(0, 34); // disk
      entry.writeUInt16LE(0, 36); // internal attributes
      entry.writeUInt32LE((0o100644 << 16) >>> 0, 38); // regular file, rw-r--r--
      entry.writeUInt32LE(record.offset, 42);
      parts.push(entry, record.name);
    }
    const directory = Buffer.concat(parts);
    if (this.records.length > 0xffff || start + directory.length >= MAX_32) {
      throw new Error('The archive has too many entries for a ZIP without ZIP64.');
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(this.records.length, 8);
    end.writeUInt16LE(this.records.length, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(start, 16);
    end.writeUInt16LE(0, 20);
    await this.sink.write(directory);
    await this.sink.write(end);
    this.offset += directory.length + end.length;
  }

  get entryCount(): number {
    return this.records.length;
  }
}
