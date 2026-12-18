import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { DiscoverListPage } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { hiddenBy } from './discover-hidden';
import { DiscoverItemsService } from './discover-items.service';
import { normalizePreferences } from './discover-limits';
import { DiscoverListsRepository, type StoredDiscoverList } from './discover-lists.repository';
import { DiscoverOnDemandService } from './discover-on-demand.service';
import { DiscoverPageCache } from './discover-page-cache';
import { listCard } from './discover-shelves';
import { fetchListPage, listFeedKey } from './discover-source-feeds';
import { DISCOVER_LISTS } from './discover-sources.config';
import { DiscoverUserRepository } from './discover-user.repository';
import { DiscoverRepository } from './discover.repository';

const LIST_ID_RE = /^\d{1,12}$/;

/** A public list inside the app: stored pages first; a missing or week-old first page, or a next page, read on demand. */
@Injectable()
export class DiscoverListsService {
  private readonly logger = new Logger(DiscoverListsService.name);
  /** Swapped in tests to move the clock. */
  now: () => number = () => Date.now();

  constructor(
    private readonly repo: DiscoverRepository,
    private readonly lists: DiscoverListsRepository,
    private readonly onDemand: DiscoverOnDemandService,
    private readonly items: DiscoverItemsService,
    private readonly cache: DiscoverPageCache,
    private readonly users: DiscoverUserRepository,
  ) {}

  /** Only lists a genre catalogue showed can be opened: a request never names a Goodreads page. */
  private async known(id: string): Promise<StoredDiscoverList> {
    const list = LIST_ID_RE.test(id) ? await this.lists.find(id) : null;
    if (!list) throw new NotFoundException(`Unknown Discover list ${id}`);
    return list;
  }

  async page(user: RequestUser, id: string, french = false): Promise<DiscoverListPage> {
    const list = await this.known(id);
    const stale = list.pages === 0 || !list.fetchedAt || this.now() - list.fetchedAt.getTime() > DISCOVER_LISTS.maxAgeMs;
    if (stale) {
      try {
        await this.read(user, list, 1);
      } catch (err) {
        if (list.pages === 0) throw err;
        this.logger.warn(`[discover.list] [fail] list=${id} - kept the stored page: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return this.view(user, id, french);
  }

  /** The next 100 books, when Goodreads has them and the list is not at its last offered page. */
  async more(user: RequestUser, id: string, french = false): Promise<DiscoverListPage> {
    const list = await this.known(id);
    if (list.pages > 0 && list.hasMore && list.pages < DISCOVER_LISTS.maxPages) await this.read(user, list, list.pages + 1);
    return this.view(user, id, french);
  }

  private async read(user: RequestUser, list: StoredDiscoverList, page: number): Promise<void> {
    const result = await this.onDemand.run(user.id, (fetcher) => fetchListPage(fetcher, list, page));
    if (result.feed.entries.length === 0) throw new NotFoundException(`List ${list.id} page ${page} has no books`);
    const now = new Date(this.now());
    await this.repo.replaceFeed(result.feed, now, page === 1 ? {} : { fromRank: (page - 1) * DISCOVER_LISTS.booksPerPage + 1 });
    await this.lists.markFetched(list.id, page, result.hasMore, result.header, now);
    this.cache.clear();
  }

  private async view(user: RequestUser, id: string, french: boolean): Promise<DiscoverListPage> {
    const list = await this.known(id);
    const hidden = hiddenBy(normalizePreferences(await this.users.preferences(user.id)));
    // Pages are read at different times, so a book whose rank moved can sit on two of them: it shows once, at its best place.
    const seen = new Set<number>();
    const entries = (await this.repo.entries({ feedKeys: [listFeedKey(id)] })).filter(
      (entry) => !hidden(entry.item) && !seen.has(entry.item.id) && seen.add(entry.item.id),
    );
    const decorated = await this.items.prepare(
      user,
      entries.map((entry) => entry.item),
      'all',
      french,
    );
    return {
      list: { ...listCard(list), fetchedAt: list.fetchedAt?.toISOString() ?? null },
      items: entries.map((entry, index) => decorated.toItem({ item: entry.item, entry, rank: index + 1, movement: null })),
      hasMore: list.hasMore && list.pages < DISCOVER_LISTS.maxPages,
      pages: list.pages,
      cards: decorated.cards,
    };
  }
}
