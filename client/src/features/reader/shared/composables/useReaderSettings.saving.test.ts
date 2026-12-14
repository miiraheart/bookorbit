import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

const apiMock = vi.hoisted(() => vi.fn<(path: string, init?: RequestInit) => Promise<unknown>>())
vi.mock('@/lib/api', () => ({ api: apiMock }))

const toastMock = vi.hoisted(() => ({ success: vi.fn<(message: string) => void>(), error: vi.fn<(message: string) => void>() }))
vi.mock('vue-sonner', () => ({ toast: toastMock }))

const currentUser = vi.hoisted(() => ({ value: null as unknown }))
vi.mock('@/features/auth/composables/useAuth', () => ({ useAuth: () => ({ user: ref(currentUser.value) }) }))

import type { EpubReaderSettings } from '@bookorbit/types'
import { useReaderDefaultSettings, useReaderSettings } from './useReaderSettings'
import { SAVE_DELAY_MS, flushReaderSettingsSaves } from '../lib/reader-settings-saver'

const BOOK = 42
const epub = (settings: { effective: { value: unknown } }) => settings.effective.value as EpubReaderSettings
const BOOK_PATH = `/api/v1/reader/preferences/${BOOK}`

function signIn(id: number, sync = true) {
  currentUser.value = { id, settings: { syncReaderPreferences: sync } }
}

function json(data: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => data }
}

/** A server that keeps what it is sent, like the real one: PATCH drops `unset` and merges `set`, DELETE clears. */
function serverWith(server: { pref?: Record<string, unknown> | null; defaults?: Record<string, Record<string, unknown>> }) {
  const state = { pref: server.pref ?? null, defaults: { ...server.defaults } }
  apiMock.mockImplementation(async (path, init) => {
    const body = init?.body ? (JSON.parse(String(init.body)) as { set?: Record<string, unknown>; unset?: string[] }) : {}
    const set = body.set ?? {}
    if (path === BOOK_PATH && init?.method === 'PATCH') {
      const kept = Object.fromEntries(Object.entries(state.pref ?? {}).filter(([key]) => !body.unset?.includes(key)))
      state.pref = { ...kept, ...set }
    }
    if (path === BOOK_PATH && init?.method === 'DELETE') state.pref = null
    const group = path.startsWith('/api/v1/reader/defaults/') ? path.split('/').pop()! : null
    if (group && init?.method === 'PATCH') state.defaults[group] = { ...state.defaults[group], ...set }
    if (group && init?.method === 'DELETE') delete state.defaults[group]
    if (init?.method) return json({})
    if (path === BOOK_PATH) return json({ settings: state.pref })
    if (path === '/api/v1/reader/defaults') return json(state.defaults)
    return json({}, 404)
  })
}

function writes() {
  return apiMock.mock.calls
    .filter(([, init]) => init?.method)
    .map(([path, init]) => ({ path, method: init!.method, body: init!.body ? JSON.parse(String(init!.body)) : null }))
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  signIn(7)
  serverWith({})
})

afterEach(async () => {
  serverWith({})
  await flushReaderSettingsSaves()
  vi.clearAllMocks()
  vi.useRealTimers()
})

describe('opening the reader when the server cannot be reached', () => {
  it('opens with the settings this device knows and says so once', async () => {
    const first = useReaderSettings(BOOK, 'epub')
    await first.load()
    first.updateBookSettings({ fontSize: 24 })
    await flushReaderSettingsSaves()

    apiMock.mockRejectedValue(new TypeError('Failed to fetch'))
    const offline = useReaderSettings(BOOK, 'epub')
    await expect(offline.load()).resolves.toBeUndefined()
    expect(epub(offline).fontSize).toBe(24)
    expect(toastMock.error).toHaveBeenCalledTimes(1)
    expect(toastMock.error).toHaveBeenCalledWith('Could not load your reading settings, so the ones saved on this device are used')
  })

  it('keeps a change made while saving failed, and sends it before reading the server again', async () => {
    const reader = useReaderSettings(BOOK, 'epub')
    await reader.load()
    apiMock.mockRejectedValue(new TypeError('Failed to fetch'))
    reader.updateBookSettings({ fontSize: 30 })
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS)
    expect(toastMock.error).toHaveBeenCalledWith('Could not save your reading settings to your account. They stay on this device')

    apiMock.mockClear()
    serverWith({ pref: { fontSize: 18 } })
    const reopened = useReaderSettings(BOOK, 'epub')
    await reopened.load()
    expect(writes()).toEqual([{ path: BOOK_PATH, method: 'PATCH', body: { set: { fontSize: 30 } } }])
    expect(epub(reopened).fontSize).toBe(30)
  })

  it('the settings page also loads without the server', async () => {
    apiMock.mockRejectedValue(new TypeError('Failed to fetch'))
    const page = useReaderDefaultSettings('epub')
    await expect(page.load()).resolves.toBeUndefined()
    expect(toastMock.error).toHaveBeenCalledTimes(1)
  })
})

describe('saving in order', () => {
  it('sends one request for a slider drag, with the value where it stopped', async () => {
    const reader = useReaderSettings(BOOK, 'epub')
    await reader.load()
    for (let size = 16; size <= 40; size++) reader.updateBookSettings({ fontSize: size })
    expect(writes()).toEqual([])
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS)
    expect(writes()).toEqual([{ path: BOOK_PATH, method: 'PATCH', body: { set: { fontSize: 40 } } }])
  })

  it('never has two requests in flight: later changes wait and are merged', async () => {
    const reader = useReaderSettings(BOOK, 'epub')
    await reader.load()
    let release!: () => void
    apiMock.mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve(json({})))))
    reader.updateBookSettings({ fontSize: 20 })
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS)
    reader.updateBookSettings({ fontSize: 22 })
    reader.updateBookSettings({ lineHeight: 2 })
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS * 3)
    expect(writes()).toHaveLength(1)
    release()
    await vi.advanceTimersByTimeAsync(0)
    await flushReaderSettingsSaves()
    expect(writes().map((call) => call.body)).toEqual([{ set: { fontSize: 20 } }, { set: { fontSize: 22, lineHeight: 2 } }])
  })

  it('a reset drops queued changes and is sent after the request in flight', async () => {
    const reader = useReaderSettings(BOOK, 'epub')
    await reader.load()
    reader.updateBookSettings({ fontSize: 20 })
    reader.resetBookSettings()
    await flushReaderSettingsSaves()
    expect(writes()).toEqual([{ path: BOOK_PATH, method: 'DELETE', body: null }])
  })

  it('tells the reader when the server refuses a save', async () => {
    const reader = useReaderSettings(BOOK, 'epub')
    await reader.load()
    apiMock.mockResolvedValue(json({ message: 'bad' }, 400))
    reader.updateBookSettings({ fontSize: 20 })
    await flushReaderSettingsSaves()
    expect(toastMock.error).toHaveBeenCalledTimes(1)
  })
})

describe('dropping keys from a book', () => {
  it('sends a drop and a later set of the same key as one set', async () => {
    serverWith({ pref: { themeName: 'cream', isDark: false } })
    const reader = useReaderSettings(BOOK, 'epub')
    await reader.load()
    reader.updateBookSettings({ isDark: true }, ['themeName'])
    reader.updateBookSettings({ themeName: 'sepia' })
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS)
    expect(writes()).toEqual([{ path: BOOK_PATH, method: 'PATCH', body: { set: { isDark: true, themeName: 'sepia' } } }])
  })

  it('sends a set and a later drop of the same key as one drop', async () => {
    serverWith({ pref: { themeName: 'cream' } })
    const reader = useReaderSettings(BOOK, 'epub')
    await reader.load()
    reader.updateBookSettings({ themeName: 'sepia', fontSize: 20 })
    reader.updateBookSettings({}, ['themeName'])
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS)
    expect(writes()).toEqual([{ path: BOOK_PATH, method: 'PATCH', body: { set: { fontSize: 20 }, unset: ['themeName'] } }])
    expect(reader.bookDelta.value).toEqual({ fontSize: 20 })
    expect(JSON.parse(localStorage.getItem(`reader:u7:book:${BOOK}`)!)).toEqual({ fontSize: 20 })
  })

  it('keeps a drop that could not be sent across a reload, over a server that still holds the key', async () => {
    serverWith({ pref: { themeName: 'cream', isDark: false, fontSize: 18 } })
    const reader = useReaderSettings(BOOK, 'epub')
    await reader.load()
    apiMock.mockRejectedValue(new TypeError('Failed to fetch'))
    reader.updateBookSettings({}, ['themeName', 'isDark'])
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS)

    apiMock.mockClear()
    serverWith({ pref: { themeName: 'cream', isDark: false, fontSize: 18 } })
    const reopened = useReaderSettings(BOOK, 'epub')
    await reopened.load()
    expect(writes()).toEqual([{ path: BOOK_PATH, method: 'PATCH', body: { set: {}, unset: ['themeName', 'isDark'] } }])
    expect(reopened.bookDelta.value).toEqual({ fontSize: 18 })
  })
})

describe('a reset made on another device', () => {
  it('clears this device copy of the book settings', async () => {
    serverWith({ pref: { isDark: false, themeName: 'cream' } })
    await useReaderSettings(BOOK, 'epub').load()

    serverWith({ pref: null })
    const phone = useReaderSettings(BOOK, 'epub')
    await phone.load()
    expect(phone.bookDelta.value).toBeNull()
    expect(phone.isCustomized.value).toBe(false)
    expect(localStorage.getItem(`reader:u7:book:${BOOK}`)).toBeNull()
  })

  it('clears this device copy of the defaults', async () => {
    serverWith({ defaults: { epub: { fontSize: 26 } } })
    await useReaderSettings(BOOK, 'epub').load()

    serverWith({ defaults: {} })
    const phone = useReaderSettings(BOOK, 'epub')
    await phone.load()
    expect(epub(phone).fontSize).not.toBe(26)
    expect(localStorage.getItem('reader:u7:default:epub')).toBeNull()
  })

  it('sends up settings made while sync was off instead of dropping them', async () => {
    signIn(7, false)
    const before = useReaderSettings(BOOK, 'epub')
    await before.load()
    before.updateBookSettings({ fontSize: 28 })

    signIn(7, true)
    const after = useReaderSettings(BOOK, 'epub')
    await after.load()
    await flushReaderSettingsSaves()
    expect(epub(after).fontSize).toBe(28)
    expect(writes()).toEqual([{ path: BOOK_PATH, method: 'PATCH', body: { set: { fontSize: 28 } } }])
  })
})

describe('settings kept per account on a shared browser', () => {
  it('never shows one account the settings of another', async () => {
    signIn(7, false)
    const mine = useReaderSettings(BOOK, 'epub')
    await mine.load()
    mine.updateBookSettings({ lineFocus: true, fontSize: 30 })
    mine.updateDefaultSettings({ bionicReading: true })

    signIn(8, false)
    const theirs = useReaderSettings(BOOK, 'epub')
    await theirs.load()
    expect(theirs.bookDelta.value).toBeNull()
    expect(theirs.effective.value).toMatchObject({ lineFocus: false, bionicReading: false })
  })

  it('hands the settings saved before this change to the first account that opens the reader, once', async () => {
    localStorage.setItem(`reader:book:${BOOK}`, JSON.stringify({ fontSize: 22 }))
    localStorage.setItem('reader:default:epub', JSON.stringify({ lineHeight: 2 }))
    signIn(9, false)
    const owner = useReaderSettings(BOOK, 'epub')
    await owner.load()
    expect(owner.effective.value).toMatchObject({ fontSize: 22, lineHeight: 2 })
    expect(localStorage.getItem(`reader:book:${BOOK}`)).toBeNull()
    expect(localStorage.getItem('reader:default:epub')).toBeNull()

    signIn(10, false)
    const other = useReaderSettings(BOOK, 'epub')
    await other.load()
    expect(other.bookDelta.value).toBeNull()
  })
})
