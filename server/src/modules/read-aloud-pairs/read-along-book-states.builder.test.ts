import type { ReadAlongCandidate, ReadAlongMatchFlag, ReadAlongMatchTier } from '@bookorbit/types';

import { buildReadAlongCorpus, ReadAlongIndexView } from './read-aloud-match-index';
import type { ReadAlongCorpusRow } from './read-aloud-match-index.repository';
import { evaluateReadAlong, type EvaluatedReadAlong } from './read-aloud-pair-evaluate';
import { audioRow, CORPUS, epubRow, fakePairsRepository } from './read-aloud-pairs.fixtures';
import { emptyReadAlongPairsStore, toReadAlongPair } from './read-aloud-pairs-store';
import type { ResolvedReadAlongPair } from './read-aloud-pairs.repository';
import { buildReadAlongBookStates, readAlongStatesForUser } from './read-along-book-states.builder';
import { parseReadAlongBookStates } from './read-along-book-states.store';

const ROWS: ReadAlongCorpusRow[] = [
  ...CORPUS,
  audioRow(2254, 'Empire of Silence', ['Christopher Ruocchio']),
  epubRow(2699, 17, 'Empire of Silence', ['Christopher Ruocchio'], { language: 'en-US' }),
  audioRow(2484, 'A Court of Frost and Starlight', ['Sarah J. Maas'], { epub_file_id: 11013 }),
  epubRow(2485, 16, 'A Court of Frost and Starlight', ['Sarah J. Maas'], { language: 'en' }),
];

const NOW = new Date('2026-11-28T10:00:00.000Z');

function resolved(audio: number, ebook: number, state: 'ok' | 'needs_attention' = 'ok'): ResolvedReadAlongPair {
  const entry = { ebookBookId: ebook, ebookFileId: ebook * 10, fileHash: null, pairedAt: NOW.toISOString(), pairedBy: 7 };
  return { pair: toReadAlongPair(audio, entry), state, repaired: false };
}

/** The real evaluation over the shared fixtures, with Empire of Silence paired. */
async function evaluateFixtures(): Promise<{ evaluated: EvaluatedReadAlong[]; pairs: ResolvedReadAlongPair[] }> {
  const store = emptyReadAlongPairsStore();
  store.pairs['2254'] = { ebookBookId: 2699, ebookFileId: 26990, fileHash: null, pairedAt: NOW.toISOString(), pairedBy: 7 };
  const pairs = fakePairsRepository(store).repo;
  const files = { findReadAlongOutputs: () => Promise.resolve([]), findActiveJobIds: () => Promise.resolve(new Map<number, string>()) };
  const view = new ReadAlongIndexView(buildReadAlongCorpus(ROWS), new Set(ROWS.map((row) => row.id)));
  return { evaluated: await evaluateReadAlong(pairs, files, view, view.audio), pairs: await pairs.resolvePairs() };
}

function candidate(ebookBookId: number, tier: ReadAlongMatchTier, flags: ReadAlongMatchFlag[] = []): ReadAlongCandidate {
  return {
    ebookBookId,
    ebookFileId: ebookBookId * 10,
    title: 'Title',
    authors: [],
    libraryId: 16,
    libraryName: null,
    language: null,
    languageMatch: 'equal',
    score: 90,
    tier,
    reasons: [],
    flags,
    otherCopies: [],
  };
}

function evaluatedRow(audio: number, best: ReadAlongCandidate | null, ownEpubFileId: number | null = null): EvaluatedReadAlong {
  return {
    audio: { bookId: audio, ownEpubFileId } as EvaluatedReadAlong['audio'],
    row: { best } as EvaluatedReadAlong['row'],
  };
}

describe('buildReadAlongBookStates', () => {
  it('derives every set from the real evaluation of the fixtures', async () => {
    const { evaluated, pairs } = await evaluateFixtures();
    const snapshot = buildReadAlongBookStates(pairs, evaluated, NOW);
    expect(snapshot).toMatchObject({
      version: 1,
      computedAt: NOW.toISOString(),
      paired: [2254, 2699],
      ready: [2254, 2484, 2699],
      pairable: [2238, 2614],
      both: [2238, 2254, 2614, 2699],
      ownEpub: [2484],
      pairs: [[2254, 2699, true]],
      suggestions: [[2238, 2614, true]],
    });
  });

  it('counts a pair from either side, and keeps one needing attention out of ready', () => {
    const snapshot = buildReadAlongBookStates([resolved(1, 2, 'needs_attention'), resolved(3, 4)], [], NOW);
    expect(snapshot.paired).toEqual([1, 2, 3, 4]);
    expect(snapshot.ready).toEqual([3, 4]);
    expect(snapshot.both).toEqual([1, 2, 3, 4]);
  });

  it('keeps an audiobook holding its own EPUB ready unless its pair needs attention', () => {
    const snapshot = buildReadAlongBookStates([resolved(1, 2, 'needs_attention')], [evaluatedRow(1, null, 11), evaluatedRow(5, null, 51)], NOW);
    expect(snapshot.ready).toEqual([5]);
  });

  it('offers only unflagged exact or likely matches with no pair, and only exact ones count as both', () => {
    const snapshot = buildReadAlongBookStates(
      [resolved(1, 2)],
      [
        evaluatedRow(1, candidate(9, 'exact')),
        evaluatedRow(10, candidate(11, 'exact')),
        evaluatedRow(20, candidate(21, 'likely')),
        evaluatedRow(30, candidate(31, 'maybe')),
        evaluatedRow(40, candidate(41, 'exact', ['abridged'])),
        evaluatedRow(50, candidate(2, 'exact')),
        evaluatedRow(60, candidate(61, 'exact'), 601),
      ],
      NOW,
    );
    expect(snapshot.suggestions).toEqual([
      [10, 11, true],
      [20, 21, false],
      [50, 2, true],
    ]);
    expect(snapshot.pairable).toEqual([10, 11, 20, 21, 50]);
    expect(snapshot.both).toEqual([1, 2, 10, 11, 50]);
    expect(snapshot.ready).toEqual([1, 2, 60]);
  });

  it('round-trips through the stored value and rejects anything else', () => {
    const snapshot = buildReadAlongBookStates([resolved(1, 2)], [], NOW);
    expect(parseReadAlongBookStates(JSON.stringify(snapshot))).toEqual(snapshot);
    expect(parseReadAlongBookStates(null)).toBeNull();
    expect(parseReadAlongBookStates('not json')).toBeNull();
    expect(parseReadAlongBookStates(JSON.stringify({ ...snapshot, version: 2 }))).toBeNull();
    expect(parseReadAlongBookStates(JSON.stringify({ ...snapshot, ready: ['1'] }))).toBeNull();
  });
});

describe('readAlongStatesForUser', () => {
  it('ranks ready over paired over pairable and names the audiobook to pair', async () => {
    const { evaluated, pairs } = await evaluateFixtures();
    const snapshot = buildReadAlongBookStates(pairs, evaluated, NOW);
    const all = new Set(ROWS.map((row) => row.id));
    expect(readAlongStatesForUser(snapshot, all)).toEqual({
      states: { 2254: 'ready', 2699: 'ready', 2484: 'ready', 2238: 'pairable', 2614: 'pairable' },
      both: [2238, 2254, 2614, 2699],
      pairWith: { 2238: 2238, 2614: 2238 },
    });
  });

  it('never shows a side the user cannot open, nor counts it as both', async () => {
    const { evaluated, pairs } = await evaluateFixtures();
    const snapshot = buildReadAlongBookStates(pairs, evaluated, NOW);
    const visible = new Set(ROWS.map((row) => row.id).filter((id) => id !== 2699 && id !== 2614));
    expect(readAlongStatesForUser(snapshot, visible)).toEqual({ states: { 2254: 'ready', 2484: 'ready' }, both: [], pairWith: {} });
  });

  it('shows an ebook paired elsewhere as paired, not pairable', () => {
    const snapshot = buildReadAlongBookStates([resolved(1, 2, 'needs_attention')], [evaluatedRow(3, candidate(2, 'likely'))], NOW);
    expect(readAlongStatesForUser(snapshot, new Set([1, 2, 3]))).toEqual({
      states: { 1: 'paired', 2: 'paired', 3: 'pairable' },
      both: [1, 2],
      pairWith: { 3: 3 },
    });
  });

  it('answers empty without a snapshot', () => {
    expect(readAlongStatesForUser(null, new Set([1]))).toEqual({ states: {}, both: [], pairWith: {} });
  });
});
