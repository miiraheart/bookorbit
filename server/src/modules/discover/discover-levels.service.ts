import { realpath } from 'node:fs/promises';

import { Injectable } from '@nestjs/common';
import {
  CEFR_LEVELS,
  type DiscoverLevelImportResult,
  type DiscoverLevelRows,
  type DiscoverLevelSettings,
  type DiscoverTabKey,
} from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { BookService } from '../book/book.service';
import { CustomMetadataRepository } from '../custom-metadata/custom-metadata.repository';
import { CustomMetadataService } from '../custom-metadata/custom-metadata.service';
import { levelIndex, levelTabs, parseMeasuredBooks, pathCandidates, stepUpLevels, type FolderRoot, type MeasuredBook } from './discover-levels';
import { DiscoverLevelsRepository, type StoredLevel } from './discover-levels.repository';
import { DiscoverUserRepository } from './discover-user.repository';

/** The custom field that shows a book's CEFR level on its page and to the smart playlist rules. */
/** When she already has a "cefr" field of another type, the levels go to "CEFR (Discover)" instead. */
export const CEFR_FIELD = { key: 'cefr', label: 'CEFR', fallbackKey: 'cefr_discover', fallbackLabel: 'CEFR (Discover)' } as const;

const ROW_LIMIT = 20;

/** Measured French reading levels: imported from the measuring script, and "French at my level" built from them. */
@Injectable()
export class DiscoverLevelsService {
  constructor(
    private readonly levels: DiscoverLevelsRepository,
    private readonly users: DiscoverUserRepository,
    private readonly books: BookService,
    private readonly customFields: CustomMetadataService,
    private readonly customRepo: CustomMetadataRepository,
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

  private async folderRoots(): Promise<FolderRoot[]> {
    return Promise.all((await this.levels.folderPaths()).map(async (folder) => ({ folder, real: await realpath(folder).catch(() => folder) })));
  }

  private async writeCefrField(books: readonly (MeasuredBook & { bookId: number })[]): Promise<void> {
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
    const [inRange, above, reads] = await Promise.all([
      this.levels.atLevels(range, null),
      this.levels.atLevels(stepUpLevels(settings), null),
      this.users.readBooks(user.id),
    ]);
    const cap = settings.maxUnknownPerPage;
    const overCap = (row: StoredLevel) => cap !== null && row.unknownPerPage !== null && row.unknownPerPage > cap;
    const atLevel = inRange.filter((row) => !overCap(row));
    /** A book of her range with more unknown words a page than she asked for is a step up too, before the next level. */
    const stepUp = [...inRange.filter(overCap), ...above];
    const read = new Set(reads.filter((entry) => entry.status === 'read').map((entry) => entry.bookId));
    const keep = (rows: StoredLevel[]) =>
      rows.filter((row) => !read.has(row.bookId) && (tab === 'all' || levelTabs(row.genres).includes(tab as never))).slice(0, ROW_LIMIT * 2);
    const picked = [keep(atLevel), keep(stepUp)];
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
