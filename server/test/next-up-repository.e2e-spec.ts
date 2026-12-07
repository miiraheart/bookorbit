/**
 * Next Up against a real Postgres: the queue queries (append, play next, reorder, remove, the cap,
 * one entry per work), the auto-removal of a finished work from every status path category, which
 * runs a DELETE ... USING on the queue id stored in the user's settings, and the home shelf query.
 * The unit tests mock the repository; these run its SQL.
 */
import { randomUUID } from 'crypto';

import { BadRequestException } from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import { EMPTY_CONTENT_FILTER_RULES } from '@bookorbit/types';
import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import type { RequestUser } from '../src/common/types/request-user';
import { AchievementEventsService } from '../src/modules/achievement/achievement-events.service';
import { NextUpListener } from '../src/modules/collection/next-up.listener';
import { NEXT_UP_MAX_ENTRIES, NextUpRepository } from '../src/modules/collection/next-up.repository';
import { NextUpService } from '../src/modules/collection/next-up.service';
import { DashboardRepository } from '../src/modules/dashboard/dashboard.repository';
import { MigrationImportRepository } from '../src/modules/migration/executor/migration-import.repository';
import { KoboStatusProjectionRepository } from '../src/modules/user-book-status/kobo-status-projection.repository';
import { ReadingAttemptEventsService } from '../src/modules/user-book-status/reading-attempt-events.service';
import { ReadingAttemptRepository } from '../src/modules/user-book-status/reading-attempt.repository';
import { ReadingAttemptService } from '../src/modules/user-book-status/reading-attempt.service';
import { UserBookStatusRepository } from '../src/modules/user-book-status/user-book-status.repository';
import { UserBookStatusService } from '../src/modules/user-book-status/user-book-status.service';

type Db = NodePgDatabase<typeof schema>;

describe('Next Up queries (e2e)', { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: Db;
  let repo: NextUpRepository;
  let nextUp: NextUpService;
  let statuses: UserBookStatusService;
  let attempts: ReadingAttemptService;
  let attemptEvents: ReadingAttemptEventsService;
  const run = randomUUID().slice(0, 8);
  const libraryIds: number[] = [];
  const userIds: number[] = [];
  let main: { libraryId: number; folderId: number };
  let other: { libraryId: number; folderId: number };

  async function library(name: string) {
    const [row] = await db
      .insert(schema.libraries)
      .values({ name: `${name}-${run}` })
      .returning({ id: schema.libraries.id });
    const [folder] = await db
      .insert(schema.libraryFolders)
      .values({ libraryId: row.id, path: `/e2e/${run}/${name}` })
      .returning({ id: schema.libraryFolders.id });
    libraryIds.push(row.id);
    return { libraryId: row.id, folderId: folder.id };
  }

  async function books(count: number, where = main, status: 'present' | 'missing' = 'present'): Promise<number[]> {
    const rows = await db
      .insert(schema.books)
      .values(
        Array.from({ length: count }, () => ({
          libraryId: where.libraryId,
          libraryFolderId: where.folderId,
          folderPath: `/e2e/${run}/${randomUUID()}`,
          status,
        })),
      )
      .returning({ id: schema.books.id });
    return rows.map((row) => row.id);
  }

  async function link(...bookIds: number[]): Promise<void> {
    const [group] = await db.insert(schema.bookLinkGroups).values({ leadBookId: bookIds[0] }).returning({ id: schema.bookLinkGroups.id });
    await db.insert(schema.bookLinks).values(bookIds.map((bookId) => ({ bookId, groupId: group.id })));
  }

  async function reader(): Promise<RequestUser> {
    const [row] = await db
      .insert(schema.users)
      .values({ username: `nu-${userIds.length}-${run}`, name: 'Next Up', passwordHash: 'x' })
      .returning({ id: schema.users.id });
    userIds.push(row.id);
    return { id: row.id, settings: {}, permissions: [], contentFilters: EMPTY_CONTENT_FILTER_RULES } as unknown as RequestUser;
  }

  const queue = async (user: RequestUser) => (await nextUp.getState(user)).bookIds;

  beforeAll(async () => {
    pool = new Pool(createPostgresClientConfig(process.env.DATABASE_URL!, { max: 4 }));
    db = drizzle(pool, { schema });
    repo = new NextUpRepository(db as never);
    const bookService = { resolveSelectionToIds: (dto: { bookIds?: number[] }) => Promise.resolve(dto.bookIds ?? []) };
    nextUp = new NextUpService(repo, bookService as never, { notify: () => undefined } as never);

    const achievementEvents = new AchievementEventsService();
    attemptEvents = new ReadingAttemptEventsService();
    attempts = new ReadingAttemptService(new ReadingAttemptRepository(db as never), attemptEvents);
    statuses = new UserBookStatusService(
      new UserBookStatusRepository(db as never),
      achievementEvents,
      new KoboStatusProjectionRepository(db as never),
      attempts,
    );
    new NextUpListener(achievementEvents, attemptEvents, nextUp).onModuleInit();

    main = await library('main');
    other = await library('other');
  });

  afterAll(async () => {
    if (userIds.length) await db.delete(schema.users).where(inArray(schema.users.id, userIds));
    if (libraryIds.length) await db.delete(schema.libraries).where(inArray(schema.libraries.id, libraryIds));
    await pool.end();
  });

  it('appends in order, keeps one entry per work, and lists every linked edition as a member', async () => {
    const user = await reader();
    const [a, a2, b, c] = await books(4);
    await link(a, a2);

    await nextUp.addBooks({ bookIds: [a, b] }, 'end', user);
    await nextUp.addBooks({ bookIds: [c, a2] }, 'end', user);

    const state = await nextUp.getState(user);
    expect(state.bookIds).toEqual([a, b, c]);
    expect(state.memberBookIds.sort((x, y) => x - y)).toEqual([a, a2, b, c].sort((x, y) => x - y));
    const stored = await repo.findStoredCollectionId(user.id);
    expect(stored).toBe(state.collectionId);
  });

  it('plays next by moving a queued work to the front, new books just behind it', async () => {
    const user = await reader();
    const [a, b, c, d] = await books(4);
    await nextUp.addBooks({ bookIds: [a, b, c] }, 'end', user);

    await nextUp.addBooks({ bookIds: [c] }, 'next', user);
    expect(await queue(user)).toEqual([c, a, b]);

    await nextUp.addBooks({ bookIds: [b, d] }, 'next', user);
    expect(await queue(user)).toEqual([b, d, c, a]);
  });

  it('reorders the books it is given among themselves and leaves the others in place', async () => {
    const user = await reader();
    const [a, b, c, d] = await books(4);
    await nextUp.addBooks({ bookIds: [a, b, c, d] }, 'end', user);

    await nextUp.reorder([d, b], user);

    expect(await queue(user)).toEqual([a, d, c, b]);
    await expect(nextUp.reorder([a, 999_999_999], user)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('removes every queued edition of the work of the book it is given', async () => {
    const user = await reader();
    const [a, a2, b] = await books(3);
    await link(a, a2);
    await nextUp.addBooks({ bookIds: [a, b] }, 'end', user);
    await repo.appendBooks((await nextUp.getState(user)).collectionId!, [a2]);

    await nextUp.removeBooks([a2], user);

    const state = await nextUp.getState(user);
    expect(state.bookIds).toEqual([b]);
    expect(state.memberBookIds).toEqual([b]);
  });

  it(`holds at most ${NEXT_UP_MAX_ENTRIES} works`, async () => {
    const user = await reader();
    const ids = await books(NEXT_UP_MAX_ENTRIES + 1);

    await expect(nextUp.addBooks({ bookIds: ids }, 'end', user)).rejects.toBeInstanceOf(BadRequestException);
    await nextUp.addBooks({ bookIds: ids.slice(0, NEXT_UP_MAX_ENTRIES) }, 'end', user);
    await expect(nextUp.addBooks({ bookIds: [ids[NEXT_UP_MAX_ENTRIES]] }, 'end', user)).rejects.toBeInstanceOf(BadRequestException);
    await nextUp.addBooks({ bookIds: [ids[0]] }, 'next', user);

    const queued = await queue(user);
    expect(queued).toHaveLength(NEXT_UP_MAX_ENTRIES);
    expect(queued[0]).toBe(ids[0]);
  });

  describe('a finished work leaves the queue', () => {
    it('when the status menu marks a linked edition read, from the stored queue only', async () => {
      const user = await reader();
      const [a, a2, b] = await books(3);
      await link(a, a2);
      await nextUp.addBooks({ bookIds: [a, b] }, 'end', user);
      const [shelf] = await db
        .insert(schema.collections)
        .values({ userId: user.id, name: `Shelf ${run}` })
        .returning({ id: schema.collections.id });
      await db.insert(schema.collectionBooks).values({ collectionId: shelf.id, bookId: a });

      await statuses.setManual(user.id, a2, 'read', 'UTC');

      await vi.waitFor(async () => expect(await queue(user)).toEqual([b]));
      expect(await db.select().from(schema.collectionBooks).where(eq(schema.collectionBooks.collectionId, shelf.id))).toHaveLength(1);
    });

    it('when reading progress reaches the finish threshold', async () => {
      const user = await reader();
      const [a, b] = await books(2);
      await nextUp.addBooks({ bookIds: [a, b] }, 'end', user);

      await statuses.autoUpdate(user.id, a, 100, 25, 98, { timeZone: 'UTC', origin: 'kobo' });

      await vi.waitFor(async () => expect(await queue(user)).toEqual([b]));
    });

    it('when the bulk status action marks it read', async () => {
      const user = await reader();
      const [a, b, c] = await books(3);
      await nextUp.addBooks({ bookIds: [a, b, c] }, 'end', user);

      await statuses.bulkSetManual(user.id, [a, c], 'read', {}, {}, 'UTC');

      await vi.waitFor(async () => expect(await queue(user)).toEqual([b]));
    });

    it('when a completed past read is added in the reading history, and not for an abandoned one', async () => {
      const user = await reader();
      const [a, b] = await books(2);
      await nextUp.addBooks({ bookIds: [a, b] }, 'end', user);

      await attempts.createHistorical(user.id, b, { startedOn: '2026-01-01', endedOn: '2026-01-20', outcome: 'abandoned' });
      await attempts.createHistorical(user.id, a, { startedOn: '2026-01-01', endedOn: '2026-01-20', outcome: 'completed' });

      await vi.waitFor(async () => expect(await queue(user)).toEqual([b]));
    });

    it('when the Hardcover import marks it read, and not for the reads it imports before that', async () => {
      const user = await reader();
      const [a, b] = await books(2);
      await nextUp.addBooks({ bookIds: [a, b] }, 'end', user);

      await attempts.importExternalRead(user.id, a, {
        provider: 'hardcover',
        externalId: `hc-${run}`,
        startedOn: '2026-01-01',
        endedOn: '2026-01-20',
      });
      expect(await statuses.findOne(user.id, a)).toBeNull();
      expect(await queue(user)).toEqual([a, b]);

      await statuses.updateManual(user.id, a, { status: 'read' });

      await vi.waitFor(async () => expect(await queue(user)).toEqual([b]));
    });

    it('when an import writes it as read, and not when a newer local status wins', async () => {
      const user = await reader();
      const [a, b] = await books(2);
      await nextUp.addBooks({ bookIds: [a, b] }, 'end', user);
      await statuses.setManual(user.id, b, 'reading', 'UTC');
      const imports = new MigrationImportRepository(db as never);

      const finished = await imports.batchMergeUserBookStatuses([
        {
          userId: user.id,
          bookId: a,
          status: 'read',
          source: 'manual',
          sourceUpdatedAt: new Date('2025-01-01T00:00:00Z'),
          startedAt: null,
          finishedAt: null,
        },
        {
          userId: user.id,
          bookId: b,
          status: 'read',
          source: 'manual',
          sourceUpdatedAt: new Date('2000-01-01T00:00:00Z'),
          startedAt: null,
          finishedAt: null,
        },
      ]);
      expect(finished).toEqual([{ userId: user.id, bookId: a }]);
      attemptEvents.notifyFinished(
        user.id,
        finished.map((row) => row.bookId),
      );

      await vi.waitFor(async () => expect(await queue(user)).toEqual([b]));
    });

    it("never touches another user's collection that a forged stored id points at", async () => {
      const owner = await reader();
      const forger = await reader();
      const [a] = await books(1);
      await nextUp.addBooks({ bookIds: [a] }, 'end', owner);
      const ownerQueue = (await nextUp.getState(owner)).collectionId!;
      await repo.storeCollectionId(forger.id, ownerQueue);

      expect(await repo.removeWorksForUser(forger.id, [a])).toBe(0);
      expect((await nextUp.getState(forger)).collectionId).toBeNull();
      expect(await queue(owner)).toEqual([a]);
    });
  });

  it('shows the home shelf one card per work in queue order, without books the reader cannot see', async () => {
    const user = await reader();
    const dashboard = new DashboardRepository(db as never);
    const [a, a2, b, c] = await books(4);
    const [elsewhere] = await books(1, other);
    const [missing] = await books(1, main, 'missing');
    const [d] = await books(1);
    await link(a, a2);
    const [tag] = await db
      .insert(schema.tags)
      .values({ name: `hidden-${run}` })
      .returning({ id: schema.tags.id });
    await db.insert(schema.bookTags).values({ bookId: d, tagId: tag.id });
    await nextUp.addBooks({ bookIds: [c, elsewhere, missing, a, b, d] }, 'end', user);
    await repo.appendBooks((await nextUp.getState(user)).collectionId!, [a2]);
    const filters = { ...EMPTY_CONTENT_FILTER_RULES, excludeTagIds: [tag.id] };

    expect(await dashboard.findNextUpBookIds([main.libraryId], user.id, 20, filters)).toEqual([c, a, b]);
    expect(await dashboard.countNextUpBooks([main.libraryId], user.id, filters)).toBe(3);
    expect(await dashboard.findNextUpBookIds([main.libraryId, other.libraryId], user.id, 2)).toEqual([c, elsewhere]);
  });
});
