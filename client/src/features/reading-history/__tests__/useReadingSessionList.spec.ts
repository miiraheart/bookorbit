import { beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import type { ReadingSessionListItem, ReadingSessionListPage } from '@bookorbit/types'
import type { ReadingSessionListParams } from '../api/reading-sessions.api'

const fetchSessions = vi.fn<(params: ReadingSessionListParams, offset: number, limit: number) => Promise<ReadingSessionListPage>>()
vi.mock('../api/reading-sessions.api', () => ({
  fetchReadingSessions: (params: ReadingSessionListParams, offset: number, limit: number) => fetchSessions(params, offset, limit),
}))

const { useReadingSessionList, READING_SESSION_PAGE_SIZE } = await import('../composables/useReadingSessionList')

function page(ids: number[], total: number, offset = 0): ReadingSessionListPage {
  return { items: ids.map((id) => ({ id }) as ReadingSessionListItem), offset, limit: READING_SESSION_PAGE_SIZE, total }
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
}

function setup() {
  const params = ref<ReadingSessionListParams>({ source: null, kind: null })
  const scope = effectScope()
  const list = scope.run(() => useReadingSessionList(params))!
  return { params, list, stop: () => scope.stop() }
}

describe('useReadingSessionList', () => {
  beforeEach(() => {
    fetchSessions.mockReset()
  })

  it('loads the first page, then appends the next one without repeating a session', async () => {
    fetchSessions.mockResolvedValueOnce(page([5, 4], 4)).mockResolvedValueOnce(page([4, 3, 2], 4, 2))
    const { list, stop } = setup()
    await flush()

    expect(fetchSessions).toHaveBeenCalledWith({ source: null, kind: null }, 0, READING_SESSION_PAGE_SIZE)
    expect(list.items.value.map((item) => item.id)).toEqual([5, 4])
    expect(list.hasMore.value).toBe(true)

    list.loadMore()
    await flush()

    expect(fetchSessions).toHaveBeenLastCalledWith({ source: null, kind: null }, 2, READING_SESSION_PAGE_SIZE)
    expect(list.items.value.map((item) => item.id)).toEqual([5, 4, 3, 2])
    expect(list.hasMore.value).toBe(false)
    stop()
  })

  it('starts over from the first page when a filter changes', async () => {
    fetchSessions.mockResolvedValueOnce(page([5, 4], 9)).mockResolvedValueOnce(page([7], 1))
    const { params, list, stop } = setup()
    await flush()

    params.value = { source: 'audiobookshelf', kind: 'listen' }
    await flush()

    expect(fetchSessions).toHaveBeenLastCalledWith({ source: 'audiobookshelf', kind: 'listen' }, 0, READING_SESSION_PAGE_SIZE)
    expect(list.items.value.map((item) => item.id)).toEqual([7])
    expect(list.total.value).toBe(1)
    stop()
  })

  it('reports a failed load', async () => {
    fetchSessions.mockRejectedValueOnce(new Error('down'))
    const { list, stop } = setup()
    await flush()

    expect(list.error.value).toBe(true)
    expect(list.loading.value).toBe(false)
    stop()
  })
})
