import { describe, expect, it } from 'vitest';
import type { BookRequestAvailability } from '@bookorbit/types';

import { foldAvailability, mergeRequests, toAuthorWork } from './author-works-rows';
import { contributor, hardcoverBook } from './author-works.fixtures';

function answer(overrides: Partial<BookRequestAvailability> = {}): BookRequestAvailability {
  return { ownedBookId: null, existingRequestId: null, existingRequestStatus: null, alreadySubscribed: false, ...overrides };
}

describe('foldAvailability', () => {
  it('joins every spelling and media kind of a work into one entry', () => {
    const folded = foldAvailability(
      [
        { workId: 1, mediaKind: 'ebook' },
        { workId: 1, mediaKind: 'ebook' },
        { workId: 1, mediaKind: 'audiobook' },
        { workId: 2, mediaKind: 'ebook' },
      ],
      [
        answer({ ownedBookId: 40 }),
        answer({ ownedBookId: 40, existingRequestId: 7, existingRequestStatus: 'searching' }),
        answer({ ownedBookId: 41, existingRequestId: 8, existingRequestStatus: 'pending' }),
        answer(),
      ],
    );

    expect(folded.get(1)).toEqual({
      ownedBookIds: [40, 41],
      active: { ebook: { id: 7, status: 'searching' }, audiobook: { id: 8, status: 'pending' } },
    });
    expect(folded.get(2)).toEqual({ ownedBookIds: [], active: {} });
  });
});

describe('mergeRequests', () => {
  it('keeps her own request with its self-serve flag and fills the other kind from any live request', () => {
    const merged = mergeRequests(
      { ebook: { id: 3, status: 'approved', selfServe: true } },
      { ebook: { id: 9, status: 'pending' }, audiobook: { id: 4, status: 'searching' } },
    );
    expect(merged).toEqual({ ebook: { id: 3, status: 'approved', selfServe: true }, audiobook: { id: 4, status: 'searching' } });
    expect(mergeRequests(undefined, undefined)).toEqual({});
  });
});

describe('toAuthorWork', () => {
  it('maps a Hardcover book to a row', () => {
    const book = hardcoverBook({
      id: 77,
      title: 'The Scar',
      slug: 'the-scar',
      users_count: 660,
      ratings_count: 263,
      rating: 4.0912,
      release_year: 2002,
      image: { url: 'https://assets.hardcover.app/the-scar.jpg' },
      contributions: [contributor('China Miéville'), contributor('Someone', 'Narrator'), contributor('China Miéville')],
      featured_book_series: { position: 2, series: { name: 'Bas-Lag' } },
    });

    expect(toAuthorWork(book, 'Fallback', 2016, [5, 5, 6], { ebook: { id: 1, status: 'pending' } })).toEqual({
      hardcoverId: 77,
      slug: 'the-scar',
      title: 'The Scar',
      authors: ['China Miéville'],
      coverUrl: 'https://assets.hardcover.app/the-scar.jpg',
      rating: 4.09,
      ratingCount: 263,
      readers: 660,
      year: 2002,
      seriesName: 'Bas-Lag',
      seriesPosition: 2,
      ownedBookIds: [5, 6],
      requests: { ebook: { id: 1, status: 'pending' } },
      minor: false,
    });
  });

  it('falls back to the author name, hides an unrated average and flags a barely read work', () => {
    const book = hardcoverBook({ users_count: null, ratings_count: 0, rating: 5, contributions: [], image: null, release_year: null });
    const row = toAuthorWork(book, 'Kate Brian', 77, [], {});
    expect(row.authors).toEqual(['Kate Brian']);
    expect(row.rating).toBeNull();
    expect(row.readers).toBe(0);
    expect(row.minor).toBe(true);
    expect(row.coverUrl).toBeNull();
  });
});
