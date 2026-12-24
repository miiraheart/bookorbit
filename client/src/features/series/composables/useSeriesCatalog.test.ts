import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { SeriesCatalogPage, SeriesSlot } from '@bookorbit/types'
import { useSeriesCatalog } from './useSeriesCatalog'

const fetchSeriesCatalog = vi.hoisted(() => vi.fn<(seriesId: number, query: { page: number; all: boolean }) => Promise<SeriesCatalogPage>>())
vi.mock('../api/series-catalog', () => ({ fetchSeriesCatalog }))

const slot = (id: number): SeriesSlot => ({ kind: 'missing', entry: { id } }) as SeriesSlot

function page(items: SeriesSlot[], total: number, state: SeriesCatalogPage['summary']['state'] = 'linked'): SeriesCatalogPage {
  return {
    items,
    total,
    page: 0,
    size: 50,
    summary: { state, checkedAt: null, total, owned: 0, missing: total, toCheck: 0, upcoming: 0, hidden: 0 },
  }
}

describe('useSeriesCatalog', () => {
  beforeEach(() => fetchSeriesCatalog.mockReset())

  it('loads page after page until the list is whole', async () => {
    fetchSeriesCatalog.mockResolvedValueOnce(page([slot(1), slot(2)], 3)).mockResolvedValueOnce(page([slot(3)], 3))
    const catalog = useSeriesCatalog(ref(7))
    await catalog.load()
    expect(catalog.available.value).toBe(true)
    expect(catalog.hasMore.value).toBe(true)
    await catalog.loadMore()
    expect(fetchSeriesCatalog).toHaveBeenLastCalledWith(7, { page: 1, all: false })
    expect(catalog.slots.value).toHaveLength(3)
    expect(catalog.hasMore.value).toBe(false)
  })

  it('has nothing to show for a series not tied to Hardcover, or when the read fails', async () => {
    fetchSeriesCatalog.mockResolvedValueOnce(page([], 0, 'unchecked'))
    const catalog = useSeriesCatalog(ref(7))
    expect(catalog.settled.value).toBe(false)
    await catalog.load()
    expect([catalog.settled.value, catalog.available.value, catalog.failed.value]).toEqual([true, false, false])

    fetchSeriesCatalog.mockRejectedValueOnce(new Error('500'))
    await catalog.load()
    expect([catalog.settled.value, catalog.failed.value]).toEqual([true, true])
  })

  it('starts the list again when box sets are asked for, and ignores an answer that comes late', async () => {
    let answerLate: (value: SeriesCatalogPage) => void = () => undefined
    fetchSeriesCatalog.mockReturnValueOnce(new Promise((resolve) => (answerLate = resolve))).mockResolvedValueOnce(page([slot(1), slot(9)], 2))
    const catalog = useSeriesCatalog(ref(7))
    const first = catalog.load()
    await catalog.showAll(true)
    answerLate(page([slot(1)], 1))
    await first
    expect(fetchSeriesCatalog).toHaveBeenLastCalledWith(7, { page: 0, all: true })
    expect(catalog.slots.value).toHaveLength(2)
  })
})
