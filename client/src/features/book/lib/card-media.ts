import {
  getBookMediaKind,
  getBookMediaProfile,
  isContentBookFile,
  type BookCard,
  type ConcreteBookMediaKind,
  type CoverAspectRatio,
  type CoverMedium,
} from '@bookorbit/types'

export type CardMediaView = {
  kind: ConcreteBookMediaKind
  coverAspectRatio: CoverAspectRatio
  /** The cover slot to ask for by name, or undefined when the book's default face is already that slot. */
  coverMedium: CoverMedium | undefined
}

/**
 * How a card looks in a grid that shows one medium, such as a series' Audiobooks group: the cover,
 * frame, format badge and action of that medium rather than of the book's primary file. Null when
 * the book has no file of that kind, so it keeps its own face.
 */
export function cardMediaView(
  book: Pick<BookCard, 'files' | 'coverAspectRatio'>,
  kind: ConcreteBookMediaKind | null | undefined,
): CardMediaView | null {
  if (!kind) return null
  if (!book.files.some((file) => isContentBookFile(file) && getBookMediaKind(file.format) === kind)) return null
  const medium: CoverMedium = kind === 'audiobook' ? 'audio' : 'ebook'
  const coverAspectRatio: CoverAspectRatio = medium === 'audio' ? '1/1' : '2/3'
  // The server frames a book by the slot its default face serves, so a matching frame means the
  // default URL already shows this medium; reusing it keeps the thumbnail other views have cached.
  return { kind, coverAspectRatio, coverMedium: coverAspectRatio === book.coverAspectRatio ? undefined : medium }
}

export type WorkBookFace = {
  /** The linked edition whose cover the card wears. */
  bookId: number
  kind: ConcreteBookMediaKind
  coverMedium: CoverMedium
  coverVersion: string | null
  hasCover: boolean
}

const BOOK_FACE_ORDER: readonly ConcreteBookMediaKind[] = ['ebook', 'comic']

/**
 * A work is a book: when a card's own edition is an audiobook but the work it is linked with also
 * has a book edition, the card wears that edition's cover. The audiobook's own cover shows only when
 * the work has no book edition, or when the grid asked for the audiobook medium.
 */
export function workBookFace(book: Pick<BookCard, 'files' | 'linked'>, kind: ConcreteBookMediaKind | null | undefined): WorkBookFace | null {
  if (kind) return null
  if (getBookMediaProfile(book.files).primaryMediaKind !== 'audiobook') return null
  const members = book.linked?.books ?? []
  for (const wanted of BOOK_FACE_ORDER) {
    const member = members.find((candidate) => candidate.mediaKind === wanted)
    if (member) {
      return {
        bookId: member.bookId,
        kind: wanted,
        coverMedium: 'ebook',
        coverVersion: member.coverVersion ?? null,
        hasCover: member.hasCover !== false,
      }
    }
  }
  return null
}

/**
 * The cover slot a list card asks for. A grid that shows one medium asks for it; otherwise a book
 * whose primary file is its audiobook but which also holds an ebook shows its book cover.
 */
export function listCoverMedium(book: Pick<BookCard, 'files' | 'coverAspectRatio'>, kind: ConcreteBookMediaKind | null | undefined): CoverMedium | undefined {
  if (kind) return cardMediaView(book, kind)?.coverMedium
  const profile = getBookMediaProfile(book.files)
  return profile.primaryMediaKind === 'audiobook' && profile.hasEbook ? cardMediaView(book, 'ebook')?.coverMedium : undefined
}

/** Every card in a list, shelf or search is this shape, whatever its format or library; square shows only in book details. */
export const LIST_COVER_ASPECT_RATIO: CoverAspectRatio = '2/3'
