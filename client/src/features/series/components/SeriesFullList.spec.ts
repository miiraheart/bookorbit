import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { computed, defineComponent, ref } from 'vue'
import type { BookCard, SeriesCatalogEntryView, SeriesSlot } from '@bookorbit/types'
import type { BulkRequestItemPayload } from '@bookorbit/types'
import { i18n } from '@/i18n'
import SeriesFullList from './SeriesFullList.vue'

const wide = vi.hoisted(() => ({ value: true }))
vi.mock('@vueuse/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@vueuse/core')>()),
  useBreakpoints: () => ({ md: computed(() => wide.value) }),
}))
vi.mock('@/composables/useInfiniteScrollSentinel', () => ({ useInfiniteScrollSentinel: () => ({ sentinel: ref(null) }) }))
vi.mock('@/composables/useDisplaySettings', () => ({
  useDisplaySettings: () => ({ portraitCoverSize: ref(160), gridGap: ref(16), cardInfoMode: ref('below-cover') }),
}))

const send = vi.hoisted(() => vi.fn<(action: string, items: BulkRequestItemPayload[]) => Promise<boolean>>())
vi.mock('@/features/bulk-request/composables/useBulkRequestRun', () => ({
  useBulkRequestRun: () => ({ send, sending: ref(false), batch: ref(null), open: ref(false), close: vi.fn<() => void>() }),
}))
vi.mock('@/features/bulk-request/composables/useGetCompleteAccess', () => ({ useGetCompleteAccess: () => ref(false) }))
vi.mock('@/features/book-requests/composables/useRequestDestinationDefault', () => ({
  useRequestLanguageDefault: () => ({ load: vi.fn<() => Promise<void>>(), resolveLanguage: () => 'en' }),
}))
const onRequestsChanged = vi.hoisted(() => vi.fn<(refresh: () => void) => void>())
vi.mock('@/features/book-requests/composables/useBookRequestProgress', () => ({ useBookRequestProgress: () => ({ onRequestsChanged }) }))

const entry = (id: number, position: string | null, title: string, extra: Partial<SeriesCatalogEntryView> = {}): SeriesCatalogEntryView => ({
  id,
  providerBookId: String(id),
  slug: `slug-${id}`,
  title,
  authors: ['Robert Jordan'],
  coverUrl: null,
  isbn13: null,
  position,
  kind: 'main',
  releaseDate: '1990-01-15',
  releasePrecision: 'day',
  ...extra,
})
const card = (id: number, title: string) => ({ id, title }) as BookCard

const SLOTS: SeriesSlot[] = [
  {
    kind: 'owned',
    entry: entry(1, '1', 'The Eye of the World'),
    book: card(6674, 'The Eye of the World'),
    otherCopies: 1,
    read: true,
    otherCopyRead: false,
    match: 'unconfirmed',
  },
  { kind: 'check', entry: entry(2, '2', 'The Great Hunt'), candidates: [{ bookId: 900, title: 'The Great Hunt: a comic' }], requests: [] },
  { kind: 'missing', entry: entry(3, '3', 'The Dragon Reborn'), requests: [], blocked: null },
  { kind: 'upcoming', entry: entry(4, '4', 'Dated', { releaseDate: '2031-05-02' }), requests: [] },
  { kind: 'upcoming', entry: entry(5, '5', 'Year only', { releaseDate: '2032-01-01', releasePrecision: 'year' }), requests: [] },
  { kind: 'upcoming', entry: entry(6, '6', 'Undated', { releaseDate: null, releasePrecision: 'none' }), requests: [] },
  { kind: 'extra', book: card(2450, 'A Fire Within the Ways') },
]

const book = (name: string) =>
  defineComponent({ name, props: ['book', 'row'], emits: ['action', 'open', 'update:book'], template: '<div>{{ book?.title ?? row?.title }}</div>' })
const stubs = {
  BookCoverCard: book('BookCoverCard'),
  BookListRow: book('BookListRow'),
  GoodreadsRemoteCard: book('GoodreadsRemoteCard'),
  GoodreadsRemoteRow: book('GoodreadsRemoteRow'),
  RouterLink: defineComponent({ props: ['to'], template: '<a :data-to="JSON.stringify(to)"><slot /></a>' }),
}

function render(props: Partial<InstanceType<typeof SeriesFullList>['$props']> = {}) {
  return mount(SeriesFullList, {
    props: {
      slots: SLOTS,
      loading: false,
      hasMore: false,
      hidden: 4,
      all: false,
      seriesName: 'The Wheel of Time',
      canRequest: true,
      loadRest: async () => true,
      refreshing: false,
      ...props,
    },
    global: { plugins: [i18n], stubs },
  })
}

describe('SeriesFullList', () => {
  beforeEach(() => {
    wide.value = true
    send.mockReset().mockResolvedValue(true)
  })

  it('lists every book in order, each saying its number and where it stands', () => {
    const items = render().findAll('[data-testid="series-slot"]')
    expect(items.map((item) => item.attributes('data-kind'))).toEqual(['owned', 'check', 'missing', 'upcoming', 'upcoming', 'upcoming'])
    expect(items[0]!.text()).toContain('#1')
    expect(items[0]!.text()).toContain('Match not confirmed')
    expect(items[0]!.text()).toContain('Read')
    expect(items[0]!.text()).toContain('2 copies')
    expect(items[3]!.text()).toContain('May 2, 2031')
    expect(items[4]!.text()).toMatch(/2032/)
    expect(items[4]!.text()).not.toContain('January')
    expect(items[5]!.text()).toContain('Date not announced')
  })

  it('names the copy to check, with a way to it', () => {
    const link = render().find('[data-kind="check"] a')
    expect(link.text()).toBe('The Great Hunt: a comic')
    expect(link.attributes('data-to')).toBe(JSON.stringify({ name: 'book-detail', params: { bookId: 900 } }))
  })

  it('keeps the reader’s other books apart at the end', () => {
    const extras = render().find('[data-testid="series-extras"]')
    expect(extras.text()).toContain('Also in your library')
    expect(extras.text()).toContain('A Fire Within the Ways')
  })

  it('draws cards on a wide screen and rows on a phone', () => {
    expect(render().findAllComponents({ name: 'GoodreadsRemoteCard' })).toHaveLength(5)
    wide.value = false
    const phone = render()
    expect(phone.findAllComponents({ name: 'GoodreadsRemoteRow' })).toHaveLength(5)
    expect(phone.findAllComponents({ name: 'BookListRow' })).toHaveLength(2)
    expect(phone.findAllComponents({ name: 'BookCoverCard' })).toHaveLength(0)
  })

  it('passes on what is done to an owned book, and asks for the box sets', async () => {
    const list = render()
    list.findComponent({ name: 'BookCoverCard' }).vm.$emit('action', 'quick-view')
    expect(list.emitted('action')).toEqual([[SLOTS[0]!.kind === 'owned' ? SLOTS[0]!.book : null, 'quick-view']])
    await list.find('[data-testid="series-show-all"]').trigger('click')
    expect(list.emitted('show-all')).toEqual([[true]])
    expect(render({ hidden: 0 }).find('[data-testid="series-show-all"]').exists()).toBe(false)
  })

  describe('requests', () => {
    const ask = '[data-testid="series-slot-ask"]'
    const missing = (id: number, extra: object = {}): SeriesSlot =>
      ({ kind: 'missing', entry: entry(id, String(id), `Book ${id}`), requests: [], blocked: null, ...extra }) as SeriesSlot

    it('offers Request on a missing book alone, and to nobody who may not request', () => {
      const kinds = render()
        .findAll('[data-testid="series-slot"]')
        .filter((item) => item.find(ask).exists())
      expect(kinds.map((item) => item.attributes('data-kind'))).toEqual(['missing'])
      const reader = render({ canRequest: false })
      expect(reader.find(ask).exists() || reader.find('[data-testid="series-request-all"]').exists()).toBe(false)
    })

    it('gives no button to a record or to a book a copy would hold back, and names the copy', () => {
      const list = render({
        slots: [missing(2, { blocked: { reason: 'held', bookId: 77, title: 'Almost it' } }), missing(3, { blocked: { reason: 'record' } })],
      })
      expect(list.find(ask).exists()).toBe(false)
      const items = list.findAll('[data-testid="series-slot"]')
      expect(items[0]!.find('a').text()).toBe('Almost it')
      expect(items[1]!.find('a').exists()).toBe(false)
    })

    it('asks for a book between two others at the place written in the series', async () => {
      const slot = missing(1) as Extract<SeriesSlot, { kind: 'missing' }>
      const list = render({ slots: [{ ...slot, entry: { ...slot.entry, position: '3.10' } }] })
      await list.find(ask).trigger('click')
      await list.find('[data-testid="bulk-action-ebook"]').trigger('click')
      expect(send.mock.calls[0]![1][0]!.seriesIndex).toBe('3.10')
    })

    it('shows the state of a request instead of the button, also on a book not out yet, with a way to one’s own', () => {
      const own = { mediaKind: 'ebook', status: 'searching', requestId: 5 }
      const other = { mediaKind: 'audiobook', status: 'pending', requestId: null }
      const list = render({ slots: [missing(1, { requests: [own, other] }), { ...SLOTS[3]!, requests: [own] } as SeriesSlot] })
      expect(list.find(ask).exists()).toBe(false)
      const states = list.findAll('[data-testid="series-slot-request"]')
      expect(states).toHaveLength(3)
      expect(states[0]!.attributes('data-to')).toContain('book-request-detail')
      expect(states[1]!.element.tagName).toBe('SPAN')
      expect(states[0]!.text()).toContain('E-book')
    })

    it('sends one book only after a second click in the bar, never past the library check', async () => {
      const list = render()
      await list.find(ask).trigger('click')
      expect(send).not.toHaveBeenCalled()
      await list.find('[data-testid="bulk-action-ebook"]').trigger('click')
      await flushPromises()
      expect(send).toHaveBeenCalledExactlyOnceWith('ebook', [
        {
          key: 'series-entry-3',
          title: 'The Dragon Reborn',
          seriesName: 'The Wheel of Time',
          seriesIndex: '3',
          authors: ['Robert Jordan'],
          providerKey: 'hardcover',
          providerId: 'slug-3',
          publishedYear: 1990,
          language: 'en',
        },
      ])
      await vi.waitFor(() => expect(list.emitted('changed')).toHaveLength(1))
    })

    it('picks every missing book of the whole series for review, the pages not shown included', async () => {
      const list = render({
        slots: [missing(1), missing(2, { requests: [{ mediaKind: 'ebook', status: 'pending', requestId: 5 }] })],
        hasMore: true,
        loadRest: async () => {
          await list.setProps({ slots: [missing(1), missing(3), missing(4, { blocked: { reason: 'record' } })], hasMore: false })
          return true
        },
      })
      await list.find('[data-testid="series-request-all"]').trigger('click')
      await flushPromises()
      expect(send).not.toHaveBeenCalled()
      await list.find('[data-testid="bulk-action-both"]').trigger('click')
      expect(send.mock.calls[0]![1].map((item) => item.title)).toEqual(['Book 1', 'Book 3'])
    })

    it('picks nothing when the rest of the series cannot be read, and offers the button while pages are left', async () => {
      const list = render({ slots: [SLOTS[0]!], hasMore: true, loadRest: async () => false })
      await list.find('[data-testid="series-request-all"]').trigger('click')
      await flushPromises()
      expect(list.find('[data-testid="bulk-request-bar"]').exists()).toBe(false)
    })

    it('drops a picked book that somebody asked for meanwhile', async () => {
      const list = render({ slots: [missing(1), missing(2)] })
      await list.find('[data-testid="series-request-all"]').trigger('click')
      await flushPromises()
      await list.setProps({ slots: [missing(1), missing(2, { requests: [{ mediaKind: 'ebook', status: 'pending', requestId: null }] })] })
      await list.find('[data-testid="bulk-action-ebook"]').trigger('click')
      expect(send.mock.calls[0]![1].map((item) => item.title)).toEqual(['Book 1'])
    })

    it('takes the card under a checkbox out of the keyboard’s way while picking', async () => {
      const list = render()
      const content = () => list.find('[data-kind="missing"] [data-testid="bulk-selectable-content"]').element
      expect(content().hasAttribute('inert')).toBe(false)
      await list.find(ask).trigger('click')
      expect(content().hasAttribute('inert')).toBe(true)
    })
  })
})
