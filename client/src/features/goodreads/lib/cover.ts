import type { GoodreadsShelfItem } from '@bookorbit/types'

/** Where a row's cover loads from: BookOrbit's cached copy when the server gave one, else the cover's own address. */
export function coverOf(row: Pick<GoodreadsShelfItem, 'coverUrl' | 'coverSrc'>): string | null {
  return row.coverSrc ?? row.coverUrl
}
