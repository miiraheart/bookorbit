import { describe, expect, it } from 'vitest'
import type { BookCompletion, DiscoverRefreshStatus, JobListItem } from '@bookorbit/types'
import { activityTone, badgeText, buildActivity, dismissableIds, splitFailures } from '../activity'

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

function completion(overrides: Partial<BookCompletion> = {}): BookCompletion {
  return {
    id: 3,
    title: 'Dune',
    state: 'waiting',
    ebook: { requestId: 5, status: 'downloading', bookId: null, download: { status: 'downloading', percent: 42 } },
    audiobook: { requestId: null, status: null, bookId: 9, download: null },
    paired: false,
    readAlong: 'none',
    readAlongJobId: 'abc',
    readAlongStage: null,
    readAlongPercent: null,
    reason: null,
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  }
}

const NOW = Date.parse('2026-12-02T00:00:00.000Z')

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
  it('lists a complete once, hiding the download and read-along it started', () => {
    const entries = buildActivity(
      [job(), job({ id: 'read-along:abc', type: 'read-along', subject: { label: 'Dune', byline: null, url: '/books/9/files', image: null } })],
      [completion()],
      null,
      NOW,
    )
    expect(entries.map((entry) => entry.id)).toEqual(['completion:3'])
  })

  it('keeps jobs that belong to no open complete, running before waiting', () => {
    const entries = buildActivity(
      [
        job({ id: 'library-scan:1', type: 'library-scan', status: 'queued', subject: { label: 'Books', byline: null, url: null, image: null } }),
        job({ id: 'request-download:12', subject: { label: 'Emma', byline: null, url: '/requests/8', image: null } }),
      ],
      [completion({ state: 'ready' })],
      null,
      NOW,
    )
    expect(entries.map((entry) => entry.id)).toEqual(['request-download:12', 'library-scan:1'])
  })

  it('drops a complete the server stopped carrying on a month ago', () => {
    expect(buildActivity([], [completion({ updatedAt: '2026-10-01T00:00:00.000Z' })], null, NOW)).toEqual([])
  })

  it('shows the Discover fill only while it runs', () => {
    expect(buildActivity([], [], DISCOVER, NOW).map((entry) => entry.kind)).toEqual(['discover'])
    expect(buildActivity([], [], { ...DISCOVER, running: false }, NOW)).toEqual([])
  })
})

describe('activityTone', () => {
  it('runs while anything moves, waits while all is queued, and is idle or failed otherwise', () => {
    expect(activityTone(buildActivity([job()], [], null, NOW), 0)).toBe('running')
    expect(activityTone(buildActivity([job({ status: 'queued' })], [], null, NOW), 0)).toBe('waiting')
    expect(activityTone([], 2)).toBe('failed')
    expect(activityTone([], 0)).toBe('idle')
  })

  it('counts a complete waiting on a person as waiting, not running', () => {
    const idle = { requestId: null, status: null, bookId: 9, download: null }
    expect(activityTone(buildActivity([], [completion({ state: 'review', ebook: idle })], null, NOW), 0)).toBe('waiting')
  })

  it('counts a complete waiting on a download in progress as running', () => {
    expect(activityTone(buildActivity([], [completion()], null, NOW), 0)).toBe('running')
    expect(
      activityTone(buildActivity([], [completion({ ebook: { requestId: 5, status: 'approved', bookId: null, download: null } })], null, NOW), 0),
    ).toBe('waiting')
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
