import { readFileSync } from 'fs';
import { join } from 'path';

import type { LibraryScopeService } from '../../common/library-scope/library-scope.service';
import type { GoodreadsSyncRun } from '../../db/schema';
import type { DiscoverFetchDeps } from '../goodreads-http/discover-fetcher';
import { DiscoverPace } from '../goodreads-http/discover-pace';
import type { GoodreadsMatchingRepository } from './goodreads-matching.repository';
import type { GoodreadsSyncRunsService } from './goodreads-sync-runs.service';
import { GoodreadsSyncService } from './goodreads-sync.service';
import type { GoodreadsRepository, GoodreadsSourceRow, IncomingItem } from './goodreads.repository';

const LIST = readFileSync(join(__dirname, '../discover/test-fixtures/list-show-best-books.html'), 'utf8').replace(
  /<a class="next_page"[^>]*>/g,
  '<span>',
);
const CHALLENGE = '<html><body><script>window.awsWafCookieDomainList = [];</script>captcha</body></html>';

function source(id: number, ref: string, overrides: Partial<GoodreadsSourceRow> = {}): GoodreadsSourceRow {
  const at = new Date(0);
  return {
    id,
    userId: 7,
    slug: `list-${ref}`,
    kind: 'list',
    ref,
    name: `List ${ref}`,
    nameLocked: false,
    own: false,
    syncEngine: 'app',
    readingStateMode: 'off',
    baselineAt: null,
    lastSyncedAt: null,
    previousSyncedAt: null,
    lastErrorCode: null,
    lastErrorMessage: null,
    lastErrorAt: null,
    syncRequestedAt: null,
    readSyncConfirmedAt: null,
    addedAt: at,
    updatedAt: at,
    ...overrides,
  };
}

function run(overrides: Partial<GoodreadsSyncRun> = {}): GoodreadsSyncRun {
  return { id: 41, userId: 7, trigger: 'manual', status: 'running', againRequestedAt: null, ...overrides } as GoodreadsSyncRun;
}

function setup(options: { sources?: GoodreadsSourceRow[]; pages?: Record<string, { status: number; body: string }>; joined?: boolean } = {}) {
  const pace = new DiscoverPace();
  const sources = {
    sources: vi.fn(() => Promise.resolve(options.sources ?? [source(1, '264')])),
    replaceSource: vi.fn((_id: number, _userId: number, _items: IncomingItem[], _now: Date, decide: (before: number) => string) =>
      Promise.resolve(decide(0) === 'accept' ? 'accepted' : 'refused'),
    ),
    adoptName: vi.fn(() => Promise.resolve()),
    updateSource: vi.fn(() => Promise.resolve()),
  };
  const matching = { match: vi.fn(() => Promise.resolve(new Map([['2767052', [12, 3]]]))) };
  const runs = {
    trackLiveRuns: vi.fn(),
    start: vi.fn(() => Promise.resolve({ run: run(), joined: options.joined ?? false })),
    progress: vi.fn(() => Promise.resolve()),
    heartbeat: vi.fn(() => Promise.resolve()),
    finish: vi.fn(() => Promise.resolve(run({ status: 'completed' }))),
    pauseRun: vi.fn(() => Promise.resolve()),
    duePaused: vi.fn(() => Promise.resolve([] as GoodreadsSyncRun[])),
    cancelUnfinished: vi.fn(() => Promise.resolve(run({ status: 'cancelled' }))),
  };
  const scope = { visibleIdsOrAllForUserId: vi.fn(() => Promise.resolve([5])) };
  const paths: string[] = [];
  const service = new GoodreadsSyncService(
    sources as unknown as GoodreadsRepository,
    matching as unknown as GoodreadsMatchingRepository,
    runs as unknown as GoodreadsSyncRunsService,
    pace,
    scope as unknown as LibraryScopeService,
  );
  const fetchDeps: DiscoverFetchDeps = {
    now: () => Date.now(),
    sleep: () => Promise.resolve(),
    fetch: (url) => {
      const path = url.replace('https://www.goodreads.com', '');
      paths.push(path);
      const answer = options.pages?.[path] ?? { status: 200, body: LIST };
      const res = new Response(answer.body, { status: answer.status });
      Object.defineProperty(res, 'url', { value: url });
      return Promise.resolve(res);
    },
  };
  service.fetchDeps = fetchDeps;
  service.onModuleInit();
  return { service, sources, matching, runs, scope, pace, paths };
}

describe('GoodreadsSyncService', () => {
  it('reads each followed list through the shared fetcher, stores its books with their copies, and ends completed', async () => {
    const { service, sources, matching, runs, scope, paths } = setup();
    expect(await service.request(7, 'manual')).toMatchObject({ id: 41 });
    await vi.waitFor(() => expect(runs.finish).toHaveBeenCalled());
    expect(paths).toEqual(['/list/show/264']);
    expect(scope.visibleIdsOrAllForUserId).toHaveBeenCalledWith(7);
    expect(matching.match).toHaveBeenCalledWith(expect.any(Array), [5]);
    const items = sources.replaceSource.mock.calls[0]![2];
    expect(items.find((item) => item.key === '2767052')).toMatchObject({ shelves: ['list'], bookIds: [12, 3] });
    expect(sources.adoptName).toHaveBeenCalledWith(1, 'Best Books Ever');
    expect(runs.finish).toHaveBeenCalledWith(expect.objectContaining({ id: 41 }), 'completed', null, {
      sourcesDone: 1,
      sourcesFailed: 0,
      itemsRead: items.length,
    });
  });

  it('notes a source that is gone, ends the pass failed when no source could be read, and keeps the books', async () => {
    const { service, sources, runs } = setup({ pages: { '/list/show/264': { status: 404, body: '' } } });
    await service.request(7, 'manual');
    await vi.waitFor(() => expect(runs.finish).toHaveBeenCalled());
    expect(sources.replaceSource).not.toHaveBeenCalled();
    expect(sources.updateSource).toHaveBeenCalledWith(1, expect.objectContaining({ lastErrorCode: 'not_found' }));
    expect(runs.finish).toHaveBeenCalledWith(expect.anything(), 'failed', 'all_sources_failed', { sourcesDone: 1, sourcesFailed: 1, itemsRead: 0 });
  });

  it('keeps a list whose page parsed to no books, as a suspect read, not an emptied list', async () => {
    const empty = LIST.replace(/<tr itemscope[\s\S]*<\/tr>/g, '');
    const { service, sources, runs } = setup({ pages: { '/list/show/264': { status: 200, body: empty } } });
    await service.request(7, 'manual');
    await vi.waitFor(() => expect(runs.finish).toHaveBeenCalled());
    expect(sources.replaceSource).not.toHaveBeenCalled();
    expect(sources.updateSource).toHaveBeenCalledWith(1, expect.objectContaining({ lastErrorCode: 'parse_suspect' }));
  });

  it('pauses every Goodreads caller on a bot check and parks the pass as paused, not failed', async () => {
    const { service, runs, pace } = setup({ pages: { '/list/show/264': { status: 200, body: CHALLENGE } } });
    await service.request(7, 'manual');
    await vi.waitFor(() => expect(runs.pauseRun).toHaveBeenCalled());
    expect(pace.isPaused(Date.now())).toBe(true);
    expect(runs.finish).not.toHaveBeenCalled();
    expect(runs.pauseRun.mock.calls[0]![1].getTime()).toBe(pace.pausedUntil);
  });

  it('asks nothing of Goodreads while the shared pause is on', async () => {
    const { service, runs, pace, paths } = setup();
    pace.pause(Date.now() + 60_000);
    await service.request(7, 'scheduled');
    await vi.waitFor(() => expect(runs.pauseRun).toHaveBeenCalled());
    expect(paths).toEqual([]);
  });

  it('joins a pass already running instead of starting a second one', async () => {
    const { service, runs, paths } = setup({ joined: true });
    expect(await service.request(7, 'manual')).toMatchObject({ id: 41 });
    expect(runs.heartbeat).not.toHaveBeenCalled();
    expect(paths).toEqual([]);
  });

  it('runs the next pass a request made during this one asked for', async () => {
    const { service, runs } = setup();
    runs.finish.mockResolvedValueOnce(run({ status: 'completed', againRequestedAt: new Date() }));
    await service.request(7, 'manual');
    await vi.waitFor(() => expect(runs.start).toHaveBeenCalledTimes(2));
    expect(runs.start.mock.calls[1]).toEqual([7, 'manual', 1]);
  });

  it('has nothing to run for an account without a source the app reads', async () => {
    const { service, runs } = setup({ sources: [source(1, '264', { syncEngine: 'script' }), source(2, '42', { kind: 'user' })] });
    expect(await service.request(7, 'manual')).toBeNull();
    expect(runs.start).not.toHaveBeenCalled();
  });

  it('stops a pass driven here at its next source, and ends at once a pass driven nowhere', async () => {
    const { service, runs } = setup();
    expect(await service.cancel(run({ id: 99, status: 'paused' }))).toBe('cancelled');
    expect(runs.cancelUnfinished).toHaveBeenCalledWith(expect.objectContaining({ id: 99 }));
  });

  it('resumes a paused pass whose wait is over, and ends one with nothing left to read', async () => {
    const due = setup();
    due.runs.duePaused.mockResolvedValue([run({ id: 5, status: 'paused', trigger: 'scheduled' })]);
    expect(await due.service.resumeDue()).toBe(1);
    expect(due.runs.start).toHaveBeenCalledWith(7, 'scheduled', 1);
    const empty = setup({ sources: [] });
    empty.runs.duePaused.mockResolvedValue([run({ id: 6, status: 'paused' })]);
    await empty.service.resumeDue();
    expect(empty.runs.cancelUnfinished).toHaveBeenCalledWith(expect.objectContaining({ id: 6 }));
  });
});
