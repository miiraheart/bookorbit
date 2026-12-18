import { recordMediaKinds, type BookCard, type BookDetail, type BookFileRef, type LinkedBookSummary } from '@bookorbit/types'

import { pickCopies } from '@/features/goodreads/lib/copies'

export type ReadAlongRecordFile = Pick<BookFileRef, 'id' | 'format' | 'role' | 'mediaOverlay'>

/** A book record seen by the read-along step. A record known only as a linked edition carries no files. */
export interface ReadAlongRecord {
  id: number
  libraryId?: number | null
  files: readonly ReadAlongRecordFile[]
  fromLink?: true
}

/**
 * What the read-along step looks at: the record holding the ebook and the one holding the
 * audiobook (the same record when it holds both), and, for a book page, its linked editions.
 */
export interface ReadAlongSubject {
  ebook: ReadAlongRecord | null
  audio: ReadAlongRecord | null
  linked: readonly LinkedBookSummary[]
}

function linkedRecord(linked: LinkedBookSummary | undefined): ReadAlongRecord | null {
  return linked ? { id: linked.bookId, libraryId: linked.libraryId, files: [], fromLink: true } : null
}

/** A book page or quick view: the book fills the kinds it holds, its first present linked edition the other. */
export function readAlongSubjectOfBook(book: Pick<BookDetail, 'id' | 'libraryId' | 'files' | 'linkedBooks'>): ReadAlongSubject {
  const kinds = recordMediaKinds(book.files)
  const linked = (book.linkedBooks ?? []).filter((entry) => entry.status === 'present')
  return {
    ebook: kinds.ebook ? book : linkedRecord(linked.find((entry) => entry.mediaKind === 'ebook')),
    audio: kinds.audiobook ? book : linkedRecord(linked.find((entry) => entry.mediaKind === 'audiobook')),
    linked,
  }
}

/** The library copies of a Goodreads row; a missing copy cannot be opened or paired. */
export function readAlongSubjectOfCards(cards: readonly BookCard[]): ReadAlongSubject {
  const { ebook, audio } = pickCopies(cards.filter((card) => card.status !== 'missing'))
  return { ebook, audio, linked: [] }
}
