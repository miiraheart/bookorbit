import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import type { AuthorWork } from '@bookorbit/types'
import { authorWork } from '../../__tests__/fixtures'

const mocks = vi.hoisted(() => ({ api: vi.fn<(input?: string) => Promise<Response>>(), remote: [] as unknown[] }))
vi.mock('@/lib/api', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/api')>()), api: mocks.api }))
vi.mock('../../composables/useAuthorWorks', () => ({
  useAuthorWorks: () => reactive({ remote: mocks.remote, visible: mocks.remote, minorCount: 0, showAll: false, readAlongRow: null }),
}))

const DiscoverRow = (await import('@/features/book/components/detail/DiscoverRow.vue')).default

function response(data: unknown): Response {
  return { ok: true, status: 200, json: () => Promise.resolve(data) } as unknown as Response
}

function serve(authorBooks: unknown[]) {
  mocks.api.mockImplementation((input) => Promise.resolve(response(String(input ?? '').endsWith('/author-books') ? authorBooks : [])))
}

async function mountRow(remote: AuthorWork[]) {
  mocks.remote = remote
  const wrapper = mount(DiscoverRow, {
    props: { bookId: 7, seriesName: null, authorCount: 1 },
    global: {
      stubs: {
        BookCarousel: { props: ['books'], template: '<div data-testid="carousel">{{ books.length }}</div>' },
        AuthorWorksRow: { props: ['state'], template: '<div data-testid="remote-row">{{ state.remote.length }}</div>' },
      },
    },
  })
  await flushPromises()
  return wrapper
}

beforeEach(() => mocks.api.mockReset())

describe('DiscoverRow with author works', () => {
  it('gives a book whose author has nothing else in the library its By author tab, opened', async () => {
    serve([])
    const wrapper = await mountRow([authorWork()])

    expect(wrapper.find('[data-testid="discover-pill-author"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.find('[data-testid="remote-row"]').text()).toBe('1')
    expect(wrapper.find('[data-testid="carousel"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="author-works-owned-heading"]').exists()).toBe(false)
  })

  it('heads the owned shelf "In your library" above the works that are not owned', async () => {
    serve([{ id: 9, title: 'Kraken' }])
    const wrapper = await mountRow([authorWork()])

    expect(wrapper.find('[data-testid="author-works-owned-heading"]').text()).toBe('In your library')
    expect(wrapper.find('[data-testid="carousel"]').text()).toBe('1')
    expect(wrapper.find('[data-testid="remote-row"]').exists()).toBe(true)
  })

  it('leaves the owned shelf as it was when every work is owned, and shows no tab with neither', async () => {
    serve([{ id: 9, title: 'Kraken' }])
    const owned = await mountRow([])
    expect(owned.find('[data-testid="carousel"]').text()).toBe('1')
    expect(owned.find('[data-testid="author-works-owned-heading"]').exists()).toBe(false)

    serve([])
    const none = await mountRow([])
    expect(none.find('[data-testid="discover-pill-author"]').exists()).toBe(false)
  })
})
