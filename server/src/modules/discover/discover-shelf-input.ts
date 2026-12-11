import type {
  DiscoverBasis,
  DiscoverGenreTab,
  DiscoverLanguageFilter,
  DiscoverListCard,
  DiscoverMovement,
  DiscoverPeriod,
  DiscoverPrizeChip,
  DiscoverShelfKey,
  DiscoverShelfShape,
  DiscoverTabKey,
} from '@bookorbit/types';

import type { ChartHistory } from './discover-rankings';
import type { StoredDiscoverList } from './discover-lists.repository';
import type { Taste } from './discover-taste';
import type { StoredDiscoverEntry, StoredDiscoverItem } from './discover.repository';

/** Everything a tab's shelves are built from, read once per page. */
export interface ShelfInput {
  tab: DiscoverTabKey;
  lang: DiscoverLanguageFilter;
  /** Tonight's date, `YYYY-MM-DD`, in the server's time zone. */
  today: string;
  /** Her genre tabs by how much she reads them, for the All tab's mixes. */
  topTabs: DiscoverGenreTab[];
  entries: StoredDiscoverEntry[];
  /** Every stored book the page may need, including books only the chart history still ranks. */
  items: ReadonlyMap<number, StoredDiscoverItem>;
  /** The kept nights' answers this tab needs (see `historyNeeds`). */
  history: ChartHistory;
  lists: StoredDiscoverList[];
  taste: Taste;
  /** A feed's source priority (0 first), for shelves that merge sources; every source equal when absent. */
  sourceRank?: (feedKey: string) => number;
}

/** Entries of a merged shelf with the higher-priority source first, each source's own order kept. */
export function bySource(input: ShelfInput, entries: readonly StoredDiscoverEntry[]): StoredDiscoverEntry[] {
  const rank = input.sourceRank;
  return rank ? [...entries].sort((a, b) => rank(a.feedKey) - rank(b.feedKey)) : [...entries];
}

export interface ShelfPick {
  item: StoredDiscoverItem;
  /** The entry it is shown for: an award, a list place. */
  entry: StoredDiscoverEntry | null;
  rank: number | null;
  movement: DiscoverMovement | null;
}

export interface ShelfColumnDraft {
  period: DiscoverPeriod;
  basis: DiscoverBasis;
  picks: ShelfPick[];
  comparedWith: string | null;
}

export interface ShelfDraft {
  id: string;
  key: DiscoverShelfKey;
  shape: DiscoverShelfShape;
  titleParams: Record<string, string>;
  basis: DiscoverBasis | null;
  picks: ShelfPick[];
  lists: DiscoverListCard[];
  columns: ShelfColumnDraft[];
  prizes: DiscoverPrizeChip[];
  comparedWith: string | null;
  /** What this language and genre lack, when the picks come from the next best source (or there are none). */
  notice: DiscoverBasis | null;
}

export function draft(
  key: DiscoverShelfKey,
  shape: DiscoverShelfShape,
  basis: DiscoverBasis | null,
  picks: ShelfPick[],
  extra: Partial<ShelfDraft> = {},
): ShelfDraft {
  return { id: key, key, shape, titleParams: {}, basis, picks, lists: [], columns: [], prizes: [], comparedWith: null, notice: null, ...extra };
}

/**
 * Books in the chosen language. French means a book written or published in French, or one whose French
 * edition is known; being read in France (the France chart) is not enough. A book can be in both.
 */
export function speaks(item: StoredDiscoverItem, lang: DiscoverLanguageFilter): boolean {
  if (lang === 'fr') return isFrench(item);
  return lang === 'all' || item.languages.includes(lang);
}

/** A French prize can list a translation's edition (English, say): that book counts as French only through a known French edition. */
export function isFrench(item: Pick<StoredDiscoverItem, 'language' | 'frTitle' | 'editionLanguage'>): boolean {
  if (item.frTitle !== null) return true;
  return item.language === 'fr' && (!item.editionLanguage || FRENCH_NAMES.has(item.editionLanguage));
}

const FRENCH_NAMES = new Set(['french', 'français', 'francais']);

export function pick(item: StoredDiscoverItem, entry: StoredDiscoverEntry | null = null, rank: number | null = null): ShelfPick {
  return { item, entry, rank, movement: null };
}

/** Entries in their stored order, each book once, in the chosen language; a ranked shelf numbers what is left. */
export function uniquePicks(entries: readonly StoredDiscoverEntry[], lang: DiscoverLanguageFilter, ranked = false): ShelfPick[] {
  const seen = new Set<number>();
  const picks: ShelfPick[] = [];
  for (const entry of entries) {
    if (seen.has(entry.item.id) || !speaks(entry.item, lang)) continue;
    seen.add(entry.item.id);
    picks.push(pick(entry.item, entry, ranked ? picks.length + 1 : null));
  }
  return picks;
}

export function isGenreTab(tab: DiscoverTabKey): tab is DiscoverGenreTab {
  return tab !== 'all';
}

/** Interleaves several ordered lists: every first, then every second, each book once. */
export function interleave(lists: readonly ShelfPick[][]): ShelfPick[] {
  const seen = new Set<number>();
  const out: ShelfPick[] = [];
  for (let index = 0; lists.some((list) => index < list.length); index += 1) {
    for (const list of lists) {
      const next = list[index];
      if (next && !seen.has(next.item.id)) {
        seen.add(next.item.id);
        out.push(next);
      }
    }
  }
  return out;
}
