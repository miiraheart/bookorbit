import { Injectable } from '@nestjs/common';
import type { BookCard, DiscoverItem, DiscoverTabKey } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { BookService } from '../book/book.service';
import { BookRequestService } from '../book-request/book-request.service';
import { GoodreadsRepository } from '../goodreads/goodreads.repository';
import { DiscoverListsRepository } from './discover-lists.repository';
import { availabilityQueries, foldOwnership, readSnapshot } from './discover-ownership';
import { otherAppearances, toDiscoverItem } from './discover-rows';
import type { ShelfPick } from './discover-shelf-input';
import { DiscoverRepository, type StoredDiscoverItem } from './discover.repository';

const NO_OWNERSHIP = { bookIds: [], possiblyOwnedBookId: null, possiblyOwnedTitle: null, requests: {} };

export interface DecoratedPage {
  /** The item as shown in one place: with that place's rank, arrow and award. */
  toItem: (pick: ShelfPick) => DiscoverItem;
  /** Library cards for the owned and possibly owned copies, only those this user may see. */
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
  ) {}

  /** One availability call for every book of the page, as the by-author row does. `tab` picks which weekly rank a card shows. */
  async prepare(user: RequestUser, items: readonly StoredDiscoverItem[], tab: DiscoverTabKey): Promise<DecoratedPage> {
    const shown = [...new Map(items.map((item) => [item.id, item])).values()];
    if (shown.length === 0) return { toItem: (pick) => toDiscoverItem(pick, [], NO_OWNERSHIP, null, new Map()), cards: [] };
    const { index, queries } = availabilityQueries(shown);
    const [answers, snapshot, ownRequests, appearances, lists] = await Promise.all([
      this.requests.checkAvailability(queries, user),
      this.goodreads.findSnapshot(user.id),
      this.goodreads.findRequests(
        user.id,
        shown.map((item) => item.goodreadsId),
      ),
      this.repo.entriesOfItems(shown.map((item) => item.id)),
      this.lists.all(),
    ]);
    const ownership = foldOwnership(index, answers, readSnapshot(snapshot).bookIdsByGoodreadsId, ownRequests);
    const heldIds = [...ownership.values()].flatMap((owned) => [...owned.bookIds, ...(owned.possiblyOwnedBookId ? [owned.possiblyOwnedBookId] : [])]);
    const cards = heldIds.length ? await this.books.findCardsByIds(user, [...new Set(heldIds)]) : [];
    const visible = new Set(cards.map((card) => card.id));
    for (const owned of ownership.values()) owned.bookIds = owned.bookIds.filter((id) => visible.has(id));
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
        ),
    };
  }
}
