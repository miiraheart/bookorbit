import { DISCOVER_GENRE_TABS, DISCOVER_SHELF_KEYS, type DiscoverGenreTab, type DiscoverListCard, type DiscoverShelfKey } from '@bookorbit/types';

import { FRENCH_PRIZE_FEED_KEYS } from './discover-french.config';
import { awardKeyOf } from './discover-feeds';
import { franceShelf, pendingRanking, topShelf } from './discover-chart-shelves';
import { localCover } from './discover-covers';
import { CORE_SHELVES, withFallback, withoutRepeats } from './discover-fallbacks';
import { topListsOf, type StoredDiscoverList } from './discover-lists.repository';
import {
  bySource,
  draft,
  interleave,
  isFrench,
  isGenreTab,
  pick,
  speaks,
  uniquePicks,
  type ShelfDraft,
  type ShelfInput,
  type ShelfPick,
} from './discover-shelf-input';
import { DISCOVER_QUALITY, DISCOVER_SHELF_LIMITS } from './discover-sources.config';
import { chartFeedKey, datedFeedKey, listFeedKey } from './discover-source-feeds';
import { becauseYouRead, forYou, nextInSeries } from './discover-taste';
import type { StoredDiscoverEntry, StoredDiscoverItem } from './discover.repository';
import { LIVRADDICT_BOOKCLUB_FEED_KEY, livraddictFeedKey, PARIS_FEED_KEY } from './discover-reader-lists.config';

const READER_ROW_MIN = 4;

/** A "Because you read" row needs this many books really linked to the book; otherwise it is labelled by genre. */
const MIN_LINKED = 4;

/** French prize feeds: the fixed ones, and every Prix Livraddict year. */
const isFrenchPrize = (feedKey: string) => FRENCH_PRIZE_FEED_KEYS.has(feedKey) || feedKey.startsWith('la:prix:');

/** The All tab mixes her three most read genres; with no reading yet, the first three. */
function mixTabs(input: Pick<ShelfInput, 'topTabs'>): DiscoverGenreTab[] {
  return (input.topTabs.length ? input.topTabs : [...DISCOVER_GENRE_TABS]).slice(0, 3);
}

function inTab(input: ShelfInput, entry: StoredDiscoverEntry): boolean {
  return input.tab === 'all' || entry.tab === input.tab;
}

/** New releases, or books announced and not out yet, in each feed's order: one genre, or her top genres mixed on the All tab. */
function releases(input: ShelfInput, shelf: 'new' | 'soon'): ShelfDraft {
  const key = shelf === 'new' ? 'new-releases' : 'coming-soon';
  const basis = shelf === 'new' ? 'newReleases' : 'comingSoon';
  const of = (tab: string) =>
    uniquePicks(
      bySource(
        input,
        input.entries.filter((entry) => entry.shelf === shelf && entry.tab === tab),
      ),
      input.lang,
    );
  if (isGenreTab(input.tab)) return draft(key, 'row', { key: basis, params: {} }, of(input.tab));
  const tabs = mixTabs(input);
  return draft(key, 'row', { key: `${basis}Mix`, params: { genres: tabs.join(',') } }, interleave(tabs.map(of)));
}

/** French prize winners get their own shelf on the All tab in every language; in French, and on a genre tab, they are the award winners. */
function frenchPrizesShown(input: ShelfInput): boolean {
  return input.lang === 'all' && input.tab === 'all';
}

function awards(input: ShelfInput, role: 'winner' | 'nominee'): ShelfDraft {
  const skipFrench = role === 'winner' && frenchPrizesShown(input);
  const entries = input.entries
    .filter((entry) => entry.shelf === 'award' && entry.awardRole === role && inTab(input, entry) && !(skipFrench && isFrenchPrize(entry.feedKey)))
    .sort(
      (a, b) =>
        (b.awardYear ?? 0) - (a.awardYear ?? 0) ||
        (input.sourceRank?.(a.feedKey) ?? 0) - (input.sourceRank?.(b.feedKey) ?? 0) ||
        a.rank - b.rank ||
        a.feedKey.localeCompare(b.feedKey),
    );
  const picks = uniquePicks(entries, input.lang);
  const prizes = [
    ...new Map(picks.map((p) => [awardKeyOf(p.entry!.feedKey), { key: awardKeyOf(p.entry!.feedKey), name: p.entry!.awardName ?? '' }])).values(),
  ];
  return role === 'winner'
    ? draft('award-winners', 'spotlight', { key: 'awards', params: {} }, picks, { prizes })
    : draft('award-nominees', 'row', { key: 'nominees', params: {} }, picks, { prizes });
}

function frenchPrizes(input: ShelfInput): ShelfDraft | null {
  if (!frenchPrizesShown(input)) return null;
  const entries = input.entries
    .filter((entry) => isFrenchPrize(entry.feedKey) && entry.awardRole === 'winner' && inTab(input, entry))
    .sort((a, b) => (b.awardYear ?? 0) - (a.awardYear ?? 0) || a.feedKey.localeCompare(b.feedKey));
  const picks = uniquePicks(entries, 'all');
  const prizes = [
    ...new Map(picks.map((p) => [awardKeyOf(p.entry!.feedKey), { key: awardKeyOf(p.entry!.feedKey), name: p.entry!.awardName ?? '' }])).values(),
  ];
  return draft('france-prizes', 'spotlight', { key: 'frenchPrizes', params: {} }, picks, { prizes });
}

/** Weekly and monthly chart books rated 4.2 or more by at least 10,000 readers. */
function worthTheHype(input: ShelfInput): ShelfDraft {
  const charts = new Set([chartFeedKey('all', 'week'), chartFeedKey('all', 'month')]);
  if (input.lang === 'fr') [chartFeedKey('fr', 'week'), chartFeedKey('fr', 'month')].forEach((key) => charts.add(key));
  const genre = isGenreTab(input.tab) ? input.tab : null;
  const entries = input.entries
    .filter(
      (entry) =>
        (entry.shelf === 'trending' && inTab(input, entry)) || (charts.has(entry.feedKey) && (!genre || entry.item.genreTabs.includes(genre))),
    )
    .filter(({ item }) => (item.avgRating ?? 0) >= DISCOVER_QUALITY.minRating && (item.ratingsCount ?? 0) >= DISCOVER_QUALITY.hypeMinRatings)
    .sort((a, b) => a.rank - b.rank);
  return draft(
    'worth-the-hype',
    'row',
    { key: 'hype', params: { rating: DISCOVER_QUALITY.minRating, ratings: DISCOVER_QUALITY.hypeMinRatings } },
    uniquePicks(entries, input.lang),
  );
}

/** A genre's lists by catalogue place; on the All tab her three genres' lists, interleaved. */
export function tabLists(input: Pick<ShelfInput, 'tab' | 'topTabs' | 'lists'>): StoredDiscoverList[] {
  if (isGenreTab(input.tab)) return topListsOf(input.lists, input.tab, DISCOVER_SHELF_LIMITS.grid);
  const per = mixTabs(input).map((tab) => topListsOf(input.lists, tab, DISCOVER_SHELF_LIMITS.grid));
  const seen = new Set<string>();
  const out: StoredDiscoverList[] = [];
  for (let index = 0; per.some((lists) => index < lists.length); index += 1) {
    for (const lists of per) {
      const list = lists[index];
      if (list && !seen.has(list.id)) {
        seen.add(list.id);
        out.push(list);
      }
    }
  }
  return out;
}

export function listCard(list: StoredDiscoverList): DiscoverListCard {
  return {
    id: list.id,
    title: list.title,
    bookCount: list.bookCount,
    voters: list.voters,
    covers: list.covers.slice(0, 4).flatMap((cover) => localCover(cover) ?? []),
    tabs: DISCOVER_GENRE_TABS.filter((tab) => typeof list.tagRanks[tab] === 'number'),
  };
}

const FRENCH_WORDS_RE = /\b(le|la|les|des|du|de|et|livres?|romans?|meilleurs?|lire|à|pour|sur)\b/gi;

/** A list counts as French when its name is (accents or French words), or when most of its stored books are in French. */
export function isFrenchList(list: StoredDiscoverList, entries: readonly StoredDiscoverEntry[]): boolean {
  if (/[àâçéèêëîïôûùüÿœ]/i.test(list.title) || (list.title.match(FRENCH_WORDS_RE)?.length ?? 0) >= 2) return true;
  const books = entries.filter((entry) => entry.feedKey === listFeedKey(list.id)).map((entry) => entry.item);
  return books.length >= 10 && books.filter(isFrench).length * 2 >= books.length;
}

/** Public Goodreads lists of the tab. In French, its French lists; with too few, Livraddict readers' best rated for the tab. */
function publicLists(input: ShelfInput): ShelfDraft {
  const lists = tabLists(input).filter((list) => input.lang !== 'fr' || isFrenchList(list, input.entries));
  if (input.lang === 'fr' && lists.length < READER_ROW_MIN) {
    const readers = uniquePicks(
      input.entries.filter((entry) => entry.feedKey === livraddictFeedKey(input.tab)),
      'fr',
      true,
    );
    if (readers.length >= READER_ROW_MIN) return draft('public-lists', 'row', { key: 'livraddict', params: {} }, readers);
  }
  return draft('public-lists', 'lists', { key: 'lists', params: {} }, [], { lists: lists.map(listCard) });
}

/** What Paris library members reserve most now, on the All tab outside the English filter. */
function parisReads(input: ShelfInput): ShelfDraft | null {
  if (input.tab !== 'all' || input.lang === 'en') return null;
  const picks = uniquePicks(
    input.entries.filter((entry) => entry.feedKey === PARIS_FEED_KEY),
    input.lang,
    true,
  );
  return draft('paris-reads', 'row', { key: 'parisReserved', params: {} }, picks);
}

/** The Livraddict book club's coming and latest reads, on the All tab in French and in every language. */
function bookClub(input: ShelfInput): ShelfDraft | null {
  if (input.tab !== 'all' || input.lang === 'en') return null;
  const picks = uniquePicks(
    input.entries.filter((entry) => entry.feedKey === LIVRADDICT_BOOKCLUB_FEED_KEY),
    input.lang,
    true,
  );
  return draft('book-club', 'row', { key: 'livraddictBookclub', params: {} }, picks);
}

/** Rated 4.2 or more by a middling crowd, from the genre's lists and popular shelf, and on no current chart. */
function hiddenGems(input: ShelfInput): ShelfDraft {
  const listFeeds = new Set(tabLists(input).map((list) => listFeedKey(list.id)));
  const charted = new Set(input.entries.filter((entry) => entry.shelf === 'trending' || entry.shelf === 'chart').map((entry) => entry.item.id));
  const { minRating, gemMinRatings, gemMaxRatings } = DISCOVER_QUALITY;
  const entries = input.entries
    .filter((entry) => listFeeds.has(entry.feedKey) || (entry.shelf === 'popular' && inTab(input, entry)))
    .filter(({ item }) => !charted.has(item.id) && (item.avgRating ?? 0) >= minRating)
    .filter(({ item }) => (item.ratingsCount ?? 0) >= gemMinRatings && (item.ratingsCount ?? 0) <= gemMaxRatings)
    .sort((a, b) => (b.item.avgRating ?? 0) - (a.item.avgRating ?? 0) || (b.item.ratingsCount ?? 0) - (a.item.ratingsCount ?? 0));
  return draft(
    'hidden-gems',
    'row',
    { key: 'gems', params: { rating: minRating, min: gemMinRatings, max: gemMaxRatings } },
    uniquePicks(entries, input.lang),
  );
}

function popularAllTime(input: ShelfInput): ShelfDraft | null {
  if (!isGenreTab(input.tab)) return null;
  const entries = input.entries.filter((entry) => entry.shelf === 'popular' && entry.tab === input.tab);
  return draft('popular-all-time', 'row', { key: 'popularShelf', params: {} }, uniquePicks(entries, input.lang, true));
}

function published(input: ShelfInput, period: 'month' | 'year'): ShelfDraft {
  const genre = isGenreTab(input.tab) ? input.tab : null;
  const entries = input.entries.filter((entry) => entry.feedKey === datedFeedKey(period) && (!genre || entry.item.genreTabs.includes(genre)));
  return draft(
    period === 'month' ? 'published-month' : 'published-year',
    'row',
    { key: 'dated', params: { period } },
    uniquePicks(entries, input.lang, true),
  );
}

function personal(input: ShelfInput, pool: StoredDiscoverItem[]): Map<DiscoverShelfKey, ShelfDraft[]> {
  const toPicks = (items: StoredDiscoverItem[]) => items.filter((item) => speaks(item, input.lang)).map((item) => pick(item));
  const charted = new Set(input.entries.filter((entry) => entry.shelf === 'trending' || entry.shelf === 'chart').map((entry) => entry.item.id));
  const because: ShelfDraft[] = [];
  const genresShown = new Set<string>();
  for (const [index, anchor] of input.taste.anchors.slice(0, DISCOVER_SHELF_LIMITS.becauseRows).entries()) {
    const title = anchor.title.replace(/\s*\([^()]*\)\s*$/, '');
    const found = becauseYouRead(input.taste, anchor, pool, charted);
    const linked = toPicks(found.linked);
    if (linked.length >= MIN_LINKED) {
      because.push({
        ...draft('because-you-read', 'row', { key: 'because', params: {} }, linked),
        id: `because-you-read:${anchor.goodreadsId ?? index}`,
        titleParams: { title },
      });
    } else if (found.genre && !genresShown.has(found.genre)) {
      genresShown.add(found.genre);
      const basis = { key: 'becauseGenre', params: { title } };
      because.push({
        ...draft('because-you-read', 'row', basis, toPicks(found.sameGenre)),
        id: `because-you-read:genre:${found.genre}`,
        titleParams: { title, genreTab: found.genre },
      });
    }
  }
  return new Map<DiscoverShelfKey, ShelfDraft[]>([
    ['for-you', [draft('for-you', 'row', { key: 'forYou', params: {} }, toPicks(forYou(input.taste, pool)))]],
    ['because-you-read', because],
    ['next-in-series', [draft('next-in-series', 'row', { key: 'series', params: {} }, toPicks(nextInSeries(input.taste, pool)))]],
  ]);
}

/** A month or year top 10 holding the same books as the week's, in the same order, says it has not started instead. */
function notTheWeekAgain(built: Map<DiscoverShelfKey, ShelfDraft[]>): void {
  const ids = (key: DiscoverShelfKey) =>
    (built.get(key)?.[0]?.picks ?? [])
      .slice(0, DISCOVER_SHELF_LIMITS.ranking)
      .map((p) => p.item.id)
      .join(',');
  const week = ids('top-week');
  if (!week) return;
  for (const [key, period] of [
    ['top-month', 'month'],
    ['top-year', 'year'],
  ] as const) {
    if (ids(key) === week) built.set(key, [pendingRanking(key, period, null)]);
  }
}

/** Every shelf of a tab in the default order, full length; the page cuts them to size and drops short ones. */
export function buildShelves(input: ShelfInput): ShelfDraft[] {
  const built = new Map<DiscoverShelfKey, ShelfDraft[]>();
  const put = (value: ShelfDraft | null) => value && built.set(value.key, [value]);
  put(topShelf(input, 'week'));
  put(topShelf(input, 'month'));
  put(topShelf(input, 'year'));
  put(releases(input, 'new'));
  put(releases(input, 'soon'));
  put(awards(input, 'winner'));
  put(awards(input, 'nominee'));
  put(worthTheHype(input));
  put(hiddenGems(input));
  put(publicLists(input));
  put(franceShelf(input));
  put(frenchPrizes(input));
  put(parisReads(input));
  put(bookClub(input));
  put(popularAllTime(input));
  put(published(input, 'month'));
  put(published(input, 'year'));
  const pool = [...new Map([...built.values()].flat().flatMap((shelf) => shelf.picks.map((p: ShelfPick) => [p.item.id, p.item] as const))).values()];
  for (const [key, shelves] of personal(input, pool)) built.set(key, shelves);
  for (const key of CORE_SHELVES) {
    const shelf = built.get(key)?.[0];
    if (shelf) built.set(key, [withFallback(input, shelf)]);
  }
  notTheWeekAgain(built);
  return withoutRepeats(DISCOVER_SHELF_KEYS.flatMap((key) => built.get(key) ?? []));
}
