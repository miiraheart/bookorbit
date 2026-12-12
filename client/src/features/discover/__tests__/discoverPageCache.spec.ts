import { beforeEach, describe, expect, it } from 'vitest'
import type { DiscoverOverview, DiscoverTabPage } from '@bookorbit/types'
import { discoverPageCache, pageKey } from '../lib/discoverPageCache'

const page = (tab: string) => ({ tab, hero: [], shelves: [] }) as unknown as DiscoverTabPage

describe('Discover page cache', () => {
  beforeEach(() => discoverPageCache.clear())

  it('keeps the overview and the last four tabs this browser opened, newest kept', () => {
    discoverPageCache.saveOverview({ tabs: [] } as unknown as DiscoverOverview)
    for (const tab of ['all', 'fantasy', 'romance', 'horror', 'science-fiction']) discoverPageCache.savePage(pageKey(tab, 'all'), page(tab))
    expect(discoverPageCache.overview()).toEqual({ tabs: [] })
    expect(discoverPageCache.page(pageKey('all', 'all'))).toBeNull()
    expect(discoverPageCache.page(pageKey('science-fiction', 'all'))).toMatchObject({ tab: 'science-fiction' })
    expect(JSON.parse(localStorage.getItem('bookorbit.discover.pages.v1')!).pages).toHaveLength(4)
  })
})
