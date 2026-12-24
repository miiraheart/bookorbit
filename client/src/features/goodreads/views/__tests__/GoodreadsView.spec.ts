import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { BookCard, BookFileRef, GoodreadsOverview, GoodreadsShelfRow } from '@bookorbit/types'

vi.mock('@/lib/api', () => ({ api: vi.fn<() => Promise<Response>>(async () => new Response('{}', { status: 200 })) }))
vi.mock('@/features/scanner/composables/useScanProgress', () => ({ getSocket: () => ({ on: vi.fn<() => void>(), off: vi.fn<() => void>() }) }))
vi.mock('@/features/auth/composables/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true, isSuperuser: ref(true), isDemoRestrictedAccount: ref(false) }),
}))
vi.mock('@/features/library/composables/useLibraries', () => ({
  useLibraries: () => ({ libraries: ref([{ id: 1, accessLevel: 'owner' }]), refreshLibraries: vi.fn<() => Promise<void>>() }),
}))
vi.mock('@/features/book-requests/composables/useRequestDestinationDefault', () => ({
  useRequestLanguageDefault: () => ({ load: vi.fn<() => Promise<boolean>>(async () => true), resolveLanguage: () => null }),
}))
vi.mock('../../api/goodreads.api', () => ({
  fetchGoodreadsOverview: vi.fn<() => Promise<unknown>>(),
  fetchGoodreadsShelf: vi.fn<() => Promise<unknown>>(),
  requestGoodreadsBook: vi.fn<() => Promise<unknown>>(),
}))

import { toast } from 'vue-sonner'
import { ApiError } from '@/lib/api-json'
import { fetchGoodreadsOverview, fetchGoodreadsShelf, requestGoodreadsBook } from '../../api/goodreads.api'
import GoodreadsView from '../GoodreadsView.vue'

const SYNCED = '2026-11-25T00:00:00.000Z'

const overview: GoodreadsOverview = {
  lastSyncedAt: SYNCED,
  syncRequestedAt: null,
  total: 3,
  sources: [
    {
      id: 'me',
      kind: 'user',
      ref: null,
      name: 'My shelves',
      own: true,
      addedAt: SYNCED,
      lastSyncedAt: SYNCED,
      previousSyncedAt: null,
      lastError: null,
      total: 3,
      newCount: 0,
      shelves: [{ name: 'read', count: 3, newCount: 0 }],
    },
  ],
}

function file(id: number, format: string): BookFileRef {
  return { id, format, role: 'primary', sizeBytes: 1000 }
}

function card(id: number, files: BookFileRef[]): BookCard {
  return {
    ...({} as BookCard),
    id,
    libraryId: 1,
    status: 'present',
    coverAspectRatio: '2/3',
    title: 'A Court of Wings and Ruin',
    authors: ['Sarah J. Maas'],
    files,
    genres: [],
    lockedFields: [],
    narrators: [],
    customMetadata: [],
    tags: [],
    hasCover: false,
  }
}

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
    firstSeenAt: SYNCED,
    isNew: false,
    request: null,
    requests: {},
  }
}

function shelfPage() {
  return {
    total: 3,
    items: [row('acowar', [2444, 2611]), row('wanted', []), row('gone', [999])],
    cards: [card(2444, [file(1, 'm4b')]), card(2611, [file(2, 'epub')])],
  }
}

const twoShelves: GoodreadsOverview = {
  ...overview,
  sources: [{ ...overview.sources[0]!, shelves: [{ name: 'read', count: 3, newCount: 0 }, { name: 'to-read', count: 80, newCount: 0 }] }],
}

const DialogsStub = defineComponent({
  name: 'GoodreadsBookDialogs',
  props: { library: { type: Object, required: true } },
  template: '<div data-testid="dialogs-stub" :data-selected="library.selectedCount" :data-mode="String(library.selectionMode)" />',
})

async function mountView() {
  const Empty = defineComponent({ render: () => null })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'goodreads', component: Empty },
      { path: '/read/:bookId/:fileId', name: 'reader', component: Empty },
      { path: '/book/:bookId', name: 'book-detail', component: Empty },
      { path: '/authors', name: 'authors', component: Empty },
      { path: '/authors/:authorId', name: 'author-detail', component: Empty },
      { path: '/series/:seriesId', name: 'series-detail', component: Empty },
      { path: '/requests/:id', name: 'book-request-detail', component: Empty },
      { path: '/goodreads/book/:source/:key', name: 'goodreads-book', component: Empty },
    ],
  })
  await router.push('/')
  const wrapper = mount(GoodreadsView, {
    global: { plugins: [router], stubs: { GoodreadsBookDialogs: DialogsStub } },
  })
  await flushPromises()
  return wrapper
}

describe('GoodreadsView', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    vi.mocked(fetchGoodreadsOverview).mockReset().mockResolvedValue(overview)
    vi.mocked(fetchGoodreadsShelf).mockReset().mockResolvedValue(shelfPage())
  })

  it('offers a retry when the shelf fails to load, instead of saying the shelf is empty, and loads it again', async () => {
    vi.mocked(fetchGoodreadsShelf).mockRejectedValue(new Error('offline'))
    const wrapper = await mountView()
    expect(wrapper.text()).not.toContain('No books on this shelf')
    const panel = wrapper.find('[data-testid="goodreads-shelf-failed"]')
    expect(panel.attributes('role')).toBe('alert')
    expect(panel.text()).toContain('Could not load this shelf')
    vi.mocked(fetchGoodreadsShelf).mockResolvedValue(shelfPage())
    await panel.find('button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-testid="goodreads-card"]')).toHaveLength(3)
  })

  it('offers a retry when the whole page fails to load, and shows the shelf after it', async () => {
    vi.mocked(fetchGoodreadsOverview).mockRejectedValueOnce(new Error('offline'))
    const wrapper = await mountView()
    const panel = wrapper.find('[data-testid="goodreads-page-failed"]')
    expect(panel.text()).toContain('Could not load your Goodreads shelves')
    await panel.find('button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="goodreads-sources"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-testid="goodreads-card"]')).toHaveLength(3)
  })

  it('does not read the remembered shelf behind the page error', async () => {
    const first = await mountView()
    first.unmount()
    vi.mocked(fetchGoodreadsShelf).mockClear()
    vi.mocked(fetchGoodreadsOverview).mockRejectedValueOnce(new Error('offline'))
    const wrapper = await mountView()
    expect(wrapper.find('[data-testid="goodreads-page-failed"]').exists()).toBe(true)
    expect(fetchGoodreadsShelf).not.toHaveBeenCalled()
  })

  it('reads the shelf once when the page opens', async () => {
    await mountView()
    expect(fetchGoodreadsShelf).toHaveBeenCalledTimes(1)
  })

  it('shows placeholders before the first answer, with a loading status', async () => {
    let answer: (value: GoodreadsOverview) => void = () => undefined
    vi.mocked(fetchGoodreadsOverview).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const wrapper = await mountView()
    expect(wrapper.find('[data-testid="goodreads-page-loading"] [data-testid="goodreads-grid-placeholders"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="goodreads-loading-status"]').text()).toBe('Loading this shelf')
    answer(overview)
    await flushPromises()
    expect(wrapper.find('[data-testid="goodreads-page-loading"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="goodreads-loading-status"]').text()).toBe('')
  })

  it('shows placeholders while the first shelf page loads, and the shared empty state for an empty shelf', async () => {
    let release: (page: unknown) => void = () => undefined
    vi.mocked(fetchGoodreadsShelf).mockImplementation(() => new Promise((resolve) => (release = resolve)) as never)
    const wrapper = await mountView()
    expect(wrapper.find('[data-testid="goodreads-grid-placeholders"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="goodreads-grid-placeholders"]').attributes('aria-hidden')).toBe('true')
    release({ total: 0, items: [], cards: [] })
    await flushPromises()
    expect(wrapper.find('[data-testid="goodreads-grid-placeholders"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="goodreads-empty"]').text()).toContain('No books on this shelf')
  })

  it('shows row placeholders in list mode', async () => {
    localStorage.setItem('goodreads.viewMode', 'list')
    vi.mocked(fetchGoodreadsShelf).mockImplementation(() => new Promise(() => undefined) as never)
    const wrapper = await mountView()
    expect(wrapper.find('[data-testid="goodreads-list-placeholders"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="goodreads-grid-placeholders"]').exists()).toBe(false)
  })

  it('shows the not synced state with its hint', async () => {
    vi.mocked(fetchGoodreadsOverview).mockResolvedValue({ ...overview, sources: [{ ...overview.sources[0]!, lastSyncedAt: null }] })
    vi.mocked(fetchGoodreadsShelf).mockResolvedValue({ total: 0, items: [], cards: [] })
    const wrapper = await mountView()
    const empty = wrapper.find('[data-testid="goodreads-empty"]')
    expect(empty.find('h2').text()).toBe('Not synced yet')
    expect(empty.text()).toContain('A new source is synced within a minute of being added.')
  })

  it('never shows the books of the last shelf when the next one fails to load', async () => {
    vi.mocked(fetchGoodreadsOverview).mockResolvedValue(twoShelves)
    const wrapper = await mountView()
    expect(wrapper.findAll('[data-testid="goodreads-card"]')).toHaveLength(3)
    vi.mocked(fetchGoodreadsShelf).mockRejectedValue(new Error('offline'))
    await wrapper.find('[data-testid="goodreads-tab-to-read"]').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('[data-testid="goodreads-card"]')).toHaveLength(0)
    expect(wrapper.find('[data-testid="goodreads-shelf-failed"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('Show more')
  })

  it('keeps the shelf and says so when Show more fails', async () => {
    const error = vi.spyOn(toast, 'error')
    vi.mocked(fetchGoodreadsShelf).mockResolvedValue({ ...shelfPage(), total: 80 })
    const wrapper = await mountView()
    vi.mocked(fetchGoodreadsShelf).mockRejectedValueOnce(new Error('offline'))
    const more = wrapper.findAll('button').find((button) => button.text() === 'Show more')!
    await more.trigger('click')
    await flushPromises()
    expect(error).toHaveBeenCalledWith('Could not load more books from this shelf')
    expect(wrapper.findAll('[data-testid="goodreads-card"]')).toHaveLength(3)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    error.mockRestore()
  })

  it('renders the toolbar, owned cards, remote cards and the unavailable fallback', async () => {
    const wrapper = await mountView()

    for (const id of ['goodreads-sources', 'goodreads-tab-read', 'goodreads-sort', 'goodreads-view-grid', 'goodreads-bulk-toolbar']) {
      expect(wrapper.find(`[data-testid="${id}"]`).exists()).toBe(true)
    }
    expect(wrapper.findAll('[data-testid="goodreads-card"]')).toHaveLength(3)
    expect(wrapper.findAll('[data-testid="goodreads-owned"]')).toHaveLength(1)
    expect(wrapper.findAll('[data-testid="goodreads-unavailable"]')).toHaveLength(1)
    expect(wrapper.find('[data-testid="goodreads-grid"]').attributes('style')).toContain('minmax(min(100%,')
  })

  it('puts a selected owned row into the library selection', async () => {
    const wrapper = await mountView()
    await wrapper.find('[data-testid="goodreads-owned"] [data-testid="goodreads-row-select"]').trigger('change')

    const dialogs = wrapper.find('[data-testid="dialogs-stub"]')
    expect(dialogs.attributes('data-selected')).toBe('1')
    expect(dialogs.attributes('data-mode')).toBe('true')
  })

  it('shows every row in the list view', async () => {
    const wrapper = await mountView()
    await wrapper.find('[data-testid="goodreads-view-list"]').trigger('click')

    expect(wrapper.findAll('[data-testid="goodreads-row"]')).toHaveLength(3)
    expect(wrapper.findAll('[data-testid="goodreads-owned"]')).toHaveLength(1)
  })

  it('lists a book a bulk request held back beside a possible copy, with Open on that copy and Request anyway for that row alone', async () => {
    vi.mocked(requestGoodreadsBook)
      .mockReset()
      .mockRejectedValueOnce(new ApiError('held', 409, 'SUBMIT_POSSIBLY_OWNED', null, { mediaKind: 'ebook', bookId: 2677, title: 'Gallant' }))
      .mockResolvedValueOnce({ request: { id: 31, status: 'pending' }, subscribed: false })
    const wrapper = await mountView()
    const remote = wrapper.findAll('[data-testid="goodreads-remote"]').find((entry) => entry.text().includes('Book wanted'))!
    await remote.find('[data-testid="goodreads-row-select"]').trigger('change')
    await wrapper.find('[data-testid="goodreads-bulk-request"]').trigger('click')
    await flushPromises()

    const held = wrapper.findAll('[data-testid="goodreads-held-row"]')
    expect(held).toHaveLength(1)
    expect(held[0]!.text()).toContain('Book wanted')
    expect(held[0]!.text()).toContain('Gallant')
    expect(held[0]!.find('a').attributes('href')).toBe('/book/2677')
    expect(requestGoodreadsBook).toHaveBeenCalledTimes(1)
    expect(vi.mocked(requestGoodreadsBook).mock.calls[0]![3]).toBeUndefined()

    await held[0]!.find('[data-testid="goodreads-held-anyway"]').trigger('click')
    await flushPromises()

    expect(requestGoodreadsBook).toHaveBeenCalledTimes(2)
    expect(vi.mocked(requestGoodreadsBook).mock.calls[1]!.slice(2)).toEqual(['ebook', true])
    expect(vi.mocked(requestGoodreadsBook).mock.calls[1]![0]).toMatchObject({ key: 'wanted' })
    expect(wrapper.find('[data-testid="goodreads-held"]').exists()).toBe(false)
  })

  it('keeps a held row listed when asking for it anyway fails', async () => {
    vi.mocked(requestGoodreadsBook)
      .mockReset()
      .mockRejectedValueOnce(new ApiError('held', 409, 'SUBMIT_POSSIBLY_OWNED', null, { mediaKind: 'ebook', bookId: 2677, title: 'Gallant' }))
      .mockRejectedValueOnce(new ApiError('down', 500, null, null))
    const wrapper = await mountView()
    const remote = wrapper.findAll('[data-testid="goodreads-remote"]').find((entry) => entry.text().includes('Book wanted'))!
    await remote.find('[data-testid="goodreads-row-select"]').trigger('change')
    await wrapper.find('[data-testid="goodreads-bulk-request"]').trigger('click')
    await flushPromises()

    await wrapper.find('[data-testid="goodreads-held-anyway"]').trigger('click')
    await flushPromises()

    expect(requestGoodreadsBook).toHaveBeenCalledTimes(2)
    expect(wrapper.findAll('[data-testid="goodreads-held-row"]')).toHaveLength(1)
  })

  it('keeps the shelf and its books when the source already shown is clicked again', async () => {
    const wrapper = await mountView()
    await wrapper.find('[data-testid="goodreads-source-me"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="goodreads-tab-read"]').attributes('aria-selected')).toBe('true')
    expect(wrapper.findAll('[data-testid="goodreads-card"]')).toHaveLength(3)
  })

  it('opens the Goodreads page of a book that is not in the library', async () => {
    const wrapper = await mountView()
    const router = wrapper.vm.$router
    const remote = wrapper.findAll('[data-testid="goodreads-remote"]').find((entry) => entry.text().includes('Book wanted'))!
    await remote.find('[data-testid="goodreads-remote-primary"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('goodreads-book')
    expect(router.currentRoute.value.params).toEqual({ source: 'me', key: 'wanted' })
  })
})
