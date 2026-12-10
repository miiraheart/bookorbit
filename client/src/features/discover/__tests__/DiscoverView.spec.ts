import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { computed, defineComponent, h, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { provideSidebarContext } from '@/components/ui/sidebar/utils'
import { ApiError } from '@/lib/api-json'
import { discoverItem, overview, tabPage } from './fixtures'

const mocks = vi.hoisted(() => ({
  permissions: new Set<string>(),
  fetchOverview: vi.fn<() => Promise<unknown>>(),
  fetchTab: vi.fn<(tab: string, lang: string) => Promise<unknown>>(),
  startRefresh: vi.fn<() => Promise<unknown>>(),
  fetchRefreshStatus: vi.fn<() => Promise<unknown>>(),
  request: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  addNextUp: vi.fn<(selection: { bookIds: number[] }, position: string) => Promise<boolean>>(),
  toast: {
    success: vi.fn<(...args: unknown[]) => void>(),
    error: vi.fn<(...args: unknown[]) => void>(),
    warning: vi.fn<(...args: unknown[]) => void>(),
  },
}))

vi.mock('../api/discover.api', () => ({
  fetchDiscoverOverview: mocks.fetchOverview,
  fetchDiscoverTab: mocks.fetchTab,
  startDiscoverRefresh: mocks.startRefresh,
  fetchDiscoverRefreshStatus: mocks.fetchRefreshStatus,
}))
vi.mock('@/features/goodreads/api/goodreads.api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/goodreads/api/goodreads.api')>()),
  requestGoodreadsBook: mocks.request,
}))
vi.mock('@/features/auth/composables/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (name: string) => mocks.permissions.has(name) }),
}))
vi.mock('@/features/book-requests/composables/useRequestDestinationDefault', () => ({
  useRequestLanguageDefault: () => ({ load: async () => true, resolveLanguage: () => 'fr' }),
}))
vi.mock('@/features/next-up/composables/useNextUp', () => ({
  useNextUp: () => ({ ensureLoaded: async () => undefined, isQueued: () => false, add: mocks.addNextUp, remove: async () => true }),
}))
vi.mock('vue-sonner', () => ({ toast: mocks.toast }))

import DiscoverView from '../views/DiscoverView.vue'

const Passthrough = defineComponent({ template: '<div><slot /></div>' })
const stubs = {
  DropdownMenu: Passthrough,
  DropdownMenuTrigger: Passthrough,
  DropdownMenuContent: Passthrough,
  DropdownMenuSeparator: true,
  DropdownMenuItem: { emits: ['click'], template: '<button type="button" role="menuitem" @click="$emit(\'click\', $event)"><slot /></button>' },
}

function sidebarContext(setOpenMobile: (value: boolean) => void) {
  return {
    state: computed(() => 'expanded' as const),
    open: ref(true),
    setOpen: vi.fn<(value: boolean) => void>(),
    isMobile: ref(true),
    openMobile: ref(false),
    setOpenMobile,
    toggleSidebar: vi.fn<() => void>(),
    widthPx: ref(256),
    setWidth: vi.fn<(value: number) => void>(),
    minWidthPx: 200,
    maxWidthPx: 400,
  }
}

async function render(setOpenMobile?: (value: boolean) => void) {
  const Empty = defineComponent({ render: () => null })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: Empty },
      { path: '/books/:bookId', name: 'book-detail', component: Empty },
      { path: '/requests/:id', name: 'book-request-detail', component: Empty },
    ],
  })
  const Shell = defineComponent({
    setup() {
      if (setOpenMobile) provideSidebarContext(sidebarContext(setOpenMobile))
      return () => h(DiscoverView)
    },
  })
  const wrapper = mount(Shell, { global: { plugins: [router], stubs } })
  await flushPromises()
  return { wrapper, router }
}

function card(wrapper: Awaited<ReturnType<typeof render>>['wrapper'], title: string) {
  const found = wrapper.findAll('[data-testid="discover-card"]').find((node) => node.text().includes(title))
  if (!found) throw new Error(`No card for ${title}`)
  return found
}

describe('DiscoverView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.permissions.clear()
    mocks.permissions.add('book_request_access')
    mocks.fetchOverview.mockResolvedValue(overview())
    mocks.fetchTab.mockResolvedValue(tabPage())
    mocks.request.mockResolvedValue({ request: { id: 3, status: 'pending' }, subscribed: false })
    vi.spyOn(window, 'open').mockReturnValue(null)
  })

  afterEach(() => vi.restoreAllMocks())

  it('shows the tabs, the featured pick and both rows with what each book is shown for', async () => {
    const { wrapper } = await render()

    expect(mocks.fetchTab).toHaveBeenCalledWith('all', 'all')
    expect(wrapper.findAll('[data-testid^="discover-tab-"]').map((node) => node.text())).toEqual(['All', 'Fantasy', 'Literary fiction'])
    expect(wrapper.get('[data-testid="discover-tabs"]').classes().join(' ')).toContain('max-sm:[mask-image:')
    expect(wrapper.get('[data-testid="discover-tabs"] ul').classes()).toContain('sm:flex-wrap')
    expect(wrapper.get('[data-testid="discover-row-trending"] ul').classes()).toContain('max-sm:-ms-(--shell-content-gutter)')
    expect(wrapper.get('[data-testid="discover-row-awards"] ul').classes()).toEqual(expect.arrayContaining(['sm:pe-8', 'sm:[mask-image:linear-gradient(to_right,#000_calc(100%_-_2rem),transparent)]']))
    expect(wrapper.get('[data-testid="discover-featured-title"]').text()).toBe('Featured Book')
    expect(wrapper.get('[data-testid="discover-featured-blurb"]').text()).toBe('A sweeping tale.')
    expect(wrapper.get('[data-testid="discover-featured-badge"]').text()).toBe('#1 this week')
    const trending = wrapper.get('[data-testid="discover-row-trending"]')
    expect(trending.findAll('[data-testid="discover-item"]')).toHaveLength(2)
    expect(trending.text()).not.toContain('Featured Book')
    expect(card(wrapper, 'Prize Book').get('[data-testid="discover-badge"]').text()).toBe('2025 winner')
    expect(card(wrapper, 'Prize Book').get('[data-testid="discover-badge"]').attributes('title')).toBe('Booker Prize 2025 winner')
    expect(card(wrapper, 'Prize Book').get('[data-testid="discover-award-name"]').text()).toBe('Booker Prize')
    expect(card(wrapper, 'Prize Book').get('[data-testid="discover-also"]').text()).toBe('also: Hugo Award 2024 winner')
    expect(card(wrapper, 'Nominee Book').get('[data-testid="discover-badge"]').text()).toBe('2025 nominee')
    expect(card(wrapper, 'Nominee Book').get('[data-testid="discover-award-name"]').text()).toBe('Goodreads Choice: Fantasy')
    expect(card(wrapper, 'Owned Book').get('[data-testid="discover-badge"]').text()).toBe('#2 this week')
    expect(card(wrapper, 'Owned Book').find('[data-testid="discover-award-name"]').exists()).toBe(false)
    const maybe = card(wrapper, 'Maybe Book').get('[data-testid="discover-possibly-owned"]')
    expect(maybe.text()).toBe('Check your copy')
    expect(maybe.attributes('title')).toBe('You may already have this: Maybe Copy')
    expect(maybe.attributes('aria-label')).toBe('You may already have this: Maybe Copy')
    expect(maybe.find('.truncate').exists()).toBe(false)
    expect(card(wrapper, 'Maybe Book').get('[data-testid="goodreads-remote-pill"]').text()).toBe('Maybe in library')
    expect(card(wrapper, 'Prize Book').get('[data-testid="goodreads-remote-pill"]').text()).toBe('Not in library')
  })

  it('opens the phone navigation from its own title row', async () => {
    const setOpenMobile = vi.fn<(value: boolean) => void>()
    const { wrapper } = await render(setOpenMobile)

    expect(wrapper.get('[data-testid="page-title-row"] h1').text()).toBe('Discover')
    await wrapper.get('[aria-label="Open sidebar"]').trigger('click')

    expect(setOpenMobile).toHaveBeenCalledWith(true)
  })

  it('keeps the featured band compact when the pick has no blurb, with its prize, rating and genres', async () => {
    const goncourt = { key: 'goncourt', name: 'Prix Goncourt', year: 2026, role: 'winner' as const }
    mocks.fetchTab.mockResolvedValue(
      tabPage({
        featured: discoverItem('900', {
          title: 'Prix Book',
          award: goncourt,
          avgRating: 3.78,
          ratingsCount: 456,
          appearances: [{ shelf: 'trending', tab: 'literary-fiction', rank: 4, award: null }],
        }),
      }),
    )
    const { wrapper } = await render()
    const band = wrapper.get('[data-testid="discover-featured"]')

    expect(band.find('[data-testid="discover-featured-blurb"]').exists()).toBe(false)
    expect(band.get('[data-testid="discover-featured-badge"]').text()).toBe('Prix Goncourt 2026 winner')
    expect(band.get('[data-testid="discover-featured-rating"]').text()).toContain('3.78')
    expect(band.get('[data-testid="discover-featured-rating"]').text()).toContain('456 ratings')
    expect(band.get('[data-testid="discover-featured-genres"]').text()).toBe('Literary fiction')
    expect(band.get('[data-testid="discover-featured-actions"]').classes()).not.toContain('mt-auto')
    expect(band.find('.w-24').exists()).toBe(true)
  })

  it('leaves the extra facts out of a featured band that has a blurb', async () => {
    mocks.fetchTab.mockResolvedValue(
      tabPage({ featured: discoverItem('900', { description: 'A sweeping tale.', avgRating: 4.1, appearances: [{ shelf: 'trending', tab: 'romance', rank: 2, award: null }] }) }),
    )
    const { wrapper } = await render()
    const band = wrapper.get('[data-testid="discover-featured"]')

    expect(band.find('[data-testid="discover-featured-rating"]').exists()).toBe(false)
    expect(band.find('[data-testid="discover-featured-genres"]').exists()).toBe(false)
    expect(band.get('[data-testid="discover-featured-actions"]').classes()).toContain('mt-auto')
  })

  it('loads another tab and language, and says French has no trending list instead of leaving a gap', async () => {
    const { wrapper } = await render()
    mocks.fetchTab.mockResolvedValue(
      tabPage({ lang: 'fr', featured: null, rows: [{ kind: 'trending', available: false, items: [] }, { kind: 'awards', available: true, items: [discoverItem('600', { language: 'fr' })] }] }),
    )

    await wrapper.get('[data-testid="discover-tab-fantasy"]').trigger('click')
    await wrapper.get('[data-testid="discover-lang-fr"]').trigger('click')
    await flushPromises()

    expect(mocks.fetchTab).toHaveBeenNthCalledWith(2, 'fantasy', 'all')
    expect(mocks.fetchTab).toHaveBeenLastCalledWith('fantasy', 'fr')
    expect(wrapper.get('[data-testid="discover-row-unavailable"]').text()).toContain('No French trending list yet')
    expect(wrapper.find('[data-testid="discover-featured"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="discover-empty"]').exists()).toBe(false)
  })

  it('files a request the Goodreads way, in the book language, and reloads the tab quietly', async () => {
    const { wrapper } = await render()

    await card(wrapper, 'Prize Book').get('[data-testid="goodreads-menu-request-audiobook"]').trigger('click')
    await flushPromises()

    expect(mocks.request).toHaveBeenCalledWith(expect.objectContaining({ key: '400', title: 'Prize Book' }), 'en', 'audiobook', false)
    expect(mocks.toast.success).toHaveBeenCalledWith('Request created for Prize Book')
    expect(mocks.fetchTab).toHaveBeenCalledTimes(2)
  })

  it('says a held request may already be on the shelf and offers to request anyway', async () => {
    mocks.request.mockRejectedValueOnce(new ApiError('held', 409, 'SUBMIT_POSSIBLY_OWNED', null, { mediaKind: 'ebook', bookId: 9, title: 'Maybe Copy' }))
    const { wrapper } = await render()

    await card(wrapper, 'Maybe Book').get('[data-testid="goodreads-menu-request-ebook"]').trigger('click')
    await flushPromises()

    expect(mocks.toast.warning).toHaveBeenCalledOnce()
    const [title, options] = mocks.toast.warning.mock.calls[0] as [string, { action: { onClick: () => void } }]
    expect(title).toBe('Not requested: you may already have this')
    options.action.onClick()
    await flushPromises()
    expect(mocks.request).toHaveBeenLastCalledWith(expect.objectContaining({ key: '300' }), 'en', 'ebook', true)
  })

  it('offers Next Up only on a copy that is, or may be, on the shelf', async () => {
    const { wrapper } = await render()

    expect(card(wrapper, 'Prize Book').find('[data-testid="book-menu-add-to-next-up"]').exists()).toBe(false)
    await card(wrapper, 'Owned Book').get('[data-testid="book-menu-add-to-next-up"]').trigger('click')
    await card(wrapper, 'Maybe Book').get('[data-testid="book-menu-add-to-next-up"]').trigger('click')

    expect(mocks.addNextUp).toHaveBeenNthCalledWith(1, { bookIds: [7] }, 'end')
    expect(mocks.addNextUp).toHaveBeenNthCalledWith(2, { bookIds: [9] }, 'end')
    expect(card(wrapper, 'Owned Book').find('[data-testid="goodreads-menu-request-ebook"]').exists()).toBe(false)
  })

  it('opens an owned book in the library and any other on Goodreads', async () => {
    const { wrapper, router } = await render()
    const push = vi.spyOn(router, 'push')

    await card(wrapper, 'Owned Book').get('[data-testid="goodreads-open"]').trigger('click')
    await card(wrapper, 'Maybe Book').get('[data-testid="goodreads-open"]').trigger('click')

    expect(push).toHaveBeenCalledWith({ name: 'book-detail', params: { bookId: 7 } })
    expect(window.open).toHaveBeenCalledWith('https://www.goodreads.com/book/show/300', '_blank', 'noopener,noreferrer')
  })

  it('shows Refresh now and failed lists only to a user who may refresh, and starts a run', async () => {
    const reader = await render()
    expect(reader.wrapper.find('[data-testid="discover-refresh"]').exists()).toBe(false)
    expect(reader.wrapper.find('[data-testid="discover-feeds-failed"]').exists()).toBe(false)
    expect(reader.wrapper.get('[data-testid="discover-status"]').text()).toContain('Lists updated')
    reader.wrapper.unmount()

    mocks.permissions.add('manage_metadata_config')
    mocks.startRefresh.mockResolvedValue({ running: true, startedAt: null, finishedAt: null, requests: 0, feedsOk: 0, feedsFailed: 0, stopReason: null })
    const { wrapper } = await render()
    expect(wrapper.get('[data-testid="discover-feeds-failed"]').text()).toBe('1 list failed last time')

    await wrapper.get('[data-testid="discover-refresh"]').trigger('click')
    await flushPromises()

    expect(mocks.startRefresh).toHaveBeenCalledOnce()
    expect(wrapper.get('[data-testid="discover-refresh"]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('follows a running refresh and warns when it stopped early, then reloads the page', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    mocks.permissions.add('manage_metadata_config')
    mocks.fetchOverview.mockResolvedValue(overview({ refreshing: true }))
    mocks.fetchRefreshStatus.mockResolvedValue({ running: false, startedAt: null, finishedAt: null, requests: 3, feedsOk: 2, feedsFailed: 1, stopReason: 'challenge' })
    const { wrapper } = await render()
    expect(wrapper.get('[data-testid="discover-refresh"]').attributes('disabled')).toBeDefined()

    await vi.advanceTimersByTimeAsync(10_000)
    await flushPromises()

    expect(mocks.fetchRefreshStatus).toHaveBeenCalledOnce()
    expect(mocks.toast.warning).toHaveBeenCalledWith('Refresh stopped early: challenge')
    expect(mocks.fetchOverview).toHaveBeenCalledTimes(2)
    wrapper.unmount()
    vi.useRealTimers()
  })

  it('says there is nothing yet when the lists are empty', async () => {
    mocks.fetchOverview.mockResolvedValue(overview({ refreshedAt: null }))
    mocks.fetchTab.mockResolvedValue(tabPage({ featured: null, rows: [{ kind: 'trending', available: true, items: [] }, { kind: 'awards', available: true, items: [] }] }))
    const { wrapper } = await render()

    expect(wrapper.get('[data-testid="discover-empty"]').text()).toContain('The lists have not been fetched yet.')
  })
})
