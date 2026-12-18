import {
  DISCOVER_SHELF_KEYS,
  type DiscoverBookDetail,
  type DiscoverItem,
  type DiscoverOverview,
  type DiscoverShelfData,
  type DiscoverTabPage,
} from '@bookorbit/types'

export function discoverItem(key: string, overrides: Partial<DiscoverItem> = {}): DiscoverItem {
  return {
    key,
    goodreadsId: key,
    title: `Book ${key}`,
    authors: ['An Author'],
    rating: null,
    isbn13: null,
    coverUrl: null,
    readAt: null,
    shelves: [],
    bookIds: [],
    source: 'discover',
    firstSeenAt: '2026-12-01T00:00:00.000Z',
    isNew: false,
    request: null,
    requests: {},
    description: null,
    avgRating: null,
    ratingsCount: null,
    publishedYear: 2025,
    language: 'en',
    languages: ['en'],
    genreTabs: ['fantasy'],
    trendingRank: null,
    rank: null,
    movement: null,
    votes: null,
    award: null,
    appearances: [],
    holdings: null,
    checking: false,
    originalTitle: null,
    matched: true,
    ...overrides,
  }
}

export function overview(overrides: Partial<DiscoverOverview> = {}): DiscoverOverview {
  return {
    tabs: [
      { key: 'all', labelKey: 'discover.tabs.all', score: 0 },
      { key: 'fantasy', labelKey: 'discover.tabs.fantasy', score: 4 },
      { key: 'literary-fiction', labelKey: 'discover.tabs.literary-fiction', score: 1 },
    ],
    refreshedAt: '2026-12-10T03:40:00.000Z',
    refreshing: false,
    feeds: [],
    ...overrides,
  }
}

export function shelf(key: DiscoverShelfData['key'], overrides: Partial<DiscoverShelfData> = {}): DiscoverShelfData {
  return {
    id: key,
    key,
    shape: 'row',
    titleParams: {},
    basis: null,
    items: [],
    lists: [],
    columns: [],
    prizes: [],
    total: 0,
    comparedWith: null,
    notice: null,
    ...overrides,
  }
}

const ranked = (keys: string[]) =>
  keys.map((key, index) => discoverItem(key, { rank: index + 1, movement: index === 0 ? 'up' : index === 1 ? 'new' : 'same' }))

export function tabPage(overrides: Partial<DiscoverTabPage> = {}): DiscoverTabPage {
  const winner = (key: string, prize: string, name: string) =>
    discoverItem(key, { award: { key: prize, name, year: 2026, role: 'winner' }, description: `Blurb ${key}` })
  return {
    tab: 'all',
    lang: 'all',
    hero: [
      { reason: 'top-week', params: { rank: 1 }, item: discoverItem('2001', { description: 'A hero blurb' }) },
      { reason: 'award', params: { award: 'Booker Prize', year: 2026 }, item: discoverItem('2002') },
      { reason: 'new-release', params: {}, item: discoverItem('2003') },
    ],
    shelves: [
      shelf('top-week', {
        shape: 'ranking',
        items: ranked(['r1', 'r2', 'r3', 'r4']),
        basis: { key: 'goodreadsChart', params: { period: 'week', country: 'all' } },
        total: 50,
        comparedWith: '2026-12-03',
      }),
      shelf('award-winners', {
        shape: 'spotlight',
        items: [
          winner('w1', 'booker', 'Booker Prize'),
          winner('w2', 'hugo', 'Hugo Award'),
          winner('w3', 'booker', 'Booker Prize'),
          winner('w4', 'hugo', 'Hugo Award'),
        ],
        prizes: [
          { key: 'booker', name: 'Booker Prize' },
          { key: 'hugo', name: 'Hugo Award' },
        ],
        basis: { key: 'awards', params: {} },
        total: 4,
      }),
      shelf('public-lists', {
        shape: 'lists',
        lists: ['1', '2', '3', '4'].map((id) => ({
          id,
          title: `List ${id}`,
          bookCount: 100,
          voters: 20,
          covers: ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg'],
          tabs: ['fantasy'],
        })),
        total: 4,
      }),
      shelf('france', {
        shape: 'compact',
        columns: [
          {
            period: 'week',
            basis: { key: 'goodreadsChart', params: { period: 'week', country: 'fr' } },
            comparedWith: null,
            items: ranked(['f1', 'f2', 'f3', 'f4']),
          },
          {
            period: 'month',
            basis: { key: 'goodreadsChart', params: { period: 'month', country: 'fr' } },
            comparedWith: null,
            items: ranked(['m1', 'm2', 'm3', 'm4']),
          },
          { period: 'year', basis: { key: 'goodreadsChart', params: { period: 'year', country: 'fr' } }, comparedWith: null, items: [] },
        ],
        total: 50,
      }),
      shelf('new-releases', {
        items: [discoverItem('1001'), discoverItem('1002', { bookIds: [7], title: 'Owned Book' }), discoverItem('1003'), discoverItem('1004')],
        basis: { key: 'newReleasesMix', params: {} },
        total: 30,
      }),
    ],
    preferences: {
      order: [...DISCOVER_SHELF_KEYS],
      hidden: [],
      hiddenBooks: [],
      hiddenAuthors: [],
      hiddenLists: [],
      levels: { min: 'B1', max: 'B2', maxUnknownPerPage: null },
    },
    cards: [],
    disabledSources: [],
    levels: null,
    ...overrides,
  }
}

export function bookDetail(overrides: Partial<DiscoverBookDetail> = {}): DiscoverBookDetail {
  return {
    item: discoverItem('1001', {
      title: 'Iron Flame (The Empyrean, #2)',
      authors: ['Rebecca Yarros'],
      avgRating: 4.31,
      ratingsCount: 7800,
      appearances: [
        { shelf: 'chart', tab: 'all', rank: 3, award: null, chart: { country: 'all', period: 'week' }, list: null, dated: null },
        { shelf: 'list', tab: 'all', rank: 12, award: null, chart: null, list: { id: '50', title: 'Best Epic Fantasy' }, dated: null },
        {
          shelf: 'award',
          tab: 'fantasy',
          rank: 1,
          award: { key: 'choice:fantasy', name: 'Goodreads Choice: Fantasy', year: 2025, role: 'winner' },
          chart: null,
          list: null,
          dated: null,
        },
      ],
    }),
    candidate: {
      provider: 'goodreads',
      providerId: '1001',
      title: 'Iron Flame',
      description: '<p>The <b>second</b> book.</p><script>alert(1)</script>',
      pageCount: 623,
      genres: ['Fantasy', 'Romance'],
    } as DiscoverBookDetail['candidate'],
    detailStatus: 'fetched',
    authorId: 42,
    cards: [],
    ...overrides,
  }
}
