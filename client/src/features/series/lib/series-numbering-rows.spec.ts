import { describe, expect, it } from 'vitest'
import type { SeriesUnnumberedBook } from '@bookorbit/types'

import { initialNumberingRows, selectedNumberingItems } from './series-numbering-rows'

function book(bookId: number, values: { value: string; sources: ('title' | 'folder')[] }[], singleVolumeName = false): SeriesUnnumberedBook {
  return { bookId, title: `Book ${bookId}`, singleVolumeName, suggestions: values.map((v) => ({ ...v, evidence: v.value })) }
}

describe('series numbering rows', () => {
  it('starts a row chosen only when the title and the folder agree on one number', () => {
    const rows = initialNumberingRows([
      book(1, [{ value: '7', sources: ['title', 'folder'] }]),
      book(2, [{ value: '3', sources: ['folder'] }]),
      book(3, [
        { value: '1', sources: ['title'] },
        { value: '2', sources: ['folder'] },
      ]),
      book(4, []),
      book(5, [], true),
    ])

    expect(rows.map((row) => [row.bookId, row.value, row.checked])).toEqual([
      [1, '7', true],
      [2, '3', false],
      [3, '', false],
      [4, '', false],
      [5, '', false],
    ])
  })

  it('sends only chosen rows with a valid number', () => {
    const rows = initialNumberingRows([book(1, [{ value: '7', sources: ['title', 'folder'] }]), book(2, []), book(3, [])])
    rows[1]!.checked = true
    rows[1]!.value = ' 2.5 '
    rows[2]!.checked = true
    rows[2]!.value = '14b'

    expect(selectedNumberingItems(rows)).toEqual([
      { bookId: 1, seriesIndex: '7' },
      { bookId: 2, seriesIndex: '2.5' },
    ])
  })
})
