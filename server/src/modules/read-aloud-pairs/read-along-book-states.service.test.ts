import { Logger } from '@nestjs/common';

import { buildReadAlongCorpus, ReadAlongIndexView, ReadAlongMatchIndex } from './read-aloud-match-index';
import type { ReadAlongCorpusRow } from './read-aloud-match-index.repository';
import { audioRow, CORPUS, EDITOR, epubRow, fakePairsRepository } from './read-aloud-pairs.fixtures';
import { emptyReadAlongPairsStore } from './read-aloud-pairs-store';
import { READ_ALONG_BOOK_STATES_BOOT_DELAY_MS, ReadAlongBookStatesService } from './read-along-book-states.service';
import type { ReadAlongBookStatesSnapshot } from './read-along-book-states.store';

const ROWS: ReadAlongCorpusRow[] = [
  ...CORPUS,
  audioRow(2254, 'Empire of Silence', ['Christopher Ruocchio']),
  epubRow(2699, 17, 'Empire of Silence', ['Christopher Ruocchio'], { language: 'en-US' }),
];

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}

type FakeRun = {
  id: number;
  status: string;
  trigger: string;
  errorCode: string | null;
  pairs: number | null;
  dismissedAt: Date | null;
  startedAt?: Date;
};

/** The run rows in memory, with the one-queued rule the unique index keeps in the database. */
function fakeRuns() {
  const rows: FakeRun[] = [];
  const add = (status: string, trigger: string) => {
    const row: FakeRun = { id: rows.length + 1, status, trigger, errorCode: null, pairs: null, dismissedAt: null };
    rows.push(row);
    return row;
  };
  return {
    rows,
    enqueue: vi.fn((trigger: string) => Promise.resolve(rows.some((row) => row.status === 'queued') ? false : !!add('queued', trigger))),
    start: vi.fn((trigger: string) => {
      const queued = rows.find((row) => row.status === 'queued');
      if (queued) Object.assign(queued, { status: 'running', startedAt: new Date() });
      return Promise.resolve(queued ?? Object.assign(add('running', trigger), { startedAt: new Date() }));
    }),
    complete: vi.fn((id: number, outcome: { pairs: number }) => {
      Object.assign(
        rows.find((row) => row.id === id)!,
        { status: 'completed', pairs: outcome.pairs },
      );
      return Promise.resolve();
    }),
    fail: vi.fn((id: number, errorCode: string) => {
      Object.assign(
        rows.find((row) => row.id === id)!,
        { status: 'failed', errorCode },
      );
      return Promise.resolve();
    }),
    failInterrupted: vi.fn((before: Date) => {
      const running = rows.filter((row) => row.status === 'running' && (row.startedAt ?? new Date(0)) < before);
      for (const row of running) Object.assign(row, { status: 'failed', errorCode: 'interrupted' });
      return Promise.resolve(running.length);
    }),
    dismissFailed: vi.fn((id: number) => {
      const row = rows.find((candidate) => candidate.id === id && candidate.status === 'failed' && !candidate.dismissedAt);
      if (row) row.dismissedAt = new Date();
      return Promise.resolve(row ?? null);
    }),
    prune: vi.fn(() => Promise.resolve(0)),
  };
}

function setup(options: { visible?: number[] } = {}) {
  const store = emptyReadAlongPairsStore();
  store.pairs['2254'] = { ebookBookId: 2699, ebookFileId: 26990, fileHash: null, pairedAt: '2026-11-26T10:00:00.000Z', pairedBy: 7 };
  const pairs = fakePairsRepository(store);
  const view = new ReadAlongIndexView(buildReadAlongCorpus(ROWS), new Set(ROWS.map((row) => row.id)));
  const index = { forAll: vi.fn(() => Promise.resolve(view)), onInvalidate: vi.fn(() => () => undefined), invalidate: vi.fn() };
  const files = {
    findReadAlongOutputs: vi.fn(() => Promise.resolve([])),
    findNarratedBookIds: vi.fn(() => Promise.resolve([] as number[])),
    findActiveJobIds: vi.fn(() => Promise.resolve(new Map<number, string>())),
    visibleBookIds: vi.fn(() => Promise.resolve(new Set(options.visible ?? ROWS.map((row) => row.id)))),
  };
  const saved: { value: ReadAlongBookStatesSnapshot | null } = { value: null };
  const states = {
    read: vi.fn(() => Promise.resolve(saved.value)),
    write: vi.fn((snapshot: ReadAlongBookStatesSnapshot) => {
      saved.value = snapshot;
      return Promise.resolve();
    }),
  };
  const libraries = { findAccessibleLibraryIds: vi.fn(() => Promise.resolve([14, 15, 16, 17, 18])) };
  const runs = fakeRuns();
  const jobChanges = { notify: vi.fn() };
  const service = new ReadAlongBookStatesService(
    pairs.repo as never,
    index as never,
    files as never,
    states as never,
    libraries as never,
    runs as never,
    jobChanges as never,
  );
  return { service, pairs, index, files, states, saved, libraries, runs, jobChanges };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ReadAlongBookStatesService', () => {
  it('writes the snapshot for every library', async () => {
    const { service, saved } = setup();
    await service.refresh();
    expect(saved.value).toMatchObject({ version: 2, pairs: [[2254, 2699, true]], suggestions: [[2238, 2614, true]], built: [] });
  });

  it('collapses refreshes asked for while one runs into a single rerun', async () => {
    const { service, index, states } = setup();
    const gate = deferred();
    const view = await index.forAll();
    index.forAll.mockImplementationOnce(() => gate.promise.then(() => view));
    const first = service.refresh();
    const second = service.refresh();
    const third = service.refresh();
    expect(second).toBe(first);
    expect(third).toBe(first);
    gate.resolve();
    await first;
    expect(states.write).toHaveBeenCalledTimes(2);
  });

  it('records each refresh as a run: one completed, then the ones asked for meanwhile as one queued run', async () => {
    const { service, index, runs, jobChanges } = setup();
    const gate = deferred();
    const view = await index.forAll();
    index.forAll.mockImplementationOnce(() => gate.promise.then(() => view));
    const first = service.refresh('boot');
    await vi.waitFor(() => expect(runs.rows).toHaveLength(1));
    expect(runs.rows[0]).toMatchObject({ status: 'running', trigger: 'boot' });
    void service.refresh('pair-write');
    void service.refresh('schedule');
    await vi.waitFor(() => expect(runs.rows).toHaveLength(2));
    expect(runs.rows[1]).toMatchObject({ status: 'queued', trigger: 'pair-write' });
    gate.resolve();
    await first;
    expect(runs.rows.map((row) => [row.status, row.trigger])).toEqual([
      ['completed', 'boot'],
      ['completed', 'pair-write'],
    ]);
    expect(runs.rows[0]!.pairs).toBe(1);
    expect(runs.prune).toHaveBeenCalledTimes(2);
    expect(jobChanges.notify).toHaveBeenCalledWith({ type: 'read-along-states', ownerId: null, state: true });
  });

  it('records a refresh that failed as a failed run, and a retry takes it out of Failed and runs again', async () => {
    const { service, index, runs } = setup();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    index.forAll.mockImplementationOnce(() => Promise.reject(new Error('database is gone')));
    await service.refresh('schedule');
    expect(runs.rows[0]).toMatchObject({ status: 'failed', errorCode: 'error' });

    const retried = await service.retry(1);
    expect(retried).toMatchObject({ id: 1 });
    expect(runs.rows[0]!.dismissedAt).not.toBeNull();
    await vi.waitFor(() => expect(runs.rows[1]).toMatchObject({ status: 'completed', trigger: 'retry' }));
    expect(await service.retry(1)).toBeNull();
  });

  it('still refreshes the states when the run row cannot be written', async () => {
    const { service, runs, states } = setup();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    runs.start.mockRejectedValueOnce(new Error('table missing'));
    await service.refresh();
    expect(states.write).toHaveBeenCalledTimes(1);
    expect(runs.complete).not.toHaveBeenCalled();
  });

  it('fails a refresh whose closing write was lost when the next one starts, so it never stays running', async () => {
    const { service, runs } = setup();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    runs.complete.mockRejectedValueOnce(new Error('connection reset'));
    await service.refresh('schedule');
    expect(runs.rows[0]).toMatchObject({ status: 'running' });
    await new Promise((resolve) => setTimeout(resolve, 2));
    await service.refresh('schedule');
    expect(runs.rows.map((row) => [row.status, row.errorCode])).toEqual([
      ['failed', 'interrupted'],
      ['completed', null],
    ]);
  });

  it('at boot, fails only the refreshes started before this server did, never one a boot hook just started', async () => {
    vi.useFakeTimers();
    const { service, runs, index } = setup();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    runs.rows.push({ id: 9, status: 'running', trigger: 'schedule', errorCode: null, pairs: null, dismissedAt: null, startedAt: new Date(0) });
    const gate = deferred();
    const view = await index.forAll();
    index.forAll.mockImplementationOnce(() => gate.promise.then(() => view));
    vi.advanceTimersByTime(5);
    const live = service.refresh('pair-write');
    await vi.waitFor(() => expect(runs.rows).toHaveLength(2));
    service.onApplicationBootstrap();
    await vi.waitFor(() => expect(runs.rows[0]).toMatchObject({ status: 'failed', errorCode: 'interrupted' }));
    expect(runs.rows[1]).toMatchObject({ status: 'running', trigger: 'pair-write' });
    gate.resolve();
    await live;
    expect(runs.rows[1]).toMatchObject({ status: 'completed' });
    service.onModuleDestroy();
  });

  it('marks a refresh left running by a stopped server as failed at boot', async () => {
    vi.useFakeTimers();
    const { service, runs } = setup();
    runs.rows.push({ id: 9, status: 'running', trigger: 'schedule', errorCode: null, pairs: null, dismissedAt: null });
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    service.onApplicationBootstrap();
    await vi.waitFor(() => expect(runs.rows[0]).toMatchObject({ status: 'failed', errorCode: 'interrupted' }));
    service.onModuleDestroy();
  });

  it('keeps the last snapshot and warns when a refresh fails', async () => {
    const { service, index, states, saved } = setup();
    await service.refresh();
    const kept = saved.value;
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    index.forAll.mockImplementationOnce(() => Promise.reject(new Error('database is gone')));
    await expect(service.refresh()).resolves.toBeUndefined();
    expect(saved.value).toBe(kept);
    expect(states.write).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('database is gone'));
  });

  it('answers a read after a pair write with the refreshed states', async () => {
    const { service, pairs, saved } = setup();
    await service.refresh();
    await pairs.repo.update((store) => {
      store.pairs['2238'] = { ebookBookId: 2614, ebookFileId: 26140, fileHash: null, pairedAt: '2026-11-28T10:00:00.000Z', pairedBy: 7 };
    });
    void service.refresh();
    const result = await service.forUser(EDITOR);
    expect(result.states).toMatchObject({ 2238: 'paired', 2614: 'paired' });
    expect(saved.value?.suggestions).toEqual([]);
  });

  it('restricts the answer to the books this user may open', async () => {
    const { service, files, libraries } = setup({ visible: [2254, 2238] });
    await service.refresh();
    const result = await service.forUser(EDITOR);
    expect(libraries.findAccessibleLibraryIds).toHaveBeenCalledWith(EDITOR);
    expect(files.visibleBookIds).toHaveBeenCalledWith(EDITOR, [14, 15, 16, 17, 18]);
    expect(result).toEqual({ states: { 2254: 'paired' }, both: [], pairWith: {} });
  });

  it('refreshes after boot and on every pair write, without blocking startup', () => {
    vi.useFakeTimers();
    const index = new ReadAlongMatchIndex({} as never, {} as never);
    const runs = fakeRuns();
    const service = new ReadAlongBookStatesService(
      {} as never,
      index,
      {} as never,
      {} as never,
      {} as never,
      runs as never,
      { notify: vi.fn() } as never,
    );
    const refresh = vi.spyOn(service, 'refresh').mockResolvedValue(undefined);
    service.onApplicationBootstrap();
    expect(refresh).not.toHaveBeenCalled();
    index.invalidate();
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(READ_ALONG_BOOK_STATES_BOOT_DELAY_MS);
    expect(refresh).toHaveBeenCalledTimes(2);
    service.onModuleDestroy();
    index.invalidate();
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});

describe('ReadAlongBookStatesService pruning', () => {
  it('drops the pair of an audiobook whose record was deleted before it builds the states', async () => {
    const { service, pairs, saved } = setup();
    pairs.state.fates.set(2254, { exists: false, mergedInto: null });

    await service.refresh();

    expect(pairs.state.store.pairs['2254']).toBeUndefined();
    expect(saved.value!.pairs.some(([audio]) => audio === 2254)).toBe(false);
  });

  it('writes nothing when every audiobook is still there', async () => {
    const { service, pairs } = setup();
    await service.refresh();
    expect(pairs.state.store.pairs['2254']).toBeDefined();
    expect(pairs.state.writes).toBe(0);
  });

  it('still refreshes the states when pruning fails, and says so', async () => {
    const { service, pairs, saved } = setup();
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    pairs.repo.pruneGoneAudiobooks = () => Promise.reject(new Error('lock wait timeout'));

    await service.refresh();

    expect(saved.value).toMatchObject({ version: 2, pairs: [[2254, 2699, true]] });
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^\[read_aloud\.pairs_prune\] \[fail\] .*error="lock wait timeout"/));
  });
});
