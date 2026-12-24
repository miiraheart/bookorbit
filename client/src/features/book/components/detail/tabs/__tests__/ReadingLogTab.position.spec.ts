import { enableAutoUnmount, flushPromises, RouterLinkStub, shallowMount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import type { BookDetail, BookReadingSession } from '@bookorbit/types'

const mocks = vi.hoisted(() => ({
  api: vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(),
  push: vi.fn(),
  toast: { error: vi.fn(), warning: vi.fn(), success: vi.fn() },
  reloadProgress: vi.fn(),
}))

vi.mock('@/lib/api', () => ({ api: mocks.api }))
vi.mock('vue-router', async (original) => ({ ...(await original<typeof import('vue-router')>()), useRouter: () => ({ push: mocks.push }) }))
vi.mock('vue-sonner', () => ({ toast: mocks.toast }))
vi.mock('@/features/auth/composables/usePermissions', () => ({ usePermissions: () => ({ hasPermission: () => false }) }))

import { i18n } from '@/i18n'
import ReadingLogLedger from '../../reading-log/ReadingLogLedger.vue'
import ReadingLogTab from '../ReadingLogTab.vue'

const BOOK = { id: 6672, title: 'Livre', files: [], formatPriority: [] } as unknown as BookDetail

function makeSession(overrides: Partial<BookReadingSession>): BookReadingSession {
  return {
    id: 1289,
    bookFileId: 24522,
    startedAt: '2026-12-22T20:00:00.000Z',
    endedAt: '2026-12-22T21:00:00.000Z',
    durationSeconds: 3600,
    progressDelta: 5,
    endProgress: 63.46,
    format: 'epub',
    source: 'web',
    attemptId: null,
    ...overrides,
  }
}

const WEB = makeSession({})
const PHONE = makeSession({
  id: 1290,
  bookFileId: 24520,
  format: 'm4b',
  source: 'ios',
  endProgress: 30,
  startedAt: '2026-12-23T20:00:00.000Z',
  endedAt: '2026-12-23T21:00:00.000Z',
})
const MOVED = { fileId: 24522, format: 'epub', percentage: 63.46, moved: ['text', 'narration', 'audio'], left: [] }

function respond(body: unknown, status = 200) {
  return Promise.resolve({ ok: status < 400, status, json: async () => body } as Response)
}

/** The answers of the position routes, by the end of their address; the log itself always loads. */
function routeApi(answers: Record<string, () => Promise<Response>> = {}) {
  mocks.api.mockImplementation((url) => {
    const answer = Object.entries(answers).find(([ending]) => url.endsWith(ending))
    if (answer) return answer[1]()
    if (url.includes('/sessions?')) return respond({ items: [PHONE, WEB], total: 2, page: 1, pageSize: 25, stats: { totalSessions: 2 } })
    return respond({ items: [], total: 0, page: 1, pageSize: 50 })
  })
}

const VitalsStub = defineComponent({
  setup(_props, { expose }) {
    expose({ reloadProgress: mocks.reloadProgress })
    return () => null
  },
})

async function mountTab() {
  const wrapper = shallowMount(ReadingLogTab, {
    props: { book: BOOK },
    global: { stubs: { ReadingLogLedger: false, ReadingLogVitals: VitalsStub, RouterLink: RouterLinkStub, Button: false, Primitive: false } },
  })
  await flushPromises()
  return wrapper
}

enableAutoUnmount(afterEach)

beforeEach(() => {
  vi.clearAllMocks()
  i18n.global.locale.value = 'en'
  routeApi()
})

describe('ReadingLogTab continue from a session', () => {
  it('moves the book to the session, refreshes its progress and opens it', async () => {
    routeApi({ '/sessions/1289/continue': () => respond(MOVED) })
    const wrapper = await mountTab()

    await wrapper.find('button[data-continue-session-id="1289"]').trigger('click')
    await flushPromises()

    expect(mocks.api).toHaveBeenCalledWith('/api/v1/books/6672/sessions/1289/continue', { method: 'POST' })
    expect(wrapper.emitted('refetch')).toHaveLength(1)
    expect(mocks.reloadProgress).toHaveBeenCalledOnce()
    expect(mocks.push).toHaveBeenCalledWith({ name: 'reader', params: { bookId: 6672, fileId: 24522 }, query: { format: 'epub' } })
    expect(mocks.toast.warning).not.toHaveBeenCalled()
  })

  it('opens the player for a session of the audiobook and names the halves that stayed', async () => {
    routeApi({ '/sessions/1290/continue': () => respond({ ...MOVED, fileId: 24520, format: 'm4b', percentage: 30, left: ['text', 'narration'] }) })
    const wrapper = await mountTab()

    await wrapper.find('button[data-continue-session-id="1290"]').trigger('click')
    await flushPromises()

    expect(mocks.push).toHaveBeenCalledWith({ name: 'reader', params: { bookId: 6672, fileId: 24520 }, query: { format: 'm4b' } })
    expect(mocks.toast.warning).toHaveBeenCalledWith(expect.stringContaining('the other text copies, the read-along narration'))
  })

  it('stays on the log and says so when the book was not moved', async () => {
    routeApi({ '/sessions/1289/continue': () => respond({}, 422) })
    const wrapper = await mountTab()

    await wrapper.find('button[data-continue-session-id="1289"]').trigger('click')
    await flushPromises()

    expect(mocks.push).not.toHaveBeenCalled()
    expect(wrapper.emitted('refetch')).toBeUndefined()
    expect(mocks.toast.error).toHaveBeenCalledOnce()
    expect(wrapper.findComponent(ReadingLogLedger).props('continuingId')).toBeNull()
  })
})
