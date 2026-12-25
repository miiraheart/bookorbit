import { Permission, type BookRequestAvailability, type BookRequestAvailabilityQuery, type SeriesCatalogEntryView } from '@bookorbit/types';

import { SeriesSlotRequestsService } from './series-slot-requests.service';

const entry = (id: number, extra: Partial<SeriesCatalogEntryView> = {}): SeriesCatalogEntryView => ({
  id,
  providerBookId: String(id),
  slug: `book-${id}`,
  title: `Book ${id}`,
  authors: ['Robert Jordan'],
  coverUrl: null,
  isbn13: null,
  position: String(id),
  kind: 'main',
  releaseDate: '1990-01-15',
  releasePrecision: 'day',
  ...extra,
});
const NOTHING: BookRequestAvailability = { ownedBookId: null, existingRequestId: null, existingRequestStatus: null, alreadySubscribed: false };
const reader = (permissions: string[] = [Permission.BookRequestAccess]) => ({ id: 4, isSuperuser: false, permissions }) as never;

function setup(answer: (query: BookRequestAvailabilityQuery) => Partial<BookRequestAvailability> = () => ({})) {
  const checkAvailability = vi.fn((queries: BookRequestAvailabilityQuery[]) =>
    Promise.resolve(queries.map((query) => ({ ...NOTHING, ...answer(query) }))),
  );
  const describeBooks = vi.fn((ids: number[]) => Promise.resolve(ids.map((bookId) => ({ bookId, title: 'Crown of Midnight' }))));
  return { service: new SeriesSlotRequestsService({ checkAvailability } as never, { describeBooks } as never), checkAvailability };
}

describe('SeriesSlotRequestsService', () => {
  it('asks once for every book and both formats, the way its request will name it', async () => {
    const { service, checkAvailability } = setup();
    const found = await service.forEntries([entry(3, { isbn13: '9780812513714' }), entry(4)], reader(), [3]);
    expect(checkAvailability).toHaveBeenCalledTimes(1);
    expect(checkAvailability.mock.calls[0]![0]).toHaveLength(4);
    expect(checkAvailability.mock.calls[0]![0][1]).toEqual({
      title: 'Book 3',
      author: 'Robert Jordan',
      isbn13: '9780812513714',
      mediaKind: 'audiobook',
      providerKey: 'hardcover',
      providerId: 'book-3',
    });
    expect(found.get(3)).toEqual({ requests: [], blocked: null });
  });

  it.each([
    ['certain', { ownedBookId: 77 }, 'Crown of Midnight'],
    ['possible', { possiblyOwnedBookId: 77, possiblyOwnedTitle: 'Throne of Glass: Crown of Midnight' }, 'Throne of Glass: Crown of Midnight'],
  ])('offers no request the server would hold back for a %s copy, in either format', async (_case, answer, title) => {
    const { service } = setup((query) => (query.mediaKind === 'audiobook' ? answer : {}));
    expect((await service.forEntries([entry(1)], reader(), [3])).get(1)!.blocked).toEqual({ reason: 'held', bookId: 77, title });
  });

  it('gives the state of a live request, and never names one somebody else made', async () => {
    const { service } = setup((query) => ({
      existingRequestId: query.mediaKind === 'ebook' ? 5 : 6,
      existingRequestStatus: query.mediaKind === 'ebook' ? 'searching' : 'pending',
      alreadySubscribed: query.mediaKind === 'ebook',
    }));
    expect((await service.forEntries([entry(1)], reader(), [3])).get(1)!.requests).toEqual([
      { mediaKind: 'ebook', status: 'searching', requestId: 5 },
      { mediaKind: 'audiobook', status: 'pending', requestId: null },
    ]);
  });

  it('keeps box sets and unnumbered records out of requests, not a place between two books', async () => {
    const { service } = setup();
    const found = await service.forEntries(
      [
        entry(1, { position: '8.9', kind: 'novella' }),
        entry(2, { kind: 'compilation' }),
        entry(3, { position: null }),
        entry(4, { position: '0', kind: 'prequel' }),
        entry(5, { position: '5.0' }),
      ],
      reader(),
      [3],
    );
    expect([1, 2, 3, 4, 5].map((id) => found.get(id)!.blocked?.reason)).toEqual([undefined, 'record', 'record', undefined, undefined]);
  });

  it('asks nothing for a reader who may not request', async () => {
    const { service, checkAvailability } = setup();
    await service.forEntries([entry(1)], reader([]), [3]);
    expect(checkAvailability).not.toHaveBeenCalled();
  });
});
