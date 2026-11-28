import { describe, expect, it } from 'vitest';
import { MetadataProviderKey, type MetadataCandidate } from '@bookorbit/types';

import { pickByIsbn, pickByTitle, ratingOf, sameWork, type CommunityRatingBook } from './community-rating-match';

const book: CommunityRatingBook = { id: 1, title: 'Dune (Dune #1)', authors: ['Frank Herbert'], isbns: ['9780441172719'] };

function candidate(overrides: Partial<MetadataCandidate>): MetadataCandidate {
  return {
    provider: MetadataProviderKey.HARDCOVER,
    providerId: 'dune',
    title: 'Dune',
    authors: ['Frank Herbert'],
    communityRating: 4.3,
    communityRatingCount: 9000,
    ...overrides,
  } as MetadataCandidate;
}

describe('ratingOf', () => {
  it('keeps a rating people voted for', () => {
    expect(ratingOf(candidate({}))).toMatchObject({ rating: 4.3, ratingCount: 9000, matchedTitle: 'Dune' });
  });

  it('drops a rating without votes', () => {
    expect(ratingOf(candidate({ communityRatingCount: 0 }))).toBeNull();
    expect(ratingOf(candidate({ communityRatingCount: undefined }))).toBeNull();
    expect(ratingOf(candidate({ communityRating: 0 }))).toBeNull();
    expect(ratingOf(null)).toBeNull();
  });
});

describe('sameWork', () => {
  it('matches a local title carrying its series in brackets', () => {
    expect(sameWork(book, candidate({}))).toBe(true);
  });

  it('matches a candidate carrying a subtitle', () => {
    expect(sameWork({ ...book, title: 'Sapiens' }, candidate({ title: 'Sapiens: A Brief History of Humankind', authors: ['Frank Herbert'] }))).toBe(
      true,
    );
  });

  it('rejects another book by the same author', () => {
    expect(sameWork(book, candidate({ title: 'Dune Messiah' }))).toBe(false);
  });

  it('rejects the same title by another author', () => {
    expect(sameWork(book, candidate({ authors: ['Someone Else'] }))).toBe(false);
  });
});

describe('pickByIsbn', () => {
  it('takes the record carrying the ISBN', () => {
    expect(pickByIsbn(book, [candidate({ isbn13: '978-0-441-17271-9' })])?.providerId).toBe('dune');
  });

  it('ignores a record with the ISBN that is plainly another book', () => {
    expect(pickByIsbn(book, [candidate({ isbn13: '9780441172719', title: 'Dune Box Set', authors: ['Various'] })])).toBeNull();
  });

  it('ignores a record without the ISBN', () => {
    expect(pickByIsbn(book, [candidate({ isbn13: '9780000000002' })])).toBeNull();
  });
});

describe('pickByTitle', () => {
  it('prefers the most rated record of the same work', () => {
    const picked = pickByTitle(book, [
      candidate({ providerId: 'dune-dup', communityRatingCount: 3 }),
      candidate({ providerId: 'dune', communityRatingCount: 9000 }),
      candidate({ providerId: 'messiah', title: 'Dune Messiah', communityRatingCount: 99999 }),
    ]);
    expect(picked?.providerId).toBe('dune');
  });

  it('returns nothing when no record is the same work', () => {
    expect(pickByTitle(book, [candidate({ title: 'Dune Messiah' })])).toBeNull();
  });
});
