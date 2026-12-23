import type { ReadAlongPair } from '@bookorbit/types';

import type { ReadAlongRelinkProposalRow } from '../../db/schema';
import type { ReadAlongIndexView } from './read-aloud-match-index';
import { relinkFor } from './read-along-relink-view';

const pair: ReadAlongPair = {
  audiobookBookId: 10,
  ebookBookId: 2614,
  ebookFileId: 11728,
  fileHash: 'hash-circe',
  source: 'manual',
  language: null,
  pairedAt: '2026-11-26T10:00:00.000Z',
  pairedBy: 1,
};
const row = (overrides: Partial<ReadAlongRelinkProposalRow> = {}): ReadAlongRelinkProposalRow => ({
  audiobookBookId: 10,
  fromEbookBookId: 2614,
  fromEbookFileId: 11728,
  ebookFileHash: 'hash-circe',
  toEbookBookId: 3757,
  toEbookFileId: 40000,
  reason: 'same_file',
  status: 'pending',
  runId: 4,
  createdAt: new Date('2026-12-20T10:00:00.000Z'),
  decidedBy: null,
  decidedAt: null,
  ...overrides,
});

function view(visible: number[]): ReadAlongIndexView {
  return {
    isVisible: (id: number) => visible.includes(id),
    findEbook: (id: number) => (visible.includes(id) ? { bookId: id, title: 'Circe', libraryName: 'Ebooks' } : null),
  } as unknown as ReadAlongIndexView;
}

describe('relinkFor', () => {
  it('shows a pending proposal about the pair as it is, with the proposed record named', () => {
    expect(relinkFor(view([2614, 3757]), row(), pair, 'needs_attention')).toEqual({
      audiobookBookId: 10,
      fromEbookBookId: 2614,
      toEbookBookId: 3757,
      toEbookFileId: 40000,
      toTitle: 'Circe',
      toLibraryName: 'Ebooks',
      reason: 'same_file',
      createdAt: '2026-12-20T10:00:00.000Z',
    });
  });

  it('shows nothing once dismissed, when the pair changed, or when the pair is fine', () => {
    const everyone = view([2614, 3757]);
    expect(relinkFor(everyone, row({ status: 'dismissed' }), pair, 'needs_attention')).toBeNull();
    expect(relinkFor(everyone, row({ fromEbookFileId: 1 }), pair, 'needs_attention')).toBeNull();
    expect(relinkFor(everyone, row(), { ...pair, ebookBookId: 2900 }, 'needs_attention')).toBeNull();
    expect(relinkFor(everyone, row(), pair, 'ok')).toBeNull();
    expect(relinkFor(everyone, undefined, pair, 'needs_attention')).toBeNull();
  });

  it('never names a record the user cannot open', () => {
    expect(relinkFor(view([2614]), row(), pair, 'needs_attention')).toBeNull();
    expect(relinkFor(view([3757]), row(), pair, 'needs_attention')).toBeNull();
  });

  it('shows a proposal to a record the matcher does not list as an ebook, without a title', () => {
    const listed = { isVisible: () => true, findEbook: () => null } as unknown as ReadAlongIndexView;
    expect(relinkFor(listed, row(), pair, 'needs_attention')).toMatchObject({ toEbookBookId: 3757, toTitle: null, toLibraryName: null });
  });

  it('shows a merge proposal although the merged-away record can no longer be opened', () => {
    expect(relinkFor(view([3757]), row({ reason: 'merged', toEbookFileId: 11728 }), pair, 'needs_attention')).toMatchObject({ reason: 'merged' });
  });
});
