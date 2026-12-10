import { Injectable, NotFoundException } from '@nestjs/common';
import {
  DISCOVER_GENRE_TABS,
  Permission,
  type DiscoverAvailability,
  type DiscoverItem,
  type DiscoverLanguageFilter,
  type DiscoverOverview,
  type DiscoverTabKey,
  type DiscoverTabPage,
} from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { BookService } from '../book/book.service';
import { BookRequestService } from '../book-request/book-request.service';
import { GoodreadsRepository } from '../goodreads/goodreads.repository';
import { DISCOVER_OPTIONS, DISCOVER_ROW_LIMITS, JURIED_PRIZES } from './discover.config';
import { orderTabs, scoreTabs } from './discover-genres';
import { availabilityQueries, foldOwnership, readSnapshot } from './discover-ownership';
import { DiscoverRefreshService } from './discover-refresh.service';
import { awardsRow, inLanguage, otherAppearances, pickFeatured, toDiscoverItem, trendingRow } from './discover-rows';
import { DiscoverRepository, type StoredDiscoverEntry } from './discover.repository';

const NO_OWNERSHIP = { bookIds: [], possiblyOwnedBookId: null, possiblyOwnedTitle: null, requests: {} };

/** Which rows each language can have at all, from the configured sources. */
export function discoverAvailability(): DiscoverAvailability {
  return {
    trending: { en: true, fr: DISCOVER_OPTIONS.frenchTrendingSource !== null },
    awards: { en: true, fr: JURIED_PRIZES.some((prize) => prize.language === 'fr') },
  };
}

export function isDiscoverTab(tab: string): tab is DiscoverTabKey {
  return tab === 'all' || (DISCOVER_GENRE_TABS as readonly string[]).includes(tab);
}

/** Reads only what the nightly refresh stored: no outside call is made while a page is open. */
@Injectable()
export class DiscoverService {
  constructor(
    private readonly repo: DiscoverRepository,
    private readonly goodreads: GoodreadsRepository,
    private readonly requests: BookRequestService,
    private readonly books: BookService,
    private readonly refresh: DiscoverRefreshService,
  ) {}

  /** Why a feed failed is for those who may refresh; everyone else sees when and how many, not the error. */
  async overview(user: RequestUser): Promise<DiscoverOverview> {
    const showErrors = user.isSuperuser || user.permissions.includes(Permission.ManageMetadataConfig);
    const { readBookIds } = readSnapshot(await this.goodreads.findSnapshot(user.id));
    const [genres, feeds] = await Promise.all([this.repo.readGenres(user.id, readBookIds), this.repo.listFeeds()]);
    const refreshedAt = feeds.reduce<Date | null>(
      (newest, feed) => (feed.lastSuccessAt && (!newest || feed.lastSuccessAt > newest) ? feed.lastSuccessAt : newest),
      null,
    );
    return {
      tabs: orderTabs(scoreTabs(genres)),
      refreshedAt: refreshedAt?.toISOString() ?? null,
      refreshing: this.refresh.status().running,
      feeds: feeds.map((feed) => ({
        key: feed.feedKey,
        lastAttemptAt: feed.lastAttemptAt?.toISOString() ?? null,
        lastSuccessAt: feed.lastSuccessAt?.toISOString() ?? null,
        lastError: showErrors ? feed.lastError : null,
        itemCount: feed.itemCount,
      })),
      availability: discoverAvailability(),
    };
  }

  async tab(user: RequestUser, tab: string, lang: DiscoverLanguageFilter): Promise<DiscoverTabPage> {
    if (!isDiscoverTab(tab)) throw new NotFoundException(`Unknown Discover tab ${tab}`);
    const availability = discoverAvailability();
    const trendingAvailable = lang === 'all' || availability.trending[lang];
    const awardsAvailable = lang === 'all' || availability.awards[lang];
    const entries = inLanguage(await this.repo.entries(tab === 'all' ? null : tab), lang);
    const trending = trendingAvailable ? trendingRow(entries, DISCOVER_ROW_LIMITS.trending) : [];
    const awards = awardsAvailable ? awardsRow(entries, DISCOVER_ROW_LIMITS.awards) : [];
    const [trendingItems, awardItems] = await this.toItems(user, trending, awards);
    const cards = await this.cards(user, [...trendingItems, ...awardItems]);
    const visible = new Set(cards.map((card) => card.id));
    for (const item of [...trendingItems, ...awardItems]) item.bookIds = item.bookIds.filter((id) => visible.has(id));
    return {
      tab,
      lang,
      featured: pickFeatured(trendingItems, awardItems),
      rows: [
        { kind: 'trending', available: trendingAvailable, items: trendingItems },
        { kind: 'awards', available: awardsAvailable, items: awardItems },
      ],
      cards,
    };
  }

  /** One availability call for the whole tab, as the by-author row does. */
  private async toItems(user: RequestUser, ...rows: StoredDiscoverEntry[][]): Promise<DiscoverItem[][]> {
    const shown = [...new Map(rows.flat().map((entry) => [entry.item.id, entry.item])).values()];
    if (shown.length === 0) return rows.map(() => []);
    const goodreadsIds = shown.map((item) => item.goodreadsId);
    const { index, queries } = availabilityQueries(shown);
    const [answers, snapshot, ownRequests, appearances] = await Promise.all([
      this.requests.checkAvailability(queries, user),
      this.goodreads.findSnapshot(user.id),
      this.goodreads.findRequests(user.id, goodreadsIds),
      this.repo.entriesOfItems(shown.map((item) => item.id)),
    ]);
    const ownership = foldOwnership(index, answers, readSnapshot(snapshot).bookIdsByGoodreadsId, ownRequests);
    return rows.map((row) =>
      row.map((entry) => toDiscoverItem(entry, otherAppearances(entry, appearances), ownership.get(entry.item.goodreadsId) ?? NO_OWNERSHIP)),
    );
  }

  private async cards(user: RequestUser, items: readonly DiscoverItem[]) {
    const ids = [...new Set(items.flatMap((item) => [...item.bookIds, ...(item.possiblyOwnedBookId ? [item.possiblyOwnedBookId] : [])]))];
    return ids.length === 0 ? [] : this.books.findCardsByIds(user, ids);
  }
}
