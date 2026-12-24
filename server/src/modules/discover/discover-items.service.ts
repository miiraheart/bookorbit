import { Injectable } from '@nestjs/common';
import type { BookCard, DiscoverItem, DiscoverTabKey } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { BookService } from '../book/book.service';
import { BookRequestService } from '../book-request/book-request.service';
import { GoodreadsRepository } from '../goodreads/goodreads.repository';
import { DiscoverListsRepository } from './discover-lists.repository';
import { DISCOVER_OWNERSHIP, holdingsOf } from './discover-holdings';
import { DiscoverHoldingsRepository } from './discover-holdings.repository';
import { availabilityQueries, foldOwnership, readSnapshot } from './discover-ownership';
import { otherAppearances, toDiscoverItem } from './discover-rows';
import type { ShelfPick } from './discover-shelf-input';
import { DISCOVER_SOURCE_TITLE, DiscoverRepository, type StoredDiscoverItem } from './discover.repository';

const NO_OWNERSHIP = { bookIds: [], holdings: null, checking: false, requests: {} };

export interface DecoratedPage {
  /** The item as shown in one place: with that place's rank, arrow and award. */
  toItem: (pick: ShelfPick) => DiscoverItem;
  /** Library cards for the owned copies, only those this user may see. */
  cards: BookCard[];
}

/** Turns stored books into what this user sees: ownership, requests and every other place each book shows up. */
@Injectable()
export class DiscoverItemsService {
  constructor(
    private readonly repo: DiscoverRepository,
    private readonly lists: DiscoverListsRepository,
    private readonly goodreads: GoodreadsRepository,
    private readonly requests: BookRequestService,
    private readonly books: BookService,
    private readonly holdings: DiscoverHoldingsRepository,
  ) {}

  /** One availability call for every book of the page, as the by-author row does. `tab` picks which weekly rank a card shows. */
  /** `french` shows each book's French edition (title, cover, ISBN) when one is known, as the Français filter asks. */
  async prepare(user: RequestUser, items: readonly StoredDiscoverItem[], tab: DiscoverTabKey, french = false): Promise<DecoratedPage> {
    const all = [...new Map(items.map((item) => [item.id, item])).values()];
    if (all.length === 0) return { toItem: (pick) => toDiscoverItem(pick, [], NO_OWNERSHIP, null, new Map(), french), cards: [] };
    const shown = all.filter((item) => item.source !== DISCOVER_SOURCE_TITLE);
    const byIsbn = all.flatMap((item) => (item.source === DISCOVER_SOURCE_TITLE && item.frIsbn13 ? [{ item, isbn: item.frIsbn13 }] : []));
    const { index, queries } = availabilityQueries([...shown, ...byIsbn.map(({ item }) => item)]);
    const [answers, snapshot, ownRequests, isbnRequests, appearances, lists, sameWork, checking] = await Promise.all([
      this.requests.checkAvailability(queries, user),
      this.goodreads.findSnapshot(user.id),
      this.goodreads.findRequests(
        user.id,
        shown.map((item) => item.goodreadsId),
      ),
      this.goodreads.findIsbnRequests(
        user.id,
        byIsbn.map(({ isbn }) => isbn),
      ),
      this.repo.entriesOfItems(all.map((item) => item.id)),
      this.lists.all(),
      this.holdings.sameWork(shown.map((item) => item.goodreadsId)),
      this.holdings.checking(
        shown.map((item) => item.goodreadsId),
        new Date(Date.now() - DISCOVER_OWNERSHIP.retryMissAfterMs),
      ),
    ]);
    for (const { item, isbn } of byIsbn) {
      const requests = isbnRequests.get(isbn);
      if (requests) ownRequests.set(item.goodreadsId, requests);
    }
    const ownership = foldOwnership(index, answers, readSnapshot(snapshot).bookIdsByGoodreadsId, ownRequests);
    for (const [goodreadsId, bookIds] of sameWork) {
      const owned = ownership.get(goodreadsId);
      if (owned) owned.bookIds = [...new Set([...owned.bookIds, ...bookIds])];
    }
    const andLinked = (ids: readonly number[]) => [...new Set(ids.flatMap((id) => linked.get(id) ?? [id]))];
    const linked = await this.holdings.withLinked([
      ...new Set([...[...ownership.values()].flatMap((owned) => owned.bookIds), ...[...checking.values()].flat()]),
    ]);
    for (const owned of ownership.values()) owned.bookIds = andLinked(owned.bookIds);
    // A copy linked to a pending one counts as checking: ownership will count it once the match settles.
    for (const [goodreadsId, copies] of checking) checking.set(goodreadsId, andLinked(copies));
    const heldIds = [...new Set([...ownership.values()].flatMap((owned) => owned.bookIds))];
    const pendingIds = [...new Set([...checking.values()].flat())];
    const [cards, seenPending] = await Promise.all([
      heldIds.length ? this.books.findCardsByIds(user, heldIds) : [],
      pendingIds.length ? this.books.visibleBookTitles(pendingIds, user) : new Map<number, string | null>(),
    ]);
    const visible = new Set(cards.map((card) => card.id));
    const formats = await this.holdings.formats([...visible]);
    for (const owned of ownership.values()) {
      owned.bookIds = owned.bookIds.filter((id) => visible.has(id));
      owned.holdings = holdingsOf([...new Set(owned.bookIds.flatMap((id) => formats.get(id) ?? []))]);
    }
    for (const [goodreadsId, owned] of ownership) owned.checking = (checking.get(goodreadsId) ?? []).some((id) => seenPending.has(id));
    const listTitles = new Map(lists.map((list) => [list.id, list.title]));
    const weekly = new Map<number, number>();
    for (const entry of appearances) {
      if (entry.shelf !== 'trending' || (tab !== 'all' && entry.tab !== tab)) continue;
      weekly.set(entry.item.id, Math.min(weekly.get(entry.item.id) ?? Infinity, entry.rank));
    }
    return {
      cards,
      toItem: (pick) =>
        toDiscoverItem(
          pick,
          otherAppearances(pick.item.id, pick.entry?.feedKey ?? null, appearances, listTitles),
          ownership.get(pick.item.goodreadsId) ?? NO_OWNERSHIP,
          weekly.get(pick.item.id) ?? null,
          listTitles,
          french,
        ),
    };
  }
}
