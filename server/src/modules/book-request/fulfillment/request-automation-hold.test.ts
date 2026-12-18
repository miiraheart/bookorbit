import { DEFAULT_BOOK_REQUEST_AUTOMATION_SETTINGS } from '@bookorbit/types';

import type { BookRequestRow } from '../../../db/schema';
import { workHoldStub } from '../../work-hold/testing/work-hold-stub';
import { WorkHoldService } from '../../work-hold/work-hold.service';
import { BOOK_REQUEST_DOWNLOAD_FAILED } from '../book-request-events.service';
import { RequestAutomationDrainService } from './request-automation-drain.service';
import { RequestAutomationService } from './request-automation.service';

type Deferral = { requestId: number; trigger: 'approval' | 'auto_approval' | 'retry' | 'periodic' };

function joined(id: number, overrides: Partial<BookRequestRow> = {}) {
  return {
    request: {
      id,
      title: 'Dune',
      status: 'approved',
      targetLibraryId: 2,
      mediaKind: 'ebook',
      authors: ['Frank Herbert'],
      ...overrides,
    } as BookRequestRow,
  };
}

function makeAutomation(hold = workHoldStub()) {
  const settings = {
    get: vi
      .fn()
      .mockResolvedValue({ ...DEFAULT_BOOK_REQUEST_AUTOMATION_SETTINGS, autoGrabEnabled: true, autoSearchEnabled: true, autoRetryEnabled: true }),
  };
  const requests = {
    findById: vi.fn((id: number) => Promise.resolve(joined(id))),
    findDueForResearch: vi.fn().mockResolvedValue([]),
  };
  const downloads = {
    findById: vi.fn().mockResolvedValue({ id: 11, requestId: 7, automated: true }),
    countAutomatedForRequest: vi.fn().mockResolvedValue(0),
    findTriedReleaseKeys: vi.fn().mockResolvedValue(new Set()),
  };
  const releases = {
    search: vi.fn().mockResolvedValue({
      releases: [],
      indexers: [],
      enabledIndexerCount: 1,
      configuredIndexerCount: 1,
      uncoveredIndexerCount: 0,
      searchedAt: '',
      cached: false,
    }),
  };
  const fulfillment = { grab: vi.fn().mockResolvedValue(undefined), setRequestStatus: vi.fn().mockResolvedValue(true) };
  const events = { on: vi.fn() };
  const notifier = { notifyApprovers: vi.fn().mockResolvedValue(undefined) };
  const searchDelay = { wait: vi.fn().mockResolvedValue(undefined) };
  const queue: Deferral[] = [];
  // A claim stands for a drain running that deferral's attempt; the row stays until the attempt is over.
  const claims = new Map<number, { token: string; at: number }>();
  let tokens = 0;
  const deferrals = {
    defer: vi.fn((requestId: number, trigger: Deferral['trigger']) => {
      if (!queue.some((entry) => entry.requestId === requestId)) queue.push({ requestId, trigger });
      claims.delete(requestId);
      return Promise.resolve();
    }),
    claimNext: vi.fn((staleBefore: Date) => {
      const entry = queue.find((candidate) => {
        const claim = claims.get(candidate.requestId);
        return !claim || claim.at < staleBefore.getTime();
      });
      if (!entry) return Promise.resolve(null);
      const token = `claim-${++tokens}`;
      claims.set(entry.requestId, { token, at: Date.now() });
      return Promise.resolve({ ...entry, claim: token });
    }),
    finish: vi.fn((requestId: number, claim: string) => {
      if (claims.get(requestId)?.token === claim) {
        claims.delete(requestId);
        queue.splice(
          queue.findIndex((entry) => entry.requestId === requestId),
          1,
        );
      }
      return Promise.resolve();
    }),
  };
  const automation = new RequestAutomationService(
    settings as never,
    requests as never,
    downloads as never,
    releases as never,
    fulfillment as never,
    events as never,
    notifier as never,
    searchDelay as never,
    hold as never,
    deferrals as never,
  );
  const drain = new RequestAutomationDrainService(hold as never, deferrals as never, automation, searchDelay as never);
  return { automation, drain, hold, settings, requests, downloads, releases, fulfillment, events, searchDelay, deferrals, queue, claims };
}

/** `considerRequest` is fire and forget, so a test lets its microtasks run. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
}

describe('request automation while work is held', () => {
  it.each(['approval', 'auto_approval'] as const)('defers an attempt set off by %s, searching nothing', async (trigger) => {
    const t = makeAutomation(workHoldStub(true));
    t.automation.considerRequest(7, trigger);
    await settle();

    expect(t.deferrals.defer).toHaveBeenCalledWith(7, trigger);
    expect(t.requests.findById).not.toHaveBeenCalled();
    expect(t.fulfillment.setRequestStatus).not.toHaveBeenCalled();
    expect(t.releases.search).not.toHaveBeenCalled();
  });

  it('defers the retry of a failed automated download instead of losing it', async () => {
    const t = makeAutomation(workHoldStub(true));
    t.automation.onModuleInit();
    const handler = t.events.on.mock.calls.find(([name]) => name === BOOK_REQUEST_DOWNLOAD_FAILED)![1] as (id: number) => void;
    handler(11);
    await settle();

    expect(t.deferrals.defer).toHaveBeenCalledWith(7, 'retry');
    expect(t.releases.search).not.toHaveBeenCalled();
  });

  it('skips the periodic sweep entirely while held', async () => {
    const t = makeAutomation(workHoldStub(true));
    await t.automation.sweepUnfulfilled();
    expect(t.requests.findDueForResearch).not.toHaveBeenCalled();
    expect(t.deferrals.defer).not.toHaveBeenCalled();
  });

  it('defers a periodic attempt when a hold lands mid-sweep', async () => {
    const t = makeAutomation();
    t.requests.findDueForResearch.mockImplementation(() => {
      t.hold.held = true;
      return Promise.resolve([{ id: 7 }]);
    });
    await t.automation.sweepUnfulfilled();

    expect(t.deferrals.defer).toHaveBeenCalledWith(7, 'periodic');
    expect(t.releases.search).not.toHaveBeenCalled();
  });

  it('runs attempts as usual when nothing is held', async () => {
    const t = makeAutomation();
    t.automation.considerRequest(7);
    await settle();
    expect(t.deferrals.defer).not.toHaveBeenCalled();
    expect(t.releases.search).toHaveBeenCalledTimes(1);
  });
});

describe('RequestAutomationDrainService', () => {
  it('runs each deferred attempt once, with its trigger, spaced like a sweep', async () => {
    const t = makeAutomation();
    t.queue.push({ requestId: 7, trigger: 'approval' }, { requestId: 8, trigger: 'retry' });
    const run = vi.spyOn(t.automation, 'runDeferred');

    await t.drain.drain();

    expect(run.mock.calls).toEqual([
      [7, 'approval'],
      [8, 'retry'],
    ]);
    expect(t.releases.search).toHaveBeenCalledTimes(2);
    expect(t.searchDelay.wait).toHaveBeenCalledTimes(1);
    expect(t.queue).toEqual([]);
  });

  it('drops a deferral whose request was cancelled meanwhile, searching nothing', async () => {
    const t = makeAutomation();
    t.requests.findById.mockResolvedValue(joined(7, { status: 'cancelled' }));
    t.queue.push({ requestId: 7, trigger: 'approval' });

    await t.drain.drain();

    expect(t.releases.search).not.toHaveBeenCalled();
    expect(t.fulfillment.setRequestStatus).not.toHaveBeenCalled();
    expect(t.queue).toEqual([]);
  });

  it('stops when work is held again, keeping what it had not reached', async () => {
    const t = makeAutomation();
    t.queue.push({ requestId: 7, trigger: 'approval' }, { requestId: 8, trigger: 'approval' });
    t.releases.search.mockImplementation(() => {
      t.hold.held = true;
      return Promise.resolve({ releases: [], indexers: [], enabledIndexerCount: 1, configuredIndexerCount: 1, uncoveredIndexerCount: 0 });
    });

    await t.drain.drain();

    expect(t.deferrals.claimNext).toHaveBeenCalledTimes(1);
    expect(t.queue).toEqual([{ requestId: 8, trigger: 'approval' }]);
  });

  it('keeps a request deferred again during the drain', async () => {
    const t = makeAutomation();
    t.queue.push({ requestId: 7, trigger: 'approval' });
    const run = vi.spyOn(t.automation, 'runDeferred').mockImplementation(async (id, trigger) => {
      t.hold.held = true;
      await t.deferrals.defer(id, trigger);
    });

    await t.drain.drain();

    expect(run).toHaveBeenCalledTimes(1);
    expect(t.queue).toEqual([{ requestId: 7, trigger: 'approval' }]);
  });

  it('keeps a deferral in place while its attempt runs, so a crash mid-attempt loses nothing', async () => {
    const t = makeAutomation();
    t.queue.push({ requestId: 7, trigger: 'approval' });
    let during: Deferral[] = [];
    vi.spyOn(t.automation, 'runDeferred').mockImplementation(() => {
      during = [...t.queue];
      return Promise.resolve();
    });

    await t.drain.drain();

    expect(during).toEqual([{ requestId: 7, trigger: 'approval' }]);
    expect(t.deferrals.finish).toHaveBeenCalledWith(7, 'claim-1');
    expect(t.queue).toEqual([]);
  });

  it('takes up a deferral that a run which stopped before this server started had claimed', async () => {
    const t = makeAutomation();
    t.queue.push({ requestId: 7, trigger: 'approval' });
    t.claims.set(7, { token: 'crashed', at: Date.now() - 60_000 });

    await t.drain.drain();

    expect(t.releases.search).toHaveBeenCalledTimes(1);
    expect(t.queue).toEqual([]);
  });

  it('leaves alone a deferral a live drain has claimed', async () => {
    const t = makeAutomation();
    t.queue.push({ requestId: 7, trigger: 'approval' });
    t.claims.set(7, { token: 'live', at: Date.now() + 60_000 });

    await t.drain.drain();

    expect(t.releases.search).not.toHaveBeenCalled();
    expect(t.queue).toEqual([{ requestId: 7, trigger: 'approval' }]);
  });

  it('runs one drain at a time', async () => {
    const t = makeAutomation();
    t.queue.push({ requestId: 7, trigger: 'approval' }, { requestId: 8, trigger: 'approval' });
    const run = vi.spyOn(t.automation, 'runDeferred');

    await Promise.all([t.drain.drain(), t.drain.drain()]);

    expect(run).toHaveBeenCalledTimes(2);
  });

  it('keeps draining past one attempt that throws', async () => {
    const t = makeAutomation();
    t.queue.push({ requestId: 7, trigger: 'approval' }, { requestId: 8, trigger: 'approval' });
    t.requests.findById.mockRejectedValueOnce(new Error('database blinked'));

    await t.drain.drain();

    expect(t.releases.search).toHaveBeenCalledTimes(1);
    expect(t.queue).toEqual([]);
  });

  it('drains what an earlier run left behind as soon as a restarted server finds no hold', async () => {
    const t = makeAutomation();
    const holds = {
      expireStale: vi.fn().mockResolvedValue([]),
      findActive: vi.fn().mockResolvedValue(null),
      acknowledge: vi.fn(),
      lift: vi.fn(),
    };
    const service = new WorkHoldService(holds as never, { notify: vi.fn() } as never);
    const drain = new RequestAutomationDrainService(service, t.deferrals as never, t.automation, t.searchDelay as never);
    drain.onModuleInit();
    t.queue.push({ requestId: 7, trigger: 'auto_approval' });

    await service.onApplicationBootstrap();
    await settle();

    expect(t.queue).toEqual([]);
    expect(t.releases.search).toHaveBeenCalledTimes(1);
    drain.onModuleDestroy();
  });

  it('leaves deferrals alone at restart while the hold is still on, and drains once it is released', async () => {
    const t = makeAutomation();
    const holds = {
      expireStale: vi.fn().mockResolvedValue([]),
      findActive: vi.fn().mockResolvedValue({ id: '00000000-0000-4000-8000-0000000000a1', expiresAt: new Date(), acknowledgedAt: null }),
      acknowledge: vi.fn().mockResolvedValue(undefined),
      lift: vi.fn(),
    };
    const service = new WorkHoldService(holds as never, { notify: vi.fn() } as never);
    const drain = new RequestAutomationDrainService(service, t.deferrals as never, t.automation, t.searchDelay as never);
    drain.onModuleInit();
    t.queue.push({ requestId: 7, trigger: 'approval' });

    await service.onApplicationBootstrap();
    await settle();
    expect(t.deferrals.claimNext).not.toHaveBeenCalled();

    holds.findActive.mockResolvedValue(null);
    await service.refresh();
    await settle();
    expect(t.queue).toEqual([]);
    drain.onModuleDestroy();
  });
});
