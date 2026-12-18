import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import type { BookCompletion } from '@bookorbit/types'
import { i18n } from '@/i18n'
import { fetchBookCompletions } from '../api/bulkRequest.api'
import BookCompletionPanel from '../components/BookCompletionPanel.vue'

vi.mock('../api/bulkRequest.api', () => ({ fetchBookCompletions: vi.fn<() => Promise<BookCompletion[]>>() }))

const completion = {
  id: 1,
  title: 'The Keep',
  state: 'ready',
  reason: null,
  ebook: { requestId: null, status: null, bookId: 10, visible: true },
  audiobook: { requestId: null, status: null, bookId: 20, visible: true },
  paired: true,
  readAlong: 'ready',
  readAlongJobId: null,
  updatedAt: '2026-12-14T10:00:00Z',
} as unknown as BookCompletion

function render() {
  return mount(BookCompletionPanel, { global: { plugins: [i18n], stubs: { RouterLink: RouterLinkStub } } })
}

describe('BookCompletionPanel', () => {
  it('shows each state with the shared badge', async () => {
    vi.mocked(fetchBookCompletions).mockResolvedValue([completion])
    const wrapper = render()
    await flushPromises()
    const state = wrapper.get('[data-testid="book-completion-state"]')
    expect(state.attributes('data-slot')).toBe('badge')
    expect(state.text()).toBe(i18n.global.t('bulkRequest.completions.state.ready'))
    wrapper.unmount()
  })

  it('says so when the first read fails, and reads again on retry', async () => {
    vi.mocked(fetchBookCompletions).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([completion])
    const wrapper = render()
    await flushPromises()
    expect(wrapper.find('[data-testid="book-completions-error"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="book-completion"]').exists()).toBe(false)

    await wrapper.get('[data-testid="book-completions-error"] button').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="book-completions-error"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-testid="book-completion"]')).toHaveLength(1)
    wrapper.unmount()
  })

  it('reads once however often Retry is pressed while a read is on its way', async () => {
    let answer!: (rows: BookCompletion[]) => void
    vi.mocked(fetchBookCompletions)
      .mockReset()
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const wrapper = render()
    await flushPromises()
    const retry = wrapper.get('[data-testid="book-completions-error"] button')
    await retry.trigger('click')
    await retry.trigger('click')
    await retry.trigger('click')
    expect(fetchBookCompletions).toHaveBeenCalledTimes(2)
    answer([completion])
    await flushPromises()
    wrapper.unmount()
  })
})
