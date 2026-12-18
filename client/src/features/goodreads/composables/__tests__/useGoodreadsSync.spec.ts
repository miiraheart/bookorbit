import { afterEach, describe, expect, it, vi } from 'vitest'
import { computed, effectScope, ref } from 'vue'
import type { GoodreadsOverview, GoodreadsSourceSummary, GoodreadsSyncRunState } from '@bookorbit/types'

vi.mock('vue-sonner', () => ({ toast: { success: vi.fn<(message: string) => void>(), error: vi.fn<(message: string) => void>() } }))
vi.mock('@/i18n/formatters', () => ({ formatRelativeTimeFromNow: (value: string) => `at ${value}` }))
vi.mock('../../api/goodreads.api', () => ({ requestGoodreadsSync: vi.fn<() => Promise<unknown>>() }))

import { useGoodreadsSync } from '../useGoodreadsSync'

const REQUESTED = '2026-12-18T10:00:00.000Z'

function source(id: string, change: Partial<GoodreadsSourceSummary> = {}): GoodreadsSourceSummary {
  return {
    id,
    kind: id === 'me' ? 'user' : 'list',
    ref: null,
    name: id,
    own: id === 'me',
    addedAt: REQUESTED,
    lastSyncedAt: null,
    previousSyncedAt: null,
    lastError: null,
    lastErrorCode: null,
    syncEngine: id === 'me' ? 'script' : 'app',
    total: 0,
    newCount: 0,
    shelves: [],
    ...change,
  }
}

function run(change: Partial<GoodreadsSyncRunState>): GoodreadsSyncRunState {
  return { id: 1, status: 'running', sourcesDone: 1, sourcesTotal: 3, sourcesFailed: 0, retryAt: null, errorCode: null, finishedAt: null, ...change }
}

function setup(overview: GoodreadsOverview) {
  const state = ref<GoodreadsOverview | null>(overview)
  const sources = computed(() => state.value?.sources ?? [])
  const gt = (key: string, params: Record<string, unknown> = {}) => `${key}${Object.keys(params).length ? JSON.stringify(params) : ''}`
  const scope = effectScope()
  const loadOverview = vi.fn<() => Promise<void>>(() => Promise.resolve())
  const sync = scope.run(() => useGoodreadsSync({ overview: state, sources, gt, loadOverview, loadRows: vi.fn<(append?: boolean) => Promise<void>>() }))!
  return { sync, scope, loadOverview }
}

function overview(change: Partial<GoodreadsOverview>): GoodreadsOverview {
  return { lastSyncedAt: null, syncRequestedAt: null, total: 0, sources: [source('me', { lastSyncedAt: REQUESTED })], run: null, ...change }
}

describe('useGoodreadsSync', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows an app pass in progress, spinning, with its lists done', () => {
    const { sync, scope } = setup(overview({ run: run({ status: 'running' }) }))
    expect(sync.syncPending.value).toBe('syncRunning{"done":1,"total":3}')
    expect(sync.syncSpinning.value).toBe(true)
    scope.stop()
  })

  it('shows a paused pass with when it tries again, without spinning', () => {
    const { sync, scope } = setup(overview({ run: run({ status: 'paused', retryAt: '2026-12-18T16:00:00.000Z' }) }))
    expect(sync.syncPending.value).toBe('syncPaused{"time":"at 2026-12-18T16:00:00.000Z"}')
    expect(sync.syncSpinning.value).toBe(false)
    scope.stop()
  })

  it('keeps Sync now usable while paused and looks again only a minute after the retry time, not every 10 s', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-18T12:00:00.000Z'))
    const { sync, scope, loadOverview } = setup(overview({ run: run({ status: 'paused', retryAt: '2026-12-18T13:00:00.000Z' }) }))
    expect(sync.syncSpinning.value).toBe(false)
    vi.advanceTimersByTime(30 * 60_000)
    expect(loadOverview).not.toHaveBeenCalled()
    vi.advanceTimersByTime(31 * 60_000)
    expect(loadOverview).toHaveBeenCalledTimes(1)
    scope.stop()
  })

  it('waits for the script by her own shelves only: a followed list read since does not answer the request', () => {
    const later = '2026-12-18T11:00:00.000Z'
    const waiting = setup(
      overview({
        syncRequestedAt: REQUESTED,
        lastSyncedAt: later,
        sources: [source('me', { lastSyncedAt: '2026-12-18T09:00:00.000Z' }), source('list-1', { lastSyncedAt: later })],
        run: run({ status: 'completed' }),
      }),
    )
    expect(waiting.sync.syncPending.value).toBe(`syncPending{"time":"at ${REQUESTED}"}`)
    waiting.scope.stop()

    const answered = setup(overview({ syncRequestedAt: REQUESTED, sources: [source('me', { lastSyncedAt: later })], run: run({ status: 'completed' }) }))
    expect(answered.sync.syncPending.value).toBeNull()
    expect(answered.sync.syncSpinning.value).toBe(false)
    answered.scope.stop()
  })

  it('words the app’s source errors, and shows the script’s own message as written', () => {
    const { sync, scope } = setup(overview({}))
    expect(sync.sourceErrorText(source('list-1', { lastError: 'not_found', lastErrorCode: 'not_found' }))).toBe('sourceError{"error":"sourceErrors.not_found"}')
    expect(sync.sourceErrorText(source('me', { lastError: 'HTTP 503' }))).toBe('sourceError{"error":"HTTP 503"}')
    expect(sync.sourceErrorText(source('list-2'))).toBeNull()
    scope.stop()
  })
})
