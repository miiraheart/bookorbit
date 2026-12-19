import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  MetadataProviderKey,
  type DiscoverBookDetail,
  type DiscoverBookDetails,
  type DiscoverDetailStatus,
  type GoodreadsShelfItem,
  type MetadataCandidate,
} from '@bookorbit/types';

import { lastValueFrom, toArray } from 'rxjs';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { GoodreadsRepository } from '../goodreads/goodreads.repository';
import { MetadataFetchService } from '../metadata-fetch/metadata-fetch.service';
import { DISCOVER_POLITENESS } from './discover.config';
import { DiscoverItemsService } from './discover-items.service';
import { UserRateLimiter } from './discover-limits';
import { DiscoverPace, type PaceClock } from './discover-pace';
import { pick } from './discover-shelf-input';
import { DISCOVER_DETAIL } from './discover-sources.config';
import { DiscoverUserRepository } from './discover-user.repository';
import { DiscoverRepository, type StoredDiscoverItem } from './discover.repository';

const GOODREADS_ID_RE = /^\d{1,20}$/;
const HOUR_MS = 60 * 60 * 1000;
/** The key the shared hourly ceiling counts under. */
const EVERYONE = 0;

/** A book from her own Goodreads shelves that no feed lists: the shelf row is what there is to show. */
function fromShelf(row: Partial<GoodreadsShelfItem>, now: Date): StoredDiscoverItem {
  return {
    id: 0,
    goodreadsId: row.goodreadsId!,
    title: row.title ?? '',
    authors: row.authors ?? [],
    coverUrl: row.coverUrl ?? null,
    description: null,
    avgRating: null,
    ratingsCount: null,
    publishedYear: null,
    language: null,
    languages: [],
    genreTabs: [],
    source: 'goodreads',
    frTitle: null,
    frCoverUrl: null,
    frIsbn13: null,
    editionLanguage: null,
    firstSeenAt: now,
  };
}

/**
 * The in-app sheet for a book that is not on the shelf. Only books Discover stores, or books on her own
 * Goodreads shelves, can be opened. The stored book is always enough to show it; the details (blurb,
 * pages, series, genres) come through the same Goodreads lookup the Goodreads page uses, in turn on the
 * shared Discover pace (spacing and pause), kept 30 days when it succeeds, a failure remembered 6 hours,
 * with an allowance per user and a ceiling for everyone.
 */
@Injectable()
export class DiscoverBookService {
  private readonly logger = new Logger(DiscoverBookService.name);
  /** Swapped in tests to move the clock without waiting. */
  clock: PaceClock = { now: () => Date.now(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) };
  private readonly perUser = new UserRateLimiter(DISCOVER_DETAIL.perUserLimit, DISCOVER_DETAIL.perUserWindowMs, () => this.clock.now());
  private readonly everyone = new UserRateLimiter(DISCOVER_DETAIL.perHourLookups, HOUR_MS, () => this.clock.now());
  private readonly failedUntil = new Map<string, number>();

  constructor(
    private readonly repo: DiscoverRepository,
    private readonly users: DiscoverUserRepository,
    private readonly items: DiscoverItemsService,
    private readonly metadata: MetadataFetchService,
    private readonly goodreads: GoodreadsRepository,
    private readonly pace: DiscoverPace,
  ) {}

  private async lookup(goodreadsId: string): Promise<MetadataCandidate | null> {
    try {
      const found = await this.pace.spaced(DISCOVER_POLITENESS.spacingMs, this.clock, () =>
        this.metadata.lookupById(MetadataProviderKey.GOODREADS, goodreadsId),
      );
      return found?.candidate ?? null;
    } catch (err) {
      this.logger.warn(`[discover.book] [fail] goodreadsId=${goodreadsId} - ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }

  /** What is kept for this book: its details if fresh, else what a lookup would start from. */
  private async kept(goodreadsId: string): Promise<{ candidate: MetadataCandidate | null; fresh: boolean }> {
    const cached = await this.users.bookDetail(goodreadsId);
    const fresh = cached !== null && this.clock.now() - cached.fetchedAt.getTime() < DISCOVER_DETAIL.maxAgeMs;
    return { candidate: cached?.candidate ?? null, fresh };
  }

  /** The stored book, or the shelf row of a book on her own Goodreads shelves; nothing else opens. */
  private async storedItem(user: RequestUser, goodreadsId: string): Promise<StoredDiscoverItem> {
    if (!GOODREADS_ID_RE.test(goodreadsId)) throw new BadRequestException('A Goodreads book id is digits only');
    const [[stored], snapshot] = await Promise.all([this.repo.itemsByGoodreadsIds([goodreadsId]), this.goodreads.findSnapshot(user.id)]);
    const rows = (Array.isArray(snapshot?.items) ? snapshot.items : []) as Partial<GoodreadsShelfItem>[];
    const shelfRow = rows.find((row) => row.goodreadsId === goodreadsId);
    if (!stored && !shelfRow) throw new NotFoundException(`No Discover book ${goodreadsId}`);
    return stored ?? fromShelf(shelfRow!, new Date(this.clock.now()));
  }

  /**
   * The book as stored, answered at once: the sheet never waits on a lookup to show it. Details kept
   * less than 30 days come with it; otherwise it says `pending` and the sheet asks `details`.
   */
  async book(user: RequestUser, goodreadsId: string, french = false): Promise<DiscoverBookDetail> {
    const item = await this.storedItem(user, goodreadsId);
    const [kept, decorated, authorId] = await Promise.all([
      this.kept(goodreadsId),
      this.items.prepare(user, [item], 'all', french),
      item.authors[0] ? this.users.authorIdByName(item.authors[0]) : Promise.resolve(null),
    ]);
    return {
      item: decorated.toItem(pick(item)),
      candidate: kept.candidate,
      detailStatus: kept.fresh ? 'cached' : 'pending',
      authorId,
      cards: decorated.cards,
    };
  }

  /**
   * The book's details: the Goodreads lookup, on the shared Discover pace, kept 30 days when it
   * succeeds, a failure remembered 6 hours, within an allowance per user and a ceiling for everyone.
   * When Goodreads has nothing, Google Books and Open Library are asked (by ISBN when one is known,
   * else by title and author); what they give is shown but not kept, so Goodreads is tried again later.
   */
  async details(user: RequestUser, goodreadsId: string, french = false): Promise<DiscoverBookDetails> {
    const item = await this.storedItem(user, goodreadsId);
    const now = this.clock.now();
    const kept = await this.kept(goodreadsId);
    if (kept.fresh) return { candidate: kept.candidate, detailStatus: 'cached' };
    const stale = kept.candidate;
    if ((this.failedUntil.get(goodreadsId) ?? 0) > now || this.pace.isPaused(now)) return this.orFallback(item, stale, 'unavailable', french);
    if (!this.everyone.canTake(EVERYONE) || !this.perUser.tryTake(user.id)) return this.orFallback(item, stale, 'rate-limited', french);
    this.everyone.tryTake(EVERYONE);
    const candidate = await this.lookup(goodreadsId);
    if (candidate) {
      this.failedUntil.delete(goodreadsId);
      await this.users.saveBookDetail(goodreadsId, candidate, new Date(this.clock.now()));
      return { candidate, detailStatus: 'fetched' };
    }
    this.failedUntil.set(goodreadsId, this.clock.now() + DISCOVER_DETAIL.failureTtlMs);
    return this.orFallback(item, stale, 'unavailable', french);
  }

  private async orFallback(
    item: StoredDiscoverItem,
    stale: MetadataCandidate | null,
    status: DiscoverDetailStatus,
    french: boolean,
  ): Promise<DiscoverBookDetails> {
    if (stale) return { candidate: stale, detailStatus: 'cached' };
    const found = await this.fallback(item, french);
    return found ? { candidate: found, detailStatus: 'fallback' } : { candidate: null, detailStatus: status };
  }

  /** The first candidate Google Books or Open Library return for the book, or null. The French edition's ISBN only on a French sheet. */
  private async fallback(item: StoredDiscoverItem, french: boolean): Promise<MetadataCandidate | null> {
    try {
      const found = await lastValueFrom(
        this.metadata
          .searchCandidates({ title: item.title, author: item.authors[0], isbn: french ? (item.frIsbn13 ?? undefined) : undefined }, [
            MetadataProviderKey.GOOGLE,
            MetadataProviderKey.OPEN_LIBRARY,
          ])
          .pipe(toArray()),
      );
      return found[0] ?? null;
    } catch (err) {
      this.logger.warn(
        `[discover.book] [fail] goodreadsId=${item.goodreadsId} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - fallback lookup failed`,
      );
      return null;
    }
  }
}
