import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import type { BookCard, NextUpState } from '@bookorbit/types'

const mocks = vi.hoisted(() => ({
  api: vi.fn<(path: string) => Promise<Response>>(),
  push: vi.fn<(to: unknown) => Promise<void>>(),
  reorder: vi.fn<(bookIds: number[]) => Promise<boolean>>(),
}))

const queue = ref<NextUpState>({ collectionId: 4, bookIds: [1, 2, 3], memberBookIds: [1, 2, 3] })

vi.mock('@/lib/api', () => ({ api: mocks.api }))
vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRouter: () => ({ push: mocks.push }),
}))
vi.mock('@/features/book/composables/useRefreshOnBookChanges', () => ({ useRefreshOnBookChanges: () => undefined }))
vi.mock('@/features/book/composables/useCoverVersions', () => ({ useCoverVersions: () => ({ coverUrl: (id: number) => `/cover-${id}.jpg` }) }))
vi.mock('../composables/useNextUp', () => ({
  useNextUp: () => ({
    state: computed(() => queue.value),
    refresh: async () => undefined,
    reorder: mocks.reorder,
    remove: async () => true,
  }),
}))

import NextUpView from '../views/NextUpView.vue'

function card(id: number): BookCard {
  return { id, title: `Book ${id}`, authors: ['Author'], files: [{ id: id * 10, format: 'epub', role: 'content' }], hasCover: false } as unknown as BookCard
}

async function render() {
  const wrapper = mount(NextUpView, { global: { stubs: { RouterLink: RouterLinkStub } } })
  await flushPromises()
  return wrapper
}

function titles(wrapper: Awaited<ReturnType<typeof render>>): string[] {
  return wrapper.findAll('[data-testid="next-up-title"]').map((node) => node.text())
}

describe('NextUpView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    queue.value = { collectionId: 4, bookIds: [1, 2, 3], memberBookIds: [1, 2, 3] }
    mocks.api.mockResolvedValue({ ok: true, json: async () => ({ items: [card(1), card(2), card(3)], total: 3 }) } as Response)
    mocks.reorder.mockResolvedValue(true)
  })

  it('moves a book down and up in the queue without opening it', async () => {
    const wrapper = await render()
    expect(titles(wrapper)).toEqual(['Book 1', 'Book 2', 'Book 3'])

    await wrapper.findAll('[data-testid="next-up-move-down"]')[0]!.trigger('click')
    await flushPromises()
    expect(titles(wrapper)).toEqual(['Book 2', 'Book 1', 'Book 3'])
    expect(mocks.reorder).toHaveBeenLastCalledWith([2, 1, 3])

    await wrapper.findAll('[data-testid="next-up-move-up"]')[2]!.trigger('click')
    await flushPromises()
    expect(titles(wrapper)).toEqual(['Book 2', 'Book 3', 'Book 1'])
    expect(mocks.reorder).toHaveBeenLastCalledWith([2, 3, 1])

    expect(mocks.push).not.toHaveBeenCalled()
  })

  it('keeps each cover in its own positioned box with a fixed shape, so its artwork cannot spill over the row', async () => {
    const wrapper = await render()
    const cover = wrapper.get('[data-testid="next-up-cover"]')

    expect(cover.element.tagName).toBe('BUTTON')
    expect(cover.classes()).toEqual(expect.arrayContaining(['relative', 'w-12', 'shrink-0', 'overflow-hidden']))
    expect((cover.element as HTMLElement).style.aspectRatio).toBe('2 / 3')

    await cover.trigger('click')
    expect(mocks.push).toHaveBeenCalledWith({ name: 'book-detail', params: { bookId: 1 } })
  })

  it('stacks the first row Read button under the title on phones and beside it from sm up, so the title keeps the row width', async () => {
    const wrapper = await render()
    const first = wrapper.get('[data-testid="next-up-first"]')
    const main = first.get('[data-testid="next-up-main"]')
    const open = main.get('[data-testid="next-up-open"]')

    expect(main.classes()).toEqual(expect.arrayContaining(['flex', 'min-w-0', 'flex-1', 'flex-col', 'sm:flex-row']))
    expect(main.element.firstElementChild!.className).toContain('w-full')
    const title = main.get('[data-testid="next-up-title"]')
    expect(title.text()).toBe('Book 1')
    expect(title.classes()).toEqual(expect.arrayContaining(['max-sm:line-clamp-2', 'sm:truncate']))
    expect(title.classes()).not.toContain('truncate')
    expect(main.element.lastElementChild).toBe(open.element)
    expect(open.classes()).not.toContain('truncate')
    expect(wrapper.findAll('[data-testid="next-up-open"]')).toHaveLength(1)

    await open.trigger('click')
    expect(mocks.push).toHaveBeenCalledWith({ name: 'reader', params: { bookId: 1, fileId: 10 }, query: { format: 'epub' } })
  })
})
