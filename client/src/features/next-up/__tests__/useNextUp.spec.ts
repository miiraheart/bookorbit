import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BookCard, NextUpState } from '@bookorbit/types'

const apiMock = vi.hoisted(() => vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>())
const toastMock = vi.hoisted(() => ({ success: vi.fn<(message: string) => void>(), error: vi.fn<(message: string) => void>() }))

vi.mock('@/lib/api', () => ({ api: apiMock }))
vi.mock('vue-sonner', () => ({ toast: toastMock }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/features/book/composables/useBookEvents', () => ({ useBookEvents: () => ({ onBooksChanged: () => () => {} }) }))

import { resetNextUp, useNextUp } from '../composables/useNextUp'
import { orderQueueCards } from '../lib/order-queue-cards'

function respond(body: unknown, ok = true): Response {
  return { ok, status: ok ? 200 : 500, json: async () => body } as Response
}

function state(overrides: Partial<NextUpState> = {}): NextUpState {
  return { collectionId: 7, bookIds: [3], memberBookIds: [3, 8], ...overrides }
}

describe('useNextUp', () => {
  beforeEach(() => {
    apiMock.mockReset()
    toastMock.success.mockReset()
    toastMock.error.mockReset()
    resetNextUp()
  })

  it('loads the queue once and treats every linked edition as queued', async () => {
    apiMock.mockResolvedValue(respond(state()))
    const nextUp = useNextUp()

    await Promise.all([nextUp.ensureLoaded(), nextUp.ensureLoaded()])
    await nextUp.ensureLoaded()

    expect(apiMock).toHaveBeenCalledTimes(1)
    expect(apiMock).toHaveBeenCalledWith('/api/v1/next-up')
    expect(nextUp.isQueued(3)).toBe(true)
    expect(nextUp.isQueued(8)).toBe(true)
    expect(nextUp.isQueued(9)).toBe(false)
  })

  it('sends play next with the position and takes the returned queue', async () => {
    apiMock.mockResolvedValue(respond(state({ bookIds: [5, 3], memberBookIds: [5, 3] })))
    const nextUp = useNextUp()

    await expect(nextUp.add({ bookIds: [5] }, 'next')).resolves.toBe(true)

    const [url, init] = apiMock.mock.calls[0]!
    expect(url).toBe('/api/v1/next-up/books')
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual({ bookIds: [5], position: 'next' })
    expect(nextUp.state.value.bookIds).toEqual([5, 3])
    expect(toastMock.success).toHaveBeenCalledWith('book.actions.nextUpPlayNextDone')
  })

  it('removes through the API and reports a failure without throwing', async () => {
    apiMock.mockResolvedValue(respond({}, false))
    const nextUp = useNextUp()

    await expect(nextUp.remove([3])).resolves.toBe(false)

    const [url, init] = apiMock.mock.calls[0]!
    expect(url).toBe('/api/v1/next-up/books')
    expect(init?.method).toBe('DELETE')
    expect(toastMock.error).toHaveBeenCalledWith('book.actions.nextUpFailed')
  })

  it('reorders with PUT and the full submitted order', async () => {
    apiMock.mockResolvedValue(respond(state({ bookIds: [8, 3] })))
    const nextUp = useNextUp()

    await nextUp.reorder([8, 3])

    const [url, init] = apiMock.mock.calls[0]!
    expect(url).toBe('/api/v1/next-up/order')
    expect(init?.method).toBe('PUT')
    expect(JSON.parse(String(init?.body))).toEqual({ bookIds: [8, 3] })
  })
})

describe('orderQueueCards', () => {
  it('orders cards by the queue and drops cards the queue does not list', () => {
    const cards = [{ id: 1 }, { id: 2 }, { id: 3 }] as BookCard[]

    expect(orderQueueCards(cards, [3, 1, 9]).map((card) => card.id)).toEqual([3, 1])
  })
})
