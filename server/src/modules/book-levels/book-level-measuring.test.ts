import { describe, expect, it, vi } from 'vitest';

import type { DiscoverLevelsService } from '../discover/discover-levels.service';
import { BookTextError } from '../story-guides/text/book-text.types';
import type { BookTextService, LevelText } from '../story-guides/text/book-text.service';
import { BookLevelMeasuring, isFrench, pythonRoundInt } from './book-level-measuring';
import type { BookLevelsRepository, MeasureCandidate } from './book-levels.repository';

const candidate = (bookId: number, language: string | null = 'fr'): MeasureCandidate => ({
  bookFileId: bookId * 10,
  bookId,
  absolutePath: `/books/${bookId}.epub`,
  fileSize: 1000,
  fileMtime: new Date('2026-12-01T00:00:00Z'),
  language,
});

/** A profile of `words` running words of one known word ('le', rank 1) and nothing else. */
const known = (words: number, sections = 3, failedSections = 0): LevelText => ({
  profile: { words, tokens: new Map([['le', words]]), sentenceWords: words, sentences: 1 },
  sections,
  failedSections,
});

function setup(books: MeasureCandidate[], texts: Record<string, LevelText | Error>, cancelAfter = Infinity) {
  let served = false;
  const repo = {
    loadLexicon: vi.fn(() => Promise.resolve({ forms: new Map([['le', 'le']]), lemmas: new Map([['le', { rank: 1 }]]) })),
    countStale: vi.fn(() => Promise.resolve(books.length)),
    startMeasuring: vi.fn(() => Promise.resolve()),
    nextStale: vi.fn(() => {
      const batch = served ? [] : books;
      served = true;
      return Promise.resolve(batch);
    }),
    saveMeasure: vi.fn(() => Promise.resolve()),
    progress: vi.fn((_: number, counts: { processed: number }) => Promise.resolve(counts.processed >= cancelAfter)),
  };
  const bookTexts = {
    readLevelText: vi.fn((path: string) => {
      const text = texts[path]!;
      return text instanceof Error ? Promise.reject(text) : Promise.resolve(text);
    }),
  };
  const levels = { saveMeasured: vi.fn(() => Promise.resolve()) };
  const measuring = new BookLevelMeasuring(
    repo as unknown as BookLevelsRepository,
    bookTexts as unknown as BookTextService,
    levels as unknown as DiscoverLevelsService,
  );
  return { measuring, repo, bookTexts, levels };
}

describe('BookLevelMeasuring', () => {
  it('stores every outcome, and writes a level only for a book it measured', async () => {
    const books = [candidate(1), candidate(2, 'en'), candidate(3), candidate(4), candidate(5), candidate(6, null)];
    const { measuring, repo, levels, bookTexts } = setup(books, {
      '/books/1.epub': known(2125),
      '/books/3.epub': new BookTextError('unreadable', 'not a book'),
      '/books/4.epub': known(3000, 10, 2),
      '/books/5.epub': known(1499),
    });
    const onProgress = vi.fn();

    const counts = await measuring.run(7, 2, onProgress);

    expect(counts).toEqual({ processed: 6, measured: 1, skipped: 3, failed: 2, cancelled: false });
    expect(repo.startMeasuring).toHaveBeenCalledWith(7, 6);
    expect(bookTexts.readLevelText).toHaveBeenCalledTimes(4);
    expect(repo.saveMeasure.mock.calls.map(([row]) => [(row as { bookId: number }).bookId, (row as { outcome: string }).outcome])).toEqual([
      [1, 'measured'],
      [2, 'not-french'],
      [3, 'unreadable'],
      [4, 'sections-failed'],
      [5, 'too-little-text'],
      [6, 'not-french'],
    ]);
    expect(repo.saveMeasure.mock.calls[0]![0]).toMatchObject({
      measurerVersion: 1,
      lexiconId: 2,
      fileSize: 1000,
      language: 'fr',
      words: 2125,
      n95: 500,
      cefr: 'B1',
    });
    // 2125 words make 8.5 pages, which Python rounds to the even 8.
    expect(levels.saveMeasured).toHaveBeenCalledWith({ bookId: 1, cefr: 'B1', unknownPerPage: 0, n95: 500, pagesEst: 8 });
    expect(levels.saveMeasured).toHaveBeenCalledTimes(1);
    expect(onProgress).toHaveBeenCalledTimes(7);
  });

  it('stops before the next book once a cancel is asked', async () => {
    const { measuring, bookTexts } = setup(
      [candidate(1), candidate(2), candidate(3)],
      { '/books/1.epub': known(2000), '/books/2.epub': known(2000) },
      1,
    );

    expect(await measuring.run(7, 2, () => undefined)).toMatchObject({ processed: 1, cancelled: true });
    expect(bookTexts.readLevelText).toHaveBeenCalledTimes(1);
  });

  it('lets a failure that is not the book’s own stop the run', async () => {
    const { measuring } = setup([candidate(1)], { '/books/1.epub': new Error('database gone') });
    await expect(measuring.run(7, 2, () => undefined)).rejects.toThrow('database gone');
  });
});

describe('isFrench and pythonRoundInt', () => {
  it('takes French language tags as written by metadata and by the text detector', () => {
    expect(['fr', 'fr-fr', 'fr_ca', 'fre', 'fra', 'french', 'français'].every(isFrench)).toBe(true);
    expect(['en', 'frisian', 'und', null].some(isFrench)).toBe(false);
  });

  it('rounds halves to the even neighbour, as Python does', () => {
    expect([0.5, 1.5, 2.5, 8.5, 8.4, 8.6].map(pythonRoundInt)).toEqual([0, 2, 2, 8, 8, 9]);
  });
});
