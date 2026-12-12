import { describe, expect, it } from 'vitest'
import type { BookCompletion, JobListItem } from '@bookorbit/types'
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

function completionJob(overrides: Partial<BookCompletion> = {}, status: JobListItem['status'] = 'running'): JobListItem {
  return job({ id: 'book-complete:3', type: 'book-complete', kind: null, status, phase: 'waiting', percent: 42, subject: { label: 'Dune', byline: null, url: '/requests/5', image: null }, extra: { completion: completion(overrides) } })
}

describe('buildActivity', () => {
  it('lists a complete once, hiding the download and read-along it started', () => {
    const entries = buildActivity([
      job(),
      job({ id: 'read-along:abc', type: 'read-along', subject: { label: 'Dune', byline: null, url: '/books/9/files', image: null } }),
      completionJob(),
    ])
    expect(entries.map((entry) => [entry.kind, entry.id])).toEqual([['completion', 'book-complete:3']])
  })

  it('keeps jobs that belong to no complete, running before waiting', () => {
    const entries = buildActivity([
      job({ id: 'library-scan:1', type: 'library-scan', status: 'queued', subject: { label: 'Books', byline: null, url: null, image: null } }),
      job({ id: 'request-download:12', subject: { label: 'Emma', byline: null, url: '/requests/8', image: null } }),
    ])
    expect(entries.map((entry) => entry.id)).toEqual(['request-download:12', 'library-scan:1'])
  })

  it('shows a complete without its halves as a plain job', () => {
    const entries = buildActivity([job({ id: 'book-complete:4', type: 'book-complete', extra: null })])
    expect(entries.map((entry) => entry.kind)).toEqual(['job'])
  })
})

describe('activityTone', () => {
  it('runs while anything runs, waits while all is queued, and is idle or failed otherwise', () => {
    expect(activityTone(buildActivity([job()]), 0)).toBe('running')
    expect(activityTone(buildActivity([job({ status: 'queued' })]), 0)).toBe('waiting')
    expect(activityTone(buildActivity([completionJob({ state: 'review' }, 'queued')]), 0)).toBe('waiting')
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
