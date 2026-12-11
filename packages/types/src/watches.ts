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
export const WATCH_TRACK_STATES = ["announced", "dated", "released", "found_below_wish", "found_wish", "requested", "owned", "stopped"] as const;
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
  scope: WatchScope;
  /** Also every volume she is missing, not only the ones still to come. */
  includeMissing: boolean;
  /** The best tier that satisfies, per format; null takes any tier of the release profile. */
  cutoffTiers?: Partial<Record<BookRequestMediaKind, number | null>>;
  alertBelowWish?: boolean;
  language?: string | null;
}

export interface FollowAuthorPayload extends FollowSeriesPayload {
  authorName: string;
}

export interface MonitorVolumePayload {
  formats: BookRequestMediaKind[];
  scope: WatchScope;
  cutoffTiers?: Partial<Record<BookRequestMediaKind, number | null>>;
  alertBelowWish?: boolean;
}

export interface UpdateWatchPayload {
  formats?: BookRequestMediaKind[];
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
