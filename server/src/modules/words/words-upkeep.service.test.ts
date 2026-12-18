import { Logger } from '@nestjs/common';
import { NotificationType, Permission, type WordsUpkeepTask } from '@bookorbit/types';

import type { WordsUpkeepRunRow } from '../../db/schema';
import { ReversoUnavailableError } from './reverso/reverso.pacer';
import { WORDS_UPKEEP_STALE_MS, WordsUpkeepService } from './words-upkeep.service';

/** The run rows in memory, with the one-running-per-task rule the unique index keeps in the database. */
function fakeRuns() {
  const rows: WordsUpkeepRunRow[] = [];
  const add = (task: WordsUpkeepTask, trigger: 'schedule' | 'retry', status: WordsUpkeepRunRow['status'], createdAt = new Date()) => {
    const row: WordsUpkeepRunRow = { id: rows.length + 1, task, trigger, status, errorCode: null, createdAt, finishedAt: null, dismissedAt: null };
    rows.push(row);
    return row;
  };
  const end = (id: number, change: Partial<WordsUpkeepRunRow>) => {
    const row = rows.find((candidate) => candidate.id === id && candidate.status === 'running');
    if (row) Object.assign(row, { finishedAt: new Date(), ...change });
    return Promise.resolve();
  };
  return {
    rows,
    add,
    start: vi.fn((task: WordsUpkeepTask, trigger: 'schedule' | 'retry') =>
      Promise.resolve(rows.some((row) => row.task === task && row.status === 'running') ? null : add(task, trigger, 'running')),
    ),
    complete: vi.fn((id: number) => end(id, { status: 'completed' })),
    fail: vi.fn((id: number, errorCode: string) => end(id, { status: 'failed', errorCode })),
    failInterrupted: vi.fn((before: Date) => {
      const left = rows.filter((row) => row.status === 'running' && row.createdAt < before);
      for (const row of left) Object.assign(row, { status: 'failed', errorCode: 'interrupted', finishedAt: new Date() });
      return Promise.resolve(left.length);
    }),
    findByIds: vi.fn((ids: readonly number[]) => Promise.resolve(rows.filter((row) => ids.includes(row.id)))),
    dismissFailed: vi.fn((id: number) => {
      const row = rows.find((candidate) => candidate.id === id && candidate.status === 'failed' && candidate.dismissedAt === null);
      if (row) row.dismissedAt = new Date();
      return Promise.resolve(row ?? null);
    }),
    prune: vi.fn(() => Promise.resolve()),
  };
}

function setup(answer: () => Promise<{ translations: unknown[] }> = () => Promise.resolve({ translations: [{ text: 'house' }] })) {
  const runs = fakeRuns();
  const reverso = { translateWord: vi.fn(answer), skipRest: vi.fn() };
  const cache = { sweep: vi.fn(() => Promise.resolve(12)) };
  const audio = { sweepClips: vi.fn(() => Promise.resolve(3)) };
  const changes = { notify: vi.fn() };
  const notifications = { notify: vi.fn(() => Promise.resolve()) };
  const service = new WordsUpkeepService(reverso as never, cache as never, audio as never, runs as never, changes as never, notifications as never);
  return { service, runs, reverso, cache, audio, changes, notifications };
}

const down = () => Promise.reject(new ReversoUnavailableError({ state: 'unavailable', retryAt: null }));

beforeEach(() => vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

describe('WordsUpkeepService', () => {
  it('records a Reverso check that answered as completed, tells the Jobs page, and alerts nobody', async () => {
    const { service, runs, changes, notifications } = setup();
    expect(await service.reversoCheck()).toBe(true);
    expect(runs.rows).toMatchObject([{ task: 'reverso-check', trigger: 'schedule', status: 'completed', errorCode: null }]);
    expect(notifications.notify).not.toHaveBeenCalled();
    expect(changes.notify).toHaveBeenCalledWith({ type: 'words-upkeep', ownerId: null, state: true });
  });

  it('fails a Reverso check that got no answer with a stable code, and tells those who manage the server', async () => {
    const { service, runs, notifications } = setup(down);
    expect(await service.reversoCheck()).toBe(false);
    expect(runs.rows).toMatchObject([{ status: 'failed', errorCode: 'unavailable' }]);
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        type: NotificationType.WordsLookupsFailing,
        meta: { runId: 1, code: 'unavailable' },
        scope: { kind: 'permission', permission: Permission.ManageAppSettings },
      }),
    );
  });

  it('fails a check where a known word came back with no translation, and any other error as error', async () => {
    const empty = setup(() => Promise.resolve({ translations: [] }));
    await empty.service.reversoCheck();
    expect(empty.runs.rows[0]).toMatchObject({ status: 'failed', errorCode: 'no-translation' });
    const broken = setup(() => Promise.reject(new Error('socket hang up')));
    await broken.service.reversoCheck();
    expect(broken.runs.rows[0]).toMatchObject({ status: 'failed', errorCode: 'error' });
  });

  it('sweeps the lookup cache as its own task, and fails the sweep, without an alert, when it cannot run', async () => {
    const { service, runs, cache, audio, notifications } = setup();
    expect(await service.cacheSweep()).toBe(true);
    expect(cache.sweep).toHaveBeenCalledWith(expect.any(Date));
    // Sentence clips nobody played for as long are cleared in the same run.
    expect(audio.sweepClips).toHaveBeenCalledWith(cache.sweep.mock.calls[0]![0]);
    expect(runs.rows).toMatchObject([{ task: 'cache-sweep', status: 'completed' }]);
    cache.sweep.mockRejectedValueOnce(new Error('connection reset'));
    expect(await service.cacheSweep()).toBe(false);
    expect(runs.rows[1]).toMatchObject({ task: 'cache-sweep', status: 'failed', errorCode: 'error' });
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('never runs a task twice at once, but runs the two tasks side by side', async () => {
    let release: () => void = () => undefined;
    const { service, runs, reverso } = setup(() => new Promise((resolve) => (release = () => resolve({ translations: [{}] }))));
    const first = service.reversoCheck();
    await vi.waitFor(() => expect(runs.rows).toHaveLength(1));
    expect(await service.reversoCheck()).toBe(false);
    expect(await service.cacheSweep()).toBe(true);
    expect(reverso.translateWord).toHaveBeenCalledTimes(1);
    release();
    expect(await first).toBe(true);
    expect(runs.rows.map((row) => [row.task, row.status])).toEqual([
      ['reverso-check', 'completed'],
      ['cache-sweep', 'completed'],
    ]);
  });

  it('fails a run that lost its end once it is older than any run takes, before the next one starts', async () => {
    const { service, runs } = setup();
    runs.add('reverso-check', 'schedule', 'running', new Date(Date.now() - WORDS_UPKEEP_STALE_MS - 1000));
    expect(await service.reversoCheck()).toBe(true);
    expect(runs.rows.map((row) => [row.status, row.errorCode])).toEqual([
      ['failed', 'interrupted'],
      ['completed', null],
    ]);
  });

  it('never rejects: a run whose row cannot be written, or whose end cannot be written, only logs', async () => {
    const { service, runs } = setup(down);
    runs.start.mockRejectedValueOnce(new Error('table missing'));
    await expect(service.reversoCheck()).resolves.toBe(false);
    runs.fail.mockRejectedValueOnce(new Error('connection reset'));
    await expect(service.reversoCheck()).resolves.toBe(false);
  });

  it('at boot, fails only the runs a stopped server left running, never one started since', async () => {
    const { service, runs, changes } = setup();
    runs.add('cache-sweep', 'schedule', 'running', new Date(0));
    await service.onApplicationBootstrap();
    expect(runs.failInterrupted.mock.calls[0]![0].getTime()).toBeLessThanOrEqual(Date.now());
    expect(runs.rows[0]).toMatchObject({ status: 'failed', errorCode: 'interrupted' });
    expect(changes.notify).toHaveBeenCalledWith({ type: 'words-upkeep', ownerId: null, state: true });
  });

  it('retries a failed Reverso check now, past any rest the last failure set; the failed run leaves Failed', async () => {
    let fail = true;
    const { service, runs, reverso } = setup(() => (fail ? down() : Promise.resolve({ translations: [{}] })));
    await service.reversoCheck();
    fail = false;
    expect(await service.retry(1)).toMatchObject({ id: 1 });
    expect(reverso.skipRest).toHaveBeenCalled();
    await vi.waitFor(() => expect(runs.rows[1]).toMatchObject({ task: 'reverso-check', trigger: 'retry', status: 'completed' }));
    expect(runs.rows[0]!.dismissedAt).not.toBeNull();
    expect(await service.retry(1)).toBeNull();
    expect(await service.retry(2)).toBeNull();
  });

  it('refuses a retry while the task is running, and leaves the failed run in Failed', async () => {
    const { service, runs } = setup();
    runs.add('reverso-check', 'schedule', 'failed');
    runs.add('reverso-check', 'schedule', 'running');
    expect(await service.retry(1)).toBeNull();
    expect(runs.rows[0]!.dismissedAt).toBeNull();
    expect(runs.rows).toHaveLength(2);
  });

  it('dismisses a failed run without running another', async () => {
    const { service, runs, reverso } = setup();
    runs.add('reverso-check', 'schedule', 'failed');
    expect(await service.dismiss(1)).toMatchObject({ id: 1 });
    expect(await service.dismiss(1)).toBeNull();
    expect(reverso.translateWord).not.toHaveBeenCalled();
  });
});
