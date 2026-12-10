import type { DiscoverItem, DiscoverOverview, DiscoverTabPage } from '@bookorbit/types'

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
    trendingRank: null,
    award: null,
    appearances: [],
    possiblyOwnedBookId: null,
    possiblyOwnedTitle: null,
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
    feeds: [{ key: 'gr:most_read:fantasy', lastAttemptAt: null, lastSuccessAt: null, lastError: 'HTTP 503', itemCount: 0 }],
    availability: { trending: { en: true, fr: false }, awards: { en: true, fr: true } },
    ...overrides,
  }
}

const booker = { key: 'booker', name: 'Booker Prize', year: 2025, role: 'winner' as const }

export function tabPage(overrides: Partial<DiscoverTabPage> = {}): DiscoverTabPage {
  return {
    tab: 'all',
    lang: 'all',
    featured: discoverItem('100', { title: 'Featured Book', description: 'A sweeping tale.', trendingRank: 1 }),
    rows: [
      {
        kind: 'trending',
        available: true,
        items: [
          discoverItem('100', { title: 'Featured Book', trendingRank: 1 }),
          discoverItem('200', { title: 'Owned Book', trendingRank: 2, bookIds: [7] }),
          discoverItem('300', { title: 'Maybe Book', trendingRank: 3, possiblyOwnedBookId: 9, possiblyOwnedTitle: 'Maybe Copy' }),
        ],
      },
      {
        kind: 'awards',
        available: true,
        items: [
          discoverItem('400', { title: 'Prize Book', award: booker, appearances: [{ shelf: 'award', tab: 'fantasy', rank: 1, award: { key: 'hugo', name: 'Hugo Award', year: 2024, role: 'winner' } }] }),
          discoverItem('500', { title: 'Nominee Book', award: { key: 'choice:fantasy', name: 'Goodreads Choice: Fantasy', year: 2025, role: 'nominee' } }),
        ],
      },
    ],
    cards: [],
    ...overrides,
  }
}
