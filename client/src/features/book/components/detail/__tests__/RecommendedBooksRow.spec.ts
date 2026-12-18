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
})
