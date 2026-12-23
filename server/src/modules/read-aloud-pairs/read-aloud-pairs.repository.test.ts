import { Logger } from '@nestjs/common';

import { emptyReadAlongPairsStore, setReadAlongPair, type ReadAlongPairEntry, type ReadAlongPairsStore } from './read-aloud-pairs-store';
import { pickFileByHash, ReadAloudPairsRepository, type ReadAlongPairFileRow } from './read-aloud-pairs.repository';
import type { ReadAlongPairsStorage } from './read-along-pairs.storage';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The pair tables as an in-memory store behind the storage, with its lock: one update at a time, like the advisory lock. */
function makeDb(initial: ReadAlongPairsStore | null = null) {
  const state = { store: initial ?? emptyReadAlongPairsStore(), writes: 0 };
  const selectResults: ReadAlongPairFileRow[][] = [];
  const executeResults: Array<Array<Record<string, unknown>>> = [];
  let lockChain: Promise<void> = Promise.resolve();

  const db = {
    select: vi.fn(() => ({ from: () => ({ where: () => Promise.resolve(selectResults.shift() ?? []) }) })),
    execute: vi.fn(() => Promise.resolve({ rows: executeResults.shift() ?? [] })),
  };
  const tx = { execute: vi.fn(() => Promise.resolve({ rows: executeResults.shift() ?? [] })) };
  const storage = {
    read: vi.fn(async () => {
      await tick();
      return structuredClone(state.store);
    }),
    update: vi.fn(async (apply: (store: ReadAlongPairsStore, tx: unknown) => unknown) => {
      const previous = lockChain;
      let release = () => {};
      lockChain = new Promise<void>((resolve) => (release = resolve));
      await previous;
      try {
        const store = structuredClone(state.store);
        const result = await apply(store, tx);
        if (JSON.stringify(store) !== JSON.stringify(state.store)) {
          state.store = store;
          state.writes += 1;
        }
        return result;
      } finally {
        release();
      }
    }),
  };
  const proposals = { deleteFor: vi.fn(() => Promise.resolve(0)) };
  const repo = new ReadAloudPairsRepository(db as never, storage as unknown as ReadAlongPairsStorage, proposals as never);
  return { db, repo, state, selectResults, executeResults, proposals, tx };
}

const entry: ReadAlongPairEntry = {
  ebookBookId: 2614,
  ebookFileId: 11728,
  fileHash: 'hash-circe',
  pairedAt: '2026-11-26T10:00:00.000Z',
  pairedBy: 1,
};
const file = (overrides: Partial<ReadAlongPairFileRow> = {}): ReadAlongPairFileRow => ({
  id: 11728,
  bookId: 2614,
  format: 'epub',
  role: 'content',
  fileHash: 'hash-circe',
  mediaOverlayAvailable: false,
  ...overrides,
});
const hashRow = (id: number, bookId: number, libraryId: number) => ({
  id,
  book_id: bookId,
  format: 'epub',
  role: 'content',
  file_hash: 'hash-circe',
  library_id: libraryId,
});
const origin = (libraryId: number | null, mergedInto: number | null = null) => ({ id: 2614, library_id: libraryId, merged_into: mergedInto });

function storedValue(pairs: Record<number, ReadAlongPairEntry>): ReadAlongPairsStore {
  const store = emptyReadAlongPairsStore();
  for (const [id, value] of Object.entries(pairs)) setReadAlongPair(store, Number(id), value);
  return store;
}

describe('ReadAloudPairsRepository.resolvePairs', () => {
  it('keeps a pair whose file is still the epub content file', async () => {
    const { repo, state, selectResults } = makeDb(storedValue({ 2238: entry }));
    selectResults.push([file()]);
    const [resolved] = await repo.resolvePairs();
    expect(resolved).toMatchObject({ state: 'ok', repaired: false, pair: { audiobookBookId: 2238, ebookFileId: 11728 } });
    expect(state.writes).toBe(0);
  });

  it('uses the new id of the file in the same ebook record, and writes nothing', async () => {
    const { repo, state, selectResults, executeResults } = makeDb(storedValue({ 2238: entry }));
    selectResults.push([]);
    executeResults.push([hashRow(30001, 2712, 16), hashRow(30000, 2614, 16)], [origin(16)]);
    const [resolved] = await repo.resolvePairs();
    expect(resolved).toMatchObject({ state: 'ok', repaired: true, pair: { ebookBookId: 2614, ebookFileId: 30000 } });
    expect(state.store.pairs['2238']).toMatchObject({ ebookBookId: 2614, ebookFileId: 11728 });
    expect(state.writes).toBe(0);
  });

  it('never moves a pair to the book its ebook record was merged into: it needs attention', async () => {
    const { repo, state, selectResults, executeResults } = makeDb(storedValue({ 2238: entry }));
    selectResults.push([file({ bookId: 3757 })]);
    executeResults.push([hashRow(11728, 3757, 17)], [origin(null, 3757)]);
    const [resolved] = await repo.resolvePairs();
    expect(resolved).toMatchObject({ state: 'needs_attention', repaired: false, pair: { ebookBookId: 2614, ebookFileId: 11728 } });
    expect(state.writes).toBe(0);
  });

  it('never moves a pair to another record of the library that holds the same file: it needs attention', async () => {
    const { repo, state, selectResults, executeResults } = makeDb(storedValue({ 2238: entry }));
    selectResults.push([]);
    executeResults.push([hashRow(30001, 2712, 16)], [origin(16)]);
    const [resolved] = await repo.resolvePairs();
    expect(resolved).toMatchObject({ state: 'needs_attention', repaired: false, pair: { ebookBookId: 2614, ebookFileId: 11728 } });
    expect(state.writes).toBe(0);
  });

  it('never follows the hash into another library while the ebook record still exists', async () => {
    const { repo, state, selectResults, executeResults } = makeDb(storedValue({ 2238: entry }));
    selectResults.push([]);
    executeResults.push([hashRow(40000, 3757, 17)], [origin(16)]);
    const [resolved] = await repo.resolvePairs();
    expect(resolved).toMatchObject({ state: 'needs_attention', repaired: false, pair: { ebookBookId: 2614, ebookFileId: 11728 } });
    expect(state.writes).toBe(0);
  });

  it('treats a pair whose file became a read-along as stale', async () => {
    const { repo, selectResults, executeResults } = makeDb(storedValue({ 2238: entry }));
    selectResults.push([file({ mediaOverlayAvailable: true })]);
    executeResults.push([], [origin(16)]);
    const [resolved] = await repo.resolvePairs();
    expect(resolved.state).toBe('needs_attention');
  });

  it('reports needs_attention when nothing carries the hash, and keeps the pair', async () => {
    const { repo, state, selectResults, executeResults } = makeDb(storedValue({ 2238: entry }));
    selectResults.push([file({ format: 'kepub' })]);
    executeResults.push([], [origin(16)]);
    const [resolved] = await repo.resolvePairs();
    expect(resolved.state).toBe('needs_attention');
    expect(state.store.pairs['2238']).toBeDefined();
  });

  it('only resolves the requested audiobooks', async () => {
    const { repo, selectResults } = makeDb(storedValue({ 2238: entry, 2254: { ...entry, ebookBookId: 2699, ebookFileId: 12218 } }));
    selectResults.push([file({ id: 12218, bookId: 2699 })]);
    const resolved = await repo.resolvePairs([2254]);
    expect(resolved.map((item) => item.pair.audiobookBookId)).toEqual([2254]);
  });
});

describe('ReadAloudPairsRepository.inspectPairs', () => {
  it('names a refresh in the same record, a proposed move to a merge target or another record, and a lost file', async () => {
    const { repo, selectResults, executeResults } = makeDb();
    const lost = { ...entry, ebookBookId: 2700, ebookFileId: 12000, fileHash: 'hash-gone' };
    selectResults.push([file({ id: 11728, bookId: 3757 }), file({ id: 12218, bookId: 2699 })]);
    executeResults.push(
      [
        hashRow(11728, 3757, 17),
        { ...hashRow(31000, 2614, 16), file_hash: 'hash-refresh' },
        { ...hashRow(32000, 2801, 16), file_hash: 'hash-other' },
      ],
      [origin(null, 3757), { id: 2616, library_id: 16, merged_into: null }, { id: 2700, library_id: 16, merged_into: null }],
    );
    const inspections = await repo.inspectPairs([
      [1, entry],
      [2, { ...entry, ebookFileId: 99, fileHash: 'hash-refresh' }],
      [3, { ...entry, ebookBookId: 2616, ebookFileId: 98, fileHash: 'hash-other' }],
      [4, lost],
      [5, { ...entry, ebookBookId: 2699, ebookFileId: 12218 }],
    ]);
    expect(inspections.get(1)).toMatchObject({ kind: 'relink', reason: 'merged', file: { id: 11728, bookId: 3757 } });
    expect(inspections.get(2)).toMatchObject({ kind: 'refresh', file: { id: 31000, bookId: 2614 } });
    expect(inspections.get(3)).toMatchObject({ kind: 'relink', reason: 'same_file', file: { id: 32000, bookId: 2801 } });
    expect(inspections.get(4)).toEqual({ kind: 'lost' });
    expect(inspections.get(5)).toEqual({ kind: 'ok' });
  });

  it('reads through the runner it is given, such as the pair transaction', async () => {
    const { repo, db, tx } = makeDb();
    const select = vi.fn(() => ({ from: () => ({ where: () => Promise.resolve([]) }) }));
    const runner = { select, execute: tx.execute };
    await repo.inspectPairs([[1, entry]], runner as never);
    expect(select).toHaveBeenCalled();
    expect(tx.execute).toHaveBeenCalled();
    expect(db.select).not.toHaveBeenCalled();
    expect(db.execute).not.toHaveBeenCalled();
  });
});

describe('pickFileByHash', () => {
  it('prefers the same book, then the lowest ids in its library, and never the audiobook itself', () => {
    const rows = [
      file({ id: 5, bookId: 9, libraryId: 16 }),
      file({ id: 4, bookId: 8, libraryId: 16 }),
      file({ id: 3, bookId: 2238, libraryId: 16 }),
      file({ id: 7, bookId: 2614, libraryId: 16 }),
    ];
    const home = { libraryId: 16, mergedInto: null };
    expect(pickFileByHash(rows, entry, 2238, home)?.id).toBe(7);
    expect(pickFileByHash(rows.slice(0, 3), entry, 2238, home)?.id).toBe(4);
    expect(pickFileByHash(rows, { ...entry, fileHash: null }, 2238, home)).toBeNull();
  });

  it('only leaves the library for the book a merged-away ebook went into', () => {
    const rows = [file({ id: 4, bookId: 8, libraryId: 17 }), file({ id: 5, bookId: 9, libraryId: 18 })];
    expect(pickFileByHash(rows, entry, 2238, { libraryId: 16, mergedInto: null })).toBeNull();
    expect(pickFileByHash(rows, entry, 2238, { libraryId: null, mergedInto: 9 })?.id).toBe(5);
    expect(pickFileByHash(rows, entry, 2238, { libraryId: null, mergedInto: null })).toBeNull();
  });
});

describe('ReadAloudPairsRepository.pruneGoneAudiobooks', () => {
  const fate = (id: number, present: boolean, mergedInto: number | null = null, targetPresent: boolean | null = null) => ({
    id,
    present,
    merged_into: mergedInto,
    target_present: targetPresent,
  });

  it('decides with the merge target read again under the pair lock, so a second merge never loses the pair', async () => {
    const store = emptyReadAlongPairsStore();
    setReadAlongPair(store, 20, entry);
    const { repo, state, executeResults } = makeDb(store);
    executeResults.push([fate(20, false, 25, true)], [fate(20, false, 30, true)]);

    const result = await repo.pruneGoneAudiobooks();

    expect(result.moved).toEqual([[20, 30]]);
    expect(state.store.pairs['30']).toMatchObject({ ebookBookId: 2614 });
  });

  it('drops the proposed move of a pair that was removed or moved, in the same transaction', async () => {
    const store = emptyReadAlongPairsStore();
    setReadAlongPair(store, 20, entry);
    setReadAlongPair(store, 21, { ...entry, ebookBookId: 2615 });
    const { repo, executeResults, proposals, tx } = makeDb(store);
    executeResults.push([fate(20, false, 30, true), fate(21, false)], [fate(20, false, 30, true), fate(21, false)]);

    await repo.pruneGoneAudiobooks();

    expect(proposals.deleteFor).toHaveBeenCalledWith(expect.arrayContaining([20, 21]), tx);
  });

  it('logs every removed pair whole, one line each, before the write, however many there are', async () => {
    const store = emptyReadAlongPairsStore();
    const hash = 'f'.repeat(64);
    setReadAlongPair(store, 20, { ...entry, fileHash: hash, language: 'fr', source: 'manual' });
    setReadAlongPair(store, 21, { ...entry, ebookBookId: 2615, fileHash: hash, language: 'fr', source: 'accepted' });
    const { repo, executeResults } = makeDb(store);
    executeResults.push([fate(20, false), fate(21, false)], [fate(20, false), fate(21, false)]);
    const lines: string[] = [];
    vi.spyOn(Logger.prototype, 'log').mockImplementation((line: unknown) => void lines.push(String(line)));

    await repo.pruneGoneAudiobooks();

    const pruned = lines.filter((line) => line.startsWith('[read_aloud.pairs_prune] [start]'));
    expect(pruned).toHaveLength(2);
    for (const [line, ebookBookId] of [
      [pruned[0]!, 2614],
      [pruned[1]!, 2615],
    ] as const) {
      expect(line).toContain(hash);
      expect(line).toContain(`ebookBookId=${ebookBookId}`);
      expect(line).toContain('pairedAt=2026-11-26T10:00:00.000Z');
      expect(line).toContain('language=fr');
    }
  });

  it('writes nothing while every audiobook is there', async () => {
    const store = emptyReadAlongPairsStore();
    setReadAlongPair(store, 20, entry);
    const { repo, state, executeResults } = makeDb(store);
    executeResults.push([fate(20, true)]);
    await expect(repo.pruneGoneAudiobooks()).resolves.toEqual({ removed: [], moved: [] });
    expect(state.writes).toBe(0);
  });
});
