import { Logger } from '@nestjs/common';

import { BookChangesService } from '../../common/book-changes/book-changes.service';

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

function setup(options: { visible?: number[]; editable?: number[] } = {}) {
  const store = emptyReadAlongPairsStore();
  store.pairs['2254'] = { ebookBookId: 2699, ebookFileId: 26990, fileHash: null, pairedAt: '2026-11-26T10:00:00.000Z', pairedBy: 7 };
  const pairs = fakePairsRepository(store);
  const view = new ReadAlongIndexView(buildReadAlongCorpus(ROWS), new Set(ROWS.map((row) => row.id)));
  const index = { forAll: vi.fn(() => Promise.resolve(view)), onInvalidate: vi.fn(() => () => undefined), invalidate: vi.fn() };
  const files = {
    findReadAlongOutputs: vi.fn(() => Promise.resolve([])),
    findNarratedBookIds: vi.fn<(among?: readonly number[]) => Promise<number[]>>(() => Promise.resolve([])),
    findActiveJobIds: vi.fn(() => Promise.resolve(new Map<number, string>())),
    visibleBookIds: vi.fn(() => Promise.resolve(new Set(options.visible ?? ROWS.map((row) => row.id)))),
    libraryIdsOf: vi.fn((ids: readonly number[]) =>
      Promise.resolve(new Map(ids.flatMap((id) => ROWS.filter((row) => row.id === id).map((row) => [id, row.library_id] as const)))),
    ),
  };
  const saved: { value: ReadAlongBookStatesSnapshot | null } = { value: null };
  const states = {
    read: vi.fn(() => Promise.resolve(saved.value)),
    write: vi.fn((snapshot: ReadAlongBookStatesSnapshot) => {
      saved.value = snapshot;
      return Promise.resolve();
    }),
  };
  const libraries = {
    findAccessibleLibraryIds: vi.fn(() => Promise.resolve([14, 15, 16, 17, 18])),
    findEditableLibraryIds: vi.fn(() => Promise.resolve(options.editable ?? [14, 15, 16, 17, 18])),
  };
  const bookChanges = new BookChangesService();
  const service = new ReadAlongBookStatesService(
    pairs.repo as never,
    index as never,
    files as never,
    states as never,
    libraries as never,
    bookChanges,
  );
  return { service, pairs, index, files, states, saved, libraries, bookChanges };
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

  it('offers to pair a book only with an audiobook in a library this user may edit', async () => {
    const editor = setup();
    await editor.service.refresh();
    const offered = (await editor.service.forUser(EDITOR)).pairWith;
    expect(Object.keys(offered).length).toBeGreaterThan(0);

    const viewer = setup({ editable: [] });
    await viewer.service.refresh();
    const result = await viewer.service.forUser(EDITOR);
    expect(result.pairWith).toEqual({});
    expect(Object.values(result.states)).toContain('pairable');
  });

  it('reads the libraries of the suggested audiobooks only, never the whole library index, to answer a person', async () => {
    const { service, index, files } = setup();
    await service.refresh();
    index.forAll.mockClear();
    await service.forUser(EDITOR);
    expect(index.forAll).not.toHaveBeenCalled();
    expect(files.libraryIdsOf).toHaveBeenCalledWith([2238]);
  });

  it('refreshes after boot and on every pair write, without blocking startup', () => {
    vi.useFakeTimers();
    const index = new ReadAlongMatchIndex({} as never, {} as never);
    const service = new ReadAlongBookStatesService({} as never, index, {} as never, {} as never, {} as never, new BookChangesService());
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

describe('ReadAlongBookStatesService and read-along files', () => {
  function narrated(files: ReturnType<typeof setup>['files'], ids: number[]) {
    files.findNarratedBookIds.mockImplementation((among?: readonly number[]) =>
      Promise.resolve(among ? ids.filter((id) => among.includes(id)) : ids),
    );
  }

  it('shows a published read-along as ready to the next read, without waiting for the next interval', async () => {
    const { service, files, bookChanges } = setup();
    service.onApplicationBootstrap();
    await service.refresh();
    narrated(files, [2254]);

    bookChanges.notify({ bookIds: [2254] });
    const result = await service.forUser(EDITOR);

    expect(result.states[2254]).toBe('ready');
    service.onModuleDestroy();
  });

  it('drops the ready state of a book whose read-along file was deleted', async () => {
    const { service, files, bookChanges, saved } = setup();
    narrated(files, [2254]);
    service.onApplicationBootstrap();
    await service.refresh();
    expect(saved.value?.built).toEqual([2254]);
    narrated(files, []);

    bookChanges.notify({ bookIds: [2254] });
    const result = await service.forUser(EDITOR);

    expect(result.states[2254]).toBe('paired');
    expect(saved.value?.built).toEqual([]);
    service.onModuleDestroy();
  });

  it('leaves the snapshot alone when a changed book keeps its read-along state', async () => {
    const { service, files, bookChanges, states } = setup();
    narrated(files, [2254]);
    service.onApplicationBootstrap();
    await service.refresh();

    bookChanges.notify({ bookIds: [2254, 2238] });
    bookChanges.notify({ userId: 7 });
    await service.forUser(EDITOR);

    expect(files.findNarratedBookIds).toHaveBeenLastCalledWith([2254, 2238]);
    expect(states.write).toHaveBeenCalledTimes(1);
    service.onModuleDestroy();
  });

  it('still refreshes when a refresh is asked for while a check runs', async () => {
    const { service, files, bookChanges, states } = setup();
    service.onApplicationBootstrap();
    await service.refresh();
    const gate = deferred();
    files.findNarratedBookIds.mockImplementationOnce(() => gate.promise.then(() => []));

    bookChanges.notify({ bookIds: [2238] });
    const refreshed = service.refresh();
    gate.resolve();
    await refreshed;

    expect(states.write).toHaveBeenCalledTimes(2);
    service.onModuleDestroy();
  });

  it('patches the ready list alone, without rebuilding every pair and suggestion', async () => {
    const { service, files, bookChanges, index, saved } = setup();
    service.onApplicationBootstrap();
    await service.refresh();
    const suggestions = saved.value?.suggestions;
    index.forAll.mockClear();
    narrated(files, [2254]);

    bookChanges.notify({ bookIds: [2254] });
    await service.forUser(EDITOR);

    expect(index.forAll).not.toHaveBeenCalled();
    expect(saved.value?.built).toEqual([2254]);
    expect(saved.value?.suggestions).toBe(suggestions);
    service.onModuleDestroy();
  });

  it('shows a change announced while a refresh runs to the read that follows', async () => {
    const { service, files, bookChanges, states, saved } = setup();
    service.onApplicationBootstrap();
    await service.refresh();
    const gate = deferred();
    states.write.mockImplementationOnce((snapshot: ReadAlongBookStatesSnapshot) =>
      gate.promise.then(() => {
        saved.value = snapshot;
      }),
    );
    const refreshing = service.refresh();
    await vi.waitFor(() => expect(states.write).toHaveBeenCalledTimes(2));

    narrated(files, [2254]);
    bookChanges.notify({ bookIds: [2254] });
    const read = service.forUser(EDITOR);
    gate.resolve();
    await refreshing;

    expect((await read).states[2254]).toBe('ready');
    service.onModuleDestroy();
  });

  it('answers a read while other books keep changing, once the changes before it are in', async () => {
    const { service, files, bookChanges } = setup();
    service.onApplicationBootstrap();
    await service.refresh();
    let checks = 0;
    // Another book changes during every check, as in a large import.
    files.findNarratedBookIds.mockImplementation(async (among) => {
      checks += 1;
      await new Promise((done) => setImmediate(done));
      if (checks < 50) bookChanges.notify({ bookIds: [2238 + checks] });
      return [...(among ?? [])].filter((id) => id === 2254);
    });
    bookChanges.notify({ bookIds: [1] });
    bookChanges.notify({ bookIds: [2254] });
    const answer = await service.forUser(EDITOR);
    expect(answer.states[2254]).toBe('ready');
    expect(checks).toBeLessThan(10);
    service.onModuleDestroy();
  });

  it('stops listening to book changes when the module goes away', async () => {
    const { service, files, bookChanges } = setup();
    service.onApplicationBootstrap();
    service.onModuleDestroy();
    files.findNarratedBookIds.mockClear();

    bookChanges.notify({ bookIds: [2254] });
    await service.forUser(EDITOR);

    expect(files.findNarratedBookIds).not.toHaveBeenCalled();
  });

  it('logs a failed check and keeps the snapshot', async () => {
    const { service, files, bookChanges, states } = setup();
    service.onApplicationBootstrap();
    await service.refresh();
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    files.findNarratedBookIds.mockImplementationOnce(() => Promise.reject(new Error('connection reset')));

    bookChanges.notify({ bookIds: [2254] });
    await service.forUser(EDITOR);

    expect(states.write).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^\[read_aloud\.book_states_patch\] \[fail\] books=1 .*error="connection reset"/));
    service.onModuleDestroy();
  });
});

describe('ReadAlongBookStatesService pruning', () => {
  it('drops the pair of an audiobook whose record was deleted before it builds the states', async () => {
    const { service, pairs, saved, index } = setup();
    pairs.state.fates.set(2254, { exists: false, mergedInto: null });

    await service.refresh();

    expect(pairs.state.store.pairs['2254']).toBeUndefined();
    expect(saved.value!.pairs.some(([audio]) => audio === 2254)).toBe(false);
    expect(index.invalidate).toHaveBeenCalled();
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
