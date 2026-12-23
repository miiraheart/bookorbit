import type { ReadAlongCandidate, ReadAlongPair, ReadAlongPairStatus, ReadAlongRow } from '@bookorbit/types';

import type { ReadAlongIndexedAudio, ReadAlongIndexView } from './read-aloud-match-index';
import { readAlongStale, type ReadAloudMatchIndexRepository, type ReadAlongOutputFile } from './read-aloud-match-index.repository';
import { readAlongStatus } from './read-aloud-match-score';
import { dismissedFor, suggestedFor } from './read-aloud-pairs-store';
import type { ReadAloudPairsRepository, ResolvedReadAlongPair } from './read-aloud-pairs.repository';

/** A row before it is read for one user: whether that user may edit it is added by the list. `stored` is the pair before it is hidden from the user. */
export type EvaluatedReadAlong = { audio: ReadAlongIndexedAudio; row: Omit<ReadAlongRow, 'canEdit'>; stored?: ResolvedReadAlongPair };

type EvaluatePairs = Pick<ReadAloudPairsRepository, 'read' | 'resolvePairs'>;
type EvaluateFiles = Pick<ReadAloudMatchIndexRepository, 'findReadAlongOutputs' | 'findActiveJobIds'>;

/** Each audiobook's row: its stored pair, best candidate, status, newest read-along and running job. */
export async function evaluateReadAlong(
  pairs: EvaluatePairs,
  files: EvaluateFiles,
  view: ReadAlongIndexView,
  audio: readonly ReadAlongIndexedAudio[],
): Promise<EvaluatedReadAlong[]> {
  if (audio.length === 0) return [];
  const ids = audio.map((book) => book.bookId);
  const [store, resolved, outputs, activeJobs] = await Promise.all([
    pairs.read(),
    pairs.resolvePairs(ids),
    files.findReadAlongOutputs(ids),
    files.findActiveJobIds(ids),
  ]);
  const pairById = new Map(resolved.map((entry) => [entry.pair.audiobookBookId, entry]));
  const outputsById = new Map<number, ReadAlongOutputFile[]>();
  for (const output of outputs) outputsById.set(output.bookId, [...(outputsById.get(output.bookId) ?? []), output]);

  return audio.map((book) => {
    const candidates = view.candidatesFor(book, {
      dismissedEbookBookIds: dismissedFor(store, book.bookId),
      suggestedEbookBookIds: suggestedFor(store, book.bookId),
    });
    const resolvedPair = pairById.get(book.bookId);
    const pair = visiblePair(view, resolvedPair?.pair);
    return {
      audio: book,
      stored: resolvedPair,
      row: {
        audiobook: {
          bookId: book.bookId,
          title: book.title,
          authors: book.authors,
          libraryName: book.libraryName,
          durationSeconds: book.durationSeconds ?? null,
          language: book.language ?? null,
        },
        status: statusOf(resolvedPair, candidates),
        pair,
        ...(resolvedPair && !pair ? { pairHidden: true } : {}),
        best: candidates[0] ?? null,
        candidateCount: candidates.length,
        readAlong: readAlongOf(outputsById.get(book.bookId) ?? [], resolvedPair, book.language),
        activeJobId: activeJobs.get(book.bookId) ?? null,
      },
    };
  });
}

/** A pair to an ebook this user cannot open is reported as paired, without naming that ebook. */
export function visiblePair(view: ReadAlongIndexView, pair: ReadAlongPair | undefined): ReadAlongPair | null {
  return pair && view.isVisible(pair.ebookBookId) ? pair : null;
}

function statusOf(resolved: ResolvedReadAlongPair | undefined, candidates: readonly ReadAlongCandidate[]): ReadAlongPairStatus {
  if (resolved) return resolved.state === 'ok' ? 'paired' : 'needs_attention';
  return readAlongStatus(candidates);
}

/** The newest read-along; stale when a pair exists and that read-along is known to come from another EPUB or language. */
function readAlongOf(
  outputs: readonly ReadAlongOutputFile[],
  resolved: ResolvedReadAlongPair | undefined,
  audiobookLanguage: string | null | undefined,
): ReadAlongRow['readAlong'] {
  const latest = outputs.at(-1);
  if (!latest) return null;
  const stale = resolved !== undefined && readAlongStale(latest, resolved.pair, audiobookLanguage);
  return { fileId: latest.fileId, stale };
}
