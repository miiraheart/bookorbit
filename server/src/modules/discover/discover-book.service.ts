import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  MetadataProviderKey,
  type DiscoverBookDetail,
  type DiscoverBookDetails,
  type DiscoverLookupStatus,
  type GoodreadsShelfItem,
  type MetadataCandidate,
} from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { GoodreadsRepository } from '../goodreads/goodreads.repository';
import { MetadataFetchService } from '../metadata-fetch/metadata-fetch.service';
import { DISCOVER_POLITENESS } from './discover.config';
import { DiscoverItemsService } from './discover-items.service';
import { UserRateLimiter } from './discover-limits';
import { DiscoverPace, DiscoverPausedError, type PaceClock } from './discover-pace';
import { pick } from './discover-shelf-input';
import { DISCOVER_DETAIL } from './discover-sources.config';
import { DiscoverUserRepository } from './discover-user.repository';
import { DiscoverRepository, type StoredDiscoverItem } from './discover.repository';

const GOODREADS_ID_RE = /^\d{1,20}$/;
const HOUR_MS = 60 * 60 * 1000;
/** The key the shared hourly ceiling counts under. */
const EVERYONE = 0;
/** Above this many remembered answers, the expired ones are dropped before another is kept. */
const REMEMBERED_PRUNE_AT = 500;

type LookupOutcome = MetadataCandidate | null | 'paused';

/** A fallback without a blurb of its own keeps the one the stored book has. */
function withStoredBlurb(candidate: MetadataCandidate, item: StoredDiscoverItem): MetadataCandidate {
  return candidate.description || !item.description ? candidate : { ...candidate, description: item.description ?? undefined };
}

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
  private readonly fallbackPerUser = new UserRateLimiter(DISCOVER_DETAIL.perUserLimit, DISCOVER_DETAIL.perUserWindowMs, () => this.clock.now());
  private readonly failedUntil = new Map<string, number>();
  /** A Goodreads lookup still on its way: a second caller for the same book waits for it, uncharged. */
  private readonly lookups = new Map<string, Promise<LookupOutcome>>();
  /** A match the fallback found, kept as long as a failed lookup is; a miss (or a provider that timed out) is asked again. */
  private readonly fallbacks = new Map<string, { candidate: MetadataCandidate; until: number }>();

  constructor(
    private readonly repo: DiscoverRepository,
    private readonly users: DiscoverUserRepository,
    private readonly items: DiscoverItemsService,
    private readonly metadata: MetadataFetchService,
    private readonly goodreads: GoodreadsRepository,
    private readonly pace: DiscoverPace,
  ) {}

  /** A pause that starts while the lookup waits its turn says nothing about the book: it is not a failure. */
  private async lookup(goodreadsId: string): Promise<LookupOutcome> {
    try {
      const found = await this.pace.spaced(DISCOVER_POLITENESS.spacingMs, this.clock, () =>
        this.metadata.lookupById(MetadataProviderKey.GOODREADS, goodreadsId),
      );
      return found?.candidate ?? null;
    } catch (err) {
      if (err instanceof DiscoverPausedError) return 'paused';
      this.logger.warn(`[discover.book] [fail] goodreadsId=${goodreadsId} - ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }

  /** One lookup per book at a time, its outcome kept for every caller waiting on it. */
  private sharedLookup(goodreadsId: string): Promise<LookupOutcome> {
    const work = (async () => {
      const found = await this.lookup(goodreadsId);
      if (found === null) this.failedUntil.set(goodreadsId, this.clock.now() + DISCOVER_DETAIL.failureTtlMs);
      else if (found !== 'paused') {
        this.failedUntil.delete(goodreadsId);
        await this.users.saveBookDetail(goodreadsId, found, new Date(this.clock.now()));
      }
      return found;
    })().finally(() => this.lookups.delete(goodreadsId));
    this.lookups.set(goodreadsId, work);
    return work;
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
    const [stored] = await this.repo.itemsByGoodreadsIds([goodreadsId]);
    if (stored) return stored;
    const snapshot = await this.goodreads.findSnapshot(user.id);
    const rows = (Array.isArray(snapshot?.items) ? snapshot.items : []) as Partial<GoodreadsShelfItem>[];
    const shelfRow = rows.find((row) => row.goodreadsId === goodreadsId);
    if (!shelfRow) throw new NotFoundException(`No Discover book ${goodreadsId}`);
    return fromShelf(shelfRow, new Date(this.clock.now()));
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
   * else by title and author); what they give is shown and remembered a while, never stored, so
   * Goodreads is tried again later. A lookup already on its way for the book is shared, uncharged.
   */
  async details(user: RequestUser, goodreadsId: string, french = false): Promise<DiscoverBookDetails> {
    const item = await this.storedItem(user, goodreadsId);
    let running = this.lookups.get(goodreadsId);
    let stale: MetadataCandidate | null = null;
    if (!running) {
      const kept = await this.kept(goodreadsId);
      if (kept.fresh) return { candidate: kept.candidate, detailStatus: 'cached' };
      stale = kept.candidate;
      running = this.lookups.get(goodreadsId);
    }
    if (!running) {
      const now = this.clock.now();
      if ((this.failedUntil.get(goodreadsId) ?? 0) > now || this.pace.isPaused(now)) return this.orFallback(user, item, stale, 'unavailable', french);
      if (!this.everyone.canTake(EVERYONE) || !this.perUser.tryTake(user.id)) return this.orFallback(user, item, stale, 'rate-limited', french);
      this.everyone.tryTake(EVERYONE);
      running = this.sharedLookup(goodreadsId);
    }
    const found = await running;
    if (found && found !== 'paused') return { candidate: found, detailStatus: 'fetched' };
    return this.orFallback(user, item, stale, 'unavailable', french);
  }

  private async orFallback(
    user: RequestUser,
    item: StoredDiscoverItem,
    stale: MetadataCandidate | null,
    status: DiscoverLookupStatus,
    french: boolean,
  ): Promise<DiscoverBookDetails> {
    if (stale) return { candidate: stale, detailStatus: 'cached' };
    const key = `${item.goodreadsId}:${french ? 'fr' : 'all'}`;
    const remembered = this.fallbacks.get(key);
    let found: MetadataCandidate | null | undefined = remembered && remembered.until > this.clock.now() ? remembered.candidate : undefined;
    if (found === undefined) {
      if (!this.fallbackPerUser.tryTake(user.id)) return { candidate: null, detailStatus: 'rate-limited' };
      found = await this.fallback(item, french);
      if (found) this.remember(key, found);
    }
    return found ? { candidate: withStoredBlurb(found, item), detailStatus: 'fallback' } : { candidate: null, detailStatus: status };
  }

  private remember(key: string, candidate: MetadataCandidate): void {
    const now = this.clock.now();
    if (this.fallbacks.size >= REMEMBERED_PRUNE_AT) {
      for (const [old, entry] of this.fallbacks) {
        if (entry.until <= now) this.fallbacks.delete(old);
      }
    }
    this.fallbacks.set(key, { candidate, until: now + DISCOVER_DETAIL.failureTtlMs });
  }

  /** The best match Google Books and Open Library have for the book, ranked together, or null. The French edition's ISBN only on a French sheet. */
  private async fallback(item: StoredDiscoverItem, french: boolean): Promise<MetadataCandidate | null> {
    const startedAt = this.clock.now();
    const isbn = french ? (item.frIsbn13 ?? undefined) : undefined;
    try {
      const found = await this.metadata.bestCandidate({ title: item.title, author: item.authors[0], isbn }, [
        MetadataProviderKey.GOOGLE,
        MetadataProviderKey.OPEN_LIBRARY,
      ]);
      this.logger.log(
        `[discover.book_fallback] [end] goodreadsId=${item.goodreadsId} byIsbn=${isbn !== undefined} durationMs=${this.clock.now() - startedAt} found=${found ? found.provider : 'none'} - fallback lookup completed`,
      );
      return found;
    } catch (err) {
      this.logger.warn(
        `[discover.book_fallback] [fail] goodreadsId=${item.goodreadsId} byIsbn=${isbn !== undefined} durationMs=${this.clock.now() - startedAt} errorClass=${err instanceof Error ? err.name : 'Error'} error="${sanitizeLogValue(err instanceof Error ? err.message : String(err))}" - fallback lookup failed`,
      );
      return null;
    }
  }
}
