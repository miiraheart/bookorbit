import { describe, expect, it } from 'vitest'
import type { BookCardLinkInfo } from '@bookorbit/types'
import type { BookCard } from '@bookorbit/types'
import { cardFormatKinds, readAlongStateOfBook, readAlongStateOfCopies } from './card-formats'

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

  it('counts an EPUB that reads along on its own as ready, and otherwise asks the pair', () => {
    const files = (overlay: boolean) =>
      [
        { id: 1, format: 'epub', role: 'content', mediaOverlay: overlay ? { available: true } : null },
        { id: 2, format: 'm4b', role: 'content' },
      ] as BookCard['files']
    const pair = (id: number) => (id === 5 ? 'paired' : null)
    expect(readAlongStateOfBook({ id: 5, files: files(true) }, pair)).toBe('ready')
    expect(readAlongStateOfBook({ id: 5, files: files(false) }, pair)).toBe('paired')
    expect(readAlongStateOfBook({ id: 6, files: files(false) }, pair)).toBeNull()
  })

  it('is ready for several copies of one work when any copy is, and otherwise takes the first state', () => {
    const pair = (id: number) => (({ 1: 'pairable', 2: 'ready' }) as Record<number, 'pairable' | 'ready'>)[id] ?? null
    expect(readAlongStateOfCopies(false, [1, 2], pair)).toBe('ready')
    expect(readAlongStateOfCopies(false, [1, 3], pair)).toBe('pairable')
    expect(readAlongStateOfCopies(true, [3], pair)).toBe('ready')
    expect(readAlongStateOfCopies(false, [3], pair)).toBeNull()
  })
})
