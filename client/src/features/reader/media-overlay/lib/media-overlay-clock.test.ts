import { describe, expect, it } from 'vitest'
import { formatNarrationClock, formatNarrationSpoken, narrationTimeLeft, wholeNarrationSeconds, type MediaOverlayClock } from './media-overlay-clock'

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
    expect(narrationTimeLeft(clock(), 1, null)).toEqual({
      chapter: 500,
      chapterElapsed: 100,
      chapterTotal: 600,
      chapterProgress: 100 / 600,
      book: 3500,
      bookElapsed: 1300,
      bookTotal: 4800,
      bookProgress: 1300 / 4800,
    })
  })

  it('follows the playback speed', () => {
    expect(narrationTimeLeft(clock(), 2, null)).toMatchObject({ chapter: 250, book: 1750 })
  })

  it('gives elapsed and total in listening time at the current speed, so elapsed and left make the total', () => {
    expect(narrationTimeLeft(clock(), 2, null)).toEqual({
      chapter: 250,
      chapterElapsed: 50,
      chapterTotal: 300,
      chapterProgress: 100 / 600,
      book: 1750,
      bookElapsed: 650,
      bookTotal: 2400,
      bookProgress: 1300 / 4800,
    })
  })

  it('sums the chapters for the book total even when the book states another length', () => {
    const left = narrationTimeLeft(clock({ total: 9999 }), 1, null)
    expect(left).toMatchObject({ book: 3500, bookElapsed: 1300, bookTotal: 4800 })
  })

  it('places the book from the total length when the chapters after have no length', () => {
    expect(narrationTimeLeft(clock({ after: null }), 1, null)).toMatchObject({
      book: 3500,
      bookElapsed: 1300,
      bookTotal: 4800,
      bookProgress: 1300 / 4800,
    })
  })

  it('knows the book time left without knowing how far in the book when the chapters before have no length', () => {
    expect(narrationTimeLeft(clock({ before: null }), 1, 5000)).toMatchObject({
      chapter: 500,
      chapterElapsed: 100,
      chapterTotal: 600,
      book: 3500,
      bookElapsed: null,
      bookTotal: null,
      bookProgress: null,
    })
  })

  it('gives no book position when the book length is unknown', () => {
    expect(narrationTimeLeft(clock({ after: null, before: null, total: null }), 1, null)).toEqual({
      chapter: 500,
      chapterElapsed: 100,
      chapterTotal: 600,
      chapterProgress: 100 / 600,
      book: null,
      bookElapsed: null,
      bookTotal: null,
      bookProgress: null,
    })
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

describe('book total from the chapter boundaries', () => {
  it('keeps the same book total wherever narration is in the chapter', () => {
    const at = (position: number) => narrationTimeLeft({ sectionIndex: 0, position, duration: 60.1, before: 0, after: 2999.9, total: null }, 1, null)!
    for (const position of [0, 0.106, 30, 60.1]) {
      const left = at(position)
      expect(left.bookTotal).toBe(3060)
      expect(wholeNarrationSeconds(left.bookTotal!, left.book!).total).toBe(3060)
    }
  })
})

describe('figures shown never depend on float noise', () => {
  const shown = (clock: MediaOverlayClock, rate: number) => {
    const left = narrationTimeLeft(clock, rate, null)!
    const book = wholeNarrationSeconds(left.bookTotal!, left.book!)
    return { book, text: formatNarrationClock(book.total), left: formatNarrationClock(left.book!) }
  }

  it('shows the reported totals as whole minutes', () => {
    expect(shown({ sectionIndex: 0, position: 0, duration: 348.81, before: 243.36, after: 7.83, total: null }, 1).text).toBe('10:00')
    expect(shown({ sectionIndex: 0, position: 0.106, duration: 60.1, before: 0, after: 2999.9, total: null }, 1).text).toBe('51:00')
  })

  it('shows the exact total, wherever narration is, when the book lasts whole seconds at the speed', () => {
    let seed = 7
    const next = (max: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed % max
    }
    for (let run = 0; run < 40000; run++) {
      const speed = 25 * (2 + next(11))
      const centiseconds = (1 + next(20000)) * speed
      const duration = 1 + next(centiseconds - 1)
      const before = next(centiseconds - duration + 1)
      const after = centiseconds - duration - before
      const position = next(duration + 1)
      const clock = { sectionIndex: 0, position: position / 100, duration: duration / 100, before: before / 100, after: after / 100, total: null }
      const result = shown(clock, speed / 100)
      const expected = Math.ceil((before + duration + after) / speed)
      expect(result.book.total).toBe(expected)
      expect(result.book.elapsed + result.book.left).toBe(result.book.total)
      expect(result.left).toBe(formatNarrationClock(result.book.left))
    }
  })
})

describe('wholeNarrationSeconds', () => {
  it('rounds so the shown elapsed and left always add up to the shown total', () => {
    expect(wholeNarrationSeconds(153.75, 123.5)).toEqual({ elapsed: 30, left: 124, total: 154 })
    expect(wholeNarrationSeconds(600, 600)).toEqual({ elapsed: 0, left: 600, total: 600 })
    expect(wholeNarrationSeconds(600, 0)).toEqual({ elapsed: 600, left: 0, total: 600 })
    expect(wholeNarrationSeconds(800, 800.0000000000001)).toEqual({ elapsed: 0, left: 800, total: 800 })
  })
})

describe('formatNarrationSpoken', () => {
  it('says a length in words for screen readers', () => {
    expect(formatNarrationSpoken(0)).toBe('0 seconds')
    expect(formatNarrationSpoken(60)).toBe('1 minute')
    expect(formatNarrationSpoken(247)).toBe('4 minutes and 7 seconds')
    expect(formatNarrationSpoken(3725)).toBe('1 hour, 2 minutes, and 5 seconds')
  })
})
