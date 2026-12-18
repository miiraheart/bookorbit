import { drizzle } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { WorkHoldRepository } from './work-hold.repository';

const HOLD = '00000000-0000-4000-8000-0000000000a1';
const CUTOFF = new Date('2026-12-11T10:00:00.000Z');

/** What the repository sends to Postgres, read off a client that answers with no rows. */
function makeRepository() {
  const query = vi.fn().mockResolvedValue({ rows: [] });
  const repository = new WorkHoldRepository(drizzle({ client: { query } as never, schema }));
  const sent = (call = 0) => {
    const [first, params] = query.mock.calls[call] as [{ text: string; values?: unknown[] } | string, unknown[] | undefined];
    return typeof first === 'string' ? { text: first, params: params ?? [] } : { text: first.text, params: first.values ?? params ?? [] };
  };
  return { repository, query, sent };
}

describe('WorkHoldRepository', () => {
  it('expires active holds past their expiry by the database clock, and returns their ids', async () => {
    const { repository, sent } = makeRepository();
    await repository.expireStale();
    const { text, params } = sent();
    expect(text).toMatch(/^update "work_holds" set "status" = \$1, "ended_at" = now\(\), "end_reason" = \$2/);
    expect(text).toContain('"work_holds"."expires_at" <= now()');
    expect(text).toContain('returning "id"');
    expect(params).toEqual(['expired', 'expired', 'active']);
  });

  it('reads the one active hold that has not run out', async () => {
    const { repository, sent } = makeRepository();
    await expect(repository.findActive()).resolves.toBeNull();
    const { text, params } = sent();
    expect(text).toContain('"work_holds"."expires_at" > now()');
    expect(text).toContain('limit $2');
    expect(params).toEqual(['active', 1]);
  });

  it('acknowledges a hold only once', async () => {
    const { repository, sent } = makeRepository();
    await repository.acknowledge(HOLD);
    const { text, params } = sent();
    expect(text).toMatch(/^update "work_holds" set "acknowledged_at" = now\(\)/);
    expect(text).toContain('"work_holds"."acknowledged_at" is null');
    expect(params).toEqual([HOLD]);
  });

  it('lifts only an active hold and records who lifted it', async () => {
    const { repository, query, sent } = makeRepository();
    query.mockResolvedValueOnce({ rows: [[HOLD]] });
    await expect(repository.lift(HOLD, 4)).resolves.toBe(true);
    const { text, params } = sent();
    expect(text).toMatch(/set "status" = \$1, "ended_at" = now\(\), "ended_by_user_id" = \$2, "end_reason" = \$3/);
    expect(params).toEqual(['cancelled', 4, 'lifted', HOLD, 'active']);
    await expect(repository.lift(HOLD, 4)).resolves.toBe(false);
  });

  it('reads the Queue as active holds in the paused band, typed so Postgres can order by them', async () => {
    const { repository, sent } = makeRepository();
    await repository.pageForJobs({ view: 'queue', cutoffAt: CUTOFF, after: null, typeIndex: 12, limit: 51 });
    const { text } = sent();
    expect(text).toContain('where "work_holds"."status" = $');
    expect(text).toMatch(
      /order by \$\d+::int asc, \$\d+::int asc, \(extract\(epoch from "work_holds"."created_at"\) \* 1000000\)::bigint asc, "work_holds"."id" asc/,
    );
  });

  it('pages the Queue after a cursor with the keyset helper', async () => {
    const { repository, sent } = makeRepository();
    await repository.pageForJobs({
      view: 'queue',
      cutoffAt: CUTOFF,
      after: { prefix: [2, 0], suffix: [5], id: HOLD, typeIndex: 12 },
      typeIndex: 12,
      limit: 51,
    });
    const { text } = sent();
    expect(text).toContain('"work_holds"."id" > $');
    expect(text).toContain('::uuid');
  });

  it('reads Failed as expired holds inside the window, newest end first', async () => {
    const { repository, sent } = makeRepository();
    await repository.pageForJobs({ view: 'failed', cutoffAt: CUTOFF, after: null, typeIndex: 12, limit: 51 });
    const { text, params } = sent();
    expect(text).toContain('"work_holds"."ended_at" > $');
    expect(text).toContain('order by "work_holds"."ended_at" desc, "work_holds"."id" desc');
    expect(params).toContain('expired');
  });

  it('reads History as released and lifted holds, and expired ones past the window', async () => {
    const { repository, sent } = makeRepository();
    await repository.pageForJobs({
      view: 'history',
      cutoffAt: CUTOFF,
      after: { prefix: [9], suffix: [], id: HOLD, typeIndex: 12 },
      typeIndex: 12,
      limit: 51,
    });
    const { text, params } = sent();
    expect(text).toContain('"work_holds"."status" in ($');
    expect(text).toContain('"work_holds"."ended_at" <= $');
    expect(text).toContain("timestamptz 'epoch'");
    expect(params).toEqual(expect.arrayContaining(['released', 'cancelled', 'expired']));
  });

  it('has nothing in Needs you', async () => {
    const { repository, query } = makeRepository();
    await expect(repository.pageForJobs({ view: 'needs-you', cutoffAt: CUTOFF, after: null, typeIndex: 12, limit: 51 })).resolves.toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });

  it('counts active holds and expired ones inside the window in one query', async () => {
    const { repository, query, sent } = makeRepository();
    query.mockResolvedValueOnce({ rows: [[1, 2]] });
    await expect(repository.countForJobs(CUTOFF)).resolves.toEqual({ active: 1, failed: 2 });
    expect(sent().text).toMatch(
      /^select count\(\*\) filter \(where "status" = 'active'\), count\(\*\) filter \(where \("work_holds"\."status" = \$1 and "work_holds"\."ended_at" > \$2\)\) from "work_holds"/,
    );
  });
});
