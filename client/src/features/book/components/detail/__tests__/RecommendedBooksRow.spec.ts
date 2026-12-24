import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { i18n } from '@/i18n'

const mocks = vi.hoisted(() => ({ api: vi.fn<(input: string) => Promise<Response>>() }))
vi.mock('@/lib/api', () => ({ api: mocks.api }))
vi.mock('@/features/book/components/detail/BookCarousel.vue', () => ({
  default: {
    props: ['books', 'loading'],
    template: '<div data-testid="carousel"><span v-for="book in books" :key="book.id" data-testid="carousel-book">{{ book.title }}</span></div>',
  },
}))

const RecommendedBooksRow = (await import('../RecommendedBooksRow.vue')).default

function response(data: unknown): Response {
  return { ok: true, status: 200, json: async () => data } as unknown as Response
}

const books = [
  { id: 7, title: 'Itself' },
  { id: 8, title: 'Neighbour' },
  { id: 9, title: 'Other' },
]

function mountRow(props: Record<string, unknown>) {
  return mount(RecommendedBooksRow, { props, global: { plugins: [i18n] } })
}

describe('RecommendedBooksRow', () => {
  beforeEach(() => {
    mocks.api.mockReset()
    mocks.api.mockResolvedValue(response(books))
  })

  it("shows a library book's neighbours, never the book itself", async () => {
    const wrapper = mountRow({ bookId: 7 })
    await flushPromises()
    expect(mocks.api).toHaveBeenCalledWith('/api/v1/books/7/recommendations')
    expect(wrapper.findAll('[data-testid="carousel-book"]').map((node) => node.text())).toEqual(['Neighbour', 'Other'])
  })

  it('leaves out every library copy of the open book, linked or not', async () => {
    const wrapper = mountRow({ bookId: 7, excludeBookIds: [7, 9] })
    await flushPromises()
    expect(wrapper.findAll('[data-testid="carousel-book"]').map((node) => node.text())).toEqual(['Neighbour'])
  })

  it('asks for library books near an outside book by its title, authors and genres', async () => {
    const wrapper = mountRow({ outside: { title: 'Iron Flame', authors: ['Rebecca Yarros'], genres: ['Fantasy', 'Romance'] } })
    await flushPromises()
    expect(mocks.api).toHaveBeenCalledWith('/api/v1/similar-books?title=Iron+Flame&authors=Rebecca+Yarros&genres=Fantasy&genres=Romance')
    expect(wrapper.findAll('[data-testid="carousel-book"]')).toHaveLength(3)
  })

  it('shows nothing and asks nothing for an outside book with no genres', async () => {
    const wrapper = mountRow({ outside: { title: 'Iron Flame', authors: [], genres: [] } })
    await flushPromises()
    expect(mocks.api).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="recommended-books-row"]').exists()).toBe(false)
  })

  it('cuts over-long values and drops empty ones before asking, as the server accepts them', async () => {
    mountRow({ outside: { title: '  Iron Flame  ', authors: ['', 'Rebecca Yarros'], genres: ['x'.repeat(150), ' ', 'Fantasy'] } })
    await flushPromises()
    const url = new URL(mocks.api.mock.calls[0]![0], 'http://app')
    expect(url.searchParams.get('title')).toBe('Iron Flame')
    expect(url.searchParams.getAll('authors')).toEqual(['Rebecca Yarros'])
    expect(url.searchParams.getAll('genres')).toEqual(['x'.repeat(100), 'Fantasy'])
  })

  it('shows nothing when the book is gone, even when an older answer arrives after', async () => {
    let answer!: (value: Response) => void
    mocks.api.mockReturnValueOnce(new Promise<Response>((resolve) => (answer = resolve)))
    const wrapper = mountRow({ bookId: 7 })
    await wrapper.setProps({ bookId: null, outside: null })
    answer(response(books))
    await flushPromises()
    expect(wrapper.find('[data-testid="recommended-books-row"]').exists()).toBe(false)
  })
})
