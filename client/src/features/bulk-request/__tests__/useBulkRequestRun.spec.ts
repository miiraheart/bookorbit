import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import type { BulkRequestAction, BulkRequestBatch, BulkRequestItemPayload, BulkRequestPreview } from '@bookorbit/types'
import { i18n } from '@/i18n'
import { useBulkRequestRun } from '../composables/useBulkRequestRun'

vi.mock('../api/bulkRequest.api', () => ({
  createBulkRequest: vi.fn<(action: BulkRequestAction, items: BulkRequestItemPayload[]) => Promise<BulkRequestBatch>>(),
  fetchBulkRequest: vi.fn<(id: number) => Promise<BulkRequestBatch>>(),
  previewBulkRequest: vi.fn<(action: BulkRequestAction, items: BulkRequestItemPayload[]) => Promise<BulkRequestPreview>>(),
}))
vi.mock('vue-sonner', () => ({ toast: { error: vi.fn<(message: string) => void>() } }))
const requestChanges = vi.hoisted(() => ({ listeners: [] as (() => void)[] }))
vi.mock('@/features/book-requests/composables/useBookRequestProgress', () => ({
  useBookRequestProgress: () => ({ onRequestsChanged: (listener: () => void) => requestChanges.listeners.push(listener) }),
}))

import { toast } from 'vue-sonner'
import { createBulkRequest, fetchBulkRequest, previewBulkRequest } from '../api/bulkRequest.api'

const mockCreate = vi.mocked(createBulkRequest)
const mockFetch = vi.mocked(fetchBulkRequest)
const mockPreview = vi.mocked(previewBulkRequest)
const PREVIEW: BulkRequestPreview = { books: 1, formats: ['ebook', 'audiobook'], autoApproved: false, toRequest: 2, alreadyAsked: 0, onShelf: [] }

/** Sends, waits for the confirm dialog, then answers it. */
async function sendAnswered(run: ReturnType<typeof useBulkRequestRun>, action: BulkRequestAction, answer: boolean): Promise<boolean> {
  const sent = run.send(action, items)
  await flushPromises()
  if (answer) run.confirm()
  else run.cancel()
  return sent
}
const items: BulkRequestItemPayload[] = [{ key: 'a', title: 'Circe' }]

function queued(id: number): BulkRequestBatch {
  return {
    id,
    action: 'both',
    createdAt: '',
    stoppedReason: null,
    items: [{ key: 'a', title: 'Circe', status: 'queued', completionId: null, halves: [] }],
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function setup() {
  let run!: ReturnType<typeof useBulkRequestRun>
  const Host = defineComponent({
    setup() {
      run = useBulkRequestRun()
      return () => null
    },
  })
  const wrapper = mount(Host, { global: { plugins: [i18n] } })
  return { wrapper, run: () => run }
}

describe('useBulkRequestRun', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mockCreate.mockReset()
    mockFetch.mockReset()
    mockPreview.mockReset()
    mockPreview.mockResolvedValue(PREVIEW)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('reads the batch again when one of its requests moves on, while its sheet is open, even after the run ended', async () => {
    requestChanges.listeners.length = 0
    const done = { ...queued(5), items: [{ ...queued(5).items[0]!, status: 'done' as const }] }
    mockCreate.mockResolvedValue(done)
    mockFetch.mockResolvedValue(done)
    const { wrapper, run } = setup()
    await sendAnswered(run(), 'both', true)

    for (const listener of requestChanges.listeners) listener()
    await flushPromises()
    expect(mockFetch).toHaveBeenCalledWith(5)

    run().close()
    mockFetch.mockClear()
    for (const listener of requestChanges.listeners) listener()
    await flushPromises()
    expect(mockFetch).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('never lets an older read put a finished book back to running', async () => {
    requestChanges.listeners.length = 0
    const running = queued(5)
    const done = { ...queued(5), items: [{ ...queued(5).items[0]!, status: 'done' as const }] }
    mockCreate.mockResolvedValue(running)
    const slow = deferred<BulkRequestBatch>()
    mockFetch.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(done)
    const { wrapper, run } = setup()
    await sendAnswered(run(), 'both', true)

    for (const listener of requestChanges.listeners) listener()
    await vi.advanceTimersByTimeAsync(3000)
    expect(run().batch.value?.items[0]!.status).toBe('done')

    slow.resolve(running)
    await flushPromises()
    expect(run().batch.value?.items[0]!.status).toBe('done')
    wrapper.unmount()
  })

  it('shows what it will do before sending, and sends only once confirmed', async () => {
    mockCreate.mockResolvedValue(queued(5))
    mockFetch.mockResolvedValue(queued(5))
    const { run } = setup()
    const sent = run().send('complete', items)
    await flushPromises()

    expect(mockPreview).toHaveBeenCalledWith('complete', items)
    expect(run().confirming.value).toEqual({ action: 'complete', items, preview: PREVIEW })
    expect(mockCreate).not.toHaveBeenCalled()

    run().confirm()
    expect(await sent).toBe(true)
    expect(mockCreate).toHaveBeenCalledWith('complete', items)
    expect(run().confirming.value).toBeNull()
  })

  it('sends nothing when the dialog is cancelled, or when the preview cannot be read', async () => {
    const { run } = setup()
    expect(await sendAnswered(run(), 'both', false)).toBe(false)
    expect(mockCreate).not.toHaveBeenCalled()
    expect(run().sending.value).toBe(false)

    mockPreview.mockRejectedValueOnce(new Error('offline'))
    expect(await run().send('both', items)).toBe(false)
    expect(run().confirming.value).toBeNull()
    expect(mockCreate).not.toHaveBeenCalled()
    expect(vi.mocked(toast.error)).toHaveBeenCalled()
  })

  it('stops following the batch when the page closes while a read is on its way', async () => {
    mockCreate.mockResolvedValue(queued(5))
    const pending = deferred<BulkRequestBatch>()
    mockFetch.mockReturnValueOnce(pending.promise)
    const { wrapper, run } = setup()
    await sendAnswered(run(), 'both', true)
    await vi.advanceTimersByTimeAsync(3000)
    expect(mockFetch).toHaveBeenCalledTimes(1)

    wrapper.unmount()
    pending.resolve(queued(5))
    await flushPromises()
    mockFetch.mockResolvedValue(queued(5))
    await vi.advanceTimersByTimeAsync(9000)

    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('keeps the new batch when an older read comes back after a second send', async () => {
    mockCreate.mockResolvedValueOnce(queued(5)).mockResolvedValueOnce(queued(6))
    const older = deferred<BulkRequestBatch>()
    mockFetch.mockReturnValueOnce(older.promise)
    const { wrapper, run } = setup()
    await sendAnswered(run(), 'both', true)
    await vi.advanceTimersByTimeAsync(3000)

    await sendAnswered(run(), 'both', true)
    older.resolve(queued(5))
    await flushPromises()
    expect(run().batch.value?.id).toBe(6)

    mockFetch.mockImplementation((id) => Promise.resolve(queued(id)))
    await vi.advanceTimersByTimeAsync(3000)
    expect(mockFetch.mock.calls.slice(1).map(([id]) => id)).toEqual([6])
    expect(run().batch.value?.id).toBe(6)
    wrapper.unmount()
  })
})
