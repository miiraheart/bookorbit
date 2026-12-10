import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('vue-sonner', () => ({
  toast: {
    success: vi.fn<(message: string, options?: unknown) => void>(),
    warning: vi.fn<(message: string, options?: unknown) => void>(),
    error: vi.fn<(message: string) => void>(),
  },
}))

import { toast } from 'vue-sonner'
import { announceGoodreadsRequest, joinedRequestId } from '../requestToast'

const t = (key: string) => key

describe('announceGoodreadsRequest', () => {
  beforeEach(() => vi.clearAllMocks())

  it('offers to open the request a submission joined', () => {
    const router = { push: vi.fn<(to: unknown) => Promise<void>>() }
    announceGoodreadsRequest(t, { settled: false, message: 'created', again: null, joinedRequestId: 42 }, router)

    expect(toast.success).toHaveBeenCalledTimes(1)
    const [message, options] = vi.mocked(toast.success).mock.calls[0]!
    expect(message).toBe('bookRequests.search.joinedExisting')
    const action = (options as { action: { label: string; onClick: () => void } }).action
    expect(action.label).toBe('bookRequests.rowMenu.open')
    action.onClick()
    expect(router.push).toHaveBeenCalledWith({ name: 'book-request-detail', params: { id: 42 }, query: { tab: 'mine' } })
  })

  it('says a new request was created, without an action, when nothing was joined', () => {
    announceGoodreadsRequest(t, { settled: false, message: 'created', again: null, joinedRequestId: null }, { push: vi.fn<(to: unknown) => Promise<void>>() })
    expect(toast.success).toHaveBeenCalledWith('created')
  })

  it('reads the joined request off a submission answer', () => {
    expect(joinedRequestId({ request: { id: 7 }, subscribed: true })).toBe(7)
    expect(joinedRequestId({ request: { id: 7 }, subscribed: false })).toBeNull()
    expect(joinedRequestId(null)).toBeNull()
  })
})
