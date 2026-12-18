import { realpath } from 'node:fs/promises';

import { Injectable } from '@nestjs/common';
import {
  CEFR_LEVELS,
  type CefrLevel,
  type DiscoverLevelImportResult,
  type DiscoverLevelRows,
  type DiscoverGenreTab,
  type DiscoverLevelSettings,
  type DiscoverTabKey,
} from '@bookorbit/types';

import { LibraryScopeService } from '../../common/library-scope/library-scope.service';
import type { RequestUser } from '../../common/types/request-user';
import { BookService } from '../book/book.service';
import { CustomMetadataRepository } from '../custom-metadata/custom-metadata.repository';
import { CustomMetadataService } from '../custom-metadata/custom-metadata.service';
import { levelGenresOf, levelIndex, parseMeasuredBooks, pathCandidates, stepUpLevels, type FolderRoot, type MeasuredBook } from './discover-levels';
import { DiscoverLevelsRepository, type StoredLevel } from './discover-levels.repository';

/** The custom field that shows a book's CEFR level on its page and to the smart playlist rules. */
/** When she already has a "cefr" field of another type, the levels go to "CEFR (Discover)" instead. */
export const CEFR_FIELD = { key: 'cefr', label: 'CEFR', fallbackKey: 'cefr_discover', fallbackLabel: 'CEFR (Discover)' } as const;

const ROW_LIMIT = 20;

/** Measured French reading levels: imported from the measuring script, and "French at my level" built from them. */
@Injectable()
export class DiscoverLevelsService {
  constructor(
    private readonly levels: DiscoverLevelsRepository,
    private readonly books: BookService,
    private readonly customFields: CustomMetadataService,
    private readonly customRepo: CustomMetadataRepository,
    private readonly libraryScope: LibraryScopeService,
  ) {}

  /**
   * Stores each measured book against its library copy, matched by the absolute path of one of its files (the
   * script's /datalib path read through the library folders' links), else by title and author, and writes its
   * level to the book's "CEFR" custom field.
   */
  async import(body: unknown, now = new Date()): Promise<DiscoverLevelImportResult> {
    const { books: measured, skipped } = parseMeasuredBooks(body);
    const roots = await this.folderRoots();
    const candidates = new Map(measured.map((book) => [book, book.path ? pathCandidates(book.path, roots) : []]));
    const byPath = await this.levels.booksByPath([...new Set([...candidates.values()].flat())]);
    const pathHit = (book: MeasuredBook) =>
      candidates
        .get(book)!
        .map((path) => byPath.get(path))
        .find((id) => id !== undefined);
    const rest = measured.filter((book) => pathHit(book) === undefined);
    const byTitle = await this.levels.booksByTitle(rest.filter((book) => book.title));
    const titleKey = (book: MeasuredBook) => `${book.title.toLowerCase()}|${book.author.toLowerCase()}`;
    const titleHit = (book: MeasuredBook) => (book.title ? byTitle.get(titleKey(book)) : undefined);
    const matched = measured.flatMap((book) => {
      const bookId = pathHit(book) ?? titleHit(book);
      return bookId === undefined ? [] : [{ ...book, bookId }];
    });
    const unique = [...new Map(matched.map((book) => [book.bookId, book])).values()];
    await this.levels.save(unique, now);
    await this.writeCefrField(unique);
    const unmatched = rest.filter((book) => titleHit(book) === undefined);
    return {
      received: measured.length + skipped,
      skipped,
      matchedByPath: measured.length - rest.length,
      matchedByTitle: rest.length - unmatched.length,
      unmatched: unmatched.length,
      unmatchedTitles: unmatched.slice(0, 10).map((book) => (book.title ? `${book.title} (${book.author})` : (book.path ?? ''))),
    };
  }

  /**
   * A level the server measured for a book: it replaces an imported one (whose genres stay) and goes to the
   * book's CEFR field, as an import's does.
   */
  async saveMeasured(
    level: { bookId: number; cefr: CefrLevel; unknownPerPage: number; n95: number | null; pagesEst: number },
    now = new Date(),
  ): Promise<void> {
    await this.levels.saveMeasured(level, now);
    await this.writeCefrField([level]);
  }

  private async folderRoots(): Promise<FolderRoot[]> {
    return Promise.all((await this.levels.folderPaths()).map(async (folder) => ({ folder, real: await realpath(folder).catch(() => folder) })));
  }

  private async writeCefrField(books: readonly { bookId: number; cefr: CefrLevel }[]): Promise<void> {
    if (books.length === 0) return;
    const libraryIds = await this.levels.libraryIdsOf(books.map((book) => book.bookId));
    const own = await this.customRepo.findFieldByKey(CEFR_FIELD.key);
    const existing = own && own.type !== 'text' ? await this.customRepo.findFieldByKey(CEFR_FIELD.fallbackKey) : own;
    let fieldId: number;
    if (!existing || existing.type !== 'text') {
      fieldId = (
        await this.customFields.createField({ label: own ? CEFR_FIELD.fallbackLabel : CEFR_FIELD.label, type: 'text', enabledLibraryIds: libraryIds })
      ).id;
    } else {
      fieldId = existing.id;
      if (existing.archivedAt) await this.customFields.restoreField(fieldId);
      const enabled = await this.levels.fieldLibraryIds(fieldId);
      const missing = libraryIds.filter((id) => !enabled.includes(id));
      if (missing.length > 0) await this.customFields.updateField(fieldId, { enabledLibraryIds: [...enabled, ...missing] });
    }
    for (const book of books) await this.customRepo.upsertValue(book.bookId, fieldId, { valueText: book.cefr });
  }

  /**
   * "French at my level" and "One step up" for a tab: her books she has not read, easiest first, filtered to
   * the tab's genres; only the books she may see.
   */
  async rows(user: RequestUser, tab: DiscoverTabKey, settings: DiscoverLevelSettings): Promise<DiscoverLevelRows> {
    if (!(await this.levels.any())) return { atLevel: [], stepUp: [], settings, empty: true };
    const range = CEFR_LEVELS.filter((level) => levelIndex(level) >= levelIndex(settings.min) && levelIndex(level) <= levelIndex(settings.max));
    const base = {
      userId: user.id,
      libraryIds: await this.libraryScope.visibleIdsOrAll(user),
      genres: tab === 'all' ? null : levelGenresOf(tab as DiscoverGenreTab),
      limit: ROW_LIMIT * 2,
    };
    const cap = settings.maxUnknownPerPage;
    /** A book of her range with more unknown words a page than she asked for is a step up too, before the next level. */
    const [atLevel, overCap, above] = await Promise.all([
      this.levels.levelRow({ ...base, levels: range, unknown: cap === null ? null : { atMost: cap } }),
      cap === null ? Promise.resolve([]) : this.levels.levelRow({ ...base, levels: range, unknown: { over: cap } }),
      this.levels.levelRow({ ...base, levels: stepUpLevels(settings), unknown: null }),
    ]);
    const picked = [atLevel, [...overCap, ...above].slice(0, ROW_LIMIT * 2)];
    const cards = new Map(
      (await this.books.findCardsByIds(user, [...new Set(picked.flat().map((row) => row.bookId))])).map((card) => [card.id, card]),
    );
    const toBooks = (rows: StoredLevel[]) =>
      rows
        .flatMap((row) => {
          const card = cards.get(row.bookId);
          return card ? [{ card, cefr: row.cefr, unknownPerPage: row.unknownPerPage, pagesEst: row.pagesEst }] : [];
        })
        .slice(0, ROW_LIMIT);
    return { atLevel: toBooks(picked[0]), stepUp: toBooks(picked[1]), settings, empty: false };
  }
}
