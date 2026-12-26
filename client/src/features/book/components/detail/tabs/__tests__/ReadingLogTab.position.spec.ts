import { enableAutoUnmount, flushPromises, RouterLinkStub, shallowMount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import type { BookDetail, BookReadingSession } from '@bookorbit/types'

const mocks = vi.hoisted(() => ({
  api: vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(),
  push: vi.fn<(to: unknown) => Promise<void>>(),
  toast: {
    error: vi.fn<(message: string) => void>(),
    warning: vi.fn<(message: string) => void>(),
    success: vi.fn<(message: string) => void>(),
  },
  reloadProgress: vi.fn<() => Promise<void>>(),
}))

vi.mock('@/lib/api', () => ({ api: mocks.api }))
vi.mock('vue-router', async (original) => ({ ...(await original<typeof import('vue-router')>()), useRouter: () => ({ push: mocks.push }) }))
vi.mock('vue-sonner', () => ({ toast: mocks.toast }))
vi.mock('@/features/auth/composables/usePermissions', () => ({ usePermissions: () => ({ hasPermission: () => false }) }))

import { i18n } from '@/i18n'
import SessionDeleteDialog from '../../reading-log/SessionDeleteDialog.vue'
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
    expect(mocks.toast.success).toHaveBeenCalledWith('The book is now near 63.5%. The place is near, not exact.')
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

describe('ReadingLogTab delete a session', () => {
  const HOLDS = { holdsPosition: true, previous: { sessionId: 1289, endProgress: 63.46, endedAt: '2026-12-22T21:00:00.000Z' } }

  function plainDeletes() {
    return mocks.api.mock.calls.filter(([, init]) => init?.method === 'DELETE')
  }

  async function askToDelete(sessionId: number) {
    const wrapper = await mountTab()
    await wrapper.find(`button[data-session-id="${sessionId}"]`).trigger('click')
    await flushPromises()
    return { wrapper, dialog: wrapper.findComponent(SessionDeleteDialog) }
  }

  it('asks first, then deletes the phone session at 30 and brings the book back to 63.46', async () => {
    routeApi({ '/sessions/1290/deletion': () => respond(HOLDS), '/sessions/1290/delete-and-restore': () => respond(MOVED) })
    const { wrapper, dialog } = await askToDelete(1290)
    expect(dialog.props()).toMatchObject({ open: true, preview: HOLDS, previewFailed: false })
    expect(plainDeletes()).toHaveLength(0)

    dialog.vm.$emit('confirm', true)
    await flushPromises()

    expect(mocks.api).toHaveBeenCalledWith('/api/v1/books/6672/sessions/1290/delete-and-restore', { method: 'POST' })
    expect(plainDeletes()).toHaveLength(0)
    expect(mocks.toast.success).toHaveBeenCalledWith('Session deleted. The book is back near 63.5%. The place is near, not exact.')
    expect(wrapper.emitted('refetch')).toHaveLength(1)
    expect(dialog.props('open')).toBe(false)
  })

  it('only deletes the session when the reader keeps the position', async () => {
    routeApi({ '/sessions/1290/deletion': () => respond(HOLDS) })
    const { wrapper, dialog } = await askToDelete(1290)

    dialog.vm.$emit('confirm', false)
    await flushPromises()

    expect(plainDeletes()).toEqual([['/api/v1/books/6672/sessions/1290', { method: 'DELETE' }]])
    expect(wrapper.emitted('refetch')).toBeUndefined()
  })

  it('keeps the session and asks again when the book moved in the meantime', async () => {
    const previews = [HOLDS, { holdsPosition: false, previous: null }]
    routeApi({ '/sessions/1290/deletion': () => respond(previews.shift()), '/sessions/1290/delete-and-restore': () => respond({}, 409) })
    const { wrapper, dialog } = await askToDelete(1290)

    dialog.vm.$emit('confirm', true)
    await flushPromises()

    expect(mocks.toast.error).toHaveBeenCalledOnce()
    expect(wrapper.find('button[data-session-id="1290"]').exists()).toBe(true)
    expect(dialog.props()).toMatchObject({ open: true, busy: false, preview: { holdsPosition: false } })
  })

  it('tells the dialog when the check failed', async () => {
    routeApi({ '/sessions/1290/deletion': () => respond({}, 500) })
    const { dialog } = await askToDelete(1290)

    expect(dialog.props()).toMatchObject({ open: true, preview: null, previewFailed: true })
  })
})
