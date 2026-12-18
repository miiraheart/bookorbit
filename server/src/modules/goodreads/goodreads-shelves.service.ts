import { Injectable } from '@nestjs/common';
import type { GoodreadsRequests, GoodreadsStoredItem } from '@bookorbit/types';

import { GoodreadsItemsRepository } from './goodreads-items.repository';

/** What other features may read of a user's Goodreads shelves. Only books still listed on Goodreads are returned. */
@Injectable()
export class GoodreadsShelvesService {
  constructor(private readonly repo: GoodreadsItemsRepository) {}

  /** Library copies per Goodreads id, from every source the user follows. */
  bookIdsByGoodreadsIds(userId: number, goodreadsIds: readonly string[]): Promise<Map<string, number[]>> {
    return this.repo.bookIdsByGoodreadsIds(userId, goodreadsIds);
  }

  /** Every book on the user's own shelves, with its shelves, read date, rating and library copies. */
  ownItems(userId: number): Promise<GoodreadsStoredItem[]> {
    return this.repo.ownItems(userId);
  }

  /** A book with this Goodreads id on any of the user's sources, her own shelves first. */
  itemByGoodreadsId(userId: number, goodreadsId: string): Promise<GoodreadsStoredItem | null> {
    return this.repo.itemByGoodreadsId(userId, goodreadsId);
  }

  /** The newest request per media kind for each Goodreads book this user requested. */
  requests(userId: number, goodreadsIds: string[]): Promise<Map<string, GoodreadsRequests>> {
    return this.repo.findRequests(userId, goodreadsIds);
  }
}
