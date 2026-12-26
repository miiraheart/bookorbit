import type { ReadAlongBookState, ReadAlongBookStatesResponse } from '@bookorbit/types';

import type { EvaluatedReadAlong } from './read-aloud-pair-evaluate';
import type { ResolvedReadAlongPair } from './read-aloud-pairs.repository';
import { READ_ALONG_BOOK_STATES_VERSION, type ReadAlongBookStatesSnapshot } from './read-along-book-states.store';

const STATE_RANK: Record<ReadAlongBookState, number> = { ready: 0, paired: 1, pairable: 2 };

function sortedIds(ids: Iterable<number>): number[] {
  return [...new Set(ids)].sort((a, b) => a - b);
}

/**
 * The relations a user's states are read from. Built: a record holding a narrated EPUB, whatever
 * it was made from and whether or not it holds audio too. Pairs: every stored pair, with whether it still resolves. Suggestions: an
 * unflagged exact or likely best match for an audiobook with neither a pair nor an EPUB of its own.
 */
export function buildReadAlongBookStates(
  resolved: readonly ResolvedReadAlongPair[],
  evaluated: readonly EvaluatedReadAlong[],
  narratedBookIds: readonly number[],
  now = new Date(),
): ReadAlongBookStatesSnapshot {
  const pairs = resolved.map(({ pair, state }): [number, number, boolean] => [pair.audiobookBookId, pair.ebookBookId, state === 'ok']);
  const pairedAudio = new Set(pairs.map(([audio]) => audio));
  const suggestions = evaluated.flatMap(({ audio, row }): [number, number, boolean][] => {
    const best = row.best;
    if (pairedAudio.has(audio.bookId) || audio.ownEpubFileId !== null || !best || best.flags.length > 0) return [];
    if (best.tier !== 'exact' && best.tier !== 'likely') return [];
    return [[audio.bookId, best.ebookBookId, best.tier === 'exact']];
  });
  return {
    version: READ_ALONG_BOOK_STATES_VERSION,
    computedAt: now.toISOString(),
    pairs,
    suggestions,
    built: sortedIds(narratedBookIds),
  };
}

/**
 * One user's view of the snapshot. Ready: the record holds a built read-along. Paired: an audiobook
 * with a stored pair, or the ebook of one whose audiobook the user may open. Pairable: a suggestion
 * whose two sides the user may open. Ready wins over paired, paired over pairable. A side they
 * cannot open is never named, and a book whose counterpart they cannot open does not count as both.
 * `book-media-rules.ts` reads the same relations the same way in SQL, for the filters.
 */
/**
 * `mayPairWith` says which audiobooks this person may pair (edit access to their library); a book is
 * offered for pairing only with such an audiobook, the first one suggested.
 */
export function readAlongStatesForUser(
  snapshot: ReadAlongBookStatesSnapshot | null,
  visible: ReadonlySet<number>,
  mayPairWith: (audiobookId: number) => boolean = () => true,
): ReadAlongBookStatesResponse {
  const states = new Map<number, ReadAlongBookState>();
  const both = new Set<number>();
  const set = (id: number, state: ReadAlongBookState) => {
    const current = states.get(id);
    if (visible.has(id) && (current === undefined || STATE_RANK[state] < STATE_RANK[current])) states.set(id, state);
  };
  if (!snapshot) return { states: {}, both: [], pairWith: {} };

  for (const id of snapshot.built) set(id, 'ready');
  for (const [audio, ebook] of snapshot.pairs) {
    if (!visible.has(audio)) continue;
    set(audio, 'paired');
    if (!visible.has(ebook)) continue;
    set(ebook, 'paired');
    both.add(audio).add(ebook);
  }

  const shown = snapshot.suggestions.filter(([audio, ebook]) => visible.has(audio) && visible.has(ebook));
  for (const [audio, ebook, exact] of shown) {
    set(audio, 'pairable');
    set(ebook, 'pairable');
    if (exact) both.add(audio).add(ebook);
  }
  const pairWith: Record<number, number> = {};
  for (const [audio, ebook] of shown) {
    if (!mayPairWith(audio)) continue;
    if (states.get(audio) === 'pairable') pairWith[audio] = audio;
    if (states.get(ebook) === 'pairable' && pairWith[ebook] === undefined) pairWith[ebook] = audio;
  }
  return { states: Object.fromEntries(states), both: sortedIds(both), pairWith };
}
