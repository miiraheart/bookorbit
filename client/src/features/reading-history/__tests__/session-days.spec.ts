import { describe, expect, it } from 'vitest'
import type { ReadingSessionListItem } from '@bookorbit/types'
import { groupSessionsByDay, localDayKey } from '../lib/session-days'

function session(id: number, local: Date): ReadingSessionListItem {
  return { id, startedAt: local.toISOString() } as ReadingSessionListItem
}

describe('groupSessionsByDay', () => {
  it('groups newest-first sessions by the local day they began, keeping their order', () => {
    const late = session(3, new Date(2026, 6, 2, 23, 30))
    const morning = session(2, new Date(2026, 6, 2, 0, 15))
    const dayBefore = session(1, new Date(2026, 6, 1, 22, 0))

    const days = groupSessionsByDay([late, morning, dayBefore])

    expect(days.map((day) => day.key)).toEqual(['2026-07-02', '2026-07-01'])
    expect(days[0]!.sessions.map((item) => item.id)).toEqual([3, 2])
    expect(days[1]!.sessions.map((item) => item.id)).toEqual([1])
  })

  it('keys a day with zero padding', () => {
    expect(localDayKey(new Date(2023, 3, 5, 12).toISOString())).toBe('2023-04-05')
  })
})
