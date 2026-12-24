import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { SeriesCatalogPage, SeriesSlot } from '@bookorbit/types'
import { useSeriesCatalog } from './useSeriesCatalog'

const fetchSeriesCatalog = vi.hoisted(() => vi.fn<(seriesId: number, query: { page: number; all: boolean }) => Promise<SeriesCatalogPage>>())
vi.mock('../api/series-catalog', () => ({ fetchSeriesCatalog }))

const slot = (id: number): SeriesSlot => ({ kind: 'missing', entry: { id } }) as SeriesSlot

function page(items: SeriesSlot[], total: number, state: SeriesCatalogPage['summary']['state'] = 'linked', order = 'a'): SeriesCatalogPage {
  return {
    items,
    total,
    page: 0,
    order,
    size: 50,
    summary: { state, checkedAt: null, total, owned: 0, missing: total, toCheck: 0, upcoming: 0, hidden: 0 },
  }
}

describe('useSeriesCatalog', () => {
  beforeEach(() => {
    fetchSeriesCatalog.mockReset()
  })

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

  it('reads every shown page again before it swaps the list, and never lists a book twice', async () => {
    fetchSeriesCatalog.mockResolvedValueOnce(page([slot(1), slot(2)], 3)).mockResolvedValueOnce(page([slot(2), slot(3)], 3))
    const catalog = useSeriesCatalog(ref(7))
    await catalog.load()
    await catalog.loadMore()
    expect(catalog.slots.value).toEqual([slot(1), slot(2), slot(3)])

    fetchSeriesCatalog.mockResolvedValueOnce(page([slot(1), slot(4)], 3)).mockResolvedValueOnce(page([slot(5)], 3))
    const again = catalog.reload()
    expect(catalog.slots.value).toHaveLength(3)
    await again
    expect(catalog.slots.value).toEqual([slot(1), slot(4), slot(5)])
  })

  it('keeps the short list and its switch when the longer one cannot be read', async () => {
    fetchSeriesCatalog.mockResolvedValueOnce(page([slot(1)], 1)).mockRejectedValueOnce(new Error('500'))
    const catalog = useSeriesCatalog(ref(7))
    await catalog.load()
    await catalog.showAll(true)
    expect([catalog.all.value, catalog.failed.value]).toEqual([false, true])
  })

  it('takes Read off when the shown copy is marked unread, unless another copy is read', async () => {
    const owned = (id: number, otherCopyRead: boolean) =>
      ({ kind: 'owned', entry: { id }, book: { id }, otherCopies: 1, read: true, otherCopyRead, match: 'exact' }) as SeriesSlot
    fetchSeriesCatalog.mockResolvedValueOnce(page([owned(1, false), owned(2, true)], 2))
    const catalog = useSeriesCatalog(ref(7))
    await catalog.load()
    for (const id of [1, 2]) catalog.updateBook({ id, readStatus: { status: 'unread' } } as never)
    expect(catalog.slots.value).toMatchObject([{ read: false }, { read: true }])
  })

  it('loads what is left of the list in one go', async () => {
    for (const id of [1, 2, 3]) fetchSeriesCatalog.mockResolvedValueOnce(page([slot(id)], 3))
    const catalog = useSeriesCatalog(ref(7))
    await catalog.load()
    expect(await catalog.loadRest()).toBe(true)
    expect(catalog.slots.value).toHaveLength(3)
    await catalog.loadRest()
    expect(fetchSeriesCatalog).toHaveBeenCalledTimes(3)
  })

  it('still ends with the whole list when a refresh comes in while the rest is loading', async () => {
    fetchSeriesCatalog.mockImplementation((_id, query) => Promise.resolve(page([slot(query.page + 1)], 3)))
    const catalog = useSeriesCatalog(ref(7))
    await catalog.load()
    const rest = catalog.loadRest()
    await Promise.resolve()
    void catalog.reload()
    expect(await rest).toBe(true)
    expect(catalog.slots.value).toEqual([slot(1), slot(2), slot(3)])
  })

  it('says so when the rest cannot be read', async () => {
    fetchSeriesCatalog.mockResolvedValueOnce(page([slot(1)], 3)).mockRejectedValueOnce(new Error('500'))
    const catalog = useSeriesCatalog(ref(7))
    await catalog.load()
    expect(await catalog.loadRest()).toBe(false)
  })

  it('answers any number of changes during a reload with one more', async () => {
    fetchSeriesCatalog.mockImplementation(() => Promise.resolve(page([slot(1)], 1)))
    const catalog = useSeriesCatalog(ref(7))
    await catalog.load()
    await Promise.all([catalog.reload(), catalog.reload(), catalog.reload(), catalog.reload()])
    expect(fetchSeriesCatalog).toHaveBeenCalledTimes(3)
    expect(catalog.refreshing.value).toBe(false)
  })

  it('starts over when the list was worked out anew between two pages, so no book is skipped', async () => {
    const linked = 'linked' as const
    fetchSeriesCatalog
      .mockResolvedValueOnce(page([slot(1), slot(2)], 4))
      .mockResolvedValueOnce(page([slot(4)], 4, linked, 'b'))
      .mockResolvedValueOnce(page([slot(1), slot(3)], 4, linked, 'b'))
      .mockResolvedValueOnce(page([slot(2), slot(4)], 4, linked, 'b'))
    const catalog = useSeriesCatalog(ref(7))
    await catalog.load()
    await catalog.loadMore()
    expect(fetchSeriesCatalog.mock.calls.map(([, query]) => query.page)).toEqual([0, 1, 0, 1])
    expect(catalog.slots.value).toEqual([slot(1), slot(3), slot(2), slot(4)])
  })
})
