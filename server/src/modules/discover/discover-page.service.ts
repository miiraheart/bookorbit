import { Injectable, NotFoundException } from '@nestjs/common';
import {
  DISCOVER_GENRE_TABS,
  type DiscoverGenreTab,
  type DiscoverGridSort,
  type DiscoverItem,
  type DiscoverLanguageFilter,
  type DiscoverShelfData,
  type DiscoverShelfKey,
  type DiscoverShelfGrid,
  type DiscoverShelfShape,
  type DiscoverTabKey,
  type DiscoverTabPage,
  type DiscoverShelfPreferences,
} from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { GoodreadsRepository } from '../goodreads/goodreads.repository';
import { scoreTabs } from './discover-genres';
import { hiddenBy, withoutHidden } from './discover-hidden';
import { defaultShelfOrder, sourceRules, type SourceRules } from './discover-sources';
import { DiscoverSourcesRepository } from './discover-sources.repository';
import { pickHero } from './discover-hero';
import { DiscoverHistoryRepository } from './discover-history.repository';
import { DiscoverItemsService } from './discover-items.service';
import { normalizePreferences } from './discover-limits';
import { DiscoverListsRepository } from './discover-lists.repository';
import { localDate } from './discover-night-plan';
import { readSnapshot } from './discover-ownership';
import { historyNeeds } from './discover-chart-shelves';
import { DiscoverPageCache, type SharedTabInput } from './discover-page-cache';
import type { ShelfDraft, ShelfInput, ShelfPick } from './discover-shelf-input';
import { buildShelves, tabLists } from './discover-shelves';
import { LIVRADDICT_BOOKCLUB_FEED_KEY, livraddictFeedKey, PARIS_FEED_KEY } from './discover-reader-lists.config';
import { listFeedKey } from './discover-source-feeds';
import { DISCOVER_SHELF_LIMITS } from './discover-sources.config';
import { buildTaste, isRead, type Taste } from './discover-taste';
import { DiscoverUserRepository } from './discover-user.repository';
import { DiscoverRepository } from './discover.repository';

const PAGE_LIMIT: Record<DiscoverShelfShape, number> = {
  ranking: DISCOVER_SHELF_LIMITS.ranking,
  row: DISCOVER_SHELF_LIMITS.row,
  spotlight: DISCOVER_SHELF_LIMITS.row,
  lists: DISCOVER_SHELF_LIMITS.lists,
  compact: DISCOVER_SHELF_LIMITS.ranking,
};
const MIN_BOOKS = 4;
/** Release rows show whatever few books they have: a French new release or announcement is worth a short row. */
const MIN_BOOKS_OF: Partial<Record<DiscoverShelfKey, number>> = { 'new-releases': 1, 'coming-soon': 1 };
const PERSONAL = new Set(['for-you', 'because-you-read', 'next-in-series']);
const NON_LIST_SHELVES = ['trending', 'award', 'chart', 'new', 'soon', 'popular', 'dated'] as const;

/** Places a card notes under itself; the sheet reads them all. */
const CARD_APPEARANCES = 4;

/** What a shelf's widget does not draw stays off the page: blurbs only on spotlight cards (the hero keeps its own), a few appearances per card. */
function slim(shelf: DiscoverShelfData): DiscoverShelfData {
  const keep = (item: DiscoverItem): DiscoverItem => ({
    ...item,
    description: shelf.shape === 'spotlight' ? item.description : null,
    appearances: item.appearances.slice(0, CARD_APPEARANCES),
  });
  return { ...shelf, items: shelf.items.map(keep), columns: shelf.columns.map((column) => ({ ...column, items: column.items.map(keep) })) };
}

export function isDiscoverTab(tab: string): tab is DiscoverTabKey {
  return tab === 'all' || (DISCOVER_GENRE_TABS as readonly string[]).includes(tab);
}

const GRID_ORDER: Record<DiscoverGridSort, (a: DiscoverItem, b: DiscoverItem) => number> = {
  rank: () => 0,
  rating: (a, b) => (b.avgRating ?? 0) - (a.avgRating ?? 0),
  ratings: (a, b) => (b.ratingsCount ?? 0) - (a.ratingsCount ?? 0),
  newest: (a, b) => (b.publishedYear ?? 0) - (a.publishedYear ?? 0) || b.firstSeenAt.localeCompare(a.firstSeenAt),
};

/**
 * The reader lists of a tab: Paris library reservations and the Livraddict book club on All, the Livraddict top of a
 * genre on that genre. They are stored with the public lists (shelf `list`) but are not Goodreads lists, so the list
 * catalogue never names them.
 */
function readerListKeys(tab: DiscoverTabKey): string[] {
  return tab === 'all' ? [PARIS_FEED_KEY, LIVRADDICT_BOOKCLUB_FEED_KEY] : [livraddictFeedKey(tab)];
}

/**
 * A shelf's books as shown: a personal shelf leaves out what she has read, on Goodreads or in the library (a copy she
 * holds and read). The shelf on the page and its "See all" grid both use this, so their counts agree.
 */
function keptOnShelf(key: DiscoverShelfKey, picks: readonly ShelfPick[], toItem: (p: ShelfPick) => DiscoverItem, taste: Taste): DiscoverItem[] {
  if (!PERSONAL.has(key)) return picks.map(toItem);
  return picks
    .filter((p) => !isRead(taste, p.item))
    .map(toItem)
    .filter((item) => !item.bookIds.some((id) => taste.readBookIds.has(id)));
}

/** A tab's shelves and its "See all" grids. Reads only what the nightly refresh stored. */
@Injectable()
export class DiscoverPageService {
  /** Swapped in tests to pin the day. */
  now: () => number = () => Date.now();

  constructor(
    private readonly repo: DiscoverRepository,
    private readonly history: DiscoverHistoryRepository,
    private readonly lists: DiscoverListsRepository,
    private readonly users: DiscoverUserRepository,
    private readonly goodreads: GoodreadsRepository,
    private readonly items: DiscoverItemsService,
    private readonly cache: DiscoverPageCache,
    private readonly sources: DiscoverSourcesRepository,
  ) {}

  /**
   * Her shelf choices, and the admin's source rules. A user who never reordered the shelves sees them in
   * the order of their sources.
   */
  private async choices(userId: number): Promise<{ preferences: DiscoverShelfPreferences; rules: SourceRules }> {
    const [stored, settings] = await Promise.all([this.users.preferences(userId), this.sources.settings()]);
    const preferences = normalizePreferences(Array.isArray(stored?.order) ? stored : { ...stored, order: defaultShelfOrder(settings) });
    return { preferences, rules: sourceRules(settings) };
  }

  /** Her genre tabs by books read, most first, and their scores. */
  async tabScores(userId: number): Promise<Map<DiscoverGenreTab, number>> {
    const { readBookIds } = readSnapshot(await this.goodreads.findSnapshot(userId));
    return scoreTabs(await this.users.readGenres(userId, readBookIds));
  }

  /** The part of a tab that is the same for everyone, read once per local date (and genre mix on All) and cached. */
  private shared(tab: DiscoverTabKey, today: string, topTabs: DiscoverGenreTab[]): Promise<SharedTabInput> {
    const mix = tab === 'all' ? topTabs.slice(0, 3).join(',') : '';
    return this.cache.get(`${tab}|${today}|${mix}`, async () => {
      const lists = await this.lists.all();
      const listKeys = tabLists({ tab, topTabs, lists })
        .filter((list) => list.pages > 0)
        .slice(0, DISCOVER_SHELF_LIMITS.lists)
        .map((list) => listFeedKey(list.id));
      const [base, listed, history] = await Promise.all([
        this.repo.entries({ shelves: NON_LIST_SHELVES, ...(tab === 'all' ? {} : { tabs: [tab, 'all'] }) }),
        this.repo.entries({ feedKeys: [...listKeys, ...readerListKeys(tab)] }),
        this.history.load(historyNeeds(tab, today), DISCOVER_SHELF_LIMITS.grid),
      ]);
      const entries = [...base, ...listed];
      const items = new Map(entries.map((entry) => [entry.item.id, entry.item]));
      const ranked = [...history.previous.values(), ...history.standings.values()].flatMap((answer) => answer.ids);
      for (const item of await this.repo.itemsByIds([...new Set(ranked)].filter((id) => !items.has(id)))) items.set(item.id, item);
      return { entries, items, history, lists };
    });
  }

  /** The tab's shared books as this user sees them: her hidden books and authors left out before any shelf is built. */
  private async input(
    user: RequestUser,
    tab: DiscoverTabKey,
    lang: DiscoverLanguageFilter,
    { preferences, rules }: { preferences: DiscoverShelfPreferences; rules: SourceRules },
  ): Promise<ShelfInput> {
    const today = localDate(this.now());
    const [scores, snapshot, library] = await Promise.all([
      this.tabScores(user.id),
      this.goodreads.findSnapshot(user.id),
      this.users.readBooks(user.id),
    ]);
    const topTabs = [...scores]
      .filter(([, score]) => score > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([key]) => key);
    const shared = await this.shared(tab, today, topTabs);
    const input = withoutHidden({ tab, lang, today, topTabs, ...shared, taste: buildTaste(snapshot, library, scores) }, hiddenBy(preferences));
    const hiddenLists = new Set(preferences.hiddenLists.map((entry) => entry.key));
    return {
      ...input,
      entries: input.entries.filter((entry) => rules.enabled(entry.feedKey)),
      lists: input.lists.filter((list) => !hiddenLists.has(list.id)),
      sourceRank: rules.rank,
    };
  }

  async page(user: RequestUser, tab: string, lang: DiscoverLanguageFilter): Promise<DiscoverTabPage> {
    if (!isDiscoverTab(tab)) throw new NotFoundException(`Unknown Discover tab ${tab}`);
    const choices = await this.choices(user.id);
    const { preferences } = choices;
    const input = await this.input(user, tab, lang, choices);
    const drafts = buildShelves(input);
    const shown = preferences.order
      .filter((key) => !preferences.hidden.includes(key))
      .flatMap((key) => drafts.filter((shelf) => shelf.key === key))
      .map((shelf) => ({
        ...shelf,
        total: shelf.shape === 'lists' ? shelf.lists.length : shelf.picks.length,
        // A personal shelf drops the books she holds and read only once they are decorated: it keeps every pick until then, so its count and its first page stay full.
        picks: shelf.picks.slice(0, PERSONAL.has(shelf.key) ? DISCOVER_SHELF_LIMITS.grid : PAGE_LIMIT[shelf.shape]),
      }));
    const decorated = await this.items.prepare(
      user,
      shown.flatMap((shelf) => [...shelf.picks, ...shelf.columns.flatMap((column) => column.picks)].map((p) => p.item)),
      tab,
      lang === 'fr',
    );
    const shelves = shown
      .map((shelf) => this.toShelf(shelf, decorated.toItem, input))
      .filter(
        (shelf) =>
          shelf.notice !== null ||
          (shelf.shape === 'lists' ? shelf.lists.length : Math.max(shelf.items.length, ...shelf.columns.map((c) => c.items.length))) >=
            (MIN_BOOKS_OF[shelf.key] ?? MIN_BOOKS),
      );
    const hero = pickHero(shelves, input.today);
    return { tab, lang, hero, shelves: shelves.map(slim), preferences, cards: decorated.cards, disabledSources: choices.rules.disabled };
  }

  /** Personal shelves leave out books she already holds and has read: the library knows those, the feeds do not. */
  private toShelf(shelf: ShelfDraft & { total: number }, toItem: (p: ShelfPick) => DiscoverItem, input: ShelfInput): DiscoverShelfData {
    const personal = PERSONAL.has(shelf.key);
    const kept = keptOnShelf(shelf.key, shelf.picks, toItem, input.taste);
    const items = personal ? kept.slice(0, PAGE_LIMIT[shelf.shape]) : kept;
    return {
      id: shelf.id,
      key: shelf.key,
      shape: shelf.shape,
      titleParams: shelf.titleParams,
      basis: shelf.basis,
      items,
      lists: shelf.lists.slice(0, PAGE_LIMIT.lists),
      columns: shelf.columns.map((column) => ({
        period: column.period,
        basis: column.basis,
        comparedWith: column.comparedWith,
        items: column.picks.map(toItem),
      })),
      prizes: shelf.prizes,
      total: personal ? kept.length : shelf.total,
      comparedWith: shelf.comparedWith,
      notice: shelf.notice,
    };
  }

  /** "See all": one shelf in full, up to 100 books, in the order asked for. */
  async grid(user: RequestUser, id: string, tab: string, lang: DiscoverLanguageFilter, sort: DiscoverGridSort): Promise<DiscoverShelfGrid> {
    if (!isDiscoverTab(tab)) throw new NotFoundException(`Unknown Discover tab ${tab}`);
    const input = await this.input(user, tab, lang, await this.choices(user.id));
    const shelf = buildShelves(input).find((candidate) => candidate.id === id);
    if (!shelf) throw new NotFoundException(`No Discover shelf ${id} on ${tab}`);
    const picks = shelf.picks.slice(0, DISCOVER_SHELF_LIMITS.grid);
    const decorated = await this.items.prepare(
      user,
      picks.map((p) => p.item),
      tab,
      lang === 'fr',
    );
    const items = keptOnShelf(shelf.key, picks, decorated.toItem, input.taste).sort(GRID_ORDER[sort]);
    return {
      id: shelf.id,
      key: shelf.key,
      tab,
      lang,
      sort,
      titleParams: shelf.titleParams,
      basis: shelf.basis,
      items,
      lists: shelf.lists.slice(0, DISCOVER_SHELF_LIMITS.grid),
      cards: decorated.cards,
    };
  }
}
