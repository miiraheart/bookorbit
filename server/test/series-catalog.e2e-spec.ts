/**
 * Series catalogues and follows against a real Postgres: volumes written from Hardcover without
 * touching a person's fixes, matching and the confirm queue, read marks, the view a reader gets,
 * a series follow making book watches, the alert-once ledger, and the calendar feed token.
 */
import { randomUUID } from 'crypto';

import { eq, inArray } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import { SeriesCatalogRepository } from '../src/modules/series-catalog/series-catalog.repository';
import { SeriesFactsRepository } from '../src/modules/series-catalog/series-facts.repository';
import { SeriesOrdersRepository } from '../src/modules/series-catalog/series-orders.repository';
import { SeriesViewService } from '../src/modules/series-catalog/series-view.service';
import { BookConsolidationRepository } from '../src/modules/book-consolidation/book-consolidation.repository';
import { CalendarFeedRepository } from '../src/modules/watches/calendar-feed.repository';
import { SeriesNudgesRepository } from '../src/modules/watches/series-nudges.repository';
import { WatchFollowService } from '../src/modules/watches/watch-follow.service';
import { WatchesRepository } from '../src/modules/watches/watches.repository';
import { WatchUpgradesRepository } from '../src/modules/watches/watch-upgrades.repository';
import { SeriesSettingsRepository } from '../src/modules/series-catalog/series-settings.repository';
import { DEFAULT_SERIES_SETTINGS } from '@bookorbit/types';

type Db = NodePgDatabase<typeof schema>;

describe('Series catalogue and follows (e2e)', { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: Db;
  let catalog: SeriesCatalogRepository;
  let facts: SeriesFactsRepository;
  let orders: SeriesOrdersRepository;
  let watches: WatchesRepository;
  const run = randomUUID().slice(0, 8);
  const userIds: number[] = [];
  const libraryIds: number[] = [];
  const seriesIds: number[] = [];

  async function user(name: string) {
    const [row] = await db
      .insert(schema.users)
      .values({ username: `sc-${run}-${name}`, name, passwordHash: 'x' })
      .returning({ id: schema.users.id });
    userIds.push(row!.id);
    return row!.id;
  }

  async function library() {
    const [row] = await db
      .insert(schema.libraries)
      .values({ name: `sc-${run}-${libraryIds.length}` })
      .returning({ id: schema.libraries.id });
    libraryIds.push(row!.id);
    const [folder] = await db
      .insert(schema.libraryFolders)
      .values({ libraryId: row!.id, path: `/e2e/${run}/${row!.id}` })
      .returning({ id: schema.libraryFolders.id });
    return { libraryId: row!.id, folderId: folder!.id };
  }

  async function book(
    where: { libraryId: number; folderId: number },
    title: string,
    format: string,
    extra: { isbn13?: string; seriesId?: number; index?: string } = {},
  ) {
    const folderPath = `/e2e/${run}/${randomUUID()}`;
    const [row] = await db
      .insert(schema.books)
      .values({ libraryId: where.libraryId, libraryFolderId: where.folderId, folderPath, status: 'present' })
      .returning({ id: schema.books.id });
    await db.insert(schema.bookMetadata).values({ bookId: row!.id, title, isbn13: extra.isbn13 ?? null });
    await db.insert(schema.bookFiles).values({
      bookId: row!.id,
      libraryFolderId: where.folderId,
      absolutePath: `${folderPath}/f.${format}`,
      ino: BigInt(row!.id),
      format,
      role: 'content',
    });
    if (extra.seriesId)
      await db.insert(schema.bookSeriesMemberships).values({ bookId: row!.id, seriesId: extra.seriesId, seriesIndex: extra.index ?? null });
    return row!.id;
  }

  async function series(name: string) {
    const [row] = await db
      .insert(schema.bookSeries)
      .values({ name: `${name} ${run}`, normalizedName: `${name.toLowerCase()} ${run}` })
      .returning({ id: schema.bookSeries.id });
    seriesIds.push(row!.id);
    return row!.id;
  }

  const draft = (id: number, position: number | null, title: string, extra: Record<string, unknown> = {}) => ({
    hardcoverBookId: id,
    hardcoverSlug: `slug-${id}`,
    position,
    label: position === null ? null : String(position),
    kind: (position === null ? 'companion' : Number.isInteger(position) ? 'main' : 'novella') as 'main',
    coversFrom: null,
    coversTo: null,
    title,
    coverUrl: null,
    releaseDate: null as string | null,
    audioReleaseDate: null as string | null,
    asin: null,
    isbn13: null as string | null,
    narrators: [] as string[],
    authors: [] as string[],
    ...extra,
  });

  beforeAll(() => {
    pool = new Pool(createPostgresClientConfig(process.env.DATABASE_URL!, { max: 4 }));
    db = drizzle(pool, { schema });
    catalog = new SeriesCatalogRepository(db as never);
    facts = new SeriesFactsRepository(db as never);
    orders = new SeriesOrdersRepository(db as never);
    watches = new WatchesRepository(db as never);
  });

  afterAll(async () => {
    if (seriesIds.length) await db.delete(schema.bookSeries).where(inArray(schema.bookSeries.id, seriesIds));
    if (libraryIds.length) await db.delete(schema.libraries).where(inArray(schema.libraries.id, libraryIds));
    if (userIds.length) await db.delete(schema.users).where(inArray(schema.users.id, userIds));
    await pool.end();
  });

  it('writes Hardcover volumes, unreleased ones too, and never overwrites a pinned fix', async () => {
    const seriesId = await series('Red Rising');
    expect(
      await catalog.applyDrafts(seriesId, [
        draft(1, 1, 'Red Rising'),
        draft(2, 2, 'Golden Son'),
        draft(7, 7, 'Red God', { releaseDate: '2027-03-12' }),
      ]),
    ).toBe(3);
    const [first] = await catalog.findVolumes(seriesId);
    await catalog.updateVolume(first!.id, { title: 'Red Rising (fixed)', pinned: true });

    expect(
      await catalog.applyDrafts(seriesId, [draft(1, 1, 'Red Rising, new name'), draft(2, 2, 'Golden Son, new name'), draft(8, 1.5, 'Novella')]),
    ).toBe(1);
    const volumes = await catalog.findVolumes(seriesId);
    expect(volumes.map((volume) => [volume.position, volume.kind, volume.title, volume.releaseDate])).toEqual([
      [1, 'main', 'Red Rising (fixed)', null],
      [1.5, 'novella', 'Novella', null],
      [2, 'main', 'Golden Son, new name', null],
      [7, 'main', 'Red God', '2027-03-12'],
    ]);
  });

  it('links, queues once, and remembers a rejected pair', async () => {
    const seriesId = await series('Mistborn');
    const where = await library();
    const bookId = await book(where, 'The Final Empire', 'epub', { seriesId, index: '1' });
    await catalog.applyDrafts(seriesId, [draft(11, 1, 'The Final Empire')]);
    const [volume] = await catalog.findVolumes(seriesId);
    expect((await catalog.findMembers(seriesId)).map((member) => [member.bookId, member.seriesIndex, member.title])).toEqual([
      [bookId, 1, 'The Final Empire'],
    ]);

    expect(await catalog.queue(volume!.id, bookId, 0.6, 'title 60% alike')).toBe(true);
    expect(await catalog.queue(volume!.id, bookId, 0.7, 'again')).toBe(false);
    const [pending] = await catalog.pendingMatches(seriesId);
    await catalog.resolveMatch(pending!.id, 'rejected');
    expect(await catalog.rejectedPairs(seriesId)).toEqual(new Set([`${volume!.id}:${bookId}`]));

    await catalog.link(volume!.id, bookId, 'manual', 'manual');
    expect(await catalog.findLinks(seriesId)).toEqual([{ volumeId: volume!.id, bookId, origin: 'manual' }]);
  });

  it('builds the reader view from volumes, links, statuses and marks, and follows the series', async () => {
    const owner = await user('reader');
    const where = await library();
    const seriesId = await series('Saga');
    await catalog.applyDrafts(seriesId, [
      draft(21, 1, 'One', { releaseDate: '2020-01-01' }),
      draft(22, 2, 'Two', { releaseDate: '2021-01-01' }),
      draft(23, 3, 'Three', { releaseDate: '2099-01-01' }),
    ]);
    const [one, two, three] = await catalog.findVolumes(seriesId);
    const ebook = await book(where, 'One', 'epub', { seriesId, index: '1' });
    await catalog.link(one!.id, ebook, 'auto', 'title');
    await db.insert(schema.userBookStatus).values({ userId: owner, bookId: ebook, status: 'read', source: 'manual', finishedAt: new Date() });
    await orders.markVolumesRead(owner, [two!.id], true);

    const libraries = { findAccessibleLibraryIds: () => Promise.resolve([where.libraryId]) };
    const pairs = { read: () => Promise.resolve({ pairs: {} }) };
    const shelf = { shelfItems: () => Promise.resolve([]) };
    const settings = { get: () => Promise.resolve({ stalledDays: 183, digestEnabled: true, digestDay: 0, digestHour: 9 }) };
    const view = new SeriesViewService(catalog, facts, orders, libraries as never, pairs as never, shelf as never, settings as never);
    const actor = { id: owner } as never;
    const timeline = await view.timeline(seriesId, actor);
    expect(timeline.volumes.map((row) => [row.title, row.read, row.ebook.state, row.audiobook.state])).toEqual([
      ['One', 'read', 'owned', 'out'],
      ['Two', 'read', 'out', 'out'],
      ['Three', 'unread', 'dated', 'dated'],
    ]);
    expect(timeline.nextVolumeId).toBe(three!.id);
    const mine = await view.mySeries(actor);
    expect(mine.rows.find((row) => row.seriesId === seriesId)?.bucket).toBe('caughtUp');

    const follow = new WatchFollowService(watches, view);
    const watch = await follow.followSeries(seriesId, { formats: ['ebook', 'audiobook'], scope: 'alerts', includeMissing: false }, actor);
    expect(watch).toMatchObject({ kind: 'series', seriesId, formats: ['ebook', 'audiobook'] });
    const children = await watches.children(watch.id);
    expect(children.map((child) => child.volumeId)).toEqual([three!.id]);
    const tracks = await watches.tracksOf(children.map((child) => child.id));
    expect(tracks.map((track) => [track.mediaKind, track.state, track.releaseDate])).toEqual([
      ['ebook', 'dated', '2099-01-01'],
      ['audiobook', 'dated', '2099-01-01'],
    ]);

    const again = await follow.followSeries(seriesId, { formats: ['ebook', 'audiobook'], scope: 'alerts', includeMissing: true }, actor);
    expect(again.id).toBe(watch.id);
    expect((await watches.children(watch.id)).map((child) => child.volumeId).sort()).toEqual([one!.id, two!.id, three!.id].sort());

    await follow.stop(watch.id, actor);
    expect((await watches.listForUser(owner)).length).toBe(0);
  });

  it('records each alert once, and finds tracks due a search', async () => {
    const owner = await user('alerts');
    const id = await watches.create({ userId: owner, kind: 'book', title: 'Due book' }, [
      { mediaKind: 'ebook', state: 'released', nextSearchAt: new Date(Date.now() - 60_000) },
    ]);
    const [track] = await watches.tracksOf([id]);
    expect(
      await watches.recordEvent({
        userId: owner,
        watchId: id,
        trackId: track!.id,
        kind: 'watch_available',
        dedupeKey: `available:${track!.id}-${run}`,
      }),
    ).toBe(true);
    expect(
      await watches.recordEvent({
        userId: owner,
        watchId: id,
        trackId: track!.id,
        kind: 'watch_available',
        dedupeKey: `available:${track!.id}-${run}`,
      }),
    ).toBe(false);
    expect(await watches.countEvents(owner, 'watch_available', new Date(Date.now() - 60_000))).toBe(1);
    expect((await watches.dueForSearch(new Date(), 50)).some((row) => row.track.id === track!.id)).toBe(true);
    expect(await watches.seeRelease(track!.id, 'idx:guid', 'Release', 0)).toBe(true);
    expect(await watches.seeRelease(track!.id, 'idx:guid', 'Release', 0)).toBe(false);
  });

  it('keeps the calendar token per reader and finds the reader by it', async () => {
    const owner = await user('calendar');
    const tokens = new CalendarFeedRepository(db as never);
    expect(await tokens.tokenOf(owner)).toBeNull();
    await tokens.saveToken(owner, `t${run}`);
    expect(await tokens.userOf(`t${run}`)).toBe(owner);
    await tokens.saveToken(owner, `u${run}`);
    expect(await tokens.userOf(`t${run}`)).toBeNull();
  });

  it('asks to follow once per finished book, and leaves the first catalogue out of the news', async () => {
    const owner = await user('nudges');
    const seriesId = await series('Nudges');
    const nudges = new SeriesNudgesRepository(db as never);
    const where = await library();
    const bookId = await book(where, 'Nudge One', 'epub', { seriesId, index: '1' });
    expect(await nudges.ask(owner, seriesId, bookId)).toBe(true);
    expect(await nudges.ask(owner, seriesId, bookId)).toBe(false);
    expect((await nudges.open(owner)).map((prompt) => prompt.seriesId)).toEqual([seriesId]);
    expect(await nudges.answer(owner, 'series', 'followed', seriesId)).toBe(1);

    await catalog.applyDrafts(seriesId, [draft(31, 1, 'Nudge One'), draft(32, 2, 'Nudge Two')]);
    const since = new Date(Date.now() - 60_000);
    expect((await nudges.newVolumes(since)).get(seriesId)).toBeUndefined();
    const later = await catalog.insertVolume({ seriesId, title: 'Nudge Three', position: 3, kind: 'main', source: 'manual', pinned: true });
    await db
      .update(schema.seriesVolumes)
      .set({ createdAt: new Date(Date.now() + 2 * 3600_000) })
      .where(eq(schema.seriesVolumes.id, later));
    expect((await nudges.newVolumes(since)).get(seriesId)).toEqual([{ title: 'Nudge Three', label: null }]);
  });

  it('moves volume links, matches, prompts and satisfied tracks to the kept book of a merge', async () => {
    const owner = await user('merge');
    const where = await library();
    const seriesId = await series('Merge');
    await catalog.applyDrafts(seriesId, [draft(41, 1, 'Merge One'), draft(42, 2, 'Merge Two')]);
    const [one, two] = await catalog.findVolumes(seriesId);
    const kept = await book(where, 'Merge One', 'epub', { seriesId, index: '1' });
    const source = await book(where, 'Merge One copy', 'm4b', { seriesId, index: '1' });
    await catalog.link(one!.id, kept, 'auto', 'title');
    await catalog.link(one!.id, source, 'auto', 'title');
    await catalog.link(two!.id, source, 'manual', 'manual');
    await catalog.queue(two!.id, source, 0.6, 'title');
    const nudges = new SeriesNudgesRepository(db as never);
    await nudges.ask(owner, seriesId, source);
    const watchId = await watches.create({ userId: owner, kind: 'book', title: 'Merge One' }, [
      { mediaKind: 'audiobook', state: 'owned', satisfiedBookId: source },
    ]);

    await db.transaction((tx) => new BookConsolidationRepository().moveSeriesRows(tx, kept, source));

    expect((await catalog.findLinks(seriesId)).map((link) => [link.volumeId, link.bookId, link.origin]).sort()).toEqual(
      [
        [one!.id, kept, 'auto'],
        [two!.id, kept, 'manual'],
      ].sort(),
    );
    expect((await catalog.pendingMatches(seriesId)).map((match) => match.bookId)).toEqual([kept]);
    expect((await nudges.open(owner)).map((prompt) => prompt.bookId)).toEqual([kept]);
    expect((await watches.tracksOf([watchId]))[0]!.satisfiedBookId).toBe(kept);
  });

  it('keeps series settings per reader, saved over the last ones', async () => {
    const owner = await user('settings');
    const settings = new SeriesSettingsRepository(db as never);
    expect(await settings.get(owner)).toEqual(DEFAULT_SERIES_SETTINGS);
    await settings.save(owner, { stalledDays: 92, digestEnabled: false, digestDay: 3, digestHour: 20 });
    await settings.save(owner, { stalledDays: 61, digestEnabled: true, digestDay: 3, digestHour: 20 });
    expect(await settings.get(owner)).toEqual({ stalledDays: 61, digestEnabled: true, digestDay: 3, digestHour: 20 });
    expect((await settings.getMany([owner])).get(owner)?.stalledDays).toBe(61);
  });

  it('reads shelf copies, records an upgrade once, moves collections, and follows merges', async () => {
    const owner = await user('upgrade');
    const where = await library();
    const old = await book(where, 'Upgrade Old', 'mp3');
    const better = await book(where, 'Upgrade New', 'm4b');
    const ebook = await book(where, 'Upgrade Ebook', 'epub');
    const upgrades = new WatchUpgradesRepository(db as never);
    const copies = await upgrades.shelfCopies([old, better, ebook]);
    expect(copies.map((copy) => [copy.bookId, copy.mediaKind, copy.formats, copy.title])).toEqual([
      [old, 'audiobook', ['mp3'], 'Upgrade Old'],
      [better, 'audiobook', ['m4b'], 'Upgrade New'],
      [ebook, 'ebook', ['epub'], 'Upgrade Ebook'],
    ]);
    expect(await upgrades.epubFileId(ebook)).toEqual(expect.any(Number));
    expect(await upgrades.epubFileId(old)).toBeNull();

    expect(await upgrades.record(owner, null, old, better)).toEqual(expect.any(Number));
    expect(await upgrades.record(owner, null, old, better)).toBeNull();

    const [shelf] = await db
      .insert(schema.collections)
      .values({ userId: owner, name: `up-${run}` })
      .returning({ id: schema.collections.id });
    await db.insert(schema.collectionBooks).values({ collectionId: shelf!.id, bookId: old });
    expect(await upgrades.moveCollections(owner, old, better)).toBe(1);
    expect(
      (await db.select().from(schema.collectionBooks).where(eq(schema.collectionBooks.collectionId, shelf!.id))).map((row) => row.bookId),
    ).toEqual([better]);

    const other = await book(where, 'Upgrade Other', 'mp3');
    await db.transaction((tx) => new BookConsolidationRepository().moveSeriesRows(tx, other, old));
    expect((await upgrades.pending(owner)).map((row) => [row.oldBookId, row.newBookId])).toEqual([[other, better]]);
    await db.transaction((tx) => new BookConsolidationRepository().moveSeriesRows(tx, better, other));
    expect(await upgrades.pending(owner)).toEqual([]);
  });

  it('finds an author follow, the books it already watches, and the author books on the shelf', async () => {
    const owner = await user('author');
    const where = await library();
    const name = `Author ${run}`;
    const [writer] = await db.insert(schema.authors).values({ name }).returning({ id: schema.authors.id });
    const shelfBook = await book(where, 'Red God', 'epub');
    await db.insert(schema.bookAuthors).values({ bookId: shelfBook, authorId: writer!.id });
    const upgrades = new WatchUpgradesRepository(db as never);
    expect(await upgrades.booksByAuthor(name.toUpperCase())).toEqual([{ bookId: shelfBook, title: 'Red God' }]);

    const followId = await watches.create(
      { userId: owner, kind: 'author', title: name, authorName: name, hardcoverAuthorId: 900, authorSlug: 'author-x' },
      [],
    );
    expect((await watches.activeAuthorFollow(owner, 900))?.id).toBe(followId);
    expect((await watches.activeAuthorFollows()).some((row) => row.id === followId)).toBe(true);
    await watches.create({ userId: owner, kind: 'book', parentId: followId, title: 'New One', hardcoverBookId: 901, releaseDate: '2027-01-01' }, [
      { mediaKind: 'ebook', state: 'dated', releaseDate: '2027-01-01' },
    ]);
    const seriesId = await series('Author series');
    await catalog.applyDrafts(seriesId, [draft(902, 1, 'Series One')]);
    const [volume] = await catalog.findVolumes(seriesId);
    await watches.create({ userId: owner, kind: 'book', seriesId, volumeId: volume!.id, title: 'Series One' }, []);
    expect([...(await watches.watchedHardcoverBooks(owner))].sort()).toEqual([901, 902]);
    await db.delete(schema.bookAuthors).where(eq(schema.bookAuthors.authorId, writer!.id));
    await db.delete(schema.authors).where(eq(schema.authors.id, writer!.id));
  });
});
