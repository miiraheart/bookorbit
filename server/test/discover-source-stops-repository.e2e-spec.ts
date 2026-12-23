/**
 * Discover source stops against a real Postgres: the stop still running per source, the count and the Jobs queue page
 * of running stops in the paused band, cursor paging without skips or repeats, and a stop that ran out leaving them.
 * The unit tests fake the repository; these run its SQL.
 */
import { inArray } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import * as schema from '../src/db/schema';
import { createPostgresClientConfig } from '../src/db/postgres-connection-config';
import { DiscoverSourceStopsRepository } from '../src/modules/discover/discover-source-stops.repository';

type Db = NodePgDatabase<typeof schema>;

const HOUR = 60 * 60 * 1000;

describe('Discover source stop queries (e2e)', { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: Db;
  let repo: DiscoverSourceStopsRepository;
  const ids: number[] = [];
  const now = new Date(Date.now() + 365 * 24 * HOUR);

  async function stopped(source: schema.DiscoverSourceStop['source'], stoppedAt: Date, until: Date, code: 'challenge' | 'throttled' = 'challenge') {
    const row = await repo.insert({ source, code, detail: `${code} on ${source}`, stoppedAt, until, runId: null });
    ids.push(row.id);
    return row;
  }

  beforeAll(() => {
    pool = new Pool(createPostgresClientConfig(process.env.DATABASE_URL!, { max: 4 }));
    db = drizzle(pool, { schema });
    repo = new DiscoverSourceStopsRepository(db as never);
  });

  afterAll(async () => {
    if (ids.length) await db.delete(schema.discoverSourceStops).where(inArray(schema.discoverSourceStops.id, ids));
    await pool.end();
  });

  it('answers the stop still running per source, the longest when two overlap, and none once it ran out', async () => {
    await stopped('noosfere', new Date(now.getTime() - 2 * HOUR), new Date(now.getTime() + HOUR));
    const longest = await stopped('noosfere', new Date(now.getTime() - HOUR), new Date(now.getTime() + 5 * HOUR), 'throttled');
    const checks = await stopped('checks', new Date(now.getTime() - HOUR), new Date(now.getTime() + 2 * HOUR));
    await stopped('paris', new Date(now.getTime() - 3 * HOUR), new Date(now.getTime() - HOUR));

    const active = new Map((await repo.active(now)).map((row) => [row.source, row]));
    expect(active.get('noosfere')).toMatchObject({ id: longest.id, code: 'throttled' });
    expect(active.get('checks')).toMatchObject({ id: checks.id });
    expect(active.has('paris')).toBe(false);
    expect(await repo.countActive(now)).toBe(3);
    expect(await repo.countActive(new Date(now.getTime() + 3 * HOUR))).toBe(1);
  });

  it('pages the running stops in the paused band, oldest stop first, by cursor without skipping or repeating one', async () => {
    const whole = await repo.pageActive({ now, after: null, typeIndex: 14, limit: 100 });
    expect(whole.map((row) => row.key.prefix)).toEqual(whole.map(() => [2, 0]));
    expect(whole.map((row) => row.stoppedAt.getTime())).toEqual([...whole.map((row) => row.stoppedAt.getTime())].sort((a, b) => a - b));
    expect(whole.every((row) => row.until > now)).toBe(true);

    const paged: number[] = [];
    let after = null as Parameters<DiscoverSourceStopsRepository['pageActive']>[0]['after'];
    for (let page = 0; page < 10; page += 1) {
      const rows = await repo.pageActive({ now, after, typeIndex: 14, limit: 1 });
      if (rows.length === 0) break;
      paged.push(rows[0]!.id);
      after = { ...rows[0]!.key, typeIndex: 14 };
    }
    expect(paged).toEqual(whole.map((row) => row.id));
  });
});
