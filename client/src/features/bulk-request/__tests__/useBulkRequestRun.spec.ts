import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import type { BulkRequestAction, BulkRequestBatch, BulkRequestItemPayload } from '@bookorbit/types'
import { i18n } from '@/i18n'
import { useBulkRequestRun } from '../composables/useBulkRequestRun'

vi.mock('../api/bulkRequest.api', () => ({
  createBulkRequest: vi.fn<(action: BulkRequestAction, items: BulkRequestItemPayload[]) => Promise<BulkRequestBatch>>(),
  fetchBulkRequest: vi.fn<(id: number) => Promise<BulkRequestBatch>>(),
}))
vi.mock('vue-sonner', () => ({ toast: { error: vi.fn<(message: string) => void>() } }))

import { createBulkRequest, fetchBulkRequest } from '../api/bulkRequest.api'

const mockCreate = vi.mocked(createBulkRequest)
const mockFetch = vi.mocked(fetchBulkRequest)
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
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('stops following the batch when the page closes while a read is on its way', async () => {
    mockCreate.mockResolvedValue(queued(5))
    const pending = deferred<BulkRequestBatch>()
    mockFetch.mockReturnValueOnce(pending.promise)
    const { wrapper, run } = setup()
    await run().send('both', items)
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
    await run().send('both', items)
    await vi.advanceTimersByTimeAsync(3000)

    await run().send('both', items)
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
