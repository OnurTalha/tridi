// Reads single files out of a big ZIP without loading all of it: a sliced plate can be over 100 MB of G-code.
import fs from 'node:fs';
import zlib from 'node:zlib';
import type { Readable } from 'node:stream';

export interface ZipEntry {
  name: string;
  method: number;
  compressed: number;
  /** Where the entry's local header starts. */
  offset: number;
}

const EOCD = 0x06054b50;
const EOCD64 = 0x06064b50;
const LOCATOR64 = 0x07064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX_DIRECTORY = 16 * 1024 * 1024;

const bad = () => new Error('The file is damaged.');

function read(fd: number, at: number, length: number): Buffer {
  if (!Number.isSafeInteger(at) || at < 0 || length < 0) throw bad();
  const buf = Buffer.alloc(length);
  if (fs.readSync(fd, buf, 0, length, at) !== length) throw bad();
  return buf;
}

/** The files in a ZIP, from its central directory. */
export function zipEntries(file: string): ZipEntry[] {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const tailAt = Math.max(0, size - 65_557);
    const tail = read(fd, tailAt, size - tailAt);
    let end = tail.length - 22;
    while (end >= 0 && tail.readUInt32LE(end) !== EOCD) end--;
    if (end < 0) throw bad();
    let length = tail.readUInt32LE(end + 12);
    let start = tail.readUInt32LE(end + 16);
    if (end >= 20 && tail.readUInt32LE(end - 20) === LOCATOR64) {
      const big = read(fd, Number(tail.readBigUInt64LE(end - 12)), 56);
      if (big.readUInt32LE(0) !== EOCD64) throw bad();
      length = Number(big.readBigUInt64LE(40));
      start = Number(big.readBigUInt64LE(48));
    }
    if (length > MAX_DIRECTORY) throw bad();
    const dir = read(fd, start, length);
    const entries: ZipEntry[] = [];
    for (let p = 0; p + 46 <= dir.length && dir.readUInt32LE(p) === CENTRAL; ) {
      const nameLength = dir.readUInt16LE(p + 28);
      const extraLength = dir.readUInt16LE(p + 30);
      const extraAt = p + 46 + nameLength;
      const next = extraAt + extraLength + dir.readUInt16LE(p + 32);
      if (next > dir.length) throw bad();
      let compressed = dir.readUInt32LE(p + 20);
      let offset = dir.readUInt32LE(p + 42);
      // Sizes that don't fit in 32 bits are in an extra field: size, compressed size, offset, each only when needed.
      for (let e = extraAt; e + 4 <= extraAt + extraLength; e += 4 + dir.readUInt16LE(e + 2)) {
        if (dir.readUInt16LE(e) !== 1) continue;
        let v = e + 4 + (dir.readUInt32LE(p + 24) === 0xffffffff ? 8 : 0);
        if (compressed === 0xffffffff) {
          compressed = Number(dir.readBigUInt64LE(v));
          v += 8;
        }
        if (offset === 0xffffffff) offset = Number(dir.readBigUInt64LE(v));
      }
      entries.push({ name: dir.toString('utf8', p + 46, extraAt), method: dir.readUInt16LE(p + 10), compressed, offset });
      p = next;
    }
    return entries;
  } finally {
    fs.closeSync(fd);
  }
}

/** One file's contents, unpacked as they're read. */
export function openEntry(file: string, entry: ZipEntry): Readable {
  const fd = fs.openSync(file, 'r');
  let start: number;
  try {
    const local = read(fd, entry.offset, 30);
    if (local.readUInt32LE(0) !== LOCAL || (entry.method !== 0 && entry.method !== 8)) throw bad();
    start = entry.offset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
  } finally {
    fs.closeSync(fd);
  }
  const raw = fs.createReadStream(file, { start, end: start + Math.max(1, entry.compressed) - 1, highWaterMark: 1 << 20 });
  if (entry.method === 0) return raw;
  const inflate = zlib.createInflateRaw({ chunkSize: 1 << 20 });
  raw.on('error', (err) => inflate.destroy(err));
  return raw.pipe(inflate);
}
