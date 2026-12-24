import { beforeEach, describe, expect, it } from 'vitest'
import type { DiscoverOverview, DiscoverTabPage } from '@bookorbit/types'
import { discoverPageCache, pageKey } from '../lib/discoverPageCache'

const page = (tab: string) => ({ tab, hero: [], shelves: [] }) as unknown as DiscoverTabPage

describe('Discover page cache', () => {
  beforeEach(() => discoverPageCache.clear())

  it('keeps the overview and the last four tabs this browser opened, newest kept', () => {
    discoverPageCache.saveOverview(1, { tabs: [] } as unknown as DiscoverOverview)
    for (const tab of ['all', 'fantasy', 'romance', 'horror', 'science-fiction']) discoverPageCache.savePage(1, pageKey(tab, 'all'), page(tab))
    expect(discoverPageCache.overview(1)).toEqual({ tabs: [] })
    expect(discoverPageCache.page(1, pageKey('all', 'all'))).toBeNull()
    expect(discoverPageCache.page(1, pageKey('science-fiction', 'all'))).toMatchObject({ tab: 'science-fiction' })
    expect(JSON.parse(localStorage.getItem('bookorbit.discover.pages.v2')!).pages).toHaveLength(4)
  })

  it("never shows one user's pages to another, and drops them when another user saves", () => {
    discoverPageCache.saveOverview(1, { tabs: [] } as unknown as DiscoverOverview)
    discoverPageCache.savePage(1, pageKey('all', 'all'), page('all'))
    expect(discoverPageCache.overview(2)).toBeNull()
    expect(discoverPageCache.page(2, pageKey('all', 'all'))).toBeNull()
    discoverPageCache.savePage(2, pageKey('fantasy', 'all'), page('fantasy'))
    expect(discoverPageCache.page(1, pageKey('all', 'all'))).toBeNull()
    expect(JSON.parse(localStorage.getItem('bookorbit.discover.pages.v2')!)).toMatchObject({ userId: 2, overview: null })
  })

  it('forgets everything at sign-out', () => {
    discoverPageCache.savePage(1, pageKey('all', 'all'), page('all'))
    discoverPageCache.clear()
    expect(discoverPageCache.page(1, pageKey('all', 'all'))).toBeNull()
    expect(localStorage.getItem('bookorbit.discover.pages.v2')).toBeNull()
  })
})
