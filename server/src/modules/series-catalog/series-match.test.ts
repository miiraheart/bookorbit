import { matchBooks, pickHardcoverSeries, titleSimilarity, type MatchVolume, type MemberBook } from './series-match';

const volumes: MatchVolume[] = [
  { id: 1, position: 1, kind: 'main', title: 'Red Rising', isbn13: '9780345539786', asin: null },
  { id: 2, position: 2, kind: 'main', title: 'Golden Son', isbn13: null, asin: 'B00GU2RHRE' },
  { id: 3, position: 3, kind: 'main', title: 'Morning Star', isbn13: null, asin: null },
  { id: 4, position: 4, kind: 'main', title: 'Iron Gold', isbn13: null, asin: null },
];

function member(bookId: number, title: string, extra: Partial<MemberBook> = {}): MemberBook {
  return { bookId, title, seriesIndex: null, isbn13: null, asin: null, hardcoverSlug: null, ...extra };
}

describe('series matching', () => {
  it('links by ISBN, then ASIN, then Hardcover position, then the same title', () => {
    const decisions = matchBooks(
      [
        member(10, 'whatever', { isbn13: '9780345539786' }),
        member(11, 'Golden Son (Unabridged)', { asin: 'b00gu2rhre' }),
        member(12, 'Something else'),
        member(13, 'Iron Gold: A Novel'),
      ],
      volumes,
      new Map([[12, 3]]),
      new Set(),
    );
    expect(decisions).toEqual([
      { kind: 'link', volumeId: 1, bookId: 10, matchedBy: 'isbn13' },
      { kind: 'link', volumeId: 2, bookId: 11, matchedBy: 'asin' },
      { kind: 'link', volumeId: 3, bookId: 12, matchedBy: 'hardcover' },
      { kind: 'link', volumeId: 4, bookId: 13, matchedBy: 'title' },
    ]);
  });

  it('asks a person when only the position agrees, and leaves a stranger alone', () => {
    const decisions = matchBooks(
      [member(20, 'Morning Star Collector Box', { seriesIndex: 9 }), member(21, 'Dark Age', { seriesIndex: 5 }), member(22, 'Cooking for Two')],
      volumes,
      new Map(),
      new Set(),
    );
    expect(decisions).toEqual([{ kind: 'queue', volumeId: 3, bookId: 20, score: 0.8, reason: 'title 100% alike' }]);
  });

  it('skips books already linked', () => {
    expect(matchBooks([member(10, 'Red Rising')], volumes, new Map(), new Set([10]))).toEqual([]);
  });

  it('scores titles by shared words, ignoring accents and small words', () => {
    expect(titleSimilarity('Les Misérables', 'les miserables')).toBe(1);
    expect(titleSimilarity('The Way of Kings', 'Words of Radiance')).toBe(0);
  });

  it('takes the series most of the books belong to when its name agrees, else an exact search hit by the same author', () => {
    expect(
      pickHardcoverSeries(
        'Red Rising',
        ['Pierce Brown'],
        [
          { seriesId: 5, seriesName: 'Red Rising Saga' },
          { seriesId: 5, seriesName: 'Red Rising Saga' },
          { seriesId: 9, seriesName: 'Hugo Winners' },
        ],
        [],
      ),
    ).toBe(5);
    expect(
      pickHardcoverSeries(
        'Dune',
        ['Frank Herbert'],
        [],
        [
          { id: 1, name: 'Dune', authorName: 'Brian Herbert' },
          { id: 2, name: 'Dune', authorName: 'Frank Herbert' },
        ],
      ),
    ).toBe(2);
    expect(pickHardcoverSeries('Dune', ['Someone Else'], [], [{ id: 2, name: 'Dune', authorName: 'Frank Herbert' }])).toBeNull();
  });
});
