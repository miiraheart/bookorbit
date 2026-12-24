import { describe, expect, it, vi } from 'vitest'
import { mount, RouterLinkStub } from '@vue/test-utils'
import type { BookCard, ReadAlongBookState } from '@bookorbit/types'
import { i18n } from '@/i18n'
import { mergeReadAlongMarksMessages } from '@/features/read-along-pairs/i18n'
import BookMediaMarks from './BookMediaMarks.vue'

mergeReadAlongMarksMessages('en')

const view = vi.hoisted(() => ({
  states: {} as Record<number, string>,
  both: new Set<number>(),
  pairWith: {} as Record<number, number>,
}))

vi.mock('@/features/read-along-pairs/composables/useReadAlongBookStates', () => ({
  useReadAlongBookStates: () => ({
    stateOf: (id: number) => (view.states[id] as ReadAlongBookState | undefined) ?? null,
    hasCounterpart: (id: number) => view.both.has(id),
    pairTarget: (id: number) => view.pairWith[id] ?? null,
  }),
}))

function book(id: number, formats: string[]): BookCard {
  return { id, files: formats.map((format, index) => ({ id: index + 1, format, role: 'content' })) } as unknown as BookCard
}

function render(target: BookCard) {
  return mount(BookMediaMarks, { props: { book: target }, global: { plugins: [i18n], stubs: { RouterLink: RouterLinkStub } } })
}

function reset(next: Partial<{ states: Record<number, string>; both: number[]; pairWith: Record<number, number> }> = {}) {
  view.states = next.states ?? {}
  view.both = new Set(next.both ?? [])
  view.pairWith = next.pairWith ?? {}
}

describe('BookMediaMarks', () => {
  it('marks only the kinds the record holds when nothing reads along', () => {
    reset()
    const wrapper = render(book(1, ['epub']))
    expect(wrapper.find('[data-testid="media-mark-ebook"]').attributes('data-presence')).toBe('own')
    expect(wrapper.find('[data-testid="media-mark-audiobook"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="media-mark-read-along"]').exists()).toBe(false)
  })

  it('marks both kinds and ready for one record holding an audiobook and its epub', () => {
    reset({ states: { 2: 'ready' } })
    const wrapper = render(book(2, ['m4b', 'epub']))
    expect(wrapper.find('[data-testid="media-mark-ebook"]').attributes('data-presence')).toBe('own')
    expect(wrapper.find('[data-testid="media-mark-audiobook"]').attributes('data-presence')).toBe('own')
    expect(wrapper.find('[data-testid="media-mark-read-along"]').attributes('data-state')).toBe('ready')
  })

  it('shows the other kind as kept elsewhere for either side of a pair', () => {
    reset({ states: { 3: 'paired', 4: 'paired' }, both: [3, 4] })
    expect(
      render(book(3, ['epub']))
        .find('[data-testid="media-mark-audiobook"]')
        .attributes('data-presence'),
    ).toBe('elsewhere')
    expect(
      render(book(4, ['mp3']))
        .find('[data-testid="media-mark-ebook"]')
        .attributes('data-presence'),
    ).toBe('elsewhere')
  })

  it('links a pairable book to the read-along tool for its audiobook', () => {
    reset({ states: { 5: 'pairable' }, pairWith: { 5: 9 } })
    const link = render(book(5, ['epub'])).findComponent(RouterLinkStub)
    expect(link.props('to')).toEqual({ name: 'tools-read-along', query: { book: '9' } })
    expect(link.attributes('data-state')).toBe('pairable')
  })

  it.each([
    ['ready', 'Read-along', 'Read-along ready'],
    ['paired', 'Paired', 'Paired for read-along'],
  ])('names the %s state in words beside its icon', (value, short, full) => {
    reset({ states: { 7: value } })
    const mark = render(book(7, ['m4b'])).get('[data-testid="media-mark-read-along"]')
    expect(mark.get('[data-testid="media-mark-read-along-text"]').text()).toBe(short)
    expect(mark.get('[data-testid="media-mark-read-along-text"]').classes()).not.toContain('hidden')
    expect(mark.attributes('aria-label')).toBe(full)
    expect(mark.attributes('title')).toBe(full)
  })

  it('names Pair in words on a pairable book, with the hint as its tooltip', () => {
    reset({ states: { 5: 'pairable' }, pairWith: { 5: 9 } })
    const link = render(book(5, ['epub'])).findComponent(RouterLinkStub)
    expect(link.get('[data-testid="media-mark-read-along-text"]').text()).toBe('Pair')
    expect(link.attributes('title')).toBe('Pair in Tools, Read-along')
  })

  it('states a match, not an action, on a pairable book the person may not pair', () => {
    reset({ states: { 5: 'pairable' } })
    const wrapper = render(book(5, ['epub']))
    expect(wrapper.findComponent(RouterLinkStub).exists()).toBe(false)
    expect(wrapper.get('[data-testid="media-mark-read-along-text"]').text()).toBe('Match')
  })

  it('renders nothing for a record with no ebook, audiobook or state', () => {
    reset()
    expect(render(book(6, [])).find('[data-testid="book-media-marks"]').exists()).toBe(false)
  })
})
