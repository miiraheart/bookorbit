import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, defineComponent, ref } from 'vue'
import type { BookCard, SeriesCatalogEntryView, SeriesSlot } from '@bookorbit/types'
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

const entry = (id: number, position: string | null, title: string, extra: Partial<SeriesCatalogEntryView> = {}): SeriesCatalogEntryView => ({
  id,
  providerBookId: String(id),
  slug: `slug-${id}`,
  title,
  authors: ['Robert Jordan'],
  coverUrl: null,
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
    match: 'unconfirmed',
  },
  { kind: 'check', entry: entry(2, '2', 'The Great Hunt'), candidates: [{ bookId: 900, title: 'The Great Hunt: a comic' }] },
  { kind: 'missing', entry: entry(3, '3', 'The Dragon Reborn') },
  { kind: 'upcoming', entry: entry(4, '4', 'Dated', { releaseDate: '2031-05-02' }) },
  { kind: 'upcoming', entry: entry(5, '5', 'Year only', { releaseDate: '2032-01-01', releasePrecision: 'year' }) },
  { kind: 'upcoming', entry: entry(6, '6', 'Undated', { releaseDate: null, releasePrecision: 'none' }) },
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
    props: { slots: SLOTS, loading: false, hasMore: false, hidden: 4, all: false, ...props },
    global: { plugins: [i18n], stubs },
  })
}

describe('SeriesFullList', () => {
  beforeEach(() => {
    wide.value = true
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
})
