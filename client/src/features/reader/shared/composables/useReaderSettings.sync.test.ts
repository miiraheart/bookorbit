import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

const apiMock = vi.hoisted(() => vi.fn<(path: string, init?: RequestInit) => Promise<unknown>>())
vi.mock('@/lib/api', () => ({ api: apiMock }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn<() => void>(), error: vi.fn<() => void>() } }))

const auth = vi.hoisted(() => ({ user: null as { value: unknown } | null }))
vi.mock('@/features/auth/composables/useAuth', () => ({ useAuth: () => ({ user: (auth.user ??= ref(null)) }) }))

import type { EpubReaderSettings } from '@bookorbit/types'
import { useReaderDefaultSettings, useReaderSettings } from './useReaderSettings'
import {
  PENDING_SAVE_WAIT_MS,
  SAVE_DELAY_MS,
  flushReaderSettingsSaves,
  readerSettingsSaver,
  resetReaderSettingsSavers,
} from '../lib/reader-settings-saver'
import { readerSettingsStorage } from '../lib/reader-settings-storage'
import { fakeReaderServer, writes } from '../lib/__tests__/fake-reader-server'

const BOOK = 42
const BOOK_PATH = `/api/v1/reader/preferences/${BOOK}`
const epub = (settings: { effective: { value: unknown } }) => settings.effective.value as EpubReaderSettings

/** One signed-in user shared by every screen, like the real one, so a switch shows up mid-load. */
function signIn(id: number, sync: boolean) {
  auth.user ??= ref(null)
  auth.user.value = { id, settings: { syncReaderPreferences: sync } }
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  signIn(7, true)
  fakeReaderServer(apiMock, BOOK_PATH)
})

afterEach(async () => {
  fakeReaderServer(apiMock, BOOK_PATH)
  await flushReaderSettingsSaves()
  resetReaderSettingsSavers()
  vi.clearAllMocks()
  vi.useRealTimers()
})

describe('settings saved on this device before accounts had their own copy', () => {
  it('are sent up, not wiped, the first time the account turns sync on', async () => {
    localStorage.setItem(`reader:book:${BOOK}`, JSON.stringify({ fontSize: 22 }))
    localStorage.setItem('reader:default:epub', JSON.stringify({ lineHeight: 2 }))
    signIn(11, false)
    await useReaderSettings(BOOK, 'epub').load()

    signIn(11, true)
    const server = fakeReaderServer(apiMock, BOOK_PATH)
    const reader = useReaderSettings(BOOK, 'epub')
    await reader.load()
    await flushReaderSettingsSaves()
    expect(epub(reader)).toMatchObject({ fontSize: 22, lineHeight: 2 })
    expect(server.pref).toEqual({ fontSize: 22 })
    expect(server.defaults.epub).toMatchObject({ lineHeight: 2 })
  })

  it('are kept and sent up for an account that already syncs, when the server holds nothing', async () => {
    localStorage.setItem(`reader:book:${BOOK}`, JSON.stringify({ fontSize: 22 }))
    localStorage.setItem('reader:default:epub', JSON.stringify({ lineHeight: 2 }))
    signIn(12, true)
    const server = fakeReaderServer(apiMock, BOOK_PATH)
    const reader = useReaderSettings(BOOK, 'epub')
    await reader.load()
    await flushReaderSettingsSaves()
    expect(epub(reader)).toMatchObject({ fontSize: 22, lineHeight: 2 })
    expect(server.pref).toEqual({ fontSize: 22 })
    expect(server.defaults.epub).toMatchObject({ lineHeight: 2 })
  })

  it('give way to what the server holds for an account that already syncs', async () => {
    localStorage.setItem(`reader:book:${BOOK}`, JSON.stringify({ fontSize: 22 }))
    localStorage.setItem('reader:default:epub', JSON.stringify({ lineHeight: 2 }))
    signIn(13, true)
    const server = fakeReaderServer(apiMock, BOOK_PATH, { pref: { fontSize: 18 }, defaults: { epub: { lineHeight: 1.6 } } })
    const reader = useReaderSettings(BOOK, 'epub')
    await reader.load()
    await flushReaderSettingsSaves()
    expect(epub(reader)).toMatchObject({ fontSize: 18, lineHeight: 1.6 })
    expect(server.pref).toEqual({ fontSize: 18 })
    expect(server.defaults.epub).toEqual({ lineHeight: 1.6 })
    expect(writes(apiMock)).toEqual([])
  })
})

describe('a book changed while sync was off', () => {
  it('keeps those changes when the first save with sync on happens before the server could be read', async () => {
    signIn(7, false)
    const offline = useReaderSettings(BOOK, 'epub')
    await offline.load()
    offline.updateBookSettings({ themeName: 'sepia', fontSize: 20 })

    signIn(7, true)
    const server = fakeReaderServer(apiMock, BOOK_PATH, { failReads: true })
    const unreachable = useReaderSettings(BOOK, 'epub')
    await unreachable.load()
    unreachable.updateBookSettings({ lineHeight: 2 })
    await flushReaderSettingsSaves()
    expect(server.pref).toEqual({ themeName: 'sepia', fontSize: 20, lineHeight: 2 })

    server.failReads = false
    const reopened = useReaderSettings(BOOK, 'epub')
    await reopened.load()
    await flushReaderSettingsSaves()
    expect(reopened.bookDelta.value).toEqual({ themeName: 'sepia', fontSize: 20, lineHeight: 2 })
    expect(server.pref).toEqual({ themeName: 'sepia', fontSize: 20, lineHeight: 2 })
  })
})

describe('defaults changed while sync was off', () => {
  // A defaults copy holds every field, chosen or not, so before a read it sends only the change: sent whole,
  // it would overwrite what another device set. The account's copy decides at the next read.
  it('send only the change made with sync on before the server could be read, leaving what another device set', async () => {
    signIn(7, false)
    const offline = useReaderDefaultSettings<EpubReaderSettings>('epub')
    await offline.load()
    offline.update({ lineHeight: 2, fontSize: 20 })

    signIn(7, true)
    const server = fakeReaderServer(apiMock, BOOK_PATH, { failReads: true, defaults: { epub: { themeName: 'ios-owned', lineFocus: true } } })
    const unreachable = useReaderDefaultSettings<EpubReaderSettings>('epub')
    await unreachable.load()
    unreachable.update({ fontSize: 24 })
    await flushReaderSettingsSaves()
    expect(writes(apiMock).map((write) => write.body)).toEqual([{ set: { fontSize: 24 } }])

    server.failReads = false
    const reopened = useReaderDefaultSettings<EpubReaderSettings>('epub')
    await reopened.load()
    await flushReaderSettingsSaves()
    expect(server.defaults.epub).toEqual({ themeName: 'ios-owned', lineFocus: true, fontSize: 24 })
    expect(reopened.effective.value).toMatchObject({ themeName: 'ios-owned', lineFocus: true, fontSize: 24 })
  })

  it('are all sent up once a read finds the account has no defaults yet', async () => {
    signIn(7, false)
    const offline = useReaderDefaultSettings<EpubReaderSettings>('epub')
    await offline.load()
    offline.update({ lineHeight: 2, fontSize: 20 })

    signIn(7, true)
    const server = fakeReaderServer(apiMock, BOOK_PATH)
    const reopened = useReaderDefaultSettings<EpubReaderSettings>('epub')
    await reopened.load()
    await flushReaderSettingsSaves()
    expect(server.defaults.epub).toMatchObject({ lineHeight: 2, fontSize: 20 })
  })
})

describe('a change made while the server is being read', () => {
  it('is not undone by the older copy the read brings back', async () => {
    let answer!: () => void
    const server = fakeReaderServer(apiMock, BOOK_PATH, { pref: { fontSize: 18 }, holdReads: new Promise((resolve) => (answer = resolve)) })
    const reader = useReaderSettings(BOOK, 'epub')
    const loading = reader.load()
    await vi.advanceTimersByTimeAsync(0)
    reader.updateBookSettings({ fontSize: 30 })
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS)
    expect(server.pref).toEqual({ fontSize: 30 })

    answer()
    await loading
    expect(epub(reader).fontSize).toBe(30)
    expect(JSON.parse(localStorage.getItem(`reader:u7:book:${BOOK}`)!)).toEqual({ fontSize: 30 })
  })

  it('on the settings page is not cleared when the server held no defaults', async () => {
    let answer!: () => void
    fakeReaderServer(apiMock, BOOK_PATH, { holdReads: new Promise((resolve) => (answer = resolve)) })
    const page = useReaderDefaultSettings<EpubReaderSettings>('epub')
    const loading = page.load()
    await vi.advanceTimersByTimeAsync(0)
    page.update({ fontSize: 24 })
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS)

    answer()
    await loading
    expect(page.effective.value.fontSize).toBe(24)
  })
})

describe('changes left unsent for a book that is not opened again', () => {
  it('are sent when the reader starts on any book', async () => {
    const storage = readerSettingsStorage(7, true)
    apiMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const other = readerSettingsSaver(storage, '/api/v1/reader/preferences/123')
    other.patch({ fontSize: 26 })
    await other.flush()
    resetReaderSettingsSavers()

    apiMock.mockClear()
    fakeReaderServer(apiMock, BOOK_PATH)
    await useReaderSettings(BOOK, 'epub').load()
    await flushReaderSettingsSaves()
    expect(writes(apiMock)).toContainEqual({ path: '/api/v1/reader/preferences/123', method: 'PATCH', body: { set: { fontSize: 26 } } })
  })
})

describe('an earlier save that hangs', () => {
  it('does not keep the book from opening with what this device knows', async () => {
    const server = fakeReaderServer(apiMock, BOOK_PATH, { pref: { fontSize: 18 } })
    const serve = apiMock.getMockImplementation()!
    apiMock.mockImplementation((path, init) =>
      init?.method === 'PATCH'
        ? new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))))
        : serve(path, init),
    )
    const reader = useReaderSettings(BOOK, 'epub')
    await reader.load()
    reader.updateBookSettings({ fontSize: 30 })
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS)

    let opened = false
    const reopened = useReaderSettings(BOOK, 'epub')
    void reopened.load().then(() => (opened = true))
    await vi.advanceTimersByTimeAsync(PENDING_SAVE_WAIT_MS)
    expect(opened).toBe(true)
    expect(epub(reopened).fontSize).toBe(30)
    expect(server.pref).toEqual({ fontSize: 18 })
    resetReaderSettingsSavers()
  })
})

describe('another account signing in while the reader loads', () => {
  it('leaves the first account copy untouched', async () => {
    let answer!: () => void
    fakeReaderServer(apiMock, BOOK_PATH, { pref: { fontSize: 18 }, holdReads: new Promise((resolve) => (answer = resolve)) })
    const reader = useReaderSettings(BOOK, 'epub')
    const loading = reader.load()
    await vi.advanceTimersByTimeAsync(0)

    signIn(8, true)
    answer()
    await loading
    expect(localStorage.getItem(`reader:u7:book:${BOOK}`)).toBeNull()
    expect(localStorage.getItem('reader:u7:default:epub')).toBeNull()
  })

  it('on the settings page leaves the first account copy untouched', async () => {
    let answer!: () => void
    fakeReaderServer(apiMock, BOOK_PATH, { defaults: { epub: { fontSize: 26 } }, holdReads: new Promise((resolve) => (answer = resolve)) })
    const page = useReaderDefaultSettings<EpubReaderSettings>('epub')
    const loading = page.load()
    await vi.advanceTimersByTimeAsync(0)

    signIn(8, true)
    answer()
    await loading
    expect(localStorage.getItem('reader:u7:default:epub')).toBeNull()
  })
})

describe('sync turned off and on again while the reader loads', () => {
  it('does not let the abandoned read undo a change saved since', async () => {
    let answer!: () => void
    const server = fakeReaderServer(apiMock, BOOK_PATH, { pref: { fontSize: 18 }, holdReads: new Promise((resolve) => (answer = resolve)) })
    const reader = useReaderSettings(BOOK, 'epub')
    const loading = reader.load()
    await vi.advanceTimersByTimeAsync(0)

    resetReaderSettingsSavers()
    reader.updateBookSettings({ fontSize: 30 })
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS)
    expect(server.pref).toEqual({ fontSize: 30 })

    answer()
    await loading
    expect(epub(reader).fontSize).toBe(30)
    expect(JSON.parse(localStorage.getItem(`reader:u7:book:${BOOK}`)!)).toEqual({ fontSize: 30 })
  })

  it('on the settings page does not let the abandoned read undo a change saved since', async () => {
    let answer!: () => void
    fakeReaderServer(apiMock, BOOK_PATH, { defaults: { epub: { fontSize: 26 } }, holdReads: new Promise((resolve) => (answer = resolve)) })
    const page = useReaderDefaultSettings<EpubReaderSettings>('epub')
    const loading = page.load()
    await vi.advanceTimersByTimeAsync(0)

    resetReaderSettingsSavers()
    page.update({ fontSize: 24 })
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS)

    answer()
    await loading
    expect(page.effective.value.fontSize).toBe(24)
  })
})

describe('a save that ends after the reader gave up waiting for it', () => {
  it('does not let the read made meanwhile bring back the older value', async () => {
    let answerRead!: () => void
    let answerSave!: () => void
    const server = fakeReaderServer(apiMock, BOOK_PATH, { pref: { fontSize: 18 } })
    const serve = apiMock.getMockImplementation()!
    const reader = useReaderSettings(BOOK, 'epub')
    await reader.load()
    apiMock.mockImplementation((path, init) => {
      if (init?.method !== 'PATCH') return serve(path, init)
      return new Promise((resolve) => (answerSave = () => void serve(path, init).then(resolve)))
    })
    reader.updateBookSettings({ fontSize: 30 })
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS)

    server.holdReads = new Promise((resolve) => (answerRead = resolve))
    const reopened = useReaderSettings(BOOK, 'epub')
    const loading = reopened.load()
    await vi.advanceTimersByTimeAsync(PENDING_SAVE_WAIT_MS)
    answerSave()
    await vi.advanceTimersByTimeAsync(0)
    expect(server.pref).toEqual({ fontSize: 30 })

    answerRead()
    await loading
    expect(epub(reopened).fontSize).toBe(30)
    expect(JSON.parse(localStorage.getItem(`reader:u7:book:${BOOK}`)!)).toEqual({ fontSize: 30 })
  })
})

describe('another tab saving while the reader reads the server', () => {
  it('opens with what that tab saved, not the built-in settings', async () => {
    let answer!: () => void
    fakeReaderServer(apiMock, BOOK_PATH, { holdReads: new Promise((resolve) => (answer = resolve)) })
    const reader = useReaderSettings(BOOK, 'epub')
    const loading = reader.load()
    await vi.advanceTimersByTimeAsync(0)

    vi.resetModules()
    const otherTab = await import('../lib/reader-settings-saver')
    const otherStorage = (await import('../lib/reader-settings-storage')).readerSettingsStorage(7, true)
    otherStorage.write(otherStorage.bookKey(BOOK), { fontSize: 30 })
    const saver = otherTab.readerSettingsSaver(otherStorage, BOOK_PATH)
    saver.patch({ fontSize: 30 })
    await saver.flush()

    answer()
    await loading
    expect(epub(reader).fontSize).toBe(30)
    otherTab.resetReaderSettingsSavers()
  })
})

describe('a change the server would refuse, merged with others', () => {
  it('is left out of the save, so the changes merged with it still reach the server', async () => {
    signIn(7, true)
    const server = fakeReaderServer(apiMock, BOOK_PATH)
    const reader = useReaderSettings(BOOK, 'epub')
    await reader.load()
    reader.updateBookSettings({ fontSize: 20 })
    reader.updateBookSettings({ lineHeight: 'tall' } as never)
    await flushReaderSettingsSaves()
    expect(writes(apiMock).map((write) => write.body)).toEqual([{ set: { fontSize: 20 } }])
    expect(server.pref).toEqual({ fontSize: 20 })
  })
})
