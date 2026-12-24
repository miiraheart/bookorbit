import {
  AUTHOR_WORKS_PROVIDER_KEY,
  BOOK_REQUEST_MEDIA_KINDS,
  type AuthorWork,
  type GoodreadsRequestState,
  type GoodreadsShelfRow,
} from '@bookorbit/types'

export const AUTHOR_WORKS_SOURCE = 'hardcover'

export function hardcoverBookUrl(slug: string): string {
  return `https://hardcover.app/books/${encodeURIComponent(slug)}`
}

/** What a book known only by its Hardcover record says of itself. */
export type HardcoverWork = Pick<AuthorWork, 'slug' | 'title' | 'authors' | 'coverUrl' | 'ownedBookIds' | 'requests'>

function newestRequest(work: HardcoverWork): GoodreadsRequestState | null {
  let newest: GoodreadsRequestState | null = null
  for (const kind of BOOK_REQUEST_MEDIA_KINDS) {
    const state = work.requests[kind]
    if (state && (!newest || state.id > newest.id)) newest = state
  }
  return newest
}

/** A work in the shape the Goodreads card, menu and pair panel take, so its requests go out under the Hardcover slug. */
export function toShelfRow(work: HardcoverWork): GoodreadsShelfRow {
  return {
    key: work.slug,
    goodreadsId: null,
    title: work.title,
    authors: work.authors,
    rating: null,
    isbn13: null,
    coverUrl: work.coverUrl,
    readAt: null,
    shelves: [],
    bookIds: work.ownedBookIds,
    providerKey: AUTHOR_WORKS_PROVIDER_KEY,
    source: AUTHOR_WORKS_SOURCE,
    firstSeenAt: '',
    isNew: false,
    request: newestRequest(work),
    requests: work.requests,
  }
}
