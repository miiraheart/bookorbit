import type { BookCard } from "./book";
import type { GoodreadsShelfRow } from "./goodreads";
import type { MetadataCandidate } from "./metadata-fetch";

/** Genre tabs in their fallback order: tabs this user has read nothing in follow the scored ones in this order. */
export const DISCOVER_GENRE_TABS = [
  "fantasy",
  "science-fiction",
  "mystery-thriller",
  "romance",
  "literary-fiction",
  "historical-fiction",
  "horror",
  "young-adult",
  "nonfiction",
] as const;

export type DiscoverGenreTab = (typeof DISCOVER_GENRE_TABS)[number];

export type DiscoverTabKey = "all" | DiscoverGenreTab;

export const DISCOVER_LANGUAGES = ["en", "fr"] as const;

export type DiscoverLanguage = (typeof DISCOVER_LANGUAGES)[number];

export type DiscoverLanguageFilter = "all" | DiscoverLanguage;

/** Discover items are stored under this source in the item's `source` field. */
export const DISCOVER_ITEM_SOURCE = "discover";

/**
 * What kind of page a stored entry came from: a genre's weekly most read (`trending`), an award page,
 * the site-wide most read charts (`chart`), new releases, a genre's all-time popular shelf, a public
 * list, or the popular-by-publication-date pages (`dated`).
 */
export type DiscoverShelf = "trending" | "award" | "chart" | "new" | "popular" | "list" | "dated";

export type DiscoverAwardRole = "winner" | "nominee";

export type DiscoverPeriod = "week" | "month" | "year";

/** The site-wide charts: everywhere, or read in France. */
export type DiscoverChartCountry = "all" | "fr";

/** Every shelf a tab can show, in the default order. A user may hide and reorder them. */
export const DISCOVER_SHELF_KEYS = [
  "top-week",
  "top-month",
  "top-year",
  "new-releases",
  "award-winners",
  "award-nominees",
  "worth-the-hype",
  "hidden-gems",
  "public-lists",
  "for-you",
  "because-you-read",
  "next-in-series",
  "france",
  "france-prizes",
  "paris-reads",
  "popular-all-time",
  "published-month",
  "published-year",
] as const;

export type DiscoverShelfKey = (typeof DISCOVER_SHELF_KEYS)[number];

/** How a shelf is drawn, so the page does not read as one row repeated. */
export type DiscoverShelfShape = "ranking" | "row" | "spotlight" | "lists" | "compact";

export interface DiscoverTab {
  key: DiscoverTabKey;
  /** i18n key the client owns, e.g. `discover.tabs.fantasy`. */
  labelKey: string;
  /** Books this user read or is reading in that genre; 0 for "all" and unscored tabs. */
  score: number;
}

export interface DiscoverFeedStatus {
  key: string;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  /** Why the last attempt failed. Sent only to users who may refresh the feeds; null for everyone else. */
  lastError: string | null;
  itemCount: number;
}

export interface DiscoverOverview {
  /** "all" first, then genre tabs by score, then the unscored ones in fallback order. */
  tabs: DiscoverTab[];
  /** The newest successful feed refresh, null before the first one. */
  refreshedAt: string | null;
  /** The newest Discover pass, running or ended; null before the first one. */
  fill: DiscoverFillProgress | null;
  feeds: DiscoverFeedStatus[];
}

export interface DiscoverAward {
  /** Stable key for the client to localize: `booker`, `goncourt`, `choice:fantasy`, ... */
  key: string;
  /** Display name in the prize's own language, e.g. "Booker Prize", "Goodreads Choice: Fantasy". */
  name: string;
  year: number;
  role: DiscoverAwardRole;
}

/** One place a book shows up in the stored feeds: why it is on Discover. */
export interface DiscoverAppearance {
  shelf: DiscoverShelf;
  /** The genre tab, or "all" for the site-wide charts, the dated pages and lists. */
  tab: DiscoverTabKey;
  rank: number;
  award: DiscoverAward | null;
  /** Set on a site-wide chart. */
  chart: { country: DiscoverChartCountry; period: DiscoverPeriod } | null;
  /** Set on a public list. */
  list: { id: string; title: string } | null;
  /** Set on the popular-by-publication-date pages. */
  dated: "month" | "year" | null;
}

export type DiscoverMovement = "up" | "down" | "same" | "new";

/**
 * A Goodreads book from a Discover feed, shaped as a Goodreads shelf row so the Goodreads card, menu
 * and request helper take it as-is. `bookIds` holds copies known for certain to be this book.
 */
/** The formats of a book's copies in the library (EPUB, PDF, M4B...), and which media they cover. */
export interface DiscoverHoldings {
  formats: string[];
  ebook: boolean;
  audiobook: boolean;
  /** A copy is an EPUB with its narration built in: it reads along on its own, as the library cards show. */
  readAlong: boolean;
}

export interface DiscoverItem extends GoodreadsShelfRow {
  description: string | null;
  avgRating: number | null;
  ratingsCount: number | null;
  publishedYear: number | null;
  /** The language a request is filed in: `fr` once any French feed lists the book, else `en`. */
  language: DiscoverLanguage | null;
  /** Every language filter the book belongs to. A book can be in both. */
  languages: DiscoverLanguage[];
  /** Genre tabs the book was listed under, by any feed, ever. */
  genreTabs: DiscoverGenreTab[];
  /** The place on the genre's weekly most read list, when it is on it. */
  trendingRank: number | null;
  /** The place this row is shown at on a ranking shelf or a list. */
  rank: number | null;
  /** Compared with the same ranking one period earlier; null when there is no earlier ranking to compare with. */
  movement: DiscoverMovement | null;
  /** Votes on a public list, or readers on a chart, as Goodreads shows them. */
  votes: number | null;
  /** The award this row is shown for, null elsewhere. */
  award: DiscoverAward | null;
  /** Every other place this book shows up, awards first, so a card can say "also: Booker 2026 winner". */
  appearances: DiscoverAppearance[];
  /** What the library holds of this book, from copies proven to be it (same Goodreads edition, ISBN or work); null when none. */
  holdings: DiscoverHoldings | null;
  /** Not in the library as far as proven yet: a copy of the same title is still being matched to this book's editions. */
  checking: boolean;
  /** Set when the title and cover shown are the French edition's: the title the feed listed. */
  originalTitle: string | null;
  /** False for a prize winner known by title and author only: no Goodreads book, so it opens a search instead. */
  matched: boolean;
}

/** How a shelf was computed, for the small print under its title. The client owns the wording. */
export interface DiscoverBasis {
  /** i18n key under `discover.basis`, e.g. `nightly`, `globalFiltered`, `goodreadsChart`. */
  key: string;
  params: Record<string, string | number>;
}

export interface DiscoverListCard {
  id: string;
  title: string;
  bookCount: number | null;
  voters: number | null;
  /** Up to four covers for the collage, as the list page shows them. */
  covers: string[];
  tabs: DiscoverGenreTab[];
}

/** One period of a compact chart widget, such as most read in France this month. */
export interface DiscoverChartColumn {
  period: DiscoverPeriod;
  basis: DiscoverBasis;
  items: DiscoverItem[];
  comparedWith: string | null;
}

export interface DiscoverPrizeChip {
  key: string;
  name: string;
}

export interface DiscoverShelfData {
  /** Unique on the page: the shelf key, or `because-you-read:<goodreadsId>` for each of those rows. */
  id: string;
  key: DiscoverShelfKey;
  shape: DiscoverShelfShape;
  /** Fills the title, e.g. `{ title: "Piranesi" }` for "Because you read Piranesi". */
  titleParams: Record<string, string>;
  basis: DiscoverBasis | null;
  items: DiscoverItem[];
  /** The list cards of the public lists shelf. */
  lists: DiscoverListCard[];
  /** The compact chart's periods, for "In France now". */
  columns: DiscoverChartColumn[];
  /** Prizes present on an award shelf, for its filter chips. */
  prizes: DiscoverPrizeChip[];
  /** Books behind "See all"; 0 when the shelf has no grid page. */
  total: number;
  /** The date the movement arrows compare with. */
  comparedWith: string | null;
  /**
   * Set when the shelf has nothing of its own for this language and genre: what is missing. The items
   * then come from the next best source, which `basis` describes, or the shelf is empty.
   */
  notice: DiscoverBasis | null;
}

export type DiscoverHeroReason = "top-week" | "award" | "new-release" | "for-you" | "hidden-gem";

export interface DiscoverHeroPick {
  reason: DiscoverHeroReason;
  /** Fills the reason line, e.g. `{ rank: 1 }` or `{ award: "Booker Prize", year: 2026 }`. */
  params: Record<string, string | number>;
  item: DiscoverItem;
}

/** A book or an author the user does not want to see in Discover, with when it was hidden. */
export interface DiscoverHiddenEntry {
  /** A book's Goodreads id (or its title-only key); an author's name, folded (no case, accents or punctuation). */
  key: string;
  /** What the settings list shows: the title, or the author's name. */
  label: string;
  hiddenAt: string;
}

/** What a user can hide in Discover, each edited one entry at a time. */
export const DISCOVER_HIDDEN_KINDS = ["books", "authors", "lists"] as const;
export type DiscoverHiddenKind = (typeof DISCOVER_HIDDEN_KINDS)[number];

/** The `errorCode` of a hide refused because that kind already holds the most entries kept; `errorMeta.limit` says how many. */
export const DISCOVER_HIDDEN_LIMIT_ERROR_CODE = "DISCOVER_HIDDEN_LIMIT";

export interface DiscoverShelfPreferences {
  /** Every shelf key once, in the order the user wants them. */
  order: DiscoverShelfKey[];
  hidden: DiscoverShelfKey[];
  /** "Not interested in this book": never shown anywhere in Discover. */
  hiddenBooks: DiscoverHiddenEntry[];
  /** "Hide author": none of their books shown anywhere in Discover. */
  hiddenAuthors: DiscoverHiddenEntry[];
  /** "Hide list": a public list's card no longer shown; its key is the list id. */
  hiddenLists: DiscoverHiddenEntry[];
}

export interface DiscoverTabPage {
  tab: DiscoverTabKey;
  lang: DiscoverLanguageFilter;
  /** Up to five picks, each from a different shelf, stable for the day. */
  hero: DiscoverHeroPick[];
  /** Shelves with at least four books, in the user's order, hidden ones left out. */
  shelves: DiscoverShelfData[];
  preferences: DiscoverShelfPreferences;
  /** Library cards for the owned copies on the page, each book once. */
  cards: BookCard[];
  /** Sources an admin turned off: nothing of theirs is fetched or shown, and the page says so. */
  disabledSources: DiscoverSourceKey[];
}

export const DISCOVER_GRID_SORTS = ["rank", "rating", "ratings", "newest"] as const;

export type DiscoverGridSort = (typeof DISCOVER_GRID_SORTS)[number];

/** "See all" for one shelf of one tab. */
export interface DiscoverShelfGrid {
  id: string;
  key: DiscoverShelfKey;
  tab: DiscoverTabKey;
  lang: DiscoverLanguageFilter;
  sort: DiscoverGridSort;
  titleParams: Record<string, string>;
  basis: DiscoverBasis | null;
  items: DiscoverItem[];
  /** The list cards, for the public lists shelf. */
  lists: DiscoverListCard[];
  cards: BookCard[];
}

export interface DiscoverListPage {
  list: DiscoverListCard & { fetchedAt: string | null };
  items: DiscoverItem[];
  /** Goodreads has more books on a next page that can be loaded. */
  hasMore: boolean;
  /** Pages loaded so far, 100 books each. */
  pages: number;
  cards: BookCard[];
}

/** Where the extra book details came from: stored, fetched now, or not available right now. */
export type DiscoverDetailStatus = "cached" | "fetched" | "unavailable" | "rate-limited";

/** Everything the in-app book sheet shows for a book that is not on the shelf. */
export interface DiscoverBookDetail {
  item: DiscoverItem;
  candidate: MetadataCandidate | null;
  detailStatus: DiscoverDetailStatus;
  /** The library author with the same name, for the author works panel. */
  authorId: number | null;
  cards: BookCard[];
}

/**
 * A Discover pass as everyone may see it, read from its run row: how far it got, which source it reads now, and
 * how it ended. The page, Settings and the activity orb all read this one shape.
 */
export interface DiscoverFillProgress {
  runId: number | null;
  /** `nightly` and `full` read every source but nooSFere and Livraddict; `slow` reads only those two. */
  kind: "nightly" | "full" | "slow" | null;
  running: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  feedsOk: number;
  feedsFailed: number;
  /** The feeds the pass expects to read; raised as late feeds become known, never below those read. */
  feedsPlanned: number;
  /** The source being read now (for a pass that stopped, the one it stopped on), and the ones this pass has finished, in order. */
  currentSource: DiscoverSourceKey | null;
  doneSources: DiscoverSourceKey[];
  /** Why it ended early: `challenge`, `throttled`, `paused`, `cap`, `crashed` or `interrupted`; null for a completed pass. */
  errorCode: string | null;
}

/** The same pass for those who may refresh: also its requests and the site's own words for a stop. */
export interface DiscoverRefreshStatus extends DiscoverFillProgress {
  requests: number;
  stopReason: string | null;
}

/** Where Discover's books come from; an admin turns each on or off and orders them. */
export const DISCOVER_SOURCE_KEYS = [
  "goodreads-charts",
  "goodreads-genres",
  "goodreads-lists",
  "goodreads-prizes",
  "wikipedia-prizes",
  "apple-fr",
  "google-books",
  "noosfere",
  "livraddict",
  "paris",
  "hardcover",
] as const;

export type DiscoverSourceKey = (typeof DISCOVER_SOURCE_KEYS)[number];

/** Read only in the slow afternoon slot, a few pages 30 s apart, never in the nightly pass. */
export const DISCOVER_SLOW_SOURCE_KEYS: readonly DiscoverSourceKey[] = ["noosfere", "livraddict"];

/** The sources each shelf is built from; personal shelves read every source and are not listed. */
export const DISCOVER_SHELF_SOURCES: Partial<Record<DiscoverShelfKey, readonly DiscoverSourceKey[]>> = {
  "top-week": ["goodreads-charts", "apple-fr"],
  "top-month": ["goodreads-charts", "apple-fr"],
  "top-year": ["goodreads-charts", "apple-fr"],
  "new-releases": ["goodreads-genres", "google-books", "noosfere"],
  "award-winners": ["goodreads-prizes", "wikipedia-prizes"],
  "award-nominees": ["goodreads-prizes"],
  "worth-the-hype": ["goodreads-charts", "goodreads-genres"],
  "hidden-gems": ["goodreads-lists", "goodreads-genres"],
  "public-lists": ["goodreads-lists", "livraddict"],
  france: ["goodreads-charts"],
  "france-prizes": ["goodreads-prizes", "wikipedia-prizes"],
  "paris-reads": ["paris"],
  "popular-all-time": ["goodreads-genres"],
  "published-month": ["goodreads-charts"],
  "published-year": ["goodreads-charts"],
};

/** The admin's choice: every source once, highest priority first, and the ones turned off. */
export interface DiscoverSourceSettings {
  order: DiscoverSourceKey[];
  disabled: DiscoverSourceKey[];
}

/** A save of the sources page: the settings, and optionally the Google Books key ("" removes it). The key is never sent back. */
export interface DiscoverSourceSave extends DiscoverSourceSettings {
  googleBooksKey?: string;
}

/** A source as the settings page shows it. */
export interface DiscoverSourceStatus {
  key: DiscoverSourceKey;
  enabled: boolean;
  /** 1 is read first and wins ties. */
  priority: number;
  lastSuccessAt: string | null;
  lastError: string | null;
  items: number;
  feeds: number;
  /** Requests a night at most, from the source's limits. */
  requestsPerNight: number;
  /** A source not wired in this version (Hardcover needs its probe first). */
  available: boolean;
  /** Read in the slow afternoon slot, a few pages 30 s apart, instead of the nightly pass. */
  slow: boolean;
  /** A challenge or throttle stopped it for a day: until when, and why. */
  stoppedUntil: string | null;
  stopReason: string | null;
  /** A source that reads with an API key nobody has set yet (Google Books). */
  needsKey: boolean;
  /** Where the newest pass stands with this source; null when that pass does not read it. */
  fill: DiscoverSourceFill | null;
}

/**
 * A source in the newest pass: being read, done, done with a feed that failed (and why), waiting its turn, or
 * not reached because the pass stopped before it.
 */
export interface DiscoverSourceFill {
  state: "reading" | "done" | "failed" | "waiting" | "not-reached";
  error: string | null;
}

