import { cleanAuthors, mergeVolumeRows, seriesAuthors } from './my-series-groups';
import { seriesAuthorsOf } from './hardcover-series.mapper';

const chip = (state: string, bookId: number | null = null) => ({
  state,
  bookId,
  requestId: null,
  requestStatus: null,
  releaseDate: null,
  coveredBy: null,
});
function row(hardcoverBookId: number, fields: Record<string, unknown> = {}) {
  return {
    id: hardcoverBookId,
    position: hardcoverBookId,
    title: `Book ${hardcoverBookId}`,
    hardcoverBookId,
    read: 'unread',
    readSource: null,
    ebook: chip('out'),
    audiobook: chip('out'),
    readAlong: false,
    bookIds: [],
    watchId: null,
    ...fields,
  } as never;
}

describe('My series grouping', () => {
  it('shows two library series of one Hardcover series as one, with the copies and reads of both', () => {
    const shepherd = [row(1, { read: 'read', ebook: chip('owned', 10), bookIds: [10] }), row(2, { ebook: chip('owned', 11), bookIds: [11] })];
    const shepherdKing = [
      row(1, { audiobook: chip('owned', 20), bookIds: [20] }),
      row(2, { read: 'reading', audiobook: chip('owned', 21), bookIds: [21] }),
    ];
    const merged = mergeVolumeRows([shepherd, shepherdKing]) as unknown as {
      hardcoverBookId: number;
      read: string;
      ebook: { state: string };
      audiobook: { state: string };
      bookIds: number[];
    }[];
    expect(merged.map((entry) => [entry.hardcoverBookId, entry.read, entry.ebook.state, entry.audiobook.state, entry.bookIds])).toEqual([
      [1, 'read', 'owned', 'owned', [10, 20]],
      [2, 'reading', 'owned', 'owned', [11, 21]],
    ]);
  });

  it('cleans library author names: companies out, "Last, First" folded, each once', () => {
    expect(cleanAuthors(['Graphic Audio LLC.', 'Sarah J. Maas'])).toEqual(['Sarah J. Maas']);
    expect(cleanAuthors(['Georges Simenon', 'Simenon, Georges'])).toEqual(['Georges Simenon']);
    expect(seriesAuthors(['Robert Jordan', 'Brandon Sanderson'], ['Brandon Sanderson', 'Robert Jordan'])).toEqual([
      'Robert Jordan',
      'Brandon Sanderson',
    ]);
    expect(seriesAuthors([], ['Brandon Sanderson', 'Robert Jordan'])).toEqual(['Brandon Sanderson', 'Robert Jordan']);
  });

  it('takes the Hardcover series author as the one writing most of its main books, in series order', () => {
    const volume = (position: number, authors: string[]) => ({ kind: 'main', position, authors }) as never;
    const wot = [
      ...Array.from({ length: 11 }, (_, index) => volume(index + 1, ['Robert Jordan'])),
      ...[12, 13, 14].map((position) => volume(position, ['Robert Jordan', 'Brandon Sanderson'])),
      volume(0, ['Robert Jordan']),
    ];
    expect(seriesAuthorsOf(wot)).toEqual(['Robert Jordan', 'Brandon Sanderson']);
  });
});
