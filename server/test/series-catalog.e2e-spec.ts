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
import { ReadBackfillRepository } from '../src/modules/series-catalog/read-backfill.repository';
import { SeriesCatalogRepository } from '../src/modules/series-catalog/series-catalog.repository';
import { SeriesFactsRepository } from '../src/modules/series-catalog/series-facts.repository';
import { SeriesOrdersRepository } from '../src/modules/series-catalog/series-orders.repository';
import { SeriesViewService } from '../src/modules/series-catalog/series-view.service';
import { CalendarFeedRepository } from '../src/modules/watches/calendar-feed.repository';
import { SeriesNudgesRepository } from '../src/modules/watches/series-nudges.repository';
import { WatchFollowService } from '../src/modules/watches/watch-follow.service';
import { WatchesRepository } from '../src/modules/watches/watches.repository';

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
    await new ReadBackfillRepository(db as never).setStatus(owner, ebook, 'read', new Date());
    await orders.markVolumesRead(owner, [two!.id], true);

    const libraries = { findAccessibleLibraryIds: () => Promise.resolve([where.libraryId]) };
    const pairs = { read: () => Promise.resolve({ pairs: {} }) };
    const shelf = { shelfItems: () => Promise.resolve([]) };
    const view = new SeriesViewService(catalog, facts, orders, libraries as never, pairs as never, shelf as never);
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
});
