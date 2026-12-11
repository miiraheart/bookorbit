import { Injectable } from '@nestjs/common';

import type { StoredDiscoverList } from './discover-lists.repository';
import type { ChartHistory } from './discover-rankings';
import type { StoredDiscoverEntry, StoredDiscoverItem } from './discover.repository';

/** What a tab's shelves are built from that is the same for every user: the stored feeds, lists and chart history. */
export interface SharedTabInput {
  entries: StoredDiscoverEntry[];
  items: ReadonlyMap<number, StoredDiscoverItem>;
  history: ChartHistory;
  lists: StoredDiscoverList[];
}

/** A day's tabs never need more than this many variants (tabs times genre mixes); past it the cache starts over. */
const MAX_ENTRIES = 40;

/**
 * The shared part of each tab, read once per local date and kept in memory; the personal part (her
 * reading, her copies) is still read on every request. Any refresh or list read drops it all.
 */
@Injectable()
export class DiscoverPageCache {
  private readonly entries = new Map<string, Promise<SharedTabInput>>();

  get(key: string, load: () => Promise<SharedTabInput>): Promise<SharedTabInput> {
    const held = this.entries.get(key);
    if (held) return held;
    if (this.entries.size >= MAX_ENTRIES) this.entries.clear();
    const loading = load();
    this.entries.set(key, loading);
    loading.catch(() => this.entries.delete(key));
    return loading;
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}
