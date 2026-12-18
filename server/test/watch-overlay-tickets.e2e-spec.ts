/**
 * Watch media-overlay ticket rows against a real Postgres: a ticket's hrefs are read back only by its own user while
 * it lives, and issuing a ticket drops the expired ones.
 */
import { randomUUID } from 'crypto';

import { eq, inArray } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import { WatchOverlayTicketsRepository } from '../src/modules/watch-download/watch-overlay-tickets.repository';

type Db = NodePgDatabase<typeof schema>;

describe('Watch overlay tickets (e2e)', { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: Db;
  let repo: WatchOverlayTicketsRepository;
  const tag = randomUUID().slice(0, 8);
  const userIds: number[] = [];

  async function user(name: string) {
    const [row] = await db
      .insert(schema.users)
      .values({ username: `wot-${tag}-${name}`, name, passwordHash: 'x', active: true, isSuperuser: false })
      .returning({ id: schema.users.id });
    userIds.push(row!.id);
    return row!.id;
  }

  beforeAll(() => {
    pool = new Pool(createPostgresClientConfig(process.env.DATABASE_URL!, { max: 2 }));
    db = drizzle(pool, { schema });
    repo = new WatchOverlayTicketsRepository(db as never);
  });

  afterAll(async () => {
    if (userIds.length) await db.delete(schema.users).where(inArray(schema.users.id, userIds));
    await pool.end();
  });

  it('reads a live ticket back for its own user only, keeps a long list whole, and drops expired tickets on the next issue', async () => {
    const owner = await user('owner');
    const other = await user('other');
    const now = new Date();
    const hrefs = Array.from({ length: 900 }, (_, i) => `OEBPS/audio/chapter-${i}.mp3`);
    const live = await repo.create({ userId: owner, bookId: 10, fileId: 31, hrefs, expiresAt: new Date(now.getTime() + 60_000) }, now);
    expect(await repo.hrefs(live, owner, now)).toEqual(hrefs);
    expect(await repo.hrefs(live, other, now)).toBeNull();
    expect(await repo.hrefs(live, owner, new Date(now.getTime() + 120_000))).toBeNull();

    const old = await repo.create(
      { userId: owner, bookId: 10, fileId: 31, hrefs: ['a.mp3'], expiresAt: new Date(now.getTime() - 1_000) },
      new Date(now.getTime() - 5_000),
    );
    await repo.create({ userId: other, bookId: 11, fileId: 32, hrefs: ['b.mp3'], expiresAt: new Date(now.getTime() + 60_000) }, now);
    const left = await db
      .select({ id: schema.watchOverlayTickets.id })
      .from(schema.watchOverlayTickets)
      .where(eq(schema.watchOverlayTickets.id, old));
    expect(left).toEqual([]);
    expect(await repo.hrefs(live, owner, now)).toEqual(hrefs);
  });
});
