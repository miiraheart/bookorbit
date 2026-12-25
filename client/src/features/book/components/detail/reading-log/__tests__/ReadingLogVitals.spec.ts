import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia } from 'pinia'
import type { BookDetail, BookReadingSessionStats } from '@bookorbit/types'
import AchievementProgressRing from '@/features/achievements/components/AchievementProgressRing.vue'

const mocks = vi.hoisted(() => ({ fetchBookProgress: vi.fn(), api: vi.fn() }))
vi.mock('@/lib/reading-progress', () => ({ fetchBookProgress: mocks.fetchBookProgress }))
vi.mock('@/lib/api', async (original) => ({ ...(await original<typeof import('@/lib/api')>()), api: mocks.api }))

import ReadingLogVitals from '../ReadingLogVitals.vue'

const book = {
  id: 7,
  title: 'A book',
  files: [
    { id: 1, format: 'epub', role: 'primary' },
    { id: 2, format: 'm4b', role: 'alternate' },
  ],
  readStatus: null,
} as unknown as BookDetail

function stats(latestEndProgress: number | null): BookReadingSessionStats {
  return {
    totalSessions: 2,
    totalSeconds: 600,
    avgDurationSeconds: 300,
    firstSessionAt: '2026-06-01T10:00:00.000Z',
    lastSessionAt: '2026-06-04T10:00:00.000Z',
    dailySummary: [],
    paceProgressDelta: 0,
    paceDurationSeconds: 0,
    progressSummary: [],
    latestEndProgress,
    bySource: [],
    longestSessionSeconds: 300,
    longestSessionAt: '2026-06-01T10:00:00.000Z',
    backtrackCount: 0,
  }
}

async function mountWith(text: number | null, audio: number | null, logged: number | null) {
  mocks.fetchBookProgress.mockResolvedValue(text === null ? [] : [{ fileId: 1, percentage: text }])
  mocks.api.mockResolvedValue(audio === null ? new Response(null, { status: 204 }) : new Response(JSON.stringify({ percentage: audio })))
  const wrapper = mount(ReadingLogVitals, { props: { book, stats: stats(logged), loading: false }, global: { plugins: [createPinia()] } })
  await flushPromises()
  return wrapper
}

const ring = (wrapper: Awaited<ReturnType<typeof mountWith>>) => wrapper.findComponent(AchievementProgressRing).props('percent')

describe('ReadingLogVitals progress ring', () => {
  beforeEach(() => vi.clearAllMocks())

  it('shows the stored place when the newest session ended further on', async () => {
    expect(ring(await mountWith(45, 45, 63.46))).toBe(45)
  })

  it('does not move when a delete makes a further session the newest one', async () => {
    const wrapper = await mountWith(30, 30, 30)
    await wrapper.setProps({ stats: stats(63.46) })
    expect(ring(wrapper)).toBe(30)
  })

  it('shows the audio place when only the audio has one', async () => {
    expect(ring(await mountWith(null, 20, 63.46))).toBe(20)
  })

  it('takes the newest session for a book that was only logged by hand', async () => {
    expect(ring(await mountWith(null, null, 80))).toBe(80)
  })
})
