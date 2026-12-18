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
    vi.mocked(fetchGoodreadsOverview).mockResolvedValue(overview)
    vi.mocked(fetchGoodreadsShelf).mockResolvedValue({
      total: 3,
      items: [row('acowar', [2444, 2611]), row('wanted', []), row('gone', [999])],
      cards: [card(2444, [file(1, 'm4b')]), card(2611, [file(2, 'epub')])],
    })
  })

  it('offers a retry when the shelf fails to load, instead of saying the shelf is empty, and loads it again', async () => {
    const loaded = await vi.mocked(fetchGoodreadsShelf)({ source: 'me', shelf: 'read', sort: 'newest', q: '', offset: 0, limit: 50 })
    vi.mocked(fetchGoodreadsShelf).mockRejectedValue(new Error('offline'))
    const wrapper = await mountView()
    expect(wrapper.text()).not.toContain('No books on this shelf')
    const panel = wrapper.find('[role="alert"]')
    expect(panel.text()).toContain('Could not load your Goodreads shelves')
    vi.mocked(fetchGoodreadsShelf).mockResolvedValue(loaded)
    await panel.find('button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-testid="goodreads-card"]').length).toBeGreaterThan(0)
  })

  it('offers a retry when the whole page fails to load', async () => {
    vi.mocked(fetchGoodreadsOverview).mockRejectedValueOnce(new Error('offline'))
    const wrapper = await mountView()
    await wrapper.find('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="goodreads-sources"]').exists()).toBe(true)
  })

  it('shows placeholders while the first shelf page loads, and the shared empty state for an empty shelf', async () => {
    const waiting: ((page: unknown) => void)[] = []
    vi.mocked(fetchGoodreadsShelf).mockImplementation(() => new Promise((resolve) => waiting.push(resolve as never)) as never)
    const wrapper = await mountView()
    expect(wrapper.find('[data-testid="goodreads-rows-loading"]').exists()).toBe(true)
    for (const release of waiting) release({ total: 0, items: [], cards: [] })
    await flushPromises()
    expect(wrapper.find('[data-testid="goodreads-rows-loading"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="goodreads-empty"]').text()).toContain('No books on this shelf')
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
