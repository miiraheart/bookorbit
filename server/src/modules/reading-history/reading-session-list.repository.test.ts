import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';

import type { ReadingHistoryScope } from './reading-history.repository';
import { ReadingSessionListRepository } from './reading-session-list.repository';

const dialect = new PgDialect();
const SCOPE: ReadingHistoryScope = { userId: 7, libraryIds: [1, 2], contentFilters: undefined, timeZone: 'UTC' };
const NO_FILTER = { source: null, kind: null };

function makeRepo(rows: unknown[] = []) {
  const execute = vi.fn().mockResolvedValue({ rows });
  return { repo: new ReadingSessionListRepository({ execute } as never), execute };
}

function rendered(execute: ReturnType<typeof vi.fn>) {
  const query = dialect.sqlToQuery(execute.mock.calls[0]![0] as SQL);
  return { text: query.sql.replace(/\s+/g, ' '), params: query.params };
}

describe('ReadingSessionListRepository', () => {
  it('pages one reader sessions newest first inside the libraries they may see, then hydrates only that page', async () => {
    const { repo, execute } = makeRepo();

    await repo.list(SCOPE, NO_FILTER, 50, 25);

    const { text, params } = rendered(execute);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(text).toContain('"reading_sessions"."user_id" = $1');
    expect(text).toContain('"books"."library_id" in ($2, $3)');
    expect(text).toContain('order by "reading_sessions"."started_at" desc, "reading_sessions"."id" desc limit $4 offset $5');
    expect(params.slice(0, 5)).toEqual([7, 1, 2, 25, 50]);
    expect(text).toContain('from page join "reading_sessions" on "reading_sessions"."id" = page.id');
  });

  it('matches nothing when the reader can see no library', async () => {
    const { repo, execute } = makeRepo([{ total: 0 }]);

    await expect(repo.count({ ...SCOPE, libraryIds: [] }, NO_FILTER)).resolves.toBe(0);

    expect(rendered(execute).text).toContain('and false');
  });

  it('filters by source bucket without losing sessions whose source or device key is null', async () => {
    const bookorbit = makeRepo([{ total: 3 }]);
    await expect(bookorbit.repo.count(SCOPE, { source: 'bookorbit', kind: null })).resolves.toBe(3);
    const bookorbitQuery = rendered(bookorbit.execute);
    expect(bookorbitQuery.text).toContain(`coalesce("reading_sessions"."source_device_key", '') <> 'audiobookshelf'`);
    expect(bookorbitQuery.text).toContain('("reading_sessions"."source" is null or "reading_sessions"."source" not in ($4, $5, $6, $7, $8))');
    expect(bookorbitQuery.params.slice(3)).toEqual(['ios', 'watchos', 'android', 'koreader', 'kobo']);

    const audiobookshelf = makeRepo([{ total: 1 }]);
    await audiobookshelf.repo.count(SCOPE, { source: 'audiobookshelf', kind: null });
    expect(rendered(audiobookshelf.execute).text).toContain(`coalesce("reading_sessions"."source_device_key", '') = 'audiobookshelf'`);

    const ios = makeRepo([{ total: 1 }]);
    await ios.repo.count(SCOPE, { source: 'ios', kind: null });
    const iosQuery = rendered(ios.execute);
    expect(iosQuery.text).toContain(`<> 'audiobookshelf' and "reading_sessions"."source" = $4`);
    expect(iosQuery.params[3]).toBe('ios');
  });

  it('counts text to speech as listening', async () => {
    const listen = makeRepo([{ total: 1 }]);
    await listen.repo.count(SCOPE, { source: null, kind: 'listen' });
    const listenQuery = rendered(listen.execute);
    expect(listenQuery.text).toContain('"reading_sessions"."session_type" in ($4, $5)');
    expect(listenQuery.params.slice(3)).toEqual(['listen', 'tts']);

    const read = makeRepo([{ total: 1 }]);
    await read.repo.count(SCOPE, { source: null, kind: 'read' });
    expect(rendered(read.execute).text).toContain(`"reading_sessions"."session_type" not in ('listen', 'tts')`);
  });

  it('maps rows to items with the source bucket the statistics use', async () => {
    const { repo } = makeRepo([
      {
        id: 41,
        book_id: 9,
        title: 'Dune',
        authors: ['Frank Herbert'],
        series_name: 'Dune',
        series_index: '1',
        cover_version: new Date('2026-07-01T10:00:00.000Z'),
        format: 'm4b',
        session_type: 'listen',
        source: 'audiobookshelf',
        started_at: new Date('2026-07-02T20:00:00.000Z'),
        ended_at: new Date('2026-07-02T21:30:00.000Z'),
        duration_seconds: 5400,
        end_progress: 42.5,
      },
      {
        id: 42,
        book_id: 10,
        title: null,
        authors: null,
        session_type: 'odd',
        source: 'web',
        started_at: '2026-07-01T08:00:00Z',
        ended_at: '2026-07-01T08:10:00Z',
        duration_seconds: 600,
      },
    ]);

    const items = await repo.list(SCOPE, NO_FILTER, 0, 50);

    expect(items[0]).toEqual({
      id: 41,
      bookId: 9,
      title: 'Dune',
      authors: ['Frank Herbert'],
      seriesName: 'Dune',
      seriesIndex: '1',
      coverVersion: '2026-07-01T10:00:00.000Z',
      format: 'm4b',
      sessionType: 'listen',
      source: 'audiobookshelf',
      startedAt: '2026-07-02T20:00:00.000Z',
      endedAt: '2026-07-02T21:30:00.000Z',
      durationSeconds: 5400,
      endProgress: 42.5,
    });
    expect(items[1]).toMatchObject({ authors: [], sessionType: 'read', source: 'bookorbit', coverVersion: null, endProgress: null, format: null });
  });
});
