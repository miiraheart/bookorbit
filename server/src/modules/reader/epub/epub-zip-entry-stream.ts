import type { FileHandle } from 'fs/promises';
import { pipeline, Readable } from 'stream';
import * as unzipper from 'unzipper';
import { createInflateRaw } from 'zlib';

const LOCAL_FILE_HEADER_SIGNATURE = 0x04034b50;
const LOCAL_FILE_HEADER_LENGTH = 30;
const COMPRESSION_STORED = 0;
const COMPRESSION_DEFLATED = 8;
const FLAG_ENCRYPTED = 0x01;

/** What reading an entry's bytes needs of it: kept instead of unzipper's record, which holds the whole directory alive. */
export type EpubZipEntryRecord = Pick<
  unzipper.File,
  'path' | 'offsetToLocalFileHeader' | 'compressedSize' | 'uncompressedSize' | 'flags' | 'compressionMethod'
>;

export function epubZipEntryRecord(file: EpubZipEntryRecord): EpubZipEntryRecord {
  return {
    path: file.path,
    offsetToLocalFileHeader: file.offsetToLocalFileHeader,
    compressedSize: file.compressedSize,
    uncompressedSize: file.uncompressedSize,
    flags: file.flags,
    compressionMethod: file.compressionMethod,
  };
}

/**
 * A read of `file` that leaves it open when it ends, so one descriptor serves the directory, the header and
 * the data. A read destroyed before its end (a dropped reply, a deflated range left early) closes the
 * descriptor, so every read that shares it is awaited before the range itself is opened.
 */
function readFrom(file: FileHandle, start: number, end?: number): Readable {
  return file.createReadStream({ start, end, autoClose: false });
}

/**
 * The archive's directory, read through an open descriptor. Every read of one request goes through the
 * same descriptor, so a copy replaced by a rename meanwhile never lends its offsets to the new file.
 */
export function openEpubZipDirectory(file: FileHandle, size: number): Promise<unzipper.CentralDirectory> {
  return unzipper.Open.custom({
    // As unzipper's own file source does, `length` is read one byte past; the directory parser expects it.
    stream: (offset: number, length?: number) => readFrom(file, offset, length ? offset + length : undefined),
    size: () => Promise.resolve(size),
  });
}

async function readBytes(file: FileHandle, start: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await file.read(buffer, 0, length, start);
  return buffer.subarray(0, bytesRead);
}

/** The entry's data follows its local header, whose name and extra field can differ in length from the central directory's. */
export async function epubZipEntryDataOffset(file: FileHandle, entry: EpubZipEntryRecord): Promise<number> {
  const header = await readBytes(file, entry.offsetToLocalFileHeader, LOCAL_FILE_HEADER_LENGTH);
  if (header.length < LOCAL_FILE_HEADER_LENGTH || header.readUInt32LE(0) !== LOCAL_FILE_HEADER_SIGNATURE) {
    throw new Error(`Invalid local file header for zip entry: ${entry.path}`);
  }
  const nameLength = header.readUInt16LE(26);
  const extraLength = header.readUInt16LE(28);
  return entry.offsetToLocalFileHeader + LOCAL_FILE_HEADER_LENGTH + nameLength + extraLength;
}

async function* inflatedSlice(file: FileHandle, dataStart: number, compressedSize: number, skip: number, take: number): AsyncGenerator<Buffer> {
  // Leaving the loop early destroys the inflater, and pipeline then stops the read.
  const inflated = pipeline(readFrom(file, dataStart, dataStart + compressedSize - 1), createInflateRaw(), () => {});
  let toSkip = skip;
  let remaining = take;
  for await (const chunk of inflated as AsyncIterable<Buffer>) {
    if (toSkip >= chunk.length) {
      toSkip -= chunk.length;
      continue;
    }
    const slice = chunk.subarray(toSkip, toSkip + remaining);
    toSkip = 0;
    remaining -= slice.length;
    yield slice;
    if (remaining === 0) return;
  }
  throw new Error('Zip entry ended before the requested range');
}

/**
 * Bytes `start` to `end` (inclusive) of a zip entry's uncompressed content, read without holding
 * the entry in memory. A stored entry, as narration audio usually is, is read straight from its
 * offset; a deflated one is inflated from the start and the bytes before `start` dropped.
 */
export async function openEpubZipEntryRange(
  /** Left open: the caller closes it once the range is sent. */
  file: FileHandle,
  entry: EpubZipEntryRecord,
  start: number,
  end: number,
  /** Where the entry's data starts, when the caller already read it. */
  knownDataStart?: number,
): Promise<Readable> {
  if (start < 0 || end < start || end >= entry.uncompressedSize) {
    throw new RangeError(`Range ${start}-${end} is outside zip entry ${entry.path}`);
  }
  if (entry.flags & FLAG_ENCRYPTED) throw new Error(`Encrypted zip entry: ${entry.path}`);
  const dataStart = knownDataStart ?? (await epubZipEntryDataOffset(file, entry));

  if (entry.compressionMethod === COMPRESSION_STORED) {
    if (entry.compressedSize !== entry.uncompressedSize) throw new Error(`Stored zip entry sizes disagree: ${entry.path}`);
    return readFrom(file, dataStart + start, dataStart + end);
  }
  if (entry.compressionMethod === COMPRESSION_DEFLATED) {
    return Readable.from(inflatedSlice(file, dataStart, entry.compressedSize, start, end - start + 1), { objectMode: false });
  }
  throw new Error(`Unsupported compression method ${entry.compressionMethod} for zip entry: ${entry.path}`);
}
