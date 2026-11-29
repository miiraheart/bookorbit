import type { ReadingSessionListItem } from '@bookorbit/types'

export interface SessionDay {
  key: string
  sessions: ReadingSessionListItem[]
}

const pad = (value: number) => String(value).padStart(2, '0')

/** The local calendar day a session began on, as `YYYY-MM-DD`. */
export function localDayKey(iso: string): string {
  const value = new Date(iso)
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`
}

/** Sessions already newest first, cut into one group per local day in the same order. */
export function groupSessionsByDay(sessions: readonly ReadingSessionListItem[]): SessionDay[] {
  const days: SessionDay[] = []
  for (const session of sessions) {
    const key = localDayKey(session.startedAt)
    const last = days[days.length - 1]
    if (last?.key === key) last.sessions.push(session)
    else days.push({ key, sessions: [session] })
  }
  return days
}
