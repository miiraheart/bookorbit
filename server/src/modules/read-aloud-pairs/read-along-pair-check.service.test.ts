import { Logger } from '@nestjs/common';

import type { ReadAlongRelinkProposalRow } from '../../db/schema';
import { emptyReadAlongPairsStore, setReadAlongPair, type ReadAlongPairEntry, type ReadAlongPairsStore } from './read-aloud-pairs-store';
import type { ReadAloudPairsRepository, ReadAlongPairFileRow, ReadAlongPairInspection } from './read-aloud-pairs.repository';
import { READ_ALONG_PAIR_CHECK_BATCH, ReadAlongPairCheckService } from './read-along-pair-check.service';
import type { ReadAlongRelinkProposalsRepository, RelinkProposalWanted } from './read-along-relink-proposals.repository';

const entry = (ebookBookId: number, ebookFileId: number): ReadAlongPairEntry => ({
  ebookBookId,
  ebookFileId,
  fileHash: `hash-${ebookFileId}`,
  pairedAt: '2026-11-26T10:00:00.000Z',
  pairedBy: 1,
  source: 'manual',
  language: 'fr',
});
const file = (id: number, bookId: number): ReadAlongPairFileRow => ({
  id,
  bookId,
  format: 'epub',
  role: 'content',
  fileHash: 'h',
  mediaOverlayAvailable: false,
});

function setup(
  pairs: Record<number, ReadAlongPairEntry>,
  inspect: (id: number) => ReadAlongPairInspection,
  held: Partial<ReadAlongRelinkProposalRow>[] = [],
) {
  const state = { store: emptyReadAlongPairsStore() as ReadAlongPairsStore, writes: 0 };
  for (const [id, value] of Object.entries(pairs)) setReadAlongPair(state.store, Number(id), value);
  const tx = { tx: true };
  const before: Array<(store: ReadAlongPairsStore) => void> = [];
  const repo = {
    read: vi.fn(() => Promise.resolve(structuredClone(state.store))),
    inspectPairs: vi.fn((entries: ReadonlyArray<readonly [number, ReadAlongPairEntry]>) =>
      Promise.resolve(new Map(entries.map(([id]) => [id, inspect(id)]))),
    ),
    update: vi.fn(async (apply: (store: ReadAlongPairsStore, tx: unknown) => unknown) => {
      const store = structuredClone(state.store);
      before.shift()?.(store);
      const result = await apply(store, tx);
      state.store = store;
      state.writes += 1;
      return result;
    }),
  };
  const proposals = {
    findFor: vi.fn((ids: readonly number[]) => Promise.resolve(held.filter((row) => ids.includes(row.audiobookBookId!)))),
    put: vi.fn<(wanted: RelinkProposalWanted) => Promise<'created' | 'kept' | 'refreshed'>>(() => Promise.resolve('created')),
    deleteFor: vi.fn((ids: readonly number[]) => Promise.resolve(ids.length)),
    deleteOrphans: vi.fn(() => Promise.resolve(2)),
  };
  const service = new ReadAlongPairCheckService(
    repo as unknown as ReadAloudPairsRepository,
    proposals as unknown as ReadAlongRelinkProposalsRepository,
  );
  return { service, state, repo, proposals, tx, before };
}

const lines: string[] = [];
beforeEach(() => {
  lines.length = 0;
  vi.spyOn(Logger.prototype, 'log').mockImplementation((line: unknown) => void lines.push(String(line)));
});

describe('ReadAlongPairCheckService', () => {
  it('writes the new id of a file found again in the same ebook record, and logs it', async () => {
    const { service, state } = setup({ 10: entry(2614, 11728) }, () => ({ kind: 'refresh', file: file(30000, 2614) }));
    const counts = await service.run(7, () => Promise.resolve());
    expect(state.store.pairs['10']).toMatchObject({ ebookBookId: 2614, ebookFileId: 30000, language: 'fr', source: 'manual' });
    expect(counts).toMatchObject({ checked: 1, refreshed: 1, proposed: 0 });
    expect(lines.join('\n')).toContain(
      '[read_along.pair_file_refresh] [end] runId=7 audiobookBookId=10 ebookBookId=2614 fromEbookFileId=11728 toEbookFileId=30000',
    );
  });

  it('never moves a pair whose file is now in another record: it stores a proposal and leaves the pair as it is', async () => {
    const { service, state, proposals, tx } = setup({ 10: entry(2614, 11728) }, () => ({
      kind: 'relink',
      file: file(11728, 3757),
      reason: 'merged',
    }));
    const counts = await service.run(7, () => Promise.resolve());
    expect(state.store.pairs['10']).toMatchObject({ ebookBookId: 2614, ebookFileId: 11728 });
    expect(proposals.put).toHaveBeenCalledWith(
      {
        audiobookBookId: 10,
        fromEbookBookId: 2614,
        fromEbookFileId: 11728,
        ebookFileHash: 'hash-11728',
        toEbookBookId: 3757,
        toEbookFileId: 11728,
        reason: 'merged',
        runId: 7,
      },
      tx,
    );
    expect(counts).toMatchObject({ checked: 1, proposed: 1, refreshed: 0 });
    expect(lines.join('\n')).toContain('[read_along.relink_propose] [end] runId=7 audiobookBookId=10 fromEbookBookId=2614');
  });

  it('counts a proposal it already holds, dismissed or not, as kept and logs nothing new', async () => {
    const { service, proposals } = setup({ 10: entry(2614, 11728) }, () => ({ kind: 'relink', file: file(40000, 2801), reason: 'same_file' }));
    proposals.put.mockResolvedValueOnce('kept');
    const counts = await service.run(7, () => Promise.resolve());
    expect(counts).toMatchObject({ proposed: 0, proposalsKept: 1 });
    expect(lines.join('\n')).not.toContain('relink_propose');
  });

  it('clears the proposal of a pair that is fine again or was refreshed, and a pending one whose file is lost, but keeps a dismissal', async () => {
    const kinds: Record<number, ReadAlongPairInspection> = {
      10: { kind: 'ok' },
      11: { kind: 'refresh', file: file(30001, 2615) },
      12: { kind: 'lost' },
      13: { kind: 'ok' },
      14: { kind: 'lost' },
    };
    const { service, proposals, tx } = setup(
      { 10: entry(2614, 1), 11: entry(2615, 2), 12: entry(2616, 3), 13: entry(2617, 4), 14: entry(2618, 5) },
      (id) => kinds[id]!,
      [
        { audiobookBookId: 10, status: 'dismissed' },
        { audiobookBookId: 11, status: 'pending' },
        { audiobookBookId: 12, status: 'dismissed' },
        { audiobookBookId: 14, status: 'pending' },
      ],
    );
    const counts = await service.run(7, () => Promise.resolve());
    expect(proposals.deleteFor).toHaveBeenCalledWith([10, 11, 14], tx);
    expect(proposals.put).not.toHaveBeenCalled();
    expect(counts).toMatchObject({ checked: 5, refreshed: 1, lost: 2, proposalsCleared: 5 });
    expect(proposals.deleteOrphans).toHaveBeenCalledWith(tx);
  });

  it('skips a pair that changed after it was read, under the lock', async () => {
    const { service, state, proposals, before } = setup({ 10: entry(2614, 11728) }, () => ({
      kind: 'relink',
      file: file(11728, 3757),
      reason: 'merged',
    }));
    before.push((store) => setReadAlongPair(store, 10, entry(2900, 50000)));
    const counts = await service.run(7, () => Promise.resolve());
    expect(proposals.put).not.toHaveBeenCalled();
    expect(state.store.pairs['10']).toMatchObject({ ebookBookId: 2900, ebookFileId: 50000 });
    expect(counts).toMatchObject({ checked: 0, changedMeanwhile: 1 });
  });

  it('works in batches under the lock, reporting progress after each', async () => {
    const pairs: Record<number, ReadAlongPairEntry> = {};
    for (let id = 1; id <= READ_ALONG_PAIR_CHECK_BATCH + 2; id += 1) pairs[id] = entry(5000 + id, 9000 + id);
    const { service, repo } = setup(pairs, (id) => (id === 1 ? { kind: 'refresh', file: file(77, 5001) } : { kind: 'ok' }));
    const progress = vi.fn(() => Promise.resolve());
    const counts = await service.run(7, progress);
    expect(repo.inspectPairs).toHaveBeenCalledTimes(2);
    expect(repo.inspectPairs.mock.calls[0]![0]).toHaveLength(READ_ALONG_PAIR_CHECK_BATCH);
    // The first batch has a file to write; the second has nothing and takes no lock; the last write clears orphans.
    expect(repo.update).toHaveBeenCalledTimes(2);
    expect(progress).toHaveBeenCalledTimes(2);
    expect(counts.checked).toBe(READ_ALONG_PAIR_CHECK_BATCH + 2);
  });
});
