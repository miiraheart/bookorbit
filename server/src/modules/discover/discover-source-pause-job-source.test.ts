import { Permission } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import type { JobViewer } from '../jobs/job-source';
import { JobSourceRegistry } from '../jobs/job-source.registry';
import { DiscoverSourcePauseJobSource } from './discover-source-pause-job-source';
import type { DiscoverStopPageRow } from './discover-source-stops.repository';

function user(id: number, permissions: Permission[] = [], isSuperuser = false): RequestUser {
  return { id, active: true, isSuperuser, permissions } as unknown as RequestUser;
}

const configurer = user(3, [Permission.ManageMetadataConfig]);
const settingsAdmin = user(2, [Permission.ManageAppSettings]);
const reader = user(9, [Permission.LibraryRead]);
const NOW = Date.parse('2026-12-24T10:00:00.000Z');
const STOPPED = new Date('2026-12-24T03:40:00.000Z');
const UNTIL = new Date('2026-12-25T03:30:00.000Z');

function stop(change: Partial<DiscoverStopPageRow> = {}): DiscoverStopPageRow {
  return {
    id: 4,
    source: 'checks',
    code: 'challenge',
    detail: 'bot challenge on /book/show/1',
    stoppedAt: STOPPED,
    until: UNTIL,
    runId: 12,
    key: { prefix: [2, 0], suffix: [1], id: 4 },
    ...change,
  };
}

function makeSource() {
  const registry = new JobSourceRegistry();
  const repo = {
    pageActive: vi.fn((): Promise<DiscoverStopPageRow[]> => Promise.resolve([stop()])),
    countActive: vi.fn(() => Promise.resolve(2)),
  };
  const source = new DiscoverSourcePauseJobSource(registry, repo as never);
  source.now = () => NOW;
  source.onModuleInit();
  return { source, registry, repo };
}

const viewer = (who: RequestUser, source: DiscoverSourcePauseJobSource): JobViewer => ({ user: who, access: source.access(who) });
const query = { owner: null, cutoffAt: new Date(NOW), after: null, typeIndex: 14, limit: 50 };

describe('DiscoverSourcePauseJobSource', () => {
  it('registers as its own type and shows only to those who run Discover or the server', () => {
    const { source, registry } = makeSource();
    expect(registry.get('discover-source-pause')).toBe(source);
    expect(source.access(configurer)).toEqual({ own: false, all: true });
    expect(source.access(settingsAdmin)).toEqual({ own: false, all: true });
    expect(source.access(reader)).toEqual({ own: false, all: false });
  });

  it('lists a stop still running as a paused row in the queue, with its code, its source and when it resumes', async () => {
    const { source, repo } = makeSource();
    const [row] = await source.list({ ...query, view: 'queue' });

    expect(repo.pageActive).toHaveBeenCalledWith({ now: new Date(NOW), after: null, typeIndex: 14, limit: 50 });
    expect(row).toMatchObject({ nativeId: '4', key: { prefix: [2, 0], id: 4 } });
    expect(row!.item).toMatchObject({
      kind: 'checks',
      status: 'paused',
      reason: 'challenge',
      pausedAt: STOPPED.toISOString(),
      finishedAt: null,
      requester: null,
      extra: { resumesAt: UNTIL.toISOString() },
    });
    expect(JSON.stringify(row!.item)).not.toContain('bot challenge on');
  });

  it('holds nothing in Failed, History or Needs you: a stop that ran out is gone', async () => {
    const { source, repo } = makeSource();
    for (const view of ['failed', 'history', 'needs-you'] as const) expect(await source.list({ ...query, view })).toEqual([]);
    expect(repo.pageActive).not.toHaveBeenCalled();
  });

  it('counts the running stops as paused work in the queue', async () => {
    const { source, repo } = makeSource();
    expect(await source.counts()).toEqual({ queue: 2, needsYou: 0, failed: 0, running: 0, queued: 0, paused: 2 });
    expect(repo.countActive).toHaveBeenCalledWith(new Date(NOW));
  });

  it('offers no action, says it resumes by itself, and refuses any action sent anyway', async () => {
    const { source } = makeSource();
    const [row] = await source.list({ ...query, view: 'queue' });
    expect(source.actions()).toEqual({ actions: [], note: 'resumes-itself' });
    expect(await source.act('cancel', ['4', 'x'])).toEqual([
      { id: '4', outcome: 'refused', status: null },
      { id: 'x', outcome: 'refused', status: null },
    ]);
    const described = await source.describe([row!], viewer(configurer, source));
    expect(described.get('4')).toMatchObject({ url: '/settings/account/discover' });
    expect((await source.describe([row!], viewer(settingsAdmin, source))).get('4')).toMatchObject({ url: null });
  });
});
