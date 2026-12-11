import { describe, expect, it } from 'vitest'
import { getBookMediaKind, type BookCard } from '@bookorbit/types'
import { LIST_COVER_ASPECT_RATIO, cardMediaView, listCoverMedium, workBookFace } from './card-media'

type CardBook = Pick<BookCard, 'files' | 'coverAspectRatio'>

function makeBook(formats: string[], coverAspectRatio: CardBook['coverAspectRatio'] = '2/3'): CardBook {
  return {
    coverAspectRatio,
    files: formats.map((format, index) => ({ id: index + 1, format, role: index === 0 ? 'primary' : 'content', sizeBytes: null })),
  }
}

describe('cardMediaView', () => {
  it('returns null without a media kind', () => {
    expect(cardMediaView(makeBook(['epub', 'm4b']), null)).toBeNull()
    expect(cardMediaView(makeBook(['epub', 'm4b']), undefined)).toBeNull()
  })

  it('returns null when the book has no file of the kind, so it keeps its own face', () => {
    expect(cardMediaView(makeBook(['epub']), 'audiobook')).toBeNull()
    expect(cardMediaView(makeBook(['m4b'], '1/1'), 'ebook')).toBeNull()
  })

  it('ignores sidecar files when deciding whether the book has the kind', () => {
    const book: CardBook = {
      coverAspectRatio: '2/3',
      files: [
        { id: 1, format: 'epub', role: 'primary', sizeBytes: null },
        { id: 2, format: 'mp3', role: 'supplement', sizeBytes: null },
      ],
    }

    expect(cardMediaView(book, 'audiobook')).toBeNull()
  })

  it('asks for the audio cover in a square frame when the default face is the ebook', () => {
    expect(cardMediaView(makeBook(['epub', 'm4b'], '2/3'), 'audiobook')).toEqual({ kind: 'audiobook', coverAspectRatio: '1/1', coverMedium: 'audio' })
  })

  it('asks for the ebook cover in a portrait frame when the default face is the audiobook', () => {
    expect(cardMediaView(makeBook(['m4b', 'epub'], '1/1'), 'ebook')).toEqual({ kind: 'ebook', coverAspectRatio: '2/3', coverMedium: 'ebook' })
  })

  it('keeps the default cover URL when the default face already serves the medium', () => {
    expect(cardMediaView(makeBook(['m4b'], '1/1'), 'audiobook')).toEqual({ kind: 'audiobook', coverAspectRatio: '1/1', coverMedium: undefined })
    expect(cardMediaView(makeBook(['epub', 'm4b'], '2/3'), 'ebook')).toEqual({ kind: 'ebook', coverAspectRatio: '2/3', coverMedium: undefined })
  })

  it('shows a comic from the ebook cover slot', () => {
    expect(cardMediaView(makeBook(['m4b', 'cbz'], '1/1'), 'comic')).toEqual({ kind: 'comic', coverAspectRatio: '2/3', coverMedium: 'ebook' })
  })
})

type WorkBook = Pick<BookCard, 'files' | 'linked' | 'coverAspectRatio'>

function linkedWork(ownFormats: string[], members: Array<{ bookId: number; formats: string[]; hasCover?: boolean; coverVersion?: string | null }>): WorkBook {
  return {
    ...makeBook(ownFormats, ownFormats[0] === 'm4b' ? '1/1' : '2/3'),
    linked: {
      groupId: 1,
      memberCount: members.length + 1,
      books: members.map((member) => ({
        bookId: member.bookId,
        libraryId: 9,
        formats: member.formats,
        mediaKind: getBookMediaKind(member.formats[0]),
        ...(member.hasCover === undefined ? {} : { hasCover: member.hasCover }),
        ...(member.coverVersion === undefined ? {} : { coverVersion: member.coverVersion }),
      })),
    },
  }
}

describe('workBookFace', () => {
  it('dresses a linked audiobook as its book edition: the ebook cover', () => {
    const work = linkedWork(['m4b'], [{ bookId: 42, formats: ['epub'], hasCover: true, coverVersion: 'link:2026-12-01T00:00:00.000Z' }])

    expect(workBookFace(work, null)).toEqual({
      bookId: 42,
      kind: 'ebook',
      coverMedium: 'ebook',
      coverVersion: 'link:2026-12-01T00:00:00.000Z',
      hasCover: true,
    })
  })

  it('prefers an ebook edition over a comic, and reads an older server without cover fields as covered', () => {
    const work = linkedWork(['m4b'], [
      { bookId: 7, formats: ['cbz'] },
      { bookId: 8, formats: ['pdf'] },
    ])

    expect(workBookFace(work, undefined)).toMatchObject({ bookId: 8, kind: 'ebook', coverVersion: null, hasCover: true })
  })

  it('keeps its own audiobook cover for an audiobook-only work', () => {
    const work = linkedWork(['m4b'], [{ bookId: 5, formats: ['mp3'] }])

    expect(workBookFace(work, null)).toBeNull()
    expect(workBookFace(makeBook(['m4b'], '1/1'), null)).toBeNull()
  })

  it('leaves a card that is already a book alone, with its own cover', () => {
    const work = linkedWork(['epub'], [{ bookId: 5, formats: ['m4b'] }])

    expect(workBookFace(work, null)).toBeNull()
  })

  it('keeps the audiobook face where the shelf asked for audiobooks, such as Continue listening', () => {
    const work = linkedWork(['m4b'], [{ bookId: 42, formats: ['epub'] }])

    expect(workBookFace(work, 'audiobook')).toBeNull()
  })
})

describe('list cards', () => {
  it('have one book shape, whatever the format or library', () => {
    expect(LIST_COVER_ASPECT_RATIO).toBe('2/3')
  })

  it('show the book cover of a record whose primary file is its audiobook, unless the grid asked for audiobooks', () => {
    expect(listCoverMedium(makeBook(['m4b', 'epub'], '1/1'), null)).toBe('ebook')
    expect(listCoverMedium(makeBook(['m4b', 'epub'], '2/3'), null)).toBeUndefined()
    expect(listCoverMedium(makeBook(['m4b'], '1/1'), null)).toBeUndefined()
    expect(listCoverMedium(makeBook(['epub', 'm4b'], '2/3'), 'audiobook')).toBe('audio')
  })
})
