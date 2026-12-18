import { BadRequestException, NotFoundException } from '@nestjs/common';
import { WORD_OCCURRENCES_SHOWN } from '@bookorbit/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { RequestUser } from '../../common/types/request-user';
import type { WordRow } from '../../db/schema';
import type { AnnotationService } from '../annotation/annotation.service';
import type { BookService } from '../book/book.service';
import type { WordsLookupService } from './words-lookup.service';
import type { WordsRepository } from './words.repository';
import { cleanTranslations, WordsService } from './words.service';

const reader = { id: 3 } as RequestUser;
const now = new Date('2026-12-11T10:00:00Z');
const row = (patch: Partial<WordRow> = {}): WordRow => ({
  id: 5,
  userId: 3,
  language: 'fr',
  lemma: 'chuchoter',
  pos: 'v',
  status: 'new',
  translations: ['whispered'],
  notes: null,
  definition: null,
  createdAt: now,
  updatedAt: now,
  ...patch,
});

function setup() {
  const repo = {
    findByLemma: vi.fn(() => Promise.resolve(null as WordRow | null)),
    findById: vi.fn(() => Promise.resolve(row() as WordRow | null)),
    insertWord: vi.fn((values: Partial<WordRow>) => Promise.resolve(row(values))),
    updateWord: vi.fn((_user: number, _id: number, patch: Partial<WordRow>) => Promise.resolve(row(patch) as WordRow | null)),
    deleteWord: vi.fn(() => Promise.resolve([{ bookId: 9, annotationId: 77 }] as { bookId: number; annotationId: number }[] | null)),
    deleteOccurrence: vi.fn(),
    insertOccurrence: vi.fn(() => Promise.resolve({})),
    activeSession: vi.fn(() => Promise.resolve({ id: 12, userId: 3, title: 'Lesson', startedAt: now, endedAt: null })),
    occurrencesOf: vi.fn(() => Promise.resolve([])),
    recordAnkiSync: vi.fn(() => Promise.resolve()),
    findSession: vi.fn(() => Promise.resolve({ id: 12, userId: 3, title: 'Lesson', startedAt: now, endedAt: null } as never)),
    sessionWordCount: vi.fn(() => Promise.resolve(3)),
    occurrenceCounts: vi.fn((_userId: number, ids: number[]) => Promise.resolve(new Map(ids.map((id) => [id, 7])))),
    bookCounts: vi.fn(() =>
      Promise.resolve([
        { bookId: 9, wordCount: 4 },
        { bookId: 13, wordCount: 2 },
      ]),
    ),
    highlightsInUse: vi.fn(() => Promise.resolve(new Set<number>())),
    savingFor: vi.fn(<T>(_userId: number, work: (inside: unknown) => Promise<T>) => work(repo)),
    list: vi.fn(() => Promise.resolve({ rows: [], total: 0 })),
    savedLemmas: vi.fn(() => Promise.resolve([{ lemma: 'chuchoter', status: 'learning', surfaces: ['Chuchotait'] }])),
  };
  const books = {
    verifyBookAccess: vi.fn(() => Promise.resolve(undefined)),
    verifyFileAccess: vi.fn(() => Promise.resolve({ bookId: 9 })),
    visibleBookTitles: vi.fn((ids: number[]) => Promise.resolve(new Map(ids.filter((id) => id !== 13).map((id) => [id, `Book ${id}`])))),
  };
  const annotations = { deleteAnnotation: vi.fn(() => Promise.resolve(undefined)), ownsHighlight: vi.fn(() => Promise.resolve(true)) };
  const lookup = {
    keepLookup: vi.fn(() => Promise.resolve(undefined)),
    cachedConjugations: vi.fn(() =>
      Promise.resolve(
        new Map([['chuchoter', { infinitive: 'chuchoter', tenses: [{ mood: 'Indicatif', tense: 'Présent', forms: ['nous chuchotons'] }] }]]),
      ),
    ),
  };
  const service = new WordsService(
    repo as unknown as WordsRepository,
    books as unknown as BookService,
    annotations as unknown as AnnotationService,
    lookup as unknown as WordsLookupService,
  );
  return { repo, books, annotations, lookup, service };
}

const request = {
  lemma: 'Chuchoter',
  translations: ['whispered', ' Whispered ', 'murmured'],
  surface: 'chuchotait',
  sentence: 'Elle  chuchotait.',
  bookId: 9,
  bookFileId: 24,
  annotationId: 77,
  fragment: 'ch.xhtml#s1',
};

describe('WordsService', () => {
  let ctx: ReturnType<typeof setup>;
  beforeEach(() => (ctx = setup()));

  it('saves a new word for the signed-in reader, in the open lesson, after checking the book and file', async () => {
    await ctx.service.save(reader, request);
    // The word and its occurrence are written together, one save of this reader at a time.
    expect(ctx.repo.savingFor).toHaveBeenCalledWith(3, expect.any(Function));
    expect(ctx.books.verifyBookAccess).toHaveBeenCalledWith(9, reader);
    expect(ctx.books.verifyFileAccess).toHaveBeenCalledWith(24, reader);
    expect(ctx.annotations.ownsHighlight).toHaveBeenCalledWith(9, 77, reader);
    expect(ctx.repo.insertWord).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 3, lemma: 'chuchoter', translations: ['whispered', 'murmured'] }),
    );
    expect(ctx.repo.insertOccurrence).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 3, sessionId: 12, sentence: 'Elle chuchotait.', annotationId: 77 }),
    );
    expect(ctx.lookup.keepLookup).toHaveBeenCalledWith('chuchotait', 'Elle chuchotait.');
  });

  it('adds a new occurrence to a lemma already saved, keeping her edited translations first', async () => {
    ctx.repo.findByLemma.mockResolvedValueOnce(row({ translations: ['to whisper'] }));
    await ctx.service.save(reader, request);
    expect(ctx.repo.insertWord).not.toHaveBeenCalled();
    expect(ctx.repo.updateWord).toHaveBeenCalledWith(3, 5, expect.objectContaining({ translations: ['to whisper', 'whispered', 'murmured'] }));
  });

  it("answers a highlight that is not the reader's as not found, and refuses a file from another book", async () => {
    ctx.annotations.ownsHighlight.mockResolvedValueOnce(false);
    await expect(ctx.service.save(reader, request)).rejects.toBeInstanceOf(NotFoundException);
    ctx.books.verifyFileAccess.mockResolvedValueOnce({ bookId: 10 });
    await expect(ctx.service.save(reader, request)).rejects.toBeInstanceOf(BadRequestException);
    expect(ctx.repo.insertOccurrence).not.toHaveBeenCalled();
  });

  it("answers 404 for another reader's word, since every query is scoped to the reader", async () => {
    ctx.repo.findById.mockResolvedValueOnce(null);
    await expect(ctx.service.get(reader, 5)).rejects.toBeInstanceOf(NotFoundException);
    expect(ctx.repo.findById).toHaveBeenCalledWith(3, 5);
    ctx.repo.updateWord.mockResolvedValueOnce(null);
    await expect(ctx.service.update(reader, 5, { status: 'known' })).rejects.toBeInstanceOf(NotFoundException);
    ctx.repo.deleteWord.mockResolvedValueOnce(null);
    await expect(ctx.service.remove(reader, 5)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('loads a word with its first few places and how many there are, however often it was met', async () => {
    const word = await ctx.service.get(reader, 5);
    expect(ctx.repo.occurrencesOf).toHaveBeenCalledWith(3, [5], WORD_OCCURRENCES_SHOWN, undefined);
    expect(word.occurrenceCount).toBe(7);
  });

  it("records what Anki received for the reader's own word only", async () => {
    await ctx.service.markAnkiSynced(reader, { wordId: 5, noteId: 1700000000001, hash: 'a'.repeat(64) });
    expect(ctx.repo.recordAnkiSync).toHaveBeenCalledWith(3, 5, 1700000000001, 'a'.repeat(64));
    ctx.repo.findById.mockResolvedValueOnce(null);
    await expect(ctx.service.markAnkiSynced(reader, { wordId: 6, noteId: 1, hash: 'b'.repeat(64) })).rejects.toBeInstanceOf(NotFoundException);
    expect(ctx.repo.recordAnkiSync).toHaveBeenCalledTimes(1);
  });

  it('lists only the books the reader saved words in and may still open', async () => {
    expect(await ctx.service.savedBooks(reader)).toEqual([{ bookId: 9, title: 'Book 9', wordCount: 4 }]);
  });

  it('shows the places of the chosen book or lesson first, so a word met elsewhere earlier never names the wrong one', async () => {
    await ctx.service.list(reader, { bookId: 9 });
    expect(ctx.repo.occurrencesOf).toHaveBeenLastCalledWith(3, [], WORD_OCCURRENCES_SHOWN, { bookId: 9 });
    await ctx.service.list(reader, { sessionId: 4 });
    expect(ctx.repo.occurrencesOf).toHaveBeenLastCalledWith(3, [], WORD_OCCURRENCES_SHOWN, { sessionId: 4 });
  });

  it("finds one lesson by id for its sheet, however old, and 404s another reader's", async () => {
    expect(await ctx.service.session(reader, 1)).toMatchObject({ id: 12, title: 'Lesson' });
    ctx.repo.findSession.mockResolvedValueOnce(null);
    await expect(ctx.service.session(reader, 2)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('names the book of each place a word was met, only for books the reader may still open', async () => {
    const place = (id: number, bookId: number) => ({
      id,
      wordId: 5,
      userId: 3,
      bookId,
      bookFileId: null,
      surface: 'chuchotait',
      sentence: 'x',
      cfi: null,
      chapterTitle: null,
      fragment: null,
      sessionId: null,
      annotationId: null,
      createdAt: now,
    });
    ctx.repo.occurrencesOf.mockResolvedValueOnce([place(1, 9), place(2, 13)] as never);
    const word = await ctx.service.get(reader, 5);
    expect(ctx.books.visibleBookTitles).toHaveBeenCalledWith([9, 13], reader);
    expect(word.occurrences.map((o) => o.bookTitle)).toEqual(['Book 9', null]);
  });

  it('keeps a highlight another saved word still marks, when one word or one place goes', async () => {
    ctx.repo.highlightsInUse.mockResolvedValue(new Set([77]));
    await ctx.service.remove(reader, 5);
    expect(ctx.annotations.deleteAnnotation).not.toHaveBeenCalled();
    ctx.repo.deleteOccurrence.mockResolvedValueOnce({ id: 8, bookId: 9, annotationId: 77 });
    await ctx.service.removeOccurrence(reader, 8);
    expect(ctx.annotations.deleteAnnotation).not.toHaveBeenCalled();
    expect(ctx.repo.highlightsInUse).toHaveBeenCalledWith(3, [77]);
  });

  it('removes the highlights a deleted word drew', async () => {
    await ctx.service.remove(reader, 5);
    expect(ctx.repo.deleteWord).toHaveBeenCalledWith(3, 5);
    expect(ctx.annotations.deleteAnnotation).toHaveBeenCalledWith(9, 77, reader);
  });

  it('lists the written forms of saved lemmas for underlining, reading their conjugations in one go', async () => {
    const lemmas = await ctx.service.savedLemmas(reader, 9);
    expect(ctx.books.verifyBookAccess).toHaveBeenCalledWith(9, reader);
    expect(ctx.lookup.cachedConjugations).toHaveBeenCalledTimes(1);
    expect(ctx.lookup.cachedConjugations).toHaveBeenCalledWith(['chuchoter']);
    expect(lemmas).toEqual([{ lemma: 'chuchoter', status: 'learning', forms: expect.arrayContaining(['chuchotait', 'chuchoter', 'chuchotons']) }]);
  });

  it('refuses a lesson change that changes nothing', async () => {
    await expect(ctx.service.updateSession(reader, 1, {})).rejects.toBeInstanceOf(BadRequestException);
  });

  it('cleans translations: trimmed, no duplicates, at most eight', () => {
    expect(cleanTranslations(['a', ' A ', '', 3, ...'bcdefghij'.split('')])).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
  });
});
