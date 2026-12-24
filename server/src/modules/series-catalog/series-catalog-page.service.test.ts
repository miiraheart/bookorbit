import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { NotFoundException } from '@nestjs/common';
import { normalizeWorkToken, type SeriesSlot } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import type { WorkProbe } from '../work-match/work-match-keys';
import type { WorkBookRow, WorkVisibility } from '../work-match/work-match.repository';
import { WorkMatchService } from '../work-match/work-match.service';
import { toCatalogEntries, type HardcoverSeriesAnswer } from './hardcover-catalog';
import { SeriesCatalogPageService } from './series-catalog-page.service';
import type { SeriesMember } from './series-catalog-read.repository';
import { SeriesOwnershipService } from './series-ownership.service';
import { SeriesSlotRequestsService } from './series-slot-requests.service';

const SERIES_ID = 7367;
const EBOOKS = 9;
const AUDIOBOOKS = 14;

const CAPTURE = join(__dirname, 'test-fixtures', 'hardcover-series-the-wheel-of-time.json');
const WHEEL_OF_TIME = (JSON.parse(readFileSync(CAPTURE, 'utf8')) as { data: { series: HardcoverSeriesAnswer[] } }).data.series.find(
  (series) => series.id === 1097,
)!;

/** The entries of the saved capture as the table holds them; it was taken before authors were asked for. */
function listed(authors = ['Robert Jordan']) {
  return toCatalogEntries(WHEEL_OF_TIME, new Date()).map((draft, index) => ({
    entry: {
      id: index + 1,
      providerBookId: draft.providerBookId,
      slug: draft.providerSlug,
      title: draft.title,
      authors,
      coverUrl: draft.coverUrl,
      position: draft.position,
      kind: draft.kind,
      releaseDate: draft.releaseDate,
      releasePrecision: draft.releasePrecision,
    },
    isbn13s: draft.isbn13s,
  }));
}

/** `index` is its number in the series; `outside` files it in no series. */
type Copy = { book: Partial<WorkBookRow> & { bookId: number; title: string }; index?: string; outside?: boolean };

const row = ({ book }: Copy): WorkBookRow => ({
  libraryId: AUDIOBOOKS,
  subtitle: null,
  authors: ['Robert Jordan'],
  language: 'en',
  abridged: false,
  isbn10: null,
  isbn13: null,
  providerIds: [],
  formats: ['m4b'],
  fileCount: 1,
  linkGroupId: null,
  ...book,
});

/** Shaped like the series reported: two numbered ebooks, audiobooks without numbers, and volume 1's filed in no series. */
const SHELF: Copy[] = [
  { index: '1', book: { bookId: 6674, title: 'The Eye of the World', libraryId: EBOOKS, formats: ['epub'] } },
  { index: '2', book: { bookId: 6675, title: 'The Great Hunt', libraryId: EBOOKS, formats: ['epub'] } },
  { book: { bookId: 107, title: 'A Crown of Swords (Unabridged)' } },
  { book: { bookId: 110, title: 'Crossroads of Twilight' } },
  { book: { bookId: 114, title: 'A Memory of Light' } },
  { book: { bookId: 150, title: 'A Fire Within the Ways' } },
  { outside: true, book: { bookId: 2339, title: 'The Eye of the World' } },
];

const reader = {
  id: 42,
  isSuperuser: false,
  contentFilters: { excludeTagIds: [5] },
  settings: {},
  permissions: ['book_request_access'],
} as unknown as RequestUser;

function setup(
  options: { shelf?: Copy[]; read?: number[]; authors?: string[]; linkState?: string | null; accessible?: number[]; surnameLimit?: number } = {},
) {
  const shelf = structuredClone(options.shelf ?? SHELF);
  const accessible = options.accessible ?? [EBOOKS, AUDIOBOOKS];
  const visible = (visibility: WorkVisibility) => shelf.map(row).filter((book) => visibility?.libraryIds?.includes(book.libraryId));
  const matchRepo = {
    findBooks: vi.fn((ids: number[], visibility: WorkVisibility) => Promise.resolve(visible(visibility).filter((book) => ids.includes(book.bookId)))),
    findCandidates: vi.fn((probe: WorkProbe, visibility: WorkVisibility) => {
      const named = visible(visibility).filter((book) =>
        probe.surnames.some((surname) => normalizeWorkToken(book.authors.join(' ')).includes(surname)),
      );
      const byId = visible(visibility).filter((book) =>
        book.providerIds.some(({ id }) => id !== null && [...probe.providerIds.values()].some((ids) => ids.includes(id))),
      );
      return Promise.resolve([...new Map([...named.slice(0, options.surnameLimit), ...byId].map((book) => [book.bookId, book])).values()]);
    }),
    findLinkMembers: vi.fn().mockResolvedValue([]),
  };
  const members: SeriesMember[] = shelf
    .filter((copy) => !copy.outside && accessible.includes(row(copy).libraryId))
    .map((copy) => ({
      bookId: copy.book.bookId,
      libraryId: row(copy).libraryId,
      seriesIndex: copy.index ?? null,
      seriesUnit: null,
      folderPath: `/books/${copy.book.title}`,
    }));
  const repo = {
    state: vi.fn().mockResolvedValue({
      seriesName: 'The Wheel of Time',
      linkState: options.linkState === undefined ? 'linked' : options.linkState,
      checkedAt: new Date('2026-12-20T03:00:00Z'),
    }),
    entries: vi.fn().mockResolvedValue(listed(options.authors)),
    members: vi.fn().mockResolvedValue(members),
    titledBookIds: vi.fn((patterns: string[], libraryIds: number[]) =>
      Promise.resolve(
        shelf
          .map(row)
          .filter((book) => libraryIds.includes(book.libraryId))
          .filter((book) => patterns.some((pattern) => new RegExp(`^${pattern.replaceAll('%', '.*')}`, 'i').test(book.title ?? '')))
          .map((book) => book.bookId),
      ),
    ),
    readBookIds: vi.fn((_userId: number, ids: number[]) => Promise.resolve(new Set((options.read ?? []).filter((id) => ids.includes(id))))),
  };
  const libraries = { findAccessibleLibraryIds: vi.fn().mockResolvedValue(accessible) };
  const series = { cardsInSeries: vi.fn((_seriesId: number, ids: number[]) => Promise.resolve(ids.map((id) => ({ id })))) };
  const works = new WorkMatchService(matchRepo as never);
  const requests = {
    checkAvailability: vi.fn((queries: unknown[]) =>
      Promise.resolve(queries.map(() => ({ ownedBookId: null, existingRequestId: null, existingRequestStatus: null }))),
    ),
  };
  const slotRequests = new SeriesSlotRequestsService(requests as never, works);
  const copies = new SeriesOwnershipService(repo as never, works);
  const service = new SeriesCatalogPageService(repo as never, libraries as never, copies, works, series as never, slotRequests);
  return { service, repo, matchRepo, series, shelf };
}

const at = (items: SeriesSlot[], position: string) => items.find((slot) => slot.kind !== 'extra' && slot.entry.position === position);

describe('SeriesCatalogPageService', () => {
  it('lists the whole Wheel of Time in order and calls no owned volume missing', async () => {
    const { service } = setup();
    const page = await service.page(reader, SERIES_ID, {});

    expect(page.summary).toMatchObject({ state: 'linked', checkedAt: '2026-12-20T03:00:00.000Z', total: 14, owned: 5, missing: 9, toCheck: 0 });
    const missing = page.items.filter((slot) => slot.kind === 'missing' && slot.entry.kind === 'main');
    expect(missing.map((slot) => slot.kind !== 'extra' && slot.entry.position)).toEqual(['3', '4', '5', '6', '8', '9', '11', '12', '13']);
    expect(page.items[0]).toMatchObject({ kind: 'missing', entry: { title: 'New Spring', position: '0' } });
    expect(at(page.items, '7')).toMatchObject({ kind: 'owned', book: { id: 107 }, match: 'unconfirmed' });
    expect(page.items.at(-1)).toEqual({ kind: 'extra', book: { id: 150 } });
  });

  it('counts a copy filed in no series, shows the one in the series, and says read when either is read', async () => {
    const { service } = setup({ read: [2339] });
    const page = await service.page(reader, SERIES_ID, {});
    expect(at(page.items, '1')).toMatchObject({ kind: 'owned', book: { id: 6674 }, otherCopies: 1, read: true, match: 'unconfirmed' });
    expect(at(page.items, '2')).toMatchObject({ kind: 'owned', book: { id: 6675 }, otherCopies: 0, read: false });
  });

  it.each([
    'The Eye of the World (Unabridged)',
    'The Eye of the World: The Wheel of Time, Book 1',
    'The Eye of the World: Book One of The Wheel of Time',
  ])('recognises the copy outside the series titled "%s"', async (title) => {
    const { service } = setup({ shelf: [SHELF[0]!, { outside: true, book: { bookId: 2339, title } }] });
    expect(at((await service.page(reader, SERIES_ID, {})).items, '1')).toMatchObject({ kind: 'owned', otherCopies: 1 });
  });

  it('is certain of a book that carries the Hardcover id, as a slug or as a number', async () => {
    const eye = listed().find((item) => item.entry.position === '1')!.entry;
    for (const id of [eye.slug, eye.providerBookId]) {
      const { service } = setup({
        shelf: [{ book: { bookId: 1, title: "L'œil du monde", language: 'fr', providerIds: [{ provider: 'hardcover', id }] } }],
      });
      expect(at((await service.page(reader, SERIES_ID, {})).items, '1')).toMatchObject({ kind: 'owned', match: 'exact', book: { id: 1 } });
    }
  });

  it('asks for a check when a book outside the series only half fits', async () => {
    const comic: Copy = { outside: true, book: { bookId: 900, title: 'The Dragon Reborn: The Graphic Novel' } };
    const { service } = setup({ shelf: [SHELF[0]!, comic] });
    const page = await service.page(reader, SERIES_ID, {});
    expect(at(page.items, '3')).toMatchObject({ kind: 'check', candidates: [{ bookId: 900, title: 'The Dragon Reborn: The Graphic Novel' }] });
    expect(page.summary).toMatchObject({ total: 14, owned: 1, toCheck: 1, missing: 12 });
  });

  it('finds the copies outside the series when the provider names no author, by the series’ own', async () => {
    const { service } = setup({ authors: [] });
    expect(at((await service.page(reader, SERIES_ID, {})).items, '1')).toMatchObject({ kind: 'owned', otherCopies: 1 });
  });

  it.each([
    ['of an author with more books than the matcher looks at', { title: 'The Dragon Reborn' }, 'owned'],
    ['that names no author', { title: 'The Dragon Reborn', authors: [] }, 'check'],
    ['that is abridged', { title: 'The Dragon Reborn', abridged: true }, 'check'],
    ['of the same title by someone else', { title: 'The Dragon Reborn', authors: ['Jane Doe'] }, 'missing'],
  ])('looks by title for a copy outside the series %s', async (_case, copy, kind) => {
    const { service } = setup({ shelf: [SHELF[0]!, { outside: true, book: { bookId: 900, ...copy } }], surnameLimit: 1 });
    expect(at((await service.page(reader, SERIES_ID, {})).items, '3')).toMatchObject({ kind });
  });

  it('works out the series once for all its pages, and afresh each time it is opened', async () => {
    const { service, matchRepo } = setup();
    await service.page(reader, SERIES_ID, { size: 5 });
    await service.page(reader, SERIES_ID, { size: 5, page: 1 });
    expect(matchRepo.findCandidates).toHaveBeenCalledTimes(1);
    await service.page({ ...reader, id: 43 }, SERIES_ID, { size: 5, page: 1 });
    await service.page(reader, SERIES_ID, { size: 5 });
    expect(matchRepo.findCandidates).toHaveBeenCalledTimes(3);
  });

  it('works the list out again when a book on a later page is no longer the reader’s to see', async () => {
    const { service, shelf } = setup();
    const first = await service.page(reader, SERIES_ID, { size: 100 });
    const place = first.items.findIndex((item) => 'entry' in item && item.entry.position === '7');
    await service.page(reader, SERIES_ID, { size: 1 });
    shelf.find((copy) => copy.book.bookId === 107)!.book.libraryId = 99;
    expect((await service.page(reader, SERIES_ID, { size: 1, page: place })).items).toMatchObject([{ kind: 'missing', entry: { position: '7' } }]);
  });

  it('offers a request on missing books alone', async () => {
    const { service } = setup();
    const { items } = await service.page(reader, SERIES_ID, { size: 100 });
    expect(at(items, '3')).toMatchObject({ kind: 'missing', requests: [], blocked: null });
    for (const position of ['1', '7', '10', '14']) expect(at(items, position)).not.toHaveProperty('blocked');
  });

  it('names the order of the list the same on every page, and anew once a place moved', async () => {
    const { service, repo } = setup();
    const { order } = await service.page(reader, SERIES_ID, { size: 5 });
    expect((await service.page(reader, SERIES_ID, { size: 5, page: 1 })).order).toBe(order);
    expect((await service.page(reader, SERIES_ID, { size: 5 })).order).toBe(order);
    expect((await service.page(reader, SERIES_ID, { size: 5, all: true })).order).not.toBe(order);
    const extra = (await service.page(reader, SERIES_ID, { size: 100 })).items.find((item) => item.kind === 'extra')!;
    const members = (await repo.members()) as SeriesMember[];
    repo.members.mockResolvedValue(members.filter((member) => member.bookId !== extra.book.id));
    expect((await service.page(reader, SERIES_ID, { size: 5 })).order).not.toBe(order);
  });

  it('looks in every library the reader can open, a hidden one included, under their content filters', async () => {
    const hidden = { ...reader, settings: { libraryVisibility: { hidden: { series: [AUDIOBOOKS] } } } } as unknown as RequestUser;
    const { service, repo, matchRepo } = setup();
    const page = await service.page(hidden, SERIES_ID, {});
    expect(at(page.items, '7')).toMatchObject({ kind: 'owned' });
    expect(page.items.some((slot) => slot.kind === 'extra')).toBe(false);
    expect(repo.members).toHaveBeenCalledWith(SERIES_ID, [EBOOKS, AUDIOBOOKS], expect.objectContaining({ excludeTagIds: [5] }));
    expect(matchRepo.findCandidates.mock.calls[0]![1]).toMatchObject({ libraryIds: [EBOOKS, AUDIOBOOKS], contentFilters: { excludeTagIds: [5] } });
  });

  it('never tells a reader about a copy in a library they cannot open', async () => {
    const { service } = setup({ accessible: [EBOOKS] });
    const page = await service.page(reader, SERIES_ID, {});
    expect(at(page.items, '1')).toMatchObject({ kind: 'owned', otherCopies: 0 });
    expect(at(page.items, '7')).toMatchObject({ kind: 'missing' });
  });

  it('is not found when the reader can see none of its books', async () => {
    const { service } = setup({ accessible: [] });
    await expect(service.page(reader, SERIES_ID, {})).rejects.toBeInstanceOf(NotFoundException);
  });

  it('reads the cards of the asked page only, with counts for the whole series', async () => {
    const { service, series } = setup();
    const page = await service.page(reader, SERIES_ID, { page: 1, size: 5 });
    expect(page.items.map((slot) => slot.kind !== 'extra' && slot.entry.position)).toEqual(['4', '5', '6', '7', '8']);
    expect(series.cardsInSeries).toHaveBeenCalledWith(SERIES_ID, [107], reader.id);
    expect(page).toMatchObject({ page: 1, size: 5, summary: { total: 14 } });
  });

  it('answers with the state alone, and asks the matcher nothing, for a series not tied to Hardcover', async () => {
    const { service, repo, matchRepo } = setup({ linkState: null });
    const page = await service.page(reader, SERIES_ID, {});
    expect(page).toMatchObject({ items: [], total: 0, summary: { state: 'unchecked', total: 0 } });
    expect(repo.entries).not.toHaveBeenCalled();
    expect(matchRepo.findCandidates).not.toHaveBeenCalled();
  });
});
