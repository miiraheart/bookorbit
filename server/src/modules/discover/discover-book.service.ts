import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { MetadataProviderKey, type DiscoverBookDetail, type DiscoverDetailStatus, type MetadataCandidate } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { MetadataFetchService } from '../metadata-fetch/metadata-fetch.service';
import { DiscoverItemsService } from './discover-items.service';
import { UserRateLimiter } from './discover-limits';
import { pick } from './discover-shelf-input';
import { DISCOVER_DETAIL } from './discover-sources.config';
import { DiscoverUserRepository } from './discover-user.repository';
import { DiscoverRepository, type StoredDiscoverItem } from './discover.repository';

const GOODREADS_ID_RE = /^\d{1,20}$/;

/** A book no feed lists any more, opened from a shared link: what the lookup said is all there is. */
function fromCandidate(goodreadsId: string, candidate: MetadataCandidate, now: Date): StoredDiscoverItem | null {
  if (!candidate.title) return null;
  const language = candidate.language === 'fr' || candidate.language === 'en' ? candidate.language : null;
  return {
    id: 0,
    goodreadsId,
    title: candidate.title,
    authors: candidate.authors ?? [],
    coverUrl: candidate.coverUrl ?? null,
    description: null,
    avgRating: candidate.communityRating ?? null,
    ratingsCount: candidate.communityRatingCount ?? null,
    publishedYear: candidate.publishedYear ?? null,
    language,
    languages: language ? [language] : [],
    genreTabs: [],
    firstSeenAt: now,
  };
}

/**
 * The in-app sheet for a book that is not on the shelf. The stored book is always enough to show it;
 * the details (blurb, pages, series, genres) come through the same Goodreads lookup the Goodreads page
 * uses, kept 30 days when it succeeds, with a per-user allowance for lookups.
 */
@Injectable()
export class DiscoverBookService {
  private readonly logger = new Logger(DiscoverBookService.name);
  /** Swapped in tests to move the clock. */
  now: () => number = () => Date.now();
  private readonly limiter = new UserRateLimiter(DISCOVER_DETAIL.perUserLimit, DISCOVER_DETAIL.perUserWindowMs, () => this.now());

  constructor(
    private readonly repo: DiscoverRepository,
    private readonly users: DiscoverUserRepository,
    private readonly items: DiscoverItemsService,
    private readonly metadata: MetadataFetchService,
  ) {}

  private async details(user: RequestUser, goodreadsId: string): Promise<{ candidate: MetadataCandidate | null; status: DiscoverDetailStatus }> {
    const cached = await this.users.bookDetail(goodreadsId);
    if (cached && this.now() - cached.fetchedAt.getTime() < DISCOVER_DETAIL.maxAgeMs) return { candidate: cached.candidate, status: 'cached' };
    if (!this.limiter.tryTake(user.id)) return { candidate: cached?.candidate ?? null, status: 'rate-limited' };
    const found = await this.metadata.lookupById(MetadataProviderKey.GOODREADS, goodreadsId).catch((err: unknown) => {
      this.logger.warn(`[discover.book] [fail] goodreadsId=${goodreadsId} - ${err instanceof Error ? err.message : String(err)}`);
      return null;
    });
    if (found?.candidate) {
      await this.users.saveBookDetail(goodreadsId, found.candidate, new Date(this.now()));
      return { candidate: found.candidate, status: 'fetched' };
    }
    return { candidate: cached?.candidate ?? null, status: cached ? 'cached' : 'unavailable' };
  }

  async book(user: RequestUser, goodreadsId: string): Promise<DiscoverBookDetail> {
    if (!GOODREADS_ID_RE.test(goodreadsId)) throw new BadRequestException('A Goodreads book id is digits only');
    const [[stored], { candidate, status }] = await Promise.all([this.repo.itemsByGoodreadsIds([goodreadsId]), this.details(user, goodreadsId)]);
    const item = stored ?? (candidate ? fromCandidate(goodreadsId, candidate, new Date(this.now())) : null);
    if (!item) throw new NotFoundException(`No Discover book ${goodreadsId}`);
    const [decorated, authorId] = await Promise.all([
      this.items.prepare(user, [item], 'all'),
      item.authors[0] ? this.users.authorIdByName(item.authors[0]) : Promise.resolve(null),
    ]);
    return { item: decorated.toItem(pick(item)), candidate, detailStatus: status, authorId, cards: decorated.cards };
  }
}
