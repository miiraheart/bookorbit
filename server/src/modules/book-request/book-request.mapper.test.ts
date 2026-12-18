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
    ['3.5', 3.5],
    ['02', 2],
    ['3.10', 3.1],
    [null, null],
  ])('hands the stored position %j back to clients as the number %j', (stored, sent) => {
    expect(mapBookRequestRow(joined(stored), [], null, false).seriesIndex).toBe(sent);
  });
});
