import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia } from 'pinia'
import type { BookDetail, BookReadingSessionStats } from '@bookorbit/types'
import AchievementProgressRing from '@/features/achievements/components/AchievementProgressRing.vue'

type SavedPlace = { fileId: number; percentage: number; updatedAt: string | null }

const mocks = vi.hoisted(() => ({
  fetchBookProgress: vi.fn<(bookId: number) => Promise<SavedPlace[] | null>>(),
  api: vi.fn<(path: string) => Promise<Response>>(),
}))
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

const SAVED = '2026-06-10T10:00:00.000Z'

function stats(latestEndProgress: number | null, latestEndLoggedByHandAt: string | null = null): BookReadingSessionStats {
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
    latestEndLoggedByHandAt,
    bySource: [],
    longestSessionSeconds: 300,
    longestSessionAt: '2026-06-01T10:00:00.000Z',
    backtrackCount: 0,
  }
}

async function mountWith(text: number | null, audio: number | null, logged: number | null, byHandAt: string | null = null) {
  mocks.fetchBookProgress.mockResolvedValue(text === null ? [] : [{ fileId: 1, percentage: text, updatedAt: SAVED }])
  mocks.api.mockResolvedValue(
    audio === null ? new Response(null, { status: 204 }) : new Response(JSON.stringify({ percentage: audio, capturedAt: SAVED })),
  )
  const wrapper = mount(ReadingLogVitals, { props: { book, stats: stats(logged, byHandAt), loading: false }, global: { plugins: [createPinia()] } })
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

  it('takes a session logged by hand after the place was saved', async () => {
    expect(ring(await mountWith(2, null, 80, '2026-06-11T10:00:00.000Z'))).toBe(80)
  })

  it('compares a session logged by hand with the date of the audio place', async () => {
    expect(ring(await mountWith(null, 20, 80, '2026-06-09T10:00:00.000Z'))).toBe(20)
    expect(ring(await mountWith(null, 20, 80, '2026-06-11T10:00:00.000Z'))).toBe(80)
  })

  it('keeps the place saved after a session logged by hand', async () => {
    expect(ring(await mountWith(30, 30, 80, '2026-06-09T10:00:00.000Z'))).toBe(30)
  })

  it('does not take a file that was never opened for a place at the start', async () => {
    mocks.fetchBookProgress.mockResolvedValue([{ fileId: 1, percentage: 0, updatedAt: null }])
    mocks.api.mockResolvedValue(new Response(null))
    const wrapper = mount(ReadingLogVitals, { props: { book, stats: stats(80), loading: false }, global: { plugins: [createPinia()] } })
    await flushPromises()
    expect(ring(wrapper)).toBe(80)
  })

  it('shows a stored place at the very start of the book', async () => {
    expect(ring(await mountWith(0, null, 80))).toBe(0)
  })

  it('draws nothing from the log while the place is still being read', async () => {
    mocks.fetchBookProgress.mockReturnValue(new Promise(() => {}))
    mocks.api.mockReturnValue(new Promise(() => {}))
    const wrapper = mount(ReadingLogVitals, { props: { book, stats: stats(63.46), loading: false }, global: { plugins: [createPinia()] } })
    await flushPromises()
    expect(ring(wrapper)).toBe(0)
  })

  it('keeps the place it knows when reading it again fails', async () => {
    const wrapper = await mountWith(45, 45, 63.46)
    mocks.fetchBookProgress.mockRejectedValue(new Error('offline'))
    mocks.api.mockRejectedValue(new Error('offline'))
    await (wrapper.vm as unknown as { reloadProgress: () => Promise<void> }).reloadProgress()
    expect(ring(wrapper)).toBe(45)
  })
})
