import { Permission } from '@bookorbit/types';

import { SERIES_CATALOG_REVIEW_URL, SeriesCatalogJobSource } from './series-catalog-job-source';

const user = (permissions: string[]) => ({ id: 4, active: true, isSuperuser: false, permissions }) as never;
const viewer = (permissions: string[]) => ({ user: user(permissions), access: { own: false, all: true } }) as never;
const run = (status: string, extra: Record<string, unknown> = {}) => ({
  id: 9,
  ownerUserId: null,
  scope: 'sweep',
  seriesId: null,
  status,
  done: 3,
  total: 10,
  failedCount: 1,
  needsYouCount: 2,
  calls: 6,
  errorCode: status === 'paused' ? 'provider_throttled' : null,
  pausedUntil: null,
  createdAt: new Date('2026-12-18T10:00:00Z'),
  startedAt: new Date('2026-12-18T10:00:01Z'),
  heartbeatAt: null,
  finishedAt: null,
  dismissedAt: null,
  requesterName: null,
  key: { prefix: [0, 0], suffix: [1], id: 9 },
  ...extra,
});

function setup() {
  const registry = { register: vi.fn() };
  const runs = {
    pageForJobs: vi.fn().mockResolvedValue([run('running')]),
    countForJobs: vi.fn().mockResolvedValue({ running: 1, queued: 0, paused: 0, failed: 0 }),
    findByIds: vi.fn(),
    cancel: vi.fn().mockResolvedValue({}),
    resumeNow: vi.fn(),
    enqueue: vi.fn(),
    dismiss: vi.fn(),
  };
  const repo = { ambiguousCount: vi.fn().mockResolvedValue({ count: 3, since: new Date('2026-12-18T09:00:00Z') }) };
  const libraries = { findEditableLibraryIds: vi.fn().mockResolvedValue([14]) };
  const changes = { notify: vi.fn() };
  return {
    source: new SeriesCatalogJobSource(registry as never, runs as never, repo as never, libraries as never, changes as never),
    runs,
    repo,
    changes,
  };
}

const query = (view: string) => ({ view, owner: { id: 4, ownerless: true }, cutoffAt: new Date(0), after: null, typeIndex: 13, limit: 50 }) as never;

describe('SeriesCatalogJobSource', () => {
  it('shows to people who manage the providers or the settings, and gives an editor no view of everyone', () => {
    const { source } = setup();
    expect(source.access(user([Permission.ManageMetadataConfig]))).toEqual({ own: false, all: true });
    expect(source.access(user([Permission.ManageAppSettings]))).toEqual({ own: false, all: true });
    expect(source.access(user([Permission.LibraryEditMetadata]))).toEqual({ own: false, all: false });
  });

  it('lists runs with their progress, failures and series to pick', async () => {
    const { source } = setup();
    const [row] = await source.list(query('queue'), viewer([Permission.LibraryEditMetadata]));
    expect(row!.item).toMatchObject({ kind: 'sweep', status: 'running', done: 3, total: 10, extra: { failed: 1, review: 2 } });
  });

  it('stands one row for every series waiting for a person, opening the review, and only for those who may pick', async () => {
    const { source } = setup();
    const [row] = await source.list(query('needs-you'), viewer([Permission.LibraryEditMetadata]));
    expect(row!.item).toMatchObject({ shape: 'queue', status: 'needs-you', reason: 'series_ambiguous', extra: { review: 3 } });
    expect((await source.describe([row!])).get('review')!.url).toBe(SERIES_CATALOG_REVIEW_URL);
    expect(await source.list(query('needs-you'), viewer([Permission.ManageMetadataConfig]))).toEqual([]);
    expect(await source.counts({ owner: null, cutoffAt: new Date(0) } as never, viewer([Permission.LibraryEditMetadata]))).toMatchObject({
      needsYou: 1,
      queue: 1,
    });
  });

  it('offers cancel while running, resume while paused, and retry or dismiss once failed', () => {
    const { source } = setup();
    const actions = (status: string) => source.actions({ nativeId: '9', key: {} as never, run: run(status) as never, item: {} as never }).actions;
    expect(actions('running')).toEqual(['cancel']);
    expect(actions('paused')).toEqual(['cancel', 'resume']);
    expect(actions('failed')).toEqual(['retry', 'dismiss']);
    expect(actions('completed')).toEqual([]);
  });

  it('counts only the series to pick in libraries the viewer may edit', async () => {
    const { source, repo } = setup();
    await source.list(query('needs-you'), viewer([Permission.LibraryEditMetadata]));
    await source.counts({ owner: null, cutoffAt: new Date(0) } as never, viewer([Permission.LibraryEditMetadata]));
    expect(repo.ambiguousCount.mock.calls).toEqual([[[14]], [[14]]]);
  });

  it('offers no resume on a run that used its share of the day, since it would only pause again', () => {
    const { source } = setup();
    const row = { nativeId: '9', key: {} as never, run: run('paused', { errorCode: 'daily_budget' }) as never, item: {} as never };
    expect(source.actions(row).actions).toEqual(['cancel']);
  });

  it('refuses an action to a viewer who may not see the runs', async () => {
    const { source, runs } = setup();
    runs.findByIds.mockResolvedValue([run('running')]);
    const editor = { user: user([Permission.LibraryEditMetadata]), access: { own: false, all: false } } as never;
    expect(await source.act('cancel', ['9'], editor)).toEqual([{ id: '9', outcome: 'not-found', status: null }]);
    expect(runs.cancel).not.toHaveBeenCalled();
  });

  it('retries a failed run as the same work, a new run of its scope, and leaves Failed', async () => {
    const { source, runs, changes } = setup();
    runs.findByIds.mockResolvedValue([run('failed', { scope: 'series', seriesId: 7367 })]);

    const [result] = await source.act('retry', ['9'], viewer([Permission.LibraryEditMetadata]));

    expect(result).toMatchObject({ outcome: 'done' });
    expect(runs.enqueue).toHaveBeenCalledWith('series', 7367, null);
    expect(runs.dismiss).toHaveBeenCalledWith(9);
    expect(changes.notify).toHaveBeenCalled();
  });
});
