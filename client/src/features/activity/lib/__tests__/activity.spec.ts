import { describe, expect, it } from 'vitest'
import type { DiscoverRefreshStatus, JobListItem } from '@bookorbit/types'
import { activityTone, badgeText, buildActivity, completeRequestIds, dismissableIds, splitFailures } from '../activity'

function job(overrides: Partial<JobListItem> = {}): JobListItem {
  return {
    id: 'request-download:11',
    type: 'request-download',
    kind: 'ebook',
    shape: 'job',
    status: 'running',
    reason: null,
    phase: 'downloading',
    done: null,
    total: null,
    percent: 42,
    position: null,
    subject: { label: 'Dune', byline: null, url: '/requests/5', image: null },
    requester: { id: 1, name: 'Mira' },
    cost: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    startedAt: '2026-12-01T00:00:00.000Z',
    pausedAt: null,
    finishedAt: null,
    actions: [],
    actionNote: null,
    extra: null,
    ...overrides,
  }
}

function complete(overrides: Partial<JobListItem> = {}): JobListItem {
  return job({
    id: 'book-complete:3',
    type: 'book-complete',
    kind: null,
    status: 'running',
    phase: null,
    percent: null,
    subject: { label: 'Dune', byline: null, url: '/requests/5', image: null },
    extra: { ebookRequestId: 5, audiobookRequestId: 6 },
    ...overrides,
  })
}

const DISCOVER: DiscoverRefreshStatus = {
  running: true,
  startedAt: '2026-12-01T00:00:00.000Z',
  finishedAt: null,
  requests: 4,
  feedsOk: 3,
  feedsFailed: 0,
  stopReason: null,
}

describe('buildActivity', () => {
  it('lists a complete once, hiding the downloads of the requests it named', () => {
    const entries = buildActivity(
      [job(), job({ id: 'request-download:13', subject: { label: 'Dune', byline: null, url: '/requests/6', image: null } }), complete()],
      null,
    )
    expect(entries.map((entry) => entry.id)).toEqual(['book-complete:3'])
  })

  it('keeps jobs that belong to no open complete, running before waiting', () => {
    const entries = buildActivity(
      [
        job({ id: 'library-scan:1', type: 'library-scan', status: 'queued', subject: { label: 'Books', byline: null, url: null, image: null } }),
        job({ id: 'request-download:12', subject: { label: 'Emma', byline: null, url: '/requests/8', image: null } }),
        complete(),
      ],
      null,
    )
    expect(entries.map((entry) => entry.id)).toEqual(['book-complete:3', 'request-download:12', 'library-scan:1'])
  })

  it('shows the Discover fill only while it runs', () => {
    expect(buildActivity([], DISCOVER).map((entry) => entry.kind)).toEqual(['discover'])
    expect(buildActivity([], { ...DISCOVER, running: false })).toEqual([])
  })
})

describe('completeRequestIds', () => {
  it('reads the requests an open complete names, and none from an ended one', () => {
    expect(completeRequestIds(complete())).toEqual([
      { mediaKind: 'ebook', requestId: 5 },
      { mediaKind: 'audiobook', requestId: 6 },
    ])
    expect(completeRequestIds(complete({ extra: { audiobookRequestId: 6 } }))).toEqual([{ mediaKind: 'audiobook', requestId: 6 }])
    expect(completeRequestIds(complete({ extra: null }))).toEqual([])
  })
})

describe('activityTone', () => {
  it('runs while anything moves, waits while all is queued, and is idle or failed otherwise', () => {
    expect(activityTone(buildActivity([job()], null), 0)).toBe('running')
    expect(activityTone(buildActivity([job({ status: 'queued' })], null), 0)).toBe('waiting')
    expect(activityTone(buildActivity([complete({ status: 'needs-you' })], null), 0)).toBe('waiting')
    expect(activityTone([], 2)).toBe('failed')
    expect(activityTone([], 0)).toBe('idle')
  })
})

describe('splitFailures', () => {
  it('keeps the last day apart from older failures, and offers only dismissable ones', () => {
    const now = Date.parse('2026-12-10T12:00:00Z')
    const fresh = job({ id: 'a', status: 'failed', finishedAt: '2026-12-10T02:00:00Z' })
    const old = job({ id: 'b', status: 'failed', finishedAt: '2026-12-08T02:00:00Z', actions: ['dismiss'] })
    const stuck = job({ id: 'c', status: 'failed', finishedAt: '2026-12-01T02:00:00Z' })
    const { recent, older } = splitFailures([fresh, old, stuck], now)
    expect(recent.map((item) => item.id)).toEqual(['a'])
    expect(older.map((item) => item.id)).toEqual(['b', 'c'])
    expect(dismissableIds(older)).toEqual(['b'])
  })
})

describe('badgeText', () => {
  it('caps the count', () => {
    expect(badgeText(7)).toBe('7')
    expect(badgeText(140)).toBe('99+')
  })
})
