import { CONTENT_PROBLEM_REAL_FORMAT, type BookFileContentProblem } from '@bookorbit/types'

/** The short row label and the full sentence for a file named as an EPUB that cannot be read as one. */
export const FILE_CONTENT_PROBLEM_KEYS: Record<BookFileContentProblem, { label: string; sentence: string }> = {
  pdf: { label: 'book.detail.files.contentProblem.label.pdf', sentence: 'book.detail.files.contentProblem.sentence.pdf' },
  mobi: { label: 'book.detail.files.contentProblem.label.mobi', sentence: 'book.detail.files.contentProblem.sentence.mobi' },
  'cut-off': { label: 'book.detail.files.contentProblem.label.cutOff', sentence: 'book.detail.files.contentProblem.sentence.cutOff' },
  'not-epub': { label: 'book.detail.files.contentProblem.label.notEpub', sentence: 'book.detail.files.contentProblem.sentence.notEpub' },
}

interface ReadableFile {
  format: string | null
  contentProblem?: BookFileContentProblem | null
}

/** The reader a file opens in: a PDF or a Kindle book named `.epub` opens in the reader for what it really is. */
export function readerFormatFor(file: ReadableFile): string {
  const real = file.contentProblem ? CONTENT_PROBLEM_REAL_FORMAT[file.contentProblem] : undefined
  return real ?? file.format ?? 'epub'
}

/** A file no reader can open: an EPUB cut off before its end, or bytes that are no book at all. */
export function isUnreadableFile(file: ReadableFile): boolean {
  return !!file.contentProblem && !CONTENT_PROBLEM_REAL_FORMAT[file.contentProblem]
}

/** Why Read is off for a file no reader can open, as a message key; null for a file that opens. */
export function unreadableReasonKey(file: ReadableFile | null | undefined): string | null {
  return file && isUnreadableFile(file) ? FILE_CONTENT_PROBLEM_KEYS[file.contentProblem!].sentence : null
}
