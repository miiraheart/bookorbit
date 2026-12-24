import {
  AUTHOR_WORKS_PROVIDER_KEY,
  MAX_BULK_REQUEST_ITEMS,
  type BulkRequestItemPayload,
  type SeriesCatalogEntryView,
  type SeriesSlot,
} from '@bookorbit/types'

/** Out, missing, asked for by nobody yet, and nothing in the library that would hold a request back. */
export function isRequestable(slot: SeriesSlot): slot is Extract<SeriesSlot, { kind: 'missing' }> {
  return slot.kind === 'missing' && slot.blocked === null && slot.requests.length === 0
}

export const seriesEntryKey = (entryId: number) => `series-entry-${entryId}`

/** One book of the series as a batch asks for it, filed under its Hardcover page. */
export function seriesEntryPayload(entry: SeriesCatalogEntryView, seriesName: string, language: string | null): BulkRequestItemPayload {
  const publishedYear = entry.releaseDate ? Number(entry.releaseDate.slice(0, 4)) : null
  return {
    key: seriesEntryKey(entry.id),
    title: entry.title,
    seriesName,
    providerKey: AUTHOR_WORKS_PROVIDER_KEY,
    providerId: entry.slug ?? entry.providerBookId,
    ...(entry.position ? { seriesIndex: Number(entry.position) } : {}),
    ...(entry.authors.length > 0 ? { authors: entry.authors } : {}),
    ...(entry.isbn13 ? { isbn13: entry.isbn13 } : {}),
    ...(entry.coverUrl ? { coverUrl: entry.coverUrl } : {}),
    ...(publishedYear ? { publishedYear } : {}),
    ...(language ? { language } : {}),
  }
}

/** Every book of the list a batch may ask for, up to what one batch holds. */
export function requestablePayloads(slots: readonly SeriesSlot[], seriesName: string, language: string | null): BulkRequestItemPayload[] {
  return slots
    .filter(isRequestable)
    .slice(0, MAX_BULK_REQUEST_ITEMS)
    .map((slot) => seriesEntryPayload(slot.entry, seriesName, language))
}
