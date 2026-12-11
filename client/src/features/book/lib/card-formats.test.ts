import { describe, expect, it } from 'vitest'
import type { BookCardLinkInfo } from '@bookorbit/types'
import { cardFormatKinds, hasBuiltInReadAlong } from './card-formats'

function linked(books: Array<{ bookId: number; libraryId: number; formats: string[] }>): BookCardLinkInfo {
  return {
    groupId: 1,
    memberCount: books.length + 1,
    books: books.map((book) => ({ ...book, mediaKind: book.formats[0] === 'm4b' || book.formats[0] === 'mp3' ? 'audiobook' : 'ebook' })),
  }
}

describe('cardFormatKinds', () => {
  it('lists what the work has, book first, whichever record holds it', () => {
    expect(cardFormatKinds(['m4b'], linked([{ bookId: 2, libraryId: 7, formats: ['epub'] }]))).toEqual([
      { kind: 'ebook', lead: 'epub', extra: 0, badges: [{ key: 'epub', linked: true, libraryId: 7 }] },
      { kind: 'audiobook', lead: 'm4b', extra: 0, badges: [{ key: 'm4b', linked: false, libraryId: null }] },
    ])
  })

  it('counts the other file types of a kind, own ones first', () => {
    const kinds = cardFormatKinds(['epub', 'pdf'], linked([{ bookId: 2, libraryId: 7, formats: ['mobi'] }]))
    expect(kinds.map((entry) => [entry.kind, entry.lead, entry.extra])).toEqual([['ebook', 'epub', 2]])
  })

  it('folds an EPUB with built-in narration into the ebook, and says nothing of a kind the work lacks', () => {
    expect(cardFormatKinds(['epub:readalong'], null).map((entry) => [entry.kind, entry.lead])).toEqual([['ebook', 'epub']])
    expect(cardFormatKinds(['cbz'], null).map((entry) => entry.kind)).toEqual(['comic'])
    expect(cardFormatKinds([], null)).toEqual([])
  })

  it('knows an EPUB that reads along on its own', () => {
    expect(hasBuiltInReadAlong(['epub:readalong', 'm4b'])).toBe(true)
    expect(hasBuiltInReadAlong(['epub', 'm4b'])).toBe(false)
  })
})
