import { describe, expect, it } from 'vitest';
import type { BookRequestAvailability } from '@bookorbit/types';

import { displayTitle, foldAvailability, mergeRequests, toAuthorWork } from './author-works-rows';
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

const CONTEXT = { fallbackAuthor: 'Fallback', topReaders: 2016, language: null, foreign: false, ownedBookIds: [], requests: {} };

describe('displayTitle', () => {
  const orient = hardcoverBook({
    title: 'Murder on the Orient Express',
    local: [
      { title: 'Radiant, Tome 14', language: { code2: 'fr' } },
      { title: "Le Crime de l'Orient-Express", language: { code2: 'fr' } },
      { title: "Le crime de l'Orient Express ", language: { code2: 'fr' } },
      { title: 'Asesinato en el Orient Express', language: { code2: 'es' } },
    ],
  });

  it('shows the most common title among the editions in her language', () => {
    expect(displayTitle(orient, 'fr')).toBe("Le Crime de l'Orient-Express");
  });

  it('keeps the Hardcover title with no language, no edition in it, or when it is already in it', () => {
    expect(displayTitle(orient, null)).toBe('Murder on the Orient Express');
    expect(displayTitle(orient, 'de')).toBe('Murder on the Orient Express');
    const scar = hardcoverBook({
      title: 'The Scar',
      local: [
        { title: 'The Scar: A Bas-Lag Novel', language: { code2: 'en' } },
        { title: 'The Scar', language: { code2: 'en' } },
      ],
    });
    expect(displayTitle(scar, 'en')).toBe('The Scar');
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

    expect(toAuthorWork(book, { ...CONTEXT, ownedBookIds: [5, 5, 6], requests: { ebook: { id: 1, status: 'pending' } } })).toEqual({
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
    const row = toAuthorWork(book, { ...CONTEXT, fallbackAuthor: 'Kate Brian', topReaders: 77 });
    expect(row.authors).toEqual(['Kate Brian']);
    expect(row.rating).toBeNull();
    expect(row.readers).toBe(0);
    expect(row.minor).toBe(true);
    expect(row.coverUrl).toBeNull();
  });

  it('holds back a well read work with no edition in her language, under its title in that language when there is one', () => {
    const book = hardcoverBook({ title: 'Death on the Nile', users_count: 1495, local: [{ title: 'Mort sur le Nil', language: { code2: 'fr' } }] });
    expect(toAuthorWork(book, { ...CONTEXT, foreign: true }).minor).toBe(true);
    expect(toAuthorWork(book, { ...CONTEXT, language: 'fr' })).toMatchObject({ title: 'Mort sur le Nil', minor: false });
  });
});
