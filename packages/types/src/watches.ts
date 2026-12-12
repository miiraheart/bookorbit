import type { BookRequestMediaKind, BookRequestStatus } from "./book-request";
import type { WatchScope } from "./series-catalog";

/**
 * Follow and Monitor: one model for a book, an author and a series. A series or author follow makes
 * a book watch for each new or missing book; each book watch has one track per format.
 */
export const WATCH_KINDS = ["book", "author", "series"] as const;
export type WatchKind = (typeof WATCH_KINDS)[number];

/**
 * Where one format of a watched book stands. `found_below_wish` and `found_wish` come from a search
 * of the sources; `requested` once a download was asked for; `owned` once it is in the library.
 */
export const WATCH_TRACK_STATES = ["announced", "dated", "released", "found_below_wish", "found_wish", "requested", "owned_below", "owned", "stopped"] as const;
export type WatchTrackState = (typeof WATCH_TRACK_STATES)[number];

export interface WatchTrack {
  id: number;
  mediaKind: BookRequestMediaKind;
  state: WatchTrackState;
  cutoffTier: number | null;
  releaseDate: string | null;
  lastSearchedAt: string | null;
  nextSearchAt: string | null;
  requestId: number | null;
  requestStatus: BookRequestStatus | null;
  satisfiedBookId: number | null;
  /** The copy on the shelf a better edition is looked for, while `owned_below`. */
  upgradeFromBookId: number | null;
  pausedUntil: string | null;
}

export interface Watch {
  id: number;
  kind: WatchKind;
  title: string;
  authorName: string | null;
  seriesId: number | null;
  volumeId: number | null;
  parentId: number | null;
  formats: BookRequestMediaKind[];
  scope: WatchScope;
  includeMissing: boolean;
  alertBelowWish: boolean;
  language: string | null;
  patienceDays: number | null;
  cutoffTiers: Partial<Record<BookRequestMediaKind, number | null>>;
  /** An author follow's Hardcover slug. */
  authorSlug: string | null;
  /** A book watch outside any series: its release dates and Hardcover slug. */
  releaseDate: string | null;
  audioReleaseDate: string | null;
  hardcoverSlug: string | null;
  createdAt: string;
  tracks: WatchTrack[];
  /** For a follow: how many book watches it made. */
  children: number;
}

export interface WatchEvent {
  id: number;
  kind: string;
  createdAt: string;
  payload: Record<string, unknown>;
}

export interface FollowSeriesPayload {
  formats: BookRequestMediaKind[];
  /** Days from release after which the next tier down is accepted too; null or absent: never. */
  patienceDays?: number | null;
  scope: WatchScope;
  /** Also every volume she is missing, not only the ones still to come. */
  includeMissing: boolean;
  /** The best tier that satisfies, per format; null takes any tier of the release profile. */
  cutoffTiers?: Partial<Record<BookRequestMediaKind, number | null>>;
  alertBelowWish?: boolean;
  language?: string | null;
}

export interface MonitorVolumePayload {
  formats: BookRequestMediaKind[];
  patienceDays?: number | null;
  scope: WatchScope;
  cutoffTiers?: Partial<Record<BookRequestMediaKind, number | null>>;
  alertBelowWish?: boolean;
}

export interface UpdateWatchPayload {
  formats?: BookRequestMediaKind[];
  patienceDays?: number | null;
  scope?: WatchScope;
  includeMissing?: boolean;
  alertBelowWish?: boolean;
  pausedUntil?: string | null;
  cutoffTiers?: Partial<Record<BookRequestMediaKind, number | null>>;
}

/** A dated book on the upcoming calendar. */
export interface UpcomingRelease {
  date: string;
  mediaKind: BookRequestMediaKind | null;
  title: string;
  seriesId: number | null;
  seriesName: string | null;
  label: string | null;
  volumeId: number | null;
  watchId: number | null;
  followed: boolean;
}

export interface UpcomingCalendar {
  from: string;
  to: string;
  releases: UpcomingRelease[];
}

/** The calendar feed address; the token can be replaced, which turns the old address off. */
export interface CalendarFeed {
  url: string;
}

/** "Follow this series?", asked after finishing a book of a series that is not followed. */
export interface SeriesFollowPromptItem {
  id: number;
  seriesId: number;
  seriesName: string;
  bookId: number | null;
  bookTitle: string | null;
  remaining: number;
  createdAt: string;
}

/** A better edition that landed: what was moved to it, and the old copy waiting for her answer. */
export interface WatchUpgrade {
  id: number;
  status: "pending" | "removed" | "kept";
  oldBookId: number;
  oldTitle: string | null;
  newBookId: number;
  newTitle: string | null;
  /** What was carried over: "status", "nextUp", "readAlong", "link". */
  moved: string[];
  createdAt: string;
}

/** An author found on Hardcover, to follow. */
export interface AuthorHit {
  slug: string;
  name: string;
  booksCount: number | null;
  /** A few of the author's best-known titles, to tell namesakes apart. */
  books: string[];
}

export interface FollowAuthorPayload {
  slug: string;
  formats: BookRequestMediaKind[];
  scope: WatchScope;
  alertBelowWish?: boolean;
  cutoffTiers?: Partial<Record<BookRequestMediaKind, number | null>>;
  patienceDays?: number | null;
  language?: string | null;
}

/** A better edition found at her sources for a copy she owns: she can ask for it with one tap. */
export interface WatchUpgradeOffer {
  trackId: number;
  watchId: number;
  title: string;
  mediaKind: BookRequestMediaKind;
  /** The copy on the shelf the better edition would replace. */
  bookId: number | null;
  /** The best release seen, as the source named it. */
  releaseTitle: string | null;
  seriesId: number | null;
}
