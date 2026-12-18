import { describe, expect, it, vi } from 'vitest';
import type { BookCard } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import type { BookService } from '../book/book.service';
import type { CustomMetadataRepository } from '../custom-metadata/custom-metadata.repository';
import type { CustomMetadataService } from '../custom-metadata/custom-metadata.service';
import { authorName, levelTabs, normalizeLevels, parseMeasuredBooks, pathCandidates, stepUpLevels } from './discover-levels';
import type { DiscoverLevelsRepository, StoredLevel } from './discover-levels.repository';
import { DiscoverLevelsService } from './discover-levels.service';
import type { DiscoverUserRepository } from './discover-user.repository';

const FILE = {
  '/datalib/books/Ellana.epub': {
    path: '/datalib/books/Ellana.epub',
    title: 'Ellana',
    author: 'Pierre Bottero',
    lang: 'fr',
    words: 120000,
    lemmas: 9000,
    pages_est: 410,
    sentence_mean: 14.2,
    n95: 3200,
    n98: 9000,
    cov8k: 0.97,
    unk_per_page: 6.5,
    cefr: 'B1',
    measured_at: '2026-11-30T10:00:00Z',
    genres: ['fantasy_epique'],
  },
  '/datalib/books/Missing.epub': {
    path: '/datalib/books/Missing.epub',
    title: 'Le Polar',
    author: 'Dupont, Jean',
    cefr: 'B2+',
    unk_per_page: 9,
    genre: 'polar',
  },
  '/datalib/books/NoLevel.epub': { path: '/datalib/books/NoLevel.epub', title: 'Sans niveau', author: 'X' },
};

describe('Measured reading levels', () => {
  it('reads the measuring script file, keyed by path, with its "+" levels, counting books with no level', () => {
    const { books, skipped } = parseMeasuredBooks(FILE);
    expect(skipped).toBe(1);
    expect(books).toHaveLength(2);
    expect(books[0]).toMatchObject({
      path: '/datalib/books/Ellana.epub',
      cefr: 'B1',
      unknownPerPage: 6.5,
      n95: 3200,
      pagesEst: 410,
      genres: ['fantasy_epique'],
    });
    expect(books[1]).toMatchObject({ cefr: 'B2+', author: 'Jean Dupont', genres: ['polar'], measuredAt: null });
    expect(parseMeasuredBooks({ '/a.epub': { title: '', cefr: 'B1' } }).books).toHaveLength(1);
    expect(parseMeasuredBooks('nonsense')).toEqual({ books: [], skipped: 0 });
    expect(authorName('Pierre Bottero')).toBe('Pierre Bottero');
  });

  it('reads a /datalib path through the library folders linked there', () => {
    const roots = [
      { folder: '/books/ebooks', real: '/datalib/mylibrary/Books' },
      { folder: '/books/requests', real: '/datalib/mylibrary/Books/BookOrbit-Requests' },
      { folder: '/datalib/other', real: '/datalib/other' },
    ];
    expect(pathCandidates('/datalib/mylibrary/Books/French/A/b.epub', roots)).toEqual([
      '/datalib/mylibrary/Books/French/A/b.epub',
      '/books/ebooks/French/A/b.epub',
    ]);
    expect(pathCandidates('/datalib/mylibrary/Books/BookOrbit-Requests/c.epub', roots)).toEqual([
      '/datalib/mylibrary/Books/BookOrbit-Requests/c.epub',
      '/books/ebooks/BookOrbit-Requests/c.epub',
      '/books/requests/c.epub',
    ]);
    expect(pathCandidates('/datalib/mylibrary/BooksExtra/d.epub', roots)).toEqual(['/datalib/mylibrary/BooksExtra/d.epub']);
  });

  it('keeps her level settings sane, steps one level up, and maps genres to tabs', () => {
    expect(normalizeLevels(null)).toEqual({ min: 'B1', max: 'B2', maxUnknownPerPage: null });
    expect(normalizeLevels({ min: 'C1', max: 'A2', maxUnknownPerPage: -3 })).toEqual({ min: 'C1', max: 'C1', maxUnknownPerPage: null });
    expect(stepUpLevels({ min: 'B1', max: 'B2', maxUnknownPerPage: null })).toEqual(['B2+', 'C1']);
    expect(stepUpLevels({ min: 'C1', max: 'C1+', maxUnknownPerPage: null })).toEqual(['C2']);
    expect(levelTabs(['polar', 'sorcieres_fantastique', 'unknown'])).toEqual(['mystery-thriller', 'fantasy', 'horror']);
  });
});

describe('DiscoverLevelsService', () => {
  const user = { id: 1 } as unknown as RequestUser;

  function setup(
    options: {
      field?: { id: number; type: string; archivedAt: Date | null } | null;
      levels?: Record<string, StoredLevel[]>;
      read?: number[];
      visible?: number[];
    } = {},
  ) {
    const repo = {
      folderPaths: vi.fn(() => Promise.resolve(['/nonexistent-folder-for-test'])),
      booksByPath: vi.fn(() => Promise.resolve(new Map([['/datalib/books/Ellana.epub', 11]]))),
      booksByTitle: vi.fn(() => Promise.resolve(new Map([['le polar|jean dupont', 12]]))),
      save: vi.fn(() => Promise.resolve()),
      libraryIdsOf: vi.fn(() => Promise.resolve([3])),
      fieldLibraryIds: vi.fn(() => Promise.resolve([1])),
      any: vi.fn(() => Promise.resolve(Object.keys(options.levels ?? {}).length > 0)),
      atLevels: vi.fn((levels: string[]) => Promise.resolve(levels.flatMap((level) => options.levels?.[level] ?? []))),
    };
    const custom = {
      createField: vi.fn(() => Promise.resolve({ id: 77 })),
      updateField: vi.fn(() => Promise.resolve()),
      restoreField: vi.fn(() => Promise.resolve()),
    };
    const customRepo = { findFieldByKey: vi.fn(() => Promise.resolve(options.field ?? null)), upsertValue: vi.fn(() => Promise.resolve()) };
    const users = { readBooks: vi.fn(() => Promise.resolve((options.read ?? []).map((bookId) => ({ bookId, status: 'read' })))) };
    const books = {
      findCardsByIds: vi.fn((_: unknown, ids: number[]) =>
        Promise.resolve(ids.filter((id) => (options.visible ?? ids).includes(id)).map((id) => ({ id, title: `Book ${id}` }) as BookCard)),
      ),
    };
    const service = new DiscoverLevelsService(
      repo as unknown as DiscoverLevelsRepository,
      users as unknown as DiscoverUserRepository,
      books as unknown as BookService,
      custom as unknown as CustomMetadataService,
      customRepo as unknown as CustomMetadataRepository,
    );
    return { service, repo, custom, customRepo };
  }

  it('matches by file path, else by title and author, stores the levels and writes the CEFR custom field', async () => {
    const { service, repo, custom, customRepo } = setup();
    const result = await service.import(FILE);
    expect(result).toEqual({ received: 3, skipped: 1, matchedByPath: 1, matchedByTitle: 1, unmatched: 0, unmatchedTitles: [] });
    expect(repo.booksByTitle).toHaveBeenCalledWith([expect.objectContaining({ title: 'Le Polar', author: 'Jean Dupont' })]);
    expect(repo.save).toHaveBeenCalledWith(
      [expect.objectContaining({ bookId: 11, cefr: 'B1' }), expect.objectContaining({ bookId: 12, cefr: 'B2+' })],
      expect.any(Date),
    );
    expect(custom.createField).toHaveBeenCalledWith({ label: 'CEFR', type: 'text', enabledLibraryIds: [3] });
    expect(customRepo.upsertValue).toHaveBeenCalledWith(11, 77, { valueText: 'B1' });
    expect(customRepo.upsertValue).toHaveBeenCalledWith(12, 77, { valueText: 'B2+' });
  });

  it('writes to CEFR (Discover) when her own cefr field is not text, and reuses it on the next import', async () => {
    const first = setup({ field: { id: 5, type: 'number', archivedAt: null } });
    await first.service.import(FILE);
    expect(first.custom.createField).toHaveBeenCalledWith({ label: 'CEFR (Discover)', type: 'text', enabledLibraryIds: [3] });
    const fields: Record<string, { id: number; type: string; archivedAt: null }> = {
      cefr: { id: 5, type: 'number', archivedAt: null },
      cefr_discover: { id: 9, type: 'text', archivedAt: null },
    };
    const second = setup();
    second.customRepo.findFieldByKey.mockImplementation(((key: string) => Promise.resolve(fields[key] ?? null)) as never);
    await second.service.import(FILE);
    expect(second.custom.createField).not.toHaveBeenCalled();
    expect(second.customRepo.upsertValue).toHaveBeenCalledWith(11, 9, { valueText: 'B1' });
  });

  it("reuses an existing CEFR field, turning it on for the books' libraries", async () => {
    const { service, custom, customRepo } = setup({ field: { id: 5, type: 'text', archivedAt: null } });
    await service.import(FILE);
    expect(custom.createField).not.toHaveBeenCalled();
    expect(custom.updateField).toHaveBeenCalledWith(5, { enabledLibraryIds: [1, 3] });
    expect(customRepo.upsertValue).toHaveBeenCalledWith(11, 5, { valueText: 'B1' });
  });

  it('offers her unread books at her level, easiest first, by tab genre, and one step up', async () => {
    const level = (bookId: number, cefr: 'B1' | 'B2' | 'C1', genres: string[]): StoredLevel => ({
      bookId,
      cefr,
      unknownPerPage: bookId,
      pagesEst: 300,
      genres,
    });
    const { service, repo } = setup({
      levels: {
        B1: [level(1, 'B1', ['polar']), level(2, 'B1', ['fantasy_epique'])],
        B2: [level(3, 'B2', ['fantasy_epique'])],
        C1: [level(4, 'C1', ['fantasy_epique'])],
        C2: [level(5, 'C2', ['fantasy_epique'])],
      },
      read: [2],
      visible: [1, 3, 4, 5],
    });
    const all = await service.rows(user, 'all', { min: 'B1', max: 'B2', maxUnknownPerPage: 8 });
    expect(all.atLevel.map((book) => [book.card.id, book.cefr])).toEqual([
      [1, 'B1'],
      [3, 'B2'],
    ]);
    expect(all.stepUp.map((book) => book.card.id)).toEqual([4]);
    expect(repo.atLevels).toHaveBeenCalledWith(['B1', 'B1+', 'B2'], null);
    const capped = await service.rows(user, 'all', { min: 'B1', max: 'B2', maxUnknownPerPage: 2 });
    expect(capped.atLevel.map((book) => book.card.id)).toEqual([1]);
    expect(capped.stepUp.map((book) => book.card.id)).toEqual([3, 4]);
    expect((await service.rows(user, 'fantasy', { min: 'B1', max: 'B2', maxUnknownPerPage: null })).atLevel.map((book) => book.card.id)).toEqual([3]);
    expect((await setup().service.rows(user, 'all', { min: 'B1', max: 'B2', maxUnknownPerPage: null })).empty).toBe(true);
  });
});
