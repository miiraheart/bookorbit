import type { BookCard } from "./book";
import type { GoodreadsShelfRow } from "./goodreads";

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

export type DiscoverShelf = "trending" | "award";

export type DiscoverAwardRole = "winner" | "nominee";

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

/** Which rows a language can have at all. A false means there is no source, so the page says so instead of an empty row. */
export interface DiscoverAvailability {
  trending: Record<DiscoverLanguage, boolean>;
  awards: Record<DiscoverLanguage, boolean>;
}

export interface DiscoverOverview {
  /** "all" first, then genre tabs by score, then the unscored ones in fallback order. */
  tabs: DiscoverTab[];
  /** The newest successful feed refresh, null before the first one. */
  refreshedAt: string | null;
  refreshing: boolean;
  feeds: DiscoverFeedStatus[];
  availability: DiscoverAvailability;
}

export interface DiscoverAward {
  /** Stable key for the client to localize: `booker`, `goncourt`, `choice:fantasy`, ... */
  key: string;
  /** Display name in the prize's own language, e.g. "Booker Prize", "Goodreads Choice: Fantasy". */
  name: string;
  year: number;
  role: DiscoverAwardRole;
}

/** One place a book shows up in the stored feeds. */
export interface DiscoverAppearance {
  shelf: DiscoverShelf;
  tab: DiscoverGenreTab;
  rank: number;
  award: DiscoverAward | null;
}

/**
 * A Goodreads book from a Discover feed, shaped as a Goodreads shelf row so the Goodreads card, menu
 * and request helper take it as-is. `bookIds` holds copies known for certain to be this book.
 */
export interface DiscoverItem extends GoodreadsShelfRow {
  description: string | null;
  avgRating: number | null;
  ratingsCount: number | null;
  publishedYear: number | null;
  /** Assumed per feed: `fr` for the French prizes, `en` for every other feed. */
  language: DiscoverLanguage | null;
  /** The place on the trending list this row is shown for, null on an award row. */
  trendingRank: number | null;
  /** The award this row is shown for, null on a trending row. */
  award: DiscoverAward | null;
  /** Every other place this book shows up, awards first, so a card can say "also: Booker 2026 winner". */
  appearances: DiscoverAppearance[];
  /** A copy that may be this book: a hint next to the request, never instead of it. */
  possiblyOwnedBookId: number | null;
  possiblyOwnedTitle: string | null;
}

export interface DiscoverRow {
  kind: "trending" | "awards";
  /** False when the selected language has no source for this row at all. */
  available: boolean;
  items: DiscoverItem[];
}

export interface DiscoverTabPage {
  tab: DiscoverTabKey;
  lang: DiscoverLanguageFilter;
  /** The top trending book of the tab this user does not hold, else the newest such award winner. */
  featured: DiscoverItem | null;
  rows: DiscoverRow[];
  /** Library cards for the owned and possibly owned copies on the page, each book once. */
  cards: BookCard[];
}

export interface DiscoverRefreshStatus {
  running: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  requests: number;
  feedsOk: number;
  feedsFailed: number;
  stopReason: string | null;
}
