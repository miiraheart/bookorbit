import { ConflictException, ForbiddenException, Logger } from '@nestjs/common';

import type { RequestUser } from '../../common/types/request-user';
import type { ReadAlongRelinkProposalRow } from '../../db/schema';
import type { BookService } from '../book/book.service';
import type { ReadAlongMatchIndex } from './read-aloud-match-index';
import {
  dismissReadAlongCandidate,
  emptyReadAlongPairsStore,
  setReadAlongPair,
  type ReadAlongPairEntry,
  type ReadAlongPairsStore,
} from './read-aloud-pairs-store';
import type { ReadAloudPairsRepository, ReadAlongPairInspection } from './read-aloud-pairs.repository';
import type { ReadAlongRelinkProposalsRepository } from './read-along-relink-proposals.repository';
import { ReadAlongRelinkService } from './read-along-relink.service';

const user = { id: 9, active: true, isSuperuser: false, permissions: [] } as unknown as RequestUser;
const paired: ReadAlongPairEntry = {
  ebookBookId: 2614,
  ebookFileId: 11728,
  fileHash: 'hash-circe',
  pairedAt: '2026-11-26T10:00:00.000Z',
  pairedBy: 1,
  source: 'accepted',
  language: 'fr',
};
const proposal = (overrides: Partial<ReadAlongRelinkProposalRow> = {}): ReadAlongRelinkProposalRow => ({
  audiobookBookId: 10,
  fromEbookBookId: 2614,
  fromEbookFileId: 11728,
  ebookFileHash: 'hash-circe',
  toEbookBookId: 3757,
  toEbookFileId: 11728,
  reason: 'same_file',
  status: 'pending',
  runId: 4,
  createdAt: new Date('2026-12-20T10:00:00.000Z'),
  decidedBy: null,
  decidedAt: null,
  ...overrides,
});
const relinkTo = (id: number, bookId: number): ReadAlongPairInspection => ({
  kind: 'relink',
  reason: 'same_file',
  file: { id, bookId, format: 'epub', role: 'content', fileHash: 'hash-circe', mediaOverlayAvailable: false },
});

function setup(
  options: {
    row?: ReadAlongRelinkProposalRow | null;
    inspection?: ReadAlongPairInspection;
    pair?: ReadAlongPairEntry | null;
    outputs?: unknown[];
  } = {},
) {
  const state = { store: emptyReadAlongPairsStore() as ReadAlongPairsStore, writes: 0 };
  if (options.pair !== null) setReadAlongPair(state.store, 10, options.pair ?? paired);
  dismissReadAlongCandidate(state.store, 10, 3757);
  const tx = { tx: true };
  const pairs = {
    update: vi.fn(async (apply: (store: ReadAlongPairsStore, tx: unknown) => unknown) => {
      const store = structuredClone(state.store);
      const result = await apply(store, tx);
      state.store = store;
      state.writes += 1;
      return result;
    }),
    inspectPairs: vi.fn(() => Promise.resolve(new Map([[10, options.inspection ?? relinkTo(11728, 3757)]]))),
  };
  const proposals = {
    findFor: vi.fn(() => Promise.resolve(options.row === null ? [] : [options.row ?? proposal()])),
    deleteFor: vi.fn(() => Promise.resolve(1)),
    dismiss: vi.fn(() => Promise.resolve(true)),
  };
  const index = { invalidate: vi.fn() };
  const books = { verifyBookAccess: vi.fn(() => Promise.resolve()) };
  const files = { findReadAlongOutputs: vi.fn(() => Promise.resolve(options.outputs ?? [])) };
  const builds = { buildIfAutomatic: vi.fn(() => Promise.resolve()) };
  const service = new ReadAlongRelinkService(
    pairs as unknown as ReadAloudPairsRepository,
    proposals as unknown as ReadAlongRelinkProposalsRepository,
    index as unknown as ReadAlongMatchIndex,
    books as unknown as BookService,
    files as never,
    builds as never,
  );
  return { service, state, pairs, proposals, index, books, tx, builds };
}

beforeEach(() => {
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});

describe('ReadAlongRelinkService.accept', () => {
  it('moves the pair to the proposed record and file, keeps its language, and clears the proposal in the same write', async () => {
    const { service, state, proposals, index, pairs, tx } = setup();
    const result = await service.accept(10, { toEbookBookId: 3757 }, user);
    expect(result.pair).toMatchObject({ audiobookBookId: 10, ebookBookId: 3757, ebookFileId: 11728, language: 'fr', source: 'manual', pairedBy: 9 });
    expect(state.store.pairs['10']).toMatchObject({ ebookBookId: 3757, ebookFileId: 11728, fileHash: 'hash-circe' });
    expect(state.store.dismissed['10']).toBeUndefined();
    expect(proposals.deleteFor).toHaveBeenCalledWith([10], tx);
    expect(pairs.inspectPairs).toHaveBeenCalledWith([[10, paired]], tx);
    expect(pairs.update).toHaveBeenCalledWith(expect.any(Function), 9);
    expect(index.invalidate).toHaveBeenCalled();
  });

  it('offers the moved pair to the automatic read-along build when the audiobook has no read-along yet, like a new pair', async () => {
    const fresh = setup();
    await fresh.service.accept(10, { toEbookBookId: 3757 }, user);
    expect(fresh.builds.buildIfAutomatic).toHaveBeenCalledWith({ audiobookBookId: 10, ebookBookId: 3757, ebookFileId: 11728 }, user);

    const built = setup({ outputs: [{ fileId: 1 }] });
    await built.service.accept(10, { toEbookBookId: 3757 }, user);
    expect(built.builds.buildIfAutomatic).not.toHaveBeenCalled();
  });

  it('checks editing the audiobook and opening the proposed ebook before reading the proposal', async () => {
    const { service, books, proposals } = setup();
    books.verifyBookAccess.mockRejectedValueOnce(new ForbiddenException());
    await expect(service.accept(10, { toEbookBookId: 3757 }, user)).rejects.toBeInstanceOf(ForbiddenException);
    expect(books.verifyBookAccess).toHaveBeenCalledWith(10, user, 'editor');
    expect(proposals.findFor).not.toHaveBeenCalled();
  });

  it('needs the paired ebook to be open to the person too, unless it was merged away', async () => {
    const { service, books } = setup();
    await service.accept(10, { toEbookBookId: 3757 }, user);
    expect(books.verifyBookAccess).toHaveBeenCalledWith(2614, user);

    const merged = setup({
      row: proposal({ reason: 'same_file' }),
      inspection: { ...relinkTo(11728, 3757), reason: 'merged' } as ReadAlongPairInspection,
    });
    await merged.service.accept(10, { toEbookBookId: 3757 }, user);
    expect(merged.books.verifyBookAccess).not.toHaveBeenCalledWith(2614, user);
  });

  it.each([
    ['no proposal', { row: null }],
    ['a dismissed proposal', { row: proposal({ status: 'dismissed' }) }],
    ['a proposal for another record', { row: proposal({ toEbookBookId: 4000 }) }],
    ['a pair changed since', { pair: { ...paired, ebookBookId: 2900 } }],
    ['a pair removed since', { pair: null }],
    ['the original file back in place', { inspection: { kind: 'ok' } as ReadAlongPairInspection }],
    ['the proposed file gone', { inspection: { kind: 'lost' } as ReadAlongPairInspection }],
    ['the proposed file under another id', { inspection: relinkTo(50000, 3757) }],
  ])('refuses with a conflict and changes nothing for %s', async (_case, options) => {
    const { service, state, proposals } = setup(options);
    const before = structuredClone(state.store);
    await expect(service.accept(10, { toEbookBookId: 3757 }, user)).rejects.toBeInstanceOf(ConflictException);
    expect(state.store).toEqual(before);
    expect(proposals.deleteFor).not.toHaveBeenCalled();
  });
});

describe('ReadAlongRelinkService.dismiss', () => {
  it('marks the proposal dismissed by the person and leaves the pair as it is', async () => {
    const { service, state, proposals, tx } = setup();
    await service.dismiss(10, { toEbookBookId: 3757 }, user);
    expect(proposals.dismiss).toHaveBeenCalledWith(10, 9, tx);
    expect(state.store.pairs['10']).toMatchObject({ ebookBookId: 2614, ebookFileId: 11728 });
  });

  it('refuses a proposal that changed or was answered already', async () => {
    const { service, proposals } = setup({ row: proposal({ status: 'dismissed' }) });
    await expect(service.dismiss(10, { toEbookBookId: 3757 }, user)).rejects.toBeInstanceOf(ConflictException);
    expect(proposals.dismiss).not.toHaveBeenCalled();
  });
});
