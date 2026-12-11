import type { DiscoverHeroPick, DiscoverHeroReason, DiscoverItem, DiscoverShelfData, DiscoverShelfKey } from '@bookorbit/types';

/** A small stable hash, so the same day gives the same picks and the next day others. */
function dayHash(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function unheld(item: DiscoverItem): boolean {
  return item.bookIds.length === 0 && item.possiblyOwnedBookId === null;
}

interface HeroSource {
  reason: DiscoverHeroReason;
  shelves: DiscoverShelfKey[];
  /** How many of the shelf's first unheld books the day may pick from; 1 always takes the first. */
  spread: number;
  params: (item: DiscoverItem) => Record<string, string | number>;
}

const SOURCES: readonly HeroSource[] = [
  { reason: 'top-week', shelves: ['top-week'], spread: 1, params: (item) => ({ rank: item.rank ?? 1 }) },
  {
    reason: 'award',
    shelves: ['award-winners', 'france-prizes'],
    spread: 5,
    params: (item): Record<string, string | number> => (item.award ? { award: item.award.name, year: item.award.year } : {}),
  },
  { reason: 'new-release', shelves: ['new-releases'], spread: 5, params: () => ({}) },
  { reason: 'for-you', shelves: ['for-you'], spread: 3, params: () => ({}) },
  {
    reason: 'hidden-gem',
    shelves: ['hidden-gems'],
    spread: 5,
    params: (item): Record<string, string | number> => (item.avgRating !== null ? { rating: item.avgRating } : {}),
  },
];

/**
 * Up to five featured books, one from each kind of shelf, none the user holds a copy of, each book once.
 * The choice within a shelf changes with the day and holds all day.
 */
export function pickHero(shelves: readonly DiscoverShelfData[], today: string): DiscoverHeroPick[] {
  const picks: DiscoverHeroPick[] = [];
  const taken = new Set<string>();
  for (const source of SOURCES) {
    const candidates = shelves
      .filter((shelf) => source.shelves.includes(shelf.key))
      .flatMap((shelf) => shelf.items)
      .filter((item) => unheld(item) && !taken.has(item.key))
      .slice(0, source.spread);
    if (candidates.length === 0) continue;
    const item = candidates[dayHash(`${today}:${source.reason}`) % candidates.length];
    taken.add(item.key);
    picks.push({ reason: source.reason, params: source.params(item), item });
  }
  return picks;
}
