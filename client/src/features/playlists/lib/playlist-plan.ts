import type { PlaylistItemView } from '@bookorbit/types'

export type PlanPace =
  | { state: 'none' }
  | { state: 'done' }
  | { state: 'overdue'; remaining: number; daysLate: number }
  | { state: 'running'; remaining: number; daysLeft: number; perWeek: number; minutesPerDay: number | null }

const DAY_MS = 86_400_000

/** Whole days from one calendar date to another, ignoring the time of day. */
export function daysBetween(fromIso: string, toIso: string): number {
  const from = Date.parse(`${fromIso.slice(0, 10)}T00:00:00Z`)
  const to = Date.parse(`${toIso.slice(0, 10)}T00:00:00Z`)
  return Math.round((to - from) / DAY_MS)
}

export function localToday(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

/**
 * The reading plan: what is left before the target date and the pace it asks for. Unfinished rows
 * count, wanted rows included; minutes a day only count audio, and only when every row left has audio.
 */
export function planPace(items: PlaylistItemView[], targetDate: string | null, today: string): PlanPace {
  if (!targetDate) return { state: 'none' }
  const left = items.filter((item) => !item.finished)
  if (left.length === 0) return { state: 'done' }
  const daysLeft = daysBetween(today, targetDate)
  if (daysLeft < 0) return { state: 'overdue', remaining: left.length, daysLate: -daysLeft }
  const span = Math.max(1, daysLeft)
  const allAudio = left.every((item) => item.durationSeconds !== null)
  const seconds = left.reduce((sum, item) => sum + (item.durationSeconds ?? 0), 0)
  return {
    state: 'running',
    remaining: left.length,
    daysLeft,
    perWeek: Math.round((left.length / span) * 7 * 10) / 10,
    minutesPerDay: allAudio ? Math.ceil(seconds / 60 / span) : null,
  }
}

/** Hours and minutes, for list lengths: `{ hours: 5, minutes: 20 }`. */
export function splitLength(seconds: number): { hours: number; minutes: number } {
  const minutes = Math.round(seconds / 60)
  return { hours: Math.floor(minutes / 60), minutes: minutes % 60 }
}
