import { describe, expect, it } from 'vitest'
import type { BookCompletion, DiscoverRefreshStatus, JobListItem } from '@bookorbit/types'
import { activityTone, badgeText, buildActivity } from '../activity'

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
    )
    expect(entries.map((entry) => entry.id)).toEqual(['completion:3'])
  })

  it('keeps jobs that belong to no open complete, running before waiting', () => {
    const entries = buildActivity(
      [job({ id: 'library-scan:1', type: 'library-scan', status: 'queued', subject: { label: 'Books', byline: null, url: null, image: null } }), job({ id: 'request-download:12', subject: { label: 'Emma', byline: null, url: '/requests/8', image: null } })],
      [completion({ state: 'ready' })],
      null,
    )
    expect(entries.map((entry) => entry.id)).toEqual(['request-download:12', 'library-scan:1'])
  })

  it('shows the Discover fill only while it runs', () => {
    expect(buildActivity([], [], DISCOVER).map((entry) => entry.kind)).toEqual(['discover'])
    expect(buildActivity([], [], { ...DISCOVER, running: false })).toEqual([])
  })
})

describe('activityTone', () => {
  it('runs while anything moves, waits while all is queued, and is idle or failed otherwise', () => {
    expect(activityTone(buildActivity([job()], [], null), 0)).toBe('running')
    expect(activityTone(buildActivity([job({ status: 'queued' })], [], null), 0)).toBe('waiting')
    expect(activityTone([], 2)).toBe('failed')
    expect(activityTone([], 0)).toBe('idle')
  })

  it('counts a complete waiting on a download in progress as running', () => {
    expect(activityTone(buildActivity([], [completion()], null), 0)).toBe('running')
    expect(activityTone(buildActivity([], [completion({ ebook: { requestId: 5, status: 'approved', bookId: null, download: null } })], null), 0)).toBe('waiting')
  })
})

describe('badgeText', () => {
  it('caps the count', () => {
    expect(badgeText(7)).toBe('7')
    expect(badgeText(140)).toBe('99+')
  })
})
