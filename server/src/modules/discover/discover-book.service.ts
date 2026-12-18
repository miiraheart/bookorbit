import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  MetadataProviderKey,
  type DiscoverBookDetail,
  type DiscoverDetailStatus,
  type GoodreadsShelfItem,
  type MetadataCandidate,
} from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { GoodreadsRepository } from '../goodreads/goodreads.repository';
import { MetadataFetchService } from '../metadata-fetch/metadata-fetch.service';
import { DISCOVER_POLITENESS } from './discover.config';
import { DiscoverItemsService } from './discover-items.service';
import { UserRateLimiter } from './discover-limits';
import { DiscoverPace, type PaceClock } from '../goodreads-http/discover-pace';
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

  private async details(user: RequestUser, goodreadsId: string): Promise<{ candidate: MetadataCandidate | null; status: DiscoverDetailStatus }> {
    const now = this.clock.now();
    const cached = await this.users.bookDetail(goodreadsId);
    if (cached && now - cached.fetchedAt.getTime() < DISCOVER_DETAIL.maxAgeMs) return { candidate: cached.candidate, status: 'cached' };
    const stale = cached?.candidate ?? null;
    if ((this.failedUntil.get(goodreadsId) ?? 0) > now || this.pace.isPaused(now))
      return { candidate: stale, status: stale ? 'cached' : 'unavailable' };
    if (!this.everyone.canTake(EVERYONE) || !this.perUser.tryTake(user.id)) return { candidate: stale, status: 'rate-limited' };
    this.everyone.tryTake(EVERYONE);
    const candidate = await this.lookup(goodreadsId);
    if (candidate) {
      this.failedUntil.delete(goodreadsId);
      await this.users.saveBookDetail(goodreadsId, candidate, new Date(this.clock.now()));
      return { candidate, status: 'fetched' };
    }
    this.failedUntil.set(goodreadsId, this.clock.now() + DISCOVER_DETAIL.failureTtlMs);
    return { candidate: stale, status: stale ? 'cached' : 'unavailable' };
  }

  async book(user: RequestUser, goodreadsId: string, french = false): Promise<DiscoverBookDetail> {
    if (!GOODREADS_ID_RE.test(goodreadsId)) throw new BadRequestException('A Goodreads book id is digits only');
    const [[stored], snapshot] = await Promise.all([this.repo.itemsByGoodreadsIds([goodreadsId]), this.goodreads.findSnapshot(user.id)]);
    const rows = (Array.isArray(snapshot?.items) ? snapshot.items : []) as Partial<GoodreadsShelfItem>[];
    const shelfRow = rows.find((row) => row.goodreadsId === goodreadsId);
    if (!stored && !shelfRow) throw new NotFoundException(`No Discover book ${goodreadsId}`);
    const item = stored ?? fromShelf(shelfRow!, new Date(this.clock.now()));
    const [{ candidate, status }, decorated, authorId] = await Promise.all([
      this.details(user, goodreadsId),
      this.items.prepare(user, [item], 'all', french),
      item.authors[0] ? this.users.authorIdByName(item.authors[0]) : Promise.resolve(null),
    ]);
    return { item: decorated.toItem(pick(item)), candidate, detailStatus: status, authorId, cards: decorated.cards };
  }
}
