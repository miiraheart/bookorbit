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
  coverAspectRatio: CoverAspectRatio
  coverMedium: CoverMedium
  coverVersion: string | null
  hasCover: boolean
}

const BOOK_FACE_ORDER: readonly ConcreteBookMediaKind[] = ['ebook', 'comic']

/**
 * A work is a book: when a card's own edition is an audiobook but the work it is linked with also
 * has a book edition, the card wears that edition's portrait cover. The audiobook keeps its square
 * face only when the work has no book edition, or when the grid asked for the audiobook medium.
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
        coverAspectRatio: '2/3',
        coverMedium: 'ebook',
        coverVersion: member.coverVersion ?? null,
        hasCover: member.hasCover !== false,
      }
    }
  }
  return null
}

/** The frame a card takes in a grid or shelf: the work's book face first, then the grid's medium, then the book's own. */
export function cardCoverAspectRatio(book: Pick<BookCard, 'files' | 'linked' | 'coverAspectRatio'>, kind: ConcreteBookMediaKind | null | undefined) {
  return workBookFace(book, kind)?.coverAspectRatio ?? cardMediaView(book, kind)?.coverAspectRatio ?? book.coverAspectRatio
}
