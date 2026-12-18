import type { BookFileContentProblem } from '@bookorbit/types'

/** The short row label and the full sentence for a file named as an EPUB that cannot be read as one. */
export const FILE_CONTENT_PROBLEM_KEYS: Record<BookFileContentProblem, { label: string; sentence: string }> = {
  pdf: { label: 'book.detail.files.contentProblem.label.pdf', sentence: 'book.detail.files.contentProblem.sentence.pdf' },
  mobi: { label: 'book.detail.files.contentProblem.label.mobi', sentence: 'book.detail.files.contentProblem.sentence.mobi' },
  'cut-off': { label: 'book.detail.files.contentProblem.label.cutOff', sentence: 'book.detail.files.contentProblem.sentence.cutOff' },
  'not-epub': { label: 'book.detail.files.contentProblem.label.notEpub', sentence: 'book.detail.files.contentProblem.sentence.notEpub' },
}
