import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchSeriesBooks } from '../../api/series'
import { useSeriesDetail } from '../useSeriesDetail'

vi.mock('../../api/series', () => ({ fetchSeriesBooks: vi.fn<typeof fetchSeriesBooks>() }))

describe('useSeriesDetail', () => {
  beforeEach(() => {
    vi.mocked(fetchSeriesBooks)
      .mockReset()
      .mockResolvedValue({ items: [], total: 0, page: 0, size: 50, seriesInfo: { id: 7367, name: 'The Wheel of Time' } } as never)
  })

  it('reads series order in this reader’s own order until they switch it off, and leaves other sorts alone', async () => {
    const detail = useSeriesDetail(ref(7367))

    await detail.load(true)
    detail.inReadingOrder.value = false
    await detail.load(true)
    detail.inReadingOrder.value = true
    detail.sort.value = 'title'
    await detail.load(true)

    expect(vi.mocked(fetchSeriesBooks).mock.calls.map(([, params]) => params.sort)).toEqual(['readingOrder', 'seriesIndex', 'title'])
  })
})
