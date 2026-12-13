import { describe, expect, it } from 'vitest'
import { formatNarrationClock, narrationTimeLeft, type MediaOverlayClock } from './media-overlay-clock'

const clock = (patch: Partial<MediaOverlayClock> = {}): MediaOverlayClock => ({
  sectionIndex: 3,
  position: 100,
  duration: 600,
  before: 1200,
  after: 3000,
  total: 4800,
  ...patch,
})

describe('narrationTimeLeft', () => {
  it('adds the chapters still to come to what is left of this one', () => {
    expect(narrationTimeLeft(clock(), 1, null)).toEqual({ chapter: 500, book: 3500, chapterProgress: 100 / 600 })
  })

  it('follows the playback speed', () => {
    expect(narrationTimeLeft(clock(), 2, null)).toMatchObject({ chapter: 250, book: 1750 })
  })

  it('falls back to the total length when the chapters after have no length', () => {
    expect(narrationTimeLeft(clock({ after: null }), 1, null)?.book).toBe(4800 - 1200 - 100)
    expect(narrationTimeLeft(clock({ after: null, total: null }), 1, 5000)?.book).toBe(5000 - 1200 - 100)
  })

  it('gives no book figure rather than a wrong one', () => {
    expect(narrationTimeLeft(clock({ after: null, before: null }), 1, 5000)?.book).toBeNull()
    expect(narrationTimeLeft(clock({ after: null, total: null }), 1, null)?.book).toBeNull()
  })

  it('gives nothing without a clock, a speed or a chapter length', () => {
    expect(narrationTimeLeft(null, 1, null)).toBeNull()
    expect(narrationTimeLeft(clock(), 0, null)).toBeNull()
    expect(narrationTimeLeft(clock({ duration: 0 }), 1, null)).toBeNull()
  })
})

describe('formatNarrationClock', () => {
  it('shows minutes and seconds, and hours once there are any', () => {
    expect(formatNarrationClock(0)).toBe('0:00')
    expect(formatNarrationClock(246.2)).toBe('4:07')
    expect(formatNarrationClock(3725)).toBe('1:02:05')
    expect(formatNarrationClock(48712.86)).toBe('13:31:53')
  })
})
