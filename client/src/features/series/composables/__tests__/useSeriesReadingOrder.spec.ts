import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BookCard, SeriesDetail } from '@bookorbit/types'

import { setSeriesReadingOrder } from '../../api/series'
import { useSeriesReadingOrder } from '../useSeriesReadingOrder'

const toast = vi.hoisted(() => ({ success: vi.fn<(message: string) => void>(), error: vi.fn<(message: string) => void>() }))
vi.mock('vue-sonner', () => ({ toast }))
vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) }),
}))
vi.mock('../../api/series', () => ({ setSeriesReadingOrder: vi.fn<typeof setSeriesReadingOrder>() }))

const card = (id: number, seriesIndex: string | null, seriesUnit: BookCard['seriesUnit'] = null) =>
  ({ id, title: `Book ${id}`, seriesIndex, seriesUnit }) as BookCard

function setup() {
  const seriesInfo = ref({
    readingOrder: {
      moves: [
        { position: '0', readAfter: '10' },
        { position: '5', readAfter: null },
      ],
      here: { bookId: 2, position: '2' },
      next: { bookId: 1, position: '0' },
    },
  } as unknown as SeriesDetail)
  const onSaved = vi.fn<() => void>()
  return { order: useSeriesReadingOrder(ref(7367), seriesInfo, onSaved), onSaved }
}

describe('useSeriesReadingOrder', () => {
  beforeEach(() => {
    vi.mocked(setSeriesReadingOrder).mockReset().mockResolvedValue({ moves: [], here: null, next: null })
  })

  it('says on each card where the reader stands, on every copy of that book, and which books they moved', () => {
    const { order } = setup()

    const notes = order.notesFor([card(1, '00'), card(2, '2'), card(22, '02'), card(3, '5'), card(4, '7')])

    expect(notes.get(1)).toBe('series.readingOrder.next · series.readingOrder.readAfterNote:{"position":"10"}')
    expect(notes.get(2)).toBe('series.readingOrder.here')
    expect(notes.get(22)).toBe('series.readingOrder.here')
    expect(notes.get(3)).toBe('series.readingOrder.readFirstNote')
    expect(notes.has(4)).toBe(false)
  })

  it('opens on the book’s current place, and never for a chapter or an unnumbered book', () => {
    const { order } = setup()

    order.openFor(card(9, null))
    order.openFor(card(8, '3', 'chapter'))
    expect(order.sheetOpen.value).toBe(false)

    order.openFor(card(1, '0'))
    expect(order.sheetOpen.value).toBe(true)
    expect(order.targetPlacement.value).toEqual({ choice: 'after', after: '10' })
  })

  it.each([
    ['after', ' 11 ', '11'],
    ['first', '', 'first'],
    ['series', '', null],
  ] as const)('saves "%s" for this book and reloads the page in the new order', async (choice, after, readAfter) => {
    const { order, onSaved } = setup()
    order.openFor(card(1, '0'))

    await order.save(choice, after)

    expect(setSeriesReadingOrder).toHaveBeenCalledWith(7367, { position: '0', readAfter })
    expect(order.sheetOpen.value).toBe(false)
    expect(onSaved).toHaveBeenCalled()
  })

  it('keeps the sheet open with a message when the save fails', async () => {
    const { order, onSaved } = setup()
    vi.mocked(setSeriesReadingOrder).mockRejectedValue(new Error('500'))
    order.openFor(card(1, '0'))

    await order.save('after', '11')

    expect(order.sheetOpen.value).toBe(true)
    expect(order.saveError.value).toBe('series.readingOrder.saveFailed')
    expect(onSaved).not.toHaveBeenCalled()
  })
})
