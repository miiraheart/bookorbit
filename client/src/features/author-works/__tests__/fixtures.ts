import type { AuthorWork } from '@bookorbit/types'

export function authorWork(overrides: Partial<AuthorWork> = {}): AuthorWork {
  return {
    hardcoverId: 1,
    slug: 'the-book-of-elsewhere',
    title: 'The Book of Elsewhere',
    authors: ['Keanu Reeves', 'China Miéville'],
    coverUrl: null,
    rating: 3.24,
    ratingCount: 92,
    readers: 443,
    year: 2024,
    seriesName: null,
    seriesPosition: null,
    ownedBookIds: [],
    requests: {},
    minor: false,
    ...overrides,
  }
}
