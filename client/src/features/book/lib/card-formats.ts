import {
  formatOfKey,
  getBookMediaKind,
  type BookCard,
  type BookCardLinkInfo,
  type ConcreteBookMediaKind,
  type ReadAlongBookState,
} from '@bookorbit/types'
import { cardFormatBadges, type CardFormatBadge } from './book-link'
import { hasReadAlongFile } from './file-capabilities'

const KIND_ORDER: readonly ConcreteBookMediaKind[] = ['ebook', 'comic', 'audiobook']

export type CardFormatKind = {
  kind: ConcreteBookMediaKind
  /** The first format of this kind: the card's own before a linked edition's. */
  lead: string
  /** How many other file types of the same kind the work has. */
  extra: number
  badges: CardFormatBadge[]
}

/**
 * What the work has, one entry per kind (book first, then comic, then audiobook), whichever record or
 * library holds it. A kind the work lacks has no entry.
 */
export function cardFormatKinds(ownKeys: readonly string[], linked: BookCardLinkInfo | null | undefined): CardFormatKind[] {
  const badges = cardFormatBadges(
    ownKeys.map((key) => formatOfKey(key)),
    linked,
  )
  return KIND_ORDER.flatMap((kind) => {
    const ofKind = badges.filter((badge) => getBookMediaKind(badge.key) === kind)
    return ofKind.length > 0 ? [{ kind, lead: ofKind[0]!.key, extra: ofKind.length - 1, badges: ofKind }] : []
  })
}

/**
 * A book's read-along state as every book part shows it: ready when one of its EPUBs carries its own narration, else
 * the state its pair has. The grid card, the list row marks and Discover all ask this, so they count the same books.
 */
export function readAlongStateOfBook(
  book: Pick<BookCard, 'id' | 'files'>,
  pairState: (bookId: number) => ReadAlongBookState | null,
): ReadAlongBookState | null {
  return readAlongStateOfCopies(hasReadAlongFile(book.files), [book.id], pairState)
}

/** The same rule over several copies of one work (a Discover book held twice): ready when any copy is. */
export function readAlongStateOfCopies(
  builtIn: boolean,
  bookIds: readonly number[],
  pairState: (bookId: number) => ReadAlongBookState | null,
): ReadAlongBookState | null {
  if (builtIn) return 'ready'
  const states = bookIds.map(pairState).filter((state): state is ReadAlongBookState => state !== null)
  return states.includes('ready') ? 'ready' : (states[0] ?? null)
}
