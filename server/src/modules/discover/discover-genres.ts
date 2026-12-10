import { DISCOVER_GENRE_TABS, type DiscoverGenreTab, type DiscoverTab } from '@bookorbit/types';

/**
 * Library genre names folded into tabs. A name may count for two tabs ("Science Fiction Fantasy");
 * shelving tags such as Audiobook, Adult, General or Books count for none.
 */
const GENRE_RULES: readonly [DiscoverGenreTab, RegExp][] = [
  ['fantasy', /\bfantasy\b|\bmagic\b|\bparanormal\b|\bepic\b|\bdragons?\b|\bromantasy\b/],
  ['science-fiction', /\bscience fiction\b|\bsci fi\b|\bdystopi(a|an)\b|\bspace\b|\bspeculative fiction\b|\bcyberpunk\b/],
  ['mystery-thriller', /\bmyster(y|ies)\b|\bthrillers?\b|\bcrime\b|\bpolar\b|\bsuspense\b|\bdetective\b|\bnoir\b/],
  ['romance', /\bromance\b|\bchick lit\b|\bnew adult\b|\bromantasy\b/],
  [
    'literary-fiction',
    /^(fiction|literary fiction|literature|contemporary|novels?|adult fiction|fiction literature|classics|realistic fiction|magical realism|general fiction|[a-z]+ literature|litterature( [a-z]+)?|roman|romans)$/,
  ],
  ['historical-fiction', /\bhistorical\b/],
  ['horror', /\bhorror\b|\bsupernatural\b|\bghosts?\b/],
  ['young-adult', /\byoung adult\b|\bteen\b|^ya\b/],
  [
    'nonfiction',
    /\bnon ?fiction\b|\bhistory\b|\bhistoire\b|\bbiograph(y|ies)\b|\bmemoirs?\b|\bpsychology\b|\bphilosophy\b|\bself help\b|\bscience\b(?! fiction)|\bpolitics\b|\bbusiness\b|\bessays?\b|\bpersonal development\b/,
  ],
];

function fold(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** The tabs a library genre name counts for, possibly none. */
export function tabsOfGenre(name: string): DiscoverGenreTab[] {
  const folded = fold(name);
  if (!folded) return [];
  return GENRE_RULES.filter(([, rule]) => rule.test(folded)).map(([tab]) => tab);
}

/** Distinct books per tab: a book with three fantasy genres counts once for fantasy. */
export function scoreTabs(rows: readonly { bookId: number; genre: string }[]): Map<DiscoverGenreTab, number> {
  const books = new Map<DiscoverGenreTab, Set<number>>();
  for (const row of rows) {
    for (const tab of tabsOfGenre(row.genre)) {
      const set = books.get(tab) ?? new Set<number>();
      set.add(row.bookId);
      books.set(tab, set);
    }
  }
  return new Map([...books].map(([tab, set]) => [tab, set.size]));
}

/** "all" first, then tabs by score, then the unscored ones in the fixed order, which is also the order on a tie. */
export function orderTabs(scores: ReadonlyMap<DiscoverGenreTab, number>): DiscoverTab[] {
  const genreTabs = DISCOVER_GENRE_TABS.map((key, index) => ({ key, score: scores.get(key) ?? 0, index }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ key, score }) => ({ key, labelKey: `discover.tabs.${key}`, score }));
  return [{ key: 'all', labelKey: 'discover.tabs.all', score: 0 }, ...genreTabs];
}
