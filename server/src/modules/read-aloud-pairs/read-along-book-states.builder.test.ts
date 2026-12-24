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
async function evaluateFixtures(
  builtBookIds: number[] = [],
): Promise<{ evaluated: EvaluatedReadAlong[]; pairs: ResolvedReadAlongPair[]; narrated: number[] }> {
  const store = emptyReadAlongPairsStore();
  store.pairs['2254'] = { ebookBookId: 2699, ebookFileId: 26990, fileHash: null, pairedAt: NOW.toISOString(), pairedBy: 7 };
  const pairs = fakePairsRepository(store).repo;
  const outputs = builtBookIds.map((bookId) => ({
    bookId,
    fileId: bookId * 100,
    filename: 'narrated.epub',
    epubFileId: null,
    epubHash: null,
    language: null,
  }));
  const files = {
    findReadAlongOutputs: (ids: readonly number[]) => Promise.resolve(outputs.filter((output) => ids.includes(output.bookId))),
    findActiveJobIds: () => Promise.resolve(new Map<number, string>()),
  };
  const view = new ReadAlongIndexView(buildReadAlongCorpus(ROWS), new Set(ROWS.map((row) => row.id)));
  return { evaluated: await evaluateReadAlong(pairs, files, view, view.audio), pairs: await pairs.resolvePairs(), narrated: builtBookIds };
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

function evaluatedRow(audio: number, best: ReadAlongCandidate | null, ownEpubFileId: number | null = null, built = false): EvaluatedReadAlong {
  return {
    audio: { bookId: audio, ownEpubFileId } as EvaluatedReadAlong['audio'],
    row: { best, readAlong: built ? { fileId: audio * 100, stale: false } : null } as EvaluatedReadAlong['row'],
  };
}

describe('buildReadAlongBookStates', () => {
  it('keeps the pairs, the suggestions and the built read-alongs of the real evaluation of the fixtures', async () => {
    const { evaluated, pairs, narrated } = await evaluateFixtures([2254]);
    expect(buildReadAlongBookStates(pairs, evaluated, narrated, NOW)).toEqual({
      version: 2,
      computedAt: NOW.toISOString(),
      pairs: [[2254, 2699, true]],
      suggestions: [[2238, 2614, true]],
      built: [2254],
    });
  });

  it('counts as built every record holding a narrated EPUB, an ebook-only one too, and nothing else', () => {
    const snapshot = buildReadAlongBookStates([resolved(1, 2), resolved(3, 4, 'needs_attention')], [evaluatedRow(5, null, 51)], [77, 6, 6], NOW);
    expect(snapshot.built).toEqual([6, 77]);
  });

  it('offers only unflagged exact or likely matches with no pair and no EPUB of its own', () => {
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
      [],
      NOW,
    );
    expect(snapshot.suggestions).toEqual([
      [10, 11, true],
      [20, 21, false],
      [50, 2, true],
    ]);
  });

  it('round-trips through the stored value and rejects anything else, the first version included', () => {
    const snapshot = buildReadAlongBookStates([resolved(1, 2)], [], [1], NOW);
    expect(parseReadAlongBookStates(JSON.stringify(snapshot))).toEqual(snapshot);
    expect(parseReadAlongBookStates(null)).toBeNull();
    expect(parseReadAlongBookStates('not json')).toBeNull();
    expect(parseReadAlongBookStates(JSON.stringify({ ...snapshot, version: 1 }))).toBeNull();
    expect(parseReadAlongBookStates(JSON.stringify({ ...snapshot, built: ['1'] }))).toBeNull();
  });
});

describe('readAlongStatesForUser', () => {
  it('calls a pair paired, not ready, until its read-along is built', async () => {
    const { evaluated, pairs, narrated } = await evaluateFixtures();
    const all = new Set(ROWS.map((row) => row.id));
    expect(readAlongStatesForUser(buildReadAlongBookStates(pairs, evaluated, narrated, NOW), all)).toEqual({
      states: { 2254: 'paired', 2699: 'paired', 2238: 'pairable', 2614: 'pairable' },
      both: [2238, 2254, 2614, 2699],
      pairWith: { 2238: 2238, 2614: 2238 },
    });
  });

  it('calls ready only the record holding the built read-along, and ranks ready over paired over pairable', async () => {
    const { evaluated, pairs, narrated } = await evaluateFixtures([2254]);
    const all = new Set(ROWS.map((row) => row.id));
    expect(readAlongStatesForUser(buildReadAlongBookStates(pairs, evaluated, narrated, NOW), all).states).toEqual({
      2254: 'ready',
      2699: 'paired',
      2238: 'pairable',
      2614: 'pairable',
    });
  });

  it('never shows a side the user cannot open, nor counts it as both', async () => {
    const { evaluated, pairs, narrated } = await evaluateFixtures();
    const snapshot = buildReadAlongBookStates(pairs, evaluated, narrated, NOW);
    const visible = new Set(ROWS.map((row) => row.id).filter((id) => id !== 2699 && id !== 2614));
    expect(readAlongStatesForUser(snapshot, visible)).toEqual({ states: { 2254: 'paired' }, both: [], pairWith: {} });
  });

  it('never marks the ebook of a pair whose audiobook the user cannot open', async () => {
    const { evaluated, pairs, narrated } = await evaluateFixtures();
    const snapshot = buildReadAlongBookStates(pairs, evaluated, narrated, NOW);
    const visible = new Set(ROWS.map((row) => row.id).filter((id) => id !== 2254));
    expect(readAlongStatesForUser(snapshot, visible).states[2699]).toBeUndefined();
  });

  it('shows an ebook paired elsewhere as paired, not pairable', () => {
    const snapshot = buildReadAlongBookStates([resolved(1, 2, 'needs_attention')], [evaluatedRow(3, candidate(2, 'likely'))], [], NOW);
    expect(readAlongStatesForUser(snapshot, new Set([1, 2, 3]))).toEqual({
      states: { 1: 'paired', 2: 'paired', 3: 'pairable' },
      both: [1, 2],
      pairWith: { 3: 3 },
    });
  });

  it('offers an ebook the first suggested audiobook the person may pair with, skipping ones they may not', () => {
    const snapshot = {
      version: 2,
      computedAt: NOW.toISOString(),
      pairs: [],
      suggestions: [
        [10, 30, false],
        [11, 30, false],
      ],
      built: [],
    } as never;
    expect(readAlongStatesForUser(snapshot, new Set([10, 11, 30]), (audio) => audio === 11).pairWith).toEqual({ 11: 11, 30: 11 });
    expect(readAlongStatesForUser(snapshot, new Set([10, 11, 30]), () => false).pairWith).toEqual({});
  });

  it('answers empty without a snapshot', () => {
    expect(readAlongStatesForUser(null, new Set([1]))).toEqual({ states: {}, both: [], pairWith: {} });
  });
});
