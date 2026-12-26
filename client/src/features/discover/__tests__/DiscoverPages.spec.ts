import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import type { DiscoverListPage, DiscoverShelfGrid } from '@bookorbit/types'
import { ApiError } from '@/lib/api-json'
import { useDisplaySettings } from '@/composables/useDisplaySettings'
import { renderAt } from './discoverHarness'
import { bookDetail, discoverItem } from './fixtures'

const mocks = vi.hoisted(() => ({
  fetchList: vi.fn<(id: string) => Promise<unknown>>(),
  loadMore: vi.fn<(id: string) => Promise<unknown>>(),
  fetchShelf: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  fetchBook: vi.fn<(id: string) => Promise<unknown>>(),
}))

vi.mock('../api/discover.api', () => ({
  fetchDiscoverList: mocks.fetchList,
  loadMoreDiscoverList: mocks.loadMore,
  fetchDiscoverShelf: mocks.fetchShelf,
  fetchDiscoverBook: mocks.fetchBook,
}))
vi.mock('@/features/auth/composables/usePermissions', async () => {
  const { computed } = await import('vue')
  return { usePermissions: () => ({ hasPermission: () => true, isDemoRestrictedAccount: computed(() => false) }) }
})
vi.mock('@/features/book-requests/composables/useRequestDestinationDefault', () => ({
  useRequestLanguageDefault: () => ({ load: async () => true, resolveLanguage: () => 'en' }),
}))
vi.mock('@/features/next-up/composables/useNextUp', () => ({
  useNextUp: () => ({ ensureLoaded: async () => undefined, isQueued: () => false, add: vi.fn<() => Promise<boolean>>(), remove: async () => true }),
}))

import DiscoverListView from '../views/DiscoverListView.vue'
import DiscoverShelfView from '../views/DiscoverShelfView.vue'

const { portraitCoverSize } = useDisplaySettings()

function listPage(count: number, overrides: Partial<DiscoverListPage> = {}): DiscoverListPage {
  return {
    list: {
      id: '50',
      title: 'The Best Epic Fantasy',
      bookCount: 4906,
      voters: 27250,
      covers: [],
      tabs: ['fantasy'],
      fetchedAt: '2026-12-10T03:40:00.000Z',
    },
    items: Array.from({ length: count }, (_, index) => discoverItem(String(3001 + index), { rank: index + 1, votes: 1000 - index })),
    hasMore: true,
    pages: 1,
    cards: [],
    ...overrides,
  }
}

describe('Discover list page', () => {
  afterEach(() => {
    vi.clearAllMocks()
    document.body.innerHTML = ''
  })

  it('shows the list inside the app, ranked with votes, and loads the next 100 on asking', async () => {
    mocks.fetchList.mockResolvedValue(listPage(3))
    mocks.loadMore.mockResolvedValue(listPage(5, { hasMore: false, pages: 2 }))
    const { wrapper } = await renderAt(DiscoverListView, '/discover/lists/50')
    expect(mocks.fetchList).toHaveBeenCalledWith('50', 'all')
    expect(wrapper.find('h1').text()).toBe('The Best Epic Fantasy')
    expect(wrapper.text()).toContain('4,906 books')
    const items = wrapper.findAll('[data-testid="discover-list-item"]')
    expect(items).toHaveLength(3)
    expect(items[0].text()).toContain('1,000 votes')
    // Cards take the cover size setting, like every other book grid, and never stretch to fill the row.
    expect(wrapper.get('[data-testid="discover-list-grid"]').attributes('style')).toContain(
      `repeat(auto-fill, min(100%, ${portraitCoverSize.value}px))`,
    )
    await wrapper.find('[data-testid="discover-list-more"]').trigger('click')
    await flushPromises()
    expect(mocks.loadMore).toHaveBeenCalledWith('50', 'all')
    expect(wrapper.findAll('[data-testid="discover-list-item"]')).toHaveLength(5)
    expect(wrapper.find('[data-testid="discover-list-more"]').exists()).toBe(false)
  })

  it('says when to try again when too many pages were asked for, and keeps the books shown', async () => {
    mocks.fetchList.mockResolvedValue(listPage(3))
    mocks.loadMore.mockRejectedValue(new ApiError('limited', 429, 'DISCOVER_RATE_LIMITED', null, { retryAfterSeconds: 42 }))
    const { wrapper } = await renderAt(DiscoverListView, '/discover/lists/50')
    await wrapper.find('[data-testid="discover-list-more"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="discover-list-more-error"]').text()).toBe('Too many pages asked for. Try again in 42 s.')
    expect(wrapper.findAll('[data-testid="discover-list-item"]')).toHaveLength(3)
  })

  it('opens a book of the list in the sheet', async () => {
    mocks.fetchList.mockResolvedValue(listPage(2))
    mocks.fetchBook.mockResolvedValue(bookDetail())
    const { wrapper, router } = await renderAt(DiscoverListView, '/discover/lists/50')
    await wrapper.findAll('[data-testid="goodreads-open"]')[0].trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.book).toBe('3001')
    expect(mocks.fetchBook).toHaveBeenCalledWith('3001', 'all')
  })
})

describe('Discover See all page', () => {
  afterEach(() => {
    vi.clearAllMocks()
    document.body.innerHTML = ''
  })

  function grid(overrides: Partial<DiscoverShelfGrid> = {}): DiscoverShelfGrid {
    return {
      id: 'top-week',
      key: 'top-week',
      tab: 'fantasy',
      lang: 'fr',
      sort: 'rank',
      titleParams: {},
      basis: { key: 'goodreadsGenreWeek', params: {} },
      items: [discoverItem('a', { rank: 1 }), discoverItem('b', { rank: 2 })],
      lists: [],
      cards: [],
      ...overrides,
    }
  }

  it('shows the whole shelf for the tab and language it came from, sorted as asked, with the way back', async () => {
    mocks.fetchShelf.mockResolvedValue(grid())
    const { wrapper, router } = await renderAt(DiscoverShelfView, '/discover/shelves/top-week?tab=fantasy&lang=fr')
    expect(mocks.fetchShelf).toHaveBeenCalledWith('top-week', 'fantasy', 'fr', 'rank')
    expect(wrapper.find('h1').text()).toBe('Top 10 this week')
    expect(wrapper.findAll('[data-testid="discover-grid-item"]')).toHaveLength(2)
    expect(wrapper.get('[data-testid="discover-shelf-grid"]').attributes('style')).toContain(
      `repeat(auto-fill, min(100%, ${portraitCoverSize.value}px))`,
    )
    expect(wrapper.find('[data-testid="discover-shelf-back"]').attributes('href')).toBe('/discover?tab=fantasy&lang=fr')
    await wrapper.find('[data-testid="discover-sort-rating"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.sort).toBe('rating')
    expect(mocks.fetchShelf).toHaveBeenLastCalledWith('top-week', 'fantasy', 'fr', 'rating')
    await wrapper.find('[data-testid="discover-grid-lang-en"]').trigger('click')
    await flushPromises()
    expect(mocks.fetchShelf).toHaveBeenLastCalledWith('top-week', 'fantasy', 'en', 'rating')
  })

  it('shows the public lists shelf as list cards', async () => {
    mocks.fetchShelf.mockResolvedValue(
      grid({
        id: 'public-lists',
        key: 'public-lists',
        items: [],
        lists: [{ id: '9', title: 'List 9', bookCount: 1, voters: 1, covers: [], tabs: [] }],
      }),
    )
    const { wrapper } = await renderAt(DiscoverShelfView, '/discover/shelves/public-lists')
    expect(wrapper.find('[data-testid="discover-list-card"] a').attributes('href')).toBe('/discover/lists/9')
  })
})
