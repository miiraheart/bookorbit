import { open } from 'fs/promises';

import type { BookFileContentProblem } from '@bookorbit/types';

import { inspectEpubMediaOverlayFields, type EpubMediaOverlayColumnFields } from './epub-media-overlay-capability';

export type EpubFileInspectionFields = EpubMediaOverlayColumnFields & {
  contentProblem: BookFileContentProblem | null;
};

const HEAD_BYTES = 68;
const ZIP_END_RECORD = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
const ZIP_END_RECORD_MIN = 22;
const ZIP_END_RECORD_MAX = ZIP_END_RECORD_MIN + 0xffff;

function isSystemError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const { syscall, errno } = err as { syscall?: unknown; errno?: unknown };
  return typeof syscall === 'string' || typeof errno === 'number';
}

/** A zip that still ends with a whole end record failed for some other reason: it is not labelled and is tried again later. */
function zipEndRecordIsWhole(tail: Buffer): boolean {
  const start = tail.lastIndexOf(ZIP_END_RECORD);
  if (start === -1 || start + ZIP_END_RECORD_MIN > tail.length) return false;
  return start + ZIP_END_RECORD_MIN + tail.readUInt16LE(start + 20) <= tail.length;
}

export async function identifyContentProblem(absolutePath: string): Promise<BookFileContentProblem | null> {
  const handle = await open(absolutePath, 'r');
  try {
    const head = Buffer.alloc(HEAD_BYTES);
    await handle.read(head, 0, HEAD_BYTES, 0);
    if (head.toString('latin1', 0, 4) === '%PDF') return 'pdf';
    if (head.toString('latin1', 60, 68) === 'BOOKMOBI') return 'mobi';
    if (head.readUInt32BE(0) !== 0x504b0304) return 'not-epub';

    const { size } = await handle.stat();
    const tailLength = Math.min(size, ZIP_END_RECORD_MAX);
    const tail = Buffer.alloc(tailLength);
    await handle.read(tail, 0, tailLength, size - tailLength);
    return zipEndRecordIsWhole(tail) ? null : 'cut-off';
  } finally {
    await handle.close();
  }
}

/**
 * The media-overlay columns plus what the file really holds when it is named as an EPUB but cannot be read as one.
 * A file that could not be read at all (missing, no permission, disk error) gets no problem, so a later scan tries again.
 */
export async function inspectEpubFileFields(
  absolutePath: string,
  format: string | null,
  onError?: (err: unknown) => void,
): Promise<EpubFileInspectionFields> {
  const failure: { failed: boolean; err?: unknown } = { failed: false };
  const fields = await inspectEpubMediaOverlayFields(absolutePath, format, (err) => {
    failure.failed = true;
    failure.err = err;
    onError?.(err);
  });
  if (!failure.failed || isSystemError(failure.err)) return { ...fields, contentProblem: null };

  const contentProblem = await identifyContentProblem(absolutePath).catch(() => null);
  return { ...fields, contentProblem };
}

const PDB_RECORD_LIST = 78;
const MOBI_FILE_VERSION = 36;
const KF8_VERSION = 8;

/** A Kindle file's real extension: a KF8-only book (MOBI header version 8) is `.azw3`; older and hybrid books are `.mobi`. */
export async function kindleFormatOf(absolutePath: string): Promise<'mobi' | 'azw3'> {
  const handle = await open(absolutePath, 'r');
  try {
    const recordList = Buffer.alloc(4);
    await handle.read(recordList, 0, 4, PDB_RECORD_LIST);
    const firstRecord = recordList.readUInt32BE(0);
    const header = Buffer.alloc(MOBI_FILE_VERSION + 4);
    const { bytesRead } = await handle.read(header, 0, header.length, firstRecord);
    if (bytesRead < header.length || header.toString('latin1', 16, 20) !== 'MOBI') return 'mobi';
    return header.readUInt32BE(MOBI_FILE_VERSION) === KF8_VERSION ? 'azw3' : 'mobi';
  } finally {
    await handle.close();
  }
}
