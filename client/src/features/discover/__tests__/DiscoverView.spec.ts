import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import type { WritableComputedRef } from 'vue'
import type { Locale } from '@bookorbit/types'
import { i18n } from '@/i18n'
import { renderAt, stubs } from './discoverHarness'
import { bookDetail, discoverItem, overview, tabPage } from './fixtures'

const mocks = vi.hoisted(() => ({
  permissions: new Set<string>(['book_request_access']),
  fetchOverview: vi.fn<() => Promise<unknown>>(),
  fetchTab: vi.fn<(tab: string, lang: string) => Promise<unknown>>(),
  fetchBook: vi.fn<(id: string, lang: string) => Promise<unknown>>(),
  fetchBookDetails: vi.fn<(id: string, lang: string) => Promise<unknown>>(),
  savePreferences: vi.fn<(preferences: unknown) => Promise<unknown>>(),
  fetchPreferences: vi.fn<() => Promise<unknown>>(),
  hideEntry: vi.fn<(kind: string, entry: { key: string; label: string }) => Promise<unknown>>(),
  unhideEntry: vi.fn<(kind: string, key: string) => Promise<unknown>>(),
  request: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  toast: {
    success: vi.fn<(...args: unknown[]) => void>(),
    error: vi.fn<(...args: unknown[]) => void>(),
    warning: vi.fn<(...args: unknown[]) => void>(),
  },
}))

vi.mock('../api/discover.api', () => ({
  fetchDiscoverOverview: mocks.fetchOverview,
  fetchDiscoverTab: mocks.fetchTab,
  fetchDiscoverBook: mocks.fetchBook,
  fetchDiscoverBookDetails: mocks.fetchBookDetails,
  saveDiscoverPreferences: mocks.savePreferences,
  fetchDiscoverPreferences: mocks.fetchPreferences,
  hideDiscoverEntry: mocks.hideEntry,
  unhideDiscoverEntry: mocks.unhideEntry,
  startDiscoverRefresh: vi.fn<() => Promise<unknown>>(),
  fetchDiscoverRefreshStatus: vi.fn<() => Promise<unknown>>(),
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
  useNextUp: () => ({ ensureLoaded: async () => undefined, isQueued: () => false, add: vi.fn<() => Promise<boolean>>(), remove: async () => true }),
}))
vi.mock('vue-sonner', () => ({ toast: mocks.toast }))

import DiscoverView from '../views/DiscoverView.vue'

const render = (path = '/discover', setOpenMobile?: (value: boolean) => void) => renderAt(DiscoverView, path, setOpenMobile)

describe('DiscoverView', () => {
  beforeEach(() => {
    mocks.fetchOverview.mockResolvedValue(overview())
    mocks.fetchTab.mockResolvedValue(tabPage())
    mocks.fetchBook.mockResolvedValue(bookDetail())
    mocks.fetchBookDetails.mockResolvedValue({ candidate: null, detailStatus: 'unavailable' })
    mocks.request.mockResolvedValue({ request: { id: 5, status: 'pending' }, subscribed: false })
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('draws each shelf in its own shape, says how it was computed, and links See all to the same tab', async () => {
    const { wrapper } = await render()
    const ranking = wrapper.find('[data-testid="discover-shelf-top-week"]')
    expect(ranking.attributes('data-shape')).toBe('ranking')
    expect(ranking.findAll('[data-testid="discover-rank"]').map((node) => node.text())).toEqual(['1', '2', '3', '4'])
    expect(ranking.find('[data-testid="discover-movement-up"]').attributes('title')).toMatch(/^Up since/)
    expect(ranking.find('[data-testid="discover-movement-new"]').exists()).toBe(true)
    expect(ranking.find('[data-testid="discover-shelf-basis"]').text()).toBe('Goodreads most read this week')
    expect(ranking.find('[data-testid="discover-see-all"]').attributes('href')).toBe('/discover/shelves/top-week')

    const spotlight = wrapper.find('[data-testid="discover-shelf-award-winners"]')
    expect(spotlight.findAll('[data-testid="discover-card"]')).toHaveLength(4)
    expect(spotlight.findAll('[data-testid="goodreads-remote-kebab"]').length).toBeGreaterThan(0)
    await spotlight
      .findAll('[data-testid="discover-prize-chips"] button')
      .find((node) => node.text() === 'Hugo Award')!
      .trigger('click')
    expect(spotlight.findAll('[data-testid="discover-card"]').map((node) => node.text())).toEqual([
      expect.stringContaining('Book w2'),
      expect.stringContaining('Book w4'),
    ])

    const lists = wrapper.findAll('[data-testid="discover-list-card"] > a')
    expect(lists.map((node) => node.attributes('href'))).toEqual(['/discover/lists/1', '/discover/lists/2', '/discover/lists/3', '/discover/lists/4'])

    const compact = wrapper.find('[data-testid="discover-compact"]')
    expect(compact.findAll('[data-testid="discover-compact-item"]')).toHaveLength(4)
    expect(compact.find('[data-testid="discover-compact-year"]').exists()).toBe(false)
    await compact.find('[data-testid="discover-compact-month"]').trigger('click')
    expect(compact.find('[data-testid="discover-compact-item"]').text()).toContain('Book m1')

    expect(wrapper.find('[data-testid="discover-shelf-new-releases"]').findAll('[data-testid="discover-item"]')).toHaveLength(4)
  })

  it('keeps the tab and the language in the address, and loads what they pick', async () => {
    const { wrapper, router } = await render()
    await wrapper.find('[data-testid="discover-tab-fantasy"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ tab: 'fantasy' })
    expect(mocks.fetchTab).toHaveBeenLastCalledWith('fantasy', 'all')
    await wrapper.find('[data-testid="discover-lang-fr"]').trigger('click')
    await flushPromises()
    expect(mocks.fetchTab).toHaveBeenLastCalledWith('fantasy', 'fr')
    expect(wrapper.find('[data-testid="discover-see-all"]').attributes('href')).toBe('/discover/shelves/top-week?tab=fantasy&lang=fr')
  })

  it('asks for French books at once when the address says Français, and shows Français chosen', async () => {
    const { wrapper } = await render('/discover?lang=fr')
    expect(mocks.fetchTab).toHaveBeenCalledTimes(1)
    expect(mocks.fetchTab).toHaveBeenCalledWith('all', 'fr')
    expect(wrapper.find('[data-testid="discover-lang-fr"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.find('[data-testid="discover-lang-all"]').attributes('aria-pressed')).toBe('false')
  })

  it('opens a book on the shelf in the library and any other in the in-app sheet, never on Goodreads', async () => {
    const opened = vi.spyOn(window, 'open').mockImplementation(() => null)
    const { wrapper, router } = await render()
    const row = wrapper.find('[data-testid="discover-shelf-new-releases"]')
    await row.findAll('[data-testid="goodreads-open"]')[1].trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/books/7')
    await router.push('/discover')
    await flushPromises()
    await wrapper.find('[data-testid="discover-shelf-new-releases"]').findAll('[data-testid="goodreads-open"]')[0].trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.book).toBe('1001')
    expect(mocks.fetchBook).toHaveBeenCalledWith('1001', 'all')
    expect(wrapper.find('[data-testid="discover-book-sheet"]').text()).toContain('Iron Flame')
    await wrapper.find('[data-testid="discover-hero-open"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.book).toBe('2001')
    expect(opened).not.toHaveBeenCalled()
  })

  it('moves the hero on by itself, holds still under the pointer, and jumps with the dots', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const { wrapper } = await render()
    const reason = () => wrapper.find('[data-testid="discover-hero-reason"]').text()
    expect(reason()).toBe('#1 this week')
    vi.advanceTimersByTime(7000)
    await flushPromises()
    expect(reason()).toBe('Booker Prize 2026')
    await wrapper.find('[data-testid="discover-hero"]').trigger('mouseenter')
    vi.advanceTimersByTime(21000)
    await flushPromises()
    expect(reason()).toBe('Booker Prize 2026')
    await wrapper.find('[data-testid="discover-hero"]').trigger('mouseleave')
    vi.advanceTimersByTime(7000)
    await flushPromises()
    expect(reason()).toBe('New release')
    await wrapper.find('[data-testid="discover-hero-dot-0"]').trigger('click')
    expect(reason()).toBe('#1 this week')
  })

  it('files a request from the hero the Goodreads way, in the book language, and reloads the tab quietly', async () => {
    const { wrapper } = await render()
    await wrapper.find('[data-testid="discover-hero-request-ebook"]').trigger('click')
    await flushPromises()
    expect(mocks.request).toHaveBeenCalledWith(expect.objectContaining({ key: '2001' }), 'en', 'ebook', false)
    expect(mocks.fetchTab).toHaveBeenCalledTimes(2)
  })

  it('offers no request from the hero for a prize winner known by title only, which has no Goodreads book to ask for', async () => {
    const winner = discoverItem('t:abc', { goodreadsId: null, matched: false, title: 'Un printemps de sang', authors: ['Fabien Cerutti'] })
    mocks.fetchTab.mockResolvedValue(tabPage({ hero: [{ reason: 'top-week', params: { rank: 1 }, item: winner }] }))
    const { wrapper } = await render()
    expect(wrapper.find('[data-testid="discover-hero-open"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="discover-hero-request-ebook"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="discover-hero-request-audiobook"]').exists()).toBe(false)
  })

  it('asks for a store book with no Goodreads book by its ISBN, from the hero and from its card; a title-only winner still only searches', async () => {
    const apple = discoverItem('t:abc', {
      goodreadsId: null,
      matched: false,
      providerKey: null,
      isbn13: '9782017349563',
      title: 'Fury Bound',
      authors: ['A. Writer'],
      language: 'fr',
    })
    const winner = discoverItem('t:def', { goodreadsId: null, matched: false, providerKey: null, title: 'Un printemps de sang' })
    mocks.fetchTab.mockResolvedValue(
      tabPage({
        hero: [{ reason: 'top-week', params: { rank: 1 }, item: apple }],
        shelves: [{ ...tabPage().shelves[4], items: [apple, winner, discoverItem('1001'), discoverItem('1003')] }],
      }),
    )
    const { wrapper } = await render()
    await wrapper.find('[data-testid="discover-hero-request-ebook"]').trigger('click')
    await flushPromises()
    expect(mocks.request).toHaveBeenCalledWith(
      expect.objectContaining({ key: 't:abc', isbn13: '9782017349563', providerKey: null }),
      'fr',
      'ebook',
      false,
    )
    const [appleCard, winnerCard] = wrapper.findAll('[data-testid="discover-card"]')
    expect(appleCard!.text()).toContain('Request ebook')
    expect(winnerCard!.text()).not.toContain('Request ebook')
  })

  it('offers to open the request a press joined', async () => {
    mocks.request.mockResolvedValue({ request: { id: 151, status: 'pending' }, subscribed: true })
    const { wrapper, router } = await render()
    await wrapper.find('[data-testid="discover-hero-request-ebook"]').trigger('click')
    await flushPromises()
    const options = mocks.toast.success.mock.calls[0][1] as { action: { onClick: () => void } }
    options.action.onClick()
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/requests/151?tab=mine')
  })

  it('saves the shelf choices from Customize, then reloads the tab', async () => {
    mocks.savePreferences.mockImplementation((preferences) => Promise.resolve(preferences))
    const { wrapper } = await render()
    const row = (key: string) => wrapper.find(`[data-testid="discover-customize-${key}"]`)
    await row('top-year').find('input[type="checkbox"]').setValue(false)
    await row('top-month').findAll('button')[0].trigger('click')
    await wrapper.find('[data-testid="discover-customize-save"]').trigger('click')
    await flushPromises()
    const saved = mocks.savePreferences.mock.calls[0][0] as { order: string[]; hidden: string[] }
    expect(saved.order.slice(0, 3)).toEqual(['top-month', 'top-week', 'top-year'])
    expect(saved.hidden).toEqual(['top-year'])
    expect(mocks.fetchTab).toHaveBeenCalledTimes(2)
  })

  it('opens the phone navigation from its own title row', async () => {
    const setOpenMobile = vi.fn<(value: boolean) => void>()
    const { wrapper } = await render('/discover', setOpenMobile)
    const row = wrapper.find('[data-testid="page-title-row"]')
    expect(row.find('h1').text()).toBe('Discover')
    await row.find('button[aria-label="Open sidebar"]').trigger('click')
    expect(setOpenMobile).toHaveBeenCalledWith(true)
  })

  it('says there is nothing yet when no shelf has books', async () => {
    mocks.fetchTab.mockResolvedValue(tabPage({ hero: [], shelves: [] }))
    const { wrapper } = await render()
    expect(wrapper.find('[data-testid="discover-empty"]').text()).toContain('Nothing to discover yet')
  })

  it('opens the sheet straight from a shared link, with why the book is on Discover and its author in the library', async () => {
    const { wrapper } = await render('/discover?book=1001')
    expect(mocks.fetchBook).toHaveBeenCalledWith('1001', 'all')
    const sheet = wrapper.find('[data-testid="discover-book-sheet"]')
    expect(sheet.find('[data-testid="goodreads-detail-title"]').text()).toBe('Iron Flame')
    expect(sheet.find('[data-testid="discover-sheet-why"]').text()).toContain('#3 most read this week')
    expect(sheet.find('[data-testid="discover-sheet-why"]').text()).toContain('#12 on Best Epic Fantasy')
    expect(sheet.find('[data-testid="discover-sheet-why"]').text()).toContain('Goodreads Choice: Fantasy 2025 winner')
    expect(sheet.find('[data-testid="discover-sheet-why"]').text()).toContain('4.31 average')
    expect(sheet.find('[data-testid="goodreads-detail-author-link"]').attributes('href')).toBe('/authors/42')
    expect(sheet.find('[data-testid="goodreads-detail-series"]').text()).toBe('The Empyrean #2')
    expect(sheet.html()).not.toContain('<script>')
    expect(sheet.find('[data-testid="goodreads-detail-reading"]').exists()).toBe(false)
    const facts = sheet.find('[data-testid="goodreads-detail-facts"]').text()
    expect(facts).toContain('623')
    expect(facts).not.toContain('Publisher')
    expect(sheet.find('[data-testid="goodreads-detail-request-ebook"]').exists()).toBe(true)
    const goodreads = sheet.find('[data-testid="goodreads-detail-goodreads"]')
    expect(goodreads.attributes('target')).toBe('_blank')
  })

  it('files a request from the sheet and refreshes it', async () => {
    const { wrapper } = await render('/discover?book=1001')
    await wrapper.find('[data-testid="goodreads-detail-request-audiobook"]').trigger('click')
    await flushPromises()
    expect(mocks.request).toHaveBeenCalledWith(expect.objectContaining({ key: '1001' }), 'en', 'audiobook', false)
    expect(mocks.fetchBook).toHaveBeenCalledTimes(2)
  })

  it('closes the sheet by dropping the book from the address', async () => {
    const { wrapper, router } = await render('/discover?tab=fantasy&book=1001')
    const sheetStub = wrapper.findAllComponents(stubs.Sheet).find((node) => node.find('[data-testid="discover-book-sheet"]').exists())
    expect(sheetStub).toBeDefined()
    sheetStub!.vm.$emit('update:open', false)
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ tab: 'fantasy' })
  })

  it('shows the book at once, then fills in the details looked up after it', async () => {
    let answer!: (details: unknown) => void
    mocks.fetchBook.mockResolvedValue(bookDetail({ candidate: null, detailStatus: 'pending' }))
    mocks.fetchBookDetails.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    const { wrapper } = await render('/discover?book=1001')
    const sheet = () => wrapper.find('[data-testid="discover-book-sheet"]')
    expect(sheet().find('[data-testid="goodreads-detail-title"]').exists()).toBe(true)
    expect(mocks.fetchBookDetails).toHaveBeenCalledWith('1001', 'all')

    answer({
      candidate: { provider: 'google', providerId: 'g1', title: 'Iron Flame', description: '<p>From Google</p>', pageCount: 600 },
      detailStatus: 'fallback',
    })
    await flushPromises()
    expect(sheet().find('[data-testid="goodreads-detail-facts"]').text()).toContain('600')
    expect(sheet().html()).toContain('From Google')
    expect(sheet().find('[data-testid="discover-sheet-source"]').text()).toBe('Details from Google Books')
  })

  it('keeps details already found when the sheet reloads after a request, without a second lookup', async () => {
    mocks.fetchBook.mockResolvedValue(bookDetail({ candidate: null, detailStatus: 'pending' }))
    mocks.fetchBookDetails.mockResolvedValue({
      candidate: { provider: 'google', providerId: 'g1', title: 'Iron Flame', description: '<p>From Google</p>', pageCount: 600 },
      detailStatus: 'fallback',
    })
    const { wrapper } = await render('/discover?book=1001')
    await wrapper.find('[data-testid="goodreads-detail-request-audiobook"]').trigger('click')
    await flushPromises()

    expect(mocks.fetchBook).toHaveBeenCalledTimes(2)
    expect(mocks.fetchBookDetails).toHaveBeenCalledTimes(1)
    const sheet = wrapper.find('[data-testid="discover-book-sheet"]')
    expect(sheet.html()).toContain('From Google')
    expect(sheet.find('[data-testid="discover-sheet-source"]').exists()).toBe(true)
  })

  it('keeps the stored blurb when the details found have none', async () => {
    mocks.fetchBook.mockResolvedValue(
      bookDetail({ candidate: null, detailStatus: 'pending', item: discoverItem('1001', { title: 'Iron Flame', description: 'The feed blurb' }) }),
    )
    mocks.fetchBookDetails.mockResolvedValue({
      candidate: { provider: 'openLibrary', providerId: 'o1', title: 'Iron Flame', pageCount: 600 },
      detailStatus: 'fallback',
    })
    const { wrapper } = await render('/discover?book=1001')
    const sheet = wrapper.find('[data-testid="discover-book-sheet"]')
    expect(sheet.html()).toContain('The feed blurb')
    expect(sheet.find('[data-testid="goodreads-detail-facts"]').text()).toContain('600')
  })

  it('reads the book again in the new language when the language changes with the sheet open', async () => {
    const { router } = await render('/discover?book=1001')
    await router.push('/discover?book=1001&lang=fr')
    await flushPromises()
    expect(mocks.fetchBook).toHaveBeenLastCalledWith('1001', 'fr')
  })

  it('stops saying it is searching when another book opens while the first lookup still runs', async () => {
    mocks.fetchBook
      .mockResolvedValueOnce(bookDetail({ candidate: null, detailStatus: 'pending' }))
      .mockResolvedValue(bookDetail({ detailStatus: 'cached' }))
    mocks.fetchBookDetails.mockImplementation(() => new Promise(() => {}))
    const { wrapper, router } = await render('/discover?book=1001')
    expect(wrapper.find('[data-testid="discover-book-sheet"]').text()).toContain(i18n.global.t('goodreads.detail.searching'))

    await router.push('/discover?book=1002')
    await flushPromises()

    expect(wrapper.find('[data-testid="discover-book-sheet"]').text()).not.toContain(i18n.global.t('goodreads.detail.searching'))
  })

  it('says plainly when no source gave details, and looks them up again on asking', async () => {
    mocks.fetchBook.mockResolvedValue(bookDetail({ candidate: null, detailStatus: 'pending' }))
    mocks.fetchBookDetails.mockResolvedValue({ candidate: null, detailStatus: 'unavailable' })
    const { wrapper } = await render('/discover?book=1001')
    expect(wrapper.find('[data-testid="discover-sheet-notice"]').text()).toContain('No source had pages, publisher or language')
    expect(wrapper.find('[data-testid="goodreads-detail-facts"]').text()).not.toContain('Publisher')
    await wrapper.find('[data-testid="discover-sheet-retry"]').trigger('click')
    await flushPromises()
    expect(mocks.fetchBook).toHaveBeenCalledTimes(2)
    expect(mocks.fetchBookDetails).toHaveBeenCalledTimes(2)
  })

  it('says the details are unavailable when the details call itself fails', async () => {
    mocks.fetchBook.mockResolvedValue(bookDetail({ candidate: null, detailStatus: 'pending' }))
    mocks.fetchBookDetails.mockRejectedValue(new Error('offline'))
    const { wrapper } = await render('/discover?book=1001')
    expect(wrapper.find('[data-testid="discover-sheet-notice"]').text()).toContain('No source had pages, publisher or language')
  })

  it('titles a genre fallback row by its genre, not as a link to the book', async () => {
    const row = (id: string, titleParams: Record<string, string>, basis: { key: string; params: Record<string, string> }) => ({
      ...tabPage().shelves[4],
      id,
      key: 'because-you-read' as const,
      titleParams,
      basis,
    })
    mocks.fetchTab.mockResolvedValue(
      tabPage({
        shelves: [
          row('because-you-read:1', { title: 'Fourth Wing' }, { key: 'because', params: {} }),
          row(
            'because-you-read:genre:science-fiction',
            { title: 'Project Hail Mary', genreTab: 'science-fiction' },
            { key: 'becauseGenre', params: { title: 'Project Hail Mary' } },
          ),
        ],
      }),
    )
    const { wrapper } = await render()
    expect(wrapper.findAll('section[data-shape] h2').map((node) => node.text())).toEqual([
      'Because you read Fourth Wing',
      'More science fiction for you',
    ])
    expect(wrapper.find('[data-testid="discover-shelf-because-you-read:genre:science-fiction"] [data-testid="discover-shelf-basis"]').text()).toBe(
      'Chart books in the genre of Project Hail Mary, a recent favourite of yours',
    )
  })

  it('says in the sheet when details wait on the allowance', async () => {
    mocks.fetchBook.mockResolvedValue(bookDetail({ candidate: null, detailStatus: 'pending', item: discoverItem('1009') }))
    mocks.fetchBookDetails.mockResolvedValue({ candidate: null, detailStatus: 'rate-limited' })
    const { wrapper } = await render('/discover?book=1009')
    expect(wrapper.find('[data-testid="discover-sheet-notice"]').text()).toContain('too many books opened')
  })

  it('says what a shelf lacks in French and what it shows instead, and keeps the language in list links', async () => {
    mocks.fetchTab.mockResolvedValue(
      tabPage({
        tab: 'horror',
        lang: 'fr',
        shelves: [
          {
            ...tabPage().shelves[0],
            notice: { key: 'noGenreChart', params: { lang: 'fr', genre: 'horror', period: 'week' } },
            basis: { key: 'goodreadsChart', params: { period: 'week', country: 'fr' } },
          },
          { ...tabPage().shelves[2] },
        ],
      }),
    )
    const { wrapper } = await render('/discover?tab=horror&lang=fr')
    const top = wrapper.find('[data-testid="discover-shelf-top-week"]')
    expect(top.find('[data-testid="discover-shelf-notice"]').text()).toBe('No French horror chart yet: here is what France reads in every genre.')
    expect(top.find('[data-testid="discover-shelf-basis"]').text()).toBe('Most read in France this week')
    expect(wrapper.find('[data-testid="discover-list-card"] a').attributes('href')).toBe('/discover/lists/1?lang=fr')
  })

  it('shows a prize winner known by title only with a search in BookOrbit, never a book page or Goodreads', async () => {
    const opened = vi.spyOn(window, 'open').mockImplementation(() => null)
    const winner = discoverItem('t:abc', { goodreadsId: null, matched: false, title: 'Un printemps de sang', authors: ['Fabien Cerutti'] })
    mocks.fetchTab.mockResolvedValue(
      tabPage({
        hero: [],
        shelves: [{ ...tabPage().shelves[4], items: [winner, discoverItem('1001'), discoverItem('1003'), discoverItem('1004')] }],
      }),
    )
    const { wrapper, router } = await render()
    const card = wrapper.findAll('[data-testid="discover-card"]')[0]
    expect(card.find('[data-testid="discover-search-in-app"]').attributes('href')).toBe(
      '/requests?tab=search&findTitle=Un+printemps+de+sang&findAuthor=Fabien+Cerutti',
    )
    await card.find('[data-testid="goodreads-open"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toMatchObject({ tab: 'search', findTitle: 'Un printemps de sang', findAuthor: 'Fabien Cerutti' })
    expect(mocks.fetchBook).not.toHaveBeenCalled()
    expect(opened).not.toHaveBeenCalled()
    expect(card.text()).not.toContain('Request ebook')
  })

  it('shows the French edition with the title Goodreads lists under it, and asks the sheet in the page language', async () => {
    mocks.fetchTab.mockResolvedValue(
      tabPage({
        hero: [],
        shelves: [
          {
            ...tabPage().shelves[4],
            items: [
              discoverItem('1001', { title: 'Quatrième aile', originalTitle: 'Fourth Wing' }),
              discoverItem('1002'),
              discoverItem('1003'),
              discoverItem('1004'),
            ],
          },
        ],
      }),
    )
    const { wrapper } = await render('/discover?lang=fr&book=1001')
    expect(wrapper.find('[data-testid="discover-original-title"]').text()).toBe('Listed as Fourth Wing')
    expect(mocks.fetchBook).toHaveBeenCalledWith('1001', 'fr')
  })

  it('says what the library holds of each book with an icon inside the cover, never a guess, and its formats as chips', async () => {
    const items = [
      discoverItem('1001', { bookIds: [7], holdings: { formats: ['EPUB', 'PDF'], ebook: true, audiobook: false } }),
      discoverItem('1002', { bookIds: [8], holdings: { formats: ['M4B'], ebook: false, audiobook: true } }),
      discoverItem('1003', { bookIds: [9], holdings: { formats: ['EPUB', 'M4B'], ebook: true, audiobook: true } }),
      discoverItem('1004'),
      discoverItem('1005', { checking: true }),
    ]
    mocks.fetchTab.mockResolvedValue(tabPage({ hero: [], shelves: [{ ...tabPage().shelves[4], items }] }))
    const { wrapper } = await render()
    const icons = wrapper.findAll('[data-testid="discover-ownership-icon"]')
    expect(icons.map((icon) => [icon.attributes('data-state'), icon.attributes('aria-label')])).toEqual([
      ['partial', 'Ebook only: EPUB, PDF'],
      ['partial', 'Audiobook only: M4B'],
      ['owned', 'In library: EPUB, M4B'],
      ['absent', 'Not in library'],
      ['checking', 'Matching your editions'],
    ])
    const cards = wrapper.findAll('[data-testid="discover-card"]')
    expect(cards[0].findAll('[data-testid="card-format-chip"]').map((chip) => chip.text())).toEqual(['EPUB+1'])
    expect(cards[2].findAll('[data-testid="card-format-chip"]').map((chip) => chip.text())).toEqual(['EPUB', 'M4B'])
    expect(cards[3].findAll('[data-testid="card-format-chip"]')).toHaveLength(0)
    expect(wrapper.findAll('[data-testid="goodreads-remote-pill"]')).toHaveLength(0)
    expect(cards[3].find('[data-testid="discover-quick-hide"]').attributes('aria-label')).toBe('Not interested in this book')
    expect(wrapper.text()).not.toMatch(/maybe|may already/i)
  })

  it('hides a book or its author from the card menu, reloads the page, and undoes it from the toast', async () => {
    const stored = { order: [], hidden: [], hiddenBooks: [], hiddenAuthors: [], hiddenLists: [] }
    const field = { books: 'hiddenBooks', authors: 'hiddenAuthors', lists: 'hiddenLists' } as const
    mocks.hideEntry.mockImplementation((kind, entry) =>
      Promise.resolve({
        ...stored,
        [field[kind as keyof typeof field]]: [{ ...entry, key: kind === 'authors' ? entry.key.toLowerCase() : entry.key, hiddenAt: 'now' }],
      }),
    )
    mocks.unhideEntry.mockResolvedValue(stored)
    const { wrapper } = await render()
    const loads = mocks.fetchTab.mock.calls.length
    const card = wrapper.findAll('[data-testid="discover-card"]')[0]
    await card.find('[data-testid="discover-hide-book"]').trigger('click')
    await flushPromises()
    expect(mocks.hideEntry).toHaveBeenLastCalledWith('books', { key: 'r1', label: 'Book r1' })
    expect(mocks.fetchTab.mock.calls.length).toBeGreaterThan(loads)
    const [message, options] = mocks.toast.success.mock.calls.at(-1) as [string, { action: { label: string; onClick: () => void } }]
    expect(message).toBe('Hidden from Discover: Book r1')
    expect(options.action.label).toBe('Undo')
    options.action.onClick()
    await flushPromises()
    expect(mocks.unhideEntry).toHaveBeenLastCalledWith('books', 'r1')
    await card.find('[data-testid="discover-hide-author"]').trigger('click')
    await flushPromises()
    expect(mocks.hideEntry).toHaveBeenLastCalledWith('authors', { key: 'An Author', label: 'An Author' })
    const [, authorToast] = mocks.toast.success.mock.calls.at(-1) as [string, { action: { onClick: () => void } }]
    authorToast.action.onClick()
    await flushPromises()
    expect(mocks.unhideEntry).toHaveBeenLastCalledWith('authors', 'an author')
    expect(mocks.fetchPreferences).not.toHaveBeenCalled()
  })

  it('sends each of two quick hides as its own entry, so neither drops the other', async () => {
    const stored = {
      order: [],
      hidden: [],
      hiddenBooks: [] as { key: string; label: string; hiddenAt: string }[],
      hiddenAuthors: [],
      hiddenLists: [],
    }
    const answers: (() => void)[] = []
    mocks.hideEntry.mockImplementation(
      (_kind, entry) =>
        new Promise((resolve) => {
          answers.push(() => {
            stored.hiddenBooks = [...stored.hiddenBooks, { ...entry, hiddenAt: 'now' }]
            resolve({ ...stored })
          })
        }),
    )
    const { wrapper } = await render()
    const cards = wrapper.findAll('[data-testid="discover-card"]')
    await cards[0].find('[data-testid="discover-quick-hide"]').trigger('click')
    await cards[1].find('[data-testid="discover-quick-hide"]').trigger('click')
    expect(mocks.hideEntry.mock.calls).toEqual([
      ['books', { key: 'r1', label: 'Book r1' }],
      ['books', { key: 'r2', label: 'Book r2' }],
    ])
    for (const answer of answers) answer()
    await flushPromises()
    expect(mocks.toast.success.mock.calls.map(([message]) => message)).toEqual(['Hidden from Discover: Book r1', 'Hidden from Discover: Book r2'])
    expect(mocks.toast.error).not.toHaveBeenCalled()
  })

  it('keeps a book on the page and says so in red when its hide is not saved, with the status code', async () => {
    const stored = { order: [], hidden: [], hiddenBooks: [], hiddenAuthors: [], hiddenLists: [] }
    const { ApiError } = await import('@/lib/api-json')
    mocks.hideEntry.mockRejectedValueOnce(new ApiError('Server error', 500, null, null))
    const { wrapper } = await render()
    const loads = mocks.fetchTab.mock.calls.length
    const card = () => wrapper.findAll('[data-testid="discover-card"]')[0]
    await card().find('[data-testid="discover-hide-book"]').trigger('click')
    await flushPromises()
    expect(mocks.toast.error).toHaveBeenLastCalledWith('Could not change what Discover hides (HTTP 500)')
    expect(mocks.toast.success).not.toHaveBeenCalled()
    expect(mocks.fetchTab.mock.calls.length).toBe(loads)
    expect(card().text()).toContain('Book r1')

    mocks.hideEntry.mockResolvedValueOnce(stored)
    await card().find('[data-testid="discover-hide-author"]').trigger('click')
    await flushPromises()
    expect(mocks.toast.error).toHaveBeenLastCalledWith('The server did not keep it: nothing was hidden')
    expect(mocks.fetchTab.mock.calls.length).toBe(loads)

    vi.useFakeTimers()
    try {
      mocks.hideEntry.mockReturnValueOnce(new Promise(() => {}))
      await card().find('[data-testid="discover-hide-book"]').trigger('click')
      await vi.advanceTimersByTimeAsync(8_100)
      expect(mocks.toast.error).toHaveBeenLastCalledWith('No answer from BookOrbit: nothing was hidden. Try again.')
      expect(mocks.fetchTab.mock.calls.length).toBe(loads)
    } finally {
      vi.useRealTimers()
    }
  })

  it('says in her language that the hidden list is full, naming the limit', async () => {
    const { ApiError } = await import('@/lib/api-json')
    const { i18n } = await import('@/i18n')
    const locale = i18n.global.locale as WritableComputedRef<Locale>
    const { formatNumber } = await import('@/i18n/formatters')
    const full = () => new ApiError('Could not change what Discover hides', 400, 'DISCOVER_HIDDEN_LIMIT', 'At most 2000', { limit: 2000 })
    mocks.hideEntry.mockRejectedValueOnce(full())
    const { wrapper } = await render()
    await wrapper.findAll('[data-testid="discover-card"]')[0].find('[data-testid="discover-hide-book"]').trigger('click')
    await flushPromises()
    expect(mocks.toast.error).toHaveBeenLastCalledWith(
      `Discover already hides ${formatNumber(2000)} of these. Show some again in Settings, Discover, then try again.`,
    )

    locale.value = 'fr'
    try {
      mocks.hideEntry.mockRejectedValueOnce(full())
      await wrapper.findAll('[data-testid="discover-card"]')[0].find('[data-testid="discover-hide-book"]').trigger('click')
      await flushPromises()
      expect(mocks.toast.error).toHaveBeenLastCalledWith(
        `Découvrir en masque déjà ${formatNumber(2000)}. Réaffichez-en dans Paramètres, Découvrir, puis réessayez.`,
      )
      expect(formatNumber(2000)).not.toBe('2,000')
    } finally {
      locale.value = 'en'
    }
  })

  it('says which sources an admin turned off, with a link to the settings', async () => {
    mocks.fetchTab.mockResolvedValue(tabPage({ disabledSources: ['apple-fr', 'paris'] }))
    const { wrapper } = await render()
    const line = wrapper.find('[data-testid="discover-sources-off"]')
    expect(line.text()).toBe('Turned off in Settings, Discover: Apple Books France best sellers, Paris libraries')
    expect(line.attributes('href')).toBe('/settings/account/discover')
  })

  it('gives every shelf format the same menu: hero, compact chart and list cards, a list hidden from its own menu', async () => {
    const stored = { order: [], hidden: [], hiddenBooks: [], hiddenAuthors: [], hiddenLists: [] }
    mocks.hideEntry.mockImplementation((_kind, entry) => Promise.resolve({ ...stored, hiddenLists: [{ ...entry, hiddenAt: 'now' }] }))
    const { wrapper } = await render()
    expect(wrapper.find('[data-testid="discover-hero-menu"] [data-testid="discover-hide-book"]').exists()).toBe(true)
    const compact = wrapper.find('[data-testid="discover-compact"]')
    expect(compact.findAll('[data-testid="goodreads-remote-kebab"]')).toHaveLength(compact.findAll('[data-testid="discover-compact-item"]').length)
    const list = wrapper.findAll('[data-testid="discover-list-card"]')[0]
    expect(list.find('[data-testid="discover-list-goodreads"]').attributes('href')).toBe('https://www.goodreads.com/list/show/1')
    await list.find('[data-testid="discover-list-hide"]').trigger('click')
    await flushPromises()
    expect(mocks.hideEntry).toHaveBeenLastCalledWith('lists', { key: '1', label: 'List 1' })
  })
})
