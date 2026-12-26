import type { BookRequestRow } from '../../db/schema';
import { mapBookRequestRow } from './book-request.mapper';
import type { BookRequestJoinedRow } from './book-request.repository';

function joined(seriesIndex: string | null): BookRequestJoinedRow {
  return {
    request: {
      id: 1,
      userId: 7,
      title: 'Threshing Day',
      authors: [],
      seriesName: 'The Empyrean',
      seriesIndex,
      status: 'pending',
      mediaKind: 'ebook',
      createdAt: new Date(0),
      updatedAt: new Date(0),
    } as unknown as BookRequestRow,
    requesterUsername: 'reader',
    requesterName: 'Reader',
    decidedByUsername: null,
    decidedByName: null,
    targetLibraryName: null,
  };
}

describe('mapBookRequestRow', () => {
  it.each([
    ['3', 3],
    ['02', 2],
    ['3.0', 3],
    ['3.5', null],
    ['3.10', null],
    ['2147483647', 2147483647],
    ['2147483648', null],
    ['99999999999999999999', null],
    [null, null],
  ])('hands the stored position %j back as written, and as the number %j where it is a whole volume', (stored, whole) => {
    expect(mapBookRequestRow(joined(stored), [], null, false)).toMatchObject({ seriesPosition: stored, seriesIndex: whole });
  });

  it('never shows which bulk item made a request', () => {
    const row = joined(null);
    row.request.bulkItemId = 12;
    expect(mapBookRequestRow(row, [], null, false)).not.toHaveProperty('bulkItemId');
  });
});
