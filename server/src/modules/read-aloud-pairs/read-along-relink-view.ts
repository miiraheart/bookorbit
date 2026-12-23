import type { ReadAlongPair, ReadAlongRelinkProposal } from '@bookorbit/types';

import type { ReadAlongRelinkProposalRow } from '../../db/schema';
import type { ReadAlongIndexView } from './read-aloud-match-index';

/**
 * A proposal as one user may see it: pending, still about the stored pair as it is now, and only
 * when that user may open the proposed ebook and the paired one (which is gone after a merge into
 * the proposed one). Anything else shows nothing, so a proposal never names a book the user
 * cannot open. `pair` is the stored pair, before it is hidden from the user.
 */
export function relinkFor(
  view: ReadAlongIndexView,
  proposal: ReadAlongRelinkProposalRow | undefined,
  pair: ReadAlongPair | null,
  pairState: 'ok' | 'needs_attention' | undefined,
): ReadAlongRelinkProposal | null {
  if (!proposal || proposal.status !== 'pending' || !pair || pairState !== 'needs_attention') return null;
  if (pair.ebookBookId !== proposal.fromEbookBookId || pair.ebookFileId !== proposal.fromEbookFileId) return null;
  const target = view.findEbook(proposal.toEbookBookId);
  if (!view.isVisible(proposal.toEbookBookId) || (proposal.reason !== 'merged' && !view.isVisible(pair.ebookBookId))) return null;
  return {
    audiobookBookId: proposal.audiobookBookId,
    fromEbookBookId: proposal.fromEbookBookId,
    toEbookBookId: proposal.toEbookBookId,
    toEbookFileId: proposal.toEbookFileId,
    toTitle: target?.title ?? null,
    toLibraryName: target?.libraryName ?? null,
    reason: proposal.reason,
    createdAt: proposal.createdAt.toISOString(),
  };
}
