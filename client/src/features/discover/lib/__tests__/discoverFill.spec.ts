import { describe, expect, it } from 'vitest'
import type { DiscoverFillProgress } from '@bookorbit/types'
import { newerFill } from '../discoverFill'

function fill(runId: number, startedAt: string, running: boolean): DiscoverFillProgress {
  return {
    runId,
    kind: 'nightly',
    running,
    startedAt,
    finishedAt: running ? null : startedAt,
    feedsOk: 0,
    feedsFailed: 0,
    feedsPlanned: 0,
    currentSource: null,
    doneSources: [],
    errorCode: null,
  }
}

describe('newerFill', () => {
  it('takes the newer pass, so an ended pass the admin polled never hides the one the page just loaded', () => {
    const polled = fill(3, '2026-12-18T03:30:00.000Z', false)
    const loaded = fill(4, '2026-12-19T03:30:00.000Z', true)
    expect(newerFill(polled, loaded)).toBe(loaded)
    expect(newerFill(loaded, polled)).toBe(loaded)
  })

  it('takes the admin read of the same pass, which is the fresher copy', () => {
    const polled = { ...fill(4, '2026-12-19T03:30:00.000Z', true), feedsOk: 9 }
    const loaded = fill(4, '2026-12-19T03:30:00.000Z', true)
    expect(newerFill(polled, loaded)).toBe(polled)
  })

  it('takes whichever exists', () => {
    const loaded = fill(4, '2026-12-19T03:30:00.000Z', true)
    expect(newerFill(null, loaded)).toBe(loaded)
    expect(newerFill(loaded, null)).toBe(loaded)
    expect(newerFill(null, null)).toBeNull()
  })
})
