import { seriesUnitClass, type BookCard } from '@bookorbit/types'

/** A volume with a number can be moved in a reader's own order; chapters, issues and unnumbered books keep their place. */
export function canMoveInReadingOrder(book: Pick<BookCard, 'seriesIndex' | 'seriesUnit'>): boolean {
  return book.seriesIndex != null && seriesUnitClass(book.seriesUnit) === 'volume'
}
