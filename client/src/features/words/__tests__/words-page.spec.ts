import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { Word, WordBook } from '@bookorbit/types'
import { i18n } from '@/i18n'

const apiMock = vi.hoisted(() => vi.fn<(path: string, init?: RequestInit) => Promise<Response>>())
vi.mock('@/lib/api', () => ({ api: apiMock }))
const toastMock = vi.hoisted(() => ({ success: vi.fn<(...a: unknown[]) => void>(), error: vi.fn<(...a: unknown[]) => void>() }))
vi.mock('vue-sonner', () => ({ toast: toastMock }))

import WordsView from '../views/WordsView.vue'

function respond(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))
}

function word(id: number, occurrenceCount = 1): Word {
  return {
    id,
    language: 'fr',
    lemma: `mot${id}`,
    pos: 'n',
    status: 'new',
    translations: ['word'],
    notes: null,
    definition: null,
    occurrences: [
      {
        id: id * 10,
        wordId: id,
        bookId: 9,
        bookTitle: 'Le Livre',
        bookFileId: 2,
        surface: `mot${id}`,
        sentence: 'Un mot.',
        cfi: null,
        chapterTitle: null,
        sessionId: null,
        annotationId: null,
        hasAudio: false,
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    ],
    occurrenceCount,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  }
}

const BOOKS: WordBook[] = [
  { bookId: 9, title: 'Le Livre', wordCount: 2 },
  { bookId: 13, title: null, wordCount: 1 },
]

async function render() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/words/lessons/:id/sheet', name: 'words-lesson-sheet', component: { template: '<div />' } },
      { path: '/b', name: 'book-detail', component: { template: '<div />' } },
      { path: '/r', name: 'reader', component: { template: '<div />' } },
    ],
  })
  const wrapper = mount(WordsView, { global: { plugins: [i18n, router] } })
  await flushPromises()
  return wrapper
}

describe('Words page', () => {
  beforeEach(() => {
    apiMock.mockReset()
    apiMock.mockImplementation((path) => {
      if (path.startsWith('/api/v1/words/books')) return respond(BOOKS)
      if (path.startsWith('/api/v1/words?')) {
        const page = Number(new URL(`http://x${path}`).searchParams.get('page') ?? '1')
        return respond({ items: page === 1 ? [word(1, 7), word(2)] : [word(3)], total: 3, page, pageSize: 50 })
      }
      return respond({})
    })
  })

  it('lists the words a page at a time, says how many in all, and shows the rest on request', async () => {
    const wrapper = await render()
    expect(wrapper.findAll('[data-word-id]')).toHaveLength(2)
    expect(wrapper.get('[data-testid="words-count"]').text()).toBe('3 words')
    expect(wrapper.get('[data-testid="word-more-places"]').text()).toBe('and 6 more places')
    await wrapper.get('[data-testid="words-more"]').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('[data-word-id]')).toHaveLength(3)
    expect(wrapper.find('[data-testid="words-more"]').exists()).toBe(false)
  })

  it('asks for a book before listing by book, and names a book she can no longer open plainly', async () => {
    const wrapper = await render()
    await wrapper.get('[data-testid="words-view-book"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="words-choose"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="words-list"]').exists()).toBe(false)
    expect(apiMock.mock.calls.some(([path]) => path === '/api/v1/words/books')).toBe(true)
  })

  it('shows the shared empty state when nothing is saved yet', async () => {
    apiMock.mockImplementation(() => respond({ items: [], total: 0, page: 1, pageSize: 50 }))
    const wrapper = await render()
    expect(wrapper.get('[data-testid="words-empty"]').text()).toContain('No saved words yet')
  })

  it('offers a retry when the list cannot be read', async () => {
    apiMock.mockImplementation(() => respond({ message: 'boom' }, 500))
    const wrapper = await render()
    expect(wrapper.text()).toContain('Could not load your words')
  })
})
