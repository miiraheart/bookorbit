import type { BookRequestMediaKind, BulkRequestDestination, BulkRequestItemPayload, GoodreadsShelfItem, MetadataCandidate } from '@bookorbit/types'
import { candidateTitle, normalizeCoverUrl, requestSeriesIndex } from '@/features/book-requests/composables/useRequestSubmission'
import { goodreadsWork } from '@/features/goodreads/api/goodreads.api'

/**
 * One book as its own Request button sends it: a Goodreads-shaped row (Discover, an author's works)
 * through the same work builder, in the language that button would use.
 */
export function goodreadsItemPayload(item: GoodreadsShelfItem, language: string | null): BulkRequestItemPayload {
  const work = goodreadsWork(item, language)
  const coverUrl = normalizeCoverUrl(work.coverUrl)
  return {
    key: item.key,
    title: work.title,
    authors: work.authors,
    providerKey: work.providerKey,
    providerId: work.providerId,
    ...(work.isbn13 ? { isbn13: work.isbn13 } : {}),
    ...(coverUrl ? { coverUrl } : {}),
    ...(work.language ? { language: work.language } : {}),
  }
}

/** A book already on the shelf: the missing format is asked for from that book, as its page does. */
export interface LibraryBookLike {
  id: number
  title: string | null
  authors?: { name: string }[] | string[]
  isbn13?: string | null
  language?: string | null
  seriesName?: string | null
  seriesIndex?: number | string | null
}

/** A request names a whole series position only: "1.5" or "1-2" is left out, as the request form leaves it. */
function wholeIndex(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isInteger(number) && number >= 0 ? number : null
}

export function libraryBookPayload(book: LibraryBookLike): BulkRequestItemPayload {
  const authors = (book.authors ?? []).map((author) => (typeof author === 'string' ? author : author.name)).filter(Boolean)
  return {
    key: `book-${book.id}`,
    title: book.title?.trim() || `#${book.id}`,
    targetBookId: book.id,
    ...(authors.length ? { authors } : {}),
    ...(book.isbn13 ? { isbn13: book.isbn13 } : {}),
    ...(book.language ? { language: book.language } : {}),
    ...(book.seriesName ? { seriesName: book.seriesName } : {}),
    ...(wholeIndex(book.seriesIndex) !== null ? { seriesIndex: wholeIndex(book.seriesIndex)! } : {}),
  }
}

/**
 * A search result as its own Request button describes the work: the record it is built from, the
 * edition's ISBN it chose, the cover on screen and the language picked on the form.
 */
export function candidatePayload(
  key: string,
  candidate: MetadataCandidate,
  extra: {
    isbn13: string | null
    coverUrl: string | null
    language: string | null
    destinations?: Partial<Record<BookRequestMediaKind, BulkRequestDestination>>
  },
): BulkRequestItemPayload {
  const seriesIndex = requestSeriesIndex(candidate)
  const coverUrl = normalizeCoverUrl(extra.coverUrl)
  return {
    key,
    title: candidateTitle(candidate),
    ...(candidate.subtitle ? { subtitle: candidate.subtitle } : {}),
    ...(candidate.authors?.length ? { authors: candidate.authors } : {}),
    ...(candidate.seriesName ? { seriesName: candidate.seriesName } : {}),
    ...(seriesIndex !== null && seriesIndex >= 0 ? { seriesIndex } : {}),
    ...(extra.isbn13 ? { isbn13: extra.isbn13 } : {}),
    ...(candidate.publishedYear != null ? { publishedYear: candidate.publishedYear } : {}),
    ...(extra.language ? { language: extra.language } : {}),
    ...(coverUrl ? { coverUrl } : {}),
    providerKey: candidate.provider,
    providerId: candidate.providerId,
    ...(extra.destinations && Object.keys(extra.destinations).length ? { destinations: extra.destinations } : {}),
  }
}

/** A format's library, folder and formats as picked, leaving out what was not picked. Null when nothing was. */
export function pickedDestination(libraryId: number | null, folderId: number | null, formats: string[]): BulkRequestDestination | null {
  const destination: BulkRequestDestination = {
    ...(libraryId !== null ? { targetLibraryId: libraryId } : {}),
    ...(folderId !== null ? { targetFolderId: folderId } : {}),
    ...(formats.length ? { preferredFormats: [...formats] } : {}),
  }
  return Object.keys(destination).length ? destination : null
}
