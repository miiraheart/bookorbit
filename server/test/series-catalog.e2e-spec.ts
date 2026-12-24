import { randomUUID } from 'crypto';

import { eq } from 'drizzle-orm';

import * as schema from '../src/db/schema';
import type { CatalogEntryDraft } from '../src/modules/series-catalog/hardcover-catalog';
import { SeriesCatalogRunsRepository } from '../src/modules/series-catalog/series-catalog-runs.repository';
import { SeriesCatalogRepository } from '../src/modules/series-catalog/series-catalog.repository';
import {
  closeAuthorizationMatrixE2EContext,
  createAuthorizationMatrixE2EContext,
  createLibraryWithFolder,
  authHeader,
  createUserAndLogin,
  grantLibraryAccess,
  type AuthorizationMatrixE2EContext,
} from './e2e/authorization-matrix/authorization-matrix-harness';

const SCENARIO_TIMEOUT_MS = 60_000;

const entry = (id: string, position: string | null, kind: CatalogEntryDraft['kind'] = 'main'): CatalogEntryDraft => ({
  providerBookId: id,
  providerSlug: `book-${id}`,
  title: `Book ${id}`,
  authors: ['Robert Jordan'],
  coverUrl: null,
  isbn13s: [],
  position,
  kind,
  releaseDate: '2020-05-04',
  releasePrecision: 'day',
  released: true,
});

/** The series catalogue's tables and queries against a real database. */
describe('Series catalogue storage (e2e)', { timeout: SCENARIO_TIMEOUT_MS }, () => {
  let ctx!: AuthorizationMatrixE2EContext;
  let catalog!: SeriesCatalogRepository;
  let runs!: SeriesCatalogRunsRepository;
  let seriesId!: number;
  let emptySeriesId!: number;

  beforeAll(async () => {
    ctx = await createAuthorizationMatrixE2EContext();
    catalog = new SeriesCatalogRepository(ctx.db as never);
    runs = new SeriesCatalogRunsRepository(ctx.db as never);
    const library = await createLibraryWithFolder(ctx, { name: `series-catalog-${randomUUID()}` });
    const [series] = await ctx.db
      .insert(schema.bookSeries)
      .values({ name: 'The Wheel of Time', normalizedName: `the wheel of time ${randomUUID()}` })
      .returning({ id: schema.bookSeries.id });
    seriesId = series!.id;
    const [empty] = await ctx.db
      .insert(schema.bookSeries)
      .values({ name: 'Nothing Owned', normalizedName: `nothing owned ${randomUUID()}` })
      .returning({ id: schema.bookSeries.id });
    emptySeriesId = empty!.id;
    const [book] = await ctx.db
      .insert(schema.books)
      .values({ libraryId: library.libraryId, libraryFolderId: library.libraryFolderId, folderPath: `${library.folderPath}/eye`, status: 'present' })
      .returning({ id: schema.books.id });
    await ctx.db.insert(schema.bookMetadata).values({ bookId: book!.id, title: 'The Eye of the World' });
    await ctx.db.insert(schema.bookSeriesMemberships).values({ bookId: book!.id, seriesId, seriesIndex: '1' });
  });

  afterAll(async () => {
    await closeAuthorizationMatrixE2EContext(ctx);
  });

  it('keeps one waiting run per scope and series, and a worker claims it once', async () => {
    const first = await runs.enqueue('series', seriesId, null);
    const again = await runs.enqueue('series', seriesId, null);
    expect(again.id).toBe(first.id);

    const claimed = await runs.claimNext(new Date());
    expect(claimed).toMatchObject({ id: first.id, status: 'running' });
    expect(await runs.claimNext(new Date())).toBeNull();

    expect(await runs.finish(first.id, 'completed', null)).toBe(true);
    expect(await runs.finish(first.id, 'failed', 'unexpected')).toBe(false);
  });

  it('takes a paused run up again only once its pause is over, and fails a run whose worker went quiet', async () => {
    const run = await runs.enqueue('sweep', null, null);
    await runs.claimNext(new Date());
    await runs.pause(run.id, new Date(Date.now() + 60_000), 'provider_throttled');
    expect(await runs.claimNext(new Date())).toBeNull();
    expect(await runs.failStale(new Date(Date.now() + 3_600_000))).toEqual([]);

    await runs.resumeNow(run.id);
    expect(await runs.claimNext(new Date(Date.now() + 1000))).toMatchObject({ id: run.id, status: 'running' });
    const stale = await runs.failStale(new Date(Date.now() + 3_600_000));
    expect(stale.map((row) => [row.id, row.status, row.errorCode])).toEqual([[run.id, 'failed', 'interrupted']]);
  });

  it('counts the calls a sweep made today for its share of the allowance', async () => {
    const run = await runs.enqueue('sweep', null, null);
    await runs.claimNext(new Date());
    await runs.progress(run.id, { done: 2, total: 5, failed: 0, needsYou: 0, calls: 7 });
    expect(await runs.sweepCallsSince(new Date(Date.now() - 3_600_000))).toBeGreaterThanOrEqual(7);
    await runs.finish(run.id, 'completed', null);
  });

  it('stores a read, keeps an entry through one miss, marks it gone on the second, and writes the series columns', async () => {
    const columns = { lastReleasedPosition: '2', releasedMainCount: 2, announcedCount: 1, nextReleaseDate: '2027-03-12' };
    await catalog.writeEntries(seriesId, [entry('1', '1'), entry('2', '2'), entry('3', '3')], columns);
    await catalog.writeEntries(seriesId, [entry('1', '1'), entry('2', '2')], columns);
    const afterOneMiss = await ctx.db.select().from(schema.seriesCatalogEntries).where(eq(schema.seriesCatalogEntries.providerBookId, '3'));
    expect(afterOneMiss[0]).toMatchObject({ missedRuns: 1, goneAt: null });

    await catalog.writeEntries(seriesId, [entry('1', '1'), entry('2', '2')], columns);
    const afterTwo = await ctx.db.select().from(schema.seriesCatalogEntries).where(eq(schema.seriesCatalogEntries.providerBookId, '3'));
    expect(afterTwo[0]!.goneAt).not.toBeNull();

    await catalog.writeEntries(seriesId, [entry('1', '1'), entry('2', '2'), entry('3', '3')], columns);
    const back = await ctx.db.select().from(schema.seriesCatalogEntries).where(eq(schema.seriesCatalogEntries.providerBookId, '3'));
    expect(back[0]).toMatchObject({ missedRuns: 0, goneAt: null });

    const [row] = await ctx.db.select().from(schema.bookSeries).where(eq(schema.bookSeries.id, seriesId));
    expect(row).toMatchObject({
      catalogLastReleasedPosition: '2',
      catalogReleasedMainCount: 2,
      catalogAnnouncedCount: 1,
      catalogNextReleaseDate: '2027-03-12',
    });
  });

  it('keeps the authors, the cover and the ISBNs of the last read, and drops an ISBN the provider took back', async () => {
    const columns = { lastReleasedPosition: '1', releasedMainCount: 1, announcedCount: 0, nextReleaseDate: null };
    const book = { ...entry('isbn-book', '1'), coverUrl: 'https://assets.hardcover.app/eye.jpg' };
    await catalog.writeEntries(seriesId, [{ ...book, isbn13s: ['9780312850098', '9780812511819'] }], columns);
    await catalog.writeEntries(seriesId, [{ ...book, isbn13s: ['9780812511819'] }], columns);

    const [stored] = await ctx.db.select().from(schema.seriesCatalogEntries).where(eq(schema.seriesCatalogEntries.providerBookId, 'isbn-book'));
    expect(stored).toMatchObject({ authors: ['Robert Jordan'], coverUrl: 'https://assets.hardcover.app/eye.jpg' });
    const isbns = await ctx.db.select().from(schema.seriesCatalogEntryIsbns).where(eq(schema.seriesCatalogEntryIsbns.entryId, stored!.id));
    expect(isbns.map((row) => row.isbn13)).toEqual(['9780812511819']);
  });

  it('reads only series holding a book, never one waiting for a person, and never replaces a person’s link with the job’s', async () => {
    const now = new Date();
    await catalog.saveLink(seriesId, {
      state: 'ambiguous',
      providerSeriesId: null,
      providerSlug: null,
      candidates: [{ id: '1097', name: 'The Wheel of Time', booksCount: 48 }],
      finished: null,
      nextRefreshAt: null,
      errorCode: null,
      fetched: true,
    });
    let due = await catalog.dueSeriesIds(now, 50);
    expect(due).not.toContain(seriesId);
    expect(due).not.toContain(emptySeriesId);
    const [holder] = await ctx.db
      .select({ libraryId: schema.books.libraryId })
      .from(schema.books)
      .innerJoin(schema.bookSeriesMemberships, eq(schema.bookSeriesMemberships.bookId, schema.books.id))
      .where(eq(schema.bookSeriesMemberships.seriesId, seriesId));
    expect((await catalog.ambiguousCount([holder!.libraryId])).count).toBe(1);
    expect((await catalog.ambiguousCount([])).count).toBe(0);
    expect((await catalog.ambiguous([holder!.libraryId], 0, 50)).map((row) => row.seriesId)).toEqual([seriesId]);

    await catalog.saveLink(seriesId, {
      state: 'linked',
      providerSeriesId: '1097',
      providerSlug: null,
      candidates: null,
      finished: null,
      nextRefreshAt: now,
      errorCode: null,
      fetched: false,
    });
    due = await catalog.dueSeriesIds(new Date(now.getTime() + 1000), 50);
    expect(due).toContain(seriesId);

    const [user] = await ctx.db.select({ id: schema.users.id }).from(schema.users).limit(1);
    await catalog.saveLink(seriesId, {
      state: 'linked',
      providerSeriesId: '1097',
      providerSlug: null,
      candidates: null,
      finished: null,
      nextRefreshAt: now,
      errorCode: null,
      fetched: false,
      manualBy: user!.id,
    });
    await catalog.saveLink(seriesId, {
      state: 'linked',
      providerSeriesId: '42',
      providerSlug: null,
      candidates: null,
      finished: true,
      nextRefreshAt: now,
      errorCode: null,
      fetched: true,
    });
    expect(await catalog.findLink(seriesId)).toMatchObject({ providerSeriesId: '1097', linkSource: 'manual', linkState: 'linked' });

    const later = new Date(now.getTime() + 86_400_000);
    await catalog.recordManualRead(seriesId, '1097', { providerSlug: 'the-wheel-of-time', finished: true, nextRefreshAt: later });
    expect(await catalog.dueSeriesIds(new Date(now.getTime() + 1000), 50)).not.toContain(seriesId);

    const columns = { lastReleasedPosition: '1', releasedMainCount: 1, announcedCount: 0, nextReleaseDate: null };
    await catalog.writeEntries(seriesId, [entry('old-series-book', '1')], columns);
    const pick = {
      state: 'linked' as const,
      providerSlug: null,
      candidates: null,
      finished: null,
      nextRefreshAt: now,
      errorCode: null,
      fetched: false,
      manualBy: user!.id,
    };
    await catalog.saveLink(seriesId, { ...pick, providerSeriesId: '42' });
    expect(await ctx.db.select().from(schema.seriesCatalogEntries).where(eq(schema.seriesCatalogEntries.seriesId, seriesId))).toEqual([]);
  });

  it('lists the runs on the Jobs page in their bands, sweeps showing to anyone allowed ownerless rows', async () => {
    const queued = await runs.enqueue('series', emptySeriesId, null);
    const page = await runs.pageForJobs({
      view: 'queue',
      owner: { id: 1, ownerless: true },
      cutoffAt: new Date(0),
      after: null,
      typeIndex: 13,
      limit: 50,
    });
    expect(page.map((row) => row.id)).toContain(queued.id);
    const counts = await runs.countForJobs({ id: 1, ownerless: true }, new Date(0));
    expect(counts.queued).toBeGreaterThanOrEqual(1);
    await runs.cancel(queued.id);
  });

  it('answers the full series to one reader: a copy in no series counts, a library they cannot open does not', async () => {
    const [ebooks, audiobooks] = await Promise.all(
      ['ebooks', 'audiobooks'].map((name) => createLibraryWithFolder(ctx, { name: `series-page-${name}-${randomUUID()}` })),
    );
    const [series] = await ctx.db
      .insert(schema.bookSeries)
      .values({ name: 'The Wheel of Time', normalizedName: `the wheel of time ${randomUUID()}` })
      .returning({ id: schema.bookSeries.id });
    const [author] = await ctx.db
      .insert(schema.authors)
      .values({ name: `Robert Jordan${randomUUID().replace(/[^a-f]/g, '')}` })
      .returning({ id: schema.authors.id, name: schema.authors.name });
    const addBook = async (
      library: typeof ebooks,
      title: string,
      options: { index?: string | null; hardcoverId?: string; anonymous?: boolean } = {},
    ) => {
      const [book] = await ctx.db
        .insert(schema.books)
        .values({
          libraryId: library!.libraryId,
          libraryFolderId: library!.libraryFolderId,
          folderPath: `${library!.folderPath}/${randomUUID()}`,
          status: 'present',
        })
        .returning({ id: schema.books.id });
      await ctx.db.insert(schema.bookMetadata).values({ bookId: book!.id, title, hardcoverId: options.hardcoverId ?? null });
      if (!options.anonymous) await ctx.db.insert(schema.bookAuthors).values({ bookId: book!.id, authorId: author!.id, displayOrder: 0 });
      if (options.index !== undefined) {
        await ctx.db.insert(schema.bookSeriesMemberships).values({ bookId: book!.id, seriesId: series!.id, seriesIndex: options.index });
      }
      return book!.id;
    };
    const ebook = await addBook(ebooks, 'The Eye of the World', { index: '1' });
    const audiobook = await addBook(audiobooks, 'The Eye of the World');
    const byId = await addBook(ebooks, 'La grande chasse', { index: null, hardcoverId: 'book-wot-2' });
    const crown = await addBook(audiobooks, 'A Crown of Swords', { index: null });
    const anonymous = await addBook(audiobooks, 'Lord of Chaos', { anonymous: true });

    const titled = (id: string, position: string, title: string) => ({ ...entry(id, position), title, authors: [author!.name] });
    await catalog.writeEntries(
      series!.id,
      [
        titled('wot-1', '1', 'The Eye of the World'),
        titled('wot-2', '2', 'The Great Hunt'),
        titled('wot-3', '3', 'The Dragon Reborn'),
        titled('wot-6', '6', 'Lord of Chaos'),
        titled('wot-7', '7', 'A Crown of Swords'),
      ],
      { lastReleasedPosition: '7', releasedMainCount: 5, announcedCount: 0, nextReleaseDate: null },
    );
    await catalog.saveLink(series!.id, {
      state: 'linked',
      providerSeriesId: '1097',
      providerSlug: null,
      candidates: null,
      finished: true,
      nextRefreshAt: null,
      errorCode: null,
      fetched: true,
    });

    const [both, ebooksOnly, neither, filtered] = await Promise.all([1, 2, 3, 4].map(() => createUserAndLogin(ctx)));
    await grantLibraryAccess(ctx, both!.userId, ebooks!.libraryId);
    await grantLibraryAccess(ctx, both!.userId, audiobooks!.libraryId);
    await grantLibraryAccess(ctx, ebooksOnly!.userId, ebooks!.libraryId);
    await grantLibraryAccess(ctx, filtered!.userId, ebooks!.libraryId);
    await grantLibraryAccess(ctx, filtered!.userId, audiobooks!.libraryId);
    const [tag] = await ctx.db
      .insert(schema.tags)
      .values({ name: `hidden-${randomUUID()}` })
      .returning({ id: schema.tags.id });
    await ctx.db.insert(schema.bookTags).values([crown, audiobook, anonymous].map((bookId) => ({ bookId, tagId: tag!.id })));
    await ctx.db.insert(schema.userContentFilterTags).values({ userId: filtered!.userId, tagId: tag!.id, filterType: 'exclude' });
    await ctx.db.insert(schema.userBookStatus).values({ userId: both!.userId, bookId: audiobook, status: 'read' });
    const read = (user: typeof both, query = '') =>
      ctx.app.inject({ method: 'GET', url: `/api/v1/series/${series!.id}/catalog${query}`, headers: authHeader(user!.accessToken) });

    const full = await read(both);
    expect(full.statusCode).toBe(200);
    expect(full.json()).toMatchObject({
      summary: { state: 'linked', total: 5, owned: 3, missing: 1, toCheck: 1 },
      items: [
        { kind: 'owned', book: { id: ebook }, otherCopies: 1, read: true, match: 'unconfirmed' },
        { kind: 'owned', book: { id: byId }, otherCopies: 0, read: false, match: 'exact' },
        { kind: 'missing', entry: { position: '3', title: 'The Dragon Reborn' } },
        { kind: 'check', candidates: [{ bookId: anonymous, title: 'Lord of Chaos' }] },
        { kind: 'owned', book: { id: crown }, match: 'unconfirmed' },
      ],
    });

    expect((await read(ebooksOnly)).json()).toMatchObject({
      summary: { owned: 2, missing: 3 },
      items: [{ kind: 'owned', otherCopies: 0, read: false }, { kind: 'owned' }, { kind: 'missing' }, { kind: 'missing' }, { kind: 'missing' }],
    });
    expect((await read(filtered)).json()).toMatchObject({
      summary: { owned: 2, missing: 3, toCheck: 0 },
      items: [{ otherCopies: 0 }, {}, {}, {}, {}],
    });
    expect((await read(both, '?page=1&size=3')).json()).toMatchObject({
      total: 5,
      items: [{ kind: 'check' }, { kind: 'owned', book: { id: crown } }],
    });
    expect((await read(neither)).statusCode).toBe(404);
  });
});
