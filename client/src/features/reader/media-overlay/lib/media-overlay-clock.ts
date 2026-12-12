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

export interface NarrationTimeLeft {
  chapter: number
  book: number | null
  chapterProgress: number
}

/** Time left at the current speed. `fallbackTotal` is the length the server measured for the file. */
export function narrationTimeLeft(clock: MediaOverlayClock | null, rate: number, fallbackTotal: number | null): NarrationTimeLeft | null {
  if (!clock || !(rate > 0) || !(clock.duration > 0)) return null
  const chapterLeft = Math.max(0, clock.duration - clock.position)
  const total = clock.total ?? fallbackTotal
  let bookLeft: number | null = null
  if (clock.after !== null) bookLeft = chapterLeft + clock.after
  else if (total !== null && clock.before !== null) bookLeft = Math.max(chapterLeft, total - clock.before - clock.position)
  return {
    chapter: chapterLeft / rate,
    book: bookLeft === null ? null : bookLeft / rate,
    chapterProgress: Math.min(1, Math.max(0, clock.position / clock.duration)),
  }
}

/** `1:02:05` or `4:07`, rounded up so the figure reaches 0:00 only when the audio does. */
export function formatNarrationClock(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds))
  const h = Math.floor(whole / 3600)
  const m = Math.floor((whole % 3600) / 60)
  const s = String(whole % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}
