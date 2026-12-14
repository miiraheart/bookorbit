import { formatConjunctionList, formatNumber } from '@/i18n/formatters'

/**
 * Where narration stands, as the foliate overlay reports it on each `progress` event. Seconds are
 * audio seconds at 1x: `position` and `duration` inside the current chapter's own clips, `before`
 * and `after` the summed `media:duration` of the narrated chapters around it, `total` the book's
 * own `media:duration`. A figure the book does not give is null.
 */
export interface MediaOverlayClock {
  sectionIndex: number
  position: number
  duration: number
  before: number | null
  after: number | null
  total: number | null
}

/**
 * Where narration stands in listening time at the current speed: `chapter` and `book` are the time
 * left, and elapsed plus left always makes the total. Progress is the fraction listened, 0 to 1.
 */
export interface NarrationTimeLeft {
  chapter: number
  chapterElapsed: number
  chapterTotal: number
  chapterProgress: number
  book: number | null
  bookElapsed: number | null
  bookTotal: number | null
  bookProgress: number | null
}

/** Time left at the current speed. `fallbackTotal` is the length the server measured for the file. */
export function narrationTimeLeft(clock: MediaOverlayClock | null, rate: number, fallbackTotal: number | null): NarrationTimeLeft | null {
  if (!clock || !(rate > 0) || !(clock.duration > 0)) return null
  const chapterLeft = Math.min(clock.duration, Math.max(0, clock.duration - clock.position))
  const chapterElapsed = clock.duration - chapterLeft
  const total = clock.total ?? fallbackTotal
  let bookLeft: number | null = null
  if (clock.after !== null) bookLeft = chapterLeft + clock.after
  else if (total !== null && clock.before !== null) bookLeft = Math.max(chapterLeft, total - clock.before - clock.position)
  const bookElapsed = bookLeft !== null && clock.before !== null ? clock.before + chapterElapsed : null
  const fixedBookTotal = clock.before !== null && clock.after !== null ? clock.before + clock.duration + clock.after : null
  const bookTotal = fixedBookTotal ?? (bookElapsed !== null && bookLeft !== null ? bookElapsed + bookLeft : null)
  const chapterTotal = clock.duration / rate
  const chapterLeftAtRate = chapterLeft / rate
  const bookTotalAtRate = bookTotal === null ? null : bookTotal / rate
  const bookLeftAtRate = bookLeft === null ? null : bookLeft / rate
  return {
    chapter: chapterLeftAtRate,
    chapterElapsed: chapterTotal - chapterLeftAtRate,
    chapterTotal,
    chapterProgress: chapterElapsed / clock.duration,
    book: bookLeftAtRate,
    bookElapsed: bookTotalAtRate === null || bookLeftAtRate === null ? null : bookTotalAtRate - bookLeftAtRate,
    bookTotal: bookTotalAtRate,
    bookProgress: bookElapsed !== null && bookTotal ? bookElapsed / bookTotal : null,
  }
}

/**
 * The one place a time becomes whole seconds on screen. Clock values are binary fractions, so a sum
 * meant to be 600 can arrive as 600.0000000000001: settling to whole milliseconds first keeps that
 * noise from adding a second.
 */
export function wholeSecondsUp(seconds: number): number {
  return Math.max(0, Math.ceil(Math.round(seconds * 1000) / 1000))
}

/**
 * Whole seconds to show, from the one total and the time left. Both round up like
 * `formatNarrationClock`, and elapsed is what remains between them, so the three figures on screen
 * always add up.
 */
export function wholeNarrationSeconds(total: number, left: number): { elapsed: number; left: number; total: number } {
  const wholeTotal = wholeSecondsUp(total)
  const wholeLeft = Math.min(wholeTotal, wholeSecondsUp(left))
  return { elapsed: wholeTotal - wholeLeft, left: wholeLeft, total: wholeTotal }
}

const SPOKEN_UNITS = [
  { unit: 'hour', seconds: 3600 },
  { unit: 'minute', seconds: 60 },
  { unit: 'second', seconds: 1 },
] as const

/** "1 hour, 2 minutes, and 5 seconds" in the reader's language, for screen readers. */
export function formatNarrationSpoken(seconds: number): string {
  let rest = wholeSecondsUp(seconds)
  const parts: string[] = []
  for (const { unit, seconds: size } of SPOKEN_UNITS) {
    const count = Math.floor(rest / size)
    rest -= count * size
    if (count > 0) parts.push(formatNumber(count, { style: 'unit', unit, unitDisplay: 'long' }))
  }
  return parts.length ? formatConjunctionList(parts) : formatNumber(0, { style: 'unit', unit: 'second', unitDisplay: 'long' })
}

/** `1:02:05` or `4:07`, rounded up so the figure reaches 0:00 only when the audio does. */
export function formatNarrationClock(seconds: number): string {
  const whole = wholeSecondsUp(seconds)
  const h = Math.floor(whole / 3600)
  const m = Math.floor((whole % 3600) / 60)
  const s = String(whole % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}
