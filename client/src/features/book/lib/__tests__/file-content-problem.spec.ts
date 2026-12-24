import { describe, expect, it } from 'vitest'

import { isUnreadableFile, readerFormatFor, unreadableReasonKey } from '../file-content-problem'

describe('file content problem helpers', () => {
  it('opens a PDF or a Kindle book named .epub in the reader for what it really is', () => {
    expect(readerFormatFor({ format: 'epub', contentProblem: 'pdf' })).toBe('pdf')
    expect(readerFormatFor({ format: 'epub', contentProblem: 'mobi' })).toBe('mobi')
  })

  it('keeps the stored format for a file without a problem, and EPUB when none is stored', () => {
    expect(readerFormatFor({ format: 'cbz', contentProblem: null })).toBe('cbz')
    expect(readerFormatFor({ format: null })).toBe('epub')
  })

  it('treats a cut-off EPUB and a file that is no book as unreadable, with the reason to show', () => {
    expect(isUnreadableFile({ format: 'epub', contentProblem: 'cut-off' })).toBe(true)
    expect(isUnreadableFile({ format: 'epub', contentProblem: 'not-epub' })).toBe(true)
    expect(isUnreadableFile({ format: 'epub', contentProblem: 'pdf' })).toBe(false)
    expect(unreadableReasonKey({ format: 'epub', contentProblem: 'cut-off' })).toBe('book.detail.files.contentProblem.sentence.cutOff')
    expect(unreadableReasonKey({ format: 'epub', contentProblem: 'pdf' })).toBeNull()
    expect(unreadableReasonKey(null)).toBeNull()
  })
})
