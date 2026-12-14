import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const apiMock = vi.hoisted(() => vi.fn<(path: string, init?: RequestInit) => Promise<unknown>>())
vi.mock('@/lib/api', () => ({ api: apiMock }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn<() => void>(), error: vi.fn<() => void>() } }))

import { flushReaderSettingsSaves, mergePatches, readerSettingsSaver } from '../reader-settings-saver'
import { readerSettingsStorage } from '../reader-settings-storage'

const PATH = '/api/v1/reader/preferences/5'

function sentBodies() {
  return apiMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)) as unknown)
}

describe('mergePatches', () => {
  it('lets a later set of a key cancel an earlier drop of it', () => {
    expect(mergePatches({ kind: 'patch', set: { isDark: true }, unset: ['themeName'] }, { kind: 'patch', set: { themeName: 'sepia' } })).toEqual({
      kind: 'patch',
      set: { isDark: true, themeName: 'sepia' },
    })
  })

  it('lets a later drop of a key cancel an earlier set of it', () => {
    expect(mergePatches({ kind: 'patch', set: { themeName: 'sepia', fontSize: 20 } }, { kind: 'patch', set: {}, unset: ['themeName'] })).toEqual({
      kind: 'patch',
      set: { fontSize: 20 },
      unset: ['themeName'],
    })
  })

  it('keeps drops of different keys from both, once each', () => {
    expect(
      mergePatches({ kind: 'patch', set: {}, unset: ['themeName', 'isDark'] }, { kind: 'patch', set: { fontSize: 18 }, unset: ['isDark'] }),
    ).toEqual({ kind: 'patch', set: { fontSize: 18 }, unset: ['themeName', 'isDark'] })
  })

  it('never leaves a key in both set and unset', () => {
    const merged = mergePatches({ kind: 'patch', set: { a: 1 }, unset: ['b'] }, { kind: 'patch', set: { b: 2 }, unset: ['a'] })
    expect(merged).toEqual({ kind: 'patch', set: { b: 2 }, unset: ['a'] })
  })
})

describe('a drop that has to be sent again', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
  })

  afterEach(async () => {
    apiMock.mockResolvedValue({ ok: true, status: 200 })
    await flushReaderSettingsSaves()
    vi.clearAllMocks()
    vi.useRealTimers()
  })

  it('goes back in front, under a newer set of the same key made while it was in flight', async () => {
    const saver = readerSettingsSaver(readerSettingsStorage(3), PATH)
    let fail!: () => void
    apiMock.mockImplementationOnce(() => new Promise((_, reject) => (fail = () => reject(new TypeError('Failed to fetch')))))
    saver.patch({ isDark: true }, ['themeName'])
    const first = saver.flush()
    saver.patch({ themeName: 'sepia' })
    fail()
    await expect(first).resolves.toBe(false)
    expect(saver.pending()).toEqual([{ kind: 'patch', set: { isDark: true, themeName: 'sepia' } }])

    apiMock.mockClear()
    apiMock.mockResolvedValue({ ok: true, status: 200 })
    await expect(saver.flush()).resolves.toBe(true)
    expect(sentBodies()).toEqual([{ set: { isDark: true, themeName: 'sepia' } }])
  })

  it('goes back in front, under a newer drop of a key it set', async () => {
    const saver = readerSettingsSaver(readerSettingsStorage(5), PATH)
    let fail!: () => void
    apiMock.mockImplementationOnce(() => new Promise((_, reject) => (fail = () => reject(new TypeError('Failed to fetch')))))
    saver.patch({ themeName: 'sepia', fontSize: 20 })
    const first = saver.flush()
    saver.patch({}, ['themeName'])
    fail()
    await first
    expect(saver.pending()).toEqual([{ kind: 'patch', set: { fontSize: 20 }, unset: ['themeName'] }])
  })

  it('is kept on the device, so a reload still sends it', async () => {
    const storage = readerSettingsStorage(4)
    const saver = readerSettingsSaver(storage, PATH)
    apiMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    saver.patch({}, ['themeName'])
    await saver.flush()
    expect(storage.read(storage.pendingKey(PATH))).toEqual([{ kind: 'patch', set: {}, unset: ['themeName'] }])
  })
})
