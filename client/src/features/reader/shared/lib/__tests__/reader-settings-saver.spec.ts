import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const apiMock = vi.hoisted(() => vi.fn<(path: string, init?: RequestInit) => Promise<unknown>>())
vi.mock('@/lib/api', () => ({ api: apiMock }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn<() => void>(), error: vi.fn<() => void>() } }))

import { REQUEST_TIMEOUT_MS, SAVE_DELAY_MS, flushReaderSettingsSaves, readerSettingsSaver, resetReaderSettingsSavers } from '../reader-settings-saver'
import { mergePatches } from '../reader-settings-queue'
import { readerSettingsStorage } from '../reader-settings-storage'
import { readerSettingsScope } from '../reader-settings-scope'
import { json } from './fake-reader-server'

const PATH = '/api/v1/reader/preferences/5'
const DEFAULTS_PATH = '/api/v1/reader/defaults/epub'
const AT = 1_000
const failed = () => new TypeError('Failed to fetch')

function sentBodies() {
  return apiMock.mock.calls.map(([, init]) => (init?.body ? (JSON.parse(String(init.body)) as unknown) : null))
}

describe('mergePatches', () => {
  it('lets a later set of a key cancel an earlier drop of it', () => {
    expect(
      mergePatches(
        { kind: 'patch', set: { isDark: true }, unset: ['themeName'], at: AT },
        { kind: 'patch', set: { themeName: 'sepia' }, at: AT + 1 },
      ),
    ).toEqual({
      kind: 'patch',
      set: { isDark: true, themeName: 'sepia' },
      at: AT + 1,
      keyAt: { isDark: AT },
    })
  })

  it('lets a later drop of a key cancel an earlier set of it', () => {
    expect(
      mergePatches({ kind: 'patch', set: { themeName: 'sepia', fontSize: 20 }, at: AT }, { kind: 'patch', set: {}, unset: ['themeName'], at: AT }),
    ).toEqual({
      kind: 'patch',
      set: { fontSize: 20 },
      unset: ['themeName'],
      at: AT,
    })
  })

  it('keeps drops of different keys from both, once each', () => {
    expect(
      mergePatches(
        { kind: 'patch', set: {}, unset: ['themeName', 'isDark'], at: AT },
        { kind: 'patch', set: { fontSize: 18 }, unset: ['isDark'], at: AT },
      ),
    ).toEqual({ kind: 'patch', set: { fontSize: 18 }, unset: ['themeName', 'isDark'], at: AT })
  })

  it('never leaves a key in both set and unset', () => {
    const merged = mergePatches({ kind: 'patch', set: { a: 1 }, unset: ['b'], at: AT }, { kind: 'patch', set: { b: 2 }, unset: ['a'], at: AT })
    expect(merged).toEqual({ kind: 'patch', set: { b: 2 }, unset: ['a'], at: AT })
  })
})

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
})

afterEach(async () => {
  apiMock.mockResolvedValue(json({}))
  await flushReaderSettingsSaves()
  resetReaderSettingsSavers()
  vi.clearAllMocks()
  vi.useRealTimers()
})

describe('a drop that has to be sent again', () => {
  it('goes back in front, under a newer set of the same key made while it was in flight', async () => {
    const saver = readerSettingsSaver(readerSettingsStorage(3, true), PATH)
    let fail!: () => void
    apiMock.mockImplementationOnce(() => new Promise((_, reject) => (fail = () => reject(new TypeError('Failed to fetch')))))
    saver.patch({ isDark: true }, ['themeName'])
    const first = saver.flush()
    saver.patch({ themeName: 'sepia' })
    fail()
    await expect(first).resolves.toBe(false)
    expect(saver.pending()).toMatchObject([{ kind: 'patch', set: { isDark: true, themeName: 'sepia' } }])

    apiMock.mockClear()
    apiMock.mockResolvedValue(json({}))
    await expect(saver.flush()).resolves.toBe(true)
    expect(sentBodies()).toEqual([{ set: { isDark: true, themeName: 'sepia' } }])
  })

  it('goes back in front, under a newer drop of a key it set', async () => {
    const saver = readerSettingsSaver(readerSettingsStorage(5, true), PATH)
    let fail!: () => void
    apiMock.mockImplementationOnce(() => new Promise((_, reject) => (fail = () => reject(new TypeError('Failed to fetch')))))
    saver.patch({ themeName: 'sepia', fontSize: 20 })
    const first = saver.flush()
    saver.patch({}, ['themeName'])
    fail()
    await first
    expect(saver.pending()).toMatchObject([{ kind: 'patch', set: { fontSize: 20 }, unset: ['themeName'] }])
  })

  it('is kept on the device, so a reload still sends it', async () => {
    const storage = readerSettingsStorage(4, true)
    const saver = readerSettingsSaver(storage, PATH)
    apiMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    saver.patch({}, ['themeName'])
    await saver.flush()
    expect(storage.read(storage.pendingKey(PATH))).toMatchObject({ inFlight: null, queue: [{ kind: 'patch', set: {}, unset: ['themeName'] }] })
  })
})

describe('signing out', () => {
  it('never sends a change queued by the account that left, and keeps it for that account', async () => {
    const storage = readerSettingsStorage(3, true)
    const saver = readerSettingsSaver(storage, PATH)
    apiMock.mockRejectedValueOnce(failed())
    saver.patch({ fontSize: 30 })
    await saver.flush()
    resetReaderSettingsSavers()

    apiMock.mockClear()
    apiMock.mockResolvedValue(json({}))
    window.dispatchEvent(new Event('online'))
    await expect(saver.flush()).resolves.toBe(false)
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(apiMock).not.toHaveBeenCalled()
    expect(readerSettingsSaver(storage, PATH).pending()).toMatchObject([{ set: { fontSize: 30 } }])
  })

  it('drops the wait of a change that was about to be sent', async () => {
    readerSettingsSaver(readerSettingsStorage(3, true), PATH).patch({ fontSize: 30 })
    resetReaderSettingsSavers()
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS * 10)
    expect(apiMock).not.toHaveBeenCalled()
  })
})

describe('a save on its way to the server', () => {
  it('stays on the device and in what is pending until the server answers', async () => {
    const storage = readerSettingsStorage(3, true)
    const saver = readerSettingsSaver(storage, PATH)
    let answer!: () => void
    apiMock.mockImplementationOnce(() => new Promise((resolve) => (answer = () => resolve(json({})))))
    saver.patch({ fontSize: 20 })
    const sending = saver.flush()
    saver.patch({ themeName: 'sepia' })

    expect(saver.pending()).toMatchObject([{ set: { fontSize: 20 } }, { set: { themeName: 'sepia' } }])
    expect(storage.read(storage.pendingKey(PATH))).toMatchObject({ inFlight: { set: { fontSize: 20 } }, queue: [{ set: { themeName: 'sepia' } }] })
    answer()
    apiMock.mockResolvedValue(json({}))
    await sending
    expect(saver.pending()).toEqual([])
  })

  it('is sent again after the tab that was sending it closed', async () => {
    const storage = readerSettingsStorage(3, true)
    apiMock.mockImplementationOnce(() => new Promise(() => {}))
    const closed = readerSettingsSaver(storage, PATH)
    closed.patch({ fontSize: 20 })
    void closed.flush()
    await vi.advanceTimersByTimeAsync(0)
    resetReaderSettingsSavers()

    apiMock.mockResolvedValue(json({}))
    await readerSettingsSaver(storage, PATH).flush()
    expect(sentBodies()).toEqual([{ set: { fontSize: 20 } }, { set: { fontSize: 20 } }])
  })

  it('is sent so that it outlives the page when the page goes away', async () => {
    apiMock.mockResolvedValue(json({}))
    readerSettingsSaver(readerSettingsStorage(3, true), PATH).patch({ fontSize: 20 })
    window.dispatchEvent(new Event('pagehide'))
    await vi.advanceTimersByTimeAsync(0)
    expect(apiMock.mock.calls[0]?.[1]).toMatchObject({ method: 'PATCH', keepalive: true })
  })
})

describe('two tabs of one account', () => {
  it('keep each other changes that are not sent yet', async () => {
    vi.resetModules()
    const tabB = await import('../reader-settings-saver')
    const storageB = (await import('../reader-settings-storage')).readerSettingsStorage(6, true)
    const b = tabB.readerSettingsSaver(storageB, DEFAULTS_PATH)
    const a = readerSettingsSaver(readerSettingsStorage(6, true), DEFAULTS_PATH)

    apiMock.mockRejectedValueOnce(failed())
    a.patch({ readAlongRate: 1.5 })
    await a.flush()
    apiMock.mockClear()
    apiMock.mockResolvedValue(json({}))
    b.patch({ lineFocus: true })
    await b.flush()

    expect(sentBodies()).toEqual([{ set: { readAlongRate: 1.5, lineFocus: true } }])
    expect(a.pending()).toEqual([])
    tabB.resetReaderSettingsSavers()
  })
})

describe('a change left unsent', () => {
  it('is dropped once it is more than a day old', async () => {
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'))
    const saver = readerSettingsSaver(readerSettingsStorage(3, true), PATH)
    apiMock.mockRejectedValueOnce(failed())
    saver.patch({ fontSize: 20 })
    await saver.flush()

    vi.setSystemTime(new Date('2026-12-02T10:00:01Z'))
    apiMock.mockClear()
    apiMock.mockResolvedValue(json({}))
    await expect(saver.flush()).resolves.toBe(true)
    expect(apiMock).not.toHaveBeenCalled()
    expect(saver.pending()).toEqual([])
  })

  it('takes its stored copy off the device once it is dropped as too old', async () => {
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'))
    const storage = readerSettingsStorage(3, true)
    const saver = readerSettingsSaver(storage, PATH)
    apiMock.mockRejectedValueOnce(failed())
    saver.patch({ fontSize: 20 })
    await saver.flush()
    expect(localStorage.getItem(storage.pendingKey(PATH))).not.toBeNull()

    vi.setSystemTime(new Date('2026-12-02T10:00:01Z'))
    await saver.flush()
    expect(localStorage.getItem(storage.pendingKey(PATH))).toBeNull()
  })
})

describe('when the server fails for a while', () => {
  it('tries again after 5 s, 30 s, then every 2 min, and stops once saved', async () => {
    apiMock.mockResolvedValue(json({}, 503))
    const saver = readerSettingsSaver(readerSettingsStorage(3, true), PATH)
    saver.patch({ fontSize: 20 })
    await saver.flush()
    const tries = () => apiMock.mock.calls.length
    expect(tries()).toBe(1)
    await vi.advanceTimersByTimeAsync(4_999)
    expect(tries()).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(tries()).toBe(2)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(tries()).toBe(3)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(tries()).toBe(4)
    apiMock.mockResolvedValue(json({}))
    await vi.advanceTimersByTimeAsync(120_000)
    expect(tries()).toBe(5)
    expect(saver.pending()).toEqual([])
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(tries()).toBe(5)
  })

  it('waits as long as the server asks after too many requests', async () => {
    apiMock.mockResolvedValueOnce(json({}, 429, { 'Retry-After': '60' }))
    apiMock.mockResolvedValue(json({}))
    const saver = readerSettingsSaver(readerSettingsStorage(3, true), PATH)
    saver.patch({ fontSize: 20 })
    await saver.flush()
    await vi.advanceTimersByTimeAsync(59_999)
    expect(apiMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(apiMock).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['Retry-After: 0', '0'],
    ['a Retry-After date already past', 'Thu, 01 Jan 1970 00:00:00 GMT'],
  ])('never tries again sooner than the backoff on %s', async (_label, retryAfter) => {
    apiMock.mockResolvedValue(json({}, 503, { 'Retry-After': retryAfter }))
    const saver = readerSettingsSaver(readerSettingsStorage(3, true), PATH)
    saver.patch({ fontSize: 20 })
    await saver.flush()
    await vi.advanceTimersByTimeAsync(4_999)
    expect(apiMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(apiMock).toHaveBeenCalledTimes(2)
  })

  it('gives up on a request that never answers and tries again, so later saves are not stuck behind it', async () => {
    apiMock.mockImplementationOnce(
      (_path, init) =>
        new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('timed out', 'TimeoutError')))),
    )
    apiMock.mockResolvedValue(json({}))
    const saver = readerSettingsSaver(readerSettingsStorage(3, true), PATH)
    saver.patch({ fontSize: 20 })
    void saver.flush()
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 5_000)
    saver.patch({ fontSize: 30 })
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 30_000)
    expect(sentBodies().at(-1)).toEqual({ set: { fontSize: 30 } })
    expect(saver.pending()).toEqual([])
  })
})

describe('a reset made while a change is on its way', () => {
  it('goes out after that change, so the server ends reset', async () => {
    let answer!: () => void
    apiMock.mockImplementationOnce(() => new Promise((resolve) => (answer = () => resolve(json({})))))
    apiMock.mockResolvedValue(json({}))
    const saver = readerSettingsSaver(readerSettingsStorage(3, true), PATH)
    saver.patch({ fontSize: 20 })
    const sending = saver.flush()
    await vi.advanceTimersByTimeAsync(0)
    saver.remove()
    answer()
    await sending
    await saver.flush()
    expect(apiMock.mock.calls.map(([, init]) => init?.method)).toEqual(['PATCH', 'DELETE'])
    expect(saver.pending()).toEqual([])
  })

  it('still goes out when that change fails, and the failed change is not sent after it', async () => {
    let fail!: () => void
    apiMock.mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = () => reject(failed()))))
    apiMock.mockResolvedValue(json({}))
    const saver = readerSettingsSaver(readerSettingsStorage(3, true), PATH)
    saver.patch({ fontSize: 20 })
    const sending = saver.flush()
    await vi.advanceTimersByTimeAsync(0)
    saver.remove()
    fail()
    await sending
    await vi.advanceTimersByTimeAsync(5_000)
    expect(apiMock.mock.calls.map(([, init]) => init?.method)).toEqual(['PATCH', 'DELETE'])
    expect(saver.pending()).toEqual([])
  })
})

describe('a change made as a save line finishes, under a Web Lock', () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'locks')
  })

  it('is still sent, though the lock lets the line go a moment after the last request', async () => {
    let inGap: (() => void) | null = null
    // Browsers resolve a lock request from their lock task queue, after the work inside it has settled.
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: async (_name: string, work: () => Promise<boolean>) => {
          const result = await work()
          inGap?.()
          inGap = null
          await new Promise((resolve) => setTimeout(resolve, 0))
          return result
        },
      },
    })
    apiMock.mockResolvedValue(json({}))
    const saver = readerSettingsSaver(readerSettingsStorage(3, true), PATH)
    saver.patch({ fontSize: 20 })
    inGap = () => saver.patch({ fontSize: 30 })
    void saver.flush()
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 10)
    expect(sentBodies()).toEqual([{ set: { fontSize: 20 } }, { set: { fontSize: 30 } }])
    expect(saver.pending()).toEqual([])
  })
})

describe('an account change while a save waits inside the request', () => {
  it('cancels it before it can go out with the next account session, and keeps it for its own account', async () => {
    let go!: () => void
    const gate = new Promise<void>((resolve) => (go = resolve))
    const abortedWhenSent: boolean[] = []
    apiMock.mockImplementationOnce(async (_path, init) => {
      await gate
      abortedWhenSent.push(init?.signal?.aborted === true)
      if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      return json({})
    })
    const storage = readerSettingsStorage(3, true)
    const saver = readerSettingsSaver(storage, PATH)
    saver.patch({ fontSize: 30 })
    const sending = saver.flush()
    await vi.advanceTimersByTimeAsync(0)

    resetReaderSettingsSavers()
    go()
    await sending
    expect(abortedWhenSent).toEqual([true])
    expect(readerSettingsSaver(storage, PATH).pending()).toMatchObject([{ set: { fontSize: 30 } }])
  })
})

describe('when the device storage refuses to keep a change', () => {
  it('still sends it, and only says it is saved once it is', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError')
    })
    apiMock.mockRejectedValueOnce(failed())
    apiMock.mockResolvedValue(json({}))
    const saver = readerSettingsSaver(readerSettingsStorage(3, true), PATH)
    saver.patch({ fontSize: 20 })
    saver.remove()
    saver.patch({ lineHeight: 2 })
    await expect(saver.flush()).resolves.toBe(false)
    await expect(saver.flush()).resolves.toBe(true)
    setItem.mockRestore()
    expect(sentBodies().slice(1)).toEqual([null, { set: { lineHeight: 2 } }])
  })
})

describe('a change the device storage refused, left unsent', () => {
  it('is dropped once it is more than a day old, like a stored one', async () => {
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'))
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError')
    })
    const saver = readerSettingsSaver(readerSettingsStorage(3, true), PATH)
    apiMock.mockRejectedValueOnce(failed())
    saver.patch({ fontSize: 20 })
    await saver.flush()

    vi.setSystemTime(new Date('2026-12-02T10:00:01Z'))
    apiMock.mockClear()
    apiMock.mockResolvedValue(json({}))
    expect(saver.pending()).toEqual([])
    await expect(saver.flush()).resolves.toBe(true)
    setItem.mockRestore()
    expect(apiMock).not.toHaveBeenCalled()
  })
})

describe('a change one tab could not store, while another tab could', () => {
  it('reaches the server with the other tab change, neither one lost', async () => {
    vi.resetModules()
    const tabB = await import('../reader-settings-saver')
    const storageB = (await import('../reader-settings-storage')).readerSettingsStorage(6, true)
    const b = tabB.readerSettingsSaver(storageB, DEFAULTS_PATH)
    const a = readerSettingsSaver(readerSettingsStorage(6, true), DEFAULTS_PATH)
    const setItem = Storage.prototype.setItem
    let full = true
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (full) throw new DOMException('Full', 'QuotaExceededError')
      setItem.call(this, key, value)
    })
    apiMock.mockResolvedValue(json({}))

    a.patch({ fontSize: 30 })
    full = false
    b.patch({ lineHeight: 2 })
    await a.flush()
    await b.flush()
    spy.mockRestore()

    const sent = Object.assign({}, ...sentBodies().map((body) => (body as { set: object }).set)) as Record<string, unknown>
    expect(sent).toEqual({ fontSize: 30, lineHeight: 2 })
    expect(a.pending()).toEqual([])
    expect(b.pending()).toEqual([])
    tabB.resetReaderSettingsSavers()
  })

  it('is not sent twice when the storage refuses to drop it after it was saved', async () => {
    const storage = readerSettingsStorage(3, true)
    const saver = readerSettingsSaver(storage, PATH)
    saver.patch({ fontSize: 20 })
    saver.patch({ lineHeight: 2 })
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError')
    })
    apiMock.mockResolvedValue(json({}))
    saver.patch({ themeName: 'sepia' })

    await expect(saver.flush()).resolves.toBe(true)
    spy.mockRestore()
    expect(sentBodies()).toEqual([{ set: { fontSize: 20, lineHeight: 2 } }, { set: { themeName: 'sepia' } }])
    expect(saver.pending()).toEqual([])
  })
})

/** Tab B: the same modules loaded again, sharing only the device storage, like a second tab. */
async function secondTab(userId: number, path: string) {
  vi.resetModules()
  const tab = await import('../reader-settings-saver')
  const storage = (await import('../reader-settings-storage')).readerSettingsStorage(userId, true)
  return { saver: tab.readerSettingsSaver(storage, path), reset: tab.resetReaderSettingsSavers }
}

/** Refuses every write to the device storage while `full` is set. */
function fillableStorage() {
  const setItem = Storage.prototype.setItem
  const state = { full: false }
  const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
    if (state.full) throw new DOMException('Full', 'QuotaExceededError')
    setItem.call(this, key, value)
  })
  return { state, restore: () => spy.mockRestore() }
}

/** What the server holds after the sent requests, applied in order like the real one does. */
function serverAfterSends(): Record<string, unknown> {
  let row: Record<string, unknown> = {}
  for (const [, init] of apiMock.mock.calls) {
    if (init?.method === 'DELETE') row = {}
    else if (init?.body) {
      const body = JSON.parse(String(init.body)) as { set: Record<string, unknown>; unset?: string[] }
      row = Object.fromEntries(Object.entries(row).filter(([key]) => !body.unset?.includes(key)))
      Object.assign(row, body.set)
    }
  }
  return row
}

describe('an older change one tab could not store, and a newer one another tab stored', () => {
  it('ends with the newer value on the server', async () => {
    const b = await secondTab(6, DEFAULTS_PATH)
    const a = readerSettingsSaver(readerSettingsStorage(6, true), DEFAULTS_PATH)
    const storage = fillableStorage()
    apiMock.mockResolvedValue(json({}))

    vi.setSystemTime(1_000)
    storage.state.full = true
    a.patch({ fontSize: 22 })
    storage.state.full = false
    vi.setSystemTime(2_000)
    b.saver.patch({ fontSize: 26 })
    await a.flush()
    await b.saver.flush()
    storage.restore()

    expect(serverAfterSends()).toEqual({ fontSize: 26 })
    b.reset()
  })

  it('does not let an older reset wipe the newer change', async () => {
    const b = await secondTab(6, DEFAULTS_PATH)
    const a = readerSettingsSaver(readerSettingsStorage(6, true), DEFAULTS_PATH)
    const storage = fillableStorage()
    apiMock.mockResolvedValue(json({}))

    vi.setSystemTime(1_000)
    storage.state.full = true
    a.remove()
    storage.state.full = false
    vi.setSystemTime(2_000)
    b.saver.patch({ lineHeight: 2 })
    await a.flush()
    await b.saver.flush()
    storage.restore()

    expect(serverAfterSends()).toEqual({ lineHeight: 2 })
    b.reset()
  })

  it('keeps the newer held value when the other tab folded its change into an older stored one', async () => {
    const b = await secondTab(6, DEFAULTS_PATH)
    const a = readerSettingsSaver(readerSettingsStorage(6, true), DEFAULTS_PATH)
    const storage = fillableStorage()
    apiMock.mockResolvedValue(json({}))

    vi.setSystemTime(1_000)
    b.saver.patch({ fontSize: 20 })
    vi.setSystemTime(2_000)
    storage.state.full = true
    a.patch({ fontSize: 22 })
    storage.state.full = false
    vi.setSystemTime(3_000)
    b.saver.patch({ lineHeight: 2 })
    await a.flush()
    await b.saver.flush()
    storage.restore()

    expect(serverAfterSends()).toEqual({ fontSize: 22, lineHeight: 2 })
    b.reset()
  })
})

describe('a stored change sent while the storage refused to mark it on its way', () => {
  it('is not sent again when another tab folds a change into it meanwhile', async () => {
    const b = await secondTab(6, DEFAULTS_PATH)
    const a = readerSettingsSaver(readerSettingsStorage(6, true), DEFAULTS_PATH)
    const storage = fillableStorage()
    let answer!: () => void
    apiMock.mockImplementationOnce(() => new Promise((resolve) => (answer = () => resolve(json({})))))
    apiMock.mockResolvedValue(json({}))

    vi.setSystemTime(1_000)
    a.patch({ fontSize: 20 })
    storage.state.full = true
    const sending = a.flush()
    storage.state.full = false
    vi.setSystemTime(2_000)
    b.saver.patch({ lineHeight: 2 })
    answer()
    await sending
    await b.saver.flush()
    storage.restore()

    expect(sentBodies()).toEqual([{ set: { fontSize: 20 } }, { set: { lineHeight: 2 } }])
    b.reset()
  })
})

describe('a server read made while another tab saved', () => {
  it('is left unused, so it cannot bring back the value from before that save', async () => {
    const b = await secondTab(7, PATH)
    const storage = readerSettingsStorage(7, true)
    const book = readerSettingsScope<Record<string, unknown>>({
      storage,
      key: storage.bookKey(5),
      path: PATH,
      sanitize: (raw) => raw as Record<string, unknown>,
      localOnlyWins: true,
    })
    apiMock.mockResolvedValue(json({}))
    const mark = book.mark()

    // Like a real tab, B keeps its copy on the device before it queues the save.
    storage.write(storage.bookKey(5), { fontSize: 30 })
    b.saver.patch({ fontSize: 30 })
    await b.saver.flush()

    expect(book.reconcile({ fontSize: 18 }, { fontSize: 30 }, mark)).toEqual({ fontSize: 30 })
    b.reset()
  })
})

describe('a save the server refuses', () => {
  it('is dropped, and the flush says it did not save it', async () => {
    apiMock.mockResolvedValue(json({ message: 'bad' }, 400))
    const saver = readerSettingsSaver(readerSettingsStorage(3, true), PATH)
    saver.patch({ fontSize: 20 })
    await expect(saver.flush()).resolves.toBe(false)
    expect(saver.pending()).toEqual([])
  })
})
