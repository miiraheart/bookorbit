import type { ReadAlongBookState, ReadAlongBookStatesResponse } from '@bookorbit/types';

import type { EvaluatedReadAlong } from './read-aloud-pair-evaluate';
import type { ResolvedReadAlongPair } from './read-aloud-pairs.repository';
import { READ_ALONG_BOOK_STATES_VERSION, type ReadAlongBookStatesSnapshot } from './read-along-book-states.store';

const STATE_RANK: Record<ReadAlongBookState, number> = { ready: 0, paired: 1, pairable: 2 };

function sortedIds(ids: Iterable<number>): number[] {
  return [...new Set(ids)].sort((a, b) => a - b);
}

/**
 * Paired: either side of a stored pair. Ready: a pair that resolves, or an audiobook holding its own
 * EPUB with no pair needing attention. Pairable: an unflagged exact or likely best match for an
 * audiobook with neither. Both: either side of a pair or of an unflagged exact match.
 */
export function buildReadAlongBookStates(
  resolved: readonly ResolvedReadAlongPair[],
  evaluated: readonly EvaluatedReadAlong[],
  now = new Date(),
): ReadAlongBookStatesSnapshot {
  const pairs = resolved.map(({ pair, state }): [number, number, boolean] => [pair.audiobookBookId, pair.ebookBookId, state === 'ok']);
  const pairedAudio = new Set(pairs.map(([audio]) => audio));
  const attention = new Set(pairs.filter(([, , ok]) => !ok).map(([audio]) => audio));
  const ownEpub = evaluated.filter(({ audio }) => audio.ownEpubFileId !== null).map(({ audio }) => audio.bookId);
  const suggestions = evaluated.flatMap(({ audio, row }): [number, number, boolean][] => {
    const best = row.best;
    if (pairedAudio.has(audio.bookId) || audio.ownEpubFileId !== null || !best || best.flags.length > 0) return [];
    if (best.tier !== 'exact' && best.tier !== 'likely') return [];
    return [[audio.bookId, best.ebookBookId, best.tier === 'exact']];
  });

  const paired = new Set(pairs.flatMap(([audio, ebook]) => [audio, ebook]));
  return {
    version: READ_ALONG_BOOK_STATES_VERSION,
    computedAt: now.toISOString(),
    paired: sortedIds(paired),
    ready: sortedIds([
      ...pairs.filter(([, , ok]) => ok).flatMap(([audio, ebook]) => [audio, ebook]),
      ...ownEpub.filter((audio) => !attention.has(audio)),
    ]),
    pairable: sortedIds(suggestions.flatMap(([audio, ebook]) => [audio, ebook]).filter((id) => !paired.has(id))),
    both: sortedIds([...paired, ...suggestions.filter(([, , exact]) => exact).flatMap(([audio, ebook]) => [audio, ebook])]),
    pairs,
    suggestions,
    ownEpub: sortedIds(ownEpub),
  };
}

/**
 * One user's view of the snapshot. A side they cannot open is never named, and a book whose
 * counterpart they cannot open does not count as both. Ready wins over paired, paired over pairable.
 */
export function readAlongStatesForUser(snapshot: ReadAlongBookStatesSnapshot | null, visible: ReadonlySet<number>): ReadAlongBookStatesResponse {
  const states = new Map<number, ReadAlongBookState>();
  const both = new Set<number>();
  const set = (id: number, state: ReadAlongBookState) => {
    const current = states.get(id);
    if (visible.has(id) && (current === undefined || STATE_RANK[state] < STATE_RANK[current])) states.set(id, state);
  };
  if (!snapshot) return { states: {}, both: [], pairWith: {} };

  const attention = new Set<number>();
  for (const [audio, ebook, ok] of snapshot.pairs) {
    if (!ok) attention.add(audio);
    if (!visible.has(audio)) continue;
    set(audio, ok ? 'ready' : 'paired');
    if (!visible.has(ebook)) continue;
    set(ebook, ok ? 'ready' : 'paired');
    both.add(audio).add(ebook);
  }
  for (const audio of snapshot.ownEpub) if (!attention.has(audio)) set(audio, 'ready');

  const shown = snapshot.suggestions.filter(([audio, ebook]) => visible.has(audio) && visible.has(ebook));
  for (const [audio, ebook, exact] of shown) {
    set(audio, 'pairable');
    set(ebook, 'pairable');
    if (exact) both.add(audio).add(ebook);
  }
  const pairWith: Record<number, number> = {};
  for (const [audio, ebook] of shown) {
    if (states.get(audio) === 'pairable') pairWith[audio] = audio;
    if (states.get(ebook) === 'pairable' && pairWith[ebook] === undefined) pairWith[ebook] = audio;
  }
  return { states: Object.fromEntries(states), both: sortedIds(both), pairWith };
}
