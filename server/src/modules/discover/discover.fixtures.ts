import type { StoredDiscoverEntry, StoredDiscoverItem } from './discover.repository';

export function discoverItem(overrides: Partial<StoredDiscoverItem> = {}): StoredDiscoverItem {
  const id = overrides.id ?? 1;
  return {
    id,
    goodreadsId: String(1000 + id),
    title: `Book ${id}`,
    authors: ['Ann Author'],
    coverUrl: null,
    description: null,
    avgRating: null,
    ratingsCount: null,
    publishedYear: null,
    language: 'en',
    languages: ['en'],
    genreTabs: [],
    source: 'goodreads',
    frTitle: null,
    frCoverUrl: null,
    frIsbn13: null,
    editionLanguage: null,
    releaseDate: null,
    publisher: null,
    firstSeenAt: new Date('2026-12-01T00:00:00Z'),
    ...overrides,
  };
}

export function discoverEntry(item: Partial<StoredDiscoverItem> = {}, entry: Partial<Omit<StoredDiscoverEntry, 'item'>> = {}): StoredDiscoverEntry {
  const tab = entry.tab ?? 'fantasy';
  return {
    feedKey: `gr:most_read:${tab}`,
    shelf: 'trending',
    tab,
    rank: 1,
    awardName: null,
    awardYear: null,
    awardRole: null,
    votes: null,
    ...entry,
    item: discoverItem(item),
  };
}
