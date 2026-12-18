import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import {
  GET_COMPLETE_NEEDS_READ_ALONG_ERROR_CODE,
  type BookCompletion,
  type BulkRequestAction,
  type BulkRequestBatch,
  type BulkRequestItemPayload,
} from '@bookorbit/types'
import { ApiError } from '@/lib/api-json'
import { i18n } from '@/i18n'
import BulkRequestDock from '../components/BulkRequestDock.vue'
import { useBulkSelection } from '../composables/useBulkSelection'

vi.mock('../api/bulkRequest.api', () => ({
  createBulkRequest: vi.fn<(action: BulkRequestAction, items: BulkRequestItemPayload[]) => Promise<BulkRequestBatch>>(),
  previewBulkRequest: vi.fn<(action: BulkRequestAction, items: BulkRequestItemPayload[]) => Promise<unknown>>(),
  fetchBulkRequest: vi.fn<(id: number) => Promise<BulkRequestBatch>>(),
  fetchBookCompletions: vi.fn<() => Promise<BookCompletion[]>>(),
}))

const access = vi.hoisted(() => ({ readAlong: true }))
const toasts = vi.hoisted(() => ({ error: vi.fn<(message: string) => void>() }))
vi.mock('vue-sonner', () => ({ toast: { error: toasts.error, success: vi.fn<(message: string) => void>() } }))
vi.mock('@/features/auth/composables/usePermissions', async () => {
  const { computed } = await import('vue')
  return {
    usePermissions: () => ({
      hasPermission: (permission: string) => permission !== 'library_generate_read_aloud' || access.readAlong,
      isDemoRestrictedAccount: computed(() => false),
    }),
  }
})

import { createBulkRequest, fetchBulkRequest, previewBulkRequest } from '../api/bulkRequest.api'

const mockCreate = vi.mocked(createBulkRequest)
const mockPreview = vi.mocked(previewBulkRequest)
const mockFetch = vi.mocked(fetchBulkRequest)
const Empty = defineComponent({ render: () => null })
const t = i18n.global.t

const items: BulkRequestItemPayload[] = [
  { key: 'a', title: 'Circe' },
  { key: 'b', title: 'Dune' },
]

function batch(status: 'queued' | 'done'): BulkRequestBatch {
  return {
    id: 5,
    action: 'complete',
    createdAt: '',
    stoppedReason: null,
    items: [
      {
        key: 'a',
        title: 'Circe',
        status,
        completionId: null,
        halves:
          status === 'done'
            ? [
                {
                  mediaKind: 'ebook',
                  outcome: 'skipped',
                  reason: 'owned',
                  requestId: null,
                  requestVisible: false,
                  bookId: 3,
                  message: null,
                  requestStatus: null,
                },
                {
                  mediaKind: 'audiobook',
                  outcome: 'skipped',
                  reason: 'requested',
                  requestId: 40,
                  requestVisible: true,
                  bookId: null,
                  message: null,
                  requestStatus: null,
                },
              ]
            : [],
      },
    ],
  }
}

function setup() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: Empty },
      { path: '/book/:bookId', name: 'book-detail', component: Empty },
      { path: '/requests', name: 'book-requests', component: Empty },
      { path: '/requests/:id', name: 'book-request-detail', component: Empty },
    ],
  })
  let selection!: ReturnType<typeof useBulkSelection>
  const Host = defineComponent({
    setup() {
      selection = useBulkSelection()
      selection.start()
      return () => h(BulkRequestDock, { selection, pageItems: items })
    },
  })
  const wrapper = mount(Host, { global: { plugins: [i18n, router] }, attachTo: document.body })
  return { wrapper, selection: () => selection }
}

describe('BulkRequestDock', () => {
  beforeEach(() => {
    mockPreview.mockResolvedValue({ books: 2, formats: ['ebook', 'audiobook'], autoApproved: false, toRequest: 4, alreadyAsked: 0, onShelf: [] })
    vi.useFakeTimers()
    mockCreate.mockReset()
    mockFetch.mockReset()
    access.readAlong = true
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('says in words why the server refused Get complete, never a bare failure', async () => {
    mockCreate.mockRejectedValue(new ApiError('Forbidden', 403, GET_COMPLETE_NEEDS_READ_ALONG_ERROR_CODE, 'refused'))
    const { wrapper } = setup()
    await wrapper.find('[data-testid="bulk-select-page"]').trigger('click')
    await wrapper.find('[data-testid="bulk-action-complete"]').trigger('click')
    await flushPromises()
    wrapper.findComponent({ name: 'BulkRequestConfirm' }).vm.$emit('confirm')
    await flushPromises()
    expect(toasts.error).toHaveBeenCalledWith(t('bulkRequest.getComplete.needsReadAlong'))
    expect(t('bulkRequest.getComplete.needsReadAlong')).toContain('cannot make read-alongs')
    wrapper.unmount()
  })

  it('offers every request but Get complete to somebody who may not make read-alongs', () => {
    access.readAlong = false
    const { wrapper } = setup()
    expect(wrapper.find('[data-testid="bulk-action-both"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="bulk-action-complete"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('picks the whole page and sends one bulk request with every picked book', async () => {
    mockCreate.mockResolvedValue(batch('queued'))
    const { wrapper, selection } = setup()
    expect(wrapper.find('[data-testid="bulk-action-complete"]').attributes('disabled')).toBeDefined()

    await wrapper.find('[data-testid="bulk-select-page"]').trigger('click')
    expect(wrapper.find('[data-testid="bulk-request-count"]').text()).toBe(t('bulkRequest.selected', { count: 2 }))

    await wrapper.find('[data-testid="bulk-action-complete"]').trigger('click')
    await flushPromises()
    wrapper.findComponent({ name: 'BulkRequestConfirm' }).vm.$emit('confirm')
    await flushPromises()
    expect(mockCreate).toHaveBeenCalledWith('complete', items)
    expect(selection().selecting.value).toBe(false)
    expect(document.body.querySelector('[data-testid="bulk-result-sheet"]')).not.toBeNull()
    wrapper.unmount()
  })

  it('follows the batch until every book is done, then lists each skip with its reason and link', async () => {
    mockCreate.mockResolvedValue(batch('queued'))
    mockFetch.mockResolvedValue(batch('done'))
    const { wrapper } = setup()
    await wrapper.find('[data-testid="bulk-select-page"]').trigger('click')
    await wrapper.find('[data-testid="bulk-action-ebook"]').trigger('click')
    await flushPromises()
    wrapper.findComponent({ name: 'BulkRequestConfirm' }).vm.$emit('confirm')
    await flushPromises()
    await vi.advanceTimersByTimeAsync(3000)
    await flushPromises()

    expect(mockFetch).toHaveBeenCalledWith(5)
    const sheet = document.body.querySelector('[data-testid="bulk-result-sheet"]')!
    expect(sheet.textContent).toContain(t('bulkRequest.reason.owned'))
    expect(sheet.textContent).toContain(t('bulkRequest.reason.requested'))
    const links = [...sheet.querySelectorAll('[data-testid="bulk-result-link"]')].map((link) => link.textContent?.trim())
    expect(links).toEqual([t('bulkRequest.openBook'), t('bulkRequest.openRequest')])

    await vi.advanceTimersByTimeAsync(9000)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('says a batch cancelled from the Jobs page was cancelled, not stopped at the download limit', async () => {
    mockCreate.mockResolvedValue(batch('queued'))
    mockFetch.mockResolvedValue({ ...batch('done'), stoppedReason: 'cancelled' })
    const { wrapper } = setup()
    await wrapper.find('[data-testid="bulk-select-page"]').trigger('click')
    await wrapper.find('[data-testid="bulk-action-ebook"]').trigger('click')
    await flushPromises()
    wrapper.findComponent({ name: 'BulkRequestConfirm' }).vm.$emit('confirm')
    await flushPromises()
    await vi.advanceTimersByTimeAsync(3000)
    await flushPromises()

    const stopped = document.body.querySelector('[data-testid="bulk-result-stopped"]')!
    expect(stopped.textContent?.trim()).toBe(t('bulkRequest.sheet.cancelled'))
    expect(stopped.className).not.toContain('text-destructive')
    wrapper.unmount()
  })
})
