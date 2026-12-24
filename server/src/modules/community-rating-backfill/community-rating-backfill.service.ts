import { Injectable, Logger } from '@nestjs/common';
import { MetadataProviderKey, type MetadataCandidate } from '@bookorbit/types';

import { runAsBackgroundWork } from '../../common/provider-pace/pace-lane';
import { ProviderRegistry } from '../metadata-fetch/provider-registry';
import { ProviderThrottleError } from '../metadata-fetch/provider-throttle.error';
import { isIdentifiable, type MetadataProvider } from '../metadata-fetch/providers/metadata-provider';
import { CommunityRatingBackfillRepository, type BackfillBookRow } from './community-rating-backfill.repository';
import { pickByIsbn, pickByTitle, ratingOf, type CommunityRatingBook, type CommunityRatingMatchMethod } from './community-rating-match';

const PAGE_SIZE = 25;
const GOODREADS_PAUSE_MS = 3000;
const TITLE_SEARCH_RESULTS = 10;

export interface CommunityRatingBackfillRow {
  bookId: number;
  title: string;
  authors: string[];
  provider: 'hardcover' | 'goodreads';
  method: CommunityRatingMatchMethod | null;
  rating: number | null;
  ratingCount: number | null;
  matchedTitle: string | null;
  matchedAuthors: string[];
  sourceUrl: string | null;
  written: boolean;
}

export interface CommunityRatingBackfillStatus {
  running: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  processed: number;
  written: number;
  unmatched: number;
  lastBookId: number;
  stopReason: string | null;
}

type Found = { method: CommunityRatingMatchMethod; candidate: MetadataCandidate };

@Injectable()
export class CommunityRatingBackfillService {
  private readonly logger = new Logger(CommunityRatingBackfillService.name);
  private stopRequested = false;
  private readonly halted = new Set<string>();
  private state: CommunityRatingBackfillStatus = {
    running: false,
    startedAt: null,
    finishedAt: null,
    processed: 0,
    written: 0,
    unmatched: 0,
    lastBookId: 0,
    stopReason: null,
  };

  constructor(
    private readonly repo: CommunityRatingBackfillRepository,
    private readonly registry: ProviderRegistry,
  ) {}

  status(): CommunityRatingBackfillStatus {
    return { ...this.state };
  }

  /** A bounded pass that reports every book it looked at; `write` false changes nothing. */
  async sample(options: { limit: number; bookIds?: readonly number[]; write: boolean }): Promise<CommunityRatingBackfillRow[]> {
    this.halted.clear();
    const books = await this.repo.pending(0, options.limit, options.bookIds);
    const rows: CommunityRatingBackfillRow[] = [];
    for (const book of books) rows.push(...(await this.processBook(book, options.write)));
    return rows;
  }

  start(restart: boolean): CommunityRatingBackfillStatus {
    if (this.state.running) return this.status();
    this.stopRequested = false;
    this.halted.clear();
    this.state = {
      running: true,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      processed: 0,
      written: 0,
      unmatched: 0,
      lastBookId: 0,
      stopReason: null,
    };
    void runAsBackgroundWork(() => this.runAll(restart)).catch((err: unknown) => {
      this.finish(`failed: ${err instanceof Error ? err.message : String(err)}`);
    });
    return this.status();
  }

  stop(): CommunityRatingBackfillStatus {
    if (this.state.running) this.stopRequested = true;
    return this.status();
  }

  private async runAll(restart: boolean): Promise<void> {
    let cursor = restart ? 0 : await this.repo.readCursor();
    for (;;) {
      if (this.stopRequested) return this.finish('stopped');
      if (this.halted.has('hardcover')) return this.finish('hardcover throttled');
      const books = await this.repo.pending(cursor, PAGE_SIZE);
      if (books.length === 0) {
        await this.repo.writeCursor(0);
        return this.finish(null);
      }
      for (const book of books) {
        if (this.stopRequested || this.halted.has('hardcover')) break;
        const rows = await this.processBook(book, true);
        this.state.processed += 1;
        this.state.written += rows.filter((row) => row.written).length;
        if (!rows.some((row) => row.written)) this.state.unmatched += 1;
        this.state.lastBookId = book.id;
        cursor = book.id;
      }
      await this.repo.writeCursor(cursor);
    }
  }

  private finish(stopReason: string | null): void {
    this.state = { ...this.state, running: false, finishedAt: new Date().toISOString(), stopReason };
    this.logger.log(
      `[community-rating-backfill] [end] processed=${this.state.processed} written=${this.state.written} unmatched=${this.state.unmatched} reason=${stopReason ?? 'done'}`,
    );
  }

  private async processBook(book: BackfillBookRow, write: boolean): Promise<CommunityRatingBackfillRow[]> {
    const rows: CommunityRatingBackfillRow[] = [];
    if (!book.hasHardcover && !this.halted.has('hardcover')) {
      rows.push(await this.resolve(book, 'hardcover', write, () => this.findOnHardcover(book)));
    }
    if (!book.hasGoodreads && book.goodreadsId && !this.halted.has('goodreads')) {
      rows.push(await this.resolve(book, 'goodreads', write, () => this.findOnGoodreads(book)));
      await new Promise((resolve) => setTimeout(resolve, GOODREADS_PAUSE_MS));
    }
    return rows;
  }

  private async resolve(
    book: BackfillBookRow,
    provider: 'hardcover' | 'goodreads',
    write: boolean,
    find: () => Promise<Found | null>,
  ): Promise<CommunityRatingBackfillRow> {
    const row: CommunityRatingBackfillRow = {
      bookId: book.id,
      title: book.title,
      authors: book.authors,
      provider,
      method: null,
      rating: null,
      ratingCount: null,
      matchedTitle: null,
      matchedAuthors: [],
      sourceUrl: null,
      written: false,
    };
    let found: Found | null;
    try {
      found = await find();
    } catch (err) {
      if (!(err instanceof ProviderThrottleError)) throw err;
      this.halted.add(provider);
      this.logger.warn(`[community-rating-backfill] [halt] provider=${provider} bookId=${book.id} message="throttled"`);
      return row;
    }
    const value = ratingOf(found?.candidate);
    if (!found || !value) return row;
    if (write) await this.repo.upsert(book.id, provider, value.rating, value.ratingCount);
    return { ...row, ...value, method: found.method, written: write };
  }

  private provider(key: MetadataProviderKey): MetadataProvider | undefined {
    return this.registry.find(key);
  }

  private async findOnHardcover(book: BackfillBookRow): Promise<Found | null> {
    const provider = this.provider(MetadataProviderKey.HARDCOVER);
    if (!provider) return null;
    const local: CommunityRatingBook = {
      id: book.id,
      title: book.title,
      authors: book.authors,
      isbns: [book.isbn13, book.isbn10].filter((isbn): isbn is string => Boolean(isbn)),
    };

    if (book.hardcoverId && isIdentifiable(provider)) {
      const candidate = await provider.lookupById(book.hardcoverId);
      if (ratingOf(candidate)) return { method: 'id', candidate: candidate as MetadataCandidate };
    }
    for (const isbn of local.isbns) {
      const candidate = pickByIsbn(local, await provider.search({ isbn }));
      if (candidate && ratingOf(candidate)) return { method: 'isbn', candidate };
    }
    if (local.authors.length === 0) return null;
    const candidates = await provider.search({ title: book.title, author: local.authors[0], resultsPerProvider: TITLE_SEARCH_RESULTS });
    const candidate = pickByTitle(local, candidates);
    return candidate ? { method: 'title', candidate } : null;
  }

  private async findOnGoodreads(book: BackfillBookRow): Promise<Found | null> {
    const provider = this.provider(MetadataProviderKey.GOODREADS);
    if (!provider || !isIdentifiable(provider) || !book.goodreadsId) return null;
    const candidate = await provider.lookupById(book.goodreadsId);
    return candidate ? { method: 'id', candidate } : null;
  }
}
