import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { ScannerService } from '../scanner/scanner.service';
import { compareWorkKeys, editionAgreement, workKeys } from '../work-match/work-match-keys';
import { WorkMatchService, type SameWorkMatch, type WorkBook } from '../work-match/work-match.service';
import { BookLinkService } from './book-link.service';

const EVENT = 'book_link.link_scanned';
/** Books matched per round trip, so a first scan of thousands of books never builds one huge probe. */
const CHUNK_SIZE = 200;

export interface ScannedBookLinkCounts {
  linked: number;
  alreadyLinked: number;
  /** Matched, but the new book is already in another group or the group is full. */
  skipped: number;
  unmatched: number;
  failed: number;
}

function bookKeys(book: WorkBook) {
  return workKeys({ title: book.title, subtitle: book.subtitle, authors: book.authors, language: book.language, abridged: book.abridged });
}

/**
 * Stricter than the matcher's own title match, since nobody reviews these links: the whole title,
 * subtitle included, exactly the same author surnames, the same stated language on both sides, and
 * the same volume or part numbers and edition flags (abridged, omnibus, dramatized). So an omnibus
 * never joins one of its volumes, and a French download never joins the English edition.
 */
function sameTitleAndAuthors(left: WorkBook, right: WorkBook): boolean {
  const leftKeys = bookKeys(left);
  const rightKeys = bookKeys(right);
  return (
    compareWorkKeys(leftKeys, rightKeys) === 'title' &&
    leftKeys.surnames.size === rightKeys.surnames.size &&
    [...leftKeys.surnames].every((surname) => rightKeys.surnames.has(surname)) &&
    editionAgreement(leftKeys, rightKeys) === 'same'
  );
}

/**
 * Links each book a scan adds to a library with `linkNewBooksToExistingWorks` on to the same work
 * already in another library, as another edition. Built for download folders scanned as libraries,
 * whose files must stay where the download client seeds them: nothing is merged and no file moves.
 */
@Injectable()
export class ScannedBookLinker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ScannedBookLinker.name);

  constructor(
    private readonly scanner: ScannerService,
    private readonly works: WorkMatchService,
    private readonly links: BookLinkService,
  ) {}

  onModuleInit(): void {
    this.scanner.setNewBookLinker(async (libraryId, bookIds) => {
      await this.linkNewBooks(libraryId, bookIds);
    });
  }

  onModuleDestroy(): void {
    this.scanner.setNewBookLinker(null);
  }

  /**
   * Links on a certain match (a shared ISBN, edition id or existing link, in one stated language with
   * alike editions), or on the same title by exactly the same authors under the same rule; anything
   * weaker is left alone. Only a book in another library holding the same medium
   * counts. Never throws: a failure leaves the books unlinked.
   */
  async linkNewBooks(libraryId: number, bookIds: number[]): Promise<ScannedBookLinkCounts> {
    const startedAt = Date.now();
    const counts: ScannedBookLinkCounts = { linked: 0, alreadyLinked: 0, skipped: 0, unmatched: 0, failed: 0 };
    this.logger.debug(`[${EVENT}] [start] libraryId=${libraryId} bookCount=${bookIds.length} - linking new books to their work`);

    for (let start = 0; start < bookIds.length; start += CHUNK_SIZE) {
      const chunk = bookIds.slice(start, start + CHUNK_SIZE);
      try {
        await this.linkChunk(chunk, counts);
      } catch (err) {
        counts.failed += chunk.length;
        this.logger.warn(
          `[${EVENT}] [fail] libraryId=${libraryId} durationMs=${Date.now() - startedAt} bookCount=${chunk.length} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - new books left unlinked`,
        );
      }
    }

    this.logger.log(
      `[${EVENT}] [end] libraryId=${libraryId} durationMs=${Date.now() - startedAt} bookCount=${bookIds.length} linked=${counts.linked} alreadyLinked=${counts.alreadyLinked} skipped=${counts.skipped} unmatched=${counts.unmatched} failed=${counts.failed} - new books linked to their work`,
    );
    return counts;
  }

  private async linkChunk(bookIds: number[], counts: ScannedBookLinkCounts): Promise<void> {
    const books = (await this.works.describeBooks(bookIds, null)).filter((book) => book.media.length > 0);
    counts.unmatched += bookIds.length - books.length;
    const found = await this.works.findSameWorkBooksMany(
      books.map((book) => ({ identity: {}, fromBookIds: [book.bookId] })),
      null,
    );
    const eligible = books.map((book, index) =>
      found[index].filter((match) => match.libraryId !== book.libraryId && match.media.some((medium) => book.media.includes(medium))),
    );
    const titleOnly = (match: SameWorkMatch) => match.confidence === 'probable' && match.matchedOn === 'title';
    const titled = new Map(
      (
        await this.works.describeBooks(
          eligible
            .flat()
            .filter(titleOnly)
            .map((match) => match.bookId),
          null,
        )
      ).map((book) => [book.bookId, book]),
    );

    for (const [index, book] of books.entries()) {
      const target =
        eligible[index].find((match) => match.confidence === 'certain') ??
        eligible[index].find((match) => titleOnly(match) && titled.has(match.bookId) && sameTitleAndAuthors(book, titled.get(match.bookId)!));
      if (!target) {
        counts.unmatched++;
        continue;
      }
      try {
        const outcome = await this.links.linkSameWork(target.bookId, book.bookId, null);
        if (outcome === 'linked') counts.linked++;
        else if (outcome === 'already_linked') counts.alreadyLinked++;
        else counts.skipped++;
      } catch (err) {
        counts.failed++;
        this.logger.warn(
          `[${EVENT}] [fail] bookId=${book.bookId} shelfBookId=${target.bookId} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - new book left unlinked`,
        );
      }
    }
  }
}
