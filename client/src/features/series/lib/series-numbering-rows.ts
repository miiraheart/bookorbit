import { isValidSeriesIndex, type SeriesUnnumberedBook, type SetSeriesIndexesRequest } from '@bookorbit/types'

export type SeriesNumberingRow = {
  bookId: number
  title: string | null
  book: SeriesUnnumberedBook
  value: string
  checked: boolean
}

/**
 * One row per book. A row starts chosen only when its title and folder agree on a single number;
 * anything less sure waits for the person.
 */
export function initialNumberingRows(books: readonly SeriesUnnumberedBook[]): SeriesNumberingRow[] {
  return books.map((book) => {
    const only = book.suggestions.length === 1 ? book.suggestions[0] : undefined
    const sure = !book.singleVolumeName && only !== undefined && only.sources.length > 1
    return { bookId: book.bookId, title: book.title, book, value: only && !book.singleVolumeName ? only.value : '', checked: sure }
  })
}

export function isRowValueValid(row: SeriesNumberingRow): boolean {
  return isValidSeriesIndex(row.value.trim())
}

export function selectedNumberingItems(rows: readonly SeriesNumberingRow[]): SetSeriesIndexesRequest['items'] {
  return rows.filter((row) => row.checked && isRowValueValid(row)).map((row) => ({ bookId: row.bookId, seriesIndex: row.value.trim() }))
}
