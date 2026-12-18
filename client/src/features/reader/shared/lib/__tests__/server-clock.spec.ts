import { afterEach, describe, expect, it, vi } from 'vitest'

import { forgetServerTime, learnServerTime, serverNow } from '../server-clock'

const answer = (serverTime: number | null) =>
  ({ headers: new Headers(serverTime === null ? {} : { 'X-Server-Time': String(serverTime) }) }) as Response

afterEach(() => {
  forgetServerTime()
  vi.useRealTimers()
})

describe('the server clock seen from this device', () => {
  it('is unknown until the server answers, so changes are stamped on the device clock', () => {
    vi.useFakeTimers({ now: 5_000 })
    expect(serverNow()).toEqual({ at: 5_000, onDevice: true })
  })

  it('is this clock moved by how far the server is, measured at the middle of the round trip', () => {
    vi.useFakeTimers({ now: 10_000 })
    learnServerTime(answer(70_000), 9_000, 11_000)
    expect(serverNow()).toEqual({ at: 70_000, onDevice: false })
  })

  it('keeps the measure from the quickest answer, whose middle is closest to when the server read its clock', () => {
    vi.useFakeTimers({ now: 10_000 })
    learnServerTime(answer(70_000), 9_900, 10_100)
    learnServerTime(answer(90_000), 0, 10_000)
    expect(serverNow().at).toBe(70_000)
  })

  it('takes a newer measure, even from a slower answer, once the kept one is ten minutes old, so a corrected device clock is followed', () => {
    vi.useFakeTimers({ now: 10_000 })
    learnServerTime(answer(70_000), 9_900, 10_100)
    vi.setSystemTime(10_000 + 11 * 60_000)
    const later = 10_000 + 11 * 60_000
    learnServerTime(answer(later + 100_000), later - 1_000, later + 1_000)
    expect(serverNow().at).toBe(later + 100_000)
  })

  it('learns nothing from an answer without the server time', () => {
    learnServerTime(answer(null), 1, 2)
    expect(serverNow().onDevice).toBe(true)
  })
})
