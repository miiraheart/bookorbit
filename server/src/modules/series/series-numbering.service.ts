import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';

import type { BookSeriesIndexSuggestions, SeriesUnnumberedBooks, SetSeriesIndexesRequest, SetSeriesIndexesResult } from '@bookorbit/types';
import { SERIES_UNNUMBERED_LIMIT } from '@bookorbit/types';
import { SeriesMembershipService, type SeriesMembershipRef } from '../../common/services/series-membership.service';
import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { BookService } from '../book/book.service';
import { BookMetadataLockService } from '../book-metadata-lock/book-metadata-lock.service';
import { LibraryService } from '../library/library.service';
import { SeriesNumberingRepository, type UnnumberedMemberRow } from './series-numbering.repository';
import { suggestSeriesIndexes } from './utils/series-index-suggestions.utils';

/** A membership as the metadata save takes it, with a series name that is always set. */
type MembershipWithPosition = Pick<SeriesMembershipRef, 'seriesName' | 'seriesIndex' | 'unit' | 'volumeIndex'>;

const DISC_FOLDER = /^(?:cd|disc|disk|part)\s*\d+$/i;

/**
 * Positions for series books that have none. Suggestions are read from each book's title and folder;
 * a position is written only when a person sends it, and only where none is set. Everything here is
 * scoped to the libraries the person may edit, since only those books can take a position.
 */
@Injectable()
export class SeriesNumberingService {
  private readonly logger = new Logger(SeriesNumberingService.name);

  constructor(
    private readonly repo: SeriesNumberingRepository,
    private readonly libraryService: LibraryService,
    private readonly bookService: BookService,
    private readonly locks: BookMetadataLockService,
    private readonly memberships: SeriesMembershipService,
  ) {}

  async suggestForBook(user: RequestUser, bookId: number): Promise<BookSeriesIndexSuggestions> {
    const rows = await this.repo.findUnnumberedForBook({ bookId, ...(await this.scope(user)) });
    if (rows === null) throw new NotFoundException(`Book ${bookId} not found`);
    return {
      bookId,
      memberships: rows.map((row) => ({ seriesId: row.seriesId, seriesName: row.seriesName, ...suggest(row) })),
    };
  }

  async findUnnumbered(user: RequestUser, seriesId: number, offset = 0): Promise<SeriesUnnumberedBooks> {
    const { rows, total } = await this.repo.findUnnumberedInSeries({ seriesId, limit: SERIES_UNNUMBERED_LIMIT, offset, ...(await this.scope(user)) });
    return { seriesId, total, offset, items: rows.map((row) => ({ bookId: row.bookId, title: row.title, ...suggest(row) })) };
  }

  /** Each book goes through the same save as an edit in its metadata form, so files, locks and search follow. */
  async setIndexes(user: RequestUser, seriesId: number, request: SetSeriesIndexesRequest): Promise<SetSeriesIndexesResult> {
    const event = 'series.set_indexes';
    const startedAt = Date.now();
    const bookIds = [...new Set(request.items.map((item) => item.bookId))];
    this.logger.log(`[${event}] [start] seriesId=${seriesId} userId=${user.id} books=${bookIds.length} - series positions update started`);

    const result: SetSeriesIndexesResult = { updated: [], conflicts: [], locked: [], failed: [] };
    const [open, lockedByBook] = await Promise.all([
      this.repo.findStillUnnumbered({ seriesId, bookIds, ...(await this.scope(user)) }),
      this.locks.getLockedFieldsMap(bookIds),
    ]);

    for (const item of dedupe(request.items)) {
      const lockedFields = lockedByBook.get(item.bookId) ?? [];
      if (!open.has(item.bookId)) {
        result.conflicts.push(item.bookId);
      } else if (lockedFields.includes('seriesName') || lockedFields.includes('seriesIndex')) {
        result.locked.push(item.bookId);
      } else {
        result[await this.writeIndex(user, seriesId, item.bookId, item.seriesIndex)].push(item.bookId);
      }
    }

    this.logger.log(
      `[${event}] [end] seriesId=${seriesId} durationMs=${Date.now() - startedAt} updated=${result.updated.length} conflicts=${result.conflicts.length} locked=${result.locked.length} failed=${result.failed.length} - series positions update completed`,
    );
    return result;
  }

  private async writeIndex(user: RequestUser, seriesId: number, bookId: number, seriesIndex: string): Promise<'updated' | 'conflicts' | 'failed'> {
    // Rebuilt inside the save from the memberships as they are then, so a position set meanwhile is never overwritten.
    const withPosition = (current: SeriesMembershipRef[]): MembershipWithPosition[] | null => {
      const target = current.find((membership) => membership.seriesId === seriesId);
      if (!target || target.seriesIndex !== null) return null;
      return current.map((membership) => ({
        seriesName: membership.seriesName,
        seriesIndex: membership.seriesId === seriesId ? seriesIndex : membership.seriesIndex,
        unit: membership.unit,
        volumeIndex: membership.volumeIndex,
      }));
    };
    try {
      const seriesMemberships = withPosition(await this.memberships.findByBookId(bookId));
      if (!seriesMemberships) return 'conflicts';
      await this.bookService.updateMetadata(bookId, { seriesMemberships }, user, { seriesMembershipsFromCurrent: withPosition });
      return 'updated';
    } catch (err) {
      if (err instanceof ConflictException) return 'conflicts';
      // The save can fail after its transaction committed (scores, the reloaded detail): the position is then set.
      if (await this.holdsPosition(bookId, seriesId, seriesIndex)) return 'updated';
      const errorClass = err instanceof Error ? err.name : 'Error';
      const message = sanitizeLogValue(err instanceof Error ? err.message : String(err));
      this.logger.warn(
        `[series.set_indexes] [fail] seriesId=${seriesId} bookId=${bookId} errorClass=${errorClass} error="${message}" - series position not written`,
      );
      return 'failed';
    }
  }

  private async holdsPosition(bookId: number, seriesId: number, seriesIndex: string): Promise<boolean> {
    try {
      const current = await this.memberships.findByBookId(bookId);
      return current.some((membership) => membership.seriesId === seriesId && membership.seriesIndex === seriesIndex);
    } catch {
      return false;
    }
  }

  private async scope(user: RequestUser) {
    return {
      libraryIds: await this.libraryService.findEditableLibraryIds(user),
      contentFilters: user.isSuperuser ? undefined : user.contentFilters,
    };
  }
}

function suggest(row: UnnumberedMemberRow) {
  return suggestSeriesIndexes({ title: row.title, folderName: bookFolderName(row.folderPath), seriesName: row.seriesName });
}

/** The folder that names the book: past a disc folder such as `CD 01` to the one that holds it. */
export function bookFolderName(folderPath: string): string | null {
  const parts = folderPath.split('/').filter(Boolean);
  const last = parts.at(-1);
  if (last && DISC_FOLDER.test(last)) return parts.at(-2) ?? null;
  return last ?? null;
}

function dedupe(items: SetSeriesIndexesRequest['items']): SetSeriesIndexesRequest['items'] {
  const seen = new Set<number>();
  return items.filter((item) => (seen.has(item.bookId) ? false : (seen.add(item.bookId), true)));
}
