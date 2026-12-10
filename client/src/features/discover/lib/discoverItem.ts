import type { DiscoverAward, DiscoverItem } from '@bookorbit/types'

/** The library copy an item points at: a certain one first, else the one that may be this book. */
export function heldBookId(item: DiscoverItem): number | null {
  return item.bookIds[0] ?? item.possiblyOwnedBookId ?? null
}

export function goodreadsBookUrl(item: DiscoverItem): string {
  return `https://www.goodreads.com/book/show/${encodeURIComponent(item.goodreadsId ?? item.key)}`
}

/** Another prize this book shows up under, for the small "also" note; trending twins of the same list are left out. */
export function otherAward(item: DiscoverItem): DiscoverAward | null {
  const shown = item.award
  const other = item.appearances.find(
    ({ award }) => award && (!shown || award.key !== shown.key || award.year !== shown.year),
  )
  return other?.award ?? null
}
