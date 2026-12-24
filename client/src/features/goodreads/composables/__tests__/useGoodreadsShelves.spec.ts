import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import {
  GOODREADS_CARD_CAP,
  type BookCard,
  type GoodreadsOverview,
  type GoodreadsShelfPage,
  type GoodreadsShelfRow,
  type GoodreadsSort,
} from '@bookorbit/types'

vi.mock('../../api/goodreads.api', () => ({
  fetchGoodreadsOverview: vi.fn<() => Promise<unknown>>(),
  fetchGoodreadsShelf: vi.fn<() => Promise<unknown>>(),
}))

import { fetchGoodreadsOverview, fetchGoodreadsShelf } from '../../api/goodreads.api'
import { useGoodreadsShelves } from '../useGoodreadsShelves'

const mockShelf = vi.mocked(fetchGoodreadsShelf)

function row(key: string, bookIds: number[]): GoodreadsShelfRow {
  return {
    key,
    goodreadsId: key,
    title: `Book ${key}`,
    authors: ['Author'],
    rating: null,
    isbn13: null,
    coverUrl: null,
    readAt: null,
    shelves: ['read'],
    bookIds,
    source: 'me',
    firstSeenAt: '2026-11-25T00:00:00.000Z',
    isNew: false,
    request: null,
    requests: {},
  }
}

function card(id: number, title = `Copy ${id}`): BookCard {
  return { id, title } as BookCard
}

function page(items: GoodreadsShelfRow[], cards: BookCard[], total = 10): GoodreadsShelfPage {
  return { total, items, cards }
}

function setup(onKeptRowsFailed: (append: boolean) => void = () => undefined) {
  const source = ref<string | null>('me')
  const shelf = ref<string | null>('read')
  const sort = ref<GoodreadsSort>('newest')
  const search = ref('')
  return { source, shelf, search, ...useGoodreadsShelves(source, shelf, sort, search, onKeptRowsFailed) }
}

describe('useGoodreadsShelves cards', () => {
  beforeEach(() => {
    mockShelf.mockReset()
  })

  it('keeps the cards of earlier pages when more rows are shown', async () => {
    const shelves = setup()
    mockShelf.mockResolvedValueOnce(page([row('a', [1, 2])], [card(1), card(2)]))
    await shelves.loadRows(false)
    mockShelf.mockResolvedValueOnce(page([row('b', [2, 3])], [card(2, 'Copy 2 again'), card(3)]))
    await shelves.loadRows(true)

    expect([...shelves.cardsById.value.keys()]).toEqual([1, 2, 3])
    expect(shelves.cardsById.value.get(2)?.title).toBe('Copy 2 again')
    expect(shelves.rows.value.map((entry) => entry.key)).toEqual(['a', 'b'])
  })

  it('replaces the cards on a fresh load', async () => {
    const shelves = setup()
    mockShelf.mockResolvedValueOnce(page([row('a', [1])], [card(1)]))
    await shelves.loadRows(false)
    mockShelf.mockResolvedValueOnce(page([row('c', [5])], [card(5)]))
    await shelves.loadRows(false)

    expect([...shelves.cardsById.value.keys()]).toEqual([5])
  })

  it('clears the cards when no shelf is chosen', async () => {
    const shelves = setup()
    mockShelf.mockResolvedValueOnce(page([row('a', [1])], [card(1)]))
    await shelves.loadRows(false)
    shelves.shelf.value = null
    await shelves.loadRows(false)

    expect(shelves.cardsById.value.size).toBe(0)
    expect(shelves.rows.value).toEqual([])
  })

  it('ignores the cards of a page that a newer load replaced', async () => {
    const shelves = setup()
    let finishFirst: (value: GoodreadsShelfPage) => void = () => {}
    mockShelf.mockReturnValueOnce(new Promise((resolve) => (finishFirst = resolve)))
    mockShelf.mockResolvedValueOnce(page([row('new', [9])], [card(9)]))
    const first = shelves.loadRows(false)
    await shelves.loadRows(false)
    finishFirst(page([row('old', [1])], [card(1)]))
    await first

    expect([...shelves.cardsById.value.keys()]).toEqual([9])
  })

  it('drops a removed copy from its row and from the cards', async () => {
    const shelves = setup()
    mockShelf.mockResolvedValueOnce(page([row('a', [1, 2]), row('b', [3])], [card(1), card(2), card(3)]))
    await shelves.loadRows(false)
    shelves.books.value = shelves.books.value.filter((entry) => entry.id !== 2 && entry.id !== 3)

    expect([...shelves.cardsById.value.keys()]).toEqual([1])
    expect(shelves.rows.value.map((entry) => entry.bookIds)).toEqual([[1], []])
  })

  it('replaces an updated card without touching the rows', async () => {
    const shelves = setup()
    mockShelf.mockResolvedValueOnce(page([row('a', [1])], [card(1)]))
    await shelves.loadRows(false)
    const before = shelves.rows.value
    shelves.books.value = [card(1, 'Renamed')]

    expect(shelves.cardsById.value.get(1)?.title).toBe('Renamed')
    expect(shelves.rows.value).toBe(before)
  })

  it('calls a row unavailable only when the server looked its copies up', async () => {
    const shelves = setup()
    const crowded = Array.from({ length: GOODREADS_CARD_CAP }, (_, index) => index + 1)
    mockShelf.mockResolvedValueOnce(page([row('full', crowded), row('hidden', [1]), row('past-cap', [GOODREADS_CARD_CAP + 1])], [card(5)]))
    await shelves.loadRows(false)
    const [full, hidden, pastCap] = shelves.rows.value

    expect(shelves.isUnavailable(full!)).toBe(false)
    expect(shelves.isUnavailable(hidden!)).toBe(true)
    expect(shelves.isUnavailable(pastCap!)).toBe(false)
  })

  it('keeps the looked up copies of earlier pages on Show more', async () => {
    const shelves = setup()
    mockShelf.mockResolvedValueOnce(page([row('a', [1])], []))
    await shelves.loadRows(false)
    mockShelf.mockResolvedValueOnce(page([row('b', [2])], [card(2)]))
    await shelves.loadRows(true)

    expect(shelves.isUnavailable(shelves.rows.value[0]!)).toBe(true)
    expect([...shelves.checkedIds.value]).toEqual([1, 2])
  })
})

describe('useGoodreadsShelves load states', () => {
  beforeEach(() => {
    mockShelf.mockReset()
    vi.mocked(fetchGoodreadsOverview).mockReset()
  })

  it('clears the last shelf as soon as another one starts loading', async () => {
    const shelves = setup()
    mockShelf.mockResolvedValueOnce(page([row('a', [1])], [card(1)], 300))
    await shelves.loadRows(false)
    mockShelf.mockReturnValue(new Promise(() => undefined))
    shelves.shelf.value = 'to-read'
    void shelves.loadRows(false)

    expect(shelves.rows.value).toEqual([])
    expect(shelves.total.value).toBe(0)
    expect(shelves.cardsById.value.size).toBe(0)
    expect(shelves.loading.value).toBe(true)
  })

  it('reports a failed shelf with nothing of the last one left', async () => {
    const onKept = vi.fn<(append: boolean) => void>()
    const shelves = setup(onKept)
    mockShelf.mockResolvedValueOnce(page([row('a', [1])], [card(1)], 300))
    await shelves.loadRows(false)
    mockShelf.mockRejectedValue(new Error('offline'))
    shelves.search.value = 'dune'
    await shelves.loadRows(false)

    expect(shelves.rows.value).toEqual([])
    expect(shelves.rowsError.value).toBe(true)
    expect(onKept).not.toHaveBeenCalled()
  })

  it('keeps the rows of the same shelf while it refreshes, and says so when the refresh fails', async () => {
    const onKept = vi.fn<(append: boolean) => void>()
    const shelves = setup(onKept)
    mockShelf.mockResolvedValueOnce(page([row('a', [1])], [card(1)]))
    await shelves.loadRows(false)
    let fail: (reason: unknown) => void = () => undefined
    mockShelf.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
    const refresh = shelves.loadRows(false)

    expect(shelves.rows.value.map((entry) => entry.key)).toEqual(['a'])
    fail(new Error('offline'))
    await refresh
    expect(shelves.rows.value.map((entry) => entry.key)).toEqual(['a'])
    expect(shelves.rowsError.value).toBe(false)
    expect(onKept).toHaveBeenCalledWith(false)
  })

  it('keeps the rows and says so when Show more fails', async () => {
    const onKept = vi.fn<(append: boolean) => void>()
    const shelves = setup(onKept)
    mockShelf.mockResolvedValueOnce(page([row('a', [1])], [card(1)], 300))
    await shelves.loadRows(false)
    mockShelf.mockRejectedValueOnce(new Error('offline'))
    await shelves.loadRows(true)

    expect(shelves.rows.value.map((entry) => entry.key)).toEqual(['a'])
    expect(shelves.rowsError.value).toBe(false)
    expect(onKept).toHaveBeenCalledWith(true)
  })

  it('keeps a failed overview apart from the shelf', async () => {
    const shelves = setup()
    mockShelf.mockResolvedValueOnce(page([], [], 0))
    await shelves.loadRows(false)
    vi.mocked(fetchGoodreadsOverview).mockRejectedValueOnce(new Error('offline'))
    await shelves.loadOverview()

    expect(shelves.overviewError.value).toBe(true)
    expect(shelves.rowsError.value).toBe(false)
  })

  it('clears a shelf error when the shelf is read again', async () => {
    const shelves = setup()
    mockShelf.mockRejectedValueOnce(new Error('offline'))
    await shelves.loadRows(false)
    expect(shelves.rowsError.value).toBe(true)
    mockShelf.mockReturnValueOnce(new Promise(() => undefined))
    void shelves.loadRows(false)

    expect(shelves.rowsError.value).toBe(false)
    expect(shelves.loading.value).toBe(true)
  })
})

describe('useGoodreadsShelves overview', () => {
  const overviewOf = (id: string) => ({ sources: [{ id }] }) as unknown as GoodreadsOverview

  it('drops an overview read that a newer one, or a change just saved, has overtaken', async () => {
    const shelves = setup()
    let answer!: (value: GoodreadsOverview) => void
    vi.mocked(fetchGoodreadsOverview).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const slow = shelves.loadOverview()
    shelves.setOverview(overviewOf('saved'))
    answer(overviewOf('old'))
    await slow

    expect(shelves.overview.value).toEqual(overviewOf('saved'))
    expect(shelves.overviewError.value).toBe(false)
  })
})
